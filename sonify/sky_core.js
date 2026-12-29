/* sky_core.js -- pure helpers shared by the sky views (sky.html, globe.html, lightcone.html).
 *
 * No DOM and no Web Audio here, so every function can be unit-tested under Node
 * (tests/sky_core.test.js). Loaded in the browser with <script src="sky_core.js"> as the
 * global `SkyCore`; in Node with require('../web/sky_core.js').
 *
 * Conventions (one per quantity; the same in the plot, the audio and the paper):
 *  - Sky coordinates are the simulation's HEALPix (theta, phi): theta = colatitude in [0, pi]
 *    (theta = 0 is the simulation north pole), phi = longitude in [0, 2 pi). NOT Galactic (l, b).
 *  - Display JPEGs are equirectangular: row 0 is theta = 0, phi increases to the right from 0 at the
 *    left edge (export_sky_images.py). Pixel centres: theta_i = (i + 0.5) pi / H, phi_j = (j + 0.5) 2 pi / W.
 *  - Value maps (sky_img.json version 3) are equal-area HEALPix maps, RING ordering, in the same
 *    (theta, phi) frame: the value at (theta, phi) is that of pixel ang2pixRing(nside, theta, phi)
 *    (healpy.ang2pix), the mean of the field over that pixel; no interpolation.
 *  - 3D: the three.js r128 SphereGeometry convention, which places the texture's top row (theta = 0)
 *    at +y:  x = -r cos(phi) sin(theta),  y = +r cos(theta),  z = r sin(phi) sin(theta).
 *    (Verified against the r128 source: SphereGeometry vertex/uv code + Texture.flipY = true.)
 *  - Temperatures in muK (thermodynamic, beam-convolved, monopole kept).
 */
