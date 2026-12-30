/* field_tools.js -- the Field tools popover of the sky views (sky.html, globe.html): the tours' menu, the histogram
 * sweeps, the scale chord (Strike) and the cluster stack.
 *
 * Every data-carrying choice is a pure function in sky_core.js (histSweepSchedule, condSweepSchedule, noiseHist, scaleBands,
 * createChordCalibration, strikeAt, stackSweepSchedule, stackPlotHTML and their texts) and the sound is sky_audio.js's
 * (playFieldSweep, playStrike, the scan's strikes); this file only wires the popover to them. Closed by default; nothing is
 * fetched until a sweep is played: field_level_hist.json then, once, and the white-noise reference is made in the browser
 * (no data) the first time it is played in a band. Strike fetches nothing: it reads the value maps the voices already play
 * (or white noise made here). The Cluster stack section (closed by default) fetches field_level_stacks.json, once, when it
 * is first opened; its sweeps share the histogram sweeps' bus (one Field tools sweep at a time). Tours (the first section):
 * a menu of the guided tours and Start, which hands the tour to the page (host.onTour: sky.html runs it in a dock on the
 * map); without host.onTour (globe.html) the section's link opens the chosen tour in the Sky Explorer. A tour's steps play
 * these sweeps through play(kind, {toggle: false, quiet: true, onEnd, onStop}) after select().
 * Loaded with <script src="field_tools.js"> after sky_audio.js as the global SkyFieldTools.
 *
 * The DESI digital twin (host.twin true; its files under host.base, 'desi/'): the histogram sweep plays the fields its file
 * has (SkyCore twinHistFields: the CMB κ, its linear version and HSC bin 4 on the digital twin and its surrogate, the observed
 * Planck and ACT κ, the tSZ and the kSZ), each sky it has in turn; the Cluster stack plays its own stacks (SkyCore
 * twinStackSchedule: the kSZ at the LRGs weighted by the digital twin's velocities against a control, and κ in rings round its
 * haloes against random points); Strike strikes its maps inside their masks, faded by their gates (host.state().gate). What it
 * cannot do (the tours, the conditional sweeps, the white-noise references, the stack's mass bins and radius units) is greyed
 * with its reason (SkyCore TWIN_OFF).
 */
