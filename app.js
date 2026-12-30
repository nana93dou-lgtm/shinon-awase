{
const $ = i => document.getElementById(i), FS = DSP.FS, COL = ['#2ff3ff', '#ff4fa3', '#c6ff3d', '#ffae2b'];
const still = matchMedia('(prefers-reduced-motion:reduce)').matches;
const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
let msgT; const msg = t => { $('msg').textContent = t; $('msg').hidden = false; clearTimeout(msgT); msgT = setTimeout(() => $('msg').hidden = true, 6000); };

/* ---- 保存用の変換 ---- */
const pack = f => { let p = 1e-9; for (const v of f) p = Math.max(p, Math.abs(v)); const a = Int16Array.from(f, v => v / p * 32000), u = new Uint8Array(a.buffer); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const unpack = s => { const b = atob(s), u = new Uint8Array(b.length & ~1); for (let i = 0; i < u.length; i++) u[i] = b.charCodeAt(i); return Float32Array.from(new Int16Array(u.buffer), v => v / 32768); };
const toHeart = (d, id, name) => { // 他の人のデータも通るので、値を必ず確かめる
  try {
    const beat = unpack(String(d.beat)), iv = (Array.isArray(d.iv) ? d.iv : []).map(Number).filter(v => v > .3 && v < 2).slice(0, 200), bpm = +d.bpm, s2 = +d.s2;
    if (beat.length < 250 || beat.length > 2500 || !iv.length || !(bpm > 30 && bpm < 220) || !(s2 > .1 && s2 < 1)) return null;
    return { id, name: String(name || '名前なし').slice(0, 24), beat, iv, bpm, s2, on: false, vol: .8 };
  } catch { return null; }
};
const summary = a => ({ bpm: +a.bpm.toFixed(1), sd: Math.round(a.sd), q: a.q, iv: a.intervals.map(v => +v.toFixed(3)), beat: pack(a.beat), s2: +a.s2.toFixed(3) });

/* ---- 保存先: この端末のブラウザーの中だけ ---- */
const idb = () => new Promise((ok, no) => { const r = indexedDB.open('shinon', 1); r.onupgradeneeded = () => r.result.createObjectStore('recs', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const local = (mode, f) => idb().then(d => new Promise((ok, no) => { const r = f(d.transaction('recs', mode).objectStore('recs')); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }));
let recs = [];
async function save(r) {
  const { id, src, ...d } = r;
  try { await local('readwrite', s => s.put({ id, ...d })); r.src = 'local'; return true; } catch { msg('保存できませんでした。このページを閉じると録音は消えます。'); return false; }
}
async function drop(r) { await local('readwrite', s => s.delete(r.id)); }
const addRecs = (list, src) => { for (const r of list) if (toHeart(r, r.id) && !recs.some(x => x.id === r.id)) recs.push({ ...r, src }); recs.sort((a, b) => b.at - a.at); drawChange(); syncHearts(); };
local('readonly', s => s.getAll()).then(l => addRecs(l, 'local')).catch(() => {});
/* ---- 音 ---- */
let S = null; let AC; const audio = () => { AC ||= new (window.AudioContext || webkitAudioContext)(); if (AC.state !== 'running') AC.resume().catch(() => {}); return AC; };
const shift = () => $('spk').checked ? 160 : 0;
const buf = (ctx, y, r = FS * 8) => { const b = ctx.createBuffer(1, y.length, r); b.copyToChannel(y, 0); return b; };
let solo; const stopSolo = () => { try { solo?.stop(); } catch {} solo = null; if (!S) stageIdle(); };
function stageIdle() { if (S) return; $('live').hidden = true; $('body').style.display = ''; }
function drawSolo() { if (!solo || S || $('live').hidden) return; const c = $('live'), [g, w, h] = trail(c, .82, 1), d = new Float32Array(4096); solo.an.getFloatTimeDomainData(d); scope(g, w, h / 2, h * .42, d, COL[0], 1); requestAnimationFrame(drawSolo); }
function hear(x, raw) {
  const c = audio(); stopSolo(); stopMix(); const s = c.createBufferSource(); s.buffer = buf(c, DSP.render(x, shift())); const an = c.createAnalyser(); an.fftSize = 4096; s.connect(an).connect(c.destination); s.start(); solo = s; s.an = an; s.onended = () => { if (solo === s) { solo = null; stageIdle(); } }; if (!$('v-record').hidden) { $('body').style.display = 'none'; $('live').hidden = false; drawSolo(); scrollTo({ top: 0, behavior: still ? 'auto' : 'smooth' }); } return s;
}
const analyzed = r => r.a ||= DSP.analyze(unpack(r.raw));
const rawView = r => { const x = DSP.bandpass(unpack(r.raw), 20, 420), p = DSP.quant(x.map(Math.abs), .995) || 1; return x.map(v => Math.max(-1, Math.min(1, .85 * v / p))); };
// 公開ページから渡せる音声形式は MP3
function mp3Blob(chs, rate) {
  const k = chs.length, enc = new lamejs.Mp3Encoder(k, rate, k > 1 ? 192 : 96), I = chs.map(c => Int16Array.from(c, v => Math.max(-1, Math.min(1, v)) * 32767)), out = [];
  for (let i = 0; i < I[0].length; i += 1152) { const b = enc.encodeBuffer(...I.map(c => c.subarray(i, i + 1152))); if (b.length) out.push(new Uint8Array(b)); }
  const e = enc.flush(); if (e.length) out.push(new Uint8Array(e)); return new Blob(out, { type: 'audio/mpeg' });
}
const up = (y, k) => { const o = new Float32Array(y.length * k); for (let i = 0; i < o.length; i++) { const a = Math.floor(i / k), f = i / k - a; o[i] = y[a] * (1 - f) + (y[a + 1] || 0) * f; } return o; };
const heartFile = r => mp3Blob([up(DSP.render(analyzed(r).clean), 4)], 32000);
async function give(blob, filename) {
  const f = new File([blob], filename, { type: blob.type });
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [f] })) try { return await navigator.share({ files: [f] }); } catch (e) { if (e.name === 'AbortError') return; } // 許可の時間切れなら保存に切り替える
  const a = el('a', { href: URL.createObjectURL(blob), download: filename }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 9e3);
}
const stamp = t => { const d = new Date(t), p = v => String(v).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; };

/* ---- 紋様と波紋 ---- */
const shapeOf = beat => { const n = 240, r = []; for (let i = 0; i < n; i++) { const a = Math.floor(i * beat.length / n), b = Math.floor((i + 1) * beat.length / n); let m = 0; for (let j = a; j < b; j++) if (Math.abs(beat[j]) > Math.abs(m)) m = beat[j]; r.push(Math.sign(m) * Math.abs(m) ** .6 * Math.min(1, (n - i) / 12)); } return r; };
const ring = (g, x, y, R, sh, amp) => { g.beginPath(); sh.forEach((v, i) => { const a = i / sh.length * 2 * Math.PI - Math.PI / 2, r = R * (1 + amp * v); g.lineTo(x + r * Math.cos(a), y + r * Math.sin(a)); }); g.closePath(); };
function fit(c) { const d = Math.min(2, devicePixelRatio || 1), w = c.clientWidth, h = c.clientHeight; if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); } const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h); return [g, w, h]; }
const glyph = (beat, col) => { const c = el('canvas', { width: 112, height: 112 }), g = c.getContext('2d'); ring(g, 56, 56, 34, shapeOf(beat), .55); g.strokeStyle = col; g.lineWidth = 2.5; g.stroke(); g.fillStyle = col; for (let i = 0; i < 24; i++) { const t = i * Math.PI / 12; g.fillRect(55 + 16 * Math.cos(t), 55 + 16 * Math.sin(t), 2.5, 2.5); } return c; };