(function (root, factory) {
  // ISO 226 and the seeded PRNG are shared with the sonifier: they come from sonify_core.js
  // (browser: load <script src="sonify_core.js"> before this file; Node: required here).
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./sonify_core.js') : root.SonifyCore);
  if (node) module.exports = api;
  else root.SkyCore = api;
})(typeof self !== 'undefined' ? self : this, function (SonifyCore) {
  'use strict';
  if (!SonifyCore) throw new Error('sky_core.js needs sonify_core.js (load it first)');

  const VERSION = '0.1.0';
  const TWO_PI = 2 * Math.PI;
  const DEG = Math.PI / 180;

  // ======================================================================================
  // PNG decoding (grayscale, 8 or 16 bit, non-interlaced) without canvas getImageData.
  // Canvas reads can be perturbed by anti-fingerprinting and are 8-bit only, so the value
  // maps are fetched as bytes and decoded here; the zlib stream is inflated by an injected
  // function (browser: DecompressionStream('deflate'); Node: zlib.inflateSync).
  // ======================================================================================
  const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];

  function readU32(b, p) {
    return ((b[p] << 24) >>> 0) + (b[p + 1] << 16) + (b[p + 2] << 8) + b[p + 3];
  }

  /** Split a PNG into its header fields and IDAT payloads. Throws on anything unexpected. */
  function parsePNG(bytes) {
    if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
    for (let i = 0; i < 8; i++) if (bytes[i] !== PNG_SIG[i]) throw new Error('not a PNG file');
    let p = 8, hdr = null, total = 0, sawEnd = false;
    const idat = [];
    while (p + 8 <= bytes.length) {
      const len = readU32(bytes, p);
      const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
      const d0 = p + 8, d1 = d0 + len;
      if (d1 + 4 > bytes.length) throw new Error('truncated PNG chunk ' + type);
      if (type === 'IHDR') {
        hdr = {
          width: readU32(bytes, d0), height: readU32(bytes, d0 + 4), bitDepth: bytes[d0 + 8],
          colorType: bytes[d0 + 9], compression: bytes[d0 + 10], filter: bytes[d0 + 11], interlace: bytes[d0 + 12],
        };
      } else if (type === 'IDAT') {
        idat.push(bytes.subarray(d0, d1)); total += len;
      } else if (type === 'IEND') { sawEnd = true; break; }
      p = d1 + 4;                                   // skip CRC
    }
    if (!hdr) throw new Error('PNG has no IHDR');
    if (!sawEnd) throw new Error('PNG has no IEND');
    if (!idat.length) throw new Error('PNG has no IDAT');
    const zdata = new Uint8Array(total);
    let o = 0;
    for (const c of idat) { zdata.set(c, o); o += c.length; }
    return Object.assign(hdr, { zdata });
  }

  function paeth(a, b, c) {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
  }

  /** Reverse the per-row PNG filters (types 0-4). raw: inflated bytes, h rows of (1 + stride).
   *  bpp: bytes per complete pixel (2 for 16-bit gray). Returns h*stride unfiltered bytes. */
  function unfilter(raw, width, height, bpp) {
    const stride = width * bpp;
    if (raw.length < height * (stride + 1)) throw new Error('PNG image data too short');
    const out = new Uint8Array(height * stride);
    for (let y = 0; y < height; y++) {
      const f = raw[y * (stride + 1)], s = y * (stride + 1) + 1, r = y * stride, q = r - stride;
      switch (f) {
        case 0: out.set(raw.subarray(s, s + stride), r); break;
        case 1:
          for (let i = 0; i < stride; i++) out[r + i] = (raw[s + i] + (i >= bpp ? out[r + i - bpp] : 0)) & 255;
          break;
        case 2:
          for (let i = 0; i < stride; i++) out[r + i] = (raw[s + i] + (y ? out[q + i] : 0)) & 255;
          break;
        case 3:
          for (let i = 0; i < stride; i++) {
            const a = i >= bpp ? out[r + i - bpp] : 0, b = y ? out[q + i] : 0;
            out[r + i] = (raw[s + i] + ((a + b) >> 1)) & 255;
          }
          break;
        case 4:
          for (let i = 0; i < stride; i++) {
            const a = i >= bpp ? out[r + i - bpp] : 0, b = y ? out[q + i] : 0;
            const c = (y && i >= bpp) ? out[q + i - bpp] : 0;
            out[r + i] = (raw[s + i] + paeth(a, b, c)) & 255;
          }
          break;
        default: throw new Error('bad PNG filter type ' + f + ' in row ' + y);
      }
    }
    return out;
  }

  /** Decode a grayscale PNG. inflate(Uint8Array) -> Uint8Array or Promise of one.
   *  Returns {width, height, bitDepth, samples: Uint16Array (16-bit) or Uint8Array (8-bit)}. */
  async function decodePNGGray(bytes, inflate) {
    const h = parsePNG(bytes);
    if (h.colorType !== 0) throw new Error('value map must be grayscale (colour type 0), got ' + h.colorType);
    if (h.bitDepth !== 16 && h.bitDepth !== 8) throw new Error('unsupported bit depth ' + h.bitDepth);
    if (h.interlace !== 0) throw new Error('interlaced PNG not supported');
    const raw = await inflate(h.zdata);
    const bpp = h.bitDepth / 8;
    const px = unfilter(raw instanceof Uint8Array ? raw : new Uint8Array(raw), h.width, h.height, bpp);
    const n = h.width * h.height;
    let samples;
    if (h.bitDepth === 16) {
      samples = new Uint16Array(n);
      for (let j = 0; j < n; j++) samples[j] = (px[2 * j] << 8) | px[2 * j + 1];   // PNG is big-endian
    } else samples = px;
    return { width: h.width, height: h.height, bitDepth: h.bitDepth, samples };
  }

  /** Browser (and Node >= 18) zlib inflate through the Compression Streams API.
   *  PNG IDAT data is a zlib (RFC 1950) stream, which is what 'deflate' means here. */
  async function inflateStream(zbytes) {
    if (typeof DecompressionStream === 'undefined') {
      const err = new Error('this browser lacks DecompressionStream; sky values cannot be decoded');
      err.permanent = true;                         // retrying cannot help (createMapStore stops asking)
      throw err;
    }
    const stream = new Blob([zbytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  // ======================================================================================
  // HEALPix (RING scheme): the value maps' pixelization. Exact ports of healpix_cxx 3
  // (T_Healpix_Base::ang2pix -> loc2pix, pix2loc), the code behind healpy.ang2pix/pix2ang, after
  // Gorski et al. (2005, ApJ 622, 759). Integers stay below 2^53 for any nside used here.
  // ======================================================================================
  const INV_HALFPI = 0.6366197723675813430755350534900574;   // 2 / pi, as healpix_cxx
  const TWOTHIRD = 2 / 3;
  /** healpix_cxx fmodulo: v1 mod v2 in [0, v2). */
  function fmodulo(v1, v2) {
    if (v1 >= 0) return v1 < v2 ? v1 : v1 % v2;
    const tmp = (v1 % v2) + v2;
    return tmp === v2 ? 0 : tmp;
  }
  function isqrt(x) {                                 // floor(sqrt(x)) for integers x >= 0
    let r = Math.floor(Math.sqrt(x));
    while (r * r > x) r--;
    while ((r + 1) * (r + 1) <= x) r++;
    return r;
  }
  /** RING index of the pixel containing (theta, phi) [rad] at this nside (= healpy.ang2pix(nside,
   *  theta, phi)). theta in [0, pi] (colatitude), any phi: like healpy (pointing::normalize before
   *  ang2pix) phi is first reduced to [0, 2 pi) with fmodulo, so a point on a pixel edge given with phi
   *  outside [0, 2 pi) lands where healpy puts it. Within 0.01 rad of a
   *  pole the polar-cap ring index uses sin(theta) instead of 1 - |cos(theta)| (as healpix_cxx).
   *  A point exactly on a pixel edge can land on either side when this engine's Math.cos differs
   *  from the C library's cos by one ulp (tests/sky_core.test.js shows that this is the only kind of
   *  difference from healpy). */
  function ang2pixRing(nside, theta, phi) {
    const haveSth = theta < 0.01 || theta > 3.14159 - 0.01;
    return loc2pixRing(nside, Math.cos(theta), fmodulo(phi, TWO_PI), haveSth ? Math.sin(theta) : 0, haveSth);
  }
  /** healpix_cxx loc2pix (RING) from z = cos(theta), phi and, near the poles, sth = sin(theta). */
  function loc2pixRing(nside, z, phi, sth, haveSth) {
    const za = Math.abs(z);
    const tt = fmodulo(phi * INV_HALFPI, 4.0);              // in [0, 4)
    if (za <= TWOTHIRD) {                                   // equatorial region
      const nl4 = 4 * nside;
      const temp1 = nside * (0.5 + tt), temp2 = nside * z * 0.75;
      const jp = Math.floor(temp1 - temp2);                 // index of the ascending edge line (>= 0)
      const jm = Math.floor(temp1 + temp2);                 // index of the descending edge line (>= 0)
      const ir = nside + 1 + jp - jm;                       // ring number counted from z = 2/3, in 1..2 nside + 1
      const kshift = 1 - (ir & 1);                          // 1 if ir is even
      const t1 = jp + jm - nside + kshift + 1 + nl4 + nl4;
      const ip = Math.floor(t1 / 2) % nl4;                  // in 0..4 nside - 1
      return 2 * nside * (nside - 1) + (ir - 1) * nl4 + ip;
    }
    const tp = tt - Math.floor(tt);                         // polar caps
    const tmp = (za < 0.99 || !haveSth) ? nside * Math.sqrt(3 * (1 - za))
      : nside * sth / Math.sqrt((1 + za) / 3);
    const jp = Math.floor(tp * tmp), jm = Math.floor((1 - tp) * tmp);
    const ir = jp + jm + 1;                                 // ring number counted from the closest pole
    const ip = Math.floor(tt * ir);                         // in 0..4 ir - 1
    return z > 0 ? 2 * ir * (ir - 1) + ip : 12 * nside * nside - 2 * ir * (ir + 1) + ip;
  }
  /** Centre {theta, phi} [rad] of RING pixel pix at this nside (= healpy.pix2ang(nside, pix)). */
  function pix2angRing(nside, pix) {
    const npix = 12 * nside * nside, ncap = 2 * nside * (nside - 1), fact2 = 4 / npix;
    let z, phi, sth = 0, haveSth = false;
    if (pix < ncap) {                                       // north polar cap
      const iring = (1 + isqrt(1 + 2 * pix)) >> 1, iphi = pix + 1 - 2 * iring * (iring - 1);
      const tmp = iring * iring * fact2;
      z = 1 - tmp;
      if (z > 0.99) { sth = Math.sqrt(tmp * (2 - tmp)); haveSth = true; }
      phi = (iphi - 0.5) * (Math.PI / 2) / iring;
    } else if (pix < npix - ncap) {                         // equatorial region
      const nl4 = 4 * nside, ip = pix - ncap, tmp = Math.floor(ip / nl4);
      const iring = tmp + nside, iphi = ip - nl4 * tmp + 1;
      const fodd = ((iring + nside) & 1) ? 1 : 0.5, fact1 = 2 * nside * fact2;
      z = (2 * nside - iring) * fact1;
      phi = (iphi - fodd) * Math.PI * 0.75 * fact1;
    } else {                                                // south polar cap
      const ip = npix - pix, iring = (1 + isqrt(2 * ip - 1)) >> 1;
      const iphi = 4 * iring + 1 - (ip - 2 * iring * (iring - 1));
      const tmp = iring * iring * fact2;
      z = tmp - 1;
      if (z < -0.99) { sth = Math.sqrt(tmp * (2 - tmp)); haveSth = true; }
      phi = (iphi - 0.5) * (Math.PI / 2) / iring;
    }
    return { theta: haveSth ? Math.atan2(sth, z) : Math.acos(z), phi };
  }
  /** Square root of the pixel area [rad] (the pixel 'size'; 6.87 arcmin at nside 512). */
  function healpixResolution(nside) { return Math.sqrt(4 * Math.PI / (12 * nside * nside)); }

  // ======================================================================================
  // Value maps: uint16 -> muK, and the value at (theta, phi)
  // ======================================================================================
  /** v [muK] = vmin + (vmax - vmin) u / 65535 (sky_img.json value_maps.decode). */
  function u16ToMicroK(u, vmin, vmax) { return vmin + (vmax - vmin) * u / 65535; }
  /** The pipeline's encoder (for tests and documentation): u = round(clip(v) ...). */
  function microKToU16(v, vmin, vmax) {
    const c = Math.min(vmax, Math.max(vmin, v));
    return Math.round((c - vmin) / (vmax - vmin) * 65535);
  }

  /** Check sky_img.json value_maps describes the HEALPix layout this code reads (version 3):
   *  RING ordering, nside a power of 2, PNG width 4 nside x height 3 nside (sample k = RING pixel k). */
  function checkValueLayout(vm) {
    const n = vm && vm.nside;
    if (!vm || vm.layout !== 'healpix' || vm.ordering !== 'RING') throw new Error('value maps must be HEALPix RING (sky_img.json value_maps)');
    if (!(Number.isInteger(n) && n >= 1 && (n & (n - 1)) === 0)) throw new Error('value_maps.nside ' + n + ' is not a power of 2');
    if (vm.width !== 4 * n || vm.height !== 3 * n) throw new Error('value_maps ' + vm.width + 'x' + vm.height + ' is not 4 nside x 3 nside');
    return n;
  }
  /** Bind a decoded 16-bit map to one sky_img.json entry (several entries may share a file).
   *  vm: sky_img.json value_maps (the layout). */
  function makeValueMap(entry, decoded, vm) {
    if (decoded.bitDepth !== 16) throw new Error(entry.file + ': value maps must be 16-bit');
    const nside = checkValueLayout(vm);
    if (decoded.width * decoded.height !== 12 * nside * nside) {
      throw new Error(entry.file + ': ' + decoded.width + 'x' + decoded.height + ' samples, not 12 nside^2 for nside ' + nside);
    }
    return {
      comp: entry.component, band: entry.band, file: entry.file,
      nside, npix: 12 * nside * nside, u16: decoded.samples,
      vmin: entry.vmin, vmax: entry.vmax, step: (entry.vmax - entry.vmin) / 65535,
      median: entry.median_uK, mean: entry.mean_uK, sigma: entry.sigma_uK,
      provisional: !!entry.provisional,
    };
  }

  /** The one rule of a derived code map (field_level.json twin.tsz_dec_rule): the -y tSZ codes are 65535 minus the +y
   *  codes, exactly (the real -y file obeys it too). An entry with file null and codes_from {file, rule} uses it. */
  const COMPLEMENT_RULE = 'u = 65535 - u_from';
  /** 65535 - u for every code (a new Uint16Array; exact). */
  function complementCodes(u) {
    const out = new Uint16Array(u.length);
    for (let k = 0; k < u.length; k++) out[k] = 65535 - u[k];
    return out;
  }
  /** A summed map (an entry with sum_of, the twin T_tot): its parts' value maps, read at the same pixel and added
   *  (sampleSum). step = the sum of the parts' steps (the quantization of the sum); vmin, vmax and the statistics
   *  are the entry's. weights (optional, one per part; default 1 each): a weighted sum, sum_k w_k v_k (the unlensed
   *  CMB T_len - d: [1, -1]; the residual r(alpha): the knob's weights, lagrangeWeights), step = sum_k |w_k| step_k. */
  function makeSumMap(entry, parts, weights) {
    if (!parts.length || parts.some((m) => !m || m.nside !== parts[0].nside)) throw new Error(entry.component + ': parts of one NSIDE needed');
    if (weights && (weights.length !== parts.length || weights.some((w) => !isFinite(w)))) throw new Error(entry.component + ': one finite weight per part');
    const m = {
      comp: entry.component, band: entry.band, file: null, parts, nside: parts[0].nside, npix: parts[0].npix,
      vmin: entry.vmin, vmax: entry.vmax, step: parts.reduce((s, q, k) => s + (weights ? Math.abs(weights[k]) : 1) * q.step, 0),
      median: entry.median_uK, mean: entry.mean_uK, sigma: entry.sigma_uK, provisional: false,
    };
    if (weights) m.weights = weights.slice();
    return m;
  }

  function wrapPhi(phi) { phi %= TWO_PI; return phi < 0 ? phi + TWO_PI : phi; }

  /** Value [muK] at (theta, phi): the value of the HEALPix pixel that contains the point, i.e. the mean
   *  of the field over that equal-area pixel (no interpolation: the value is constant over a pixel).
   *  A summed map (makeSumMap) gives the sum of its parts at that pixel (sampleSum). */
  function sampleMap(map, theta, phi) {
    if (map.parts) return sampleSum(map.parts, theta, phi, map.weights);
    return map.vmin + map.step * map.u16[ang2pixRing(map.nside, Math.min(Math.PI, Math.max(0, theta)), phi)];
  }
  /** The sum of several value maps at (theta, phi): each map's value at the SAME HEALPix pixel, added (the twin T_tot
   *  = the twin CMB + tSZ + CIB + kSZ of the band, field_level.json twin.T_tot_rule), or with weights (optional, one
   *  per map) the weighted sum (the unlensed CMB, the residual r(alpha)). null while a map is missing. */
  function sampleSum(maps, theta, phi, weights) {
    if (!maps || !maps.length || maps.some((m) => !m)) return null;
    const pix = ang2pixRing(maps[0].nside, Math.min(Math.PI, Math.max(0, theta)), phi);
    let v = 0;
    for (let k = 0; k < maps.length; k++) { const m = maps[k]; v += (weights ? weights[k] : 1) * (m.vmin + m.step * m.u16[pix]); }
    return v;
  }
  /** Angular size [rad] of a value-map pixel (sqrt of its area), e.g. for the minimum scan spacing. */
  function valueMapResolution(meta) { return healpixResolution(checkValueLayout(meta.value_maps)); }

  /** Lazy loader for the value maps of one sky_img.json. opts: {base: URL prefix, fetch, inflate,
   *  onLoad(map), onError(err, entry), retryMs (default 30 s), now() (ms; default Date.now)}.
   *  Files shared by several entries (tSZ) are fetched and decoded once.
   *  get(comp, band) returns the map if ready, else null and starts loading -- unless that file
   *  failed: a failure is reported ONCE (onError) and get() does not ask again for retryMs (never,
   *  for a permanent failure such as a browser without DecompressionStream), so a scan calling
   *  get() at the control rate cannot cause a request storm. request(comp, band, {retry: true})
   *  is the explicit retry (a user action). error(comp, band) returns the last failure or null.
   *  Two derived kinds of entry (field_level.json, the twin sky): file null with codes_from {file, rule
   *  COMPLEMENT_RULE} (the twin -y tSZ: 65535 minus the codes of that file, decoded with the entry's own vmin, vmax;
   *  one fetch serves the file's own entries and its complement, which is cached under its own key), and sum_of
   *  [{component, band}] (the twin T_tot: a summed map of those entries' maps, makeSumMap; ready when its parts are). */
  function createMapStore(meta, opts) {
    const raw = new Map(), files = new Map(), ready = new Map(), pending = new Map(), failed = new Map();
    const retryMs = opts.retryMs === undefined ? 30000 : opts.retryMs;
    const now = opts.now || (() => Date.now());
    const keyOf = (e) => e.component + '|' + (e.band == null ? '-' : e.band);
    /** The source of an entry's codes: its file, or the complement of another file (codes_from). */
    const srcOf = (e) => e.file || (e.codes_from ? e.codes_from.file + ' (' + e.codes_from.rule + ')' : '(no file) ' + keyOf(e));
    const partsOf = (e) => e.sum_of.map((p) => findMap(meta, p.component, p.band));
    /** The failure record of e's codes (of a part, for a summed map) if it still blocks automatic loading, else null. */
    function blocking(e) {
      if (e.sum_of) { for (const q of partsOf(e)) { const f = q ? blocking(q) : null; if (f) return f; } return null; }
      const f = failed.get(srcOf(e));
      return f && (f.err.permanent || now() - f.t < retryMs) ? f : null;
    }
    /** One fetch and decode per PNG file, shared by every entry that names it and by its complement. */
    function decodeFile(file) {
      let p = raw.get(file);
      if (!p) {
        p = Promise.resolve(opts.fetch(opts.base + file)).then((r) => {
          if (!r.ok) throw new Error(file + ': HTTP ' + r.status);
          return r.arrayBuffer();
        }).then((ab) => decodePNGGray(new Uint8Array(ab), opts.inflate)).then((dec) => {
          const vm = meta.value_maps || {};
          checkValueLayout(vm);
          if (dec.width !== vm.width || dec.height !== vm.height) {
            throw new Error(file + ': size ' + dec.width + 'x' + dec.height + ' differs from sky_img.json');
          }
          return dec;
        });
        raw.set(file, p);
        p.catch(() => raw.delete(file));             // a later request fetches it again
      }
      return p;
    }
    function decodeEntry(e) {
      if (e.file) return decodeFile(e.file);
      const cf = e.codes_from, bad = (t) => Promise.reject(Object.assign(new Error(t), { permanent: true }));
      if (!cf || !cf.file) return bad('no value map file for ' + e.component + ' at ' + e.band + ' GHz');
      if (cf.rule !== COMPLEMENT_RULE) return bad(e.component + ' at ' + e.band + ' GHz: unknown codes_from rule ' + cf.rule);
      return decodeFile(cf.file).then((dec) => Object.assign({}, dec, { samples: complementCodes(dec.samples) }));
    }
    function requestSum(e, ropts) {
      const k = keyOf(e);
      if (ready.has(k)) return Promise.resolve(ready.get(k));
      if (pending.has(k)) return pending.get(k);
      const ps = partsOf(e);
      if (ps.some((q) => !q)) return Promise.reject(new Error(e.component + ' at ' + e.band + ' GHz: a part has no value map'));
      // onLoad once this request is done, even when get() made the sum ready first (its parts in, during a part's
      // onLoad): the page's status then reads it as ready
      const p = Promise.all(ps.map((q) => request(q.component, q.band, ropts))).then((maps) => {
        const m = ready.get(k) || makeSumMap(e, maps);
        ready.set(k, m); pending.delete(k);
        if (opts.onLoad) opts.onLoad(m);
        return m;
      }, (err) => { pending.delete(k); throw err; });
      pending.set(k, p);
      return p;
    }
    function request(comp, band, ropts) {
      const e = findMap(meta, comp, band);
      if (!e) return Promise.reject(new Error('no value map for ' + comp + ' at ' + band + ' GHz'));
      if (e.sum_of) return requestSum(e, ropts);
      const k = keyOf(e), src = srcOf(e);
      if (ready.has(k)) return Promise.resolve(ready.get(k));
      if (pending.has(k)) return pending.get(k);
      const f = blocking(e);
      if (f && !(ropts && ropts.retry)) return Promise.reject(f.err);
      let fp = files.get(src);
      if (!fp) {
        failed.delete(src);
        fp = decodeEntry(e);
        files.set(src, fp);
        fp.catch((err) => {                         // remember the failure; report it once
          files.delete(src); failed.set(src, { err, t: now() });
          if (opts.onError) opts.onError(err, e);
        });
      }
      const p = fp.then((dec) => {
        const m = makeValueMap(e, dec, meta.value_maps);
        ready.set(k, m); pending.delete(k);
        if (opts.onLoad) opts.onLoad(m);
        return m;
      }, (err) => { pending.delete(k); throw err; });
      pending.set(k, p);
      return p;
    }
    function get(comp, band) {
      const e = findMap(meta, comp, band); if (!e) return null;
      let m = ready.get(keyOf(e));
      if (!m && e.sum_of) {                         // parts already in (loaded for their own voices): the sum at once
        const ms = partsOf(e).map((q) => q && ready.get(keyOf(q)));
        if (ms.every(Boolean)) { m = makeSumMap(e, ms); ready.set(keyOf(e), m); }
      }
      if (!m && !blocking(e)) request(comp, band).catch(() => { /* reported once, through onError */ });
      return m || null;
    }
    function error(comp, band) {
      const e = findMap(meta, comp, band);
      if (!e || ready.has(keyOf(e))) return null;
      if (e.sum_of) { for (const q of partsOf(e)) { const x = q ? error(q.component, q.band) : null; if (x) return x; } return null; }
      const f = failed.get(srcOf(e));
      return f ? f.err : null;
    }
    return { request, get, error, isReady: (comp, band) => { const e = findMap(meta, comp, band); return !!(e && ready.has(keyOf(e))); } };
  }

  /** Mean and std over the sphere of a decoded map (equal-area pixels: plain averages over the
   *  pixels; to check against sky_img.json mean_uK and sigma_uK). */
  function mapStats(map) {
    let s1 = 0, s2 = 0;
    const ps = map.parts || [map], ws = map.weights || ps.map(() => 1);   // a summed map: its (weighted) parts, pixel by pixel
    for (let k = 0; k < map.npix; k++) {
      let v = 0;
      for (let j = 0; j < ps.length; j++) { const m = ps[j]; v += ws[j] * (m.vmin + m.step * m.u16[k]); }
      s1 += v; s2 += v * v;
    }
    const mean = s1 / map.npix;
    return { mean, sigma: Math.sqrt(Math.max(0, s2 / map.npix - mean * mean)) };
  }

  // ======================================================================================
  // Sky geometry
  // ======================================================================================
  function imgFracToSky(fx, fy) { return { theta: fy * Math.PI, phi: wrapPhi(fx * TWO_PI) }; }
  function skyToImgFrac(theta, phi) { return { fx: wrapPhi(phi) / TWO_PI, fy: theta / Math.PI }; }

  /** three.js r128 SphereGeometry convention (texture top row = theta 0 at +y). */
  function skyToVec(theta, phi, r) {
    if (r === undefined) r = 1;
    const st = Math.sin(theta);
    return [-r * Math.cos(phi) * st, r * Math.cos(theta), r * Math.sin(phi) * st];
  }
  /** Inverse of skyToVec for any non-zero vector (in the sphere's LOCAL frame). */
  function vecToSky(x, y, z) {
    const r = Math.hypot(x, y, z);
    if (!(r > 0)) return { theta: 0, phi: 0, r: 0 };
    return { theta: Math.acos(Math.max(-1, Math.min(1, y / r))), phi: wrapPhi(Math.atan2(z, -x)), r };
  }
  /** Mesh uv (three.js, flipY textures) -> sky. Texture.transformUv maps uv.y -> image row 1 - uv.y. */
  function uvToSky(u, v) { return { theta: (1 - v) * Math.PI, phi: wrapPhi(u * TWO_PI) }; }
  function skyToUV(theta, phi) { return { u: wrapPhi(phi) / TWO_PI, v: 1 - theta / Math.PI }; }

  function unit(theta, phi) { return skyToVec(theta, phi, 1); }
  /** Great-circle distance [rad], robust at all separations (atan2 of |a x b| and a.b). */
  function angDist(t1, p1, t2, p2) {
    const a = unit(t1, p1), b = unit(t2, p2);
    const cx = a[1] * b[2] - a[2] * b[1], cy = a[2] * b[0] - a[0] * b[2], cz = a[0] * b[1] - a[1] * b[0];
    return Math.atan2(Math.hypot(cx, cy, cz), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
  }
  /** Point a fraction t along the great circle from a to b ({theta, phi} each). */
  function slerpSky(a, b, t) {
    const va = unit(a.theta, a.phi), vb = unit(b.theta, b.phi);
    const dot = Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
    const om = Math.acos(dot);
    if (om < 1e-12) return { theta: a.theta, phi: a.phi };
    let ka, kb;
    if (Math.PI - om < 1e-6) { ka = 1 - t; kb = t; }     // antipodal: any great circle; nudge linearly
    else { const so = Math.sin(om); ka = Math.sin((1 - t) * om) / so; kb = Math.sin(t * om) / so; }
    const s = vecToSky(ka * va[0] + kb * vb[0], ka * va[1] + kb * vb[1], ka * va[2] + kb * vb[2]);
    return { theta: s.theta, phi: s.phi };
  }
  /** Keyboard step on the sphere: dTheta (south positive), dPhi (east positive); crossing a pole
   *  continues on the other side (phi + pi). */
  function stepOnSphere(theta, phi, dTheta, dPhi) {
    let t = theta + dTheta, p = phi + dPhi;
    if (t < 0) { t = -t; p += Math.PI; }
    if (t > Math.PI) { t = 2 * Math.PI - t; p += Math.PI; }
    return { theta: t, phi: wrapPhi(p) };
  }

  // ======================================================================================
  // Halo catalogue helpers
  // ======================================================================================
  /** Precompute unit vectors of the halos (degrees in halos.json -> radians). */
  function haloIndex(halos) {
    const n = halos.n || halos.theta.length, vec = new Float64Array(3 * n);
    for (let i = 0; i < n; i++) {
      const v = unit(halos.theta[i] * DEG, halos.phi[i] * DEG);
      vec[3 * i] = v[0]; vec[3 * i + 1] = v[1]; vec[3 * i + 2] = v[2];
    }
    return { n, vec, halos };
  }
  /** Nearest halo by great-circle distance within maxAngle [rad]; null if none.
   *  Optional skip(i) excludes halos (e.g. hidden ones). */
  function pickHalo(index, theta, phi, maxAngle, skip) {
    const c = unit(theta, phi), cosMax = Math.cos(maxAngle), v = index.vec;
    let best = -1, bestDot = cosMax;
    for (let i = 0; i < index.n; i++) {
      const d = c[0] * v[3 * i] + c[1] * v[3 * i + 1] + c[2] * v[3 * i + 2];
      if (d >= bestDot && !(skip && skip(i))) { bestDot = d; best = i; }
    }
    if (best < 0) return null;
    const h = index.halos;
    return { index: best, dist: angDist(theta, phi, h.theta[best] * DEG, h.phi[best] * DEG) };
  }
  /** Pick radius: a fixed number of screen pixels converted with the local scale (zoom-aware). */
  function pickRadiusAngle(radiusPx, pxPerRad) { return radiusPx / Math.max(1e-9, pxPerRad); }

  /** Mass bin for marker sizes (shared by the 3D views). Edges in log10 M200c [Msun/h]. */
  const MASS_BIN_EDGES = [14.8, 14.95, 15.1];
  function massBin(logM) { let b = 0; while (b < MASS_BIN_EDGES.length && logM >= MASS_BIN_EDGES[b]) b++; return b; }

  // ======================================================================================
  // Scan path: the drag (or keyboard) path resampled at a FIXED angular spacing along great
  // circles, independent of how many pointer events arrive. The audio engine consumes one
  // sample per control tick (fixed rate), so the ear moves at a constant speed along the path.
  // ======================================================================================
  class ScanPath {
    constructor(spacingRad, maxQueue) {
      this.spacing = spacingRad; this.maxQueue = maxQueue || 60;
      this.queue = []; this.last = null; this.carry = 0; this.dropped = 0; this.inputDone = true;
    }
    setSpacing(s) { if (s > 0) this.spacing = s; }
    /** Begin a new path at (theta, phi); the start point is the first sample. */
    start(theta, phi) {
      this.queue.length = 0; this.dropped = 0; this.inputDone = false;
      this.last = { theta, phi }; this.carry = 0;
      this.queue.push({ theta, phi });
    }
    /** Extend the path to (theta, phi). Emits samples every `spacing` radians of path length. */
    push(theta, phi) {
      if (!this.last) { this.start(theta, phi); return; }
      const b = { theta, phi };
      const L = angDist(this.last.theta, this.last.phi, theta, phi);
      if (L <= 0) return;
      if (L > 1.0) {                                 // split long jumps so slerp stays well defined
        const mid = slerpSky(this.last, b, 0.5);
        this.push(mid.theta, mid.phi); this.push(theta, phi); return;
      }
      let d = this.spacing - this.carry;
      let lastEmit = -1;
      while (d <= L + 1e-15) {
        this.queue.push(slerpSky(this.last, b, d / L));
        lastEmit = d; d += this.spacing;
      }
      this.carry = lastEmit < 0 ? this.carry + L : L - lastEmit;
      this.last = b;
      if (this.queue.length > this.maxQueue) {       // bounded lag: the ear skips ahead
        const k = this.queue.length - this.maxQueue;
        this.queue.splice(0, k); this.dropped += k;
      }
    }
    end() { this.inputDone = true; }
    take() { return this.queue.length ? this.queue.shift() : null; }
    get pending() { return this.queue.length; }
  }

  // ======================================================================================
  // Sweep: the ear moved automatically along a great circle, with ScanPath's interface (take, pending, inputDone, end),
  // so the audio engine plays it as a scan: one sample per control tick, so a step of speed / rate per sample gives the
  // ear exactly that angular speed on the audio clock. The circle goes through the start point heading EAST (towards
  // larger phi: the great circle tangent to the parallel there; at the equator, the equator) and once round, back to
  // the start (the last sample), then the path ends.
  // ======================================================================================
  const SWEEP_SPEEDS_DEG = [6, 15, 45];               // deg/s (Sound settings: Sweep speed)
  const DEFAULT_SWEEP_DEG = 6;                         // slow enough that grains of different maps at one place stay apart
  /** Unit vector pointing east at longitude phi (d/dphi of skyToVec, normalized; at a pole the direction of that phi). */
  function eastUnit(phi) { return [Math.sin(phi), 0, Math.cos(phi)]; }
  class SweepPath {
    /** start {theta, phi}; speedRad [rad/s]; rate: samples per second (the audio engine's control rate). */
    constructor(start, speedRad, rate) {
      this.start = { theta: start.theta, phi: start.phi };
      this.p = unit(start.theta, start.phi); this.e = eastUnit(start.phi);
      this.rate = rate; this.total = TWO_PI; this.angle = 0; this.inputDone = false; this.queue = [];
      this.setSpeed(speedRad);
    }
    /** A new speed [rad/s], from the next sample on. */
    setSpeed(speedRad) { if (speedRad > 0) { this.speed = speedRad; this.step = speedRad / this.rate; } }
    /** The point at angle a [rad] along the circle from the start. */
    at(a) {
      const c = Math.cos(a), s = Math.sin(a), p = this.p, e = this.e;
      const v = vecToSky(c * p[0] + s * e[0], c * p[1] + s * e[1], c * p[2] + s * e[2]);
      return { theta: v.theta, phi: v.phi };
    }
    /** The next sample, the start point again last (once round), then null. (An angle within a billionth of a step of
     *  the full turn counts as the full turn, so the summed steps do not add a sample.) */
    take() {
      if (this.inputDone) return null;
      const last = this.angle >= this.total - 1e-9 * this.step, s = this.at(last ? this.total : this.angle);
      if (last) this.inputDone = true; else this.angle += this.step;
      return s;
    }
    end() { this.inputDone = true; }
    get pending() { return this.inputDone ? 0 : Math.max(0, Math.ceil((this.total - this.angle) / this.step - 1e-9)) + 1; }
    /** n + 1 points round the whole circle (the first = the last = the start), with their image fractions, for drawing. */
    circle(n) {
      const out = [];
      for (let k = 0; k <= n; k++) { const q = this.at(this.total * k / n), f = skyToImgFrac(q.theta, q.phi); out.push({ theta: q.theta, phi: q.phi, fx: f.fx, fy: f.fy }); }
      return out;
    }
  }

  // ======================================================================================
  // Sonification mappings (sky views)
  // ======================================================================================
  // Registers: one per component, non-overlapping, ordered by the component's power-weighted
  // mean multipole exp<ln l> (CMB 117 < tSZ 932 < kSZ 1035 < CIB 2272 at 143 GHz; cl_data.json, every l, weights
  // D_l dln l; the ledger's N3.mean_multipole_143), i.e. the same
  // direction as the sonifier's l -> pitch map (larger angular scale = lower). Centres are
  // 13 semitones apart (a minor ninth: not an octave, so the voices do not fuse), each register
  // spans +-5 semitones, leaving 3-semitone gaps. T_tot shares the CMB register (the two are
  // mutually exclusive in the UI). The Lensing panel's voices (field_level.json lensing, below) share registers too: the
  // unlensed CMB, the lensing signal d and the residual r(alpha) the CMB's (one CMB voice at a time), and kappa the
  // tSZ's: its power-weighted mean multipole exp<ln l> is 928, the tSZ's 932 (cl_data.json, every l, weights D_l dln l).
  // At most one voice per register is on (toggleComponent).
  const REGISTER_BASE_HZ = 196.0;                    // G3, centre of the lowest register
  const REGISTER_STEP_ST = 13;
  const HALF_RANGE_ST = 5;
  const REGISTER_SLOT = { dT_cmblens: 0, T_tot: 0, dT_cmbunl: 0, lens_d: 0, lens_r: 0, dT_tsz: 1, kappa: 1, dT_ksz: 2, dT_cib: 3 };
  const VOICE_ORDER = ['dT_cmblens', 'T_tot', 'dT_cmbunl', 'lens_d', 'lens_r', 'dT_tsz', 'kappa', 'dT_ksz', 'dT_cib'];   // onset order too
  const COMP_LABELS = SonifyCore.COMP_LABELS;   // one table, shared with the sonifier
  /** The sky views' voice names: COMP_LABELS and the Lensing panel's voices. */
  const VOICE_LABELS = Object.freeze(Object.assign({}, COMP_LABELS,
    { dT_cmbunl: 'Unlensed CMB', lens_d: 'Lensing d', lens_r: 'Residual R(λ)', kappa: 'κ' }));

  function registerCentre(comp) {
    const k = REGISTER_SLOT[comp];
    if (k === undefined) throw new Error('unknown component ' + comp);
    return REGISTER_BASE_HZ * Math.pow(2, REGISTER_STEP_ST * k / 12);
  }
  function registerRange(comp) {
    const c = registerCentre(comp), r = Math.pow(2, HALF_RANGE_ST / 12);
    return [c / r, c * r];
  }
  /** Pitch polarity: signed dT, hot = high. Semitones from the register centre (dT = 0),
   *  linear in dT: +-HALF_RANGE_ST at dT = +-pitchScale, clipped there. */
  function pitchSemitones(dT, pitchScale) {
    const s = HALF_RANGE_ST * dT / pitchScale;
    return Math.max(-HALF_RANGE_ST, Math.min(HALF_RANGE_ST, s));
  }
  function voiceFreq(comp, dT, pitchScale) {
    return registerCentre(comp) * Math.pow(2, pitchSemitones(dT, pitchScale) / 12);
  }
  /** Loudness: amplitude proportional to |dT - empty| / sigmaRef, reaching full scale at
   *  K_SIGMA * sigmaRef (so power ~ the local squared deviation). `empty` is the empty-sky level
   *  (map median: ~0 for CMB/kSZ/T_tot, the diffuse monopole for tSZ/CIB). */
  const K_SIGMA = 3;
  function voiceAmp(dT, empty, sigmaRef) {
    return Math.min(1, Math.abs(dT - empty) / (K_SIGMA * sigmaRef));
  }

  /** Fixed timbre per component (harmonic amplitudes, partial 1 = fundamental). Each voice is
   *  RMS-normalized to a unit sine (timbreRmsScale), so equal data loudness = equal RMS. */
  const TIMBRES = {
    dT_cmblens: { name: 'soft (flute-like)', harm: [1, 0.35, 0.12, 0.05] },
    T_tot:      { name: 'bright (5 harmonics)', harm: [1, 0.5, 0.33, 0.25, 0.2] },
    dT_tsz:     { name: 'hollow (odd harmonics)', harm: [1, 0, 0.42, 0, 0.22, 0, 0.1] },
    dT_ksz:     { name: 'reedy', harm: [1, 0.6, 0.4, 0.25, 0.15, 0.1] },
    dT_cib:     { name: 'pure (sine)', harm: [1] },
    // the Lensing panel: the unlensed CMB keeps the CMB's timbre, so lensed and unlensed differ only in the data; d and
    // r(alpha) share one timbre (r(0) = d), so the knob changes the data and not the instrument. Their peak factors
    // (sum / rms of the partials) are at most the CMB's and the tSZ's, so the gain staging holds (tests/lensing_panel)
    dT_cmbunl:  { name: 'soft (flute-like), as the CMB', harm: [1, 0.35, 0.12, 0.05] },
    lens_d:     { name: 'warm (strong octave)', harm: [1, 0.6] },
    lens_r:     { name: 'warm (strong octave), as d', harm: [1, 0.6] },
    kappa:      { name: 'nasal (strong 3rd)', harm: [1, 0.2, 0.6] },
  };
  function timbreRmsScale(harm) {
    let s = 0; for (const a of harm) s += a * a;
    return 1 / Math.sqrt(s);
  }

  // ---------------------------------- scale modes ----------------------------------
  // How a value dT [muK] becomes pitch and loudness. Every mode: pitch = linear in the signed
  // deviation dT - centre (hot = high; +-HALF_RANGE_ST at +-pitchScale), loudness amplitude =
  // min(1, |dT - empty| / (K_SIGMA sigmaRef)), empty = the map median (the empty-sky level).
  //  'map' (DEFAULT, labelled 'scaled per map'; the stored value stays 'map'): centre = that map's median; pitchScale = that
  //     map's max |v - median| over its stored range [vmin, vmax]; sigmaRef = that map's sigma_uK.
  //     Every component in every band uses its full register and its own sigma, so without noise a weak
  //     band (CIB at 93-145 GHz, tSZ near its 217 GHz null) is still audible (with the default nominal
  //     noise, below, a map far below the noise is quiet). The tSZ sign stays
  //     audible: clusters sound below (decrement) or above (increment) the empty-sky pitch. Levels
  //     are NOT comparable across bands or components in this mode (stated in the UI).
  //  'component' ('physical per component'): centre = 0 muK; pitchScale and sigmaRef = the
  //     largest over the component's bands, so the band dependence within a component is physical
  //     (tSZ quiet near 217 GHz, CIB quiet at low frequency) and each component is equalized to its
  //     loudest band.
  //  'common' ('common muK, physical'): centre = 0 muK; one pitchScale and one sigmaRef for every
  //     map (the largest), so weak components are quiet and nearly flat, as they are in muK.
  // Map noise (SonifyCore section 2.6a; never added to the sound): in mode 'map' only, the map's own scales include the
  //     white noise an observed map of this band would carry in each value-map pixel, sigma_n = w / pixel side
  //     (SonifyCore.noisePixelSigma; w = SonifyCore.noiseLevel(noise, band), NSIDE from value_maps), in quadrature:
  //     sigmaRef = sqrt(sigma_uK^2 + sigma_n^2) and pitchScale = sqrt(pitchScale^2 + (NOISE_TAIL_Z sigma_n)^2),
  //     NOISE_TAIL_Z = 3.29 the noise's own 99.95 percentile (the stored range is the map's 0.05-99.95 percentile range;
  //     exact for a Gaussian map, an upper estimate for the skewed tSZ, kSZ and CIB maps; about.html#map-noise). A map far
  //     below the noise (the tSZ near 217 GHz) is then quiet and nearly flat; a map far above it is unchanged. 'component'
  //     and 'common' are physical scales already and stay as they are. noise 'none' (or omitted): the noise-free scales,
  //     bit for bit. Band-independent maps (CMB, kSZ) take the noise of the selected band; a view without a band (the
  //     lightcone's CMB) has none.
  const NOISE_TAIL_Z = 3.290526731491926;     // Phi^-1(0.9995)
  const DEFAULT_NOISE = SonifyCore.DEFAULT_NOISE, NOISE_MODES = SonifyCore.NOISE_MODES;
  const SCALE_MODES = ['map', 'component', 'common'];
  const DEFAULT_SCALE_MODE = 'map';
  const SCALE_LABELS = { map: 'scaled per map', component: 'physical per component', common: 'common µK (physical)' };
  const SIGMA_FROM = { map: 'this map', component: 'the component’s loudest band', common: 'the loudest map' };

  /** Per-component scales of the two cross-band modes ('component', 'common'); centre 0 muK.
   *  mode 'component': pitchScale = the largest |vmin|,|vmax| over the component's maps (all
   *    bands); sigmaRef = the largest sigma_uK over its bands.
   *  mode 'common': one pitchScale and one sigmaRef for every map (the largest). */
  function componentScales(meta, mode) {
    const out = {};
    let gP = 0, gS = 0;
    for (const m of meta.maps) {
      const p = Math.max(Math.abs(m.vmin), Math.abs(m.vmax));
      const o = out[m.component] || (out[m.component] = { pitchScale: 0, sigmaRef: 0 });
      o.pitchScale = Math.max(o.pitchScale, p); o.sigmaRef = Math.max(o.sigmaRef, m.sigma_uK);
      gP = Math.max(gP, p); gS = Math.max(gS, m.sigma_uK);
    }
    if (mode === 'common') for (const k in out) { out[k].pitchScale = gP; out[k].sigmaRef = gS; }
    for (const k in out) out[k].centre = 0;
    return out;
  }
  /** Noise rms [muK] in one value-map pixel for a noise mode (SonifyCore.NOISE_MODES) in a band; 0 for 'none', an
   *  omitted mode, a band-less view or value maps without an NSIDE. */
  function pixelNoise(meta, band, noise) {
    const w = SonifyCore.noiseLevel(noise, band), nside = meta.value_maps && meta.value_maps.nside;
    return w > 0 && nside > 0 ? SonifyCore.noisePixelSigma(w, nside) : 0;
  }
  /** {centre, pitchScale, sigmaRef, mode} of one voice (component comp in band) for a scale mode
   *  (see SCALE_MODES above; unknown modes fall back to the default 'map'). noise: a SonifyCore.NOISE_MODES key
   *  (omitted: 'none'); in mode 'map' it adds sigmaMap (the map's own sigma_uK), sigmaNoise (the pixel noise rms) and
   *  noiseW (muK-arcmin), and enters sigmaRef and pitchScale as described above. */
  function voiceScales(meta, comp, band, mode, noise) {
    if (mode === 'component' || mode === 'common') {
      const s = componentScales(meta, mode)[comp];
      if (!s) throw new Error('no value maps for ' + comp);
      return { centre: 0, pitchScale: s.pitchScale, sigmaRef: s.sigmaRef, mode };
    }
    const e = findMap(meta, comp, band);
    if (!e) throw new Error('no value map for ' + comp + ' at ' + band + ' GHz');
    const c = e.median_uK, sn = pixelNoise(meta, band, noise);
    let p = Math.max(1e-12, e.vmax - c, c - e.vmin), sig = e.sigma_uK;
    if (sn > 0) { p = Math.sqrt(p * p + (NOISE_TAIL_Z * sn) ** 2); sig = Math.sqrt(sig * sig + sn * sn); }
    return { centre: c, pitchScale: p, sigmaRef: sig, mode: 'map', sigmaMap: e.sigma_uK, sigmaNoise: sn,
      noiseW: sn > 0 ? SonifyCore.noiseLevel(noise, band) : 0 };
  }
  /** voiceScales for every component that has a map in this band: {comp: scales}. */
  function scaleTable(meta, band, mode, noise) {
    const out = {};
    for (const comp of meta.components || []) if (findMap(meta, comp, band)) out[comp] = voiceScales(meta, comp, band, mode, noise);
    return out;
  }
  /** The sample the audio engine (sky_audio.js) consumes for one voice. uK: the sky value [muK]
   *  (null while its map loads); entry: its sky_img.json entry; sc: voiceScales. The engine sees
   *  value = uK - centre (the signed deviation it sonifies: 0 = the register centre) and
   *  empty = median - centre (the empty-sky level in the same frame); uK and step (the value
   *  quantization, for the readout precision) are for display. */
  function voiceSample(comp, uK, entry, sc) {
    const ok = uK !== null && uK !== undefined && isFinite(uK);
    const s = { comp, uK: ok ? uK : null, value: ok ? uK - sc.centre : null, empty: entry.median_uK - sc.centre,
      pitchScale: sc.pitchScale, sigmaRef: sc.sigmaRef, step: valueStep(entry) };
    if (isDimensionless(entry)) s.dimensionless = true;   // kappa: a number, not muK (formatSampleValue)
    return s;
  }
  /** A map entry whose values are dimensionless (field_level.json kappa: units 'dimensionless'; its *_uK keys hold kappa). */
  function isDimensionless(entry) { return !!entry && entry.units === 'dimensionless'; }
  /** Value quantization [muK] of a map: the 16-bit step, or for a PROVISIONAL map (upcast from the
   *  8-bit v1 maps) the 8-bit level spacing over the stored range (approximate). */
  function valueStep(entry) {
    return (entry.vmax - entry.vmin) / (entry.provisional ? 255 : 65535);
  }

  function isFreqIndep(meta, comp) { return (meta.freq_indep || []).indexOf(comp) >= 0; }
  /** The sky_img.json entry for a component in a band (band ignored for CMB and kSZ). */
  function findMap(meta, comp, band) {
    const fi = isFreqIndep(meta, comp);
    for (const m of meta.maps) {
      if (m.component !== comp) continue;
      if (fi ? m.band == null : String(m.band) === String(band)) return m;
    }
    return null;
  }
  function bandList(meta) { return (meta.bands || []).map(Number).sort((a, b) => a - b); }
  /** Experiment grouping for the band buttons (labels only; the band list itself comes from JSON).
   *  One table, shared with the sonifier: SonifyCore.BAND_GROUPS. */
  function bandGroup(b) { return SonifyCore.BAND_GROUPS[b] || 'other'; }

  /** tSZ sign at a band from sky_img.json tsz_g (g(x) < 0: decrement, > 0: increment); 'null' at a band at the tSZ
   *  null (SonifyCore.isTszNull: 217 GHz, g = -0.0083), where clusters are nearly silent. */
  function tszPolarity(meta, band) {
    const g = meta.tsz_g ? meta.tsz_g[String(band)] : undefined;
    if (g === undefined) return 'unknown';
    return SonifyCore.isTszNull(band) || g === 0 ? 'null' : g < 0 ? 'decrement' : 'increment';
  }

  /** The Total's parts from sky_img.json T_tot_parts (CMB + tSZ + CIB when absent: older files). */
  function totalParts(meta) { return SonifyCore.totalParts(meta); }
  /** Component toggling with the T_tot rule: T_tot is mutually exclusive with its parts (totalParts(meta));
   *  a non-part may accompany either. And one voice per register (REGISTER_SLOT): a voice turned on turns off the
   *  others of its register (the Lensing panel's CMB voices, the Total and the CMB; kappa and the tSZ). At least one
   *  component stays on. */
  function toggleComponent(active, comp, meta) {
    const s = new Set(active), parts = totalParts(meta);
    if (s.has(comp)) { if (s.size > 1) s.delete(comp); return Array.from(s); }
    s.add(comp);
    for (const c of Array.from(s)) if (c !== comp && REGISTER_SLOT[c] !== undefined && REGISTER_SLOT[c] === REGISTER_SLOT[comp]) s.delete(c);
    if (comp === 'T_tot') for (const p of parts) s.delete(p);
    else if (parts.indexOf(comp) >= 0) s.delete('T_tot');
    return Array.from(s);
  }
  /** Tooltip of the Total button, from the parts in the data. */
  function totalTitle(meta) {
    const parts = totalParts(meta), out = SonifyCore.VOICED.filter((c) => parts.indexOf(c) < 0);
    return 'Total = ' + SonifyCore.totalPartsLabel(meta) + ' in the selected band (excludes them' +
      out.map((c) => '; ' + COMP_LABELS[c] + ' not included').join('') + ')';
  }

  // ---------------------------------- the surrogate sky (Sky: Original | Surrogate) ----------------------------------
  // field_level.json (export_field_level.py) holds a twin of the sky: every a_lm (l <= 3000) times one seeded random
  // phase per (l, m) shared by every field, so every auto- and cross-spectrum is the real sky's while the phases (the
  // clusters, the sparsity, every coincidence of two maps at a pixel) are new. The Sonifier, which hears spectra only,
  // cannot tell the two apart; the sky views can. The twin index (twin.meta) has sky_img.json's layout; its -y tSZ
  // bands come from the +y codes (codes_from) and its T_tot is the sum of the twin parts (sum_of, added here).
  const SKY_WORLDS = ['real', 'twin'];
  const DEFAULT_SKY_WORLD = 'real';
  // The pages name the two skies 'original' (the simulation, id 'real') and 'surrogate' (the random-phase sky, id 'twin':
  // the surrogate-data method of Theiler et al. 1992, its phases shared across the maps as in Prichard & Theiler 1994).
  // The ids stay those of the data files (field_level.json twin, the *_twin files); the pages show only the names.
  const SKY_WORLD_NAMES = Object.freeze({ real: 'original', twin: 'surrogate' });
  /** A sky's name as the pages show it: 'original' or 'surrogate' ('noise' and anything else unchanged). */
  function skyWorldName(world) { return SKY_WORLD_NAMES[world] || world; }
  /** The twin's index for createMapStore, findMap, legendRows and keyHTML: field_level.json twin.meta with a T_tot
   *  entry per band (the real index has T_tot): file null, sum_of its parts (T_tot_parts, at that band), vmin and vmax
   *  the sums of the parts' (the range of the sum), the statistics of the summed decoded parts (twin.T_tot_scales) and
   *  no display images (there is no twin T_tot image). fl: field_level.json; real: sky_img.json. Throws on an index
   *  this code cannot read. */
  function twinMeta(fl, real) {
    if (!fl || fl.version !== 1 || !fl.twin || !fl.twin.meta) throw new Error('field_level.json has no surrogate index (version ' + (fl && fl.version) + ')');
    const t = fl.twin.meta;
    if (t.version !== 3) throw new Error('surrogate index version ' + t.version + ' (need 3: HEALPix value maps)');
    checkValueLayout(t.value_maps);
    const maps = t.maps.slice(), comps = (t.components || []).slice();
    const parts = t.T_tot_parts || totalParts(real), per = (fl.twin.T_tot_scales || {}).per_band || {};
    if (real && (real.components || []).indexOf('T_tot') >= 0) {
      for (const b of bandList(t)) {
        const s = per[String(b)], ps = parts.map((c) => findMap(t, c, b));
        if (!s || ps.some((e) => !e)) continue;
        maps.push({ component: 'T_tot', band: b, file: null, sum_of: ps.map((e) => ({ component: e.component, band: e.band })),
          vmin: ps.reduce((a, e) => a + e.vmin, 0), vmax: ps.reduce((a, e) => a + e.vmax, 0),
          mean_uK: s.mean_uK, median_uK: s.median_uK, sigma_uK: s.sigma_uK, rms_uK: s.rms_uK, real_scales: s.real_scales,
          ell_max: ps[0].ell_max, provisional: false, world: 'twin', display: null });
      }
      if (comps.indexOf('T_tot') < 0 && maps.some((e) => e.component === 'T_tot')) comps.push('T_tot');
    }
    return Object.assign({}, t, { maps, components: comps, world: 'twin' });
  }
  /** The scales of a twin voice (field_level.json twin.scoring): voiceScales of the REAL entry (the same component,
   *  band, scale mode and noise), so the pitch range S, the level sigma and the noise are the real map's; in mode 'map'
   *  the centre moves to the twin's own median (its empty-sky level; voiceSample's empty is then 0). The physical modes
   *  keep their centre, 0 muK. So pitch and loudness per muK are the same on both skies; only the empty-sky level is
   *  the twin's own. real: sky_img.json; twin: twinMeta. */
  function twinVoiceScales(real, twin, comp, band, mode, noise) {
    const sc = voiceScales(real, comp, band, mode, noise), e = findMap(twin, comp, band);
    if (!e) throw new Error('no surrogate map for ' + comp + ' at ' + band + ' GHz');
    if (sc.mode === 'map') sc.centre = e.median_uK;
    sc.world = 'twin';
    return sc;
  }
  /** twinVoiceScales for every component with a real and a twin map in this band: {comp: scales}. */
  function twinScaleTable(real, twin, band, mode, noise) {
    const out = {};
    for (const comp of real.components || []) {
      if (findMap(real, comp, band) && findMap(twin, comp, band)) out[comp] = twinVoiceScales(real, twin, comp, band, mode, noise);
    }
    return out;
  }
  /** The address's value for the surrogate sky (sky=surrogate); SKY_HASH_ALIASES are read as it too (sky=twin). */
  const SKY_HASH_SURROGATE = 'surrogate', SKY_HASH_ALIASES = Object.freeze(['surrogate', 'twin']);
  /** The sky a page's address asks for: 'twin' (the surrogate) for a fragment with sky=surrogate or sky=twin (e.g.
   *  '#sky=surrogate', '#demo=cluster&sky=surrogate'), else 'real' (no fragment, any other value). */
  function skyWorldFromHash(hash) {
    let v = null;
    try { v = new URLSearchParams(String(hash || '').replace(/^#/, '')).get('sky'); } catch (e) { v = null; }
    return SKY_HASH_ALIASES.indexOf(v) >= 0 ? 'twin' : DEFAULT_SKY_WORLD;
  }
  /** The fragment for a sky, the other parameters kept in their order: sky=surrogate added (last) for the surrogate,
   *  removed for the original sky, so a link at the default has no sky parameter. '' when nothing is left, else '#...'. */
  function hashWithSkyWorld(hash, world) {
    let q;
    try { q = new URLSearchParams(String(hash || '').replace(/^#/, '')); } catch (e) { q = new URLSearchParams(''); }
    q.delete('sky');
    if (world === 'twin') q.append('sky', SKY_HASH_SURROGATE);
    const s = q.toString();
    return s ? '#' + s : '';
  }

  // ---------------------------------- the sky rain (Rain): the extrema of the maps ----------------------------------
  // field_level.json peaks (export_field_level.py; the file field_level_peaks.bin): for every field of the real and the
  // twin sky, the strict local extrema of the UNCLIPPED NSIDE-512 pixel-mean map with |h| >= 3, h = (v - median) / sigma
  // (sigma = the rms about the median of that map). Per catalogue: count uint32 RING pixels (ascending), then count int16
  // heights in units of h_unit_sigma, little-endian, each block on a 4-byte boundary. The tSZ has two catalogues per sky,
  // the +y map's (the bands with g > 0) and the -y map's (g < 0: the +y catalogue mirrored, its maxima become minima), each
  // with the per-band median and sigma (|g| times the field's). With Rain on, every extremum of a voice's map that the
  // moving ear's path passes within the rain radius plays one grain: in that voice's register and timbre, GRAIN.st
  // semitones above its register centre for a hot extremum (h > 0) and below for a cold one (the sign only), its level
  // rising with |h| on the voice's own level reference (grainParams). Grains of different voices at one place start
  // together; at most RAIN.maxPerS grains per second of travel per voice, the largest |h| kept (createRateCap).
  const RAIN = { threshold: 3, maxPerS: 30 };
  const GRAIN = { st: HALF_RANGE_ST, attack: 0.002, decay: 0.025, dur: 0.12, xRef: K_SIGMA, ampRef: 0.5, ampMax: 1 };
  /** The peak catalogue of a voice (field_level.json peaks.catalogues): world 'real' or 'twin', the component and the
   *  band. The tSZ: the catalogue whose bands include this band (the +y map's where g > 0; the -y map's where g < 0,
   *  217 GHz included); CMB and kSZ: their one catalogue; CIB and the Total: the band's. null if there is none. */
  function findPeakCatalogue(fl, world, comp, band) {
    for (const c of (fl && fl.peaks && fl.peaks.catalogues) || []) {
      if (c.world !== world || c.component !== comp) continue;
      if (c.bands) { if (c.bands[String(band)]) return c; } else if (c.band == null || String(c.band) === String(band)) return c;
    }
    return null;
  }
  /** A catalogue's sigma [muK] at a band: the per-band one for the tSZ (|g| times the field's), else its own. */
  function peakSigma(cat, band) { return cat.bands ? (cat.bands[String(band)] || {}).sigma_uK : cat.sigma; }
  /** One catalogue of the peaks file: {key, world, comp, band, nside, n, pix (Uint32Array, RING, ascending), h
   *  (Float64Array, in sigma: positive = a maximum)}. bytes: the whole file (ArrayBuffer or Uint8Array); cat: its index
   *  entry; peaks: field_level.json peaks (format, nside). Throws on a block outside the file or misaligned, pixels not
   *  ascending or off the sphere, counts of maxima and minima that differ from the index, or a big-endian file. */
  function decodePeaks(bytes, cat, peaks) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const fmt = (peaks && peaks.format) || {}, nside = (peaks && peaks.nside) || 512, npix = 12 * nside * nside, n = cat.count;
    if (fmt.endianness && fmt.endianness !== 'little') throw new Error('peaks: a ' + fmt.endianness + '-endian file (need little)');
    if (!(Number.isInteger(n) && n >= 0) || cat.offset_pix % 4 !== 0 || cat.offset_h !== cat.offset_pix + 4 * n || cat.offset_h + 2 * n > u8.length) {
      throw new Error(cat.key + ': peak block outside the file or misaligned');
    }
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), pix = new Uint32Array(n), h = new Float64Array(n);
    let nMax = 0, nMin = 0;
    for (let k = 0; k < n; k++) {
      const p = dv.getUint32(cat.offset_pix + 4 * k, true), q = dv.getInt16(cat.offset_h + 2 * k, true);
      if (p >= npix || (k && p <= pix[k - 1])) throw new Error(cat.key + ': peak pixels must be ascending RING indices below ' + npix);
      pix[k] = p; h[k] = q * cat.h_unit_sigma;
      if (q > 0) nMax++; else if (q < 0) nMin++;
    }
    if ((cat.n_max !== undefined && nMax !== cat.n_max) || (cat.n_min !== undefined && nMin !== cat.n_min)) {
      throw new Error(cat.key + ': ' + nMax + ' maxima and ' + nMin + ' minima, not ' + cat.n_max + ' and ' + cat.n_min);
    }
    return { key: cat.key, world: cat.world, comp: cat.component, band: cat.band, nside, n, pix, h };
  }
  /** Decoded peaks with their pixel centres: unit vectors (vec), theta and phi, for peaksNearArc. The RING order runs
   *  ring by ring from the north pole, so ascending pixels are sorted by theta: theta strips are index ranges. */
  function peakIndex(p) {
    const n = p.n, vec = new Float64Array(3 * n), theta = new Float64Array(n), phi = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const a = pix2angRing(p.nside, p.pix[k]), v = unit(a.theta, a.phi);
      if (k && a.theta < theta[k - 1]) throw new Error(p.key + ': peaks not in RING order');
      theta[k] = a.theta; phi[k] = a.phi; vec[3 * k] = v[0]; vec[3 * k + 1] = v[1]; vec[3 * k + 2] = v[2];
    }
    return Object.assign({}, p, { vec, theta, phi });
  }
  function lowerBound(arr, x) {
    let lo = 0, hi = arr.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < x) lo = m + 1; else hi = m; }
    return lo;
  }
  /** The peaks (indices into idx, ascending) within radius [rad] of the minor great-circle arc from a to b ({theta, phi};
   *  a = b: within radius of the point). Candidates: the theta strip the arc can reach (each point of an arc lies within
   *  half its length of an endpoint) and, within it, the cap around the arc's midpoint; then the exact distance, to the
   *  great circle where the foot of the perpendicular lies on the arc, else to the nearer endpoint. */
  function peaksNearArc(idx, a, b, radius) {
    const va = unit(a.theta, a.phi), vb = unit(b.theta, b.phi), out = [], V = idx.vec;
    const nx = va[1] * vb[2] - va[2] * vb[1], ny = va[2] * vb[0] - va[0] * vb[2], nz = va[0] * vb[1] - va[1] * vb[0];
    const sn = Math.hypot(nx, ny, nz), L = Math.atan2(sn, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]), reach = L / 2 + radius;
    const k0 = lowerBound(idx.theta, Math.min(a.theta, b.theta) - reach - 1e-12), k1 = lowerBound(idx.theta, Math.max(a.theta, b.theta) + reach + 1e-12);
    const mx = va[0] + vb[0], my = va[1] + vb[1], mz = va[2] + vb[2], mn = Math.hypot(mx, my, mz);
    const useMid = mn > 1e-9 && reach < Math.PI, cosReach = Math.cos(Math.min(Math.PI, reach)) - 1e-12, line = sn > 1e-15;
    const ux = line ? nx / sn : 0, uy = line ? ny / sn : 0, uz = line ? nz / sn : 0;
    const ang = (px, py, pz, v) => Math.atan2(Math.hypot(py * v[2] - pz * v[1], pz * v[0] - px * v[2], px * v[1] - py * v[0]), px * v[0] + py * v[1] + pz * v[2]);
    for (let k = k0; k < k1; k++) {
      const px = V[3 * k], py = V[3 * k + 1], pz = V[3 * k + 2];
      if (useMid && (px * mx + py * my + pz * mz) / mn < cosReach) continue;
      let d;
      if (line) {
        const s = px * ux + py * uy + pz * uz, qx = px - s * ux, qy = py - s * uy, qz = pz - s * uz;   // the foot (not normalized)
        const t1 = (va[1] * qz - va[2] * qy) * ux + (va[2] * qx - va[0] * qz) * uy + (va[0] * qy - va[1] * qx) * uz;
        const t2 = (qy * vb[2] - qz * vb[1]) * ux + (qz * vb[0] - qx * vb[2]) * uy + (qx * vb[1] - qy * vb[0]) * uz;
        d = t1 >= 0 && t2 >= 0 ? Math.asin(Math.min(1, Math.abs(s))) : Math.min(ang(px, py, pz, va), ang(px, py, pz, vb));
      } else d = ang(px, py, pz, va);
      if (d <= radius) out.push(k);
    }
    return out;
  }
  /** The rain's catalogues from field_level.json (fl) and the bytes of its peaks file: get(world, comp, band) -> {key,
   *  cat, index (peakIndex), sigma (peakSigma at the band)} or null; each catalogue is decoded and indexed once, when it
   *  is first asked for. decoded(): how many are. Throws on an index without catalogues or a file of the wrong size. */
  function createPeakStore(fl, bytes) {
    if (!fl || !fl.peaks || !Array.isArray(fl.peaks.catalogues)) throw new Error('field_level.json has no peak catalogues');
    const size = bytes.byteLength;
    if (fl.peaks.bytes !== undefined && size !== fl.peaks.bytes) throw new Error(fl.peaks.file + ': ' + size + ' bytes, not ' + fl.peaks.bytes);
    const cache = new Map();
    function get(world, comp, band) {
      const cat = findPeakCatalogue(fl, world, comp, band);
      if (!cat) return null;
      let index = cache.get(cat.key);
      if (!index) { index = peakIndex(decodePeaks(bytes, cat, fl.peaks)); cache.set(cat.key, index); }
      return { key: cat.key, cat, index, sigma: peakSigma(cat, band) };
    }
    return { get, decoded: () => cache.size };
  }
  /** The rain's deterministic rate cap for one voice: at most maxPerS grains in any `rate` consecutive samples (one second
   *  of travel at the control rate). A sample's candidates are taken largest |h| first (then the lower pixel), and only
   *  those with |h| at or above the maxPerS-th largest |h| of the candidates in the last second, while that second's
   *  count allows; so when the rain is denser than the cap, the largest extrema of each second sound. step(cands) ->
   *  {kept, cand, keptN}: the grains kept, and the candidates and grains of the last second (this sample included). */
  function createRateCap(maxPerS, rate) {
    const W = Math.max(1, Math.round(rate)), hist = [];       // the last W - 1 samples: {abs: |h| of the candidates, kept}
    function step(cands) {
      const sorted = cands.slice().sort((x, y) => Math.abs(y.h) - Math.abs(x.h) || x.pix - y.pix), abs = sorted.map((c) => Math.abs(c.h));
      let fired = 0;
      const all = abs.slice();
      for (const s of hist) { fired += s.kept; for (const v of s.abs) all.push(v); }
      let thresh = 0;
      if (all.length > maxPerS) { all.sort((x, y) => y - x); thresh = all[maxPerS - 1]; }
      const kept = [];
      for (const c of sorted) { if (fired >= maxPerS || Math.abs(c.h) < thresh) break; kept.push(c); fired++; }
      hist.push({ abs, kept: kept.length });
      let cand = 0, keptN = 0;
      for (const s of hist) { cand += s.abs.length; keptN += s.kept; }
      if (hist.length >= W) hist.shift();
      return { kept, cand, keptN };
    }
    return { step, reset: () => { hist.length = 0; } };
  }
  /** The rain of one moving ear (Rain on, during a scan or a sweep). step(p, sources, radius): p = the ear's next sample
   *  ({theta, phi}); sources = [{comp, key, index (peakIndex), sigma}] for the voices on; radius [rad]. A peak rings when it
   *  comes within radius of the path (the arc from the previous sample to p), once per pass: it rings again only after
   *  the path has left it and come back. The first sample of a pass (after reset) rings the peaks within radius of it; a
   *  catalogue that joins during a pass (a voice, the band or the sky changed) starts with the peaks already near the ear,
   *  silent. Then each voice's rate cap (maxPerS, default RAIN.maxPerS, per `rate` samples). Returns {grains: [{comp, key,
   *  k, pix, h, sigma, theta, phi}] (voice order, then largest |h|), rates: {comp: {cand, kept}}: the candidates and the
   *  grains in the last second of travel}. */
  function createRainTracker(opts) {
    opts = opts || {};
    const maxPerS = opts.maxPerS || RAIN.maxPerS, rate = opts.rate || 40, near = new Map(), caps = new Map();
    let last = null;
    function reset() { last = null; near.clear(); caps.clear(); }
    function step(p, sources, radius) {
      const a = last || p, start = !last, byComp = new Map(), grains = [], rates = {};
      for (const s of sources) {
        const ids = peaksNearArc(s.index, a, p, radius), prev = near.get(s.key), I = s.index;
        near.set(s.key, new Set(ids));
        const c = byComp.get(s.comp) || []; byComp.set(s.comp, c);
        if (!prev && !start) continue;                // joined during the pass: seeded, silent
        for (const k of ids) {
          if (!prev || !prev.has(k)) c.push({ comp: s.comp, key: s.key, k, pix: I.pix[k], h: I.h[k], sigma: s.sigma, theta: I.theta[k], phi: I.phi[k] });
        }
      }
      const keys = new Set(sources.map((s) => s.key));
      for (const key of Array.from(near.keys())) if (!keys.has(key)) near.delete(key);   // a catalogue that left: forgotten
      for (const comp of Array.from(caps.keys())) if (!byComp.has(comp)) caps.delete(comp);
      const rank = (c) => { const i = VOICE_ORDER.indexOf(c); return i < 0 ? VOICE_ORDER.length : i; };
      for (const comp of Array.from(byComp.keys()).sort((x, y) => rank(x) - rank(y))) {
        let cap = caps.get(comp);
        if (!cap) caps.set(comp, cap = createRateCap(maxPerS, rate));
        const r = cap.step(byComp.get(comp));
        for (const g of r.kept) grains.push(g);
        rates[comp] = { cand: r.cand, kept: r.keptN };
      }
      last = { theta: p.theta, phi: p.phi };
      return { grains, rates };
    }
    return { step, reset, get last() { return last; } };
  }
  /** A rain grain of voice comp for an extremum of height h [sigma]: GRAIN.st semitones above comp's register centre for
   *  a hot extremum (h > 0), below for a cold one (the sign only). Its level is on the voice's level reference:
   *  x = |h| sigmaCat / sigmaRef is the extremum's distance from the empty sky in units of the voice's sigma (sigmaRef:
   *  voiceScales, with the scale mode and the map noise; sigmaCat: the catalogue's sigma at the band, peakSigma), and its
   *  amplitude, relative to a voice at full scale, is min(ampMax, ampRef sqrt(x / xRef)): -6 dB at 3 sigma (xRef = K_SIGMA,
   *  where a voice reaches full scale), +3 dB per doubling of x, full scale from 12 sigma. Envelope: a linear rise over
   *  GRAIN.attack, an exponential decay (time constant GRAIN.decay), stopped at GRAIN.dur. */
  function grainParams(comp, h, sigmaCat, sigmaRef) {
    const sign = h < 0 ? -1 : 1, x = Math.abs(h) * (sigmaCat > 0 && sigmaRef > 0 ? sigmaCat / sigmaRef : 1);
    return { comp, sign, x, f: registerCentre(comp) * Math.pow(2, sign * GRAIN.st / 12),
      amp: Math.min(GRAIN.ampMax, GRAIN.ampRef * Math.sqrt(x / GRAIN.xRef)), attack: GRAIN.attack, decay: GRAIN.decay, dur: GRAIN.dur };
  }
  /** An angle [rad] in arcminutes as the pages print it ('23′', '6.9′'). */
  function arcminText(rad) { const a = rad / DEG * 60; return (a < 10 ? a.toFixed(1) : a.toFixed(0)) + '′'; }
  /** The rain's status line (above the colour bar while Rain is on). s = {state: 'loading' | 'error' | 'idle' | 'moving',
   *  error (a message), radius [rad], comps (the voices on), rates ({comp: {cand, kept}}: tracker rates)}. Returns {text,
   *  thinned: the voices whose rain the cap thins now}. */
  function rainStatus(s) {
    if (s.state === 'loading') return { text: 'Rain: loading the peaks…', thinned: [] };
    if (s.state === 'error') return { text: 'Rain unavailable: ' + s.error, thinned: [] };
    const r = arcminText(s.radius), comps = VOICE_ORDER.filter((c) => (s.comps || []).indexOf(c) >= 0);
    if (!comps.length) return { text: 'Rain: turn on a component to hear its peaks.', thinned: [] };
    // the residual r(alpha) has catalogues at the computed steps only: its rain is that of the nearest one (s.alpha)
    const step = comps.indexOf('lens_r') >= 0 ? '. R(λ) peaks: the nearest computed step, λ = ' + lensStepText(nearestLensNode(s.alpha || 0).alpha) : '';
    if (s.state !== 'moving') {
      return { text: 'Rain: each extremum beyond ' + RAIN.threshold + 'σ within ' + r + ' of the ear’s path plays a grain. Drag with Scan on, or press Sweep' + step + '.', thinned: [] };
    }
    const thinned = [], parts = comps.map((c) => {
      const q = (s.rates || {})[c] || { cand: 0, kept: 0 };
      if (q.cand > q.kept) thinned.push(c);
      return VOICE_LABELS[c] + ' ' + q.kept + '/s' + (q.cand > q.kept ? ' (thinned from ' + q.cand + ')' : '');
    });
    return { text: 'Rain within ' + r + ': ' + parts.join(' · ') + (thinned.length ? '; the largest |h| kept' : '') + step, thinned };
  }

  // ---------------------------------- lensing (the Lensing panel and its delensing knob) ----------------------------------
  // field_level.json lensing (export_field_level.py), for the real and the twin sky: value maps of the lensing signal
  // d = T_len - T_unl ('lens_d'), the residuals r(0.5) ('lens_r05') and r1 = r(1) ('lens_r1'), r(alpha) = T_len remapped
  // by alpha grad(phi) minus T_unl, and kappa; the unlensed CMB is derived, T_unl = T_len - d at the pixel (lensing.meta
  // derived). The Lensing panel adds four voices that share the CMB register, one at a time (REGISTER_SLOT): the lensed
  // CMB (the existing map), the unlensed CMB, d and the residual r(alpha), which the knob alpha (0 = lensed, 1 = delensed
  // with kappa) interpolates through the three computed steps by the index's quadratic (lensing.knob, lagrangeWeights),
  // pixel by pixel. kappa (dimensionless) is an extra voice in the tSZ register. One level reference per comparison: the
  // unlensed CMB is scored on the lensed CMB's pitch range and sigma, and d and r(alpha) on d's (alpha = 0), so the drop
  // in level as alpha rises IS the delensing efficiency (lensResidualDb; real -14.3 dB at alpha = 1, twin +2.8 dB: the
  // twin's kappa does not fit its CMB). On the twin, its own d, r(0.5), r1, kappa and T_unl = twin T_len - twin d, scored
  // on the real maps' scales (field_level.json twin.scoring). The pages show the knob as λ and the residual as R(λ) (as
  // the paper: alpha there is the pitch-scale exponent and r the duet's correlation); the code and the data keep alpha
  // and r (lens_r, lens_r05, lens_r1, the index's 'r(0.5) / d').
  /** The panel's CMB voices (the CMB register) and the voices field_level.json carries (the Lensing panel). */
  const LENS_VOICES = ['dT_cmblens', 'dT_cmbunl', 'lens_d', 'lens_r'];
  const LENS_COMPS = ['dT_cmbunl', 'lens_d', 'lens_r', 'kappa'];
  /** The knob's computed steps (field_level.json lensing.interpolation_check.nodes): alpha and the value map. */
  const LENS_NODES = Object.freeze([{ alpha: 0, comp: 'lens_d' }, { alpha: 0.5, comp: 'lens_r05' }, { alpha: 1, comp: 'lens_r1' }]);
  const ALPHA_STEP = 0.05, DEFAULT_ALPHA = 0;
  const T_UNL_RULE = 'T_unl = T_len - d';
  /** The knob's weights of d = r(0), r(0.5) and r1 = r(1) at alpha: the quadratic through the three steps in Lagrange form
   *  (lensing.knob): w0 = 2 (alpha - 0.5) (alpha - 1), w05 = 4 alpha (1 - alpha), w1 = 2 alpha (alpha - 0.5); they sum to
   *  1 and give each node exactly at its alpha. */
  function lagrangeWeights(alpha) {
    return [2 * (alpha - 0.5) * (alpha - 1), 4 * alpha * (1 - alpha), 2 * alpha * (alpha - 0.5)];
  }
  /** The computed step nearest to alpha (LENS_NODES; halfway, the upper one): the residual's image and rain catalogue. */
  function nearestLensNode(alpha) { return LENS_NODES[Math.max(0, Math.min(2, Math.round(2 * alpha)))]; }
  /** alpha is one of the computed steps (to 1e-9). */
  function isLensNode(alpha) { return LENS_NODES.some((n) => Math.abs(n.alpha - alpha) < 1e-9); }
  /** A step's alpha as the pages print it ('0', '0.5', '1'). */
  function lensStepText(a) { return String(+a.toFixed(2)); }
  /** The index's component of a lensing map on a sky: 'lens_d' or 'lens_d_twin' (likewise r(0.5), r1, kappa, T_unl). */
  function lensIndexComp(comp, world) { return comp + (world === 'twin' ? '_twin' : ''); }
  /** field_level.json's lensing index, checked: version 1, HEALPix value maps, the three nodes and kappa per sky, the
   *  derived T_unl per sky by the rule this code knows. Returns lensing. Throws on an index this code cannot read. */
  function checkLensing(fl) {
    const L = fl && fl.lensing;
    if (!fl || fl.version !== 1 || !L || !L.meta) throw new Error('field_level.json has no lensing index (version ' + (fl && fl.version) + ')');
    if (L.meta.version !== 3) throw new Error('lensing index version ' + L.meta.version + ' (need 3: HEALPix value maps)');
    checkValueLayout(L.meta.value_maps);
    const nodes = (L.interpolation_check || {}).nodes || {};
    for (const n of LENS_NODES) if (nodes[String(n.alpha)] !== n.comp) throw new Error('lensing: the knob\'s node at ' + n.alpha + ' is ' + nodes[String(n.alpha)] + ', not ' + n.comp);
    for (const w of SKY_WORLDS) {
      for (const c of LENS_NODES.map((n) => n.comp).concat('kappa')) {
        if (!(L.meta.maps || []).some((e) => e.component === lensIndexComp(c, w) && e.file)) throw new Error('lensing: no ' + lensIndexComp(c, w) + ' value map');
      }
      const u = (L.meta.derived || []).find((e) => e.component === lensIndexComp('dT_cmbunl', w));
      if (!u || !u.derived || u.derived.rule !== T_UNL_RULE) throw new Error('lensing: no ' + lensIndexComp('dT_cmbunl', w) + ' by the rule ' + T_UNL_RULE);
    }
    return L;
  }
  /** The Lensing panel's voice entries on one sky (world 'real' or 'twin') at the knob's alpha, in the sky_img.json entry
   *  layout, named by voice (component dT_cmbunl, lens_d, lens_r, kappa; index_component: the index's name):
   *  - dT_cmbunl: the derived T_unl (file null; diff_of: T_len of the sky's index, d of the lensing index);
   *  - lens_d, kappa: the stored maps;
   *  - lens_r: r(alpha), the knob (file null; knob_of: the three nodes, weights: lagrangeWeights(alpha)); its median and
   *    mean are the nodes' with the knob's weights, its range [vmin, vmax] spans sum_k |w_k| (vmax_k - vmin_k) (the
   *    quantization of the combination: valueStep), and its display is the NEAREST computed step's image (display.step),
   *    in the real d's colour range as every d and r image. */
  function lensEntries(fl, world, alpha) {
    const L = checkLensing(fl), a = alpha === undefined ? DEFAULT_ALPHA : alpha;
    const stored = (c) => L.meta.maps.find((e) => e.component === lensIndexComp(c, world));
    const named = (e, comp) => Object.assign({}, e, { component: comp, index_component: e.component });
    const unl = L.meta.derived.find((e) => e.component === lensIndexComp('dT_cmbunl', world));
    const nodes = LENS_NODES.map((n) => stored(n.comp)), w = lagrangeWeights(a), near = nearestLensNode(a);
    const dot = (f) => nodes.reduce((s, e, k) => s + w[k] * f(e), 0);
    const half = nodes.reduce((s, e, k) => s + Math.abs(w[k]) * (e.vmax - e.vmin) / 2, 0), mid = dot((e) => (e.vmin + e.vmax) / 2);
    const nd = nodes[LENS_NODES.indexOf(near)].display;
    const r = { component: 'lens_r', index_component: null, band: null, file: null, world, units: 'muK',
      label: 'delensing residual R(' + lensStepText(a) + '), interpolated between the computed steps' + (world === 'twin' ? ' (surrogate)' : ''),
      knob_of: LENS_NODES.map((n) => ({ alpha: n.alpha, component: lensIndexComp(n.comp, world) })), alpha: a, weights: w,
      vmin: mid - half, vmax: mid + half, median_uK: dot((e) => e.median_uK), mean_uK: dot((e) => e.mean_uK), sigma_uK: null,
      ell_max: nodes[0].ell_max, provisional: false,
      display: nd ? Object.assign({}, nd, { step: near.alpha, exact: isLensNode(a) }) : null };
    return [Object.assign(named(unl, 'dT_cmbunl'), { diff_of: { T_len: 'dT_cmblens', d: lensIndexComp('lens_d', world) } }),
      named(stored('lens_d'), 'lens_d'), r, named(stored('kappa'), 'kappa')];
  }
  /** A sky's index with the Lensing panel's voices (lensEntries) added, for findMap, legendRows and keyHTML: sky (sky_img.json
   *  or twinMeta) with those entries appended and the voices band-independent. components stay the sky's (scaleTable). */
  function lensMeta(sky, fl, world, alpha) {
    return Object.assign({}, sky, { maps: sky.maps.concat(lensEntries(fl, world, alpha)),
      freq_indep: (sky.freq_indep || []).filter((c) => LENS_COMPS.indexOf(c) < 0).concat(LENS_COMPS) });
  }
  /** The scales of a Lensing panel voice (voiceScales' layout). One level reference per comparison:
   *  - dT_cmbunl: the lensed CMB's (voiceScales of sky_img.json dT_cmblens, the same band, mode and noise), so lensed and
   *    unlensed compare per muK;
   *  - lens_d and lens_r: d's, at alpha = 0 whatever the knob (mode 'map': the real d's pitch range and sigma; 'component':
   *    d's largest |v| and sigma; 'common': the sky's common muK scale), so the residual's level falls with alpha by its
   *    rms re d (lensResidualDb). Not observed in any band: no map noise;
   *  - kappa: dimensionless, its own map's scales in every mode (mode 'map': its range and sigma; the physical modes: 0 at
   *    the centre, its largest |kappa| and sigma), no map noise.
   *  The scales are the REAL maps' on both skies (twin.scoring); in mode 'map' the centre is the voice's own median on its
   *  sky (r(alpha): the nodes' medians with the knob's weights), so its empty sky is the register centre. sigmaFrom names
   *  the reference for the Sound key. real: sky_img.json; fl: field_level.json. */
  function lensVoiceScales(real, fl, world, comp, band, mode, noise, alpha) {
    const L = checkLensing(fl).meta, own = lensEntries(fl, world, alpha).find((e) => e.component === comp);
    if (!own) throw new Error('no lensing voice ' + comp);
    const m = SCALE_MODES.indexOf(mode) >= 0 ? mode : DEFAULT_SCALE_MODE, rw = world === 'twin' ? 'the original ' : 'the ';
    const physical = (c) => { const s = componentScales(L, 'component')[c]; return { centre: 0, pitchScale: s.pitchScale, sigmaRef: s.sigmaRef, mode: m }; };
    let sc, from;
    if (comp === 'dT_cmbunl') { sc = voiceScales(real, 'dT_cmblens', band, m, noise); from = rw + 'lensed CMB'; }
    else if (comp === 'kappa') { sc = m === 'map' ? voiceScales(L, 'kappa', band, 'map', 'none') : physical('kappa'); from = world === 'twin' ? 'the original map' : 'this map'; }
    else {
      sc = m === 'map' ? voiceScales(L, 'lens_d', band, 'map', 'none') : m === 'component' ? physical('lens_d') : voiceScales(real, 'dT_cmblens', band, 'common');
      from = comp === 'lens_r' ? (world === 'twin' ? 'the original d' : 'd') + ', λ = 0' : world === 'twin' ? 'the original d' : 'this map';
    }
    if (sc.mode === 'map') sc.centre = own.median_uK;
    sc.world = world; sc.sigmaFrom = from;
    if (comp === 'kappa') sc.dimensionless = true;
    return sc;
  }
  /** lensVoiceScales for the four voices: {dT_cmbunl, lens_d, lens_r, kappa}. */
  function lensScaleTable(real, fl, world, band, mode, noise, alpha) {
    const out = {};
    for (const c of LENS_COMPS) out[c] = lensVoiceScales(real, fl, world, c, band, mode, noise, alpha);
    return out;
  }
  /** The value maps of one sky with the Lensing panel's voices: the createMapStore interface (get, request, error,
   *  isReady) over the sky's own store (o.sky: sky_img.json's or the twin's) and the lensing index's (o.lens: createMapStore
   *  of field_level.json lensing.meta, shared by both skies). o.world: 'real' or 'twin'; o.fl: field_level.json; o.alpha():
   *  the knob now. A sky voice is the sky store's; lens_d and kappa are the lensing store's (the sky's own maps); dT_cmbunl
   *  is T_len - d at the pixel (makeSumMap with weights [1, -1]) and lens_r the knob's weighted sum of the three nodes, each
   *  ready when its parts are (and loading them when asked), a part's failure its failure. nodeMaps(): the three node maps
   *  once all are in (else null; it starts no load), for lensGram. */
  function createLensStore(o) {
    const sky = o.sky, lens = o.lens, world = o.world, cache = new Map();
    const ix = (c) => lensIndexComp(c, world);
    const parts = (comp) => (comp === 'dT_cmbunl' ? [[sky, 'dT_cmblens'], [lens, ix('lens_d')]]
      : comp === 'lens_r' ? LENS_NODES.map((n) => [lens, ix(n.comp)]) : null);
    const own = (comp) => comp === 'lens_d' || comp === 'kappa';
    function combo(comp, maps) {
      const a = comp === 'lens_r' ? o.alpha() : 0, key = comp + '|' + a, hit = cache.get(key);
      if (hit && hit.parts.every((m, k) => m === maps[k])) return hit;
      const e = lensEntries(o.fl, world, a).find((x) => x.component === comp);
      const m = makeSumMap(e, maps, comp === 'lens_r' ? e.weights : [1, -1]);
      if (cache.size > 32) cache.clear();
      cache.set(key, m);
      return m;
    }
    function get(comp, band) {
      if (own(comp)) return lens.get(ix(comp), null);
      const ps = parts(comp);
      if (!ps) return sky.get(comp, band);
      const ms = ps.map(([st, c]) => st.get(c, null));
      return ms.every(Boolean) ? combo(comp, ms) : null;
    }
    function request(comp, band, ropts) {
      if (own(comp)) return lens.request(ix(comp), null, ropts);
      const ps = parts(comp);
      if (!ps) return sky.request(comp, band, ropts);
      return Promise.all(ps.map(([st, c]) => st.request(c, null, ropts))).then((ms) => combo(comp, ms));
    }
    function error(comp, band) {
      if (own(comp)) return lens.error(ix(comp), null);
      const ps = parts(comp);
      if (!ps) return sky.error(comp, band);
      for (const [st, c] of ps) { const e = st.error(c, null); if (e) return e; }
      return null;
    }
    function isReady(comp, band) {
      if (own(comp)) return lens.isReady(ix(comp), null);
      const ps = parts(comp);
      return ps ? ps.every(([st, c]) => st.isReady(c, null)) : sky.isReady(comp, band);
    }
    function nodeMaps() {
      return LENS_NODES.every((n) => lens.isReady(ix(n.comp), null)) ? LENS_NODES.map((n) => lens.get(ix(n.comp), null)) : null;
    }
    return { get, request, error, isReady, nodeMaps, world };
  }
  /** The Gram matrix G_ij = mean over the sphere of v_i v_j (equal-area pixels; about zero, as the index's rms) of the three
   *  node maps of one sky, decoded as they are played: so the rms of r(alpha) = sum_k w_k r_k is sqrt(w^T G w) for any
   *  alpha, with no pass over the pixels when the knob moves. maps: [d, r(0.5), r1] (createLensStore nodeMaps). */
  function lensGram(maps) {
    const n = maps[0].npix, g = [0, 0, 0, 0, 0, 0];      // 00, 01, 02, 11, 12, 22
    const [a, b, c] = maps;
    for (let k = 0; k < n; k++) {
      const x = a.vmin + a.step * a.u16[k], y = b.vmin + b.step * b.u16[k], z = c.vmin + c.step * c.u16[k];
      g[0] += x * x; g[1] += x * y; g[2] += x * z; g[3] += y * y; g[4] += y * z; g[5] += z * z;
    }
    const m = g.map((v) => v / n);
    return [[m[0], m[1], m[2]], [m[1], m[3], m[4]], [m[2], m[4], m[5]]];
  }
  /** The residual's rms re the lensing signal at alpha [dB]: 10 log10(w^T G w / G_00) (G: lensGram of the sky; 0 dB at
   *  alpha = 0, the rms ratio r1 / d at 1). The voice's level falls by this much: its sigma is d's whatever alpha. */
  function lensResidualDb(gram, alpha) {
    const w = lagrangeWeights(alpha);
    let q = 0;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) q += w[i] * w[j] * gram[i][j];
    return 10 * Math.log10(Math.max(1e-300, q) / gram[0][0]);
  }
  /** The peak catalogue's component of a voice for the rain: the residual r(alpha)'s nearest computed step (lens_d,
   *  lens_r05 or lens_r1), every other voice its own. */
  function lensRainComp(comp, alpha) { return comp === 'lens_r' ? nearestLensNode(alpha || 0).comp : comp; }
  /** A dB value as the Lensing panel prints it: '−14.3 dB', '+2.8 dB', '0.0 dB'. */
  function dbText(db) { return (Math.abs(db) < 0.05 ? '0.0' : signed(db, 1)) + ' dB'; }
  /** The Lensing panel's knob readout. s = {alpha, db (lensResidualDb, or null while the three maps load or before r(alpha)
   *  is on), world, on (r(alpha) is on), loading}. Returns {value: 'λ = 0.35' (the knob's own output), text (the line under
   *  it), valuetext (the slider's spoken value)}. */
  function lensKnobText(s) {
    const a = s.alpha || 0, at = isLensNode(a) ? 'at a computed step' : 'interpolated between computed steps';
    const value = 'λ = ' + a.toFixed(2), sky = skyWorldName(s.world === 'twin' ? 'twin' : 'real');
    let text;
    if (s.db !== null && s.db !== undefined && isFinite(s.db)) text = 'R(λ) rms re d: ' + dbText(s.db) + ' (' + sky + '), ' + at;
    else if (s.loading) text = 'R(λ): loading its three computed steps…';
    else text = 'Turn on Residual R(λ) to hear it; its rms re d shows here.';
    const vt = 'lambda ' + a.toFixed(2) + (s.db !== null && s.db !== undefined && isFinite(s.db) ? ', residual ' + dbText(s.db).replace('−', 'minus ') + ' re the lensing signal' : '');
    return { value, text, valuetext: vt };
  }
  /** The Lensing summary's marks: a dot in its colour for each voice of the panel that is on (not the lensed CMB, the
   *  page's default), so the toolbar keeps one row, with the names for screen readers and in the title (r(alpha) with the
   *  knob). s = {comps, alpha}. Returns {html, title, n}. */
  function lensSummary(s) {
    const on = LENS_COMPS.filter((c) => (s.comps || []).indexOf(c) >= 0);
    const names = on.map((c) => VOICE_LABELS[c] + (c === 'lens_r' ? ' at λ = ' + lensStepText(s.alpha || 0) : ''));
    const html = on.map((c) => '<span class="lens-dot" style="--dot-c:var(--' + CSS_VAR[c] + ')" aria-hidden="true"></span>').join('') +
      (on.length ? '<span class="sr-only">: ' + names.join(', ') + ' on</span>' : '');
    return { html, n: on.length, title: on.length ? 'On: ' + names.join(', ') : '' };
  }

  // ---------------------------------- the Field tools: histogram sweeps ----------------------------------
  // field_level_hist.json (export_field_tools.py; fetched the first time a sweep plays) holds, for every field the sky
  // views play, on the real and on the twin sky, the one-point histogram of the unclipped NSIDE-512 map (the value maps'
  // recipe): 64 equal bins of h = (v - median) / sigma from the field's lowest to its highest value, sigma = the rms about
  // the median of the noise-free map, and per bin level_dB = max(-60, 10 log10(p / phi(0))), p = the fraction of sky per
  // unit h. 0 dB is the peak density of a Gaussian with the field's own sigma: one level reference for every field, its
  // twin and white noise. A histogram sweep (histSweepPlan) glides through the bins in HIST_SWEEP.dur s from the lowest
  // value to the highest (time = value) in the field's voice (register and timbre). Its pitch follows h, the median at the
  // register centre and hot = high, as the voice on the map: the tSZ's clusters are its low tail where g < 0 and its high
  // tail where g > 0; +-HALF_RANGE_ST semitones at the larger of |h_min| and |h_max|. Its loudness is the bin's level_dB. It
  // plays a summary statistic of the whole sky, beyond the power spectrum, not positions. The twin's random phases make it a
  // Gaussian, so the twin's sweep is the symmetric swell -2.17 h^2 dB, and white noise made here per pixel (noiseNormal: a
  // seeded hash; sigma = pixelNoise, the SO-like model; noiseHist) is that swell, with the maps' pixel count.
  // A conditional sweep (condSweepPlan, COND_SWEEPS) walks the 16 equal-area bins of a conditioning field c (each 1/16 of
  // the sky) towards the real c's long tail (the tSZ's clusters, the steepest gradients), one bin per dur / 16 s: c's voice
  // plays each bin's median h of c, and a second voice the conditioned statistic of the target t: its mean (a tone in t's
  // voice, pitch from mean_h) or its spread (a noise band in t's register centred on mean_h, its edges at +-std_h, its
  // level 20 log10(std_h) dB re t's sigma). For jointly Gaussian fields (the twin) the mean is linear in c and the spread is
  // constant: what the spectra fix. The real and the twin table of a pair share every scale.
  const HIST_SWEEP = Object.freeze({ dur: 5, gap: 0.6, fade: 0.02, points: 257, condPoints: 129, bins: 64, condBins: 16,
    floor: -60, seed: 20261228, noise: 'so_baseline', minHalfSt: 0.1 });
  /** The fields a histogram sweep plays (the Field tools' Field menu, in this order). */
  const HIST_FIELDS = Object.freeze(['dT_cmblens', 'dT_tsz', 'dT_cib', 'dT_ksz', 'T_tot', 'dT_cmbunl', 'lens_d', 'lens_r', 'kappa']);
  const HIST_BANDED = Object.freeze(['dT_tsz', 'dT_cib', 'T_tot']);
  const GAUSS_PEAK = 1 / Math.sqrt(2 * Math.PI);          // phi(0): a Gaussian's peak density per unit sigma
  // The value maps' band limit (sky_img.json value_maps.pixel_value: l <= 3000, a cosine taper from 2500). Its kernel rings
  // (the stacks' ripples, about.html #stack), and around the brightest CIB sources the ringing dips far below the empty sky:
  // the real CIB's negative tail, down to -24.6 sigma at 353 GHz, and the real CIB's Rain minima are that ringing, not sky
  // (paper/analysis/cib_ringing.py: every pixel below -6.5 sigma lies within 20' of a source above 20 sigma, as do 77 of
  // the 80 Rain minima at 353 GHz, and the same a_lm with every multipole of the file has no pixel below -2.8 sigma). The
  // texts where it is heard say so (CIB_RING): the histogram's note and the CIB tour's Rain and histogram steps.
  const LMAX_SITE = 3000;
  const CIB_RING = 'ringing of the ℓ\u00a0≤\u00a0' + LMAX_SITE + ' band limit around bright sources, not sky';   // (ℓ ≤ 3000 kept on one line)
  /** The conditional sweeps (field_level_hist.json conditional, real: and twin: of each key): the target t, the
   *  conditioning field (given: the tSZ of the band, or a lensing gradient), the statistic played (mean or spread) and the
   *  walk's words. */
  const COND_SWEEPS = Object.freeze([
    { id: 'ksz_tsz143', key: 'dT_ksz|dT_tsz_f143', target: 'dT_ksz', given: 'dT_tsz', band: '143', stat: 'spread',
      label: 'kSZ spread given tSZ, 143 GHz', walk: 'from the emptiest sky into the deepest tSZ decrement' },
    { id: 'ksz_tsz353', key: 'dT_ksz|dT_tsz_f353', target: 'dT_ksz', given: 'dT_tsz', band: '353', stat: 'spread',
      label: 'kSZ spread given tSZ, 353 GHz', walk: 'from the emptiest sky into the highest tSZ increment' },
    { id: 'cib_tsz143', key: 'dT_cib_f143|dT_tsz_f143', target: 'dT_cib', given: 'dT_tsz', band: '143', stat: 'mean',
      label: 'CIB mean given tSZ, 143 GHz', walk: 'from the emptiest sky into the deepest tSZ decrement' },
    { id: 'cib_tsz353', key: 'dT_cib_f353|dT_tsz_f353', target: 'dT_cib', given: 'dT_tsz', band: '353', stat: 'mean',
      label: 'CIB mean given tSZ, 353 GHz', walk: 'from the emptiest sky into the highest tSZ increment' },
    { id: 'd_gradgrad', key: 'lens_d|gradT_gradphi', target: 'lens_d', given: 'gradT_gradphi', band: null, stat: 'spread',
      label: 'Lensing d spread given |∇T||∇φ|', walk: 'from flat to steep |∇T_unl||∇φ|' },
    { id: 'd_grad', key: 'lens_d|gradT', target: 'lens_d', given: 'gradT', band: null, stat: 'spread',
      label: 'Lensing d spread given |∇T|', walk: 'from flat to steep unlensed CMB, |∇T_unl|' },
  ]);
  /** field_level_hist.json, checked: version 1, 64 bins, the -60 dB floor, its fields and conditional tables. Returns it.
   *  Throws on a file this code cannot read. */
  function checkHist(h) {
    if (!h || h.version !== 1 || !Array.isArray(h.fields) || !Array.isArray(h.conditional)) {
      throw new Error('field_level_hist.json has no histograms (version ' + (h && h.version) + ')');
    }
    if (h.bins !== HIST_SWEEP.bins || h.floor_dB !== HIST_SWEEP.floor) throw new Error('field_level_hist.json: ' + h.bins + ' bins, floor ' + h.floor_dB + ' dB (need ' + HIST_SWEEP.bins + ', ' + HIST_SWEEP.floor + ')');
    return h;
  }
  /** The histogram's name of a voice in a band (field_level_hist.json key after 'real:' or 'twin:'): the tSZ, the CIB and
   *  the Total per band ('dT_tsz_f143'), the residual r(alpha) its nearest computed step (lens_d, lens_r05 or lens_r1),
   *  every other field its own. */
  function histKey(comp, band, alpha) {
    if (comp === 'lens_r') return nearestLensNode(alpha || 0).comp;
    return HIST_BANDED.indexOf(comp) >= 0 ? comp + '_f' + band : comp;
  }
  /** A field's histogram on a sky (world 'real' or 'twin'), or null. */
  function findHist(h, world, comp, band, alpha) {
    const k = world + ':' + histKey(comp, band, alpha);
    return h.fields.find((f) => f.key === k) || null;
  }
  /** The levels of a histogram by field_level_hist.json's level_rule: max(floor, 10 log10(p / phi(0))), p = count / (n dh)
   *  the density per unit sigma; an empty bin at the floor (default -60 dB). */
  function histLevels(counts, n, dh, floor) {
    const fl = floor === undefined ? HIST_SWEEP.floor : floor;
    return counts.map((c) => (c > 0 ? Math.max(fl, 10 * Math.log10(c / (n * dh) / GAUSS_PEAK)) : fl));
  }
  /** A 32-bit integer hash with full avalanche (lowbias32, C. Wellons): the white noise's per-pixel draw. */
  function hash32(x) {
    x = x >>> 0;
    x ^= x >>> 16; x = Math.imul(x, 0x7feb352d);
    x ^= x >>> 15; x = Math.imul(x, 0x846ca68b);
    x ^= x >>> 16;
    return x >>> 0;
  }
  /** Pixel i's standard normal deviate of the white noise seeded by seed: Box-Muller from two uniforms in (0, 1), each the
   *  hash of the pixel's own counter (2i and 2i + 1) mixed with the seed, so any pixel is drawn alone and every draw is
   *  reproducible (0 <= i < 2^31). */
  function noiseNormal(seed, i) {
    const s = hash32((seed >>> 0) ^ 0x9e3779b9);
    const u1 = (hash32(hash32(2 * i) ^ s) + 0.5) / 4294967296, u2 = (hash32(hash32(2 * i + 1) ^ s) + 0.5) / 4294967296;
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(TWO_PI * u2);
  }
  /** The k-th smallest value of a (0-based; a is reordered: every value before index k is <= the one returned). */
  function selectKth(a, k) {
    let lo = 0, hi = a.length - 1;
    while (hi > lo) {
      const p = a[(lo + hi) >> 1];
      let i = lo, j = hi;
      while (i <= j) {
        while (a[i] < p) i++;
        while (a[j] > p) j--;
        if (i <= j) { const t = a[i]; a[i] = a[j]; a[j] = t; i++; j--; }
      }
      if (k <= j) hi = j; else if (k >= i) lo = i; else return a[k];
    }
    return a[k];
  }
  /** The median of v as numpy's (the mean of the two middle values of an even count), on a copy. */
  function medianOf(v) {
    const a = Float64Array.from(v), n = a.length, m = n >> 1;
    if (!n) return NaN;
    const hi = selectKth(a, m);
    if (n % 2) return hi;
    let lo = -Infinity;
    for (let i = 0; i < m; i++) if (a[i] > lo) lo = a[i];
    return (lo + hi) / 2;
  }
  /** The one-point histogram of the values v by field_level_hist.json's rules (h_rule, level_rule, moments_rule): the
   *  median, sigma = the rms about it, 64 equal bins of h from the lowest to the highest value (the last bin closed), the
   *  levels (histLevels), the moments and the sky fractions beyond +-3 sigma, in a field's layout (o: key, world, component,
   *  band, units). */
  function histogramOf(v, o) {
    o = o || {};
    const n = v.length, nb = o.bins || HIST_SWEEP.bins, med = medianOf(v);
    let s2 = 0, lo = Infinity, hi = -Infinity, m1 = 0;
    for (let i = 0; i < n; i++) { const x = v[i], d = x - med; s2 += d * d; m1 += x; if (x < lo) lo = x; if (x > hi) hi = x; }
    const sigma = Math.sqrt(s2 / n), mean = m1 / n;
    let c2 = 0, c3 = 0, c4 = 0;
    for (let i = 0; i < n; i++) { const d = v[i] - mean, d2 = d * d; c2 += d2; c3 += d2 * d; c4 += d2 * d2; }
    c2 /= n; c3 /= n; c4 /= n;
    const std = Math.sqrt(c2), hMin = (lo - med) / sigma, hMax = (hi - med) / sigma, dh = (hMax - hMin) / nb;
    const counts = new Array(nb).fill(0);
    let below = 0, above = 0;
    for (let i = 0; i < n; i++) {
      const h = (v[i] - med) / sigma;
      counts[Math.max(0, Math.min(nb - 1, Math.floor((h - hMin) / dh)))]++;
      if (h < -3) below++; else if (h > 3) above++;
    }
    return { key: o.key || 'noise', world: o.world || 'noise', component: o.component || 'noise', band: o.band == null ? null : String(o.band),
      units: o.units || 'muK', n, median: med, sigma, mean, std, skew: c3 / (std * std * std), excess_kurtosis: c4 / (c2 * c2) - 3,
      h_min: hMin, h_max: hMax, dh, counts, level_dB: histLevels(counts, n, dh), frac_below_minus3: below / n, frac_above_plus3: above / n };
  }
  /** The white-noise reference, made here with no data: n pixels of sigma times noiseNormal(seed, pixel) (o = {n, sigma
   *  [muK]: the SO-like pixel noise of the band, pixelNoise; seed: HIST_SWEEP.seed; band}), as a histogram (histogramOf)
   *  with sigma_uK = sigma and the seed. In units of its own sigma a Gaussian's histogram does not depend on sigma. */
  function noiseHist(o) {
    const n = o.n, sig = o.sigma > 0 ? o.sigma : 1, seed = o.seed === undefined ? HIST_SWEEP.seed : o.seed >>> 0, v = new Float64Array(n);
    for (let i = 0; i < n; i++) v[i] = sig * noiseNormal(seed, i);
    return Object.assign(histogramOf(v, { band: o.band }), { seed, sigma_uK: sig });
  }
  /** The histogram sweep of one histogram f (a field of field_level_hist.json, or noiseHist) in the voice comp: o.dur s
   *  (HIST_SWEEP.dur) from h_min at 0 s to h_max, as o.points values evenly spaced in time (for setValueCurveAtTime): h
   *  linear in time; the pitch st = HALF_RANGE_ST h / H semitones from the register centre (the median), H = max(|h_min|,
   *  |h_max|), hot = high; the level = level_dB linearly interpolated between the bin centres (held beyond the first and
   *  the last), never below the floor. Returns {comp, dur, H, st: [first, last semitones], hz, amp (10^(dB / 20): 1 at
   *  0 dB) (Float32Arrays), db}. */
  function histSweepPlan(f, comp, o) {
    o = o || {};
    const dur = o.dur > 0 ? o.dur : HIST_SWEEP.dur, P = Math.max(2, o.points || HIST_SWEEP.points), nb = f.level_dB.length;
    const H = Math.max(Math.abs(f.h_min), Math.abs(f.h_max)), fc = registerCentre(comp);
    const hz = new Float32Array(P), amp = new Float32Array(P), db = new Array(P);
    for (let j = 0; j < P; j++) {
      const x = j / (P - 1), h = f.h_min + x * (f.h_max - f.h_min);
      const b = Math.min(nb - 1, Math.max(0, x * nb - 0.5)), k = Math.min(nb - 2, Math.floor(b)), w = b - k;
      const d = Math.max(HIST_SWEEP.floor, (1 - w) * f.level_dB[k] + w * f.level_dB[k + 1]);
      hz[j] = fc * Math.pow(2, HALF_RANGE_ST * h / H / 12); db[j] = d; amp[j] = Math.pow(10, d / 20);
    }
    return { comp, dur, H, st: [HALF_RANGE_ST * f.h_min / H, HALF_RANGE_ST * f.h_max / H], hz, amp, db };
  }
  /** What a histogram sweep plays. h: field_level_hist.json; o = {comp, band, alpha (the residual: its nearest computed
   *  step), which: 'pair' (the real sky, then o.gap s later the twin) or 'noise' (the white-noise reference o.noise, a
   *  noiseHist, in the field's voice), dur, gap}. Returns {kind: 'hist', parts: [{world ('real', 'twin' or 'noise'), at (s
   *  from the start), dur, field, H, voices: [{kind: 'tone', role: 'hist', reg, wave, hz, amp}]}], end (s)} or null when the
   *  data have no such field. */
  function histSweepSchedule(h, o) {
    const dur = o.dur > 0 ? o.dur : HIST_SWEEP.dur, gap = o.gap >= 0 ? o.gap : HIST_SWEEP.gap;
    const fields = o.which === 'noise' ? [['noise', o.noise || null]] : SKY_WORLDS.map((w) => [w, findHist(h, w, o.comp, o.band, o.alpha)]);
    if (fields.some((x) => !x[1])) return null;
    const parts = fields.map(([world, f], k) => {
      const p = histSweepPlan(f, o.comp, { dur, points: o.points });
      return { world, at: k * (dur + gap), dur, field: f, H: p.H,
        voices: [{ kind: 'tone', role: 'hist', reg: o.comp, wave: o.comp, hz: p.hz, amp: p.amp }] };
    });
    return { kind: 'hist', comp: o.comp, parts, end: parts.length * dur + (parts.length - 1) * gap };
  }
  /** A conditional sweep's pair of tables {pair (COND_SWEEPS), real, twin} from field_level_hist.json, or null. */
  function findCond(h, id) {
    const pair = COND_SWEEPS.find((x) => x.id === id);
    if (!pair) return null;
    const real = h.conditional.find((t) => t.key === 'real:' + pair.key), twin = h.conditional.find((t) => t.key === 'twin:' + pair.key);
    return real && twin ? { pair, real, twin } : null;
  }
  /** The bins in the order the walk takes them, on both skies: towards the REAL conditioning field's long tail (the side its
   *  mean lies on from its median), so descending c for the tSZ where g < 0 (into the deepest decrement), ascending for the
   *  tSZ where g > 0 and for the gradients (flat to steep). */
  function condOrder(real) {
    const idx = Array.from({ length: real.bins }, (_, k) => k);
    return real.given_stats.mean < real.given_stats.median ? idx.reverse() : idx;
  }
  /** The scales a pair shares, one for the real and the twin table: Hc = the largest |given_median_h| (c's voice: +-HALF_RANGE_ST
   *  semitones there); stat 'mean': Hm = the largest |mean_h|; stat 'spread': Hs = the largest |mean_h| + std_h (the band's
   *  outer edge). */
  function condScales(pc) {
    const both = [pc.real, pc.twin], mx = (f) => Math.max(...both.map((t) => Math.max(...t.given_median_h.map((_, k) => f(t, k)))));
    const s = { Hc: Math.max(1e-9, mx((t, k) => Math.abs(t.given_median_h[k]))) };
    if (pc.pair.stat === 'mean') s.Hm = Math.max(1e-9, mx((t, k) => Math.abs(t.mean_h[k])));
    else s.Hs = Math.max(1e-9, mx((t, k) => Math.abs(t.mean_h[k]) + t.std_h[k]));
    return s;
  }
  /** One sky's conditional sweep (pc: findCond; world 'real' or 'twin'): o.dur s (HIST_SWEEP.dur), the bins in condOrder,
   *  dur / bins s each, a bin's values at its centre and linear between centres, as o.points (HIST_SWEEP.condPoints) values
   *  evenly in time:
   *  - given: c's voice (the tSZ's register and timbre; for a gradient a sine in the tSZ register), st = HALF_RANGE_ST
   *    given_median_h / Hc, at one level (every bin holds 1/16 of the sky);
   *  - stat 'mean': a tone in the target's voice, st = HALF_RANGE_ST mean_h / Hm, at one level;
   *  - stat 'spread': a noise band in the target's register centred on st = HALF_RANGE_ST mean_h / Hs, its edges
   *    +-HALF_RANGE_ST std_h / Hs semitones from there (at least HIST_SWEEP.minHalfSt), its level 20 log10(std_h) dB re
   *    the target's sigma: 0 dB = a spread of one sigma.
   *  Returns {world, dur, order, scales, table, given: voice, stat: voice}; a voice {kind 'tone': role, reg, wave, hz, amp}
   *  or {kind 'band': role, reg, hz (centre), q, bw [Hz], amp, db} with Float32Arrays. */
  function condSweepPlan(pc, world, o) {
    o = o || {};
    const t = world === 'twin' ? pc.twin : pc.real, p = pc.pair, sc = condScales(pc), order = condOrder(pc.real);
    const dur = o.dur > 0 ? o.dur : HIST_SWEEP.dur, P = Math.max(2, o.points || HIST_SWEEP.condPoints), nb = order.length;
    const at = (arr, x) => {                      // the walk's bin values at the fraction x of the sweep
      const b = Math.min(nb - 1, Math.max(0, x * nb - 0.5)), k = Math.min(nb - 2, Math.floor(b)), w = b - k;
      return (1 - w) * arr[order[k]] + w * arr[order[k + 1]];
    };
    const fg = registerCentre('dT_tsz'), ft = registerCentre(p.target);
    const g = { kind: 'tone', role: 'given', reg: 'dT_tsz', wave: p.given === 'dT_tsz' ? 'dT_tsz' : null, hz: new Float32Array(P), amp: new Float32Array(P).fill(1) };
    const s = p.stat === 'mean' ? { kind: 'tone', role: 'mean', reg: p.target, wave: p.target, hz: new Float32Array(P), amp: new Float32Array(P).fill(1) }
      : { kind: 'band', role: 'spread', reg: p.target, hz: new Float32Array(P), q: new Float32Array(P), bw: new Float32Array(P), amp: new Float32Array(P), db: new Array(P) };
    for (let j = 0; j < P; j++) {
      const x = j / (P - 1);
      g.hz[j] = fg * Math.pow(2, HALF_RANGE_ST * at(t.given_median_h, x) / sc.Hc / 12);
      if (p.stat === 'mean') { s.hz[j] = ft * Math.pow(2, HALF_RANGE_ST * at(t.mean_h, x) / sc.Hm / 12); continue; }
      const sd = at(t.std_h, x), c = HALF_RANGE_ST * at(t.mean_h, x) / sc.Hs, w = Math.max(HIST_SWEEP.minHalfSt, HALF_RANGE_ST * sd / sc.Hs);
      const f0 = ft * Math.pow(2, c / 12), q = 1 / (Math.pow(2, w / 12) - Math.pow(2, -w / 12));
      s.hz[j] = f0; s.q[j] = q; s.bw[j] = f0 / q; s.db[j] = 20 * Math.log10(sd); s.amp[j] = sd;
    }
    return { world, dur, order, scales: sc, table: t, given: g, stat: s };
  }
  /** What a conditional sweep plays (h: field_level_hist.json, id: COND_SWEEPS): the real sky, then o.gap s later the twin.
   *  Returns {kind: 'cond', pair, parts: [{world, at, dur, plan, voices: [given, stat]}], end} or null. */
  function condSweepSchedule(h, id, o) {
    o = o || {};
    const pc = findCond(h, id);
    if (!pc) return null;
    const dur = o.dur > 0 ? o.dur : HIST_SWEEP.dur, gap = o.gap >= 0 ? o.gap : HIST_SWEEP.gap;
    const parts = SKY_WORLDS.map((w, k) => {
      const plan = condSweepPlan(pc, w, { dur, points: o.points });
      return { world: w, at: k * (dur + gap), dur, plan, voices: [plan.given, plan.stat] };
    });
    return { kind: 'cond', pair: pc.pair, parts, end: 2 * dur + gap };
  }
  /** The gain that brings unit-variance white noise through a bandpass biquad (Web Audio's H(s) = (s/Q) / (s^2 + s/Q + 1))
   *  of -3 dB bandwidth bw [Hz] at the sample rate fs to unit rms: its equivalent noise bandwidth is (pi / 2) bw, so the
   *  output variance is pi bw / fs. */
  function bandNoiseGain(bw, fs) { return 1 / Math.sqrt(Math.PI * Math.max(1e-6, bw) / fs); }
  /** The Field tools' field: the one picked from the menu, else the first voice on (VOICE_ORDER) with a histogram, else
   *  the CMB. */
  function histFieldFor(comps, picked) {
    if (picked && HIST_FIELDS.indexOf(picked) >= 0) return picked;
    return VOICE_ORDER.find((c) => (comps || []).indexOf(c) >= 0 && HIST_FIELDS.indexOf(c) >= 0) || 'dT_cmblens';
  }
  /** A statistic as the Field tools print it: 2 decimals below 10, 1 below 100, whole above; signed when asked. */
  function statText(v, sign) {
    const a = Math.abs(v), t = a >= 100 ? a.toFixed(0) : a >= 10 ? a.toFixed(1) : a.toFixed(2);
    return (v < 0 && Number(t) !== 0 ? '−' : sign ? '+' : '') + t;
  }
  /** A field's name as the Field tools print it: the voice and the band ('tSZ 143 GHz'); the residual its computed step
   *  ('Residual r(0.5)', with ', the nearest computed step' between steps). */
  function histFieldName(comp, band, alpha) {
    if (comp === 'lens_r') {
      const n = nearestLensNode(alpha || 0);
      return 'Residual R(' + lensStepText(n.alpha) + ')' + (isLensNode(alpha || 0) ? '' : ', the nearest computed step');
    }
    return VOICE_LABELS[comp] + (HIST_BANDED.indexOf(comp) >= 0 ? ' ' + band + ' GHz' : '');
  }
  // The twins that are not a field with random phases (so not Gaussian): the residual's computed steps r(0.5) and r(1), the
  // twin CMB delensed with the twin kappa, which did not lens it (field_level.json lensing.method; their histograms' excess
  // kurtosis is 0.12 and 0.64, every other twin's within 0.03 of 0). Keys as histKey.
  const TWIN_NOT_GAUSSIAN = Object.freeze(['lens_r05', 'lens_r1']);
  /** The histogram sweep's opening note in the Field tools, before field_level_hist.json is in: the sweep, then what the
   *  field's twin is (a Gaussian, or for r(0.5) and r(1) not: TWIN_NOT_GAUSSIAN). The markup holds the CMB's. */
  function histOpenText(comp, alpha) {
    return "5 s from the field's lowest value to its highest: pitch follows the value, loudness the fraction of sky there. " +
      (TWIN_NOT_GAUSSIAN.indexOf(histKey(comp, '143', alpha)) >= 0 ? 'Then its surrogate, not a Gaussian: the surrogate CMB delensed with a κ that did not lens it.'
        : 'Then its surrogate, a Gaussian.');
  }
  /** The histogram sweep's note in the Field tools: the field, the moments of the real and the twin sky (for the CIB, that
   *  the real sky's low end is the band limit's ringing: CIB_RING), the sigma the sweep is in (and the SO-like pixel noise
   *  of the band, never in the sweep), the pitch scales and the level reference.
   *  s = {comp, band, alpha, real, twin (fields of field_level_hist.json), noise: the SO-like pixel noise [muK] of the band
   *  (pixelNoise), playing: 'real', 'twin', 'noise' or null, noiseField (noiseHist, while it plays)}. */
  function histSweepText(s) {
    const r = s.real, t = s.twin, dl = r.units === 'dimensionless', LENS_ONLY = ['dT_cmbunl', 'lens_d', 'lens_r', 'kappa'];
    const sg = (v) => (dl ? formatPlain(v).slice(1) : unsignedMicroK(v));
    const mom = (f) => 'skew ' + statText(f.skew) + ', excess kurtosis ' + statText(f.excess_kurtosis);
    const H = (f) => statText(Math.max(Math.abs(f.h_min), Math.abs(f.h_max)));
    const noisy = LENS_ONLY.indexOf(s.comp) < 0 && s.noise > 0;
    // the CIB: its real low tail is the band limit's ringing (CIB_RING), said where the sweep plays it
    const ring = s.comp === 'dT_cib' && r.h_min < -3 ? '; its low end, to ' + statText(r.h_min) + 'σ, is ' + CIB_RING : '';
    let x = (s.playing ? 'Now: ' + (s.playing === 'noise' ? 'white noise' : 'the ' + skyWorldName(s.playing) + ' sky') + '. ' : '') +
      histFieldName(s.comp, s.band, s.alpha) + '. Original: ' + mom(r) + ring + '. Surrogate: ' + mom(t) + '. ' +
      'σ = ' + sg(r.sigma) + ', the rms about the median of the noise-free map' +
      (noisy ? ' (SO-like pixel noise ' + unsignedMicroK(s.noise) + ' = ' + statText(s.noise / r.sigma) + 'σ, not in the sweep). '
        : LENS_ONLY.indexOf(s.comp) >= 0 ? ' (observed in no band: no map noise). ' : '. ') +
      'Pitch: ±' + HALF_RANGE_ST + ' semitones = ±' + H(r) + 'σ original, ±' + H(t) + 'σ surrogate. 0 dB = a Gaussian’s peak; floor −' + Math.abs(HIST_SWEEP.floor) + ' dB.';
    if (s.noiseField) x += ' White noise: σ = ' + unsignedMicroK(s.noiseField.sigma_uK) + ' (SO-like, ' + s.band + ' GHz), ' + mom(s.noiseField) + ', ±' + H(s.noiseField) + 'σ.';
    return x.replace(/ (µK|GHz)/g, '\u00a0$1');
  }
  /** The conditional sweep's note: the pair, the walk, the statistic at its start and end on each sky, the Gaussian
   *  prediction for the real sky (r, for the mean), and the sigma it is in. pc: findCond; playing: 'real', 'twin' or null. */
  function condSweepText(pc, playing) {
    const p = pc.pair, o = condOrder(pc.real), a = o[0], b = o[o.length - 1], st = p.stat === 'mean' ? 'mean_h' : 'std_h';
    const pr = p.stat === 'mean' ? 'gauss_mean_h' : 'gauss_std_h', sgn = p.stat === 'mean';
    const ab = (t, k) => statText(t[k][a], sgn) + 'σ to ' + statText(t[k][b], sgn) + 'σ';
    const u = unsignedMicroK(pc.real.target_stats.sigma), who = p.target === 'lens_d' ? 'd’s' : 'the ' + VOICE_LABELS[p.target] + '’s';
    return ((playing ? 'Now: the ' + skyWorldName(playing) + ' sky. ' : '') + p.label + ', ' + p.walk + ': the original ' + (sgn ? 'mean' : 'spread') +
      ' goes from ' + ab(pc.real, st) + ', the surrogate’s from ' + ab(pc.twin, st) + ' (Gaussian prediction for the original sky: ' + ab(pc.real, pr) +
      (sgn ? ', r = ' + statText(pc.real.r, true) : '') + '). In units of ' + who + ' σ, ' + u + ', the noise-free map’s.').replace(/ (µK|GHz)/g, '\u00a0$1');
  }
  /** The live region's line once a sweep has played to its end (sched: histSweepSchedule or condSweepSchedule; comp, band
   *  and alpha as it started): one announcement, after the sound. */
  function fieldSweepSay(sched, comp, band, alpha) {
    if (sched.kind === 'cond') return 'Conditional sweep played: ' + sched.pair.label + ', original, then surrogate.';
    return 'Histogram sweep played: ' + histFieldName(comp, band, alpha) + ', ' + (sched.parts[0].world === 'noise' ? 'white noise' : 'original, then surrogate') + '.';
  }

  // ---------------------------------- the Field tools: the scale-split chord (Strike) ----------------------------------
  // Strike (Field tools; off by default) splits the value of each voice at the ear into three scale bands, computed here from
  // the NSIDE-512 value map the voice plays (the real or the twin sky, any field), by differences of means over discs of
  // pixel centres around the ear's pixel (scaleBands): low = mean(r2) - mean(r3), mid = mean(r1) - mean(r2), high = v -
  // mean(r1), with CHORD.radii = [r1, r2, r3] = 10', 20' and 60'. Their responses to a multipole peak at l ~ 260 and ~ 700,
  // and the high band's rises to the top of the maps' range, l ~ 1500 (the 6.9' pixels resolve nothing finer;
  // tests/field_tools_chord.test.js measures them). The three overlap in l, so on any sky they are correlated through the
  // power spectrum alone (for the CMB rho = 0.47 between low and mid, 0.64 between mid and high), and so are their sizes
  // (the twin CMB's envelope correlations 0.19, 0.03, 0.37; web_tools/chord_measured.json). So they are decorrelated: z = W b, W =
  // C^-1/2 (symmetric, 'ZCA' whitening), C = the bands' second moments over one fixed seeded draw of CHORD.sample pixels
  // (chordSample: mulberry32(hashSeed(CHORD.seed, CHORD.tag)), the same pixels for every map) of the same map
  // (chordCalibrate). Each z_k has unit rms over that draw (its sigma_band) and the three are uncorrelated, so on a Gaussian
  // sky (the twin) they are independent, and any coherence left between their sizes is beyond the spectrum. Each band plays
  // one short inharmonic partial with a sharp onset (a sine at CHORD.st semitones from the voice's register centre: large
  // scale low, small scale high, all within the register's +-HALF_RANGE_ST) whose amplitude is min(1, |z_k| /
  // CHORD.fullScale): full scale at 3 sigma_band, as the map's voices (K_SIGMA). A cluster or a bright source strikes the
  // three together; a Gaussian field strikes them independently. The partials' pitches, decays and onset are decorative
  // timbre; their levels are data. At most CHORD.maxVoices voices strike (the first ones on, in VOICE_ORDER); while the ear
  // moves (Scan or Sweep), one strike every CHORD.period s.
  const CHORD = Object.freeze({
    radii: Object.freeze([10, 20, 60]),               // arcmin: the discs, small to large
    bands: Object.freeze(['low', 'mid', 'high']),     // the partials' order: large scale (low pitch) first
    st: Object.freeze([-4.6, 0, 4.2]),                // decorative: semitones from the voice's register centre
    decay: Object.freeze([0.12, 0.09, 0.06]),         // decorative: s, exponential time constants
    attack: 0.002, dur: 0.6,                          // decorative: s, the sharp onset and the stop
    fullScale: K_SIGMA,                               // |z| at full scale (3 sigma_band)
    sample: 16384, seed: 20261228, tag: 'chord',      // the calibration draw
    maxVoices: 2, period: 0.25,                       // voices at once; s between strikes while the ear moves
  });
  const CHORD_RADII_RAD = CHORD.radii.map((a) => a / 60 * DEG);
  // The RING scheme's rings (Gorski et al. 2005), cached per nside: ring i = 1 .. 4 nside - 1 from the north pole, its
  // z = cos(theta) and sin(theta), its first pixel, its pixel count and the phi of its pixel j: phi0 + j dphi. The same
  // pixel centres as pix2angRing (tests/field_tools_chord.test.js).
  const RING_TABLES = new Map();
  function ringTable(nside) {
    let t = RING_TABLES.get(nside);
    if (t) return t;
    const nr = 4 * nside - 1, npix = 12 * nside * nside, n2 = 3 * nside * nside;
    t = { nside, nring: nr, npix, z: new Float64Array(nr + 1), sth: new Float64Array(nr + 1), start: new Float64Array(nr + 1),
      count: new Int32Array(nr + 1), phi0: new Float64Array(nr + 1), dphi: new Float64Array(nr + 1) };
    for (let i = 1; i <= nr; i++) {
      if (i < nside || i > 3 * nside) {                       // the polar caps: 4 ir pixels, phi = (j + 1/2) pi / (2 ir)
        const ir = i < nside ? i : 4 * nside - i, tmp = ir * ir / n2;
        t.z[i] = i < nside ? 1 - tmp : tmp - 1; t.sth[i] = Math.sqrt(tmp * (2 - tmp));
        t.count[i] = 4 * ir; t.start[i] = i < nside ? 2 * ir * (ir - 1) : npix - 2 * ir * (ir + 1);
        t.dphi[i] = Math.PI / (2 * ir); t.phi0[i] = t.dphi[i] / 2;
      } else {                                                 // the equatorial belt: 4 nside pixels, every other ring shifted
        const z = (2 * nside - i) * 2 / (3 * nside);
        t.z[i] = z; t.sth[i] = Math.sqrt((1 - z) * (1 + z));
        t.count[i] = 4 * nside; t.start[i] = 2 * nside * (nside - 1) + (i - nside) * 4 * nside;
        t.dphi[i] = Math.PI / (2 * nside); t.phi0[i] = ((i + nside) & 1) ? 0 : t.dphi[i] / 2;
      }
    }
    RING_TABLES.set(nside, t);
    return t;
  }
  /** The first ring (descending z) with z <= zTop, by bisection (1 .. nring + 1). */
  function ringBelow(T, zTop) {
    let lo = 1, hi = T.nring + 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (T.z[m] > zTop) lo = m + 1; else hi = m; }
    return lo;
  }
  /** Every pixel whose centre lies within radius [rad] of the direction (theta, phi): fn(pix, dot) with dot the cosine of
   *  their angle (>= cos radius), ring by ring. healpy.query_disc(nside, vec, radius) with inclusive=False. */
  function discScan(nside, theta, phi, radius, fn) {
    const T = ringTable(nside), cr = Math.cos(radius), z0 = Math.cos(theta), s0 = Math.sin(theta), eps = 1e-12;
    const zTop = Math.cos(Math.max(0, theta - radius)) + eps, zBot = theta + radius >= Math.PI ? -2 : Math.cos(theta + radius) - eps;
    for (let i = ringBelow(T, zTop); i <= T.nring && T.z[i] >= zBot; i++) {
      const zi = T.z[i], si = T.sth[i], n = T.count[i], st = T.start[i], p0 = T.phi0[i], dp = T.dphi[i], ss = s0 * si, zz = z0 * zi;
      if (zz + ss < cr - eps) continue;                        // no pixel of this ring is close enough
      let j0 = 0, j1 = n - 1;
      const x = ss > 1e-300 ? (cr - zz) / ss : -2;
      if (x > -1) {                                            // only an arc of the ring: its pixels within +-dphi of phi, and one more
        const dl = Math.acos(Math.min(1, x));
        j0 = Math.floor((phi - dl - p0) / dp) - 1; j1 = Math.ceil((phi + dl - p0) / dp) + 1;
        if (j1 - j0 + 1 >= n) { j0 = 0; j1 = n - 1; }
      }
      for (let j = j0; j <= j1; j++) {
        const jm = ((j % n) + n) % n, d = zz + ss * Math.cos(p0 + jm * dp - phi);
        if (d >= cr) fn(st + jm, d);
      }
    }
  }
  /** The RING pixels within radius [rad] of (theta, phi), ascending (healpy.query_disc, inclusive=False). */
  function discPixels(nside, theta, phi, radius) {
    const out = [];
    discScan(nside, theta, phi, radius, (k) => out.push(k));
    return out.sort((a, b) => a - b);
  }
  /** The value [muK] of pixel k of a value map (makeValueMap), of a summed map (makeSumMap: its weighted parts at k), or of
   *  a white-noise map (noiseMap): a function k -> value. */
  function pixelReader(map) {
    if (map.read) return map.read;
    if (map.parts) {
      const rs = map.parts.map(pixelReader), ws = map.weights || map.parts.map(() => 1);
      return (k) => { let v = 0; for (let j = 0; j < rs.length; j++) v += ws[j] * rs[j](k); return v; };
    }
    const u = map.u16, a = map.vmin, s = map.step;
    return (k) => a + s * u[k];
  }
  /** White noise made here per pixel, with no data: pixel k = sigma noiseNormal(seed, k) (o = {nside, sigma [muK]: the
   *  SO-like pixel noise of the band, pixelNoise; seed: HIST_SWEEP.seed; band}), in the value maps' layout. */
  function noiseMap(o) {
    const sig = o.sigma > 0 ? o.sigma : 1, seed = o.seed === undefined ? HIST_SWEEP.seed : o.seed >>> 0;
    return { comp: 'noise', band: o.band == null ? null : String(o.band), nside: o.nside, npix: 12 * o.nside * o.nside, sigma: sig, seed,
      read: (k) => sig * noiseNormal(seed, k) };
  }
  /** The white noise one voice strikes in place of its map (Strike: White noise): noiseMap of sigma (the SO-like pixel noise of
   *  the band) with a seed of its own per voice slot, hashSeed(CHORD.seed, 'noise' + voice), so two voices strike independent
   *  noise. o = {nside, sigma, voice (0 or 1), band}. */
  function strikeNoiseMap(o) {
    return noiseMap({ nside: o.nside, sigma: o.sigma, band: o.band, seed: SonifyCore.hashSeed(CHORD.seed, 'noise' + (o.voice || 0)) });
  }
  /** The value v of pixel pix and the means of the values of the pixels whose centres lie within each of radii [rad,
   *  ascending] of its centre (the pixel itself included). read: pixelReader. Returns {v, means, counts}. */
  function discMeans(read, nside, pix, radii) {
    const c = pix2angRing(nside, pix), cs = radii.map(Math.cos), nr = radii.length, sum = new Float64Array(nr), cnt = new Int32Array(nr);
    discScan(nside, c.theta, c.phi, radii[nr - 1], (k, d) => {
      const v = read(k);
      for (let j = nr - 1; j >= 0 && d >= cs[j]; j--) { sum[j] += v; cnt[j]++; }
    });
    const v = read(pix), means = Array.from(sum, (s, j) => (cnt[j] ? s / cnt[j] : v));
    return { v, means, counts: Array.from(cnt) };
  }
  /** The three scale bands of the map at pixel pix, in the order of CHORD.bands (large scale first): [mean(r2) - mean(r3),
   *  mean(r1) - mean(r2), v - mean(r1)] with radii = [r1, r2, r3] [rad] (default CHORD.radii). They add up to v - mean(r3). */
  function scaleBands(read, nside, pix, radii) {
    const d = discMeans(read, nside, pix, radii || CHORD_RADII_RAD), m = d.means;
    return [m[1] - m[2], m[0] - m[1], d.v - m[0]];
  }
  /** The calibration draw: o.n (CHORD.sample) pixel indices of a map of npix pixels, uniform over the sphere (equal-area
   *  pixels: floor(u npix)), u from mulberry32(hashSeed(o.seed, o.tag)) (CHORD.seed, CHORD.tag). The same for every map;
   *  cached. */
  const CHORD_SAMPLES = new Map();
  function chordSample(npix, o) {
    o = o || {};
    const n = o.n > 0 ? o.n : CHORD.sample, seed = o.seed === undefined ? CHORD.seed : o.seed >>> 0, tag = o.tag || CHORD.tag;
    const key = npix + '|' + n + '|' + seed + '|' + tag;
    let p = CHORD_SAMPLES.get(key);
    if (!p) {
      const r = SonifyCore.mulberry32(SonifyCore.hashSeed(seed, tag));
      p = new Int32Array(n);
      for (let i = 0; i < n; i++) p[i] = Math.floor(r() * npix);
      CHORD_SAMPLES.set(key, p);
    }
    return p;
  }
  /** Eigenvalues and eigenvectors (the columns of vectors) of a symmetric 3 x 3 matrix, by cyclic Jacobi rotations. */
  function symEig3(A) {
    const a = A.map((r) => r.slice()), v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    for (let sweep = 0; sweep < 60; sweep++) {
      const off = a[0][1] * a[0][1] + a[0][2] * a[0][2] + a[1][2] * a[1][2], dia = a[0][0] * a[0][0] + a[1][1] * a[1][1] + a[2][2] * a[2][2];
      if (!(off > 1e-30 * dia)) break;
      for (let p = 0; p < 2; p++) for (let q = p + 1; q < 3; q++) {
        if (a[p][q] === 0) continue;
        const th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = (th >= 0 ? 1 : -1) / (Math.abs(th) + Math.sqrt(th * th + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < 3; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c * x - s * y; a[k][q] = s * x + c * y; }
        for (let k = 0; k < 3; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c * x - s * y; a[q][k] = s * x + c * y; }
        for (let k = 0; k < 3; k++) { const x = v[k][p], y = v[k][q]; v[k][p] = c * x - s * y; v[k][q] = s * x + c * y; }
      }
    }
    return { values: [a[0][0], a[1][1], a[2][2]], vectors: v };
  }
  /** C^-1/2 of a symmetric positive-definite 3 x 3 matrix (symmetric: the 'ZCA' whitening matrix); null if C is not positive
   *  definite (a band with no variance). */
  function invSqrtSym3(C) {
    const e = symEig3(C), top = Math.max(...e.values);
    if (!(top > 0) || e.values.some((x) => !(x > 1e-12 * top))) return null;
    const W = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let k = 0; k < 3; k++) s += e.vectors[i][k] * e.vectors[j][k] / Math.sqrt(e.values[k]);
      W[i][j] = s;
    }
    return W;
  }
  /** The decorrelation of one map's scale bands, made over the calibration draw (o: {radii [rad], n, seed, tag}, default
   *  CHORD's): C = the mean of b b^T over the draw (second moments; the bands have zero mean), rms = sqrt(diag C) (each band's
   *  sigma before decorrelation), rho = its correlations low-mid, low-high, mid-high, W = C^-1/2. In steps, so a page need not
   *  block for the whole draw: step(k) adds the next k pixels (all of them without k) and says whether the draw is done;
   *  result() is then {W, C, rms, rho, n} (W null for a band with no variance), else null. read: pixelReader. */
  function createChordCalibration(read, nside, o) {
    o = o || {};
    const pix = chordSample(12 * nside * nside, o), radii = o.radii || CHORD_RADII_RAD, m = new Float64Array(6);   // 00 01 02 11 12 22
    let i = 0, res = null;
    function step(k) {
      const end = Math.min(pix.length, i + (k > 0 ? k : pix.length));
      for (; i < end; i++) {
        const b = scaleBands(read, nside, pix[i], radii);
        m[0] += b[0] * b[0]; m[1] += b[0] * b[1]; m[2] += b[0] * b[2]; m[3] += b[1] * b[1]; m[4] += b[1] * b[2]; m[5] += b[2] * b[2];
      }
      return i >= pix.length;
    }
    function result() {
      if (res || i < pix.length) return res;
      const n = pix.length, c = Array.from(m, (x) => x / n), C = [[c[0], c[1], c[2]], [c[1], c[3], c[4]], [c[2], c[4], c[5]]];
      const rms = [c[0], c[3], c[5]].map(Math.sqrt), r = (a, b) => C[a][b] / (rms[a] * rms[b]);
      res = { W: invSqrtSym3(C), C, rms, rho: [r(0, 1), r(0, 2), r(1, 2)], n };
      return res;
    }
    return { step, result, get done() { return i >= pix.length; } };
  }
  /** createChordCalibration run through at once: {W, C, rms, rho, n}. */
  function chordCalibrate(read, nside, o) {
    const c = createChordCalibration(read, nside, o);
    c.step();
    return c.result();
  }
  /** The bands decorrelated, z = W b (cal: chordCalibrate; each z_k in its own sigma_band, unit rms over the draw), and the
   *  partials' amplitudes min(1, |z_k| / CHORD.fullScale). */
  function chordLevels(b, cal) {
    const W = cal && cal.W, z = W ? [0, 1, 2].map((k) => W[k][0] * b[0] + W[k][1] * b[1] + W[k][2] * b[2]) : [0, 0, 0];
    return { z, amp: z.map((v) => Math.min(1, Math.abs(v) / CHORD.fullScale)) };
  }
  /** The voices that strike: the first CHORD.maxVoices of comps in VOICE_ORDER. */
  function strikeVoices(comps) {
    return VOICE_ORDER.filter((c) => (comps || []).indexOf(c) >= 0).slice(0, CHORD.maxVoices);
  }
  /** One voice's strike from its bands b [muK] (scaleBands) and its map's calibration: per band (CHORD.bands order) a partial
   *  {band, f = registerCentre(comp) 2^(st_k / 12), amp (chordLevels; data), attack, decay_k, dur (decorative)}, with b and z
   *  (signed, in sigma_band) for the readout. */
  function strikeChord(comp, b, cal) {
    const lv = chordLevels(b, cal), fc = registerCentre(comp);
    return { comp, b: b.slice(), z: lv.z, partials: CHORD.bands.map((band, k) => ({ band, f: fc * Math.pow(2, CHORD.st[k] / 12), amp: lv.amp[k],
      attack: CHORD.attack, decay: CHORD.decay[k], dur: CHORD.dur })) };
  }
  /** The strike of voice comp at (theta, phi) [rad] on map (a value map, a summed map or noiseMap) with its calibration cal:
   *  strikeChord at the pixel that contains the point, with pix; null without the map or a usable calibration. */
  function strikeAt(comp, map, cal, theta, phi) {
    if (!map || !cal || !cal.W) return null;
    const pix = ang2pixRing(map.nside, Math.min(Math.PI, Math.max(0, theta)), phi);
    return Object.assign(strikeChord(comp, scaleBands(pixelReader(map), map.nside, pix), cal), { pix });
  }
  /** Pearson's correlation of x and y (equal lengths); NaN when either is constant. */
  function pearson(x, y) {
    const n = x.length;
    let mx = 0, my = 0;
    for (let i = 0; i < n; i++) { mx += x[i]; my += y[i]; }
    mx /= n; my /= n;
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; sxy += a * b; sxx += a * a; syy += b * b; }
    return sxy / Math.sqrt(sxx * syy);
  }
  /** The envelope correlations of a set of strikes: Pearson's r between the levels (L[k]: band k's level, or |z_k|, at each
   *  pixel) of low and mid, low and high, mid and high. */
  function envelopeCorrelations(L) {
    return [[0, 1], [0, 2], [1, 2]].map(([i, j]) => pearson(L[i], L[j]));
  }
  /** Which sky a strike is of, in words: 'original sky', 'surrogate sky' or 'white noise'. */
  function strikeSource(world) { return world === 'noise' ? 'white noise' : skyWorldName(world === 'twin' ? 'twin' : 'real') + ' sky'; }
  /** The strikes as the live region says them, after a click: 'Strike, real sky: CMB low +1.2σ, mid −0.4σ, high +0.3σ; tSZ
   *  low ...' (z, decorrelated, in sigma_band). */
  function strikeSay(chords, world) {
    if (!chords.length) return '';
    return 'Strike, ' + strikeSource(world) + ': ' + chords.map((c) => VOICE_LABELS[c.comp] + ' ' +
      c.z.map((z, k) => CHORD.bands[k] + ' ' + signed(z, 1) + 'σ').join(', ')).join('; ') + '.';
  }
  /** The scale chord's note in Field tools. s = {mode: null, 'sky' or 'noise', comps (the voices on, VOICE_ORDER), world,
   *  band, last: the last click's strikes {chords, world} (or null), loading: a calibration under way}. */
  function strikeNote(s) {
    if (!s.mode) return 'Off. A click strikes each voice as three partials, one per scale of its map: low, mid and high, ℓ ≈ 260, 700 and 1500 (differences of the means within 60′, 20′ and 10′). Each level is that band’s size in its own σ.';
    const on = strikeVoices(s.comps), silent = (s.comps || []).filter((c) => on.indexOf(c) < 0), names = (a) => a.map((c) => VOICE_LABELS[c]).join(' and ');
    let t = on.length ? 'On: clicks, Enter and a moving ear (' + Math.round(1 / CHORD.period) + ' a second) strike ' + names(on) + ', ' +
      (s.mode === 'noise' ? 'as white noise made here (seeded, the SO-like σ of ' + s.band + ' GHz)' : 'the ' + strikeSource(s.world)) + '.'
      : 'On: turn a voice on to strike it.';
    if (silent.length) t += ' ' + names(silent) + (silent.length > 1 ? ' are' : ' is') + ' silent (' + CHORD.maxVoices + ' voices at most).';
    t += ' Each band is decorrelated and in its own σ, the rms over ' + CHORD.sample.toLocaleString('en-GB') + ' seeded pixels of the same map; full level at ' + CHORD.fullScale + 'σ.';
    if (s.loading) t += ' Preparing the bands…';
    else if (s.last && s.last.chords.length) t += ' Last: ' + strikeSay(s.last.chords, s.last.world).replace(/^Strike, /, '');
    return t.replace(/ (GHz)/g, '\u00a0$1');
  }
  /** The Sound key's Strike section while Strike is on (s = {mode: 'sky' or 'noise', comps, band, stagger [s]}): what a strike plays, the
   *  bands, the decorrelation, which features carry data and which are decorative, and the voices left silent. */
  function strikeKeyHTML(s) {
    const on = strikeVoices(s.comps), silent = (s.comps || []).filter((c) => on.indexOf(c) < 0), names = (a) => a.map((c) => VOICE_LABELS[c]).join(' and ');
    const r = CHORD.radii, st = CHORD.st.map((x) => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x));
    return '<h3>Strike</h3><p>A click, Enter, Space or an arrow-key step (and ' + Math.round(1 / CHORD.period) + ' times a second while the ear moves) plays ' +
      (on.length ? names(on) : 'the first two voices on') + (s.mode === 'noise' ? ', as white noise made here (seeded, the SO-like σ at ' + s.band + '\u00a0GHz),' : '') +
      ' as three short sines each, one per scale of the map: low = the mean within ' + r[1] + '′ − the mean within ' + r[2] + '′ (ℓ ≈ 260), mid = the mean within ' +
      r[0] + '′ − the mean within ' + r[1] + '′ (ℓ ≈ 700), high = the pixel − the mean within ' + r[0] + '′ (up to ℓ ≈ 1500), decorrelated over ' +
      CHORD.sample.toLocaleString('en-GB') + ' seeded pixels of the same map. Each partial’s level is its band’s size in its own σ, full at ' + CHORD.fullScale +
      'σ (data); its pitch (' + st.join(', ') + ' semitones from the register centre, the large scale lowest), its ' + Math.round(CHORD.attack * 1000) +
      ' ms onset and its decay are decorative. A second voice strikes ' + Math.round((s.stagger || 0.04) * 1000) + ' ms after the first.' +
      (silent.length ? ' ' + names(silent) + (silent.length > 1 ? ' are' : ' is') + ' silent (' + CHORD.maxVoices + ' voices at most).' : '') + '</p>';
  }
  /** The note above the colour bar while Strike is on: which voices a click plays as three partials, and which are silent.
   *  s = {mode: 'sky' or 'noise', comps}. */
  function strikeMapText(s) {
    const on = strikeVoices(s.comps), silent = (s.comps || []).filter((c) => on.indexOf(c) < 0), names = (a) => a.map((c) => VOICE_LABELS[c]).join(' and ');
    if (!on.length) return 'Strike (Field tools): turn a voice on to strike it.';
    return 'Strike (Field tools): a click plays ' + names(on) + (s.mode === 'noise' ? ' as white noise,' : '') + ' as three partials, from large to small scales' +
      (silent.length ? '; ' + names(silent) + (silent.length > 1 ? ' are' : ' is') + ' silent.' : '.');
  }

  // ---------------------------------- the Field tools: the cluster stack ----------------------------------
  // field_level_stacks.json (export_field_tools.py; fetched the first time the Cluster stack section of Field tools opens)
  // holds stacked radial profiles: for each field, band, sky (real, twin), set of centres (the 3000 haloes of halos.json, or
  // 3000 seeded random positions, random i paired with halo i: its theta_200c, mass bin and v_los sign), radius unit (each
  // halo's theta_200c, 0-5 in 20 bins, background annulus 5-6; or arcmin, 0-20' in 1' bins, annulus 20-30') and mass bin
  // (all, or 3 equal-number bins), the mean over the centres of each ring's mean minus the stamp's background-annulus
  // mean, from gnomonic cutouts of the l <= 3000 sky the site plays (NSIDE 4096, bilinear), with bootstrap errors over the
  // centres and chi^2 against zero. The profile is a correlation with the halo catalogue (a two-point function of the
  // catalogue and the field), so the twin, whose phases are random but whose catalogue is not, loses it for that reason
  // above all: the random positions on the same sky are the proper control.
  // The sweep (stackSweepPlan) plays a profile from the centre to the edge in STACK.dur s (time = radius, the values at
  // the bin centres, linear between them) in the field's voice: pitch = the signed profile, HALF_RANGE_ST semitones from
  // the register centre at +-P, the centre being 0, the empty sky (the background annulus), hot = high; loudness = |S/N|
  // (mean / bootstrap error), amplitude min(1, |S/N| / STACK.snrFull). One pitch reference per comparison (stackScale): P is
  // the largest |mean| (or STACK.errK errors, if larger) over every stack of the field (the plain and the velocity-signed kSZ
  // together) in the band and radius unit, both skies, every mass bin and every set of centres. The haloes play first,
  // then STACK.gap s later the random positions (for the lensing dipole then haloes - random positions too). White noise
  // (stackNoiseProfile): the stack of SO-like white noise alone, made here with no data: per bin a seeded deviate times
  // its error w x factor (field_level_stacks.json noise), the same scales.
  const STACK = Object.freeze({ dur: 4, gap: 0.6, points: 161, snrFull: 10, errK: 3, bins: 20, seed: 20261229, noise: 'so_baseline' });
  /** The fields the Cluster stack's Field menu offers (in this order) and the voice each plays in. */
  const STACK_FIELDS = Object.freeze(['dT_tsz', 'dT_cib', 'dT_ksz', 'dT_ksz_signed', 'T_tot', 'dT_cmblens', 'kappa', 'lens_d', 'lens_d_dipole']);
  const STACK_VOICE = Object.freeze({ dT_tsz: 'dT_tsz', dT_cib: 'dT_cib', dT_ksz: 'dT_ksz', dT_ksz_signed: 'dT_ksz', T_tot: 'T_tot',
    dT_cmblens: 'dT_cmblens', kappa: 'kappa', lens_d: 'lens_d', lens_d_dipole: 'lens_d' });
  const STACK_LABELS = Object.freeze({ dT_tsz: 'tSZ', dT_cib: 'CIB', dT_ksz: 'kSZ', dT_ksz_signed: 'kSZ, velocity-signed', T_tot: 'Total',
    dT_cmblens: 'CMB', kappa: 'κ', lens_d: 'Lensing d', lens_d_dipole: 'Lensing dipole' });
  const STACK_BANDED = Object.freeze(['dT_tsz', 'dT_cib', 'T_tot']);
  /** Fields observed in no band (simulation only): no map noise, so no white-noise stack. */
  const STACK_NO_NOISE = Object.freeze(['kappa', 'lens_d', 'lens_d_dipole']);
  const STACK_MBINS = Object.freeze(['all', '0', '1', '2']);
  const STACK_UNITS = Object.freeze(['theta200', 'arcmin']);
  const STACK_POS_LABELS = Object.freeze({ haloes: 'haloes', randoms: 'random positions', haloes_minus_randoms: 'haloes − random positions', noise: 'white noise' });
  /** The control's colour in the plot (the random positions, white noise): a neutral grey that passes the dataviz checks
   *  (CVD and normal-vision separation, 3:1 contrast on the popover's #11162a) against every component colour. */
  const STACK_CONTROL_HEX = '#6b7499';
  const STACK_PLOT = Object.freeze({ w: 320, h: 184, ml: 46, mr: 10, mt: 12, mb: 34 });
  /** The stack's group for one pitch reference: the plain and the velocity-signed kSZ share theirs. */
  function stackGroup(field) { return field === 'dT_ksz_signed' ? 'dT_ksz' : field; }
  /** field_level_stacks.json, checked: version 1, its stacks, both radius grids of STACK.bins bins, the noise factors and
   *  the mass bins. Returns it; throws on a file this code cannot read. */
  function checkStacks(d) {
    if (!d || d.version !== 1 || !Array.isArray(d.stacks) || !d.geometry) throw new Error('field_level_stacks.json has no stacks (version ' + (d && d.version) + ')');
    for (const u of STACK_UNITS) {
      const g = d.geometry[u];
      if (!g || !Array.isArray(g.r_edges) || g.r_edges.length !== STACK.bins + 1 || !Array.isArray(g.r_mean_samples) || g.r_mean_samples.length !== STACK.bins) {
        throw new Error('field_level_stacks.json: no ' + STACK.bins + '-bin grid in ' + u);
      }
    }
    if (!d.noise || !d.noise.factor_per_arcmin || !d.mass_bins || !Array.isArray(d.mass_bins.counts)) throw new Error('field_level_stacks.json: no noise factors or mass bins');
    return d;
  }
  /** A stack's key: field|band|world|pos|units|mbin, the band only for the tSZ, the CIB and the Total. */
  function stackKey(o) {
    return [o.field, STACK_BANDED.indexOf(o.field) >= 0 && o.band != null ? String(o.band) : '', o.world, o.pos, o.units, String(o.mbin)].join('|');
  }
  const STACK_INDEX = new WeakMap();
  function stackIndex(d) {
    let m = STACK_INDEX.get(d);
    if (!m) { m = new Map(d.stacks.map((s) => [stackKey(s), s])); STACK_INDEX.set(d, m); }
    return m;
  }
  /** A stack (o = {field, band, world, pos, units, mbin}) or null. */
  function findStack(d, o) { return stackIndex(d).get(stackKey(o)) || null; }
  /** The sets of centres a field's sweep plays, in order: the haloes, then the random positions (the lensing dipole adds
   *  haloes - random positions, paired, which removes the dipole lensing gives every point). */
  function stackPositions(field) { return field === 'lens_d_dipole' ? ['haloes', 'randoms', 'haloes_minus_randoms'] : ['haloes', 'randoms']; }
  /** The pitch reference P of a comparison: the largest |mean| (or STACK.errK errors, if larger) over every stack of the
   *  field's group in the band and radius unit, on both skies, every mass bin and every set of centres. */
  function stackScale(d, field, band, units) {
    const g = stackGroup(field), b = STACK_BANDED.indexOf(field) >= 0 ? String(band) : '';
    let P = 0;
    for (const s of d.stacks) {
      if (stackGroup(s.field) !== g || s.units !== units || (STACK_BANDED.indexOf(s.field) >= 0 ? String(s.band) : '') !== b) continue;
      for (let k = 0; k < s.mean.length; k++) P = Math.max(P, Math.abs(s.mean[k]), STACK.errK * s.err[k]);
    }
    return P > 0 ? P : 1e-30;
  }
  /** A profile's S/N per bin: mean / error. */
  function stackSnr(rec) { return rec.mean.map((m, k) => m / rec.err[k]); }
  /** The error SO-like white noise of the band would add to each bin (field_level_stacks.json noise: w x factor, w in
   *  muK-arcmin), or null for a field observed in no band. */
  function stackNoiseSigma(d, o) {
    if (STACK_NO_NOISE.indexOf(o.field) >= 0) return null;
    const w = SonifyCore.noiseLevel(STACK.noise, o.band), f = d.noise.factor_per_arcmin[o.units] && d.noise.factor_per_arcmin[o.units][String(o.mbin)];
    return w > 0 && f ? f.map((x) => w * x) : null;
  }
  /** The white-noise stack (o = {field, band, units, mbin}): the stack of SO-like white noise alone at the centres'
   *  apertures, made here with no data: bin k's mean sigma_k noiseNormal(seed, k), its error sigma_k (stackNoiseSigma), the
   *  seed SonifyCore.hashSeed(STACK.seed, 'stack-noise|band|units|mbin'). Null for a field observed in no band. */
  function stackNoiseProfile(d, o) {
    const sig = stackNoiseSigma(d, o);
    if (!sig) return null;
    const seed = SonifyCore.hashSeed(STACK.seed, 'stack-noise|' + o.band + '|' + o.units + '|' + o.mbin);
    const mean = sig.map((s, k) => s * noiseNormal(seed, k));
    return { field: o.field, band: o.band, world: 'noise', pos: 'noise', units: o.units, mbin: String(o.mbin), seed, sigma: sig, mean, err: sig.slice(),
      inner: [mean[0], sig[0], mean[0] / sig[0]] };
  }
  /** One profile's sweep (rec: a stack or stackNoiseProfile) in the voice comp with the pitch reference P: o.dur s
   *  (STACK.dur) from the inner bin to the outer, time linear in radius, as o.points values evenly in time (for
   *  setValueCurveAtTime); a bin's values at its centre, linear between centres, held beyond the first and the last; pitch
   *  st = HALF_RANGE_ST mean / P semitones from the register centre (0, the empty sky; clipped at +-HALF_RANGE_ST), hot =
   *  high; amplitude min(1, |S/N| / STACK.snrFull). Returns {comp, dur, P, hz, amp (Float32Arrays), st, snr}. */
  function stackSweepPlan(rec, comp, P, o) {
    o = o || {};
    const dur = o.dur > 0 ? o.dur : STACK.dur, n = Math.max(2, o.points || STACK.points), nb = rec.mean.length, fc = registerCentre(comp);
    const snr = stackSnr(rec), hz = new Float32Array(n), amp = new Float32Array(n), st = new Array(n), sn = new Array(n);
    for (let j = 0; j < n; j++) {
      const x = j / (n - 1), b = Math.min(nb - 1, Math.max(0, x * nb - 0.5)), k = Math.min(nb - 2, Math.floor(b)), w = b - k;
      const m = (1 - w) * rec.mean[k] + w * rec.mean[k + 1], s = (1 - w) * snr[k] + w * snr[k + 1];
      st[j] = Math.max(-HALF_RANGE_ST, Math.min(HALF_RANGE_ST, HALF_RANGE_ST * m / P));
      hz[j] = fc * Math.pow(2, st[j] / 12); sn[j] = s; amp[j] = Math.min(1, Math.abs(s) / STACK.snrFull);
    }
    return { comp, dur, P, hz, amp, st, snr: sn };
  }
  /** What a Cluster stack sweep plays. d: field_level_stacks.json; o = {field, band, world, units, mbin, which: 'pair'
   *  (the haloes, then o.gap s later the random positions, and for the lensing dipole haloes - random positions) or
   *  'noise' (stackNoiseProfile alone), dur, gap, points}. Every part in the field's voice (STACK_VOICE) and with one
   *  pitch reference (stackScale). Returns {kind: 'stack', field, band, world, units, mbin, which, P, parts: [{world, pos,
   *  at, dur, rec, plan, voices: [{kind: 'tone', role: 'stack', reg, wave, hz, amp}]}], end} or null (no such stack, or
   *  no white noise for the field). */
  function stackSweepSchedule(d, o) {
    const dur = o.dur > 0 ? o.dur : STACK.dur, gap = o.gap >= 0 ? o.gap : STACK.gap, comp = STACK_VOICE[o.field];
    if (!comp) return null;
    const recs = o.which === 'noise' ? [stackNoiseProfile(d, o)]
      : stackPositions(o.field).map((pos) => findStack(d, { field: o.field, band: o.band, world: o.world, pos, units: o.units, mbin: o.mbin }));
    if (recs.some((r) => !r)) return null;
    const P = stackScale(d, o.field, o.band, o.units);
    const parts = recs.map((rec, k) => {
      const plan = stackSweepPlan(rec, comp, P, { dur, points: o.points });
      return { world: o.which === 'noise' ? 'noise' : o.world, pos: rec.pos, at: k * (dur + gap), dur, rec, plan,
        voices: [{ kind: 'tone', role: 'stack', reg: comp, wave: comp, hz: plan.hz, amp: plan.amp }] };
    });
    return { kind: 'stack', field: o.field, band: o.band, world: o.world, units: o.units, mbin: String(o.mbin), which: o.which === 'noise' ? 'noise' : 'pair',
      P, parts, end: parts.length * dur + (parts.length - 1) * gap };
  }
  /** The Cluster stack's field until one is picked: the tSZ (the field whose stack shows the most; the CMB is the control). */
  function stackFieldFor(picked) { return STACK_FIELDS.indexOf(picked) >= 0 ? picked : 'dT_tsz'; }
  /** A stack's field as the notes print it: 'tSZ 143 GHz', 'kSZ, velocity-signed'. */
  function stackFieldName(field, band) { return STACK_LABELS[field] + (STACK_BANDED.indexOf(field) >= 0 ? ' ' + band + ' GHz' : ''); }
  /** The decimals of a value quoted with its error: the error to 2 significant figures. */
  function errDecimals(e) { return e > 0 && isFinite(e) ? Math.max(0, Math.min(6, 1 - Math.floor(Math.log10(e)))) : 2; }
  /** v to dp decimals, signed (no sign on a zero). */
  function signedFix(v, dp) { const t = Math.abs(v).toFixed(dp); return (Number(t) === 0 ? '' : v < 0 ? '−' : '+') + t; }
  /** mean ± error (the error to 2 significant figures) and the unit (' µK', or '' dimensionless). */
  function pmText(m, e, unit) { const dp = errDecimals(e); return signedFix(m, dp) + ' ± ' + e.toFixed(dp) + (unit || ''); }
  /** A signal-to-noise ratio: signed, whole from 10, else 1 decimal. */
  function snrText(s) { return signedFix(s, Math.abs(s) >= 10 ? 0 : 1); }
  /** A probability to exceed: '< 0.001', else 2 decimals (3 below 0.01). */
  function pteText(p) { return p < 0.001 ? '< 0.001' : p.toFixed(p < 0.01 ? 3 : 2); }
  function stackUnit(d, field) { return d.fields && d.fields[field] && d.fields[field].units === 'dimensionless' ? '' : ' µK'; }
  /** The radius unit as the notes print it. */
  function stackUnitText(units) { return units === 'arcmin' ? '′' : ' θ200c'; }
  /** A radius bin as the notes print it: '0 to 0.25 θ200c', '0 to 1′'. */
  function stackBinText(d, units, k) {
    const e = d.geometry[units].r_edges, f = (x) => String(+x.toFixed(3));
    return f(e[k]) + ' to ' + f(e[k + 1]) + stackUnitText(units);
  }
  /** A mass bin as the notes print it: 'all 3000 haloes', 'the heaviest 1000 (log M 14.82 to 15.41)'. */
  function stackMassText(d, mbin) {
    const mb = d.mass_bins, n = mb.counts.reduce((a, b) => a + b, 0);
    if (String(mbin) === 'all') return 'all ' + n + ' haloes (log M ' + mb.edges_log10_mass[0].toFixed(2) + ' to ' + mb.edges_log10_mass[3].toFixed(2) + ')';
    const k = Number(mbin), e = mb.edges_log10_mass;
    return 'the ' + ['lightest', 'middle', 'heaviest'][k] + ' ' + mb.counts[k] + ' (log M ' + e[k].toFixed(2) + ' to ' + e[k + 1].toFixed(2) + ', median θ200c ' +
      mb.median_theta200_arcmin[k].toFixed(1) + '′)';
  }
  /** What a field's stack measures, in a sentence (the Cluster stack's first note). */
  function stackInfoText(d, field) {
    const v = d.vlos || {}, f = v.sign_check && v.sign_check.fractions;
    const t = {
      dT_tsz: 'The tSZ of the band: a decrement around the halo where g(ν) < 0 (below 217 GHz), an increment above.',
      dT_cib: 'The CIB of the band: the dusty galaxies of the halo and its neighbours, in this simulation’s CIB model.',
      dT_ksz: 'The kSZ, unsigned: a receding halo is cold and an approaching one hot, so the haloes cancel down to their mean line-of-sight velocity; this sky’s net outward flow (mean v_los ' +
        signedFix(v.mean_kms || 0, 1) + ' km/s) leaves a small decrement.',
      dT_ksz_signed: 'The kSZ of each halo times −sign(v_los): uses each halo’s true line-of-sight velocity (simulation only). Cold receding and hot approaching haloes then add; random position i takes halo i’s sign.' +
        (f ? ' sign(kSZ) = −sign(v_los) at ' + (100 * f['real:haloes'].frac_centre).toFixed(1) + ' per cent of the haloes (surrogate ' + (100 * f['twin:haloes'].frac_centre).toFixed(1) + ').' : ''),
      T_tot: 'The Total of the band, the sum of its parts: the CMB and the kSZ add scatter, the tSZ and the CIB signal (at 217 GHz, the tSZ’s null, the CIB remains).',
      dT_cmblens: 'The lensed CMB, a null test: the haloes do not sit on hot or cold CMB spots, and the background subtraction removes its large-scale gradients.',
      kappa: 'The CMB lensing convergence κ (dimensionless): the projected mass of the halo and its surroundings (simulation only; observed in no band).',
      lens_d: 'The lensing signal d = T_len − T_unl, ring mean (simulation only): a halo’s lensing is a dipole along the CMB gradient, which cancels in a ring mean.',
      lens_d_dipole: 'The lensing dipole, 2⟨d cos(ψ − ψ_g)⟩ on each ring along the unlensed CMB’s gradient at the centre (simulation only). Lensing smooths the CMB everywhere, so the random positions (and the surrogate) carry a dipole too; haloes − random positions (paired) leaves the halo’s own lensing.',
    };
    return t[field] || '';
  }
  /** The Cluster stack's note. s = {d, field, band, world, units, mbin, playing: the part that sounds (or null)}: the
   *  selection, the inner bin of each set of centres with its S/N, chi^2 PTE over every bin, the pitch and loudness
   *  references, the errors and the SO-like noise. */
  function stackText(s) {
    const d = s.d, unit = stackUnit(d, s.field), pos = stackPositions(s.field);
    const recs = pos.map((p) => [p, findStack(d, { field: s.field, band: s.band, world: s.world, pos: p, units: s.units, mbin: s.mbin })]);
    if (recs.some((r) => !r[1])) return 'No stack of ' + stackFieldName(s.field, s.band) + ' here.';
    const P = stackScale(d, s.field, s.band, s.units), g = d.geometry[s.units], sig = stackNoiseSigma(d, s);
    const pl = s.playing, now = pl ? 'Now: ' + (pl.pos === 'noise' ? 'white noise' : STACK_POS_LABELS[pl.pos]) + '. ' : '';
    let t = now + stackFieldName(s.field, s.band) + ', ' + skyWorldName(s.world) + ' sky, ' + stackMassText(d, s.mbin) + ', radius in ' +
      (s.units === 'arcmin' ? 'arcmin' : 'each halo’s θ200c') + '. Inner bin (' + stackBinText(d, s.units, 0) + '): ' +
      recs.map(([p, r]) => STACK_POS_LABELS[p] + ' ' + pmText(r.inner[0], r.inner[1], unit) + ' (S/N ' + snrText(r.inner[2]) + ')').join(', ') +
      '. χ² against zero over the ' + g.r_centres.length + ' bins: PTE ' + recs.map(([p, r]) => pteText(r.chi2_zero[2]) + ' (' + STACK_POS_LABELS[p] + ')').join(', ') + '. ' +
      'Pitch: ±' + HALF_RANGE_ST + ' semitones = ±' + (unit ? unsignedMicroK(P) : formatPlain(P).slice(1)) + ' about the empty sky (0, the mean over ' +
      (s.units === 'arcmin' ? g.bg[0] + '′ to ' + g.bg[1] + '′' : g.bg[0] + ' to ' + g.bg[1] + ' θ200c') + (s.field === 'lens_d_dipole' ? '; a dipole has no background' : '') +
      '), the largest |profile| (or ' + STACK.errK + ' errors) of this field’s stacks on both skies and every mass bin (the plot keeps one axis for them too). Loudness: |S/N|, full at ' + STACK.snrFull +
      '. Errors: ' + (d.bootstrap ? d.bootstrap.n : 1000) + ' bootstrap resamples of the centres; the maps are noise-free' +
      (sig ? ' (SO-like noise at ' + s.band + ' GHz would add ' + unsignedMicroK(sig[0]) + ' to the inner bin’s error).' : ' (observed in no band: no map noise).');
    if (pl && pl.pos === 'noise') t += ' White noise: the stack of SO-like noise alone, a seeded draw per bin of ±' + unsignedMicroK(sig ? sig[0] : 0) + ' in the inner bin.';
    return t.replace(/ (µK|GHz|km\/s|θ200c)/g, '\u00a0$1');
  }
  /** The live region's line once a stack sweep has played to its end: one announcement, after the sound. */
  function stackSay(sched) {
    const name = stackFieldName(sched.field, sched.band);
    if (sched.which === 'noise') return 'Cluster stack played: white noise, ' + name + ' scales.';
    const p = sched.parts.map((x) => STACK_POS_LABELS[x.pos]);
    return 'Cluster stack played: ' + name + ', ' + (p.length > 2 ? p.slice(0, -1).join(', ') + ', then ' + p[p.length - 1] : p.join(', then ')) + ', ' + skyWorldName(sched.world) + ' sky.';
  }
  /** Round ticks over [lo, hi]: about n of them, steps of 1, 2, 2.5 or 5 times a power of ten. Returns {step, dp, ticks}. */
  function niceTicks(lo, hi, n) {
    const raw = (hi - lo) / Math.max(1, n || 4), p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p;
    const f = m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10, step = f * p;
    const dp = Math.max(0, -Math.floor(Math.log10(step) + 1e-9) + (f === 2.5 ? 1 : 0)), ticks = [];
    for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9 * step; v += step) ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    return { step, dp, ticks };
  }
  /** The plot's series (s = {d, field, band, world, units, mbin, noise: a stackNoiseProfile to show, or null}): per set of
   *  centres {pos, label, rec, color, dash}: the haloes in the field's colour, the random positions in STACK_CONTROL_HEX,
   *  haloes - random positions in the field's colour, dashed; white noise in the control's grey, dotted. */
  function stackSeries(s) {
    const c = COMP_HEX[STACK_VOICE[s.field]] || '#c9ced9';
    const out = stackPositions(s.field).map((p) => ({ pos: p, label: STACK_POS_LABELS[p], rec: findStack(s.d, { field: s.field, band: s.band, world: s.world, pos: p, units: s.units, mbin: s.mbin }),
      color: p === 'randoms' ? STACK_CONTROL_HEX : c, dash: p === 'haloes_minus_randoms' ? '6 3' : null }));
    if (s.noise) out.push({ pos: 'noise', label: 'white noise (SO-like)', rec: s.noise, color: STACK_CONTROL_HEX, dash: '2 3' });
    return out.filter((x) => x.rec);
  }
  /** The plot's value range of a comparison, the same for both skies and every mass bin (as the pitch reference): the
   *  lowest mean - error and the highest mean + error over every stack of the field's group in the band and radius unit
   *  (stackScale's set), and 0. Returns [lo, hi]. */
  function stackRange(d, field, band, units) {
    const g = stackGroup(field), b = STACK_BANDED.indexOf(field) >= 0 ? String(band) : '';
    let lo = 0, hi = 0;
    for (const s of d.stacks) {
      if (stackGroup(s.field) !== g || s.units !== units || (STACK_BANDED.indexOf(s.field) >= 0 ? String(s.band) : '') !== b) continue;
      s.mean.forEach((m, k) => { lo = Math.min(lo, m - s.err[k]); hi = Math.max(hi, m + s.err[k]); });
    }
    return [lo, hi];
  }
  /** The plot's geometry (s: stackSeries' s): the radius axis 0 to the outer bin edge; the value axis stackRange's, widened
   *  to any series shown beyond it (white noise), with 6 per cent padding; x(r) and y(v) in the SVG's user units (STACK_PLOT). */
  function stackPlotLayout(s, series) {
    const L = STACK_PLOT, d = s.d, g = d.geometry[s.units], xmax = g.r_edges[g.r_edges.length - 1];
    let [lo, hi] = stackRange(d, s.field, s.band, s.units);
    for (const x of series) x.rec.mean.forEach((m, k) => { lo = Math.min(lo, m - x.rec.err[k]); hi = Math.max(hi, m + x.rec.err[k]); });
    if (hi - lo <= 0) { lo = -1; hi = 1; }
    const pad = 0.06 * (hi - lo); lo -= pad; hi += pad;
    const pw = L.w - L.ml - L.mr, ph = L.h - L.mt - L.mb;
    return { L, xmax, lo, hi, r: g.r_mean_samples, x: (r) => L.ml + pw * r / xmax, y: (v) => L.mt + ph * (hi - v) / (hi - lo) };
  }
  /** The bin whose plotted radius (r_mean_samples) is nearest the SVG x coordinate px. */
  function stackBinAt(lay, px) {
    let best = 0, bd = Infinity;
    lay.r.forEach((r, k) => { const dx = Math.abs(lay.x(r) - px); if (dx < bd) { bd = dx; best = k; } });
    return best;
  }
  function fmtTick(v, dp) { return (v < 0 ? '−' : '') + Math.abs(v).toFixed(dp); }
  /** The Cluster stack's plot as HTML: a legend (line keys; the names in text colours) and an SVG (role img, its
   *  accessible name a summary): hairline grid, the value axis (stackRange: one for the comparison) and 0 (the empty sky,
   *  named in the axis title), each series' mean as a 2 px line at
   *  the bins' mean sample radius with its +-1 error as a wash, and at s.cursor (a bin) a hairline and a dot per series.
   *  s = stackSeries' s plus {cursor, playing (the pos that sounds: the others dim)}. */
  function stackPlotHTML(s) {
    const series = stackSeries(s), d = s.d, unit = stackUnit(d, s.field), lay = stackPlotLayout(s, series), L = lay.L;
    const f1 = (v) => v.toFixed(1), yt = niceTicks(lay.lo, lay.hi, 4), xt = niceTicks(0, lay.xmax, 5);
    let g = '';
    for (const v of yt.ticks) {
      const y = f1(lay.y(v));
      g += '<line class="ft-plot__grid" x1="' + L.ml + '" x2="' + (L.w - L.mr) + '" y1="' + y + '" y2="' + y + '"/>' +
        '<text class="ft-plot__tick" x="' + (L.ml - 6) + '" y="' + y + '" text-anchor="end" dominant-baseline="middle">' + fmtTick(v, yt.dp) + '</text>';
    }
    for (const v of xt.ticks) {
      g += '<text class="ft-plot__tick" x="' + f1(lay.x(v)) + '" y="' + (L.h - L.mb + 16) + '" text-anchor="middle">' + fmtTick(v, xt.dp) + '</text>';
    }
    const y0 = f1(lay.y(0));
    g += '<line class="ft-plot__zero" x1="' + L.ml + '" x2="' + (L.w - L.mr) + '" y1="' + y0 + '" y2="' + y0 + '"/>' +
      '<text class="ft-plot__label" x="' + (L.ml + (L.w - L.ml - L.mr) / 2) + '" y="' + (L.h - 4) + '" text-anchor="middle">radius (' + (s.units === 'arcmin' ? 'arcmin' : 'θ200c') + ')</text>' +
      '<text class="ft-plot__label" x="4" y="' + (L.mt - 2) + '">' + (unit ? 'µK' : 'κ') + ', 0 = empty sky</text>';
    for (const sr of series) {
      const r = lay.r, m = sr.rec.mean, e = sr.rec.err, dim = s.playing && s.playing !== sr.pos ? ' opacity="0.4"' : '';
      const up = r.map((x, k) => f1(lay.x(x)) + ',' + f1(lay.y(m[k] + e[k]))), dn = r.map((x, k) => f1(lay.x(x)) + ',' + f1(lay.y(m[k] - e[k]))).reverse();
      g += '<g class="ft-plot__series" data-pos="' + sr.pos + '"' + dim + '>' +
        '<path d="M' + up.concat(dn).join('L') + 'Z" fill="' + sr.color + '" fill-opacity="0.18" stroke="none"/>' +
        '<path d="M' + r.map((x, k) => f1(lay.x(x)) + ',' + f1(lay.y(m[k]))).join('L') + '" fill="none" stroke="' + sr.color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"' +
        (sr.dash ? ' stroke-dasharray="' + sr.dash + '"' : '') + '/></g>';
    }
    if (s.cursor != null && s.cursor >= 0 && s.cursor < lay.r.length) {
      const x = f1(lay.x(lay.r[s.cursor]));
      g += '<line class="ft-plot__cursor" x1="' + x + '" x2="' + x + '" y1="' + L.mt + '" y2="' + (L.h - L.mb) + '"/>';
      for (const sr of series) g += '<circle class="ft-plot__dot" cx="' + x + '" cy="' + f1(lay.y(sr.rec.mean[s.cursor])) + '" r="4" fill="' + sr.color + '"/>';
    }
    const label = 'Stacked profile of ' + stackFieldName(s.field, s.band) + ', ' + skyWorldName(s.world) + ' sky, from the centre to ' + fmtTick(lay.xmax, 0) + stackUnitText(s.units) + ': ' +
      series.map((sr) => sr.label + ' ' + pmText(sr.rec.mean[0], sr.rec.err[0], unit) + ' in the inner bin to ' + pmText(sr.rec.mean[sr.rec.mean.length - 1], sr.rec.err[sr.rec.err.length - 1], unit) + ' in the outer').join('; ') + '.';
    const key = series.map((sr) => '<span class="ft-key"><svg width="18" height="8" aria-hidden="true"><line x1="1" x2="17" y1="4" y2="4" stroke="' + sr.color +
      '" stroke-width="2" stroke-linecap="round"' + (sr.dash ? ' stroke-dasharray="' + sr.dash + '"' : '') + '/></svg>' + esc(sr.label) + '</span>').join('');
    return '<div class="ft-plot__key">' + key + '</div><svg class="ft-plot__svg" viewBox="0 0 ' + L.w + ' ' + L.h + '" role="img" aria-label="' + esc(label).replace(/"/g, '&quot;') + '">' + g + '</svg>';
  }
  /** The readout under the plot at bin k: its radius and every series' mean +- error and S/N. */
  function stackReadText(s, k) {
    const series = stackSeries(s), d = s.d, unit = stackUnit(d, s.field), r = d.geometry[s.units].r_mean_samples[k];
    return ('r = ' + String(+r.toFixed(2)) + stackUnitText(s.units) + ' (bin ' + stackBinText(d, s.units, k) + '): ' +
      series.map((sr) => sr.label + ' ' + pmText(sr.rec.mean[k], sr.rec.err[k], unit) + ', S/N ' + snrText(sr.rec.mean[k] / sr.rec.err[k])).join('; ') + '.').replace(/ (µK|θ200c)/g, '\u00a0$1');
  }
  /** The table view of the plot: one row per bin (its edges), a column per series, mean +- error. */
  function stackTableHTML(s) {
    const series = stackSeries(s), d = s.d, unit = stackUnit(d, s.field), nb = d.geometry[s.units].r_centres.length;
    let h = '<table class="ft-table"><caption>' + esc(stackFieldName(s.field, s.band)) + ', ' + skyWorldName(s.world) + ' sky' + (unit ? ', µK' : '') + '</caption><tr><th scope="col">radius' +
      (s.units === 'arcmin' ? ' (′)' : ' (θ200c)') + '</th>' + series.map((sr) => '<th scope="col">' + esc(sr.label) + '</th>').join('') + '</tr>';
    for (let k = 0; k < nb; k++) {
      h += '<tr><th scope="row">' + stackBinText(d, s.units, k).replace(/ θ200c|′/, '') + '</th>' + series.map((sr) => '<td>' + pmText(sr.rec.mean[k], sr.rec.err[k], '') + '</td>').join('') + '</tr>';
    }
    return h + '</table>';
  }

  // ---------------------------------- the Field tools: guided tours ----------------------------------
  // Tours (Field tools: Tours; the Sky Explorer runs them in a dock on the map): one per field (the tSZ, the kSZ, the CIB, CMB
  // lensing) and one of controls (the CMB and white noise), 3 to 6 steps each. A step sets a preset (the voices, the band,
  // the sky, the scale, Rain, the knob, the clusters and the ear's radius: tourPreset) and plays one sound of at most about
  // 10 s (TOUR.maxDur): a rule-made path of field_level_tours.json played as a scan (an arc of one of its great circles, or
  // hops from point to point), on one sky or more in turn, or one of the Field tools' sweeps (tourPlan). Its caption says
  // what plays, by its rule, what to listen for and what the sound measures, with numbers only from the site's data files
  // (tourCaption: sky_img.json, field_level.json, field_level_hist.json, field_level_stacks.json, field_level_tours.json).
  // Every tour has a step where the contrast is absent, and its caption says so (null: true, 'No contrast'). The tours add
  // no statistic of their own: their sounds are the voices, Rain and the Field tools' sweeps. Time along an arc is the angle
  // along its great circle (TOUR speeds); a hop holds the ear on its point for hop - rest s, then TOUR.rest s of silence
  // (timing, not data). sky.html#tour=<id>&step=<n> opens step n (from 1) ready to play (tourFromHash, hashWithTour).
  // rate: samples per second (SkyAudio.CONTROL_RATE); gap: s between the parts of a step; hop, rest: s per hop point and
  // of silence at its end; radius: the ear's radius [arcmin] for Rain and the halo sound during a step (any zoom); maxDur:
  // the longest step [s]
  // below: on a phone, the px kept under the whole sky during a tour for the legend, the readout and the map controls
  // (tourStripView; their tallest at 844 x 390 px, the map controls 130 px with their margin, the legend and readout 168 px)
  const TOUR = Object.freeze({ rate: 40, gap: 0.6, hop: 0.5, rest: 0.05, radius: 15, maxDur: 11, file: 'field_level_tours.json', below: 170 });
  /** A step's preset before its own settings: the real sky at 143 GHz, scaled per map with the SO-like map noise, Rain off,
   *  the clusters shown (silent on the twin), the knob at 0, the ear's radius TOUR.radius. */
  const TOUR_PRESET = Object.freeze({ world: 'real', band: '143', scale: 'map', noise: 'so_baseline', rain: false, halos: true,
    alpha: 0, radius: TOUR.radius });
  const TOUR_KINDS = Object.freeze(['scan', 'hist', 'noise', 'cond', 'stack', 'stackNoise']);
  // the caption helpers: a field's moments on both skies; a stack's inner bin; a great circle's rule in short
  const nbsp = (t) => t.replace(/ (µK|GHz|km\/s|θ200c|dB|ms)/g, '\u00a0$1');
  const tourHist = (D, w, comp, band) => {
    if (!D.hist) throw new Error('no histograms (field_level_hist.json)');
    const f = findHist(D.hist, w, comp, band, 0);
    if (!f) throw new Error('no histogram of ' + comp + ' ' + (band || ''));
    return f;
  };
  const tourMoments = (f) => 'skew ' + statText(f.skew) + ', excess kurtosis ' + statText(f.excess_kurtosis);
  function tourStack(D, field, band, world, pos) {
    if (!D.stacks) throw new Error('no stacks (field_level_stacks.json)');
    const r = findStack(D.stacks, { field, band, world, pos, units: 'theta200', mbin: 'all' });
    if (!r) throw new Error('no stack of ' + field + ' ' + (band || '') + ' ' + world + ' ' + pos);
    return r;
  }
  const tourInner = (D, field, r) => pmText(r.inner[0], r.inner[1], stackUnit(D.stacks, field)) + ' (S/N ' + snrText(r.inner[2]) + ')';
  const tourPte = (r) => 'PTE ' + pteText(r.chi2_zero[2]);
  function tourPathById(T, id) {
    const p = T && T.paths && T.paths.find((x) => x.id === id);
    if (!p) throw new Error(TOUR.file + ' has no path ' + id);
    return p;
  }
  const tourCircleName = (p) => (p.seed != null ? 'a random great circle (seed ' + p.seed + ')' : 'the great circle east from the most massive cluster');
  const tourDeg = (v) => String(+v.toFixed(1)) + '°';
  const tourSigma = (meta, comp, band) => { const e = findMap(meta, comp, band); if (!e) throw new Error('no map of ' + comp + ' ' + band); return e.sigma_uK; };
  const tourMicroK = (v) => unsignedMicroK(v);
  /** The value of a fraction as a percentage with one decimal ('94.3 per cent'). */
  const tourPct = (x) => (100 * x).toFixed(1) + ' per cent';

  /** The tours: {id, name (the menu's label), title (the dock's), steps: [{title, set (the preset's own settings), play
   *  ({kind: 'scan', parts: [{path (an id of field_level_tours.json), from, to [deg along a great circle], speed [deg/s]
   *  or n (the first n hop points), hop [s], world, band, comps, alpha}]} or a Field tools sweep {kind: 'hist', 'noise',
   *  'cond', 'stack' or 'stackNoise', field, pair}), null (the contrast is absent), needs (the data files of its caption:
   *  'tours', 'hist', 'stacks', 'fl'), cap(D) (D = {meta, fl, hist, stacks, tours}: the caption)}]}. */
  const TOURS = Object.freeze([
    { id: 'tsz', name: 'tSZ', title: 'tSZ tour', steps: [
      { title: 'Clusters, then the surrogate', set: { comps: ['dT_tsz'], band: '143' }, needs: ['tours'],
        play: { kind: 'scan', parts: [{ path: 'hops_top_haloes', n: 8, world: 'real' }, { path: 'hops_top_haloes', n: 8, world: 'twin' }] },
        cap: (D) => {
          const p = tourPathById(D.tours, 'hops_top_haloes').points.slice(0, 8), e = findMap(D.meta, 'dT_tsz', '143');
          return 'The 8 most massive clusters (log M ' + p[0].log_mass.toFixed(2) + ' to ' + p[7].log_mass.toFixed(2) + ', by descending mass), ' +
            TOUR.hop + ' s each, then the same 8 places on the surrogate. At 143 GHz each is a deep tSZ decrement: all 8 sit at the value map’s lower clip, ' +
            signedFix(e.vmin, 2) + ' µK, so each plays the lowest note at full loudness, and the halo sound rings. The surrogate has the same spectra but no clusters at these places: ' +
            'there its notes are the surrogate’s own fluctuations, and the halo sound is off.';
        } },
      { title: 'The histogram, original then surrogate', set: { comps: ['dT_tsz'], band: '143' }, needs: ['hist'],
        play: { kind: 'hist', field: 'dT_tsz' },
        cap: (D) => {
          const r = tourHist(D, 'real', 'dT_tsz', '143'), t = tourHist(D, 'twin', 'dT_tsz', '143'), nb = r.counts.length;
          const k = Math.max(0, Math.min(nb - 1, Math.floor((0 - r.h_min) / r.dh))), pl = histSweepPlan(r, 'dT_tsz');
          const j = pl.db.findIndex((x) => x > -40), t40 = (HIST_SWEEP.dur * j / (pl.db.length - 1)).toFixed(1);
          return 'How much of the sky has each tSZ value at 143 GHz: ' + HIST_SWEEP.dur + ' s from the lowest value to the highest, loudness the sky’s share, ' +
            'then the surrogate’s. Original: ' + tourMoments(r) + ', ' + (r.frac_above_plus3 > 0 ? tourPct(r.frac_above_plus3) : 'nothing') + ' above +3σ. The glide starts at the ' +
            'deepest decrement, ' + statText(r.h_min) + 'σ, and stays below −40 dB for ' + t40 + ' s; the bin of the empty sky, ' + tourPct(r.counts[k] / r.n) + ' of it, is its last ' +
            Math.round(1000 * HIST_SWEEP.dur * (nb - k) / nb) + ' ms. Surrogate: ' + tourMoments(t) + ', a symmetric swell.';
        } },
      { title: 'At 217 GHz: the tSZ null', set: { comps: ['dT_tsz'], band: '217' }, needs: ['tours'],
        play: { kind: 'scan', parts: [{ path: 'hops_top_haloes', n: 8, world: 'real' }] },
        cap: (D) => {
          const e = findMap(D.meta, 'dT_tsz', '217'), sn = pixelNoise(D.meta, '217', 'so_baseline'), sc = voiceScales(D.meta, 'dT_tsz', '217', 'map', 'so_baseline');
          const a = voiceAmp(e.vmin - sc.centre, e.median_uK - sc.centre, sc.sigmaRef);
          return 'The same 8 clusters at 217 GHz, where g(ν) is near zero. The tSZ’s σ there is ' + tourMicroK(e.sigma_uK) + ', against ' + tourMicroK(sn) +
            ' of SO-like noise in one pixel, which sets the voice’s loudness: even at the map’s lower clip, ' + signedFix(e.vmin, 3) + ' µK, where all 8 sit, the voice plays ' +
            Math.abs(20 * Math.log10(a)).toFixed(1) + ' dB under full loudness. The halo sound still rings at each.';
        } },
      { title: 'At 353 GHz: increments', set: { comps: ['dT_tsz'], band: '353' }, needs: ['tours'],
        play: { kind: 'scan', parts: [{ path: 'hops_top_haloes', n: 8, world: 'real' }] },
        cap: (D) => {
          const e = findMap(D.meta, 'dT_tsz', '353');
          return 'The same 8 clusters at 353 GHz, above the null: g(ν) > 0, so each cluster is an increment. All 8 sit at the value map’s upper clip, ' + signedFix(e.vmax, 2) +
            ' µK, so each plays the highest note at full loudness. The tSZ’s σ is ' + tourMicroK(e.sigma_uK) + ' here and ' + tourMicroK(tourSigma(D.meta, 'dT_tsz', '143')) +
            ' at 143 GHz; each map plays on its own σ.';
        } },
      { title: 'Stacked at the haloes, then at random', set: { comps: ['dT_tsz'], band: '143' }, needs: ['stacks'],
        play: { kind: 'stack', field: 'dT_tsz' },
        cap: (D) => {
          const h = tourStack(D, 'dT_tsz', '143', 'real', 'haloes'), r = tourStack(D, 'dT_tsz', '143', 'real', 'randoms');
          return 'The tSZ at 143 GHz averaged in rings around all 3000 haloes, ' + STACK.dur + ' s from the centre to 5 θ200c, then around 3000 random positions: ' +
            'pitch is the profile, loudness its S/N. Inner bin: ' + tourInner(D, 'dT_tsz', h) + ' at the haloes, ' + tourInner(D, 'dT_tsz', r) +
            ' at the random positions, the reference (' + tourPte(r) + ').';
        } },
      { title: 'The same stack on the surrogate', null: true, set: { comps: ['dT_tsz'], band: '143', world: 'twin' }, needs: ['stacks'],
        play: { kind: 'stack', field: 'dT_tsz' },
        cap: (D) => {
          const h = tourStack(D, 'dT_tsz', '143', 'twin', 'haloes'), r = tourStack(D, 'dT_tsz', '143', 'twin', 'randoms');
          return 'No contrast here: the same stack on the surrogate, whose tSZ has the same spectrum but no clusters at the haloes: ' + pmText(h.inner[0], h.inner[1], ' µK') +
            ' at the haloes (' + tourPte(h) + ') and ' + pmText(r.inner[0], r.inner[1], ' µK') + ' at the random positions (' + tourPte(r) + '), both consistent with zero.';
        } },
    ] },
    { id: 'ksz', name: 'kSZ', title: 'kSZ tour', steps: [
      { title: 'Two fast clusters, then the surrogate', set: { comps: ['dT_ksz'] }, needs: ['tours'],
        play: { kind: 'scan', parts: [{ path: 'hops_ksz_pair', hop: 1.5, world: 'real' }, { path: 'hops_ksz_pair', hop: 1.5, world: 'twin' }] },
        cap: (D) => {
          const [a, b] = tourPathById(D.tours, 'hops_ksz_pair').points, e = findMap(D.meta, 'dT_ksz', null);
          return 'Of the 300 most massive clusters, the fastest approaching (v_los ' + signedFix(a.v_los_kms, 1) + ' km/s) and the fastest receding (' +
            signedFix(b.v_los_kms, 1) + ' km/s; the catalogue’s velocities, simulation only), 1.5 s each, then the same places on the surrogate. Approaching is hot, receding cold: ' +
            'both sit at the value map’s clips, ' + signedFix(e.vmax, 2) + ' µK and ' + signedFix(e.vmin, 2) + ' µK, its highest and lowest notes (within 0.25 θ200c of their ' +
            'centres ' + signedFix(a.ksz_inner_bgsub_uK, 1) + ' µK and ' + signedFix(b.ksz_inner_bgsub_uK, 1) + ' µK). The surrogate’s kSZ has no relation to them.';
        } },
      { title: 'The histogram, original then surrogate', set: { comps: ['dT_ksz'] }, needs: ['hist'],
        play: { kind: 'hist', field: 'dT_ksz' },
        cap: (D) => {
          const r = tourHist(D, 'real', 'dT_ksz', null), t = tourHist(D, 'twin', 'dT_ksz', null);
          return 'How much of the sky has each kSZ value, ' + HIST_SWEEP.dur + ' s from the lowest to the highest, then the surrogate’s. Original: ' + tourMoments(r) +
            ', with tails out to ' + statText(r.h_min) + 'σ and ' + statText(r.h_max, true) + 'σ, the hot and cold clusters: a narrow swell, the glide quiet for most of its range. ' +
            'Surrogate: ' + tourMoments(t) + ', a Gaussian swell, its ends at ' + statText(t.h_min) + 'σ and ' + statText(t.h_max, true) + 'σ.';
        } },
      { title: 'The kSZ spread given the tSZ', set: { comps: ['dT_ksz'] }, needs: ['hist'],
        play: { kind: 'cond', pair: 'ksz_tsz143' },
        cap: (D) => {
          const pc = findCond(D.hist, 'ksz_tsz143'), o = condOrder(pc.real), a = o[0], b = o[o.length - 1];
          const ab = (t, k) => statText(t[k][a]) + 'σ to ' + statText(t[k][b]) + 'σ';
          return 'One voice walks the tSZ at 143 GHz from its shallowest sixteenth of the sky to its deepest, where the clusters are; a band of noise plays the kSZ’s ' +
            'spread there, its width and loudness the spread. Original: from ' + ab(pc.real, 'std_h') + '. Surrogate: from ' + ab(pc.twin, 'std_h') + ', flat, as for any Gaussian pair ' +
            '(prediction for the original sky ' + ab(pc.real, 'gauss_std_h') + ').';
        } },
      { title: 'The velocity-signed stack', set: { comps: ['dT_ksz'] }, needs: ['stacks'],
        play: { kind: 'stack', field: 'dT_ksz_signed' },
        cap: (D) => {
          const h = tourStack(D, 'dT_ksz_signed', null, 'real', 'haloes'), r = tourStack(D, 'dT_ksz_signed', null, 'real', 'randoms');
          const f = D.stacks.vlos.sign_check.fractions;
          return 'Each halo’s kSZ times −sign(v_los), using its true line-of-sight velocity (simulation only), stacked around all 3000 haloes, then around random ' +
            'positions. Cold receding and hot approaching haloes now add: ' + tourInner(D, 'dT_ksz_signed', h) + ' at the haloes, ' + tourInner(D, 'dT_ksz_signed', r) +
            ' at the random positions. The kSZ has the sign of −v_los at ' + tourPct(f['real:haloes'].frac_centre) + ' of the halo centres.';
        } },
      { title: 'The same stack on the surrogate', null: true, set: { comps: ['dT_ksz'], world: 'twin' }, needs: ['stacks'],
        play: { kind: 'stack', field: 'dT_ksz_signed' },
        cap: (D) => {
          const h = tourStack(D, 'dT_ksz_signed', null, 'twin', 'haloes'), r = tourStack(D, 'dT_ksz_signed', null, 'twin', 'randoms');
          const f = D.stacks.vlos.sign_check.fractions;
          return 'No contrast here: the same velocity-signed stack on the surrogate, whose kSZ has the same spectrum but no relation to the haloes or their velocities: ' +
            pmText(h.inner[0], h.inner[1], ' µK') + ' at the haloes (' + tourPte(h) + ') and ' + pmText(r.inner[0], r.inner[1], ' µK') + ' at the random positions (' + tourPte(r) +
            '), both consistent with zero. The signs agree at ' + tourPct(f['twin:haloes'].frac_centre) + ' of the centres, as a coin would.';
        } },
    ] },
    { id: 'cib', name: 'CIB', title: 'CIB tour', steps: [
      { title: '143 and 353 GHz on one scale', set: { comps: ['dT_cib'], scale: 'component', halos: false }, needs: ['tours'],
        play: { kind: 'scan', parts: [{ path: 'gc_seed2', from: 0, to: 27, speed: 6, band: '143' }, { path: 'gc_seed2', from: 0, to: 27, speed: 6, band: '353' }] },
        cap: (D) => {
          const sc = componentScales(D.meta, 'component').dT_cib;
          return 'A random great circle (seed 2), its first 27° at 6°/s, at 143 GHz, then at 353 GHz, on one physical scale for the CIB’s bands (pitch ±' + HALF_RANGE_ST +
            ' semitones at ±' + tourMicroK(sc.pitchScale) + ', loudness full at ' + tourMicroK(K_SIGMA * sc.sigmaRef) + ' from the empty sky). The CIB’s σ is ' +
            tourMicroK(tourSigma(D.meta, 'dT_cib', '143')) + ' at 143 GHz and ' + tourMicroK(tourSigma(D.meta, 'dT_cib', '353')) + ' at 353 GHz, so the second pass plays wider and louder.';
        } },
      { title: 'Rain at 353 GHz, then the surrogate', set: { comps: ['dT_cib'], band: '353', rain: true, halos: false, radius: 60 }, needs: ['fl'],
        play: { kind: 'scan', parts: [{ path: 'gc_seed2', from: 0, to: 27, speed: 6, world: 'real' }, { path: 'gc_seed2', from: 0, to: 27, speed: 6, world: 'twin' }] },
        cap: (D) => {
          const r = findPeakCatalogue(D.fl, 'real', 'dT_cib', '353'), t = findPeakCatalogue(D.fl, 'twin', 'dT_cib', '353');
          return 'The same arc with Rain on (radius 60′, the clusters hidden): each extremum beyond 3σ that the ear passes plays a short grain, high for a maximum, low for a ' +
            'minimum, then the same on the surrogate. Of the CIB’s ' + r.count + ' such extrema at 353 GHz on the original sky, ' + r.n_max + ' are maxima, the bright dusty galaxies; ' +
            'the other ' + (r.count - r.n_max) + ', the low grains, are ' + CIB_RING + '. The surrogate has ' + t.n_max + ' maxima and ' + t.n_min + ' minima.';
        } },
      { title: 'The histogram at 353 GHz', set: { comps: ['dT_cib'], band: '353' }, needs: ['hist'],
        play: { kind: 'hist', field: 'dT_cib' },
        cap: (D) => {
          const r = tourHist(D, 'real', 'dT_cib', '353'), t = tourHist(D, 'twin', 'dT_cib', '353'), pl = histSweepPlan(r, 'dT_cib');
          let j = 0; for (let i = 1; i < pl.db.length; i++) if (pl.db[i] > pl.db[j]) j = i;
          return 'How much of the sky has each CIB value at 353 GHz, then the surrogate’s. Original: ' + tourMoments(r) + ', from ' + statText(r.h_min) + 'σ to ' + statText(r.h_max, true) +
            'σ: the swell of the bulk peaks ' + (HIST_SWEEP.dur * j / (pl.db.length - 1)).toFixed(1) + ' s in, then the glide goes on, high and quiet, through the tail of bright sources. ' +
            'Its quiet start, the values below −3σ, is ' + CIB_RING + '. Surrogate: ' + tourMoments(t) + ', a symmetric swell.';
        } },
      { title: 'The CIB mean given the tSZ', set: { comps: ['dT_cib'], band: '353' }, needs: ['hist'],
        play: { kind: 'cond', pair: 'cib_tsz353' },
        cap: (D) => {
          const pc = findCond(D.hist, 'cib_tsz353'), o = condOrder(pc.real), a = o[0], b = o[o.length - 1];
          const ab = (t, k) => statText(t[k][a], true) + 'σ to ' + statText(t[k][b], true) + 'σ';
          return 'One voice walks the tSZ at 353 GHz towards its highest increments in sixteenths of the sky; a tone plays the CIB’s mean there. Original: from ' + ab(pc.real, 'mean_h') +
            ', where the Gaussian prediction from the pixel correlation r = ' + statText(pc.real.r, true) + ' gives ' + ab(pc.real, 'gauss_mean_h') + '. Surrogate: from ' + ab(pc.twin, 'mean_h') +
            ', on its own Gaussian prediction (' + ab(pc.twin, 'gauss_mean_h') + '), the straight line all the spectra fix.';
        } },
      { title: 'At 217 GHz the CIB fills the null', set: { comps: ['T_tot'], band: '217' }, needs: ['stacks'],
        play: { kind: 'stack', field: 'T_tot' },
        cap: (D) => {
          const h = tourStack(D, 'T_tot', '217', 'real', 'haloes'), r = tourStack(D, 'T_tot', '217', 'real', 'randoms');
          const z = tourStack(D, 'dT_tsz', '217', 'real', 'haloes'), c = tourStack(D, 'dT_cib', '217', 'real', 'haloes');
          return 'The Total at 217 GHz, the tSZ’s null, stacked around the haloes, then random positions: ' + tourInner(D, 'T_tot', h) + ' at the haloes, where the tSZ alone gives ' +
            pmText(z.inner[0], z.inner[1], ' µK') + ' and the CIB ' + pmText(c.inner[0], c.inner[1], ' µK') + ': the haloes’ dusty galaxies fill the null, in this simulation’s CIB model. ' +
            'At random positions ' + pmText(r.inner[0], r.inner[1], ' µK') + ' (' + tourPte(r) + ').';
        } },
      { title: 'The CIB stack on the surrogate', null: true, set: { comps: ['dT_cib'], band: '353', world: 'twin' }, needs: ['stacks'],
        play: { kind: 'stack', field: 'dT_cib' },
        cap: (D) => {
          const h = tourStack(D, 'dT_cib', '353', 'twin', 'haloes'), r = tourStack(D, 'dT_cib', '353', 'twin', 'randoms'), k = tourStack(D, 'dT_cib', '353', 'real', 'haloes');
          return 'No contrast here: the CIB at 353 GHz on the surrogate, stacked around the haloes, then random positions: ' + pmText(h.inner[0], h.inner[1], ' µK') + ' (' + tourPte(h) +
            ') and ' + pmText(r.inner[0], r.inner[1], ' µK') + ' (' + tourPte(r) + '), both consistent with zero. On the original sky the haloes give ' + pmText(k.inner[0], k.inner[1], ' µK') +
            ': a correlation with the catalogue, which the surrogate’s random phases break.';
        } },
    ] },
    { id: 'lens', name: 'Lensing', title: 'Lensing tour', steps: [
      { title: 'Lensed, then unlensed', set: { comps: ['dT_cmblens'], halos: false }, needs: ['tours', 'fl'],
        play: { kind: 'scan', parts: [{ path: 'gc_seed1', from: 0, to: 27, speed: 6, comps: ['dT_cmblens'] }, { path: 'gc_seed1', from: 0, to: 27, speed: 6, comps: ['dT_cmbunl'] }] },
        cap: (D) => {
          const q = D.fl.lensing.rms.rms_uK_512, sc = voiceScales(D.meta, 'dT_cmblens', '143', 'map', 'so_baseline');
          return 'A random great circle (seed 1), its first 27° at 6°/s, the clusters hidden, with the lensed CMB, then the unlensed CMB: delensed with the true κ (simulation only), on the lensed ' +
            'CMB’s scale (±' + HALF_RANGE_ST + ' semitones at ±' + tourMicroK(sc.pitchScale) + '). They differ by the lensing signal d, rms ' + tourMicroK(q.d) + ' against the unlensed CMB’s ' +
            tourMicroK(q.T_unl) + ': about ' + (HALF_RANGE_ST * q.d / sc.pitchScale).toFixed(2) + ' semitones of pitch.';
        } },
      { title: 'The lensing signal, flat to steep', set: { comps: ['lens_d'], halos: false }, needs: ['tours'],
        play: { kind: 'scan', parts: [{ path: 'hops_lens_steps_real', hop: 0.3, world: 'real' }, { path: 'hops_lens_steps_twin', hop: 0.3, world: 'twin' }] },
        cap: (D) => {
          const r = tourPathById(D.tours, 'hops_lens_steps_real'), t = tourPathById(D.tours, 'hops_lens_steps_twin');
          const a = (p) => p.lens_d_rms_by_bin_uK[0] + ' to ' + p.lens_d_rms_by_bin_uK[p.lens_d_rms_by_bin_uK.length - 1] + ' µK (' + dbText(p.lens_d_rms_last_over_first_dB) + ')';
          return 'The lensing signal d at one seeded pixel of each sixteenth of the sky by the unlensed CMB’s gradient, from the flattest to the steepest, 0.3 s each, then the same ' +
            'rule on the surrogate. Lensing moves the CMB along its gradient, so over each sixteenth the rms of d rises from ' + a(r) + ' on the original sky; on the surrogate, whose d does not ' +
            'follow its CMB, from ' + a(t) + '. Each note is one pixel of that spread.';
        } },
      { title: 'The delensing knob', set: { comps: ['lens_r'], halos: false }, needs: ['fl'],
        play: { kind: 'scan', parts: [0, 0.5, 1].map((alpha) => ({ path: 'gc_seed1', from: 0, to: 18, speed: 6, alpha })) },
        cap: (D) => {
          const q = D.fl.lensing.rms.ratios_dB_512;
          return 'The residual R(λ) along the first 18° of the same circle at λ = 0 (d itself), 0.5 and 1 (delensed with the true κ, simulation only), on d’s level reference, ' +
            '3 s each. Its loudness falls by its rms re d: ' + dbText(q['r(0.5) / d']) + ' at λ = 0.5 and ' + dbText(q['r1 / d']) + ' at λ = 1 on the original sky.';
        } },
      { title: 'The knob on the surrogate', set: { comps: ['lens_r'], world: 'twin', halos: false }, needs: ['fl'],
        play: { kind: 'scan', parts: [0, 0.5, 1].map((alpha) => ({ path: 'gc_seed1', from: 0, to: 18, speed: 6, alpha })) },
        cap: (D) => {
          const q = D.fl.lensing.rms.ratios_dB_512;
          return 'The same on the surrogate, at λ = 0, 0.5 and 1. The surrogate’s κ shares its random phases, so it no longer fits the surrogate’s CMB, and delensing adds to the residual: ' +
            dbText(q['r(0.5)_twin / d_twin']) + ' at λ = 0.5 and ' + dbText(q['r1_twin / d_twin']) + ' at λ = 1, so the passes get louder.';
        } },
      { title: 'The lensed CMB’s histogram', null: true, set: { comps: ['dT_cmblens'] }, needs: ['hist'],
        play: { kind: 'hist', field: 'dT_cmblens' },
        cap: (D) => {
          const r = tourHist(D, 'real', 'dT_cmblens', null), t = tourHist(D, 'twin', 'dT_cmblens', null), u = tourHist(D, 'real', 'dT_cmbunl', null);
          return 'No contrast here: the lensed CMB’s histogram, then its surrogate’s. Lensing moves the CMB around but keeps its one-point distribution: original ' + tourMoments(r) +
            ' (unlensed ' + tourMoments(u) + '), surrogate ' + tourMoments(t) + ': the same swell twice.';
        } },
      { title: 'κ at the haloes', set: { comps: ['kappa'] }, needs: ['stacks'],
        play: { kind: 'stack', field: 'kappa' },
        cap: (D) => {
          const h = tourStack(D, 'kappa', null, 'real', 'haloes'), r = tourStack(D, 'kappa', null, 'real', 'randoms');
          return 'The lensing convergence κ, the projected mass (simulation only; dimensionless), stacked around the haloes, then random positions: ' + tourInner(D, 'kappa', h) +
            ' in the inner bin at the haloes, ' + tourInner(D, 'kappa', r) + ' at the random positions (' + tourPte(r) + ').';
        } },
    ] },
    { id: 'control', name: 'CMB and noise', title: 'CMB and noise tour', steps: [
      { title: 'The CMB, then its surrogate', null: true, set: { comps: ['dT_cmblens'], halos: false }, needs: ['tours', 'hist'],
        play: { kind: 'scan', parts: [{ path: 'gc_seed3', from: 0, to: 27, speed: 6, world: 'real' }, { path: 'gc_seed3', from: 0, to: 27, speed: 6, world: 'twin' }] },
        cap: (D) => {
          const r = tourHist(D, 'real', 'dT_cmblens', null), t = tourHist(D, 'twin', 'dT_cmblens', null);
          return 'No contrast here: a random great circle (seed 3), its first 27° at 6°/s, on the original sky, then on the surrogate, the clusters hidden (so silent). The surrogate has the same power spectra and random phases, ' +
            'and the CMB is close to Gaussian (original ' + tourMoments(r) + ', surrogate ' + tourMoments(t) + '), so each pass is a sample of the same kind of field.';
        } },
      { title: 'White noise: the Gaussian reference', set: { comps: ['dT_cmblens'], band: '143' }, needs: [],
        play: { kind: 'noise', field: 'dT_cmblens' },
        cap: (D) => 'White noise made in this browser, one seeded draw per pixel (' + D.meta.value_maps.npix.toLocaleString('en-GB') + ' pixels) with the SO-like noise of one pixel at 143 GHz, σ ' +
          tourMicroK(pixelNoise(D.meta, '143', 'so_baseline')) + ', swept as a histogram in the CMB’s voice: ' + HIST_SWEEP.dur + ' s from its lowest value to its highest, ' +
          'a symmetric swell: the Gaussian reference for the surrogates’ glides, each in its own σ.' },
      { title: 'The CMB at the haloes', null: true, set: { comps: ['dT_cmblens'] }, needs: ['stacks'],
        play: { kind: 'stack', field: 'dT_cmblens' },
        cap: (D) => {
          const h = tourStack(D, 'dT_cmblens', null, 'real', 'haloes'), r = tourStack(D, 'dT_cmblens', null, 'real', 'randoms');
          return 'No contrast here: the lensed CMB stacked around the haloes, then random positions: ' + pmText(h.inner[0], h.inner[1], ' µK') + ' (' + tourPte(h) + ') and ' +
            pmText(r.inner[0], r.inner[1], ' µK') + ' (' + tourPte(r) + '), both consistent with zero: the haloes do not sit on hot or cold CMB spots.';
        } },
      { title: 'A stack of white noise', set: { comps: ['dT_cmblens'], band: '143' }, needs: ['stacks'],
        play: { kind: 'stackNoise', field: 'dT_cmblens' },
        cap: (D) => {
          const s = stackNoiseSigma(D.stacks, { field: 'dT_cmblens', band: '143', units: 'theta200', mbin: 'all' });
          return 'White noise alone, stacked on the haloes’ apertures: per ring a seeded draw of the error the SO-like noise at 143 GHz would add (±' + tourMicroK(s[0]) +
            ' in the inner bin), on the CMB stack’s pitch reference. Its pitch stays near the centre and its |S/N| is of order 1: the stack of a sky with no signal.';
        } },
    ] },
  ]);
  /** A tour by its id, or null. */
  function tourById(id) { return TOURS.find((t) => t.id === id) || null; }
  /** A step's whole preset: TOUR_PRESET, then its own settings (comps: the voices on, in voice order). */
  function tourPreset(step) {
    const p = Object.assign({}, TOUR_PRESET, step.set || {});
    p.comps = VOICE_ORDER.filter((c) => (p.comps || []).indexOf(c) >= 0);
    return p;
  }
  /** The point at angle aDeg [deg] along a great circle of field_level_tours.json, by its great_circle_rule: t = cos psi e_east
   *  + sin psi e_north at the start n0, the point cos a n0 + sin a t (the frame of halos.json and the value maps). */
  function tourCirclePoint(p, aDeg) {
    const th = p.start.theta_deg * DEG, ph = p.start.phi_deg * DEG, psi = p.heading_deg * DEG, a = aDeg * DEG;
    const st = Math.sin(th), ct = Math.cos(th), sp = Math.sin(ph), cp = Math.cos(ph), c = Math.cos(a), s = Math.sin(a), cs = Math.cos(psi), sn = Math.sin(psi);
    const n0 = [st * cp, st * sp, ct], ee = [-sp, cp, 0], en = [-ct * cp, -ct * sp, st];
    const v = [0, 1, 2].map((i) => c * n0[i] + s * (cs * ee[i] + sn * en[i]));
    return { theta: Math.acos(Math.max(-1, Math.min(1, v[2]))), phi: wrapPhi(Math.atan2(v[1], v[0])) };
  }
  /** The samples of an arc: from fromDeg to toDeg along the great circle p at speed [deg/s], one per 1/rate s, both ends
   *  included. */
  function tourArcSamples(p, fromDeg, toDeg, speed, rate) {
    const n = Math.max(1, Math.round(Math.abs(toDeg - fromDeg) / speed * (rate || TOUR.rate))), out = [];
    for (let k = 0; k <= n; k++) out.push(tourCirclePoint(p, fromDeg + (toDeg - fromDeg) * k / n));
    return out;
  }
  /** The samples of hops: for each point {theta_deg, phi_deg}, round((hop - rest) rate) samples there, then round(rest rate)
   *  silent ones (rest: true) at the same point. */
  function tourHopSamples(points, hop, rest, rate) {
    const r = rate || TOUR.rate, nh = Math.max(1, Math.round((hop - rest) * r)), nr = Math.max(0, Math.round(rest * r)), out = [];
    for (const q of points) {
      const s = { theta: q.theta_deg * DEG, phi: wrapPhi(q.phi_deg * DEG) };
      for (let k = 0; k < nh; k++) out.push(s);
      for (let k = 0; k < nr; k++) out.push({ theta: s.theta, phi: s.phi, rest: true });
    }
    return out;
  }
  /** What a Field tools sweep of a step lasts [s]: a histogram or conditional sweep, the real sky then the twin; white noise
   *  alone; a stack, the haloes then the random positions (the dipole a third part); a stack of white noise alone. */
  function tourSweepDur(play) {
    if (play.kind === 'hist' || play.kind === 'cond') return 2 * HIST_SWEEP.dur + HIST_SWEEP.gap;
    if (play.kind === 'noise') return HIST_SWEEP.dur;
    if (play.kind === 'stack') { const n = stackPositions(play.field).length; return n * STACK.dur + (n - 1) * STACK.gap; }
    if (play.kind === 'stackNoise') return STACK.dur;
    throw new Error('no sweep ' + play.kind);
  }
  /** A step's plan: its preset and what it plays. A scan: parts [{world, band, comps, alpha, path (the id), kind ('arc' or
   *  'hops'), samples (the TourPath's), draw (the arc's points to draw, or the hop points), dur [s]}], TOUR.gap s apart; a
   *  sweep: {kind, field, pair, dur}. T: field_level_tours.json (for a scan). Returns {preset, kind, parts, dur}. */
  function tourPlan(step, T, rate) {
    const preset = tourPreset(step), play = step.play, r = rate || TOUR.rate;
    if (play.kind !== 'scan') return { preset, kind: play.kind, field: play.field || null, pair: play.pair || null, parts: [], dur: tourSweepDur(play) };
    const parts = play.parts.map((q) => {
      const p = tourPathById(T, q.path), arc = p.kind === 'great_circle';
      const samples = arc ? tourArcSamples(p, q.from, q.to, q.speed, r) : tourHopSamples(p.points.slice(0, q.n || p.points.length), q.hop || TOUR.hop, TOUR.rest, r);
      const draw = arc ? samples.filter((s, k) => k % 4 === 0 || k === samples.length - 1) : p.points.slice(0, q.n || p.points.length).map((x) => ({ theta: x.theta_deg * DEG, phi: wrapPhi(x.phi_deg * DEG) }));
      return { world: q.world || preset.world, band: q.band || preset.band, comps: q.comps ? VOICE_ORDER.filter((c) => q.comps.indexOf(c) >= 0) : preset.comps,
        alpha: q.alpha != null ? q.alpha : preset.alpha, path: q.path, kind: arc ? 'arc' : 'hops', rule: p.rule, samples, draw, dur: samples.length / r };
    });
    return { preset, kind: 'scan', parts, dur: parts.reduce((a, p) => a + p.dur, 0) + TOUR.gap * (parts.length - 1) };
  }
  /** The Field tools' menus a tour step sets (field_tools.js select; the page gives the others their defaults, so a step
   *  is the same whatever came before): a stack sweep its field, all the haloes and theta200c; a conditional sweep its
   *  pair; a histogram or white-noise sweep its field; a scan none. */
  function tourMenus(step) {
    const p = (step && step.play) || {}, k = p.kind;
    return k === 'stack' || k === 'stackNoise' ? { stack: p.field, mbin: 'all', units: 'theta200' } : k === 'cond' ? { pair: p.pair }
      : k === 'hist' || k === 'noise' ? { field: p.field } : {};
  }
  /** The data files a step needs before it plays: its caption's (step.needs) and its sound's (a scan: the tour paths; a
   *  histogram or conditional sweep: field_level_hist.json; a stack: field_level_stacks.json; the twin, Rain or the lensing
   *  voices: field_level.json). */
  function tourNeeds(step) {
    const n = new Set(step.needs || []), k = step.play.kind, p = tourPreset(step);
    if (k === 'scan') n.add('tours');
    if (k === 'hist' || k === 'cond') n.add('hist');
    if (k === 'stack' || k === 'stackNoise') n.add('stacks');
    const worlds = [p.world].concat(k === 'scan' ? step.play.parts.map((q) => q.world || p.world) : []);
    const comps = p.comps.concat(k === 'scan' ? [].concat(...step.play.parts.map((q) => q.comps || [])) : []);
    if (worlds.indexOf('twin') >= 0 || p.rain || comps.some((c) => LENS_COMPS.indexOf(c) >= 0)) n.add('fl');
    return ['tours', 'hist', 'stacks', 'fl'].filter((x) => n.has(x));
  }
  /** A step's caption (D: tourCaption's data), with no-break spaces before its units. */
  function tourCaption(tour, k, D) { return nbsp(tour.steps[k].cap(D)); }
  /** The dock's head: 'tSZ tour · step 2 of 5'. */
  function tourStepText(tour, k) { return tour.title + ' · step ' + (k + 1) + ' of ' + tour.steps.length; }
  /** The live region's one line for a step: after its sound ('played'), or when a link shows it without sound. */
  function tourSay(tour, k, D, played) {
    return tour.title + ', step ' + (k + 1) + ' of ' + tour.steps.length + (played ? ', played: ' : ': ') + tour.steps[k].title + '. ' + tourCaption(tour, k, D) +
      (played ? '' : ' Press Play step to listen.');
  }
  /** The tour and step a page's address asks for: {id, step (from 1, within the tour's steps)} for '#tour=<id>&step=<n>' (no
   *  step: 1), else null (no tour, or an unknown one). */
  function tourFromHash(hash) {
    let q;
    try { q = new URLSearchParams(String(hash || '').replace(/^#/, '')); } catch (e) { return null; }
    const t = tourById(q.get('tour'));
    if (!t) return null;
    const n = parseInt(q.get('step'), 10);
    return { id: t.id, step: Math.max(1, Math.min(t.steps.length, isFinite(n) ? n : 1)) };
  }
  /** The fragment for a tour step (id null: none), first, the other parameters kept in their order after it: '#tour=ksz&step=2',
   *  '#tour=ksz&step=2&sky=surrogate'; '' when nothing is left. */
  function hashWithTour(hash, id, step) {
    let q;
    try { q = new URLSearchParams(String(hash || '').replace(/^#/, '')); } catch (e) { q = new URLSearchParams(''); }
    q.delete('tour'); q.delete('step');
    const out = new URLSearchParams('');
    if (id) { out.append('tour', id); out.append('step', String(step)); }
    for (const [k, v] of q) out.append(k, v);
    const s = out.toString();
    return s ? '#' + s : '';
  }
  /** The corner of the map for the Sky Explorer's tour dock (display only): 'right' when more points of the step's path lie
   *  under the dock at the top left than under the same box at the top right, else 'left' (the default). pts: the path's
   *  points on the map [{x, y}, CSS px from its top left; a point drawn twice across the seam counts twice]; box = {w: the
   *  map's width, dw, dh: the dock's right and bottom edges from the map's top left at the left corner, its margin included}.
   *  A dock as wide as the map (a phone) stays at the left. */
  function tourDockSide(pts, box) {
    let l = 0, r = 0;
    for (const p of pts || []) {
      if (!(p.y <= box.dh)) continue;
      if (p.x <= box.dw) l++;
      if (p.x >= box.w - box.dw) r++;
    }
    return r < l ? 'right' : 'left';
  }
  /** The dock's corner and the whole sky's turn in longitude for one part of a tour step on a desktop, so that no point of
   *  the part's path lies under the dock or under the other boxes on the map (the map controls, the colour bar, the
   *  readout, the notes above it): display only. The whole sky is one copy of the map (x0, y0, w x h px in the view); turned
   *  by rot (a fraction of its width) it is drawn rot of its width to the right, wrapping at its edges, so a point at the
   *  map fraction (fx, fy) sits at x0 + frac(fx + rot) w, y0 + fy h. The turn is in whole degrees of longitude: none if the
   *  preferred corner, or else the other one, leaves every point clear; else the smallest turn, either way (the preferred
   *  corner first), that does (with keep, every turn at the preferred corner before the other corner: a later part of a
   *  step keeps the dock where it was); if none does, the first of those that covers the fewest points. pts: [{fx, fy}];
   *  box = {x0, y0, w, h, vw (the view's width), dock: {x0, y0, x1, y1} at the top left (at the top right it is mirrored
   *  across the view), boxes: [{x0, y0, x1, y1}], pad (px kept clear around each box; default 8), side (the preferred
   *  corner: 'left' or 'right'), keep}, every box in the view's px. Returns {side, rot, hidden: the points still covered}. */
  function tourDockFit(pts, box) {
    const pad = box.pad === undefined ? 8 : box.pad, d = box.dock, P = pts || [];
    const docks = { left: d, right: { x0: box.vw - d.x1, y0: d.y0, x1: box.vw - d.x0, y1: d.y1 } };
    const order = box.side === 'right' ? ['right', 'left'] : ['left', 'right'];
    const under = (x, y, b) => x >= b.x0 - pad && x <= b.x1 + pad && y >= b.y0 - pad && y <= b.y1 + pad;
    const hidden = (side, rot) => {
      let n = 0;
      for (const p of P) {
        let f = p.fx + rot; f -= Math.floor(f);
        const x = box.x0 + f * box.w, y = box.y0 + p.fy * box.h;
        if (under(x, y, docks[side]) || (box.boxes || []).some((b) => under(x, y, b))) n++;
      }
      return n;
    };
    let best = null;
    for (const sides of box.keep ? [[order[0]], [order[1]]] : [order]) {
      for (let k = 0; k <= 180; k++) {
        for (const deg of k === 0 || k === 180 ? [k] : [k, -k]) {
          const rot = ((deg % 360) + 360) % 360 / 360;
          for (const side of sides) {
            const n = hidden(side, rot);
            if (!n) return { side, rot, hidden: 0 };
            if (!best || n < best.hidden) best = { side, rot, hidden: n };
          }
        }
      }
    }
    return best || { side: order[0], rot: 0, hidden: 0 };
  }
  /** Where the Sky Explorer's tour dock goes on a phone or a short screen (display only): 'top' in a portrait window (a strip
   *  above the map, the view growing by it), 'left' in a landscape one (a column beside the map), so it never covers the
   *  map; null on a desktop (box.phone false), where it floats on the map at the corner tourDockSide picks. box = {phone:
   *  sky.css's phone layout (max-width 720 px or max-height 500 px), w, h: the window's size}. */
  function tourStripSide(box) { return box && box.phone ? (box.w > box.h ? 'left' : 'top') : null; }
  /** The whole sky during a tour on a phone (tourStripSide not null), in the map's area beside the dock (cw x ch px): as
   *  wide as the area, or as tall as its height less TOUR.below px (never less than a third of it), centred across and at
   *  the area's top, so the legend, the readout and the map controls sit below it. dispW x dispH: the map's display px.
   *  Returns {scale, panX, panY}. */
  function tourStripView(cw, ch, dispW, dispH) {
    const scale = Math.min(cw / dispW, Math.max(ch / 3, ch - TOUR.below) / dispH);
    return { scale, panX: (cw - dispW * scale) / 2, panY: 0 };
  }
  /** A step's sound as the scan engine's path (SkyCore.ScanPath's interface: take, pending, inputDone, end): its samples, one
   *  per tick, then the end. */
  class TourPath {
    constructor(samples) { this.samples = samples; this.i = 0; this.inputDone = !samples.length; }
    take() {
      if (this.i >= this.samples.length) { this.inputDone = true; return null; }
      const s = this.samples[this.i++];
      if (this.i >= this.samples.length) this.inputDone = true;
      return s;
    }
    end() { this.inputDone = true; this.i = this.samples.length; }
    get pending() { return this.samples.length - this.i; }
    /** Every sample was taken (the path played to its end, not stopped). */
    get done() { return this.i >= this.samples.length; }
  }

  // ---------------------------------- equal loudness ----------------------------------
  // ISO 226:2003 equal-loudness contours: the table and iso226SPL(f, phon) (SPL [dB] of a pure
  // tone on the `phon` contour, linear in log f between the table frequencies, held beyond
  // 20 Hz - 12.5 kHz) are sonify_core.js's, shared with the sonifier (one copy of the table).
  const ISO226 = SonifyCore.ISO226;
  const iso226SPL = SonifyCore.iso226SPL;
  /** Equal-loudness gain at f relative to refHz on the 60-phon contour (applied to the
   *  fundamental): tones the ear hears more easily are attenuated, so the gain is <= 1 for
   *  refHz = the lowest frequency in use. Clamped to [-capDb, +capDb]. */
  const EQ_PHON = 60, EQ_REF_HZ = registerRange('dT_cmblens')[0], EQ_CAP_DB = 30;
  function equalLoudnessGain(f, refHz, phon, capDb) {
    if (refHz === undefined) refHz = EQ_REF_HZ;
    if (phon === undefined) phon = EQ_PHON;
    if (capDb === undefined) capDb = EQ_CAP_DB;
    const db = Math.max(-capDb, Math.min(capDb, iso226SPL(f, phon) - iso226SPL(refHz, phon)));
    return Math.pow(10, db / 20);
  }

  // ---------------------------------- halo sounds ----------------------------------
  // Mass -> pitch (size metaphor: a bigger object sounds lower). Linear in log M:
  // -3 semitones per 0.1 dex, 880 Hz at log10 M200c = 14.7 [Msun/h] (the anchor). The catalogue
  // (halos.json: log10 M200c = 14.703-15.411) maps to 875-257 Hz; the formula gives 880-257 Hz over
  // 14.70-15.41 (the Sound key quotes 880 Hz at 10^14.7 to 262 Hz = C4 at 10^15.4).
  const HALO_PITCH = { anchorLogM: 14.7, anchorHz: 880, stPerDex: -30, topLogM: 15.4 };
  function massToFreq(logM) {
    return HALO_PITCH.anchorHz * Math.pow(2, HALO_PITCH.stPerDex * (logM - HALO_PITCH.anchorLogM) / 12);
  }
  /** Equal-loudness gain of a halo sound at its fundamental f (sky_audio.js applies it when equal
   *  loudness is ON): the voices' ISO 226 60-phon gain (equalLoudnessGain), referenced to the pitch of
   *  the top of the mass range, HALO_EQ_REF_HZ = massToFreq(15.4) = 261.6 Hz (C4), so the heaviest
   *  clusters keep their level and lighter (higher) ones are attenuated by the contour difference
   *  (-7.18 dB at the catalogue's 875 Hz; the most, -7.23 dB, at 800 Hz, where the 60-phon contour
   *  has a shallow minimum): at the same distance every mass sounds equally loud, and mass no
   *  longer leaks into the distance (level) cue. Haloes above 10^15.4 (up to 15.41: 257 Hz) get +0.18 dB. */
  const HALO_EQ_REF_HZ = massToFreq(HALO_PITCH.topLogM);
  function haloLoudnessGain(f) { return equalLoudnessGain(f, HALO_EQ_REF_HZ); }
  // Distance (comoving chi [Mpc/h]) -> level ~ 1/chi beyond chiRef (inverse-distance law, as the
  // Web Audio 'inverse' model) and a low-pass whose cutoff falls with chi (duller = farther). The
  // reverb send is constant, so the direct-to-reverberant ratio also falls as 1/chi.
  const DIST_CUE = { chiRef: 500, fcRef: 9000, fcMin: 700, slope: 0.75, reverbSend: 0.25 };
  function distanceCue(chi) {
    const c = Math.max(chi, DIST_CUE.chiRef);
    return {
      gain: DIST_CUE.chiRef / c,
      cutoffHz: Math.max(DIST_CUE.fcMin, DIST_CUE.fcRef * Math.pow(DIST_CUE.chiRef / c, DIST_CUE.slope)),
      reverbSend: DIST_CUE.reverbSend,
    };
  }
  /** The cluster of the paper's sky demo (sky.html#demo=cluster) and of its Sky Explorer screenshot: the most massive
   *  halo with DEMO_HALO_THETA_DEG[0] < theta < [1], i.e. within 50 deg of the equator, where the flat map stretches it
   *  sideways by at most 1/sin(40 deg) = 1.56. (The most massive of all lies near the north pole, stretched 3.8x.)
   *  H: halos.json (theta [deg], log_mass); the most massive overall if no halo is in the band, -1 if H is empty. */
  const DEMO_HALO_THETA_DEG = [40, 140];
  function demoHaloIndex(H) {
    let k = -1, all = -1;
    for (let i = 0; i < H.log_mass.length; i++) {
      if (all < 0 || H.log_mass[i] > H.log_mass[all]) all = i;
      if (H.theta[i] > DEMO_HALO_THETA_DEG[0] && H.theta[i] < DEMO_HALO_THETA_DEG[1] && (k < 0 || H.log_mass[i] > H.log_mass[k])) k = i;
    }
    return k >= 0 ? k : all;
  }
  /** Bell partials of the data halo sound, a parameterized auditory icon (free-free bar ratios), amplitudes and decay times [s]; the name EARCON predates the term. */
  const EARCON = { ratios: [1, 2.756, 5.404], amps: [1, 0.45, 0.2], decay: [0.22, 0.11, 0.06], attack: 0.004 };

  // ---------------------------------- cosmology ----------------------------------
  const C_OVER_H0 = 2997.92458;                      // Mpc/h
  const HALFDOME = { h: 0.6774, Om: 0.3089, Ob: 0.0486, T_cmb_K: 2.7255, N_eff: 3.046 };
  function omegaRadiation(cosmo) {
    const T = cosmo.T_cmb_K || 2.7255, Neff = cosmo.N_eff === undefined ? 3.046 : cosmo.N_eff;
    const ogh2 = 2.4728e-5 * Math.pow(T / 2.7255, 4);                 // photons, Omega_gamma h^2
    return ogh2 * (1 + 0.22710731766 * Neff) / (cosmo.h * cosmo.h);
  }
  /** Comoving distance [Mpc/h] in flat LCDM (optionally with radiation). Simpson's rule in
   *  s = sqrt(a), where the integrand 2 s / sqrt(Om s^2 + Or + OL s^8) is smooth. */
  function comovingDistance(z, cosmo, radiation, n) {
    cosmo = cosmo || HALFDOME; n = n || 2048;
    const Or = radiation ? omegaRadiation(cosmo) : 0, Om = cosmo.Om, OL = 1 - Om - Or;
    const s0 = Math.sqrt(1 / (1 + z)), s1 = 1, hh = (s1 - s0) / n;
    const g = (s) => 2 * s / Math.sqrt(Om * s * s + Or + OL * Math.pow(s, 8));
    let sum = g(s0) + g(s1);
    for (let k = 1; k < n; k++) sum += (k % 2 ? 4 : 2) * g(s0 + k * hh);
    return C_OVER_H0 * sum * hh / 3;
  }

  // ---------------------------------- misc ----------------------------------
  /** Deterministic PRNG (mulberry32), shared with the sonifier (sonify_core.js). */
  const mulberry32 = SonifyCore.mulberry32;
  /** Seeded stereo reverb impulse response: decaying noise with T60 `t60` seconds. */
  function reverbImpulse(sampleRate, seconds, t60, seed) {
    const n = Math.max(1, Math.round(sampleRate * seconds)), rnd = mulberry32(seed || 1);
    const k = Math.log(1000) / (t60 * sampleRate), chans = [new Float32Array(n), new Float32Array(n)];
    for (let i = 0; i < n; i++) {
      const env = Math.exp(-k * i);
      chans[0][i] = (2 * rnd() - 1) * env; chans[1][i] = (2 * rnd() - 1) * env;
    }
    for (const c of chans) {                          // unit energy per channel
      let e = 0; for (let i = 0; i < n; i++) e += c[i] * c[i];
      const norm = 1 / Math.sqrt(e);
      for (let i = 0; i < n; i++) c[i] *= norm;
    }
    return chans;
  }
  /** Gain that brings a user clip to targetRms (RMS over samples above a -50 dBFS gate), capped
   *  so that the gain is <= maxGain and gain * peak <= peakCeil (artistic halo sounds). */
  function clipNormGain(channels, targetRms, maxGain, peakCeil) {
    targetRms = targetRms || 0.1; maxGain = maxGain || 10; peakCeil = peakCeil || 0.8;
    let s = 0, n = 0, peak = 0;
    const gate = Math.pow(10, -50 / 20);
    for (const c of channels) for (let i = 0; i < c.length; i++) {
      const a = Math.abs(c[i]); if (a > peak) peak = a;
      if (a > gate) { s += c[i] * c[i]; n++; }
    }
    if (!n || peak <= 0) return 0;
    const rms = Math.sqrt(s / n);
    return Math.min(maxGain, targetRms / rms, peakCeil / peak);
  }

  function signed(v, dp) { return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(dp); }
  /** muK with a precision that suits the magnitude and, when given, the value quantization `step`
   *  (valueStep: no digit finer than one decade below the step, so a provisional 8-bit map is not
   *  printed with 16-bit precision). */
  function formatMicroK(v, step) {
    const a = Math.abs(v);
    let dp = a >= 100 ? 1 : a >= 10 ? 2 : 3;
    if (step > 0) dp = Math.min(dp, Math.max(0, Math.ceil(-Math.log10(step))));
    return signed(v, dp) + ' µK';
  }
  /** A dimensionless value (kappa): 3 decimals from 1, else 4, never finer than one decade below the step. */
  function formatPlain(v, step) {
    let dp = Math.abs(v) >= 1 ? 3 : 4;
    if (step > 0) dp = Math.min(dp, Math.max(0, Math.ceil(-Math.log10(step))));
    return signed(v, dp);
  }
  /** A voice sample's value as the readouts print it (voiceSample): muK, or a plain number for kappa. */
  function formatSampleValue(s) { return s.dimensionless ? formatPlain(s.uK, s.step) : formatMicroK(s.uK, s.step); }
  function formatSkyCoords(theta, phi) {
    return 'θ = ' + (theta / DEG).toFixed(2) + '°, φ = ' + (wrapPhi(phi) / DEG).toFixed(2) + '°';
  }

  // ======================================================================================
  // Display helpers (website phase 3): which display image to fetch, and the colour-bar legend. Display only:
  // nothing here reads the value maps or changes the sound.
  // ======================================================================================
  /** Display image tiers (sky_img.json display: lo 1024 px preview, md 2048 px, hi 4096 px). md serves the Globe,
   *  the Lightcone shell and the Sky Explorer whenever it is sharp enough: hi is fetched only when the flat map is
   *  shown so wide that md would be magnified by more than `magnification` device pixels per image pixel, the
   *  device-pixel ratio counted up to dprCap (the 3D views cap their renderers at 2 too). The whole-sky view follows
   *  the same rule: md on phones and on 1x and 1.5x desktops, hi on a 2x desktop (a 1440-px map is 2880 device px). */
  const DISPLAY_TIER = { magnification: 1.2, dprCap: 2 };
  /** 'md' or 'hi' for a view that shows the full map screenW CSS px wide at device-pixel ratio dpr. An index without
   *  the md tier (no display.md_width): 'hi'. */
  function displayTier(meta, screenW, dpr) {
    const mdW = meta && meta.display && meta.display.md_width;
    if (!mdW) return 'hi';
    const dev = screenW * Math.min(DISPLAY_TIER.dprCap, Math.max(1, dpr || 1));
    return dev > DISPLAY_TIER.magnification * mdW ? 'hi' : 'md';
  }
  /** The display image names of a map entry, {lo, md, hi, dark}: dark = the dark-centred overlay variant (when the
   *  entry has one and `dark` is asked for). md falls back to hi in an index without the md tier. null: no images. */
  function displayImages(entry, dark) {
    const d = (entry && entry.display) || {}, k = dark && d.hi_dk ? '_dk' : '';
    if (!d['hi' + k]) return null;
    const out = { lo: d['lo' + k] || d['hi' + k], md: d['md' + k] || d['hi' + k], hi: d['hi' + k], dark: !!k };
    // a diverging map with no dark-centred variant (the lensing maps, field_level.json): overlaid, the pages draw it with
    // its luminance inverted, so its centre is dark as in the variants (invertHex; legendRows gives the bar the same)
    if (dark && !k && d.mode === 'sym') out.invert = true;
    return out;
  }
  /** A colour with every channel inverted (1 - c), the luminance with it: an overlaid diverging map without a dark-centred
   *  variant is drawn so (displayImages invert). Hex in, hex out. */
  function invertHex(h) { return rgbHex(hexRGB(h).map((v) => 1 - v)); }
  /** Colour-bar stops (9 per map, low to high) of the display colour maps, sampled from export_sky_images.py's maps
   *  (planck and darkdiv are defined there, the others are matplotlib's). */
  const CMAP_STOPS = {
    planck: ['#0000ff', '#0054ff', '#00a7ff', '#42e1f5', '#ffecd6', '#ffc133', '#ff7e00', '#d53700', '#640000'],
    RdBu_r: ['#053061', '#2a71b2', '#6bacd1', '#c2ddec', '#f7f6f6', '#fbccb4', '#e48066', '#ba2832', '#67001f'],
    magma: ['#000004', '#1d1147', '#51127c', '#832681', '#b73779', '#e75263', '#fc8961', '#fec488', '#fcfdbf'],
    inferno: ['#000004', '#210c4a', '#57106e', '#8a226a', '#bc3754', '#e45a31', '#f98e09', '#f9cb35', '#fcffa4'],
    darkdiv: ['#4580ff', '#3460bf', '#22407f', '#11203f', '#010000', '#41130e', '#81271c', '#c13a2a', '#ff4c38'],
  };
  /** CSS linear-gradient (left = low) through evenly spaced colour stops. */
  function stopsGradient(s) {
    return 'linear-gradient(90deg, ' + s.map((c, i) => c + ' ' + +(100 * i / (s.length - 1)).toFixed(1) + '%').join(', ') + ')';
  }
  /** CSS linear-gradient (left = low) of a display colour map, or null if unknown. */
  function cmapGradient(cmap) {
    const s = CMAP_STOPS[cmap]; return s ? stopsGradient(s) : null;
  }
  /** The component colours (site.css --cmb, --tsz, --cib, --ksz, --tot; the Lensing panel's --cmbunl, --lens for d and
   *  r(alpha), --kappa), for the canvases: colour means data, so an overlaid map is drawn in its component's colour. */
  const COMP_HEX = { dT_cmblens: '#4a9eff', dT_tsz: '#ff9f43', dT_cib: '#2ed573', dT_ksz: '#ff6fb7', T_tot: '#c9ced9',
    dT_cmbunl: '#f2e35b', lens_d: '#7fe0ff', lens_r: '#7fe0ff', kappa: '#b48cff' };
  const hexRGB = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const rgbHex = (c) => '#' + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
  const lum = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
  /** The canvas 'luminosity' blend of two opaque colours (W3C Compositing and Blending, non-separable modes:
   *  SetLum(backdrop, Lum(source)) with ClipColor): the hue and chroma of `backdrop`, the luminance of `source`. The
   *  pages tint an overlaid map by filling its component colour and drawing the map over it with
   *  globalCompositeOperation 'luminosity'; this gives the colour bar the same colours. Hex in, hex out. */
  function blendLuminosity(backdrop, source) {
    const b = hexRGB(backdrop), l = lum(hexRGB(source)), d = l - lum(b);
    let c = b.map((v) => v + d);
    const L = lum(c), n = Math.min(...c), x = Math.max(...c);
    if (n < 0) c = c.map((v) => L + (v - L) * L / (L - n));
    if (x > 1) c = c.map((v) => L + (v - L) * (1 - L) / (x - L));
    return rgbHex(c);
  }
  /** A colour-bar end in muK: 3 significant digits at most (0 dp from 100, 1 dp from 1), signed on a diverging axis. */
  function legendNumber(v, signedAxis) {
    const a = Math.abs(v), s = a.toFixed(a >= 100 ? 0 : a >= 1 ? 1 : 2);
    if (Number(s) === 0) return '0';
    return (v < 0 ? '−' : signedAxis ? '+' : '') + s;
  }
  /** The tSZ sign at a band as the legend states it under the tSZ (or a Total holding it): an arrow, the word and
   *  what it means for the sound. null when unknown. */
  function tszSign(meta, band) {
    const pol = tszPolarity(meta, band);
    return pol === 'decrement' ? { pol, arrow: '↓', text: 'decrement: clusters sound lower' }
      : pol === 'increment' ? { pol, arrow: '↑', text: 'increment: clusters sound higher' }
        : pol === 'null' ? { pol, arrow: '≈', text: 'near its null: clusters nearly silent' } : null;
  }
  /** The colour-bar legend of the displayed maps, one row per active component in voice order: its name and band,
   *  the quantity shown (|ΔT| for the tSZ image), the colour map drawn and its stops, the display range in muK from
   *  sky_img.json (display.range_uK) and the words for its ends (cold to hot; weak to strong for |ΔT|). One map: its
   *  classic colour map. Overlaid (2 or more): the dark-centred variant where there is one, drawn in the component's
   *  colour (tint, see blendLuminosity), as the pages draw them. sign: the tSZ sign at this band (the tSZ, and a
   *  Total holding it), which the pages show on a line of its own. text: the colour bar as one sentence (its accessible
   *  name). */
  function legendRows(meta, comps, band) {
    const multi = comps.length >= 2;
    return VOICE_ORDER.filter((c) => comps.indexOf(c) >= 0).map((c) => {
      const e = findMap(meta, c, band); if (!e || !e.display) return null;
      const d = e.display, img = displayImages(e, multi), cmap = img && img.dark ? 'darkdiv' : d.cmap;
      const tint = multi ? COMP_HEX[c] : null, src0 = CMAP_STOPS[cmap], src = src0 && img && img.invert ? src0.map(invertHex) : src0;
      const stops = src ? (tint ? src.map((x) => blendLuminosity(tint, x)) : src.slice()) : null;
      const rng = d.range_uK || [e.vmin, e.vmax], sym = d.mode === 'sym', mag = d.mode === 'mag', dl = isDimensionless(e);
      const name = VOICE_LABELS[c] + (e.band != null ? ' ' + e.band + ' GHz' : ''), quantity = mag ? '|ΔT|' : dl ? '' : 'ΔT';
      const lo = legendNumber(rng[0], sym), hi = legendNumber(rng[1], sym), unit = dl ? '' : ' µK';
      const ends = mag ? ['weak', 'strong'] : dl ? ['low', 'high'] : ['cold', 'hot'];
      const withTsz = c === 'dT_tsz' || (c === 'T_tot' && totalParts(meta).indexOf('dT_tsz') >= 0);
      const sg = withTsz && e.band != null ? tszSign(meta, e.band) : null;
      const sign = sg ? Object.assign({}, sg, { text: (c === 'T_tot' ? 'tSZ ' : '') + sg.text }) : null;
      // the residual r(alpha): its image is the nearest computed step's (lensEntries), said under its bar
      const caption = d.step === undefined ? null : d.exact ? 'image: the computed step λ = ' + lensStepText(d.step)
        : 'image: the nearest computed step, λ = ' + lensStepText(d.step) + '; the sound is interpolated';
      const row = { comp: c, name, band: e.band != null ? String(e.band) : null, quantity, cmap, tint, stops,
        gradient: stops ? stopsGradient(stops) : null, lo, hi, ends, sign, unit, caption,
        text: name + (quantity ? ' ' + quantity : '') + ': ' + lo + unit + ' (' + ends[0] + ') to ' + hi + unit + ' (' + ends[1] + ')' +
          (dl ? ', dimensionless' : '') + (tint ? ', in its component colour' + (img && img.invert ? ', dark centre' : '') : '') +
          (caption ? '; ' + caption : '') };
      if (img && img.invert) row.inverted = true;
      return row;
    }).filter(Boolean);
  }

  /** The legend's HTML (the pages insert it into #legend): a colour-bar row per legendRows row, named by its
   *  sentence (role img); the tSZ sign on a line under its row; a line on the colours when maps are overlaid; the
   *  cluster marker. The band's unit is a span (legend__unit) that a narrow phone hides, so the band itself is never
   *  cut. o = {clusters: the marker's caption, or '' for none; icon: 'ring' (default) or 'dot'; dim: the Lightcone's
   *  dimmed shell}. */
  function legendHTML(rows, o) {
    o = o || {};
    let h = '';
    for (const r of rows) {
      h += '<div class="legend__row" role="img" aria-label="' + r.text + (o.dim ? ', shown dimmed' : '') + '">' +
        '<span class="legend__name" style="color:var(--' + CSS_VAR[r.comp] + ')">' + VOICE_LABELS[r.comp] +
        (r.band ? ' ' + r.band + '<span class="legend__unit"> GHz</span>' : '') +
        (o.dim ? '<span class="legend__dim"> (dim)</span>' : '') + '</span>' +
        '<span class="legend__q">' + r.quantity + '</span><span class="legend__lo">' + r.lo + '</span>' +
        '<span class="legend__bar' + (o.dim ? ' legend__bar--dim' : '') + '" style="background:' + r.gradient + '"></span>' +
        '<span class="legend__hi">' + r.hi + (r.unit === undefined ? ' µK' : r.unit) + '</span></div>';
      if (r.sign) h += '<div class="legend__row legend__row--sign">' + r.sign.arrow + ' ' + r.sign.text + '</div>';
      if (r.caption) h += '<div class="legend__row legend__row--note">' + r.caption + '</div>';
    }
    if (rows.some((r) => r.tint)) h += '<div class="legend__row legend__row--note">overlaid: colour = component, brighter = stronger</div>';
    if (o.clusters) {
      h += '<div class="legend__row legend__row--note"><span class="' + (o.icon === 'dot' ? 'dot-ico' : 'ring-ico') +
        '" aria-hidden="true"></span>' + o.clusters + '</div>';
    }
    return h;
  }
  const SCALE_BADGE = { component: 'per component', common: 'common µK' };
  /** The Sound settings summary of the sky views: a badge for every setting that differs from its default (the
   *  scale, Solo, Mute, Ref tone, Equal loudness off, the artistic halo sound, Vol, the sweep speed). One shows in full;
   *  with several, the first and a count ('+2'), so the toolbar keeps one row, and the others in words for screen
   *  readers; the title lists them all. n, the number of settings changed, is what the sky views' summary shows instead
   *  of the words where they would wrap the toolbar ('Sound settings 2': #moreCount, sky.css). s = {scaleMode (omit: no
   *  scale setting), noise (omit: no noise setting), solo, mute (Sets of components), ref, eq, artistic, vol, vol0, sweep
   *  and sweep0 (deg/s; omit: no sweep)}. Returns {html, title, n}. */
  function settingsSummary(s) {
    const b = [], names = (set) => VOICE_ORDER.filter((c) => set.has(c)).map((c) => VOICE_LABELS[c]).join(', ');
    if (s.scaleMode && s.scaleMode !== DEFAULT_SCALE_MODE) b.push({ t: SCALE_BADGE[s.scaleMode], full: 'Scale: ' + SCALE_LABELS[s.scaleMode] });
    if (s.mapNoise && s.mapNoise !== SonifyCore.DEFAULT_NOISE && SonifyCore.NOISE[s.mapNoise]) {
      b.push({ t: 'noise ' + SonifyCore.NOISE[s.mapNoise].label.toLowerCase(), full: 'Map noise: ' + SonifyCore.NOISE[s.mapNoise].label });
    }
    if (s.solo && s.solo.size) b.push({ t: 'Solo ' + names(s.solo) });
    if (s.mute && s.mute.size) b.push({ t: 'Mute ' + names(s.mute) });
    if (s.ref) b.push({ t: 'Ref tone' });
    if (s.eq === false) b.push({ t: 'Eq. loudness off' });
    if (s.artistic) b.push({ t: 'artistic', cls: 'badge--artistic' });
    if (s.vol !== undefined && Number(s.vol) !== Number(s.vol0)) b.push({ t: 'Vol ' + s.vol });
    if (s.sweep !== undefined && Number(s.sweep) !== Number(s.sweep0)) b.push({ t: 'Sweep ' + s.sweep + '°/s', full: 'Sweep speed: ' + s.sweep + '°/s' });
    const badge = (x) => '<span class="badge' + (x.cls ? ' ' + x.cls : '') + '"' + (x.full ? ' title="' + x.full + '"' : '') + '>' + x.t + '</span>';
    const words = (x) => x.full || x.t, rest = b.slice(1).map(words).join(', ');
    const html = !b.length ? '' : b.length === 1 ? badge(b[0]) : badge(b[0]) +
      '<span class="badge" aria-hidden="true" title="Also: ' + rest + '">+' + (b.length - 1) + '</span><span class="sr-only">, also ' + rest + '</span>';
    return { html, n: b.length, title: b.length ? 'Changed from the defaults: ' + b.map(words).join(', ') : '' };
  }

  // ======================================================================================
  // UI text shared by the sky views (pure string builders; the pages insert them as HTML)
  // ======================================================================================
  function fmtHz(f) { return f >= 1000 ? (f / 1000).toFixed(2) + ' kHz' : Math.round(f) + ' Hz'; }
  function unsignedMicroK(v) { return formatMicroK(Math.abs(v)).slice(1); }
  const CSS_VAR = { dT_cmblens: 'cmb', dT_tsz: 'tsz', dT_cib: 'cib', dT_ksz: 'ksz', T_tot: 'tot', dT_cmbunl: 'cmbunl', lens_d: 'lens', lens_r: 'lens', kappa: 'kappa' };

  function esc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  /** Provisional entries among the active voices whose values are only APPROXIMATE (e.g. the
   *  provisional CIB bands: one 143 GHz pattern rescaled, identical structure in every band). */
  function approximateEntries(meta, comps, band) {
    if (!meta.provisional) return [];
    return VOICE_ORDER.filter((c) => comps.indexOf(c) >= 0).map((c) => findMap(meta, c, band))
      .filter((e) => e && /^APPROXIMATE/i.test(e.provisional_method || ''));
  }

  /** One-line statement of the audio mapping, the scale mode and the tSZ polarity at the current
   *  band. s = {meta, band, comps, scaleMode, mapNoise (optional: the Map noise)}. opt (optional): {scale: false} leaves out the scale sentence,
   *  {provisional: false} the PROVISIONAL warning (the Sound key states both on its own). */
  function noteHTML(s, opt) {
    opt = opt || {};
    const mode = SCALE_MODES.indexOf(s.scaleMode) >= 0 ? s.scaleMode : DEFAULT_SCALE_MODE;
    const parts = ['<b>Audio:</b> pitch = signed ΔT (hot = high) ' +
      (mode === 'map' ? 'relative to the empty sky' : 'relative to 0 µK') + ', each component in its own register; ' +
      'loudness = |ΔT − empty sky| / σ'];
    if (s.scaleMode && opt.scale !== false) {
      const noisy = mode === 'map' && !!s.meta && pixelNoise(s.meta, s.band, s.mapNoise) > 0;
      parts.push(mode === 'map'
        ? 'scale: <b>scaled per map</b> (each component and band uses its full register and its own σ' +
          (noisy ? ', with the map noise' : '') + ': levels are not comparable across bands; use a physical scale for that)'
        : mode === 'component'
          ? 'scale: <b>physical per component</b> (one µK scale per component, set by its loudest band: weak bands are quiet and nearly flat)'
          : 'scale: <b>common µK</b> (physical: weak components are quiet and nearly flat)');
    }
    const tsz = s.comps.indexOf('dT_tsz') >= 0, tot = s.comps.indexOf('T_tot') >= 0 && totalParts(s.meta).indexOf('dT_tsz') >= 0;
    if (tsz || tot) {
      const pol = tszPolarity(s.meta, s.band);
      const said = pol === 'decrement' ? 'a <b>decrement</b>: clusters sound <b>lower</b>'
        : pol === 'increment' ? 'an <b>increment</b>: clusters sound <b>higher</b>'
          : pol === 'null' ? 'near its <b>null</b>: clusters nearly silent' : 'of unknown sign';
      parts.push('tSZ at ' + s.band + ' GHz is ' + said + (mode === 'map' ? ' than the empty sky' : '') +
        (tsz ? ' (the tSZ image shows |ΔT|)' : ''));
    }
    if (s.meta.provisional && opt.provisional !== false) {
      const approx = approximateEntries(s.meta, s.comps, s.band);
      parts.push('<span class="warn">sky values are PROVISIONAL (from the 8-bit 21′ v1 maps; readouts rounded to their ' +
        'level spacing)' + approx.map((e) => '; ' + COMP_LABELS[e.component] + ' at ' + e.band + ' GHz is APPROXIMATE: ' +
        'another band’s spatial pattern rescaled, so its structure is identical in every band by construction').join('') +
        '</span>');
    }
    return parts.join(' &middot; ');
  }
  const SCALE_SHORT = { map: 'scaled per map', component: 'physical per component', common: 'common µK' };
  /** The short audio note above the toolbar (a line or two, so that the map does not move when the band changes):
   *  the mapping in plain words, the scale by its name in Sound settings (the default 'scaled per map' with the plain
   *  statement that its levels do not compare between maps: rescaled levels are labelled on screen, not only in the
   *  Sound key) and, with the tSZ (or a Total holding it) on, the tSZ sign at this band. The full statement (noteHTML)
   *  opens the Sound key. s = {meta, band, comps, scaleMode}. */
  const MAP_SCALE_CAVEAT = 'levels not comparable between maps';
  function noteShortHTML(s) {
    const mode = SCALE_MODES.indexOf(s.scaleMode) >= 0 ? s.scaleMode : DEFAULT_SCALE_MODE;
    const parts = ['<b>Audio:</b> hotter = higher pitch' + (mode === 'map' ? '' : ' (0 µK at the centre)') +
      ', farther from the empty sky = louder', 'scale: <b>' + SCALE_SHORT[mode] + '</b>' +
      (mode === 'map' ? ' (' + MAP_SCALE_CAVEAT + ')' : '')];
    const tsz = s.comps.indexOf('dT_tsz') >= 0, tot = s.comps.indexOf('T_tot') >= 0 && totalParts(s.meta).indexOf('dT_tsz') >= 0;
    if (tsz || tot) {
      const pol = tszPolarity(s.meta, s.band);
      parts.push('tSZ at ' + s.band + ' GHz: ' + (pol === 'decrement' ? 'a <b>decrement</b>, clusters sound <b>lower</b>'
        : pol === 'increment' ? 'an <b>increment</b>, clusters sound <b>higher</b>'
          : pol === 'null' ? 'near its <b>null</b>, clusters nearly silent' : 'of unknown sign'));
    }
    if (s.meta.provisional) parts.push('<span class="warn">sky values are PROVISIONAL (see the Sound key)</span>');
    return parts.join(' &middot; ');
  }

  /** The Sound key's noise clause (scale mode 'map'); the levels, the nearest-band mapping and the quadrature are on
   *  How it works (#map-noise), linked. s = {mapNoise}; '' for a view without a noise setting (mapNoise omitted). */
  function noiseKeyText(s) {
    if (!s.mapNoise) return '';
    const N = SonifyCore.NOISE[s.mapNoise];
    if (!N || !N.w) return 'Map noise: <b>Off</b> (noise-free maps).';
    return 'Map noise: <b>' + N.label + '</b> (nominal, never added to the sound; <a class="inline" href="about.html#map-noise">details</a>).';
  }
  /** A register's Hz range, the unit once when both ends share it ('311–554 Hz', '1.40–2.49 kHz'). */
  function fmtHzRange(a, b) {
    const lo = fmtHz(a), hi = fmtHz(b), u = (t) => t.replace(/^[\d.]+ /, '');
    return u(lo) === u(hi) ? lo.replace(/ \S+$/, '') + '–' + hi : lo + '–' + hi;
  }
  /** The Sound key's Lensing paragraph, for the Lensing panel's voices that are on (comps): how each is scored, the knob
   *  (lens = {alpha, db: lensResidualDb or null}), the computed steps, kappa's scale and register. '' when none is on. */
  function lensKeyHTML(comps, lens, twin) {
    const on = (c) => comps.indexOf(c) >= 0, l = lens || {}, a = l.alpha || 0, p = [];
    if (!LENS_COMPS.some(on)) return '';
    if (on('dT_cmbunl')) {
      p.push('The unlensed CMB is the ' + (twin ? 'surrogate’s ' : '') + 'lensed CMB minus d at the pixel, scored on the ' + (twin ? 'original ' : '') +
        'lensed CMB’s pitch range and σ, so lensed and unlensed compare per µK.');
    }
    if (on('lens_d') || on('lens_r')) {
      p.push('d and R(λ) are scored on ' + (twin ? 'the original ' : '') + 'd’s pitch range and σ (λ = 0) whatever the knob, so the residual’s level ' +
        'falls by its rms re d: the delensing efficiency.');
    }
    if (on('lens_r')) {
      p.push('R(λ) is interpolated between the computed steps λ = 0, 0.5 and 1 (the quadratic through them, pixel by pixel); now λ = ' +
        lensStepText(a) + (isLensNode(a) ? ', a computed step' : '') + (l.db !== null && l.db !== undefined && isFinite(l.db) ? ', rms ' + dbText(l.db) + ' re d' : '') +
        '. Its image and its rain are those of the nearest computed step, λ = ' + lensStepText(nearestLensNode(a).alpha) + '.');
    }
    if (on('kappa')) p.push('κ is dimensionless, on its own map’s scale in every scale mode. It shares the tSZ register (the same angular scale), so the two are not on together.');
    if (on('lens_d') || on('lens_r') || on('kappa')) p.push((on('kappa') ? 'd, R(λ) and κ' : 'd and R(λ)') + ' are observed in no band: no map noise.');
    return '<h3>Lensing</h3><p>' + p.join(' ') + '</p>';
  }
  /** The 'Sound key' panel. s = {meta, band, comps, scales (scaleTable), scaleMode, mapNoise, ref, eq,
   *  artistic, pickPx, pickMode: 'angle' | 'screen', scanPx, controlRate, stagger, maxLagS,
   *  view: 'map' | 'globe' | 'lightcone', note: true to open with the audio mapping and the tSZ sign (noteHTML),
   *  which the pages' short note leaves out; world: 'twin' on the twin sky (meta: twinMeta, scales: twinScaleTable),
   *  with twinHalos: whether its clusters sound; sweepDeg: the sweep speed (deg/s; the views with a sweep); rain: {radius
   *  [rad], px} while Rain is on; lens: {alpha, db} with the Lensing panel's voices (lensKeyHTML)}. Each fact is said once, in short sentences: the mapping, the scale with the
   *  Map noise, the numbers and how pitch and loudness follow them fill the panel's first screen on a 1440 x 900 desktop
   *  (one voice); Clusters, Scan and Coordinates follow below the 'more below' cue (sky.css .key--more). The derivations
   *  (the noise in quadrature, the halo formulas) are on How it works (the noise clause links it). */
  function keyHTML(s) {
    const mode = SCALE_MODES.indexOf(s.scaleMode) >= 0 ? s.scaleMode : DEFAULT_SCALE_MODE;
    const comps = VOICE_ORDER.filter((c) => s.comps.indexOf(c) >= 0), twin = s.world === 'twin';
    const sigmaFrom = twin && mode === 'map' ? 'the original map' : SIGMA_FROM[mode];
    const rows = comps.map((c) => {
      const e = findMap(s.meta, c, s.band), sc = s.scales[c], r = registerRange(c), dl = isDimensionless(e);
      const fu = (v) => (dl ? formatPlain(Math.abs(v)).slice(1) : unsignedMicroK(v));   // kappa: a number, not muK
      return '<tr><td><b style="color:var(--' + CSS_VAR[c] + ')">' + VOICE_LABELS[c] + '</b>' +
        (e && e.band != null ? ' ' + e.band : '') + '</td>' +
        '<td>' + fmtHzRange(r[0], r[1]) + '<br>' + TIMBRES[c].name + '</td>' +
        '<td>1 semitone = ' + fu(sc.pitchScale / HALF_RANGE_ST) + '<br>centre = ' +
        (mode === 'map' ? 'empty sky' : dl ? '0' : '0 µK') + '</td>' +
        '<td>empty = ' + (e ? (dl ? formatPlain(e.median_uK) : formatMicroK(e.median_uK)) : '?') + '<br>full at ' + K_SIGMA + 'σ = ' + fu(K_SIGMA * sc.sigmaRef) +
        '<br>σ = ' + fu(sc.sigmaRef) + ' (' + (sc.sigmaFrom || sigmaFrom) + (sc.sigmaNoise > 0 ? ' + noise' : '') + ')</td></tr>';
    }).join('');
    const nz = mode === 'map' ? noiseKeyText(s) : '', noisy = mode === 'map' && !!s.meta && pixelNoise(s.meta, s.band, s.mapNoise) > 0;
    const pitchRef = mode === 'map' ? 'the map’s largest |ΔT − empty| (its stored 0.05–99.95 percentile range' + (noisy ? ', with the noise' : '') + ')'
      : mode === 'component' ? 'the largest |ΔT| of that component over all bands' : 'the largest |ΔT| of any map';
    let h = '<h2>Sound key</h2>' + (s.note ? '<p>' + noteHTML(s, { scale: false, provisional: false }) + '</p>' : '') +
      '<p>Scale: <b>' + SCALE_LABELS[mode] + '</b>. ' +
      (mode === 'map' ? (noisy ? 'Each voice is scaled to its own map plus the map noise, so a map far below the noise is quiet. '
        : 'Each voice is scaled to its own map, so every voice uses its full register. ') +
        'Levels and pitch steps are not comparable across bands or components.'
        : mode === 'component' ? 'Within a component, bands share one µK scale (the band dependence is physical); each ' +
          'component is normalized to its loudest band.'
          : 'One µK scale for every map: physical, so weak components are quiet and nearly flat.') + (nz ? ' ' + nz : '') + '</p>' +
      (twin ? '<p>Sky: <b>Surrogate</b>, the same power spectra and cross-spectra as the original sky with random phases. ' +
        (mode === 'map' ? 'Each voice keeps the original map’s pitch range and σ' + (noisy ? ' (and the same noise)' : '') +
          ', centred on the surrogate’s own empty sky' : 'The µK scales are the original sky’s') +
        ', so pitch and loudness per µK are the same on both skies.' +
        (comps.indexOf('T_tot') >= 0 ? ' The Total is the sum of the surrogate parts at the point.' : '') + '</p>' : '') +
      '<table><tr><th>voice</th><th>register &middot; timbre</th><th>pitch</th><th>loudness</th></tr>' + rows + '</table>' +
      '<p>Pitch is linear in ΔT, ±' + HALF_RANGE_ST + ' semitones at ± ' + pitchRef + '; loudness is linear in |ΔT − empty|, ' +
      'full at ' + K_SIGMA + 'σ; “empty” is the map median. Registers do not overlap (CMB lowest, CIB highest). Click notes ' +
      'start ' + Math.round(s.stagger * 1000) + ' ms apart in register order.' +
      (s.ref ? ' The reference tone (a sine at the register centre: ' + (mode === 'map' ? 'the empty-sky level' : '0 µK') +
        ') plays just before each note.' : '') +
      (s.eq ? ' Equal loudness (ISO 226, 60 phon) is ON for the voices and the clusters (approximate: listener and ' +
        'device dependent).' : ' Equal loudness is OFF.') + '</p>';
    h += lensKeyHTML(comps, s.lens, twin);
    const lo = massToFreq(HALO_PITCH.topLogM), hi = massToFreq(HALO_PITCH.anchorLogM);
    const screenPick = s.pickMode === 'screen' || s.view === 'globe' || s.view === 'lightcone';
    const pickText = screenPick
      ? 'A click picks the visible marker nearest to the click on screen (within ' + s.pickPx + ' CSS pixels)'
      : 'A click picks the nearest cluster within ' + s.pickPx + ' screen pixels';
    h += '<h3>Clusters</h3><p>' + (twin ? (s.twinHalos ? 'On the surrogate you hear the original sky’s clusters (<b>Hear clusters</b> is on). '
      : 'On the surrogate they are silent unless <b>Hear clusters</b> is on: the catalogue belongs to the original sky. ') : '') +
      (s.artistic ? '<b>Artistic</b> sound (decorative; pitch still follows mass). ' : '') +
      'Heavier = lower: −3 semitones per 0.1 dex (' + fmtHz(hi) + ' at 10<sup>14.7</sup> to ' + fmtHz(lo) + ' at 10<sup>' +
      HALO_PITCH.topLogM + '</sup> M⊙/h, M₂₀₀c). Farther = quieter (∝ 1/χ beyond ' + DIST_CUE.chiRef +
      ' Mpc/h), duller and more reverberant. ' +
      (s.eq && !s.artistic ? 'With equal loudness ON, lighter (higher) clusters are attenuated by the 60-phon contour ' +
        '(up to ' + Math.abs(20 * Math.log10(haloLoudnessGain(hi))).toFixed(1) + ' dB at ' + fmtHz(hi) + '), so mass does not ' +
        'change the distance cue. ' : '');
    if (s.view === 'lightcone') {
      h += 'Here the level follows your actual distance (HRTF panner, inverse model), so it changes as you fly. ' +
        pickText + '; hidden clusters are silent.</p>';
    } else {
      h += pickText + (s.view === 'globe' ? '; hidden clusters are silent; sounds come from the clicked direction (HRTF).'
        : '; hidden clusters (Clusters off) are silent.') +
        (s.scanPx ? ' A scan rings each cluster the ear passes.' : '') + '</p>';
    }
    if (s.scanPx) {
      h += '<h3>Scan</h3><p>The ear glides along your drag (or arrow-key) path at ' + s.scanPx * s.controlRate +
        ' screen px/s, a sample every ' + s.scanPx + ' px (a fixed angle at this zoom) every ' + Math.round(1000 / s.controlRate) +
        ' ms; a faster drag lags up to ' + s.maxLagS.toFixed(1) + ' s, then skips ahead.' +
        (s.sweepDeg ? ' <b>Sweep</b> moves the ear east along the great circle through it at ' + s.sweepDeg + '°/s (Sound settings), once ' +
          'round (' + Math.round(360 / s.sweepDeg) + ' s); pressing Sweep again, a click or a scan stops it.' : '') + '</p>';
    }
    if (s.rain) {
      h += '<h3>Rain</h3><p>Each local extremum of a voice’s map beyond ' + RAIN.threshold + 'σ (h = (ΔT − median) / σ of the ' +
        'unclipped, noise-free map' + (twin ? ', here the surrogate’s' : '') + ') that the ear’s path passes within ' + arcminText(s.rain.radius) +
        ' (' + s.rain.px + ' screen px at this zoom' + (s.view === 'globe' ? ', at the globe’s centre' : '') + ') plays one grain, once per ' +
        'pass: in the voice’s timbre, ' + GRAIN.st + ' semitones above its register centre for a hot extremum, ' + GRAIN.st + ' below for ' +
        'a cold one. Its level follows |h| on the voice’s σ: 6 dB below a full-scale voice at 3σ, +3 dB per doubling, full scale ' +
        'from 12σ. ' + Math.round(GRAIN.attack * 1000) + ' ms attack, ' + Math.round(GRAIN.decay * 1000) + ' ms decay, ' + Math.round(GRAIN.dur * 1000) +
        ' ms long; grains at one place start together. At most ' + RAIN.maxPerS + ' per second per voice: the largest |h| kept.</p>';
    }
    if (s.strike) h += strikeKeyHTML({ mode: s.strike.mode, comps: s.comps, band: s.band, stagger: s.stagger });
    const cmb = findMap(s.meta, 'dT_cmblens', null) || {};
    h += '<h3>Coordinates and data</h3><p>Simulation HEALPix (θ, φ), not Galactic: ' +
      (s.view === 'map' ? 'θ = 0 at the top, φ increases to the right (the mirror of the astronomical convention). '
        : s.view === 'globe' ? 'θ = 0 (north) is up (+y); seen from outside, φ increases to the right. '
          : 'seen from inside, the sky is the mirror image of the globe view, as the sky seen from Earth is. ') +
      'Values come from 16-bit equal-area HEALPix maps (NSIDE ' + s.meta.value_maps.nside + ', ' +
      (healpixResolution(s.meta.value_maps.nside) / DEG * 60).toFixed(1) + '′ pixels, ℓ ≤ ' + cmb.ell_max +
      ', no smoothing): a point takes its pixel’s mean ΔT (no interpolation), so equal skies sound alike at every latitude' +
      (s.meta.provisional ? ' once the full render replaces the provisional maps.' : '.');
    if (s.meta.provisional) {
      h += ' <span class="warn">PROVISIONAL maps (the 8-bit 21′ v1 maps averaged onto these pixels, so no detail ' +
        'finer than 21′; the v1 cells narrow towards the poles, so the polar sky still keeps more small-scale ' +
        'variance, the CIB most; readouts are rounded to their level spacing):</span></p><ul>' + comps.map((c) => {
        const e = findMap(s.meta, c, s.band); if (!e) return '';
        return '<li>' + COMP_LABELS[c] + (e.band != null ? ' ' + e.band + ' GHz' : '') + ': ' + esc(e.provisional_method || 'provisional') +
          ' (level spacing ≈ ' + unsignedMicroK(valueStep(e)) + ')</li>';
      }).join('') + '</ul>';
    } else h += '</p>';
    return h;
  }

  return {
    VERSION, DEG, TWO_PI,
    // PNG / value maps (HEALPix RING)
    parsePNG, unfilter, paeth, decodePNGGray, inflateStream, u16ToMicroK, microKToU16, makeValueMap,
    sampleMap, mapStats, createMapStore, checkValueLayout, valueMapResolution,
    COMPLEMENT_RULE, complementCodes, makeSumMap, sampleSum,
    ang2pixRing, loc2pixRing, pix2angRing, healpixResolution,
    // geometry
    wrapPhi, imgFracToSky, skyToImgFrac, skyToVec, vecToSky, uvToSky, skyToUV, angDist, slerpSky, stepOnSphere,
    // halos
    haloIndex, pickHalo, pickRadiusAngle, MASS_BIN_EDGES, massBin,
    // scan and sweep
    ScanPath, SweepPath, SWEEP_SPEEDS_DEG, DEFAULT_SWEEP_DEG, eastUnit,
    // mappings
    REGISTER_BASE_HZ, REGISTER_STEP_ST, HALF_RANGE_ST, REGISTER_SLOT, VOICE_ORDER, COMP_LABELS, VOICE_LABELS, K_SIGMA,
    registerCentre, registerRange, pitchSemitones, voiceFreq, voiceAmp, TIMBRES, timbreRmsScale,
    SCALE_MODES, DEFAULT_SCALE_MODE, SCALE_LABELS, componentScales, voiceScales, scaleTable, voiceSample, valueStep,
    NOISE_TAIL_Z, DEFAULT_NOISE, NOISE_MODES, pixelNoise, isDimensionless,
    isFreqIndep, findMap, bandList, bandGroup, tszPolarity, totalParts, toggleComponent, totalTitle,
    // the surrogate sky (Sky: Original | Surrogate; the world ids 'real' and 'twin')
    SKY_WORLDS, DEFAULT_SKY_WORLD, SKY_WORLD_NAMES, skyWorldName, SKY_HASH_SURROGATE, SKY_HASH_ALIASES, twinMeta, twinVoiceScales, twinScaleTable, skyWorldFromHash, hashWithSkyWorld,
    // the sky rain (Rain)
    RAIN, GRAIN, findPeakCatalogue, peakSigma, decodePeaks, peakIndex, peaksNearArc, createPeakStore, createRateCap,
    createRainTracker, grainParams, arcminText, rainStatus,
    // lensing (the Lensing panel and its delensing knob)
    LENS_VOICES, LENS_COMPS, LENS_NODES, ALPHA_STEP, DEFAULT_ALPHA, T_UNL_RULE, lagrangeWeights, nearestLensNode, isLensNode,
    lensStepText, lensIndexComp, checkLensing, lensEntries, lensMeta, lensVoiceScales, lensScaleTable, createLensStore, lensGram,
    lensResidualDb, lensRainComp, dbText, lensKnobText, lensSummary, lensKeyHTML,
    // the Field tools (histogram sweeps)
    HIST_SWEEP, HIST_FIELDS, COND_SWEEPS, LMAX_SITE, CIB_RING, checkHist, histKey, findHist, histLevels, hash32, noiseNormal, selectKth, medianOf,
    histogramOf, noiseHist, histSweepPlan, histSweepSchedule, findCond, condOrder, condScales, condSweepPlan, condSweepSchedule,
    bandNoiseGain, histFieldFor, statText, histFieldName, histSweepText, histOpenText, TWIN_NOT_GAUSSIAN, condSweepText, fieldSweepSay,
    // the Field tools (the scale-split chord, Strike)
    CHORD, ringTable, discScan, discPixels, pixelReader, noiseMap, strikeNoiseMap, discMeans, scaleBands, chordSample, symEig3, invSqrtSym3,
    createChordCalibration, chordCalibrate, chordLevels, strikeVoices, strikeChord, strikeAt, pearson, envelopeCorrelations, strikeSource,
    strikeSay, strikeNote, strikeMapText, strikeKeyHTML,
    // the Field tools (the cluster stack)
    STACK, STACK_FIELDS, STACK_VOICE, STACK_LABELS, STACK_BANDED, STACK_NO_NOISE, STACK_MBINS, STACK_UNITS, STACK_POS_LABELS, STACK_CONTROL_HEX,
    STACK_PLOT, stackGroup, stackRange, checkStacks, stackKey, findStack, stackPositions, stackScale, stackSnr, stackNoiseSigma, stackNoiseProfile,
    stackSweepPlan, stackSweepSchedule, stackFieldFor, stackFieldName, errDecimals, pmText, snrText, pteText, stackBinText, stackMassText,
    stackInfoText, stackText, stackSay, niceTicks, stackSeries, stackPlotLayout, stackBinAt, stackPlotHTML, stackReadText, stackTableHTML,
    // the Field tools (guided tours)
    TOUR, TOUR_PRESET, TOUR_KINDS, TOURS, tourById, tourPreset, tourCirclePoint, tourArcSamples, tourHopSamples, tourSweepDur, tourPlan,
    tourNeeds, tourMenus, tourCaption, tourStepText, tourSay, tourFromHash, hashWithTour, tourDockSide, tourDockFit, tourStripSide, tourStripView, TourPath,
    ISO226, iso226SPL, equalLoudnessGain, EQ_PHON, EQ_REF_HZ, EQ_CAP_DB,
    HALO_PITCH, massToFreq, HALO_EQ_REF_HZ, haloLoudnessGain, DIST_CUE, distanceCue, EARCON, DEMO_HALO_THETA_DEG, demoHaloIndex,
    // cosmology
    C_OVER_H0, HALFDOME, omegaRadiation, comovingDistance,
    // misc
    mulberry32, reverbImpulse, clipNormGain, formatMicroK, formatPlain, formatSampleValue, formatSkyCoords,
    // display (image tiers, colour-bar legend)
    DISPLAY_TIER, displayTier, displayImages, invertHex, CMAP_STOPS, cmapGradient, COMP_HEX, blendLuminosity, legendNumber, tszSign, legendRows,
    legendHTML, settingsSummary,
    // UI text
    fmtHz, CSS_VAR, noteHTML, noteShortHTML, keyHTML, approximateEntries,
  };
});