(function (root) {
  'use strict';

  /** The popover's controller. host = {C: SkyCore, audio (SkyAudio.createSkyAudio), $ (id -> element), fetch,
   *  state() -> {comps (the voices on, in VOICE_ORDER), band, alpha, meta (sky_img.json), world (the sky heard), store (its
   *  value maps: get(comp, band))}, setHint(text) (the status), say(text) (the polite live region), onOpen() (the page closes
   *  its other popovers), onStrike(mode) (Strike turned on or off: the page's scan drops or takes back its voices),
   *  controlRate (the scan's samples per second, SkyAudio.CONTROL_RATE), onTour(id) (optional: Tours' Start; the page runs
   *  the tour)}. Returns {open, close(refocus), isOpen, stop, play(kind, opts), select(o), playing, refresh, state, strikeMode,
   *  setStrikeMode(mode), strike(sky, opts), scanStrikes(sample), resetStrikes, loadHist, loadStacks, tourMenu(id), defaults
   *  (the menus as the page opens, select's form)}. */
  function create(host) {
    const C = host.C, $ = host.$, base = host.base || '', TW = !!host.twin;
    // hist: field_level_hist.json once in; load: its request; busy: the sweep waiting for it; playing: the sweep that
    // sounds ('hist', 'noise' or 'cond'); part: the sky of the part that sounds; picked: the field chosen in the menu (until
    // then the menu follows the first voice on); noise: the white-noise reference per band (SkyCore.noiseHist); sel: the
    // selection the histogram or conditional sweep that sounds plays (sweepSel; another stops it)
    // openSet: the histogram's opening note was written (histOpenText) and follows the field until the data are in
    const st = { hist: null, load: null, busy: null, playing: null, part: null, picked: null, noise: {}, sel: null, openSet: false };
    const BTN = { hist: 'ftHist', noise: 'ftNoise', cond: 'ftCond', stack: 'ftStack', stackNoise: 'ftStackNoise' };
    // the scale chord (Strike): strike: null, 'sky' or 'noise'; cals: each map's calibration (SkyCore.createChordCalibration;
    // a WeakMap by map, so a map the page no longer holds is forgotten); noiseMaps: the white noise per band and voice slot;
    // calBusy: calibrations under way between frames; last: the last click's strikes; tick: the moving ear's samples
    // calRun: the calibrations under way between tasks, by map (a map no longer struck pauses its own: calPrune)
    Object.assign(st, { strike: null, cals: new WeakMap(), noiseMaps: {}, calBusy: 0, calRun: new Map(), last: null, tick: 0 });
    const SBTN = { sky: 'ftStrike', noise: 'ftStrikeNoise' };
    // the cluster stack: stacks (field_level_stacks.json once in), stackLoad (its request), stackPicked (the field chosen in
    // its menu; until then the tSZ), cursor (the bin the plot's readout shows: under the pointer, an arrow key's or the
    // sweep's), sweep ({sched, r}: the stack sweep that sounds, for its playhead), anim (its frame request), html (the
    // plot last drawn)
    Object.assign(st, { stacks: null, stackLoad: null, stackPicked: null, cursor: null, sweep: null, anim: 0, html: null });
    const isStack = (kind) => kind === 'stack' || kind === 'stackNoise';
    // the menus as the page opens (select's form): the Field menu follows the voices, the stack is the tSZ's
    const DEFAULTS = Object.freeze({ field: null, pair: $('ftPair').value, stack: null, mbin: $('ftStackMass').value || 'all', units: $('ftStackUnits').value || 'theta200' });
    const frame = typeof requestAnimationFrame === 'function' ? (f) => requestAnimationFrame(f) : (f) => setTimeout(f, 40);

    function load() {
      if (!st.load) {
        st.load = host.fetch(base + 'sky_img/field_level_hist.json').then((r) => {
          if (!r.ok) throw new Error('field_level_hist.json HTTP ' + r.status);
          return r.json();
        }).then((h) => { st.hist = C.checkHist(h); return st.hist; });
        st.load.catch(() => { st.load = null; });        // a failure lets the next press try again
      }
      return st.load;
    }
    /** field_level_stacks.json, fetched once (the Cluster stack section opened, or one of its sweeps pressed). */
    function loadStacks() {
      if (!st.stackLoad) {
        st.stackLoad = host.fetch(base + 'sky_img/field_level_stacks.json').then((r) => {
          if (!r.ok) throw new Error('field_level_stacks.json HTTP ' + r.status);
          return r.json();
        }).then((d) => { st.stacks = TW ? C.checkTwinStacks(d) : C.checkStacks(d); if (TW) twinStackMenu(); return st.stacks; });
        st.stackLoad.catch(() => { st.stackLoad = null; });   // a failure lets the next try fetch again
      }
      return st.stackLoad;
    }
    /** The Cluster stack's selection: its field (the menu, the tSZ until one is picked), the toolbar's band, the sky heard,
     *  the mass bin and the radius unit. */
    function stackSel() {
      const s = host.state();
      return { d: st.stacks, field: C.stackFieldFor(st.stackPicked), band: s.band, world: s.world === 'surrogate' ? 'surrogate' : 'real',
        mbin: $('ftStackMass').value || 'all', units: $('ftStackUnits').value || 'theta200' };
    }
    function field() { return TW ? C.twinHistFieldFor(host.state().comps, host.state().sel, st.picked) : C.histFieldFor(host.state().comps, st.picked); }
    /** The digital twin's histogram field (SkyCore twinHistFields) now: the menu's, or the first voice on's. */
    function twinField() { const k = field(); return C.twinHistFields(st.hist).find((f) => f.key === k) || null; }
    /** The digital twin's stack choice: the menu's, or the first in it. */
    function twinStackId() { return st.stackPicked || (st.stacks ? (C.twinStackOptions(st.stacks)[0] || {}).id : null); }
    function twinWorld() { return host.state().world === 'surrogate' ? 'surrogate' : 'real'; }
    /** The white-noise reference of the band: n = the value maps' pixel count, sigma = the SO-like pixel noise. */
    function noiseFor(band) {
      const s = host.state();
      if (!st.noise[band]) {
        st.noise[band] = C.noiseHist({ n: s.meta.value_maps.npix, sigma: C.pixelNoise(s.meta, band, C.HIST_SWEEP.noise),
          seed: C.HIST_SWEEP.seed, band });
      }
      return st.noise[band];
    }
    function schedule(kind, h) {
      const s = host.state();
      if (TW) {
        if (isStack(kind)) return kind === 'stack' ? C.twinStackSchedule(h, twinStackId(), { world: twinWorld() }) : null;
        const f = twinField();
        return kind === 'hist' && f ? C.histSweepSchedule(h, { comp: f.comp, voice: f.voice, band: s.band, which: 'pair', worlds: f.worlds }) : null;
      }
      if (isStack(kind)) { const o = stackSel(); return C.stackSweepSchedule(h, Object.assign(o, { which: kind === 'stackNoise' ? 'noise' : 'pair' })); }
      if (kind === 'cond') return C.condSweepSchedule(h, $('ftPair').value);
      return C.histSweepSchedule(h, { comp: field(), band: s.band, alpha: s.alpha, which: kind === 'noise' ? 'noise' : 'pair',
        noise: kind === 'noise' ? noiseFor(s.band) : null });
    }
    /** A press on a play button: plays that sweep (once the data are in), or stops it when it sounds or waits. opts (a
     *  tour's step): toggle false (always play, never stop), quiet (no announcement of its own), onEnd() after the sound,
     *  onStop() when it stops early (a press, another sweep, Escape, a change of selection) or cannot play. */
    function play(kind, opts) {
      opts = opts || {};
      if (TW && (kind === 'noise' || kind === 'cond' || kind === 'stackNoise')) { host.setHint(kind === 'cond' ? C.TWIN_OFF.cond : C.TWIN_OFF.noise); return; }   // (greyed: off)
      if (opts.toggle !== false && (st.playing === kind || st.busy === kind)) { stop(); return; }
      stop();
      if (!host.state().meta) { if (opts.onStop) opts.onStop(); return; }   // the page's index is not in yet: nothing to play
      host.audio.ensure();                                   // the press starts the audio
      st.busy = kind; st.opts = opts; show();
      const stk = isStack(kind);
      (stk ? loadStacks() : load()).then((h) => {
        if (st.busy !== kind) return;                        // stopped, or another sweep pressed meanwhile
        st.busy = null;
        const s = host.state(), f = field(), sched = schedule(kind, h);
        // st.part: the sky of the part that sounds (a histogram or conditional sweep), or the part itself (a stack sweep)
        const r = sched && host.audio.playFieldSweep(sched, {
          onPart: (k, p) => { if (st.playing === kind) { st.part = stk ? p : p.world; show(); } },
          // one announcement, after the sound (a sweep stopped early says nothing: its button says it is off)
          onEnd: () => {
            if (st.playing !== kind) return;
            st.playing = null; st.part = null; st.opts = null; st.sel = null; endPlayhead(); show();
            if (!opts.quiet) host.say(TW ? (stk ? C.twinStackSay(sched) : C.twinHistSay(sched, twinField())) : stk ? C.stackSay(sched) : C.fieldSweepSay(sched, f, s.band, s.alpha));
            if (opts.onEnd) opts.onEnd(sched);
          },
        });
        if (!r) {
          st.opts = null; show();
          if (opts.onStop) opts.onStop();
          if (!sched) host.setHint(TW ? (stk ? 'no such stack' : 'no histogram of ' + f) : stk ? 'no stack of ' + C.stackFieldName(stackSel().field, s.band) + (kind === 'stackNoise' ? ' with white noise' : '') : 'no histogram for ' + C.histFieldName(f, s.band, s.alpha));
          return;
        }
        st.playing = kind; st.part = stk ? sched.parts[0] : sched.parts[0].world; st.sel = stk ? null : sweepSel(kind);
        if (stk) startPlayhead(sched, r);
        show();
      }).catch((err) => {                                    // the file, or a sweep made from it, failed
        const mine = st.busy === kind || (st.opts === opts && st.playing !== kind);   // waiting, or failed before it sounded
        if (st.busy === kind) st.busy = null;
        if (mine) { st.opts = null; if (opts.onStop) opts.onStop(); }
        show(); host.setHint('field tools unavailable: ' + err.message);
      });
    }
    /** Stop the sweep that sounds (or the one waiting for the data); a tour's step hears of it (onStop). Returns whether
     *  there was one. */
    function stop() {
      const was = !!(st.playing || st.busy), o = st.opts;
      st.busy = null; st.opts = null;
      if (st.playing) { host.audio.stopFieldSweep(); st.playing = null; st.part = null; }
      st.sel = null; endPlayhead();
      if (was) show();
      if (was && o && o.onStop) o.onStop();
      return was;
    }
    /** Set the menus (a tour's step, and back at its end): o = {field (the histogram sweep's; null: follow the voices again),
     *  pair (the conditional sweep's), stack (the stack's field; null: the tSZ), mbin, units}, each only if given; a stack
     *  sweep of another selection stops. Returns the menus as they were (to give back to select). A tour's step gives all
     *  of them: its own over the defaults (DEFAULTS, the menus as the page opens). */
    function select(o) {
      const was = { field: st.picked, pair: $('ftPair').value, stack: st.stackPicked, mbin: $('ftStackMass').value, units: $('ftStackUnits').value };
      if ('field' in o) st.picked = o.field || null;
      if (o.pair) $('ftPair').value = o.pair;
      if ('stack' in o) st.stackPicked = o.stack || null;
      if (o.mbin) $('ftStackMass').value = o.mbin;
      if (o.units) $('ftStackUnits').value = o.units;
      sweepChanged(); stackChanged();
      return was;
    }
    // ---------------------------------------------------------------- the cluster stack
    /** The stack sweep's playhead: each frame, the bin of the part that sounds (by the audio clock) is the plot's cursor. */
    function startPlayhead(sched, r) {
      st.sweep = { sched, r, key: selKey() };
      const tick = () => {
        st.anim = 0;
        if (!st.sweep || st.sweep.sched !== sched) return;
        const ctx = host.audio.ctx, t = ctx ? ctx.currentTime : 0;
        let k = null;
        sched.parts.forEach((p, i) => {
          const x = (t - r.parts[i].t) / p.dur;
          if (x >= 0 && x < 1) k = Math.min(p.rec.mean.length - 1, Math.floor(x * p.rec.mean.length));
        });
        if (k !== null && k !== st.cursor) { st.cursor = k; drawStack(); }
        st.anim = frame(tick);
      };
      st.anim = frame(tick);
    }
    function endPlayhead() { if (st.sweep) { st.sweep = null; st.cursor = null; } }
    /** The selection a stack sweep plays (the band only where it matters: the tSZ, the CIB, the Total and white noise). */
    function selKey() {
      if (TW) return [twinStackId(), twinWorld()].join('|');
      const o = stackSel(), b = C.STACK_BANDED.indexOf(o.field) >= 0 || st.playing === 'stackNoise' ? o.band : '';
      return [o.field, b, o.world, o.mbin, o.units].join('|');
    }
    /** The selection changed (a menu, the band or the sky): a stack sweep of the old one stops, and the section redraws. */
    function stackChanged() { if (st.sweep && st.sweep.key !== selKey()) stop(); show(); }
    /** The selection a histogram or conditional sweep plays: the pair (cond); the field's voice and its histogram (hist: the
     *  band for the tSZ, the CIB and the Total, the computed step for the residual; SkyCore histKey); the voice and the band
     *  (noise: the band's SO-like sigma). */
    function sweepSel(kind) {
      const s = host.state(), f = field();
      if (TW) return 'hist|' + f + '|' + (f === 'dT_tsz' ? s.band : '');
      return kind === 'cond' ? 'cond|' + $('ftPair').value : kind === 'noise' ? 'noise|' + f + '|' + s.band : 'hist|' + f + '|' + C.histKey(f, s.band, s.alpha);
    }
    /** The Field or Pair menu, the voices the Field menu follows, the band or the knob changed: a histogram or conditional
     *  sweep of the old selection stops (as a stack sweep does), so its note never names a field it is not playing. */
    function sweepChanged() { if (st.sel && st.playing && !isStack(st.playing) && st.sel !== sweepSel(st.playing)) stop(); }
    /** The Cluster stack's notes, plot, readout and table (once the stacks are in); its white-noise button is off for a
     *  field observed in no band. */
    function drawStack() {
      if (TW) { drawTwinStack(); return; }
      const sel = stackSel();
      $('ftStackNoise').disabled = C.STACK_NO_NOISE.indexOf(sel.field) >= 0;
      if ($('ftStackField').value !== sel.field) $('ftStackField').value = sel.field;
      if (!st.stacks) return;
      const part = isStack(st.playing) && st.part && typeof st.part === 'object' ? st.part : null;
      const info = C.stackInfoText(st.stacks, sel.field), note = C.stackText(Object.assign({}, sel, { playing: part }));
      if ($('ftStackInfo').textContent !== info) $('ftStackInfo').textContent = info;
      if ($('ftStackNote').textContent !== note) $('ftStackNote').textContent = note;
      const noise = st.playing === 'stackNoise' && st.sweep ? st.sweep.sched.parts[0].rec : null;
      const html = C.stackPlotHTML(Object.assign({}, sel, { noise, cursor: st.cursor, playing: part ? part.pos : null }));
      if (html !== st.html) { st.html = html; $('ftStackPlot').innerHTML = html; $('ftStackTable').innerHTML = C.stackTableHTML(Object.assign({}, sel, { noise })); }
      const rd = st.cursor != null ? C.stackReadText(Object.assign({}, sel, { noise }), st.cursor) : 'Point at or tap the plot, or focus it and use the arrow keys, to read a bin.';
      if ($('ftStackRead').textContent !== rd) $('ftStackRead').textContent = rd;
    }
    /** The digital twin's stack section: its notes, plot, readout and table (SkyCore twinStack*). */
    function drawTwinStack() {
      if (!st.stacks) return;
      const id = twinStackId(), w = twinWorld(), part = isStack(st.playing) && st.part && typeof st.part === 'object' ? st.part : null;
      if (id && $('ftStackField').value !== id) $('ftStackField').value = id;
      const info = 'The digital twin\'s stacks: the paper\'s kSZ at the LRGs and κ round its haloes.', note = C.twinStackText(st.stacks, id, { world: w, playing: part });
      if ($('ftStackInfo').textContent !== info) $('ftStackInfo').textContent = info;
      if ($('ftStackNote').textContent !== note) $('ftStackNote').textContent = note;
      const html = C.twinStackPlotHTML(st.stacks, id, { world: w, cursor: st.cursor });
      if (html !== st.html) { st.html = html; $('ftStackPlot').innerHTML = html; $('ftStackTable').innerHTML = C.twinStackTableHTML(st.stacks, id, { world: w }); }
      const rd = st.cursor != null ? C.twinStackReadText(st.stacks, id, st.cursor, { world: w }) : 'Point at or tap the plot, or focus it and use the arrow keys, to read a bin.';
      if ($('ftStackRead').textContent !== rd) $('ftStackRead').textContent = rd;
    }
    /** The number of radius bins of the stack shown. */
    function stackBins() { if (!TW) return C.STACK.bins; const pr = st.stacks && C.twinStackPair(st.stacks, twinStackId(), twinWorld()); return pr ? pr.r.length : 0; }
    /** The bin under a pointer event on the plot (its x across the plot's width, in the SVG's user units). */
    function plotBin(e) {
      if (TW) {
        const el = $('ftStackPlot'), rc = el.getBoundingClientRect(), n = stackBins(), L = C.STACK_PLOT;
        if (!st.stacks || !(rc.width > 0) || n < 1) return null;
        const x = (e.clientX - rc.left) / rc.width * L.w, f = (x - L.ml) / (L.w - L.ml - L.mr);
        return Math.max(0, Math.min(n - 1, Math.round(f * (n - 1))));
      }
      const sel = stackSel(), el = $('ftStackPlot'), rc = el.getBoundingClientRect();
      if (!st.stacks || !(rc.width > 0)) return null;
      const lay = C.stackPlotLayout(sel, C.stackSeries(sel));
      return C.stackBinAt(lay, (e.clientX - rc.left) / rc.width * C.STACK_PLOT.w);
    }
    // ---------------------------------------------------------------- the scale chord (Strike)
    /** The white noise voice slot k strikes in the band (SkyCore.strikeNoiseMap: the SO-like pixel sigma), made once. */
    function strikeNoise(s, k) {
      const key = s.band + '|' + k;
      return st.noiseMaps[key] || (st.noiseMaps[key] = C.strikeNoiseMap({ nside: s.meta.value_maps.nside,
        sigma: C.pixelNoise(s.meta, s.band, C.HIST_SWEEP.noise), voice: k, band: s.band }));
    }
    /** [voice, map] of the voices that strike (SkyCore.strikeVoices), the map null while it loads. */
    function strikeMaps() {
      const s = host.state();
      if (!s.meta) return [];
      return C.strikeVoices(s.comps).map((c, k) => [c, st.strike === 'noise' ? strikeNoise(s, k) : s.store ? s.store.get(c, s.band) : null]);
    }
    /** A map's calibration: at once (sync: a click) or in steps of 1024 pixels between tasks, so a moving ear's audio clock
     *  never waits (null until done). */
    function calFor(map, sync) {
      let c = st.cals.get(map);
      if (!c) { c = C.createChordCalibration(C.pixelReader(map), map.nside, TW ? { radii: C.chordRadiiRad(true) } : undefined); st.cals.set(map, c); }   // (the digital twin: its discs)
      if (c.done) return c.result();
      if (sync) { c.step(); if (c.running) { c.running = false; st.calBusy--; st.calRun.delete(map); } show(); return c.result(); }
      if (!c.running) {
        c.running = true; st.calBusy++; st.calRun.set(map, c);
        const go = () => { if (!c.running) return; if (c.step(1024)) { c.running = false; st.calBusy--; st.calRun.delete(map); show(); } else setTimeout(go, 0); };
        setTimeout(go, 0); show();
      }
      return null;
    }
    /** The calibrations under way of maps that no longer strike (the knob moved on, a voice, the band or the sky changed,
     *  Strike went off) pause, so a dragged knob does not queue one per step; each resumes where it was if its map strikes
     *  again. */
    function calPrune() {
      const keep = new Set(st.strike ? strikeMaps().map((x) => x[1]) : []);
      for (const [m, c] of st.calRun) if (!keep.has(m)) { c.running = false; st.calBusy--; st.calRun.delete(m); }
    }
    /** The strikes at sky of the voices that strike whose map and calibration are ready (SkyCore.strikeAt). */
    function chordsAt(sky, sync) {
      const out = [], gate = host.state().gate;
      for (const [comp, map] of strikeMaps()) {
        const cal = map && calFor(map, sync), ch = cal && C.strikeAt(comp, map, cal, sky.theta, sky.phi);
        if (!ch) continue;
        if (gate) { const g = gate(comp, sky); if (!(g > 0)) continue; for (const p of ch.partials) p.amp *= g; }   // (the digital twin: its gate)
        out.push(ch);
      }
      return out;
    }
    function strikeWorld() { return st.strike === 'noise' ? 'noise' : host.state().world; }
    /** A click (or Enter) with Strike on: the strikes at sky, played at once (opts.position: the globe's direction), in place
     *  of the voices' notes. Returns {chords, say (the live region's words)} or null with Strike off. */
    function strike(sky, opts) {
      if (!st.strike) return null;
      host.audio.ensure();
      const chords = chordsAt(sky, true), world = strikeWorld();
      if (chords.length) host.audio.playStrike(chords, opts);
      st.last = { chords, world }; show();
      return { chords, say: C.strikeSay(chords, world) };
    }
    /** The moving ear's strikes (SkyAudio scanStart fns.strikes): one every CHORD.period s, the first at its first sample. */
    function scanStrikes(s) {
      if (!st.strike) return [];
      const every = Math.max(1, Math.round(C.CHORD.period * (host.controlRate || 40)));
      return (st.tick++ % every) === 0 ? chordsAt(s, false) : [];
    }
    /** A Strike button: its mode on (the other off), or off when it is on; the voices' maps start their calibrations. */
    function setStrike(mode) { if (TW && mode === 'noise') return; setStrikeMode(st.strike === mode ? null : mode); }   // (the digital twin: no white noise)
    /** Strike set to a mode (null: off; a tour's step and its end). */
    function setStrikeMode(mode) {
      mode = mode === 'sky' || mode === 'noise' ? mode : null;
      if (mode === st.strike) return;
      st.strike = mode; st.tick = 0; st.last = null;
      calPrune();
      if (st.strike) for (const [, m] of strikeMaps()) if (m) calFor(m, false);
      show();
      if (host.onStrike) host.onStrike(st.strike);
    }

    /** The menu, the buttons (pressed while their sweep sounds, busy while it waits for the data), the notes and the
     *  Cluster stack. */
    function show() {
      const s = host.state(), f = field();
      if ($('ftField').value !== f) $('ftField').value = f;
      for (const k in BTN) {
        const b = $(BTN[k]), on = st.playing === k;
        b.classList.toggle('active', on); b.setAttribute('aria-pressed', on);
        if (st.busy === k) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy');
      }
      if (s.meta) drawStack();
      for (const k in SBTN) { const b = $(SBTN[k]), on = st.strike === k; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); }
      const sn = C.strikeNote({ mode: st.strike, comps: s.comps, world: s.world, band: s.band, last: st.last, loading: st.calBusy > 0, twin: TW });
      if ($('ftStrikeNote').textContent !== sn) $('ftStrikeNote').textContent = sn;
      // the notes keep their opening text until the data are in; the histogram's says what the field's surrogate is (the markup
      // holds the CMB's, so it is written only for a field whose surrogate differs, and once written it follows the field)
      if (TW) { showTwin(s); return; }
      if (!st.hist) {
        const o = C.histOpenText(f, s.alpha);
        if (st.openSet || o !== C.histOpenText('dT_cmblens', 0)) { st.openSet = true; if ($('ftHistNote').textContent !== o) $('ftHistNote').textContent = o; }
      }
      if (!st.hist || !s.meta) return;
      const r = C.findHist(st.hist, 'real', f, s.band, s.alpha), t = C.findHist(st.hist, 'surrogate', f, s.band, s.alpha);
      const hp = st.playing === 'hist' || st.playing === 'noise' ? st.part : null;
      const ht = r && t ? C.histSweepText({ comp: f, band: s.band, alpha: s.alpha, real: r, surrogate: t, noise: C.pixelNoise(s.meta, s.band, C.HIST_SWEEP.noise),
        playing: hp, noiseField: st.playing === 'noise' ? st.noise[s.band] : null }) : 'No histogram of ' + C.histFieldName(f, s.band, s.alpha) + '.';
      if ($('ftHistNote').textContent !== ht) $('ftHistNote').textContent = ht;
      const pc = C.findCond(st.hist, $('ftPair').value);
      const ct = pc ? C.condSweepText(pc, st.playing === 'cond' ? st.part : null) : 'No such pair.';
      if ($('ftCondNote').textContent !== ct) $('ftCondNote').textContent = ct;
    }
    /** The digital twin's histogram note (SkyCore twinHistText once the file is in). */
    function showTwin(s) {
      const f = twinField();
      let t;
      if (!st.hist) t = '5 s from the field\'s lowest value to its highest: pitch follows the value, loudness the fraction of the footprint there. Then the same on each other sky the file has.';
      else if (!f) t = 'No histogram of this field.';
      else {
        const fs = f.worlds.map((w) => C.findHist(st.hist, w, f.comp, s.band, 0));
        t = fs.every(Boolean) ? C.twinHistText({ field: f, fields: fs, band: s.band, playing: st.playing === 'hist' ? st.part : null }) : 'No histogram of ' + f.label + '.';
      }
      if ($('ftHistNote').textContent !== t) $('ftHistNote').textContent = t;
      if ($('ftCondNote').textContent !== C.TWIN_OFF.cond) $('ftCondNote').textContent = C.TWIN_OFF.cond;
    }
    /** A control greyed on the digital twin (SkyCore TWIN_OFF): aria-disabled (a button or link keeps focus) or disabled (a
     *  menu), the reason as its title; pressing it says the reason and does nothing else. */
    function off(el, reason) {
      if (!el) return;
      el.setAttribute('title', reason); el.classList.add('is-off');
      if (el.tagName === 'SELECT') { el.disabled = true; return; }
      el.setAttribute('aria-disabled', 'true');
      el.addEventListener('click', (e) => { e.preventDefault(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); host.setHint(reason); host.say(reason); }, true);
    }
    /** The digital twin's menus: the histogram fields (SkyCore twinHistFields), the stack choices once its file is in. */
    function twinMenus() {
      const fm = $('ftField');
      fm.innerHTML = C.twinHistFields(null).map((f) => '<option value="' + f.key + '">' + f.label + '</option>').join('');
      fm.title = 'The field whose histogram the sweep plays (the tSZ in the toolbar\'s band); until you choose one, the first voice on';
      $('ftHist').textContent = 'Each sky in turn'; $('ftHist').setAttribute('aria-label', 'Each sky in turn: histogram sweep');
      $('ftHist').title = 'The field\'s histogram on each sky the file has (the digital twin, its surrogate, or the observed map), 5 s each; press again to stop';
      for (const id of ['ftNoise', 'ftStrikeNoise', 'ftStackNoise']) off($(id), C.TWIN_OFF.noise);
      for (const id of ['ftPair', 'ftCond']) off($(id), C.TWIN_OFF.cond);
      for (const id of ['ftTour', 'ftTourBtn', 'ftTourLink']) off($(id), C.TWIN_OFF.tours);
      if ($('ftTourNote')) $('ftTourNote').textContent = C.TWIN_OFF.tours;
      off($('ftStackMass'), C.TWIN_OFF.stackMass); off($('ftStackUnits'), C.TWIN_OFF.stackUnits);
      $('ftStack').textContent = 'Signal, then control'; $('ftStack').setAttribute('aria-label', 'Signal, then control: stack sweep');
      $('ftStack').title = 'The stacked profile from the centre to the edge, 4 s, then its control; press again to stop';
      $('ftStackSum').textContent = 'Stacks'; $('ftStackSum').title = 'The digital twin\'s stacks: the kSZ at the DESI LRGs and κ round its haloes; opening this loads them';
      $('ftStackField').title = 'The stack and its control';
      $('ftStackInfo').textContent = 'Opening this loads the stacks (9 kB).';
      // the popover's two notes that state HalfDome's surrogate and stack (no ids: found by their words)
      const notes = typeof document !== 'undefined' && document.querySelectorAll ? Array.from(document.querySelectorAll('#ftSet p.note')) : [];
      for (const p of notes) {
        const t = p.textContent || '';
        if (/^Beyond the power spectrum/.test(t)) p.textContent = 'Beyond the power spectrum: summaries of the footprint, not positions. The surrogate is a resimulation from random phases, not an exact-spectrum copy.';
        else if (/^Correlations with the halo catalogue/.test(t)) p.textContent = 'The kSZ stack is the paper\'s estimator at the LRGs; its controls swap the digital twin\'s velocities for others or shuffle their signs. The κ rings compare the haloes with random points in the footprint.';
      }
    }
    function twinStackMenu() {
      const fm = $('ftStackField');
      fm.innerHTML = C.twinStackOptions(st.stacks).map((o) => '<option value="' + o.id + '">' + o.label + '</option>').join('');
      fm.value = twinStackId();
    }
    function isOpen() { return !!$('ftSet').open; }
    function open() { $('ftSet').open = true; }
    function close(refocus) { $('ftSet').open = false; if (refocus) $('ftSum').focus(); }

    $('ftField').addEventListener('change', (e) => { st.picked = e.target.value; sweepChanged(); show(); });
    $('ftPair').addEventListener('change', () => { sweepChanged(); show(); });
    for (const k in BTN) $(BTN[k]).addEventListener('click', () => play(k));
    for (const k in SBTN) $(SBTN[k]).addEventListener('click', () => setStrike(k));
    $('ftDone').addEventListener('click', () => close(true));
    // the Cluster stack: opening its section fetches the stacks (once); its menus redraw it; the plot's readout follows the
    // pointer (or a tap), and the arrow keys (Home, End) step through the bins and say the bin in the live region
    $('ftStackSec').addEventListener('toggle', () => {
      if (!$('ftStackSec').open) return;
      loadStacks().then(() => show()).catch((err) => { host.setHint('field tools unavailable: ' + err.message); });
    });
    $('ftStackField').addEventListener('change', (e) => { st.stackPicked = e.target.value; stackChanged(); });
    for (const id of ['ftStackMass', 'ftStackUnits']) $(id).addEventListener('change', () => stackChanged());
    const point = (e) => { const k = plotBin(e); if (k !== null && k !== st.cursor) { st.cursor = k; show(); } };
    $('ftStackPlot').addEventListener('pointermove', point);
    $('ftStackPlot').addEventListener('pointerdown', point);              // a tap on a touch screen
    // the pointer leaving clears the readout (not a lifted finger: a tap keeps its bin)
    $('ftStackPlot').addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch' && !st.sweep && st.cursor !== null) { st.cursor = null; show(); } });
    $('ftStackPlot').addEventListener('keydown', (e) => {
      if (!st.stacks) return;
      const nb = stackBins(), c = st.cursor;
      if (!nb) return;
      const k = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? Math.min(nb - 1, c === null ? 0 : c + 1)
        : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? Math.max(0, c === null ? 0 : c - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? nb - 1 : null;
      if (k === null) return;
      e.preventDefault(); st.cursor = k; show();
      host.say(TW ? C.twinStackReadText(st.stacks, twinStackId(), k, { world: twinWorld() }) : C.stackReadText(stackSel(), k));
    });
    $('ftSet').addEventListener('toggle', () => { if (isOpen()) { if (host.onOpen) host.onOpen(); show(); } });
    // Tours: Start hands the chosen tour to the page; without a page that runs tours, the link opens it in the Sky Explorer
    const tourLink = () => { const l = $('ftTourLink'); if (l && !TW) l.setAttribute('href', 'sky.html' + C.hashWithTour('', $('ftTour').value, 1)); };
    if (TW) { twinMenus(); if ($('ftTourLink')) $('ftTourLink').removeAttribute('href'); }
    if ($('ftTour')) {
      $('ftTour').addEventListener('change', tourLink);
      if ($('ftTourBtn')) $('ftTourBtn').addEventListener('click', () => { if (host.onTour) host.onTour($('ftTour').value); });
      tourLink();
    }
    /** The Tours menu shows tour id (a tour opened by a link). */
    function tourMenu(id) { if ($('ftTour') && C.tourById(id)) { $('ftTour').value = id; tourLink(); } }
    show();
    /** A refresh (the voices, the band, the sky or the knob changed): the notes, with Strike on the new maps' calibrations
     *  (those of maps no longer struck pause: calPrune), a histogram or conditional sweep of another selection stops
     *  (sweepChanged), and the Cluster stack (a stack sweep of another band or sky stops). */
    function refresh() {
      calPrune();
      if (st.strike) for (const [, m] of strikeMaps()) if (m) calFor(m, false);
      sweepChanged(); stackChanged();
    }
    return { open, close, isOpen, stop, play, select, defaults: DEFAULTS, refresh, playing: () => st.playing || st.busy, state: st,
      strikeMode: () => st.strike, setStrikeMode, strike, scanStrikes, resetStrikes: () => { st.tick = 0; },
      loadHist: load, loadStacks, tourMenu };
  }

  const api = { create };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SkyFieldTools = api;
})(typeof self !== 'undefined' ? self : this);
