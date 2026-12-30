/* 心音の信号処理。DOM に依存しないので Node でもそのまま検証できる。
   内部のサンプリング周波数は 1000Hz。心音(30-200Hz)には十分で、会話の内容はほぼ残らない。 */
(function (root) {
  const FS = 1000;

  function fft(re, im, inv) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let b = n >> 1;
      for (; j & b; b >>= 1) j ^= b;
      j ^= b;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const h = len >> 1, a = (inv ? 2 : -2) * Math.PI / len;
      for (let k = 0; k < h; k++) {
        const c = Math.cos(a * k), s = Math.sin(a * k);
        for (let i = k; i < n; i += len) {
          const j = i + h, x = re[j] * c - im[j] * s, y = re[j] * s + im[j] * c;
          re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y;
        }
      }
    }
    if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }
  const pow2 = n => { let p = 1; while (p < n) p <<= 1; return p; };
  const quant = (a, q) => { const s = Float64Array.from(a).sort(); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };
  const mean = a => { let s = 0; for (const v of a) s += v; return a.length ? s / a.length : 0; };

  /* 任意のレート → 1000Hz。録音中に少しずつ渡せる。 */
  class Decimator {
    constructor(rate) {
      this.r = rate / FS; this.half = Math.ceil(12 * this.r); this.buf = new Float32Array(this.half); this.pos = this.half;
      const cut = 420 / rate, n = this.half; this.res = 32; // カーネルを細かく表にしておく
      this.tab = new Float32Array(n * this.res + 2);
      for (let i = 0; i < this.tab.length; i++) {
        const t = i / this.res, u = t / n;
        this.tab[i] = u >= 1 ? 0 : (t < 1e-9 ? 2 * cut : Math.sin(2 * Math.PI * cut * t) / (Math.PI * t)) * (0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2 * Math.PI * u));
      }
    }
    push(x) {
      const b = new Float32Array(this.buf.length + x.length); b.set(this.buf); b.set(x, this.buf.length);
      const out = [];
      while (this.pos + this.half < b.length) {
        const a = Math.ceil(this.pos - this.half), e = Math.floor(this.pos + this.half); let s = 0;
        for (let i = Math.max(0, a); i <= e; i++) s += b[i] * this.tab[Math.round(Math.abs(i - this.pos) * this.res)];
        out.push(s); this.pos += this.r;
      }
      const cut = Math.max(0, Math.floor(this.pos - this.half) - 1);
      this.buf = b.slice(cut); this.pos -= cut;
      return out;
    }
  }
  const toFS = (x, rate) => { const d = new Decimator(rate), a = d.push(x); return Float32Array.from(a.concat(d.push(new Float32Array(d.half + 8)))); };

  function bandpass(x, lo = 30, hi = 200) {
    const n = pow2(x.length + 512), re = new Float64Array(n), im = new Float64Array(n), m = mean(x);
    for (let i = 0; i < x.length; i++) re[i] = x[i] - m;
    fft(re, im);
    const ramp = (f, a, b) => f <= a ? 0 : f >= b ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * (f - a) / (b - a));
    for (let i = 0; i < n; i++) {
      const f = Math.min(i, n - i) * FS / n, g = ramp(f, lo * 0.75, lo * 1.15) * (1 - ramp(f, hi * 0.9, hi * 1.25));
      re[i] *= g; im[i] *= g;
    }
    fft(re, im, true);
    return Float32Array.from(re.subarray(0, x.length));
  }

  /* 服や指のこすれなど、突発的に大きい音だけを抑える */
  function despike(x) {
    const y = Float32Array.from(x), w = FS / 2, k = Math.floor(y.length / w); let hits = 0;
    if (k < 4) return { y, hits };
    const peak = i => { let m = 0; for (let j = i * w; j < (i + 1) * w; j++) m = Math.max(m, Math.abs(y[j])); return m; };
    const p = Array.from({ length: k }, (_, i) => peak(i)), lim = 2.8 * quant(p, 0.5);
    for (let i = 0; i < k; i++) if (p[i] > lim) {
      hits++;
      for (let j = i * w; j < (i + 1) * w; j++) { const a = Math.abs(y[j]); if (a > lim / 2.8) y[j] *= Math.pow(lim / 2.8 / a, 1.0); }
    }
    return { y, hits };
  }

  /* 拍と拍の間の静かな時間から雑音の周波数分布を推定し、差し引く */
  function gate(x) {
    const N = 128, H = 32, T = Math.ceil((x.length + N) / H), win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
    const R = [], I = [], P = [];
    for (let t = 0; t < T; t++) {
      const re = new Float64Array(N), im = new Float64Array(N), o = t * H - N / 2;
      for (let i = 0; i < N; i++) re[i] = (x[o + i] || 0) * win[i];
      fft(re, im); R.push(re); I.push(im); P.push(re.map((v, i) => v * v + im[i] * im[i]));
    }
    const noise = new Float64Array(N);
    for (let k = 0; k <= N / 2; k++) noise[k] = noise[(N - k) % N] = 2.2 * quant(P.map(p => p[k]), 0.35);
    const y = new Float64Array(x.length), nrm = new Float64Array(x.length);
    for (let t = 0; t < T; t++) {
      const a = P[Math.max(0, t - 1)], b = P[t], c = P[Math.min(T - 1, t + 1)];
      for (let k = 0; k < N; k++) { const s = 0.25 * a[k] + 0.5 * b[k] + 0.25 * c[k], g = Math.max(0.06, 1 - 1.3 * noise[k] / (s + 1e-20)); R[t][k] *= g; I[t][k] *= g; }
      fft(R[t], I[t], true);
      const o = t * H - N / 2;
      for (let i = 0; i < N; i++) { const j = o + i; if (j >= 0 && j < y.length) { y[j] += R[t][i] * win[i]; nrm[j] += win[i] * win[i]; } }
    }
    return Float32Array.from(y, (v, i) => v / (nrm[i] + 1e-9));
  }

  const EF = 200; // 包絡線のレート
  function envelope(x) {
    const step = FS / EF, n = Math.floor(x.length / step), e = new Float64Array(n), c = new Float64Array(x.length + 1);
    for (let i = 0; i < x.length; i++) c[i + 1] = c[i] + x[i] * x[i];
    for (let i = 0; i < n; i++) { const a = Math.max(0, i * step - 25), b = Math.min(x.length, i * step + 25); e[i] = Math.sqrt((c[b] - c[a]) / (b - a)); }
    const top = quant(e, 0.95) || 1; for (let i = 0; i < n; i++) e[i] = Math.min(1.3, e[i] / top);
    return e;
  }
  function smooth(e, sd) { // 拍の自然な揺れを許すため、包絡線を時間方向にぼかす
    const h = Math.round(sd * EF * 2.5), w = Array.from({ length: 2 * h + 1 }, (_, i) => Math.exp(-(((i - h) / (sd * EF)) ** 2) / 2)), o = new Float64Array(e.length);
    for (let i = 0; i < e.length; i++) { let s = 0, z = 0; for (let k = -h; k <= h; k++) if (i + k >= 0 && i + k < e.length) { s += w[k + h] * Math.sqrt(e[i + k]); z += w[k + h]; } o[i] = s / z; }
    return o;
  }
  function acf(e) {
    const n = e.length, m = mean(e), lo = Math.round(EF * 0.33), hi = Math.min(Math.round(EF * 1.5), Math.floor(n / 2));
    let v = 0; for (const s of e) v += (s - m) * (s - m);
    const ac = new Float64Array(Math.round(EF * 1.5) + 2);
    for (let L = lo - 1; L <= hi + 1; L++) { let s = 0; for (let i = L; i < n; i++) s += (e[i] - m) * (e[i - L] - m); ac[L] = s / (v + 1e-12) * n / (n - L); }
    return ac;
  }
  function peak(ac) {
    const pk = []; for (let L = Math.round(EF * 0.33); L < ac.length - 1; L++) if (ac[L] > ac[L - 1] && ac[L] >= ac[L + 1]) pk.push(L);
    const best = Math.max(0, ...pk.map(L => ac[L])); if (!(best > 0)) return { T: 0, score: 0 };
    const L = pk.find(L => ac[L] >= 0.85 * best); return { T: L / EF, score: ac[L] };
  }
  /* 周期の強さ。鋭い判定と、心拍の揺れを許す判定の両方を見る */
  function rhythm(e) {
    const a = peak(acf(e)), b = peak(acf(smooth(e, 0.035))); return b.score > a.score && b.T > 0.42 ? b : a;
  }

  function track(e, T) {
    const n = e.length, p = T * EF, S = new Float64Array(n), B = new Int32Array(n).fill(-1), a = Math.round(p * 0.7), b = Math.round(p * 1.35);
    for (let i = 0; i < n; i++) {
      let m = 0, j = -1;
      for (let d = a; d <= b && d <= i; d++) { const l = Math.log(d / p), s = S[i - d] - 6 * l * l; if (s > m) { m = s; j = i - d; } }
      S[i] = e[i] + m; B[i] = j;
    }
    let i = n - 1; for (let k = Math.max(0, n - b); k < n; k++) if (S[k] > S[i]) i = k;
    const out = []; for (; i >= 0; i = B[i]) out.unshift(i / EF);
    return out;
  }
  function at(x, s, a, b) { const o = Math.round(s * FS), r = new Float32Array(b - a); for (let i = a; i < b; i++) r[i - a] = x[o + i] || 0; return r; }
  function corr(a, b) { let x = 0, y = 0, z = 0; for (let i = 0; i < a.length; i++) { x += a[i] * b[i]; y += a[i] * a[i]; z += b[i] * b[i]; } return x / Math.sqrt(y * z + 1e-20); }

  function analyze(raw, opt = {}) {
    const bp = bandpass(raw), sp = opt.clean ? { y: bp, hits: 0 } : despike(bp), g = opt.clean ? sp.y : gate(sp.y);
    const e = envelope(g), r = rhythm(e), out = { clean: g, spikes: sp.hits, score: r.score, bpm: 0, beats: [], intervals: [], beat: null, s2: 0, q: 0, sd: 0 };
    if (!r.T || r.score < 0.12) return norm(out);
    let beats = track(e, r.T);
    if (beats.length < 3) return norm(out);
    // 強い方の音に対し、もう片方が前にあるか後ろにあるかで1音目と2音目を区別する
    const want = Math.min(0.5 * r.T, 0.44 - 0.0017 * 60 / r.T), sideAt = B => { let top = [0, 0], where = [want, want]; for (const [k, sg] of [[0, 1], [1, -1]]) for (let d = Math.round(0.17 * EF); d <= Math.min(0.5, 0.62 * r.T) * EF; d++) { let v = 0, c = 0; for (const b of B) { const i = Math.round(b * EF) + sg * d; if (i >= 0 && i < e.length) { v += Math.min(0.5, e[i]); c++; } } v = v / (c || 1) * Math.exp(-(((d / EF - want) / 0.12) ** 2) / 2); if (v > top[k]) { top[k] = v; where[k] = d / EF; } } return top[1] > top[0] * 1.1 ? -where[1] : where[0]; };
    // 拍どうしを波形で精密に合わせる
    const A = -60, Z = 140;
    let ref = null, cs = beats.map(() => 1), pos = beats.slice();
    for (let it = 0; it < 4; it++) {
      const segs = pos.map(b => at(g, b, A, Z)), acc = new Float64Array(Z - A);
      if (!ref) { let bi = 0, bv = -9; segs.forEach((s, i) => { const v = mean(segs.map(u => Math.abs(corr(s, u)))); if (v > bv) { bv = v; bi = i; } }); ref = segs[bi]; }
      pos = pos.map((b, i) => { let bv = -9, bd = 0; for (let k = -70; k <= 70; k += 1) { const v = corr(at(g, beats[i] + k / FS, A, Z), ref) - 0.002 * Math.abs(k); if (v > bv) { bv = v; bd = k; } } cs[i] = bv; return beats[i] + bd / FS; });
      pos.forEach((b, i) => { if (cs[i] > 0.4) { const s = at(g, b, A, Z); let en = Math.sqrt(mean(s.map(v => v * v))) + 1e-9; for (let k = 0; k < s.length; k++) acc[k] += s[k] / en; } });
      if (acc.some(v => v)) ref = Float32Array.from(acc);
    }
    const side = sideAt(pos), s2 = Math.abs(side); if (side < 0) pos = pos.map(b => b - s2); // 強い方が2音目だった
    const inner = pos.map((b, i) => i).filter(i => pos[i] > 0.07 && pos[i] + 0.5 < raw.length / FS), good = inner.filter(i => cs[i] > 0.55);
    let iv = []; for (let i = 1; i < pos.length; i++) if (cs[i] > 0.45 && cs[i - 1] > 0.45) iv.push(pos[i] - pos[i - 1]);
    const med = quant(iv.length ? iv : [r.T], 0.5); iv = iv.filter(v => Math.abs(v / med - 1) < 0.25); if (!iv.length) iv = [r.T];
    const T = quant(iv, 0.5), len = Math.round(T * FS), use = good.length ? good : inner;
    const cols = use.map(i => at(sp.y, pos[i], A, len + A)), beat = new Float32Array(len);
    for (const s of cols) for (let i = 0; i < len; i++) beat[i] += s[i] / cols.length;
    const fade = i => Math.min(1, i / 20, (len - 1 - i) / 40); for (let i = 0; i < len; i++) beat[i] *= fade(i);
    // 拍の位相ごとの大きさから、拍の間だけを静かにする
    if (!opt.clean && r.score > 0.25 && use.length > 3) {
      const be = envelope(beat), mask = Float64Array.from(be, v => Math.min(1, 0.12 + 1.5 * v)), m = new Float32Array(g.length).fill(0.12);
      pos.forEach((b, i) => { const o = Math.round(b * FS) + A, L = Math.min(len, i + 1 < pos.length ? Math.round((pos[i + 1] - b) * FS) : len); for (let k = 0; k < L; k++) if (o + k >= 0 && o + k < g.length) { const u = k * EF / FS, j = Math.floor(u), f = u - j; m[o + k] = Math.max(m[o + k], (mask[j] ?? .12) * (1 - f) + (mask[j + 1] ?? .12) * f); } });
      out.clean = g.map((v, i) => v * m[i]);
    }
    const agree = mean(inner.map(i => Math.max(0, cs[i]))), md = mean(iv);
    out.bpm = 60 / md; out.beats = pos; out.intervals = iv; out.sd = Math.sqrt(mean(iv.map(v => (v - md) ** 2))) * 1000;
    out.beat = beat; out.s2 = s2 || want; out.agree = agree;
    out.q = Math.round(100 * Math.min(1, Math.max(0, (r.score - 0.12) / 0.5)) * Math.min(1, Math.max(0, (agree - 0.35) / 0.4)));
    // 拍ごとの波形がそろっていれば、間隔が揺れていても確かな心音とみなす(雑音では一致度0.85以下)
    const cl = v => Math.min(1, Math.max(0, v)); out.q = Math.max(out.q, Math.round(90 * cl((agree - 0.87) / 0.08) * cl((r.score - 0.12) / 0.15)));
    return norm(out);
  }
  /* 途中で動いても、いちばんはっきりした12秒を使う */
  function best(x) {
    const w = 12 * FS, c = [x]; if (x.length > 15 * FS) for (let o = 0; o + w <= x.length; o += 3 * FS) c.push(x.slice(o, o + w));
    let r = null; for (const y of c) { const a = analyze(y); if (!r || a.q > r.a.q + 4) r = { x: y, a }; } return r;
  }
  function norm(o) {
    const f = a => { const p = quant(a.map(Math.abs), 0.995) || 1; return a.map(v => Math.max(-1, Math.min(1, 0.85 * v / p))); };
    o.clean = f(o.clean); if (o.beat) { let p = 1e-9; for (const v of o.beat) p = Math.max(p, Math.abs(v)); o.beat = o.beat.map(v => 0.9 * v / p); }
    return o;
  }

  /* 1000Hz → 8000Hz。shift>0 なら全体を高い方へずらし、スマホのスピーカーでも聞こえる音にする */
  function render(x, shift = 0) {
    const K = 8, n = pow2(x.length + 256), re = new Float64Array(n), im = new Float64Array(n); re.set(x); fft(re, im);
    const R = new Float64Array(n * K), I = new Float64Array(n * K);
    for (let i = 1; i < n / 2; i++) { R[i] = 2 * K * re[i]; I[i] = 2 * K * im[i]; }
    fft(R, I, true);
    const y = new Float32Array(x.length * K), w = 2 * Math.PI * shift / (FS * K); let p = 1e-9;
    for (let i = 0; i < y.length; i++) { y[i] = shift ? R[i] * Math.cos(w * i) - I[i] * Math.sin(w * i) : R[i]; p = Math.max(p, Math.abs(y[i])); }
    if (p > 1) for (let i = 0; i < y.length; i++) y[i] /= p;
    return y;
  }

  /* 動作見本用の合成心音 */
  function synth({ bpm = 66, sec = 20, seed = 1, jitter = 0.03, noise = 0.03, f1 = 52, f2 = 74, s2 = 0.6 } = {}) {
    let s = seed * 7919; const rnd = () => ((s = (s * 48271) % 2147483647) / 2147483647) * 2 - 1;
    const x = new Float32Array(sec * FS), beats = []; let t = 0.4;
    const hit = (t0, f, a, d) => { for (let i = 0; i < 160; i++) { const j = Math.round(t0 * FS) + i - 20, u = i / FS; if (j >= 0 && j < x.length) x[j] += a * Math.sin(Math.PI * Math.min(1, i / 24) / 2) * Math.exp(-u / d) * (Math.sin(2 * Math.PI * f * u) + 0.5 * Math.sin(2 * Math.PI * f * 1.73 * u + 1)); } };
    while (t < sec) { beats.push(t); const T = 60 / bpm * (1 + jitter * Math.sin(t * 1.6) + jitter * 0.3 * rnd()); hit(t, f1, 0.6 * (1 + 0.1 * rnd()), 0.036); hit(t + Math.min(0.5 * T, 0.44 - 0.0017 * bpm), f2, 0.6 * s2 * (1 + 0.1 * rnd()), 0.024); t += T; }
    for (let i = 0; i < x.length; i++) x[i] += noise * rnd();
    return { x, beats };
  }
  const api = { FS, Decimator, toFS, bandpass, despike, gate, envelope, rhythm, analyze, best, render, synth, fft, corr, quant, mean };
  if (typeof module !== 'undefined') module.exports = api; else root.DSP = api;
})(typeof self !== 'undefined' ? self : this);
