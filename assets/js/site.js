/* Light/dark switch, top bar over the opening, and the opening film. No dependencies. */
(() => {
  const root = document.documentElement, body = document.body;
  const store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch (e) { return null; } };

  // light / dark
  const paintTheme = dark => dark ? root.setAttribute('data-theme', 'dark') : root.removeAttribute('data-theme');
  document.querySelector('.theme').addEventListener('click', () => {
    const dark = root.dataset.theme !== 'dark';
    paintTheme(dark); store('theme', dark ? 'dark' : 'light');
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', e => { if (!store('theme')) paintTheme(e.matches); });

  addEventListener('load', () => setTimeout(() => root.classList.add('loaded'), 300));

  const hero = document.querySelector('.hero');
  if (!hero || !('IntersectionObserver' in window)) return;

  // the bar is transparent while it sits on the opening
  const bar = document.querySelector('.bar');
  const edge = () => body.classList.toggle('at-top', hero.getBoundingClientRect().bottom > bar.offsetHeight);
  edge(); addEventListener('scroll', edge, { passive: true }); addEventListener('resize', edge);

  // the film: starts in black, plays once, comes to rest on the still (its own last frame)
  if (!hero.dataset.film) return;
  const btn = hero.querySelector('.hero__toggle'), label = hero.querySelector('.hero__label'), media = hero.querySelector('.hero__media');
  const loop = hero.dataset.loop === 'true';
  let want = hero.classList.contains('is-film'), ended = false, inView = false, video = null, slow = 0;
  const showStill = () => hero.classList.remove('is-film');
  const paint = () => {
    btn.hidden = false;
    label.textContent = ended ? 'Replay film' : want ? 'Pause film' : 'Play film';
    btn.classList.toggle('is-paused', ended || !want);
  };
  const fail = () => { clearTimeout(slow); showStill(); if (video) video.remove(); video = null; btn.hidden = true; want = false; };
  const build = () => {
    const tall = matchMedia('(orientation: portrait) and (max-width: 767px)').matches;
    video = document.createElement('video');
    video.muted = video.defaultMuted = video.playsInline = true;
    video.setAttribute('muted', ''); video.setAttribute('playsinline', '');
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
      if (p) p.catch(e => { if (e.name === 'NotAllowedError') { clearTimeout(slow); want = false; showStill(); paint(); } });
    } else if (video && !go && !video.paused) video.pause();
    if (video || !want) paint();
  };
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