/* 前のコマを薄く残して、線に残像を引かせる */
const ghost = document.createElement('canvas');
function trail(c, keep, zoom) {
  const had = c.width > 1 && c.dataset.on; if (had && !still) { ghost.width = c.width; ghost.height = c.height; ghost.getContext('2d').drawImage(c, 0, 0); }
  const [g, w, h] = fit(c); c.dataset.on = 1; if (had && !still) { g.globalAlpha = keep; g.drawImage(ghost, w / 2 * (1 - zoom), h / 2 * (1 - zoom), w * zoom, h * zoom); g.globalAlpha = 1; } return [g, w, h];
}
function scope(g, w, y, amp, d, col, a) {
  const n = Math.min(420, Math.floor(w)); g.strokeStyle = col; g.globalAlpha = a; g.lineWidth = 1.5; g.beginPath();
  const v = []; for (let i = 0; i < n; i++) { const p = Math.floor(i * d.length / n), q = Math.max(p + 1, Math.floor((i + 1) * d.length / n)); let m = 0; for (let j = p; j < q; j++) if (Math.abs(d[j]) > Math.abs(m)) m = d[j]; v.push(m); }
  v.forEach((s, i) => g.lineTo(i / (n - 1) * w, y - Math.max(-1, Math.min(1, s)) * amp)); g.stroke();
  g.fillStyle = col; for (let i = 0; i < n; i += 7) g.fillRect(i / (n - 1) * w - 1.5, y - Math.max(-1, Math.min(1, v[i])) * amp - 1.5, 3, 3); g.globalAlpha = 1;
}

