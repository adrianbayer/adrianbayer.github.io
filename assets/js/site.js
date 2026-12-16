/* Light/dark switch, top bar over the opening, and the opening film. No dependencies. */
(() => {
  const root = document.documentElement, body = document.body;
  const store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch (e) { return null; } };

  // dark unless the visitor picks light
  document.querySelector('.theme').addEventListener('click', () => {
    const light = root.dataset.theme !== 'light';
    if (light) root.dataset.theme = 'light'; else delete root.dataset.theme;
    store('look', light ? 'light' : 'dark');
  });

  // pictures that dissolve into each other (the five HalfDome maps)
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const cycle = (box, every, onchange) => {
    const pics = [...box.querySelectorAll('img')]; let at = -1, timer = 0;
    const load = n => { const p = pics[n % pics.length]; if (p.dataset.src) { p.src = p.dataset.src; delete p.dataset.src; } return p; };
    const show = n => { const p = load(n); return (p.decode ? p.decode().catch(() => {}) : Promise.resolve()).then(() => { at = n % pics.length; const old = pics.find(x => x !== p && x.classList.contains('is-on')); pics.forEach(x => { x.classList.toggle('is-under', x === old); x.classList.toggle('is-on', x === p); }); if (onchange) onchange(p.dataset.label); load(at + 1); }); };
    return { load, show, hide() { at = -1; pics.forEach(x => x.classList.remove('is-on', 'is-under')); },
      start() { if (!timer) timer = setInterval(() => show(at + 1), every); }, stop() { clearInterval(timer); timer = 0; } };
  };
  if ('IntersectionObserver' in window) document.querySelectorAll('.skies').forEach(box => {
    const at = box.closest('.banner') || box, btn = at.querySelector('.skies__btn'), name = at.querySelector('.skies__label'), c = cycle(box, at === box ? 4500 : 6000, t => { name.textContent = t; });
    let want = !still.matches, seen = false, begun = false;
    const sync = () => {
      if (want && seen && !document.hidden) { if (!begun) { begun = true; c.show(0); } c.start(); } else c.stop();
      btn.hidden = false; btn.classList.toggle('is-paused', !want); btn.setAttribute('aria-label', want ? 'Pause the maps' : 'Play the maps');
    };
    btn.addEventListener('click', e => { e.preventDefault(); want = !want; sync(); });
    document.addEventListener('visibilitychange', sync);
    new IntersectionObserver(es => { seen = es[es.length - 1].isIntersecting; sync(); }, { threshold: .25 }).observe(box);
  });

  addEventListener('load', () => setTimeout(() => root.classList.add('loaded'), 300));

  // the bar is transparent while it sits on the opening or on a page header
  const hero = document.querySelector('.hero'), top = hero || document.querySelector('.banner'), bar = document.querySelector('.bar');
  if (!top) return;
  const edge = () => body.classList.toggle('at-top', top.getBoundingClientRect().bottom > bar.offsetHeight);
  edge(); addEventListener('scroll', edge, { passive: true }); addEventListener('resize', edge);

  // the film: starts in black, plays once, comes to rest on the still (its own last frame)
  if (!hero || !hero.dataset.film || !('IntersectionObserver' in window)) return;
  const btn = hero.querySelector('.hero__toggle'), sound = hero.querySelector('.hero__sound'), media = hero.querySelector('.hero__media');
  const silentStart = +hero.dataset.silentStart || 0;      // without sound, skip the dark opening words
  let want = hero.classList.contains('is-film'), ended = false, muted = store('sound') === 'off', blocked = false, heard = false, inView = false, video = null, slow = 0;
  // after the film: the same screen dissolves into the HalfDome sky, one map after another
  const again = hero.querySelector('.hero__again'), credit = hero.querySelector('.hero__credit'), filmCredit = credit.textContent;
  const sky = cycle(hero.querySelector('.hero__skies'), 6000, t => { if (maps) credit.textContent = 'HalfDome simulation: ' + t; });
  let maps = false, turning = false;
  const showStill = () => hero.classList.remove('is-film');
  const paint = () => {
    const say = (b, word) => { b.hidden = false; b.querySelector('.hero__label').textContent = word; b.setAttribute('aria-label', word + ' film'); };
    const on = maps ? turning : want && !ended;
    say(btn, maps ? (turning ? 'Pause' : 'Play') : ended ? 'Replay' : want ? 'Pause' : 'Play'); btn.classList.toggle('is-paused', !on);
    if (maps) btn.setAttribute('aria-label', turning ? 'Pause the maps' : 'Play the maps');
    say(sound, muted ? 'Unmute' : 'Mute'); sound.classList.toggle('is-muted', muted); sound.hidden = maps; again.hidden = !maps;
  };
  const fail = () => { clearTimeout(slow); showStill(); if (video) video.remove(); video = null; btn.hidden = sound.hidden = true; want = false; };
  const rewind = () => { video.currentTime = muted ? silentStart : 0; };
  const build = () => {
    const tall = matchMedia('(orientation: portrait) and (max-width: 767px)').matches;
    video = document.createElement('video');
    video.playsInline = true; video.muted = muted; video.setAttribute('playsinline', '');
    video.disablePictureInPicture = video.disableRemotePlayback = true;
    video.tabIndex = -1; video.preload = 'auto';
    video.addEventListener('playing', () => { clearTimeout(slow); if (!video.muted) heard = true; hero.classList.add('is-film'); });
    video.addEventListener('ended', () => { ended = true; want = false; maps = turning = true; sky.show(0); sync(); });
    video.addEventListener('timeupdate', () => { if (video.currentTime > 16) sky.load(0); });
    video.addEventListener('error', fail);
    video.src = tall ? hero.dataset.filmPhone : hero.dataset.film;
    media.prepend(video); rewind();
    video.addEventListener('loadedmetadata', () => { if (muted && video.currentTime < silentStart) rewind(); }, { once: true });
    slow = setTimeout(showStill, 6000);                         // slow network: do not leave a black screen
  };
  const sync = () => {
    const go = want && inView && !document.hidden;
    if (go && !video) build();
    if (video && go && video.paused) {
      const p = video.play();
      if (p) p.catch(e => {
        if (e.name !== 'NotAllowedError') return;
        if (!video.muted) { muted = video.muted = blocked = true; rewind(); sync(); }      // sound refused: start silent, add it at the first click
        else { clearTimeout(slow); want = false; showStill(); paint(); }
      });
    } else if (video && !go && !video.paused) video.pause();
    if (maps && turning && inView && !document.hidden) sky.start(); else sky.stop();
    if (video || !want) paint();
  };
  sound.addEventListener('click', () => {
    muted = !muted; blocked = false; store('sound', muted ? 'off' : 'on'); if (video) video.muted = muted;
    if (!muted) { if (!heard && video) video.currentTime = 0; heard = true; want = true; }   // sound for the first time: from the first words
    sync();
  });
  // browsers allow sound only after a click or tap; the first one anywhere on the page turns it on
  document.addEventListener('click', e => {
    const link = e.target.closest('a[href]');
    if (!blocked || e.target.closest('.hero__sound') || (link && !link.hash)) return;   // links that leave the page do not count
    blocked = muted = false; if (!video) return;
    video.muted = false;
    if (!maps && !heard && !e.target.closest('.hero__btn')) { video.currentTime = 0; heard = true; }
    paint();
  });
  again.addEventListener('click', () => { maps = turning = ended = false; want = true; sky.stop(); sky.hide(); credit.textContent = filmCredit; rewind(); if (!muted) heard = true; sync(); });
  btn.addEventListener('click', () => {
    if (maps) { turning = !turning; }
    else { want = !want; store('film', want ? 'play' : 'pause'); }
    sync();
  });
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', e => { if (e.matches) { want = false; sync(); } });
  document.addEventListener('visibilitychange', sync);
  addEventListener('pageshow', sync);
  const watch = () => new IntersectionObserver(es => { inView = es[es.length - 1].intersectionRatio >= 0.25; sync(); }, { threshold: [0, 0.25] }).observe(hero);
  // arriving at /#news: let the browser jump first, so the film is not downloaded for nothing
  if (location.hash.length > 1 && document.readyState !== 'complete') addEventListener('load', () => setTimeout(watch, 150)); else watch();
})();
