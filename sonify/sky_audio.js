/* sky_audio.js -- the Web Audio engine shared by the sky views (sky.html, globe.html, lightcone.html).
 *
 * Every data-carrying choice is a pure function in sky_core.js; this file only builds the audio
 * graph. Under Node it runs against a mock AudioContext (tests/sky_audio.test.js).
 *
 * Data -> sound (documented in paper/impl_notes/skyviews.md; the pages' Sound key shows the numbers):
 *  - one voice per component, fixed timbre, own register (CMB lowest ... CIB highest);
 *  - pitch from SIGNED dT (hot = high), register centre = the scale's centre value (the map median in the
 *    default scale, 0 muK in the physical ones; the engine receives dT - centre); loudness from |dT - empty|/sigma;
 *  - click: one note per voice, onsets staggered by STAGGER s in register order; optional
 *    reference tone at dT = 0 (register centre) just before each note;
 *  - scan: one continuous oscillator per voice; the path is resampled at a fixed angular spacing
 *    (SkyCore.ScanPath) and one sample is applied per control tick (CONTROL_RATE Hz) with
 *    setTargetAtTime, timed on the audio clock;
 *  - halo sounds (a bell): mass -> pitch (heavier = lower), comoving distance -> level ~ 1/chi, low-pass
 *    and a constant reverb send (falling direct-to-reverberant ratio); optional HRTF position;
 *  - crossfade: when the data under the ear changes (the Real/Surrogate swap; the delensing knob, for the residual's voice
 *    only), every voice still sounding (scan oscillators, click notes) crossfades in XFADE s to the new data at the same
 *    ear, so the A/B is instant;
 *  - rain grains (Rain, during a scan or a sweep): fns.grains(sample) names the extrema the ear passes at that sample
 *    (SkyCore.createRainTracker, grainParams); each is a short note in its voice's timbre (GRAIN: 2 ms rise, 25 ms
 *    exponential decay, 120 ms) on the scan bus, at the sample's audio-clock time, so the grains of one place start
 *    together; level = the voice's level (equal loudness, mute and solo) at the grain's pitch and amplitude;
 *  - 'artistic' halo sound ('hey!' or a recorded clip), off by default, level-normalized;
 *  - the Field tools' sweeps (SkyCore histSweepSchedule, condSweepSchedule, stackSweepSchedule): parts on the audio clock,
 *    each voice an oscillator in its timbre whose frequency and level follow the plan's curves (setValueCurveAtTime), or a
 *    seeded white noise through a bandpass whose centre, Q and level follow them (the conditional spread), on their own bus.
 *  - the Field tools' scale chord (Strike; SkyCore strikeChord): per voice three sines at the chord's partials, each a 2 ms
 *    rise to its level and an exponential decay, all three at one onset; at a click (playStrike, voices STAGGER apart, at the
 *    point's direction on the globe), or along a scan or a sweep (fns.strikes(sample), on the scan bus at the sample's time).
 *    A partial's level: CHORD_BASE times its amplitude (the band's size, data) times equal loudness at its frequency (or
 *    EQ_OFF_TRIM), with the map's Mute and Solo; three partials at full scale sum to one voice's full scale.
 *  - the tours (Field tools: Tours; SkyCore TourPath): a step's path is played as a scan; fns.sample gets each sample of the
 *    path as its third argument, so a hop's silent rest (rest: true) can return voices with no value (their gains go to 0).
 * Gain staging: at the default volume, voices + a halo sound peak below -3 dBFS at 99.9 per cent of sky
 * positions (measured), 3 dB under the safety limiter (threshold 0 dBFS, knee 0, ratio 20, so its
 * Web Audio make-up gain is exactly 1); the limiter only catches the rest.
 */