/* ---- 録音 ---- */
const PREP = 4, TAKE = 25; let cur = null;
function cue(freqs, len = .09) { const c = audio(); freqs.forEach((f, i) => { const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + .03 + i * .14; o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.25, t + .02); g.gain.linearRampToValueAtTime(0, t + len); o.connect(g).connect(c.destination); o.start(t); o.stop(t + len + .02); }); }
const IDLE = '左胸にスマホの下端を当てて録ります';
const flag = v => { try { if (v === undefined) return sessionStorage.getItem('mic'); v ? sessionStorage.setItem('mic', v) : sessionStorage.removeItem('mic'); } catch {} };
const blocked = t => { $('say').textContent = t; $('blocked').hidden = false; $('blocked').scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' }); };
$('pickfile').onclick = $('imp').onclick = () => $('file').click();
let asking = false;
async function begin() {
  if (S) return end(false); if (asking) return;
  stopMix(); stopSolo(); const c = audio(); asking = true; $('blocked').hidden = true; $('result').hidden = true; $('go').textContent = 'マイクの許可を待っています'; $('say').textContent = '許可の確認が出たら「許可」を押してください'; flag('ask');
  let st, late = false;
  try {
    // 通話用の補正は心音を雑音とみなして消すため、すべて切る
    const ask = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    ask.then(s => { if (late) s.getTracks().forEach(t => t.stop()); }, () => {});
    st = await Promise.race([ask, new Promise((_, no) => setTimeout(() => { late = true; no({ name: 'Timeout' }); }, 20000))]);
  } catch (e) {
    asking = false; $('go').textContent = '録音を始める'; $('diag').textContent = `マイクの状態：${e?.name || 'なし'}`;
    return blocked(e?.name === 'NotFoundError' ? 'マイクが見つかりません' : e?.name === 'Timeout' ? 'マイクの許可が返ってきませんでした' : 'マイクを使えませんでした');
  }
  asking = false; flag(''); if (c.state !== 'running') c.resume().catch(() => {});
  S = { st, x: [], phase: 'prep', score: 0, t0: Date.now(), peak: 0 }; wire(c);
  st.getTracks()[0].onended = () => S && end(true);
  S.timer = setInterval(tick, 500);
  $('go').textContent = 'やめる'; $('force').hidden = true; $('meter').hidden = false; $('body').style.display = 'none'; $('live').hidden = false; $('how').hidden = false;
  $('say').textContent = '左胸に当てて、息を吐いて止めてください'; requestAnimationFrame(drawLive);
  try { const l = await navigator.wakeLock?.request('screen'); if (S) S.lock = l; else l?.release(); } catch {}
}
function wire(c) {
  S.src = c.createMediaStreamSource(S.st); S.node = c.createScriptProcessor(4096, 1, 1); S.mute = c.createGain(); S.mute.gain.value = 0;
  S.src.connect(S.node); S.node.connect(S.mute).connect(c.destination); S.dec = new DSP.Decimator(c.sampleRate);
  S.node.onaudioprocess = e => { if (!S) return; const d = e.inputBuffer.getChannelData(0); for (let i = 0; i < d.length; i += 4) S.peak = Math.max(S.peak, Math.abs(d[i])); for (const v of S.dec.push(d)) S.x.push(v); };
}
const unwire = s => { s.src.disconnect(); s.node.disconnect(); s.mute.disconnect(); };
function tick() {
  if (!S) return; const n = S.x.length, el = (Date.now() - S.t0) / 1000; let got = '';
  try { const q = S.st.getTracks()[0].getSettings(); got = q.noiseSuppression || q.echoCancellation ? '・補正が切れていません' : ''; } catch {}
  $('diag').textContent = `マイクの状態：${n ? (S.peak ? '受信中' : '無音') : '待機中'}${got}`;
  if (!n) { // 音が来なければ、音の回路を一度だけ作り直す
    if (el > 2.5 && !S.again) { S.again = 1; unwire(S); const old = AC; AC = null; old.close().catch(() => {}); wire(audio()); }
    else if (el > 7) { end(false); blocked('マイクから音が届きませんでした'); }
    return;
  }
  if (S.phase === 'prep') {
    if (n < PREP * FS) { $('meter').firstElementChild.style.width = n / FS / PREP * 100 + '%'; return; }
    S.phase = 'take'; cue([1800, 2600]); navigator.vibrate?.(120); S.from = n + .6 * FS; S.at = Date.now(); $('force').hidden = false;
  }
  const s = Math.max(0, n - S.from) / FS;
  if (n > 3 * FS) { const y = DSP.gate(DSP.bandpass(Float32Array.from(S.x.slice(-6 * FS)))); S.view = y; S.score = DSP.rhythm(DSP.envelope(y)).score; }
  $('meter').firstElementChild.style.width = Math.min(100, s / TAKE * 100) + '%';
  $('say').textContent = `録音中。あと${Math.max(0, Math.ceil(TAKE - s))}秒。${s < 5 ? '' : S.score > .45 ? '心音が聞こえています' : '心音はまだかすかです'}`;
  if (s >= TAKE || Date.now() - S.at > (TAKE + 8) * 1000) end(true); // 時間が来たら必ず終わる
}
async function end(done) {
  const s = S; S = null; clearInterval(s.timer); s.st.getTracks().forEach(t => t.stop()); unwire(s); s.lock?.release?.();
  $('go').textContent = '録音を始める'; $('force').hidden = true; $('meter').hidden = true; stageIdle(); $('say').textContent = IDLE;
  if (!done) return;
  if (!(s.x.length - s.from > 5 * FS)) { $('say').textContent = '短すぎました。5秒以上録ってください'; return; }
  cue([2600, 1800, 1400]); navigator.vibrate?.([80, 80, 80]); await keep(Float32Array.from(s.x.slice(s.from)));
}
async function keep(full) {
  $('blocked').hidden = true; $('say').textContent = '雑音を取り除いています'; await new Promise(r => setTimeout(r, 30));
  const { x, a } = DSP.best(full), r = { id: 'r' + Date.now(), at: Date.now(), tag: 'ふだん', raw: pack(x), q: a.q };
  Object.defineProperty(r, 'a', { value: a, writable: true, enumerable: false });
  if (!a.beat || a.q <= 20) { r.weak = 1; $('say').textContent = '録音は終わりましたが、心音は見つかりませんでした'; return show(r); }
  Object.assign(r, summary(a)); recs.unshift(r); pick = []; show(r); $('say').textContent = '録れました'; await save(r); drawChange(); syncHearts('me');
}
const TAGS = ['ふだん', '寝起き', '運動のあと', '緊張', 'くつろぎ', '眠る前'];
function show(r) {
  cur = r; $('result').hidden = false; $('how').hidden = true; $('good').hidden = $('rfig').hidden = !!r.weak;
  if (r.weak) { $('rtitle').textContent = '心音が見つかりませんでした'; $('radvice').textContent = '下の2つを聴いて「ドッ、ドッ」がなければ、ケースを外し、肌に直接、1〜2cmずらして録り直してください。この録音は保存していません。'; return; }
  $('rbpm').textContent = Math.round(r.bpm); $('rq').textContent = r.q;
  $('rtitle').textContent = r.q >= 70 ? 'はっきり録れました' : r.q >= 40 ? '録れました。少し雑音が残っています' : '録れましたが、心音がかすかです';
  $('radvice').textContent = r.q >= 70 ? '' : r.q >= 40 ? '息を止めて録ると、もっとはっきりします。' : '拍の数も不確かです。肌に直接当て、位置を変えて録り直すのがおすすめです。';
  $('tags').replaceChildren(...TAGS.map(t => { const b = el('button', { textContent: t, onclick: async () => { r.tag = t; show(r); await save(r); drawChange(); syncHearts(); } }); b.setAttribute('aria-pressed', r.tag === t); return b; }));
}
$('go').onclick = begin; $('force').onclick = () => S && end(true);
$('pclean').onclick = () => hear(analyzed(cur).clean); $('praw').onclick = () => hear(rawView(cur));
$('tomix').onclick = () => location.hash = 'mix';
$('wav').onclick = () => give(heartFile(cur), `shinon-${stamp(cur.at)}.mp3`);
async function load(f) {
  if (f.size > 40e6) throw 0; const b = await audio().decodeAudioData(await f.arrayBuffer()), n = Math.min(b.length, 60 * b.sampleRate);
  return DSP.toFS(b.getChannelData(0).subarray(0, n), b.sampleRate);
}
$('file').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; if (S) end(false); $('say').textContent = '読み込んでいます'; try { await keep(await load(f)); } catch (x) { console.warn(x); $('say').textContent = 'このファイルは読み込めませんでした。録音アプリのm4a、mp3、wavを選んでください'; } };
$('file2').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const { a } = DSP.best(await load(f)); if (!a.beat || a.q <= 20) return msg('このファイルからは拍を見つけられませんでした'); const h = toHeart(summary(a), 'f' + Date.now(), f.name.replace(/\.\w+$/, '')); others.push(h); syncHearts(h.id); } catch (x) { console.warn(x); msg('このファイルは読み込めませんでした'); }
};
function drawLive() {
  if (!S) return; const [g, w, h] = trail($('live'), .6, 1), y = S.view, rec = S.phase === 'take', p = Math.max(.35, Math.min(1, (S.score - .1) / .35)), col = rec ? COL[1] : COL[0];
  g.fillStyle = '#17424d'; for (let x = 6; x < w; x += 12) g.fillRect(x, h / 2 - 1, 2, 2);
  if (y) {
    let m = 1e-9; for (const v of y) m = Math.max(m, Math.abs(v)); scope(g, w, h * .4, h * .34 * p, y.map(v => v / m), col, .9);
    const n = Math.floor(w / 8), e = DSP.envelope(y); g.fillStyle = col; for (let i = 0; i < n; i++) { const v = Math.min(1, e[Math.floor(i / n * e.length)]) * p; for (let k = 0; k < Math.max(1, v * 9); k++) g.fillRect(i * 8 + 2, h - 10 - k * 8, 4, 4); }
  }
  setTimeout(() => requestAnimationFrame(drawLive), 60);
}

