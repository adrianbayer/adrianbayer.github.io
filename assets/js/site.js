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

  addEventListener('load', () => setTimeout(() => root.classList.add('loaded'), 300));

  // the bar is transparent while it sits on the opening or on a page header
  const hero = document.querySelector('.hero'), top = hero || document.querySelector('.banner'), bar = document.querySelector('.bar');
  if (!top) return;
  const edge = () => body.classList.toggle('at-top', top.getBoundingClientRect().bottom > bar.offsetHeight);
  edge(); addEventListener('scroll', edge, { passive: true }); addEventListener('resize', edge);

  // the film: starts in black, plays once, comes to rest on the still (its own last frame)
  if (!hero || !hero.dataset.film || !('IntersectionObserver' in window)) return;
  const btn = hero.querySelector('.hero__toggle'), sound = hero.querySelector('.hero__sound'), media = hero.querySelector('.hero__media');
  const loop = hero.dataset.loop === 'true';
  let want = hero.classList.contains('is-film'), ended = false, muted = store('sound') === 'off', blocked = false, inView = false, video = null, slow = 0;
  const showStill = () => hero.classList.remove('is-film');
  const paint = () => {
    const say = (b, word) => { b.hidden = false; b.querySelector('.hero__label').textContent = word; b.setAttribute('aria-label', word + ' film'); };
    say(btn, ended ? 'Replay' : want ? 'Pause' : 'Play'); btn.classList.toggle('is-paused', ended || !want);
    say(sound, muted ? 'Unmute' : 'Mute'); sound.classList.toggle('is-muted', muted);
  };
  const fail = () => { clearTimeout(slow); showStill(); if (video) video.remove(); video = null; btn.hidden = sound.hidden = true; want = false; };
  const build = () => {
    const tall = matchMedia('(orientation: portrait) and (max-width: 767px)').matches;
    video = document.createElement('video');
    video.playsInline = true; video.muted = muted; video.setAttribute('playsinline', '');
    video.disablePictureInPicture = video.disableRemotePlayback = true;
    video.tabIndex = -1; video.preload = 'auto'; video.loop = loop;
    video.addEventListener('playing', () => { clearTimeout(slow); hero.classList.add('is-film'); });
    video.addEventListener('ended', () => { ended = true; want = false; showStill(); paint(); });
    video.addEventListener('error', fail);
    video.src = tall ? hero.dataset.filmPhone : hero.dataset.film;
    media.prepend(video);
    slow = setTimeout(showStill, 6000);                         // slow network: do not leave a black screen
  };
  const sync = () => {
    const go = want && inView && !document.hidden;
    if (go && !video) build();
    if (video && go && video.paused) {
      const p = video.play();
      if (p) p.catch(e => {
        if (e.name !== 'NotAllowedError') return;
        if (!video.muted) { muted = video.muted = blocked = true; sync(); }      // sound refused: start silent, add it at the first click
        else { clearTimeout(slow); want = false; showStill(); paint(); }
      });
    } else if (video && !go && !video.paused) video.pause();
    if (video || !want) paint();
  };
  sound.addEventListener('click', () => {
    muted = !muted; blocked = false; store('sound', muted ? 'off' : 'on'); if (video) video.muted = muted;
    if (!muted) { if (ended) { ended = false; video.currentTime = 0; } want = true; }   // asking for sound also plays
    sync();
  });
  // browsers allow sound only after a click or tap; the first one anywhere on the page turns it on
  document.addEventListener('click', e => {
    if (!blocked || e.target.closest('.hero__sound')) return;
    blocked = false; if (!video || ended) return;
    muted = video.muted = false; paint();
  });
  btn.addEventListener('click', () => {
    if (ended) { ended = false; want = true; video.currentTime = 0; }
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
