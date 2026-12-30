/*
 * universe.js -- which universe the site plays: HalfDome (the default) or the DESI digital twin (web/desi/).
 *
 * Loaded two ways, with no build step (like sonify_core.js):
 *   browser:  <script src="universe.js"></script>   -> window.SonifyUniverse
 *   Node:     const U = require('./web/universe.js')   (unit tests in tests/)
 *
 * The choice (author decision 2026-12-29):
 *  - HalfDome is the default. The address names another universe with the fragment parameter u (#u=desi, first, before
 *    the page's own state: #u=desi&s=..., #u=desi&sky=surrogate); ?u=desi in the query is read too. The site's state
 *    lives in the fragment, so the universe does as well, and every Share link a page writes keeps it.
 *  - A link with page state but no u (#s=..., #tour, #demo=cluster: every link made before the twin, the paper's among
 *    them) means HalfDome. Only an address with no state (a page opened from the site's links) takes the visitor's last
 *    choice, remembered in localStorage (sonify_universe). The hub and How it works have no state in their fragment
 *    (section anchors), so they always take the remembered choice unless the address names one.
 *  - A page that plays the universe it opened in remembers it; a page that cannot play the twin shows HalfDome, keeps the
 *    remembered choice, and shows the twin's button greyed with the reason.
 *  - Switching reloads the page (its data, settings and players start clean), with the address #u=desi or none.
 *
 * The selector is static markup in every page's top bar (#uni, first in .topbar__actions): 'Universe: HalfDome | DESI
 * digital twin', a group of two toggle buttons (aria-pressed); wire() connects it.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else if (root) {
    root.SonifyUniverse = api;
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const KEY = 'sonify_universe';       // localStorage key of the remembered choice
  const PARAM = 'u';                   // the fragment (or query) parameter
  const DEFAULT = 'halfdome';
  // The universes. base: where a page reads its data (the same file names under it). The twin's entries the pages need
  // before its universe.json loads: its multipole range (its spectra mean something at 20 <= l <= 1000, cl_data.json
  // meaningful_ell_min / max; tests/universe.test.js checks them against the data), the Sonifier's defaults, and the
  // one-sentence description (universe.json labels.what, also checked).
  const UNIVERSES = Object.freeze([
    Object.freeze({
      id: 'halfdome', label: 'HalfDome', short: 'HalfDome', base: '',
      title: 'HalfDome: the simulated microwave sky of the HalfDome simulations (the default)',
    }),
    Object.freeze({
      id: 'desi', label: 'DESI digital twin', short: 'DESI twin', base: 'desi/',
      title: 'DESI digital twin. A model of our Universe, not an observation: a FastPM resimulation from initial conditions that LiFT inferred from DESI DR1 LRGs (Bayer, Eisenstein & Parker 2026).',
      what: 'A model of our Universe, not an observation: a FastPM resimulation from initial conditions that LiFT inferred from DESI DR1 LRGs (Bayer, Eisenstein & Parker 2026).',
      ellRange: Object.freeze([20, 1000]),
      noiseAboveEll: 1000,
      // Scale Layers' three bands over the twin's range (unused: the twin has no CMB, so Layers is greyed there)
      layers: Object.freeze([Object.freeze([20, 100]), Object.freeze([100, 300]), Object.freeze([300, 1000])]),
      sonifier: Object.freeze({ comps: Object.freeze(['kappa']), ellMin: 20, ellMax: 1000, duetA: 'kappa', duetB: 'kappa_planck' }),
    }),
  ]);
  const IDS = Object.freeze(UNIVERSES.map(function (u) { return u.id; }));

  /** The universe record of an id, or null. */
  function byId(id) { for (const u of UNIVERSES) if (u.id === id) return u; return null; }
  /** A valid id, or null ('desi', 'halfdome'; anything else null). */
  function normalize(v) { return IDS.indexOf(v) >= 0 ? v : null; }
  /** The data directory of a universe: '' for HalfDome, 'desi/' for the twin. */
  function basePath(id) { const u = byId(id); return u ? u.base : ''; }
  /** A universe's description file (its labels, frame, cosmology, decisions and checks): 'desi/universe.json'; null for
   *  HalfDome, whose pages read their own files. */
  function infoFile(id) { return normalize(id) && id !== DEFAULT ? basePath(id) + 'universe.json' : null; }
  /** universe.json of a universe through a page's fetch (a promise of the object; null for HalfDome or if it is missing). */
  function loadInfo(fetchFn, id) {
    const f = infoFile(id);
    if (!f || !fetchFn) return Promise.resolve(null);
    return Promise.resolve(fetchFn(f)).then(function (r) { return r && r.ok ? r.json() : null; }, function () { return null; });
  }

  /** The fragment's segments, as written (without '#'); '' gives []. Kept raw: '#tour' is a segment, not 'tour='. */
  function segments(hash) { const h = String(hash || '').replace(/^#/, ''); return h ? h.split('&') : []; }
  function segKey(seg) { const i = seg.indexOf('='); let k = i < 0 ? seg : seg.slice(0, i); try { k = decodeURIComponent(k); } catch (e) { /* keep */ } return k; }
  function segVal(seg) { const i = seg.indexOf('='); if (i < 0) return ''; try { return decodeURIComponent(seg.slice(i + 1).replace(/\+/g, ' ')); } catch (e) { return seg.slice(i + 1); } }
  /** The value of u in a fragment (or query) string, or null if it has none. */
  function paramOf(str) {
    for (const seg of segments(String(str || '').replace(/^\?/, ''))) if (segKey(seg) === PARAM) return segVal(seg);
    return null;
  }
  /** The fragment without its u segment, as written ('' when nothing else is left): the page's own state. */
  function stateOf(hash) { return segments(hash).filter(function (seg) { return segKey(seg) !== PARAM; }).join('&'); }
  /**
   * The universe a page plays: { id, source }.
   *   o.hash, o.search: the address; o.stored: the remembered choice; o.hashIsState (default true): the fragment holds the
   *   page's state (false for the hub and How it works, whose fragments are section anchors).
   * Order: u in the fragment ('hash'), u in the query ('search'), a fragment with page state and no u ('link': HalfDome),
   * the remembered choice ('stored'), else HalfDome ('default'). An unknown u value counts as none.
   */
  function resolve(o) {
    o = o || {};
    const h = normalize(paramOf(o.hash));
    if (h) return { id: h, source: 'hash' };
    const q = normalize(paramOf(o.search));
    if (q) return { id: q, source: 'search' };
    if (o.hashIsState !== false && stateOf(o.hash)) return { id: DEFAULT, source: 'link' };
    const st = normalize(o.stored);
    if (st) return { id: st, source: 'stored' };
    return { id: DEFAULT, source: 'default' };
  }
  /** The fragment for a universe, the page's state kept as written: '#u=desi&<state>' (u first), '#<state>' for HalfDome
   *  (the default has no u), '' when nothing is left. */
  function hashWith(hash, id) {
    const st = stateOf(hash), u = normalize(id) && id !== DEFAULT ? PARAM + '=' + id : '';
    const out = [u, st].filter(Boolean).join('&');
    return out ? '#' + out : '';
  }
  /** A link with its fragment set for a universe (hashWith): 'sonifier.html#s=%7B%7D' -> 'sonifier.html#u=desi&s=%7B%7D'. */
  function hrefWith(href, id) {
    const s = String(href || ''), i = s.indexOf('#');
    return (i < 0 ? s : s.slice(0, i)) + hashWith(i < 0 ? '' : s.slice(i), id);
  }

  // ---------------------------------------------------------------- the browser
  function storedChoice(win) { try { return normalize(win.localStorage.getItem(KEY)); } catch (e) { return null; } }
  function remember(id, win) { if (!normalize(id)) return; try { win.localStorage.setItem(KEY, id); } catch (e) { /* no storage */ } }
  /** The universe this page plays: the record, with source and requested (the id the address or memory asked for).
   *  o.hashIsState as in resolve; o.supports (default true): false on a page that cannot play the twin, which then plays
   *  HalfDome. */
  function current(win, o) {
    o = o || {};
    const loc = (win && win.location) || {};
    const r = resolve({ hash: loc.hash, search: loc.search, stored: storedChoice(win), hashIsState: o.hashIsState });
    const id = r.id !== DEFAULT && o.supports === false ? DEFAULT : r.id;
    return Object.assign({}, byId(id), { source: r.source, requested: r.id });
  }
  /** The query without its u segment, as written ('?x=1'; '' when nothing is left): a ?u=desi left in the address would
   *  outrank the choice just made (resolve reads the query before the memory). */
  function queryWithout(search) {
    const q = segments(String(search || '').replace(/^\?/, '')).filter(function (seg) { return segKey(seg) !== PARAM; }).join('&');
    return q ? '?' + q : '';
  }
  /** Reload the page in a universe: remembered, the address set to '#u=<id>' (or none for HalfDome; u dropped from the
   *  query, the rest of it kept), then reloaded. */
  function switchTo(id, win) {
    if (!normalize(id)) return false;
    remember(id, win);
    const loc = win.location, url = loc.pathname + queryWithout(loc.search) + hashWith('', id);
    try { win.history.replaceState(null, '', url); } catch (e) { /* sandboxed: the reload keeps the old address */ }
    try { loc.reload(); } catch (e) { return false; }
    return true;
  }
  /**
   * Connect the selector (#uni) of a page. o: { current (a current() record), supports (default true), reason (why a page
   * that cannot play the twin greys its button), reload (default true: switching reloads the page; false: o.onSwitch(id)
   * instead, e.g. the hub and How it works, which have no data), onSwitch, remember (default: when the page plays what it
   * was asked for) }. Returns { id, buttons } or null without the selector.
   */
  function wire(doc, win, o) {
    o = o || {};
    const box = doc && doc.getElementById && doc.getElementById('uni');
    if (!box) return null;
    const cur = o.current || current(win, o), btns = [], note = doc.getElementById('uniNote');
    for (const id of IDS) { const b = doc.getElementById('uni' + id.charAt(0).toUpperCase() + id.slice(1)); if (b) btns.push(b); }
    let shown = cur.id;
    const say = function (t) {
      if (!note) return;
      note.textContent = t;
      if (win && win.setTimeout) { clearTimeout(note._t); note._t = win.setTimeout(function () { note.textContent = ''; }, 6000); }
    };
    const paint = function () {
      for (const b of btns) {
        const id = b.dataset ? b.dataset.universe : b.getAttribute('data-universe');
        b.setAttribute('aria-pressed', id === shown ? 'true' : 'false');
        if (b.classList) b.classList.toggle('active', id === shown);
        const off = id !== DEFAULT && o.supports === false;
        if (off) { b.setAttribute('aria-disabled', 'true'); if (o.reason) b.setAttribute('title', o.reason); if (note && note.id) b.setAttribute('aria-describedby', note.id); }
        else b.removeAttribute('aria-disabled');
      }
    };
    paint();
    if (o.remember !== false && cur.requested === cur.id) remember(cur.id, win);
    for (const b of btns) {
      b.addEventListener('click', function () {
        const id = b.dataset ? b.dataset.universe : b.getAttribute('data-universe');
        if (b.getAttribute('aria-disabled') === 'true') { say(o.reason || ''); return; }
        if (id === shown) return;
        if (o.reload === false) {
          remember(id, win); shown = id; paint();
          // a u in the address (?u=desi, #u=desi) would outrank the memory on the next visit: drop it, the anchor kept
          const loc = win && win.location;
          if (loc && (paramOf(loc.search) !== null || paramOf(loc.hash) !== null)) {
            const st = stateOf(loc.hash);
            try { win.history.replaceState(win.history.state, '', loc.pathname + queryWithout(loc.search) + (st ? '#' + st : '')); } catch (e) { /* ignore */ }
          }
          if (o.onSwitch) o.onSwitch(id);
          say(byId(id).label + ' chosen.');
          return;
        }
        switchTo(id, win);
      });
    }
    return { id: cur.id, buttons: btns, say: say };
  }
  /** The address of a page that plays a universe, set so that it names it (replaceState, no reload): '#u=desi&...' for the
   *  twin (a page opened from the remembered choice then shows it), no u for HalfDome. Returns the new fragment. */
  function markAddress(win, id) {
    const loc = win.location, h = hashWith(loc.hash, id);
    if (h !== (loc.hash || '')) { try { win.history.replaceState(win.history.state, '', loc.pathname + (loc.search || '') + h); } catch (e) { /* ignore */ } }
    return h;
  }

  return {
    KEY: KEY, PARAM: PARAM, DEFAULT: DEFAULT, UNIVERSES: UNIVERSES, IDS: IDS,
    byId: byId, normalize: normalize, basePath: basePath, infoFile: infoFile, loadInfo: loadInfo, segments: segments, paramOf: paramOf, stateOf: stateOf, queryWithout: queryWithout,
    resolve: resolve, hashWith: hashWith, hrefWith: hrefWith,
    storedChoice: storedChoice, remember: remember, current: current, switchTo: switchTo, wire: wire, markAddress: markAddress,
  };
}));