/* ---- 重ねる ---- */
let others = [], hearts = [], mode = 'own', layers = { beat: true, kick: true, tick: false, tone: true };
const demo = (o, id, name) => toHeart(summary(DSP.analyze(DSP.synth(o).x)), id, name);
const demos = [demo({ bpm: 61, seed: 3 }, 'd1', '見本A（合成音）'), demo({ bpm: 78, seed: 8, f1: 64, f2: 92, s2: .9, jitter: .05 }, 'd2', '見本B（合成音）')]; demos.forEach(h => h.on = true);
function syncHearts(turnOn) {
  const old = Object.fromEntries(hearts.map(h => [h.id, h])), me = recs.slice(0, 5).map((r, i) => toHeart(r, r.id, `自分・${r.tag}${i ? '（' + when(r.at) + '）' : ''}`));
  hearts = [...me, ...others, ...demos].filter(Boolean);
  for (const h of hearts) if (old[h.id]) { h.on = old[h.id].on; h.vol = old[h.id].vol; }
  const id = turnOn === 'me' ? recs[0]?.id : turnOn;
  if (id) { const h = hearts.find(x => x.id === id), d = demos.find(x => x.on); if (h) { if (d) d.on = false; else if (hearts.filter(x => x.on).length > 3) hearts.find(x => x.on).on = false; h.on = true; } }
  drawHearts(); restart();
}
const active = () => hearts.filter(h => h.on);
function drawHearts() {
  const on = active();
  $('hearts').replaceChildren(...hearts.map(h => {
    const i = on.indexOf(h), cb = el('button', { textContent: h.on ? '入' : '切', onclick: () => { if (!h.on && active().length > 3) return msg('重ねられるのは4人までです'); h.on = !h.on; drawHearts(); restart(); } }); cb.setAttribute('aria-pressed', h.on); cb.setAttribute('aria-label', h.name + 'を重ねる');
    const ops = el('span', {}, el('b', { textContent: h.name }), el('span', { className: 's', textContent: Math.round(h.bpm) + '拍／分' }));
    const d = el('div', { className: 'heart' }, glyph(h.beat, i < 0 ? '#3d6b77' : COL[i]), ops, cb);
    if (h.on) { const v = el('input', { type: 'range', min: 0, max: 1, step: .05, value: h.vol, oninput: () => { h.vol = +v.value; } }); v.setAttribute('aria-label', h.name + 'の音量'); d.append(v); }
    return d;
  })); if (!run) drawPond();
}
$('layers').append(...[['beat', '生の鼓動'], ['kick', '太鼓'], ['tick', '刻み'], ['tone', '旋律']].map(([k, t]) => { const b = el('button', { textContent: t, onclick: () => { layers[k] = !layers[k]; b.setAttribute('aria-pressed', layers[k]); } }); b.setAttribute('aria-pressed', layers[k]); return b; }));

