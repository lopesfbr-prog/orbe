import { Orb } from '../../ui/orb.js';

const canvas = document.getElementById('orb');
const cap = document.getElementById('cap');
const orb = new Orb(canvas, { scale: 0.25, maxDpr: 1.25, idleFps: 24 });
orb.setState('idle');
console.log('orbe ok', canvas.width + 'x' + canvas.height);
addEventListener('error', (e) => console.error('erro', e.message));

// ---------- áudio: fila de frases (mp3) -> analyser -> alto-falante ----------
const ctx = new AudioContext();
const analyser = ctx.createAnalyser();
analyser.connect(ctx.destination);
let queue = [], current = null, playing = false;

function b64ToBuf(b64) {
  const s = atob(b64); const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u.buffer;
}

window.orbe.on('play', async ({ id, b64, text }) => {
  if (!b64) { window.orbe.played(id); return; }
  const item = { id, text, buf: null };
  queue.push(item);
  try { item.buf = await ctx.decodeAudioData(b64ToBuf(b64)); } catch { item.buf = 'erro'; }
  pump();
});

function pump() {
  if (playing || !queue.length || !queue[0].buf) return;
  const item = queue.shift();
  if (item.buf === 'erro') { window.orbe.played(item.id); return pump(); }
  if (ctx.state === 'suspended') ctx.resume();
  const src = ctx.createBufferSource();
  src.buffer = item.buf;
  src.connect(analyser);
  orb.feed(analyser);
  playing = true; current = src; inicioFala = performance.now();
  caption({ who: 'claude', text: item.text });
  src.onended = () => {
    playing = false; current = null;
    if (!queue.length && picoFala) { window.orbe.log(`fim da fala: pico mic com eco cancelado=${picoFala.toFixed(3)} piso=${piso.toFixed(4)}`); picoFala = 0; }
    window.orbe.played(item.id);
    if (!queue.length) orb.feed(null);
    pump();
  };
  src.start();
}

// ---------- interrupção por voz (barge-in) ----------
// Microfone do Chromium COM cancelamento de eco: a voz do próprio Orbe (tocada por este
// AudioContext) é subtraída, então o que sobra acima do piso é o usuário falando por cima.
let micAn = null, micBuf = null, piso = 0.004, acima = 0, picoFala = 0, inicioFala = 0;
(async () => {
  try {
    const st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false } });
    const mctx = new AudioContext();
    micAn = mctx.createAnalyser(); micAn.fftSize = 512; micBuf = new Float32Array(micAn.fftSize);
    mctx.createMediaStreamSource(st).connect(micAn);
    setInterval(vigiar, 30);
  } catch (e) { console.error('barge-in sem microfone: ' + e.message); }
})();
function vigiar() {
  micAn.getFloatTimeDomainData(micBuf);
  let s = 0; for (let i = 0; i < micBuf.length; i++) s += micBuf[i] * micBuf[i];
  const rms = Math.sqrt(s / micBuf.length);
  if (!playing) { piso = 0.97 * piso + 0.03 * Math.min(rms, 0.05); acima = 0; return; }
  if (performance.now() - inicioFala < 350) return;          // ignora o ataque inicial de cada frase
  picoFala = Math.max(picoFala, rms);
  if (rms > Math.max(0.02, piso * 4)) acima++; else acima = Math.max(0, acima - 1);
  if (acima >= 8) {                                          // ~240 ms de voz por cima
    acima = 0;
    window.orbe.log(`barge-in rms=${rms.toFixed(3)} piso=${piso.toFixed(4)}`);
    pararTudo();
    window.orbe.bargein();
  }
}
function pararTudo() {
  queue = [];
  if (current) { current.onended = null; try { current.stop(); } catch {} current = null; }
  playing = false; orb.feed(null);
}

window.orbe.on('stop', () => {
  queue = [];
  if (current) { current.onended = null; try { current.stop(); } catch {} current = null; }
  playing = false; orb.feed(null);
});

// ---------- estado / nível do microfone ----------
window.orbe.on('state', (s) => {
  orb.setState(s);
  if (s === 'listening') orb.feed(null);
  if (s !== 'listening') orb.setLevel(0);
});
window.orbe.on('level', (v) => orb.setLevel(v));
window.orbe.on('visible', (v) => document.body.classList.toggle('visible', v));

// ---------- legendas ----------
let capTimer;
function caption(c) {
  clearTimeout(capTimer);
  if (!c) { [...cap.children].forEach(fade); return; }
  // mantém no máximo 2 balões: a fala do usuário e a resposta atual
  const keep = c.who === 'claude' ? [...cap.querySelectorAll('.bubble.user.show')].pop() : null;
  [...cap.children].forEach((b) => { if (b !== keep) fade(b); });
  const el = document.createElement('div');
  el.className = 'bubble ' + c.who;
  el.textContent = c.text;
  if (c.detail) { const d = document.createElement('span'); d.className = 'detail'; d.textContent = c.detail; el.appendChild(d); }
  cap.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  capTimer = setTimeout(() => caption(null), c.who === 'confirm' ? 20000 : 9000);
}
function fade(b) { b.classList.remove('show'); setTimeout(() => b.remove(), 400); }
window.orbe.on('caption', caption);

// ---------- mouse: só o orbe é clicável, o resto da janela deixa o clique passar ----------
let over = false;
addEventListener('mousemove', (e) => {
  const r = canvas.getBoundingClientRect();
  const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
  const now = Math.hypot(dx, dy) < r.width * 0.3;
  if (now !== over) { over = now; window.orbe.hover(over); document.body.style.cursor = over ? 'pointer' : 'default'; }
});
addEventListener('mouseleave', () => { if (over) { over = false; window.orbe.hover(false); } });
addEventListener('click', () => { if (over) window.orbe.click(); });