(function (root, factory) {
  const core = root.SkyCore || (typeof require === 'function' ? require('./sky_core.js') : null);
  const api = factory(core);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SkyAudio = api;
})(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  // Gain staging (measured on the real maps, tests/sky_audio.test.js): with VOICE_BASE 0.3 and the
  // default volume 0.7, the summed peak of all voices at the 99.9th percentile of sky positions plus a
  // coincident halo sound stays below -3 dBFS (0.708), with equal loudness on or off, in every scale mode.
  // The limiter threshold is 0 dBFS with knee 0: a DynamicsCompressorNode applies a make-up gain
  // (1 / curve(1.0))^0.6 to everything (Web Audio spec), which is exactly 1 only when curve(1.0) = 1.
  // (Threshold -3 dB gave curve(1.0) = -2.85 dB, i.e. +1.71 dB above the computed levels.)
  const VOICE_BASE = 0.3;         // full-scale amplitude of one voice (after RMS normalization)
  const EQ_OFF_TRIM = 0.4;        // equal loudness off: same median level as on (measured ratio 0.36-0.42)
  const REF_REL = 0.2;            // reference tone level relative to a full-scale voice
  const EARCON_BASE = 0.25;      // data halo sound (bell) level; the identifier predates the name 'halo sound'
  const LIMIT_DB = 0;             // limiter threshold, dBFS (knee 0, ratio 20 -> unity make-up): a safety net only
  const DEFAULT_VOLUME = 0.7;
  const STAGGER = 0.04;           // s between voice onsets (register order)
  const NOTE_DUR = 0.45;          // s, click note
  const REF_DUR = 0.12, REF_GAP = 0.04;
  const CONTROL_RATE = 40;        // Hz, scan control ticks
  const GLIDE_TAU = 0.4 / CONTROL_RATE;
  const LOOKAHEAD = 0.1;          // s of audio-clock scheduling ahead of currentTime (survives main-thread stalls < 100 ms)
  const HEY_GAIN = 3.55;          // artistic 'hey!' level = the bell's level (peak 50-ms RMS)
  const CLIP_RMS = 0.35, CLIP_PEAK = 1.5;   // user clip: gated RMS target and peak cap (bell units)
  const REVERB = { seconds: 2.0, t60: 1.6, seed: 7, ret: 0.8 };   // DRR ~ +14 dB at chiRef, -2 dB at 3.2 Gpc/h
  const XFADE = 0.02;             // s, the crossfade of a sounding voice when its data changes (Real/Surrogate swap)
  // the Field tools' sweeps: a tone at 0 dB (a histogram's Gaussian peak density; the mean voice) plays FT_BASE, 6 dB
  // under a voice at full scale (the loudest bin of the data is +1.9 dB); the conditioning voice FT_GIVEN of that (-6 dB),
  // under the statistic it carries; the spread's noise band at 0 dB (a spread of one sigma) has the rms of that tone
  const FT_BASE = 0.5 * VOICE_BASE;
  const FT_GIVEN = 0.5;
  const FT_NOISE_S = 2;           // s of seeded white noise, looped, under the noise band
  const FT_NOISE_SEED = 0x51f7;   // its seed (SkyCore.noiseNormal)
  // the scale chord (Strike): one partial at full scale is a third of a voice's, so a voice's three partials together peak at
  // most at one voice's full scale and two voices at two (the gain staging test adds the loudest halo sound)
  const CHORD_BASE = VOICE_BASE / 3;

  function setParam(p, v, t) { if (p.setValueAtTime) p.setValueAtTime(v, t); else p.value = v; }

  function createSkyAudio(options) {
    options = options || {};
    // the scan scheduler's wake-up timer (injectable so tests can drive it on a mock clock);
    // parameter times always come from the audio clock (ctx.currentTime)
    const setI = options.setInterval || ((fn, ms) => setInterval(fn, ms));
    const clearI = options.clearInterval || ((id) => clearInterval(id));
    const E = {
      ctx: null, master: null, limiter: null, reverbIn: null, waves: {},
      volume: options.volume === undefined ? DEFAULT_VOLUME : options.volume,
      eq: options.eq === undefined ? true : !!options.eq,
      ref: !!options.ref, artistic: false,
      mute: new Set(), solo: new Set(),
      clipURL: null, clipBuf: null, clipGain: 0, rec: null,
      notes: [],                  // the click notes that may still sound: {comp, t (onset), rel (release start), o, env, xf, out}
    };
    // hist: the samples applied, from the one sounding now to the last one scheduled ahead ({s, t}; a crossfade
    // applies them again to the new voices); epoch: counts the crossfades (an onSample scheduled before one re-reads)
    // grains: the rain grains scheduled and not yet over ({o, env, t, end}; a crossfade silences those not yet started)
    const scan = { active: false, voices: {}, drones: {}, bus: null, panner: null, timer: null, nextT: 0,
      path: null, fns: null, first: true, comps: [], hist: [], epoch: 0, grains: [] };
    // the Field tools' sweep that sounds: its bus, its sources, its timers (onPart, onEnd) and its end on the audio clock
    const ft = { bus: null, sources: [], timers: [], end: 0, noise: null };

    // ------------------------------------------------------------------ graph
    function ensure() {
      if (E.ctx) {
        if (E.ctx.state === 'suspended' && E.ctx.resume) E.ctx.resume();
        return E.ctx;
      }
      const Ctor = options.AudioContext ||
        (typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext));
      if (!Ctor) return null;
      const ctx = E.ctx = new Ctor();
      E.master = ctx.createGain(); E.master.gain.value = E.volume;
      const L = E.limiter = ctx.createDynamicsCompressor();
      L.threshold.value = LIMIT_DB; L.knee.value = 0; L.ratio.value = 20; L.attack.value = 0.002; L.release.value = 0.15;
      E.master.connect(L); L.connect(ctx.destination);
      // seeded convolution reverb (distance cue for the halo sounds)
      const ir = C.reverbImpulse(ctx.sampleRate, REVERB.seconds, REVERB.t60, REVERB.seed);
      const buf = ctx.createBuffer(2, ir[0].length, ctx.sampleRate);
      buf.getChannelData(0).set(ir[0]); buf.getChannelData(1).set(ir[1]);
      const conv = ctx.createConvolver(); conv.normalize = false; conv.buffer = buf;
      E.reverbIn = ctx.createGain(); E.reverbIn.gain.value = 1;
      const ret = ctx.createGain(); ret.gain.value = REVERB.ret;
      E.reverbIn.connect(conv); conv.connect(ret); ret.connect(E.master);
      for (const comp in C.TIMBRES) {
        const h = C.TIMBRES[comp].harm, real = new Float32Array(h.length + 1), imag = new Float32Array(h.length + 1);
        for (let i = 0; i < h.length; i++) imag[i + 1] = h[i];
        E.waves[comp] = ctx.createPeriodicWave(real, imag, { disableNormalization: true });
      }
      if (E.clipURL) decodeClip(E.clipURL);
      return ctx;
    }

    function audible(comp) { return E.solo.size ? E.solo.has(comp) : !E.mute.has(comp); }
    /** Oscillator gain for a data voice at frequency f with data amplitude a in [0, 1]. */
    function voiceLevel(comp, f, a) {
      if (!audible(comp)) return 0;
      let g = VOICE_BASE * C.timbreRmsScale(C.TIMBRES[comp].harm) * a;
      g *= E.eq ? C.equalLoudnessGain(f) : EQ_OFF_TRIM;
      return g;
    }
    function refLevel(comp) {
      if (!audible(comp)) return 0;
      const f = C.registerCentre(comp);
      return VOICE_BASE * REF_REL * (E.eq ? C.equalLoudnessGain(f) : EQ_OFF_TRIM);
    }
    function sampleParams(s) {
      if (s.value === null || s.value === undefined || !isFinite(s.value)) return null;
      const f = C.voiceFreq(s.comp, s.value, s.pitchScale);
      // s.gate (the DESI digital twin: its gate map at the point, SkyCore.gatedSample): the voice fades out at a mask's edge
      const a = C.voiceAmp(s.value, s.empty, s.sigmaRef) * (s.gate === undefined || s.gate === null ? 1 : s.gate);
      return { f, a, g: voiceLevel(s.comp, f, a) };
    }
    function order(samples) {
      return samples.slice().sort((x, y) => C.VOICE_ORDER_ALL.indexOf(x.comp) - C.VOICE_ORDER_ALL.indexOf(y.comp));
    }

    function setPos(node, pos, t, tau) {
      if (node.positionX) {
        if (tau) {
          node.positionX.setTargetAtTime(pos[0], t, tau); node.positionY.setTargetAtTime(pos[1], t, tau);
          node.positionZ.setTargetAtTime(pos[2], t, tau);
        } else {
          setParam(node.positionX, pos[0], t); setParam(node.positionY, pos[1], t); setParam(node.positionZ, pos[2], t);
        }
      } else if (node.setPosition) node.setPosition(pos[0], pos[1], pos[2]);
    }
    /** HRTF panner at pos. rolloff 0 = direction only (a sky direction is 'at infinity');
     *  rolloff 1 with the inverse model = level ~ refDistance / distance. */
    function makePanner(pos, o) {
      const ctx = E.ctx, p = ctx.createPanner();
      p.panningModel = 'HRTF'; p.distanceModel = 'inverse';
      p.refDistance = (o && o.refDistance) || 1; p.rolloffFactor = (o && o.rolloff) || 0; p.maxDistance = 1e6;
      setPos(p, pos, ctx.currentTime);
      p.connect(E.master);
      return p;
    }
    function setListener(pos, fwd, up) {
      const ctx = E.ctx; if (!ctx) return;
      const L = ctx.listener, t = ctx.currentTime;
      if (L.positionX) {
        setParam(L.positionX, pos[0], t); setParam(L.positionY, pos[1], t); setParam(L.positionZ, pos[2], t);
        setParam(L.forwardX, fwd[0], t); setParam(L.forwardY, fwd[1], t); setParam(L.forwardZ, fwd[2], t);
        setParam(L.upX, up[0], t); setParam(L.upY, up[1], t); setParam(L.upZ, up[2], t);
      } else {
        if (L.setPosition) L.setPosition(pos[0], pos[1], pos[2]);
        if (L.setOrientation) L.setOrientation(fwd[0], fwd[1], fwd[2], up[0], up[1], up[2]);
      }
    }

    function tone(wave, f, g, t, dur, dest) {
      return shapedTone(wave, f, g, t, t + 0.015, t + dur - 0.1, t + dur + 0.1, dest);
    }
    /** A note from t0: a linear rise to g by tUp, held until tRel, then released (time constant 25 ms); stopped at
     *  tStop. It passes through xf, a gain of 1 that a crossfade ramps to 0 (the envelope itself is never cancelled,
     *  so nothing jumps). Returns {o, env, xf}. */
    function shapedTone(wave, f, g, t0, tUp, tRel, tStop, dest) {
      const ctx = E.ctx, o = ctx.createOscillator(), env = ctx.createGain(), xf = ctx.createGain();
      if (wave) o.setPeriodicWave(wave); else o.type = 'sine';
      setParam(o.frequency, f, t0);
      setParam(env.gain, 0, t0);
      env.gain.linearRampToValueAtTime(g, tUp);
      env.gain.setValueAtTime(g, tRel);
      env.gain.setTargetAtTime(0, tRel, 0.025);
      o.connect(env); env.connect(xf); xf.connect(dest);
      o.start(t0); o.stop(tStop);
      o.onended = () => { try { env.disconnect(); xf.disconnect(); } catch (e) { /* already gone */ } };
      return { o, env, xf };
    }

    // ------------------------------------------------------------------ click (point) notes
    /** samples: [{comp, value [muK], empty, pitchScale, sigmaRef}]. opts.position: [x,y,z] for an
     *  HRTF panner (direction only). Returns the schedule (for tests and the readout). */
    function playPoint(samples, opts) {
      const ctx = ensure(); if (!ctx) return null;
      opts = opts || {};
      const out = opts.position ? makePanner(opts.position, { rolloff: 0 }) : E.master;
      const t0 = ctx.currentTime + 0.02, sched = [];
      E.notes = E.notes.filter((n) => n.rel > ctx.currentTime);
      order(samples).forEach((s, k) => {
        const p = sampleParams(s); if (!p) return;
        let t = t0 + k * STAGGER;
        if (E.ref) {
          const gr = refLevel(s.comp);
          if (gr > 0) tone(null, C.registerCentre(s.comp), gr, t, REF_DUR, out);
          t += REF_DUR + REF_GAP;
        }
        if (p.g > 0) E.notes.push(Object.assign({ comp: s.comp, t, rel: t + NOTE_DUR - 0.1, out }, tone(E.waves[s.comp], p.f, p.g, t, NOTE_DUR, out)));
        sched.push({ comp: s.comp, t, f: p.f, a: p.a, g: p.g });
      });
      if (out !== E.master) setTimeout(() => { try { out.disconnect(); } catch (e) { /* gone */ } },
        (NOTE_DUR + 0.5 + sched.length * STAGGER + (E.ref ? REF_DUR + REF_GAP : 0)) * 1000);
      return sched;
    }

    // ------------------------------------------------------------------ the scale chord (Strike)
    /** A partial's level: CHORD_BASE times its amplitude in [0, 1] (data) times equal loudness at f (or EQ_OFF_TRIM); 0 when
     *  the voice is muted (or another soloed). */
    function strikeLevel(comp, f, a) {
      if (!audible(comp)) return 0;
      return CHORD_BASE * a * (E.eq ? C.equalLoudnessGain(f) : EQ_OFF_TRIM);
    }
    /** One partial p (SkyCore.strikeChord: f, amp, attack, decay, dur) of voice comp at audio time t into dest: a sine, a linear
     *  rise to its level over p.attack, then an exponential decay (time constant p.decay), stopped at t + p.dur. A silent
     *  partial makes no node. list (optional): where the scan keeps its short sounds ({o, env, t, end}), so a crossfade silences
     *  those not started yet. Returns the level. */
    function strikePartial(comp, p, t, dest, list) {
      const lv = strikeLevel(comp, p.f, p.amp);
      if (!(lv > 0)) return 0;
      const ctx = E.ctx, o = ctx.createOscillator(), env = ctx.createGain();
      o.type = 'sine'; setParam(o.frequency, p.f, t);
      setParam(env.gain, 0, t);
      env.gain.linearRampToValueAtTime(lv, t + p.attack);
      env.gain.setTargetAtTime(0, t + p.attack, p.decay);
      o.connect(env); env.connect(dest);
      o.start(t); o.stop(t + p.dur);
      o.onended = () => { try { env.disconnect(); } catch (e) { /* gone */ } };
      if (list) list.push({ o, env, t, end: t + p.dur, comp });
      return lv;
    }
    /** Strike at a click: chords (SkyCore.strikeChord, in voice order) from 20 ms from now, voice k STAGGER k s later, all
     *  partials of a voice at one onset. opts.position: [x,y,z] for an HRTF panner (direction only). Returns the schedule
     *  [{comp, t, gains (per partial)}] or null without audio. */
    function playStrike(chords, opts) {
      const ctx = ensure(); if (!ctx) return null;
      opts = opts || {};
      const out = opts.position ? makePanner(opts.position, { rolloff: 0 }) : E.master, t0 = ctx.currentTime + 0.02;
      const sched = chords.map((c, k) => {
        const t = t0 + k * STAGGER;
        return { comp: c.comp, t, gains: c.partials.map((p) => strikePartial(c.comp, p, t, out)) };
      });
      if (out !== E.master) setTimeout(() => { try { out.disconnect(); } catch (e) { /* gone */ } }, (C.CHORD.dur + 0.5 + chords.length * STAGGER) * 1000);
      return sched;
    }

    // ------------------------------------------------------------------ continuous scan
    function makeVoice(comp, t) {
      const ctx = E.ctx, o = ctx.createOscillator(), g = ctx.createGain();
      o.setPeriodicWave(E.waves[comp]);
      setParam(o.frequency, C.registerCentre(comp), t);
      setParam(g.gain, 0, t);
      o.connect(g); g.connect(scan.bus); o.start(t);
      return { o, g, comp };
    }
    function makeDrone(comp, t) {
      const ctx = E.ctx, o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; setParam(o.frequency, C.registerCentre(comp), t);
      setParam(g.gain, 0, t); g.gain.setTargetAtTime(refLevel(comp), t, 0.03);
      o.connect(g); g.connect(scan.bus); o.start(t);
      return { o, g, comp };
    }
    function fadeOut(v, t, fade) {
      v.g.gain.cancelScheduledValues(t); v.g.gain.setTargetAtTime(0, t, fade / 3);
      v.o.stop(t + fade + 0.05);
      v.o.onended = () => { try { v.g.disconnect(); } catch (e) { /* gone */ } };
    }
    /** (Re)build the scan voices for `comps`: new ones fade in (staggered), removed ones fade out. */
    function scanSetComps(comps) {
      if (!scan.active) { scan.comps = comps.slice(); return; }
      const t = E.ctx.currentTime;
      for (const c in scan.voices) if (comps.indexOf(c) < 0) { fadeOut(scan.voices[c], t, 0.08); delete scan.voices[c]; }
      for (const c in scan.drones) if (comps.indexOf(c) < 0 || !E.ref) { fadeOut(scan.drones[c], t, 0.08); delete scan.drones[c]; }
      for (const c of comps) {
        if (!scan.voices[c]) { scan.voices[c] = makeVoice(c, t); scan.voices[c].fresh = true; }
        if (E.ref && !scan.drones[c]) scan.drones[c] = makeDrone(c, t);
      }
      scan.comps = comps.slice();
    }
    /** Start (or retarget) a scan. path: SkyCore.ScanPath (or SkyCore.SweepPath, SkyCore.TourPath: the same interface).
     *  fns.sample(theta, phi, s) -> samples (s: the path's sample itself, e.g. a tour hop's silent rest); fns.grains({theta,
     *  phi}) -> the rain grains of that sample (optional; SkyCore.grainParams each), asked when the sample is scheduled; fns.onSample({theta, phi}, samples, params, grains) at the moment the sample
     *  sounds; fns.strikes({theta, phi}) -> the scale chord's strikes of that sample (optional; SkyCore.strikeChord each), asked
     *  when the sample is scheduled; fns.position(theta, phi) -> [x,y,z] (optional, HRTF direction); fns.onStop(). */
    function scanStart(path, comps, fns) {
      const ctx = ensure(); if (!ctx) return false;
      scan.path = path; scan.fns = fns || {};
      if (!scan.active) {
        scan.bus = ctx.createGain(); scan.bus.gain.value = 1;
        if (scan.fns.position) {
          scan.panner = makePanner([0, 0, -1], { rolloff: 0 });
          scan.bus.connect(scan.panner);
        } else { scan.panner = null; scan.bus.connect(E.master); }
        scan.active = true; scan.voices = {}; scan.drones = {}; scan.hist = [];
        scan.nextT = ctx.currentTime + 0.03;
        scan.timer = setI(tick, 1000 / CONTROL_RATE / 2);
      }
      scanSetComps(comps);
      return true;
    }
    /** The voices' frequencies and gains for the sample at s from time t (gain time constant tau; jump: the frequency
     *  set at t, not glided: a crossfade's new voices; voices: only these, by component, e.g. a crossfade's new ones;
     *  default every voice). Returns {samples, params}. */
    function setVoices(s, t, tau, jump, voices) {
      const samples = scan.fns.sample ? scan.fns.sample(s.theta, s.phi, s) : [];
      const params = {};
      order(samples).forEach((smp, k) => {
        const v = (voices || scan.voices)[smp.comp]; if (!v) return;
        const p = sampleParams(smp);
        const tg = v.fresh ? t + k * STAGGER : t;     // staggered onsets when a voice starts
        v.fresh = false;
        if (!p) { v.g.gain.setTargetAtTime(0, tg, tau); return; }
        if (jump) setParam(v.o.frequency, p.f, t); else v.o.frequency.setTargetAtTime(p.f, t, GLIDE_TAU);
        v.g.gain.setTargetAtTime(p.g, tg, tau);
        params[smp.comp] = p;
      });
      return { samples, params };
    }
    /** One rain grain g (SkyCore.grainParams: comp, f, amp, attack, decay, dur) at audio time t on the scan bus: the voice's
     *  timbre, a linear rise to its level over g.attack, then an exponential decay (time constant g.decay), stopped at
     *  t + g.dur. The level is the voice's (voiceLevel: equal loudness at f, mute and solo); a silent grain makes no node.
     *  Returns the gain or 0. */
    function playGrain(g, t) {
      const lv = voiceLevel(g.comp, g.f, g.amp);
      if (!(lv > 0) || !E.waves[g.comp]) return 0;
      const ctx = E.ctx, o = ctx.createOscillator(), env = ctx.createGain();
      o.setPeriodicWave(E.waves[g.comp]);
      setParam(o.frequency, g.f, t);
      setParam(env.gain, 0, t);
      env.gain.linearRampToValueAtTime(lv, t + g.attack);
      env.gain.setTargetAtTime(0, t + g.attack, g.decay);
      o.connect(env); env.connect(scan.bus);
      o.start(t); o.stop(t + g.dur);
      o.onended = () => { try { env.disconnect(); } catch (e) { /* gone */ } };
      scan.grains.push({ o, env, t, end: t + g.dur, comp: g.comp });
      return lv;
    }
    function applySample(s, t) {
      const { samples, params } = setVoices(s, t, GLIDE_TAU, false);
      for (const c in scan.drones) scan.drones[c].g.gain.setTargetAtTime(refLevel(c), t, GLIDE_TAU);
      if (scan.panner && scan.fns.position) setPos(scan.panner, scan.fns.position(s.theta, s.phi), t, GLIDE_TAU);
      scan.hist.push({ s, t });
      // the rain: every grain of this sample starts at t (no stagger), so grains of one place sound together
      scan.grains = scan.grains.filter((x) => x.end > E.ctx.currentTime);
      const grains = scan.fns.grains ? scan.fns.grains(s) || [] : [];
      for (const g of grains) g.gain = playGrain(g, t);
      // the scale chord (Strike): the strikes of this sample (fns.strikes), each voice STAGGER after the one before
      const strikes = scan.fns.strikes ? scan.fns.strikes(s) || [] : [];
      strikes.forEach((c, k) => { c.t = t + k * STAGGER; c.gains = c.partials.map((p) => strikePartial(c.comp, p, c.t, scan.bus, scan.grains)); });
      if (scan.fns.onSample) {
        const delay = Math.max(0, (t - E.ctx.currentTime) * 1000), epoch = scan.epoch;
        setTimeout(() => {
          const fns = scan.fns; if (!fns || !fns.onSample) return;
          if (epoch === scan.epoch) fns.onSample(s, samples, params, grains);
          else fns.onSample(s, fns.sample ? fns.sample(s.theta, s.phi, s) : [], {}, []);   // the data changed meanwhile
        }, delay);
      }
    }
    /** Drop the history before the sample sounding at time t (keep that one and the ones scheduled after it). */
    function pruneHist(t) { while (scan.hist.length > 1 && scan.hist[1].t <= t) scan.hist.shift(); }
    function tick() {
      if (!scan.active) return;
      const ctx = E.ctx, now = ctx.currentTime;
      pruneHist(now);
      if (scan.nextT < now) scan.nextT = now + 0.005;      // the tab slept or the path was idle
      while (scan.nextT < now + LOOKAHEAD) {
        const s = scan.path.take();
        if (!s) { if (scan.path.inputDone) scanStop(); return; }
        applySample(s, scan.nextT);
        scan.nextT += 1 / CONTROL_RATE;
      }
    }
    function scanStop(fade) {
      if (!scan.active) return;
      fade = fade || 0.08;
      const t = E.ctx.currentTime;
      clearI(scan.timer); scan.timer = null;
      for (const c in scan.voices) fadeOut(scan.voices[c], t, fade);
      for (const c in scan.drones) fadeOut(scan.drones[c], t, fade);
      const bus = scan.bus, pan = scan.panner;
      setTimeout(() => { try { bus.disconnect(); if (pan) pan.disconnect(); } catch (e) { /* gone */ } }, (fade + 0.3) * 1000);
      scan.voices = {}; scan.drones = {}; scan.hist = []; scan.grains = []; scan.active = false;
      const fns = scan.fns; scan.fns = null;
      if (fns && fns.onStop) fns.onStop();
    }

    // ------------------------------------------------------------------ crossfade (the Real/Surrogate swap, the knob)
    /** The scan: every voice (only: those of these components, e.g. the residual when the knob moves; default all)
     *  fades out (time constant fade / 3) while a new oscillator at the new data fades in at the same ear: the samples
     *  already scheduled (the sounding one from now, the lookahead at their times) are read again through fns.sample,
     *  which now reads the new data. The drones (the register centres) and the other voices do not change.
     *  Returns the number of voices crossfaded. */
    function scanCrossfade(fade, only) {
      if (!scan.active) return 0;
      const now = E.ctx.currentTime, old = scan.voices, mine = (c) => !only || only.indexOf(c) >= 0, fresh = {};
      scan.voices = {}; scan.epoch++;
      // rain grains (and strikes) of the old data not yet started never sound (the rain goes on from the new data's catalogues)
      const drop = (g) => g.t > now && mine(g.comp);
      for (const g of scan.grains) if (drop(g)) { g.env.gain.cancelScheduledValues(now); setParam(g.env.gain, 0, now); g.o.stop(g.t); }
      scan.grains = scan.grains.filter((g) => !drop(g) && g.end > now);
      for (const c in old) {
        if (!mine(c)) { scan.voices[c] = old[c]; continue; }
        fadeOut(old[c], now, fade); scan.voices[c] = fresh[c] = makeVoice(c, now);
      }
      pruneHist(now);
      scan.hist.forEach((h, k) => setVoices(h.s, k ? Math.max(now, h.t) : now, k ? GLIDE_TAU : fade / 3, !k, only ? fresh : null));
      return Object.keys(fresh).length;
    }
    /** The click notes still before their release (only: those of these components; default all): each fades out (its xf
     *  gain, a linear ramp over fade) and a note at the new data (samples: the new values at the point they played;
     *  SkyCore.voiceSample) takes over with the same onset (a note not started yet) or a rise over fade from now, and the
     *  same release. Returns the count. */
    function notesCrossfade(samples, fade, only) {
      const now = E.ctx.currentTime, keep = [];
      let n = 0;
      for (const x of E.notes) {
        if (only && only.indexOf(x.comp) < 0) { keep.push(x); continue; }   // another voice: it plays on as it is
        if (x.rel <= now + fade) continue;           // released (or about to be): it ends as it is
        setParam(x.xf.gain, 1, now); x.xf.gain.linearRampToValueAtTime(0, now + fade);
        x.o.stop(Math.max(now, x.t) + fade + 0.02);
        n++;
        const s = samples.find((q) => q.comp === x.comp), p = s ? sampleParams(s) : null;
        if (!p || !(p.g > 0)) continue;
        const t0 = Math.max(now, x.t), up = x.t >= now + fade ? x.t + 0.015 : t0 + fade;
        keep.push(Object.assign({ comp: x.comp, t: x.t, rel: x.rel, out: x.out },
          shapedTone(E.waves[x.comp], p.f, p.g, t0, up, x.rel, x.rel + 0.2, x.out)));
      }
      E.notes = keep;
      return n;
    }
    /** The data under the ear changed (the Real/Surrogate swap: the same point, the other sky; the delensing knob: the residual's
     *  data): every voice still sounding (only: those of these components; default all) crossfades to it in fade s
     *  (default XFADE, 20 ms). pointSamples: the new samples at the point of the last click notes (SkyCore.voiceSample);
     *  the scan reads its own (fns.sample). Nothing sounding: nothing happens. Returns {scan, notes}: how many voices of
     *  each crossfaded. */
    function crossfade(pointSamples, fade, only) {
      if (!E.ctx) return { scan: 0, notes: 0 };
      fade = fade > 0 ? fade : XFADE;
      only = only && only.length ? only : null;
      return { scan: scanCrossfade(fade, only), notes: notesCrossfade(pointSamples || [], fade, only) };
    }

    // ------------------------------------------------------------------ halo sounds
    /** h: {logM, chi [Mpc/h]}. opts.position: [x,y,z] (HRTF). opts.pannerDistance: true when the
     *  panner's inverse-distance model supplies the 1/chi level (lightcone; refDistance in scene
     *  units = DIST_CUE.chiRef); then opts.cueChi (Mpc/h, listener distance) sets the low-pass.
     *  With equal loudness ON, the data halo sound (the bell) gets the voices' ISO 226 gain at its fundamental
     *  (SkyCore.haloLoudnessGain: 1 at the top of the mass range, lower for lighter, higher-pitched
     *  clusters), so mass (pitch) does not leak into the distance (level) cue. The decorative artistic
     *  sounds are level-normalized instead and get no such gain. */
    function playHalo(h, opts) {
      const ctx = ensure(); if (!ctx) return null;
      opts = opts || {};
      const t = ctx.currentTime + 0.01;
      const f = h.hz > 0 ? h.hz : C.massToFreq(h.logM);     // h.hz: another catalogue's pitch (SkyCore.haloPitchOf)
      const cue = C.distanceCue(opts.cueChi === undefined ? h.chi : opts.cueChi);
      const eqGain = E.eq && !E.artistic ? C.haloLoudnessGain(f) : 1;
      const out = opts.position
        ? makePanner(opts.position, { rolloff: opts.pannerDistance ? 1 : 0, refDistance: opts.refDistance || 1 })
        : E.master;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.707;
      setParam(lp.frequency, cue.cutoffHz, t);
      const direct = ctx.createGain(); direct.gain.value = opts.pannerDistance ? 1 : cue.gain;
      const send = ctx.createGain(); send.gain.value = cue.reverbSend;
      const env = ctx.createGain(); env.gain.value = EARCON_BASE * eqGain;
      env.connect(lp); lp.connect(direct); direct.connect(out); lp.connect(send); send.connect(E.reverbIn);
      let end;
      if (E.artistic) end = artisticSound(f, env, t);
      else {
        end = t + 1.4;
        C.EARCON.ratios.forEach((r, i) => {
          const o = ctx.createOscillator(), g = ctx.createGain();
          o.type = 'sine'; setParam(o.frequency, f * r, t);
          setParam(g.gain, 0, t);
          g.gain.linearRampToValueAtTime(C.EARCON.amps[i], t + C.EARCON.attack);
          g.gain.setTargetAtTime(0, t + C.EARCON.attack, C.EARCON.decay[i]);
          o.connect(g); g.connect(env); o.start(t); o.stop(end);
        });
      }
      setTimeout(() => {
        try { env.disconnect(); lp.disconnect(); direct.disconnect(); send.disconnect(); if (out !== E.master) out.disconnect(); }
        catch (e) { /* gone */ }
      }, (end - ctx.currentTime + 2.2) * 1000);
      return { f, cue, t, artistic: E.artistic, eqGain };
    }

    /** A DESI LRG's glide (SkyCore.lrgTone: {f0, f1, dur, attack, gain}): a sine from f0 to f1 (exponential, over the first
     *  80 per cent of dur), a sharp onset and an exponential decay, at the voices' level times gain, with equal loudness at f0
     *  when it is on. opts.position: [x, y, z] for an HRTF panner (the globe's direction). Returns {t, f0, f1, g} or null. */
    function playGlide(p, opts) {
      const ctx = ensure(); if (!ctx || !p) return null;
      opts = opts || {};
      const out = opts.position ? makePanner(opts.position, { rolloff: 0 }) : E.master;
      const t = ctx.currentTime + 0.01, o = ctx.createOscillator(), g = ctx.createGain();
      const gain = VOICE_BASE * p.gain * (E.eq ? C.equalLoudnessGain(p.f0) : EQ_OFF_TRIM);
      o.type = 'sine'; setParam(o.frequency, p.f0, t);
      if (Math.abs(p.f1 - p.f0) > 1e-6) o.frequency.exponentialRampToValueAtTime(p.f1, t + 0.8 * p.dur);
      setParam(g.gain, 0, t);
      g.gain.linearRampToValueAtTime(gain, t + p.attack);
      g.gain.setTargetAtTime(0, t + 0.6 * p.dur, 0.25 * p.dur);
      o.connect(g); g.connect(out); o.start(t); o.stop(t + 2 * p.dur);
      o.onended = () => { try { g.disconnect(); if (out !== E.master) out.disconnect(); } catch (e) { /* gone */ } };
      return { t, f0: p.f0, f1: p.f1, g: gain };
    }

    // 'artistic' halo sound: a synthesized "hey!" or the user's clip, pitch-shifted by the same
    // mass ratio as the bell, level-normalized. Decorative; off by default.
    const ART_REF_HZ = C.massToFreq(14.85);
    function artisticSound(f, dest, t) {
      const ctx = E.ctx, r = f / ART_REF_HZ;
      if (E.clipBuf && E.clipGain > 0) {
        const s = ctx.createBufferSource(), g = ctx.createGain();
        s.buffer = E.clipBuf; s.playbackRate.value = r; g.gain.value = E.clipGain;
        s.connect(g); g.connect(dest); s.start(t);
        return t + E.clipBuf.duration / r + 0.05;
      }
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      setParam(o.frequency, 300 * r, t);
      o.frequency.exponentialRampToValueAtTime(540 * r, t + 0.08);
      o.frequency.exponentialRampToValueAtTime(300 * r, t + 0.34);
      const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 720; f1.Q.value = 5;
      const f2 = ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.Q.value = 7;
      setParam(f2.frequency, 1650, t); f2.frequency.linearRampToValueAtTime(2200, t + 0.22);
      const g = ctx.createGain();
      // HEY_GAIN matches the bell's peak 50-ms RMS (simulated with RBJ biquads, as Web Audio's
      // BiquadFilter: bell 0.694, hey 0.195 at unit gain -> 3.55)
      setParam(g.gain, 0, t); g.gain.linearRampToValueAtTime(HEY_GAIN, t + 0.03);
      g.gain.setValueAtTime(HEY_GAIN, t + 0.18); g.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
      o.connect(f1); o.connect(f2); f1.connect(g); f2.connect(g); g.connect(dest);
      o.start(t); o.stop(t + 0.4);
      return t + 0.45;
    }
    function decodeClip(url) {
      const ctx = E.ctx; if (!ctx || typeof fetch === 'undefined') return;
      fetch(url).then(r => r.arrayBuffer()).then(ab => new Promise((ok, bad) => {
        const p = ctx.decodeAudioData(ab, ok, bad); if (p && p.then) p.then(ok, bad);
      })).then(buf => {
        const ch = []; for (let i = 0; i < buf.numberOfChannels; i++) ch.push(buf.getChannelData(i));
        E.clipBuf = buf; E.clipGain = C.clipNormGain(ch, CLIP_RMS, 10, CLIP_PEAK);
      }).catch(() => { E.clipBuf = null; });
    }
    function loadStoredClip() {
      try { const d = localStorage.getItem('haloSound'); if (d) { E.clipURL = d; if (E.ctx) decodeClip(d); } }
      catch (e) { /* storage blocked: no clip */ }
    }
    /** Record up to 3 s from the microphone as the artistic halo sound. onState('recording' |
     *  'idle' | 'nomic' | 'denied'). Stored in localStorage (shared by the sky pages). */
    function recordClip(onState) {
      onState = onState || function () {};
      if (typeof MediaRecorder === 'undefined' || typeof navigator === 'undefined' || !navigator.mediaDevices) {
        onState('nomic'); return;
      }
      if (E.rec && E.rec.state === 'recording') { E.rec.stop(); return; }
      navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
        const rec = new MediaRecorder(stream), chunks = [];
        rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
        rec.onstop = () => {
          stream.getTracks().forEach(t => t.stop());
          const fr = new FileReader();
          fr.onload = () => {
            try { localStorage.setItem('haloSound', fr.result); } catch (e) { /* too big or blocked */ }
            E.clipURL = fr.result; ensure(); decodeClip(fr.result);
          };
          fr.readAsDataURL(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }));
          E.rec = null; onState('idle');
        };
        rec.start(); E.rec = rec; onState('recording');
        setTimeout(() => { if (E.rec && E.rec.state === 'recording') E.rec.stop(); }, 3000);
      }).catch(() => onState('denied'));
    }

    // ------------------------------------------------------------------ the Field tools' sweeps
    /** The level factor of a sweep voice: FT_BASE (FT_GIVEN of it for the conditioning voice), times the equal-loudness
     *  gain of its register centre (constant through the glide, so the data's dB curve is kept) or EQ_OFF_TRIM. The map's
     *  Mute and Solo are for its voices, not for these sweeps. */
    function ftLevel(v) {
      const eq = E.eq ? C.equalLoudnessGain(C.registerCentre(v.reg)) : EQ_OFF_TRIM;
      return FT_BASE * (v.role === 'given' ? FT_GIVEN : 1) * eq;
    }
    /** A fade of HIST_SWEEP.fade s at both ends of [t0, t0 + dur], on a gain of its own (the data's curves stay untouched). */
    function ftEnvelope(t0, dur, dest) {
      const env = E.ctx.createGain(), f = Math.min(C.HIST_SWEEP.fade, dur / 4);
      setParam(env.gain, 0, t0); env.gain.linearRampToValueAtTime(1, t0 + f);
      env.gain.setValueAtTime(1, t0 + dur - f); env.gain.linearRampToValueAtTime(0, t0 + dur);
      env.connect(dest);
      return env;
    }
    /** A tone voice: the timbre's PeriodicWave (wave null: a sine), its frequency the plan's hz curve, its level the amp
     *  curve times ftLevel and the timbre's RMS normalization. */
    function ftTone(v, t0, dur, dest) {
      const ctx = E.ctx, o = ctx.createOscillator(), g = ctx.createGain(), env = ftEnvelope(t0, dur, dest);
      if (v.wave && E.waves[v.wave]) o.setPeriodicWave(E.waves[v.wave]); else o.type = 'sine';
      const k = ftLevel(v) * C.timbreRmsScale(v.wave ? C.TIMBRES[v.wave].harm : [1]), amp = new Float32Array(v.amp.length);
      for (let j = 0; j < amp.length; j++) amp[j] = k * v.amp[j];
      o.frequency.setValueCurveAtTime(v.hz, t0, dur);
      g.gain.setValueCurveAtTime(amp, t0, dur);
      o.connect(g); g.connect(env); o.start(t0); o.stop(t0 + dur + 0.02);
      o.onended = () => { try { g.disconnect(); env.disconnect(); } catch (e) { /* gone */ } };
      return o;
    }
    /** The noise band's white noise: FT_NOISE_S s of SkyCore.noiseNormal (seeded, unit variance), made once. */
    function ftNoiseBuffer() {
      const ctx = E.ctx;
      if (ft.noise && ft.noise.sampleRate === ctx.sampleRate) return ft.noise;
      const n = Math.round(FT_NOISE_S * ctx.sampleRate), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = C.noiseNormal(FT_NOISE_SEED, i);
      ft.noise = b;
      return b;
    }
    /** A noise-band voice: the seeded noise through a bandpass whose centre and Q follow the plan's curves; its level the
     *  amp curve times ftLevel / sqrt 2 (the rms of a sine of that amplitude) times SkyCore.bandNoiseGain of the band's
     *  width, so the band's rms follows the data whatever its width. */
    function ftBand(v, t0, dur, dest) {
      const ctx = E.ctx, src = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain(), env = ftEnvelope(t0, dur, dest);
      src.buffer = ftNoiseBuffer(); src.loop = true;
      bp.type = 'bandpass';
      const k = ftLevel(v) / Math.SQRT2, amp = new Float32Array(v.amp.length);
      for (let j = 0; j < amp.length; j++) amp[j] = k * v.amp[j] * C.bandNoiseGain(v.bw[j], ctx.sampleRate);
      bp.frequency.setValueCurveAtTime(v.hz, t0, dur); bp.Q.setValueCurveAtTime(v.q, t0, dur);
      g.gain.setValueCurveAtTime(amp, t0, dur);
      src.connect(bp); bp.connect(g); g.connect(env); src.start(t0); src.stop(t0 + dur + 0.02);
      src.onended = () => { try { bp.disconnect(); g.disconnect(); env.disconnect(); } catch (e) { /* gone */ } };
      return src;
    }
    /** Play a Field tools sweep (sched: SkyCore histSweepSchedule or condSweepSchedule) from 50 ms from now, every part at
     *  its offset, on a bus of its own; a sweep that sounds stops first. opts.onPart(k, part) when part k starts and
     *  opts.onEnd() when the last ends (not after stopFieldSweep). Returns {t0, end, parts: [{world, t}]} or null. */
    function playFieldSweep(sched, opts) {
      const ctx = ensure(); if (!ctx || !sched) return null;
      opts = opts || {};
      stopFieldSweep(0.03);
      const t0 = ctx.currentTime + 0.05, bus = ctx.createGain();
      bus.gain.value = 1; bus.connect(E.master);
      ft.bus = bus; ft.sources = []; ft.end = t0 + sched.end;
      for (const part of sched.parts) {
        for (const v of part.voices) ft.sources.push((v.kind === 'band' ? ftBand : ftTone)(v, t0 + part.at, part.dur, bus));
      }
      const later = (t, fn) => ft.timers.push(setTimeout(fn, Math.max(0, (t - ctx.currentTime) * 1000)));
      sched.parts.forEach((p, k) => { if (opts.onPart) later(t0 + p.at, () => opts.onPart(k, p)); });
      later(ft.end + 0.03, () => { if (ft.bus !== bus) return; endFieldSweep(); if (opts.onEnd) opts.onEnd(); });
      return { t0, end: ft.end, parts: sched.parts.map((p) => ({ world: p.world, t: t0 + p.at })) };
    }
    function endFieldSweep() {
      for (const id of ft.timers) clearTimeout(id);
      const bus = ft.bus;
      ft.timers = []; ft.sources = []; ft.bus = null;
      setTimeout(() => { try { bus.disconnect(); } catch (e) { /* gone */ } }, 300);
    }
    /** Stop the sweep that sounds: its bus fades out (time constant fade / 3, default 50 ms) and every source stops after it,
     *  the parts not started yet included. Returns whether one was sounding. */
    function stopFieldSweep(fade) {
      if (!ft.bus) return false;
      const t = E.ctx.currentTime, f = fade > 0 ? fade : 0.05;
      ft.bus.gain.cancelScheduledValues(t); ft.bus.gain.setTargetAtTime(0, t, f / 3);
      for (const src of ft.sources) { try { src.stop(t + f + 0.02); } catch (e) { /* ended */ } }
      endFieldSweep();
      return true;
    }

    // ------------------------------------------------------------------ settings
    function setVolume(v) { E.volume = v; if (E.master) setParam(E.master.gain, v, E.ctx.currentTime); }
    function setEq(on) { E.eq = !!on; }
    function setRef(on) { E.ref = !!on; if (scan.active) scanSetComps(scan.comps); }
    function setArtistic(on) { E.artistic = !!on; }
    function setMuteSolo(mute, solo) { E.mute = new Set(mute || []); E.solo = new Set(solo || []); }

    return {
      ensure, playPoint, playHalo, playGlide, scanStart, scanStop, scanSetComps, setListener, crossfade,
      playFieldSweep, stopFieldSweep, playStrike,
      setVolume, setEq, setRef, setArtistic, setMuteSolo, recordClip, loadStoredClip,
      get ctx() { return E.ctx; }, get scanning() { return scan.active; }, get state() { return E; },
      get fieldSweeping() { return !!ft.bus; },
      // exposed for tests / docs
      _voiceLevel: voiceLevel, _refLevel: refLevel, _strikeLevel: strikeLevel,
    };
  }

  return { createSkyAudio, VOICE_BASE, EQ_OFF_TRIM, LIMIT_DB, DEFAULT_VOLUME, REF_REL, EARCON_BASE, HEY_GAIN, CLIP_RMS, CLIP_PEAK, STAGGER, NOTE_DUR, REF_DUR, REF_GAP, CONTROL_RATE,
    GLIDE_TAU, LOOKAHEAD, REVERB, XFADE, FT_BASE, FT_GIVEN, FT_NOISE_S, FT_NOISE_SEED, CHORD_BASE };
});