/* 拍の並びを作る。再生と書き出しで同じものを使う */
const PAT = [[0, 4, 8, 12], [3, 6, 11, 14], [2, 10], [7, 13, 15]];
class Seq {
  constructor(hs, m, bpm) { this.h = hs.map(h => ({ h, t: 0, k: 0, s: 0 })); this.m = m; this.b = bpm; this.last = []; this.lastMeet = -9; }
  until(end) {
    const out = [];
    for (;;) {
      const c = this.h.reduce((a, b) => !a || b.t < a.t ? b : a, null); if (!c || c.t >= end) break;
      const i = this.h.indexOf(c), t = c.t, st = 60 / this.b / 4; let gap;
      if (this.m === 'own') { gap = c.h.iv[c.k % c.h.iv.length]; c.t += gap; }
      else { const p = PAT[i], a = p[c.s % p.length] + 16 * Math.floor(c.s / p.length); if (c.k === 0 && a > 0 && !c.go) { c.go = 1; c.t = a * st; continue; } c.s++; const n = p[c.s % p.length] + 16 * Math.floor(c.s / p.length); gap = (n - a) * st; c.t = n * st; }
      out.push({ t, i, h: c.h, s2: Math.min(c.h.s2, gap * .5), k: c.k++, gap });
      if (this.m === 'own' && t > 0 && t - this.lastMeet > 1 && this.last.some(l => l.i !== i && t - l.t < .035)) { out.push({ t, meet: true }); this.lastMeet = t; }
      this.last = this.last.filter(l => t - l.t < 1); this.last.push({ i, t });
    }
    return out;
  }
}
function rig(ctx, hs, sh) {
  const out = ctx.createDynamicsCompressor(), m = ctx.createGain(); m.gain.value = .8; out.threshold.value = -14; m.connect(out).connect(ctx.destination);
  const wet = ctx.createConvolver(), n = Math.floor(ctx.sampleRate * 1.8), ir = ctx.createBuffer(2, n, ctx.sampleRate); for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3); } wet.buffer = ir; const wg = ctx.createGain(); wg.gain.value = .35; wet.connect(wg).connect(m);
  const kit = new Map(hs.map((h, i) => {
    const cut = (a, l) => { const s = new Float32Array(l); for (let k = 0; k < l; k++) s[k] = (h.beat[a + k] || 0) * Math.min(1, k / 12, (l - k) / 40); let p = 1e-9; for (const v of s) p = Math.max(p, Math.abs(v)); return s.map(v => v / p); };
    const a = cut(0, 200), b = cut(Math.max(0, Math.round(60 + h.s2 * FS) - 50), 160), re = new Float64Array(256), im = new Float64Array(256); re.set(a); DSP.fft(re, im);
    const R = new Float32Array(20), I = new Float32Array(20); for (let k = 1; k < 20; k++) I[k] = Math.hypot(re[5 + k * 2], im[5 + k * 2]); const mx = Math.max(...I); for (let k = 1; k < 20; k++) I[k] = I[k] / mx / Math.sqrt(k); I[1] = 1;
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain(); if (pan.pan) pan.pan.value = [-.45, .45, -.15, .15][i]; pan.connect(m); const an = ctx.createAnalyser(); an.fftSize = 4096; an.smoothingTimeConstant = .72; pan.connect(an);
    return [h, { s1: buf(ctx, DSP.render(a, sh)), s2: buf(ctx, DSP.render(b, sh)), r1: buf(ctx, DSP.render(a)), r2: buf(ctx, DSP.render(b)), wave: ctx.createPeriodicWave(R, I), pan, an }];
  }));
  const hit = (to, b, t, v, rate = 1, hp) => { const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = b; s.playbackRate.value = rate; g.gain.value = v; let x = s; if (hp) { const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp; s.connect(f); x = f; } x.connect(g).connect(to); s.start(t); };
  const note = (to, wave, f, t, len, v) => { const o = ctx.createOscillator(), g = ctx.createGain(), l = ctx.createBiquadFilter(); o.setPeriodicWave(wave); o.frequency.value = f; l.type = 'lowpass'; l.frequency.value = 1800; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .02); g.gain.exponentialRampToValueAtTime(.001, t + len); o.connect(l).connect(g); g.connect(to); g.connect(wet); o.start(t); o.stop(t + len + .05); };
  const SC = [0, 3, 5, 7, 10], hz = (i, k) => 220 * 2 ** (([0, 7, -5, 12][i] + SC[k]) / 12);
  const fire = (e, t0) => {
    const t = t0 + e.t; if (e.meet) { if (layers.tone) for (const k of [0, 2, 4]) note(m, kit.values().next().value.wave, 440 * 2 ** (SC[k] / 12), t, 2.2, .1); return; }
    const k = kit.get(e.h), v = e.h.vol; if (!k || !v) return;
    if (layers.beat) { hit(k.pan, k.s1, t, .8 * v); hit(k.pan, k.s2, t + e.s2, .5 * v); }
    if (layers.kick) { hit(k.pan, k.r1, t, .9 * v, 1.8); hit(k.pan, k.r2, t + e.s2, .5 * v, 5); }
    if (layers.tick) for (let j = 0; j < 4; j++) hit(k.pan, k.r2, t + e.gap * j / 4, (j ? .3 : .5) * v, 16, 900);
    if (layers.tone) note(k.pan, k.wave, hz(e.i, [0, 2, 1, 3, 4, 3, 1, 2][e.k % 8]), t, Math.min(1.4, e.gap * 1.2), .16 * v);
  };
  fire.an = h => kit.get(h).an; return fire;
}
let run = null, waves = [], meets = 0;
function startMix() {
  const hs = active(); if (!hs.length) return msg('重ねる心音を1つ以上「入」にしてください'); if (S) end(false); stopSolo();
  const c = audio(); run = { hs, seq: new Seq(hs, mode, +$('bpm').value), fire: null, at: 0, t0: c.currentTime + .15, q: [], gain: null }; run.fire = rig(c, hs, shift()); meets = 0; waves = [];
  const pump = () => { if (!run) return; const now = c.currentTime - run.t0; for (const e of run.seq.until(now + .35)) { if (e.t < now - .1) continue; run.fire(e, run.t0); run.q.push(e); } }; pump(); run.timer = setInterval(pump, 60);
  $('play').textContent = '止める'; $('meet').textContent = mode === 'own' && hs.length > 1 ? '鼓動がぴたりと重なる瞬間を待っています' : '再生中'; requestAnimationFrame(drawPond);
}
function stopMix() { if (!run) return; clearInterval(run.timer); run = null; $('play').textContent = '再生'; waves = []; peaks = {}; delete $('pond').dataset.on; drawPond(); }
const restart = () => { if (run) { stopMix(); startMix(); } };
let view = 'line', peaks = {};
const td = new Float32Array(4096), fd = new Uint8Array(2048);
/* 再生中はいま鳴っている音、停止中は平均した1拍を描く */
const waveOf = h => { if (!run) return h.beat; run.fire.an(h).getFloatTimeDomainData(td); return td.map(v => v * 1.6); };
function bandsOf(h, n) {
  if (!run) { const e = DSP.envelope(h.beat); return Array.from({ length: n }, (_, i) => Math.min(1, e[Math.floor(i / n * e.length)]) * .8); }
  run.fire.an(h).getByteFrequencyData(fd); const hz = AC.sampleRate / 4096; // 40Hz〜6kHz を対数で区切る
  return Array.from({ length: n }, (_, i) => { const a = Math.floor(40 * 150 ** (i / n) / hz), b = Math.max(a + 1, Math.floor(40 * 150 ** ((i + 1) / n) / hz)); let m = 0; for (let k = a; k < b; k++) m = Math.max(m, fd[k]); return Math.max(0, (m - 60) / 195); });
}
function drawPond() {
  const c = $('pond'); if (!c.clientWidth) { if (run) requestAnimationFrame(drawPond); return; }
  const hs = run?.hs || active(), n = hs.length, live = run && !still; if (!run) delete c.dataset.on;
  const [g, w, h] = trail(c, view === 'dot' ? 0 : .88, view === 'ring' ? 1.025 : 1), now = run ? AC.currentTime - run.t0 : 0;
  if (run) { run.q = run.q.filter(e => { if (e.t > now) return true; waves.push(e); if (e.meet) $('meet').textContent = `鼓動が重なりました（${++meets}回）`; return false; }); waves = waves.filter(v => now - v.t < 1.2); }
  if (view === 'line') hs.forEach((x, i) => { const y = h * (i + .5) / n, d = waveOf(x); if (!run) for (let k = 4; k > 0; k--) scope(g, w, y, h / n * .42 * (1 - k * .18), d, COL[i], .16); scope(g, w, y, h / n * .46, d, COL[i], 1); });
  else if (view === 'dot') {
    const P = 10, cols = Math.floor(w / P), per = Math.max(4, Math.floor(cols / n)), rows = Math.floor((h - 12) / P);
    g.fillStyle = '#0b2128'; for (let x = 0; x < per * n; x++) for (let y = 0; y < rows; y++) g.fillRect(x * P + 3, h - 12 - y * P, 3, 3);
    hs.forEach((x, i) => { const b = bandsOf(x, per - 1), pk = peaks[x.id] ||= []; b.forEach((v, k) => { const X = (i * per + k) * P + 2, top = Math.round(v * rows); g.fillStyle = COL[i]; for (let y = 0; y < top; y++) { g.globalAlpha = .45 + .55 * y / rows; g.fillRect(X, h - 13 - y * P, 6, 6); } g.globalAlpha = 1; pk[k] = Math.max(v, (pk[k] || 0) - .008); g.fillStyle = '#e4fbff'; g.fillRect(X, h - 13 - Math.round(pk[k] * rows) * P, 6, 2); }); });
  } else hs.forEach((x, i) => {
    const d = waveOf(x), R = Math.min(w, h) * (.17 + .085 * i), m = 200; for (const pass of [0, 1]) { g.strokeStyle = g.fillStyle = COL[i]; g.lineWidth = 1.5; g.beginPath(); for (let k = 0; k < m; k++) { let v = 0; const s = Math.floor(k * d.length / m), e = Math.floor((k + 1) * d.length / m); for (let q = s; q < e; q++) if (Math.abs(d[q]) > Math.abs(v)) v = d[q]; v = Math.max(-1, Math.min(1, v)) * Math.min(1, k / 12, (m - k) / 12); const t = k / m * 2 * Math.PI - Math.PI / 2, r = R * (1 + .7 * v), X = w / 2 + r * Math.cos(t), Y = h / 2 + r * Math.sin(t); if (pass) { if (k % 5 === 0) g.fillRect(X - 1.5, Y - 1.5, 3, 3); } else g.lineTo(X, Y); } if (!pass) { g.closePath(); g.stroke(); } }
  });
  for (const v of waves) if (v.meet && !still) { const f = 1 - (now - v.t) / 1.2, s = (1 - f) * w * .6; g.fillStyle = `rgba(228,251,255,${f})`; for (let y = 6; y < h; y += 12) { g.fillRect(w / 2 - s, y, 3, 3); g.fillRect(w / 2 + s, y, 3, 3); } }
  if (!n) { g.fillStyle = '#8fb9c4'; g.font = '16px sans-serif'; g.textAlign = 'center'; g.fillText('下で心音を選んでください', w / 2, h / 2); }
  if (run) live ? requestAnimationFrame(drawPond) : setTimeout(drawPond, 250);
}
$('views').append(...[['line', '線'], ['dot', '点'], ['ring', '輪']].map(([k, t]) => { const b = el('button', { textContent: t, onclick: () => { view = k; peaks = {}; delete $('pond').dataset.on; [...$('views').children].forEach(x => x.setAttribute('aria-pressed', x === b)); if (!run) drawPond(); } }); b.setAttribute('aria-pressed', k === view); return b; }));
$('play').onclick = () => run ? stopMix() : startMix();
const setMode = m => { mode = m; $('own').setAttribute('aria-pressed', m === 'own'); $('sync').setAttribute('aria-pressed', m === 'sync'); $('bpmBox').hidden = m === 'own'; restart(); };
$('own').onclick = () => setMode('own'); $('sync').onclick = () => setMode('sync');
$('bpm').oninput = () => $('bpmV').textContent = $('bpm').value; $('bpm').onchange = restart; $('spk').onchange = restart;
async function bounce() {
  const hs = active(); if (!hs.length) throw 0; const O = window.OfflineAudioContext || webkitOfflineAudioContext, c = new O(2, 44100 * 34, 44100), fire = rig(c, hs, 0);
  for (const e of new Seq(hs, mode, +$('bpm').value).until(32)) fire(e, .05);
  const b = await c.startRendering(); return mp3Blob([b.getChannelData(0), b.getChannelData(1)], 44100);
}
$('bounce').onclick = async () => { $('bounce').disabled = true; try { await give(await bounce(), `shinon-mix-${stamp(Date.now())}.mp3`); } catch (e) { console.warn(e); msg('書き出せませんでした'); } $('bounce').disabled = false; };

/* ---- 変化 ---- */
let pick = [];
const when = t => new Date(t).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const mk = (o, id, tag) => { const x = DSP.synth(o).x; return { id, tag, demo: 1, at: 0, raw: pack(x), ...summary(DSP.analyze(x)) }; };
const sample = [mk({ bpm: 104, seed: 5, jitter: .01, f1: 60, s2: .8 }, 's1', '運動のあと'), mk({ bpm: 58, seed: 4, jitter: .05 }, 's2', '寝起き')];
function drawChange() {
  const L = recs.length ? recs : sample; pick = pick.filter(id => L.some(r => r.id === id)); if (!pick.length) pick = L.slice(0, 2).map(r => r.id);
  const [b, a] = pick.map(id => L.find(r => r.id === id)).sort((x, y) => y.at - x.at || L.indexOf(x) - L.indexOf(y));
  $('where').textContent = !recs.length ? '下の2つは見本（合成音）です。1回録ると、あなたの記録に入れ替わります。' : '録音はこの端末のブラウザーだけに保存されています。長く残したい音は「開く」から音声を送ってください。';
  if (a && b) { const d = Math.round(b.bpm) - Math.round(a.bpm); $('ctext').textContent = `「${b.tag}」は「${a.tag}」より、${d ? `1分あたり${Math.abs(d)}拍${d > 0 ? '速く' : 'ゆっくりで'}、` : '拍の速さは同じで、'}拍の間隔のばらつきは${a.sd}ミリ秒から${b.sd}ミリ秒です。`; } else $('ctext').textContent = 'もう1回録ると、2つを比べられます。';
  $('ab').hidden = !a;
  $('recs').replaceChildren(...L.map(r => {
    const n = pick.indexOf(r.id), col = !b || r === b ? COL[0] : r === a ? COL[1] : '#3d6b77', ax = el('div', { className: 'axis' }, el('i', { style: `left:${Math.max(3, Math.min(97, (r.bpm - 40) / 1.2))}%;background:${n < 0 ? '#3d6b77' : col}` }));
    const cb = el('button', { textContent: '比べる', onclick: () => { pick = n >= 0 ? (pick.length > 1 ? pick.filter(i => i !== r.id) : pick) : [...pick.slice(-1), r.id]; drawChange(); } }); cb.setAttribute('aria-pressed', n >= 0);
    const ops = el('div', { className: 'row' }, cb, el('button', { textContent: '聴く', onclick: () => hear(analyzed(r).clean) }));
    if (!r.demo) { let sure = 0; ops.append(el('button', { textContent: '開く', onclick: () => { show(r); location.hash = 'record'; } })); const x = el('button', { textContent: '消す', onclick: async () => { if (!sure) { sure = 1; x.textContent = '本当に消す'; return; } try { await drop(r); recs = recs.filter(q => q !== r); if (cur === r) { cur = null; $('result').hidden = true; $('how').hidden = false; } drawChange(); syncHearts(); } catch { msg('消せませんでした'); } } }); ops.append(x); }
    return el('div', { className: 'rec' }, glyph(unpack(r.beat), n < 0 ? '#3d6b77' : col), el('div', {}, el('b', { textContent: r.tag + (r.demo ? '（見本）' : '') + '　' + Math.round(r.bpm) + '拍／分' }), ax, el('span', { className: 's', textContent: (r.demo ? '' : when(r.at) + '　') + `ばらつき${r.sd}ミリ秒　録れ具合${r.q}` })), ops);
  })); drawCmp(a, b);
}
let cmpNow = [];
function drawCmp(a, b) {
  cmpNow = [a, b]; const c = $('cmp'); if (!c.clientWidth) return; const [g, w, h] = fit(c), L = [a, b].map(r => r && unpack(r.beat)), max = Math.max(...L.map(x => x ? x.length : 0), 600);
  g.font = '13px sans-serif'; g.fillStyle = '#8fb9c4'; for (let s = 0; s * 1000 + 60 < max; s += .25) { const x = (s * 1000 + 60) / max * w; g.fillRect(x, h - 22, 1, 6); g.textAlign = s ? 'center' : 'left'; if (x < w - 24) g.fillText(s + '秒', x, h - 4); }
  L.forEach((x, k) => { if (!x) return; const e = DSP.envelope(x); const y0 = (h - 24) / 2; g.fillStyle = k ? COL[0] : COL[1]; for (let X = k * 3; X < x.length / max * w; X += 6) { const v = (e[Math.min(e.length - 1, Math.round(X / w * max / 5))] || 0) * h * .3; g.globalAlpha = .75; g.fillRect(X, y0 - v, 1.5, 2 * v); g.globalAlpha = 1; g.fillRect(X - .75, y0 - v - 2, 3, 3); g.fillRect(X - .75, y0 + v, 3, 3); } g.globalAlpha = 1; });
}
$('ab').onclick = () => { const [a, b] = cmpNow; if (!a) return; const x = analyzed(a).clean.slice(0, 7000), y = analyzed(b).clean.slice(0, 7000), z = new Float32Array(14700); z.set(x); z.set(y, 7700); hear(z); msg(`先に「${a.tag}」、続いて「${b.tag}」`); };

/* ---- 画面の切り替え ---- */
function route() {
  const v = ['record', 'mix', 'change'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'record';
  for (const s of ['record', 'mix', 'change']) $('v-' + s).hidden = s !== v; document.querySelectorAll('nav a').forEach(a => a.hash === '#' + v ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (S && v !== 'record') end(false); if (v !== 'mix') stopMix(); stopSolo(); if (v === 'mix') drawPond(); if (v === 'change') drawCmp(...cmpNow);
}
addEventListener('hashchange', () => { route(); scrollTo(0, 0); });
const ro = new ResizeObserver(() => { if (!run) drawPond(); drawCmp(...cmpNow); }); ro.observe($('pond')); ro.observe($('cmp'));
drawChange(); syncHearts(); route();
if (flag() === 'ask') { flag(''); $('say').textContent = 'マイクを許可したら、もう一度「録音を始める」を押してください'; }
if (location.hostname === 'localhost') window.__t = { bounce, heartFile, load, recs: () => recs };
}
