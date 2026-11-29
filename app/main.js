// main.js — processo principal do Orbe (Electron)
const { app, BrowserWindow, globalShortcut, Tray, Menu, nativeImage, ipcMain, screen } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const readline = require('readline');
const { Brain } = require('./brain');
const pc = require('./pc');
const permissoes = require('./permissoes');
const { Aprendiz, PERFIL_MD } = require('./aprendiz');

const VOZ_DIR = path.join(__dirname, '..', 'voz');
const PY = path.join(VOZ_DIR, '.venv', 'Scripts', 'python.exe');
const { cfg, salvar, DADOS, reChamada, semAcento, Nomes } = require('./config');
const HOTKEY = cfg.atalho;
const LOG_FILE = path.join(DADOS, 'orbe.log');
const W = 440, H = 340;

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
// scripts\vigia.ps1 reabre o Orbe se ele sumir, a não ser que este flag diga que foi fechado de propósito
const PARADO_FLAG = path.join(DADOS, 'parado.flag');
try { fs.unlinkSync(PARADO_FLAG); } catch {}
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// ---------------- config / log ----------------
const saveCfg = salvar;
const log = (...a) => fs.appendFile(LOG_FILE, `[${new Date().toISOString()}] ${a.join(' ')}\n`, () => {});

// ---------------- janela ----------------
let win, tray, hideTimer;
function placeWindow() {
  const wa = screen.getPrimaryDisplay().workArea;
  // sobe acima da área das notificações do Windows (canto inferior direito)
  win.setBounds({ x: wa.x + wa.width - W - 8, y: wa.y + wa.height - H - 8 - (cfg.subir ?? 240), width: W, height: H });
}
function createWindow() {
  win = new BrowserWindow({
    width: W, height: H, show: false, frame: false, transparent: true, resizable: false,
    movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, focusable: false, hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: true },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true, { forward: true });
  placeWindow();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.on('console-message', (e) => log('tela:', e.level, e.message));
  // a tela (orbe) nunca pode sumir: se o renderer cair ou travar, recarrega
  win.webContents.on('render-process-gone', (_e, d) => {
    log('tela caiu', d.reason, '— recarregando');
    setTimeout(() => { try { win.webContents.reload(); } catch (e) { log('recarregar tela falhou', e.message); } }, 1000);
  });
  win.on('unresponsive', () => { log('tela travou — recarregando'); try { win.webContents.forcefullyCrashRenderer(); } catch {} });
  screen.on('display-metrics-changed', placeWindow);
}
const ui = (ch, data) => win && !win.isDestroyed() && win.webContents.send(ch, data);
// reafirma o "sempre no topo" enquanto visível (ganha de outros apps topmost;
// as notificações do Windows ficam numa camada do sistema que app comum não ultrapassa)
let topoTimer = null;
function reafirmarTopo() {
  if (!win || win.isDestroyed() || !win.isVisible()) { clearInterval(topoTimer); topoTimer = null; return; }
  win.setAlwaysOnTop(true, 'screen-saver'); win.moveTop();
}
function showOrb() {
  clearTimeout(hideTimer);
  if (!win.isVisible()) { placeWindow(); win.showInactive(); }
  reafirmarTopo();
  if (!topoTimer) topoTimer = setInterval(reafirmarTopo, 2000);
  ui('visible', true);
}
function hideOrbSoon(ms = 2500) {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { ui('visible', false); setTimeout(() => phase === 'idle' && win.hide(), 700); }, ms);
}

// ---------------- sidecar de voz ----------------
let voz, vozReady = false;
const vozWaiters = { text: null };
function startVoz() {
  voz = spawn(PY, ['-u', path.join(VOZ_DIR, 'voz.py')], { cwd: VOZ_DIR, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', ORBE_NOMES: cfg.nomes.join(','), ORBE_VOZ: cfg.voz, ORBE_TERMOS: cfg.termos }  });
  readline.createInterface({ input: voz.stdout }).on('line', (l) => { try { onVoz(JSON.parse(l)); } catch (e) { log('voz linha inválida', l); } });
  readline.createInterface({ input: voz.stderr }).on('line', (l) => log('voz:', l));
  try { require('os').setPriority(voz.pid, require('os').constants.priority.PRIORITY_ABOVE_NORMAL); } catch {}
  voz.on('exit', (c) => { log('voz saiu', c); vozReady = false; if (!quitting) setTimeout(startVoz, 3000); });
}
const vozCmd = (o) => vozReady && voz.stdin.write(JSON.stringify(o) + '\n');
const wakeOn = () => vozCmd({ cmd: cfg.wakeWord ? 'wake' : 'off' });

function onVoz(e) {
  switch (e.ev) {
    case 'ready': vozReady = true; log('voz pronta'); onVozReady(); break;
    case 'wake':
      // ignora se foi o próprio Orbe dizendo um dos nomes há pouco (ele escuta enquanto fala)
      if (falados.some(f => Date.now() - f.t < 8000 && cfg.nomes.some(n => new RegExp(`\\b${semAcento(n)}\\b`).test(semAcento(f.text))))) { log('wake ignorado: eco da própria voz'); wakeOn(); break; }
      trigger('voz'); break;
    case 'level': ui('level', e.v); break;
    case 'speech': ui('caption', { who: 'user', text: '…' }); break;
    case 'text': {
      const w = vozWaiters.text; vozWaiters.text = null;
      if (w) w(e.text); else onUserText(e.text);
      break;
    }
    case 'audio': onAudio(e.id, e.b64); break;
    case 'error': log('voz erro', e.msg); break;
  }
}

// ---------------- fala: fila ordenada de TTS -> renderer ----------------
let sayId = 0, genStart = 1, nextToPlay = 1, outstanding = 0;
let falados = [];   // frases enviadas para tocar recentemente (para filtrar eco do apelido)
const ready = new Map(), texts = new Map();
let drainWaiters = [];
function say(text) {
  text = text.trim(); if (!text) return;
  const id = ++sayId; outstanding++; texts.set(id, text);
  vozCmd({ cmd: 'say', id, text });
}
function onAudio(id, b64) {
  if (id < genStart) return;                 // áudio de turno interrompido
  ready.set(id, b64);
  while (ready.has(nextToPlay)) {
    falados = [...falados.filter(f => Date.now() - f.t < 30000), { t: Date.now(), text: texts.get(nextToPlay) || '' }];
    ui('play', { id: nextToPlay, b64: ready.get(nextToPlay), text: texts.get(nextToPlay) });
    ready.delete(nextToPlay); texts.delete(nextToPlay); nextToPlay++;
  }
}
function onPlayed(id) {
  if (id < genStart) return;
  outstanding = Math.max(0, outstanding - 1);
  if (outstanding === 0) { const w = drainWaiters; drainWaiters = []; w.forEach(f => f()); afterSpeech(); }
}
const drained = () => outstanding === 0 ? Promise.resolve() : new Promise(r => drainWaiters.push(r));
function stopSpeech() {
  genStart = sayId + 1; nextToPlay = genStart; outstanding = 0;
  ready.clear(); texts.clear();
  const w = drainWaiters; drainWaiters = []; w.forEach(f => f());
  ui('stop');
}

// quebra o texto em frases faladas
let sbuf = '', firstChunk = true;
function cleanForSpeech(s) {
  return s.replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'o link')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*#+\s*/gm, '')
    .replace(/[*_~|>#]/g, '')
    .replace(/\s+/g, ' ');
}
function feedText(delta) {
  sbuf += delta;
  if (/```/.test(sbuf) && (sbuf.match(/```/g) || []).length % 2) return; // bloco de código aberto: espera fechar
  let m;
  while ((m = sbuf.match(/^([\s\S]*?[.!?…;:])(\s+|\n)/)) || (m = sbuf.match(/^([\s\S]*?)\n+/))) {
    const chunk = m[1]; sbuf = sbuf.slice(m[0].length);
    emitChunk(chunk);
  }
  if (firstChunk && sbuf.length > 70) {           // 1ª frase longa: corta na vírgula pra começar a falar logo
    const i = sbuf.lastIndexOf(',', 90);
    if (i > 25) { emitChunk(sbuf.slice(0, i + 1)); sbuf = sbuf.slice(i + 1); }
  }
  if (sbuf.length > 240) { const i = sbuf.lastIndexOf(' ', 220); emitChunk(sbuf.slice(0, i)); sbuf = sbuf.slice(i); }
}
function flushText() { if (sbuf.trim()) emitChunk(sbuf); sbuf = ''; }
function emitChunk(c) {
  const t = cleanForSpeech(c).trim();
  if (t.length > 1) { say(t); firstChunk = false; if (phase === 'thinking') setPhase('speaking'); }
}

// ---------------- cérebro ----------------
const aprendiz = new Aprendiz();
aprendiz.on('log', (s) => log(s));
aprendiz.on('atualizado', (p) => {
  log('aprendiz: perfil atualizado', `(${p.conversas} conversas)`);
  brain.perfilAtualizado(aprendiz.paraPrompt());
  vozCmd({ cmd: 'vocab', text: aprendiz.vocabulario() });
});
const { Classificador, Juiz } = require('./classificador');
const classificador = new Classificador({ aprendidas: () => aprendiz.perfil.confirmacoes || [] });
const juiz = new Juiz();
const brain = new Brain({ confirm: confirmByVoice, perfil: () => aprendiz.paraPrompt(),
  mcp: () => pc.criarServidor({ pedirTexto, ouvirSoletrado, reiniciar }), leitura: [...pc.LEITURA, 'mcp__pc__reiniciar_orbe'] });
brain.on('delta', feedText);
brain.on('flush', flushText);
brain.on('tool', (name) => { log('tool', name); if (outstanding === 0 && phase !== 'confirm') setPhase('thinking'); });
brain.on('done', (r) => {
  flushText(); turnOpen = false; liberadoNoTurno = false; log('turno fim', r.subtype, r.is_error ? 'ERRO' : '', (r.result || '').slice(0, 120));
  if (r.result) aprendiz.registrar('orbe', String(r.result).slice(0, 1500));
  if (r.is_error && /login|auth|401/i.test(String(r.result))) say('Preciso que você faça login de novo no Claude Code.');
  if (outstanding === 0) afterSpeech();
});
brain.on('error', (e) => { log('brain erro', e?.stack || e); turnOpen = false; say('Tive um problema para pensar agora. Tenta de novo?'); });
brain.on('closed', () => log('brain fechado'));
brain.on('log', (s) => log('claude:', String(s).trim().slice(0, 400)));

// ---------------- confirmação falada ----------------
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
function describeTool(name, input) {
  const base = (p) => path.basename(String(p || ''));
  if (name === 'Bash' || name === 'PowerShell')
    return { q: input.description ? `Posso ${lowerFirst(input.description)}?` : 'Posso executar um comando no terminal?', detail: String(input.command || '').slice(0, 160) };
  if (name === 'Edit' || name === 'Write' || name === 'NotebookEdit')
    return { q: `Posso alterar o arquivo ${base(input.file_path || input.notebook_path)}?`, detail: String(input.file_path || '') };
  if (name.startsWith('mcp__pc__')) { const d = pc.descrever(name.slice(9), input); if (d) return d; }
  if (name.startsWith('mcp__')) {
    const parts = name.split('__'); return { q: `Posso usar ${parts.slice(2).join(' ').replace(/_/g, ' ')} do ${parts[1].replace(/^claude_ai_/, '').replace(/_/g, ' ')}?`, detail: name };
  }
  return { q: `Posso usar a ferramenta ${name}?`, detail: JSON.stringify(input).slice(0, 160) };
}
const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1).replace(/[.?!]+$/, '');
let liberadoNoTurno = false;   // "pode fazer tudo": libera as ações restantes deste pedido
async function confirmByVoice(name, input, signal) {
  await drained();
  if (signal?.aborted) return false;
  const { q, detail } = describeTool(name, input);
  log('confirmar', name, detail);
  const acao = name.startsWith('mcp__pc__') ? name.slice(9) : null;
  // 1) pedido explícito do usuário para abrir ("abre o Excel") já é a autorização dessa abertura
  if (acao && acao.startsWith('abrir_') && pedidosRecentes.some(t => VERBO_ABRIR.test(norm(t)))) {
    log('autorizado pelo pedido', name, detail);
    aprendiz.registrar('evento', 'abriu direto (pedido explícito)', { detalhe: `${name}: ${detail}` });
    ui('caption', { who: 'confirm', text: 'Abrindo…', detail });
    return true;
  }
  // 2) permissões permanentes (permissoes.json — só ações de abrir; terminal/edição/SSH sempre perguntam)
  const regra = acao && permissoes.liberado(acao, input);
  if (regra) {
    log('liberado direto', name, detail, `(${regra.alvo || 'qualquer'})`);
    aprendiz.registrar('evento', 'ação liberada permanentemente', { detalhe: `${name}: ${detail}` });
    ui('caption', { who: 'confirm', text: 'Abrindo…', detail });
    return true;
  }
  // 3) o usuário mandou fazer exatamente isso e não é destrutivo -> faz sem perguntar
  if (await juiz.pedido(pedidosRecentes, name, input, `${q} ${detail}`)) {
    if (signal?.aborted) return false;
    log('feito direto (pedido do usuário)', name, detail);
    aprendiz.registrar('evento', 'fez direto (era o pedido dele)', { detalhe: `${name}: ${detail}` });
    ui('caption', { who: 'confirm', text: 'Fazendo…', detail });
    return true;
  }
  if (liberadoNoTurno) {
    aprendiz.registrar('evento', 'ação liberada (pode fazer tudo)', { detalhe: `${name}: ${detail}` });
    ui('caption', { who: 'confirm', text: 'Executando…', detail });
    return true;
  }
  setPhase('confirm');
  ui('caption', { who: 'confirm', text: q, detail });
  say(q); await drained();
  if (signal?.aborted) return false;
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    setPhase('listening');
    const bruta = await listenOnce(8, { silence: 1100 });
    const ans = norm(bruta);
    aprendiz.ultimaResposta = bruta;
    const veredito = await classificador.classificar(q, bruta);
    log('resposta', ans, '→', veredito);
    const yes = veredito === 'sim', no = veredito === 'nao';
    const tudo = yes && /\b(tudo|todas|libera|liberado|pode seguir|segue)\b/.test(ans);
    const sempre = /\b(sempre|direto)\b|nao precisa (de )?(confirma|pergunta)|sem (confirma|pergunta)/.test(ans);
    if (sempre && !/\bnao (pode|abre|abra)\b/.test(ans) && name.startsWith('mcp__pc__abrir_')) {
      const alvoLib = liberarAlvo(name, input);
      permissoes.liberar(acao, alvoLib, 'confirmação por voz');
      log('liberação permanente', acao, alvoLib);
      aprendiz.registrar('evento', 'liberou permanentemente', { detalhe: `${name}: ${detail}` });
      setPhase('thinking'); ui('caption', { who: 'confirm', text: 'Combinado: da próxima vez faço direto.', detail });
      return true;
    }
    if ((yes || tudo) && !no) {
      if (tudo) liberadoNoTurno = true;
      aprendiz.registrar('evento', tudo ? 'autorizou tudo' : 'autorizou ação', { detalhe: `${name}: ${detail}` });
      setPhase('thinking'); ui('caption', { who: 'confirm', text: tudo ? 'Liberado para este pedido.' : 'Autorizado.', detail }); return true;
    }
    if (!ans) break;
    // "não" com instrução junto, outro assunto, ou nova chamada (o apelido):
    // abandona a pergunta e repassa a fala ao Claude como o novo pedido
    const chamou = reChamada().test(ans);
    if ((no && ans.split(' ').length >= 4) || chamou || (veredito === 'outro' && ans.replace(/\s/g, '').length >= 4)) {
      const fala = aprendiz.corrigir(bruta).replace(reChamada('i'), '').trim() || aprendiz.corrigir(bruta);
      pedidosRecentes = [...pedidosRecentes, fala].slice(-3);
      aprendiz.registrar('usuario', fala); aprendiz.registrar('evento', 'respondeu a confirmação com outra instrução', { detalhe: `${name}: ${detail}` });
      ui('caption', { who: 'user', text: fala });
      setPhase('thinking');
      return { ok: false, message: `O usuário não autorizou essa ação; em vez de só responder sim ou não, ele disse: "${fala}". Trate isso como a nova instrução dele (corrija o rumo e siga), sem pedir desculpas longas.` };
    }
    if (no) break;
    say('Não entendi. Pode?'); await drained();
  }
  aprendiz.registrar('evento', 'negou ação', { detalhe: `${name}: ${detail}` });
  setPhase('thinking'); ui('caption', { who: 'confirm', text: 'Não autorizado.', detail });
  return false;
}
// o que fica liberado: o app pelo nome; o site pelo navegador (ou pelo domínio, se não houver navegador)
function liberarAlvo(name, input) {
  if (name === 'mcp__pc__abrir_app') return norm(input.nome);
  if (name === 'mcp__pc__abrir_site') { if (input.navegador) return input.navegador; try { return norm(new URL(/^https?:/.test(input.url) ? input.url : 'https://' + input.url).hostname); } catch { return norm(input.url); } }
  if (name === 'mcp__pc__abrir_caminho') return norm(input.caminho);
  if (name === 'mcp__pc__abrir_sessao_claude') return norm(input.pasta || '');
  return '';
}
let prerollNext = false;
function listenOnce(timeout, extra = {}) {
  if (prerollNext) { extra = { ...extra, preroll: true }; prerollNext = false; }
  return new Promise((res) => { vozWaiters.text = res; vozCmd({ cmd: 'listen', timeout, ...extra }); });
}

// ---------------- entrada alternativa: digitar ou soletrar ----------------
let entradaWin = null;
function pedirTexto(pergunta) {
  return new Promise((res) => {
    if (entradaWin && !entradaWin.isDestroyed()) entradaWin.destroy();
    const wa = screen.getPrimaryDisplay().workArea;
    entradaWin = new BrowserWindow({
      width: 420, height: 112, x: wa.x + wa.width - 420 - 20, y: wa.y + wa.height - H - 112 + 60 - (cfg.subir ?? 240),
      frame: false, transparent: true, resizable: false, skipTaskbar: true, alwaysOnTop: true, show: false,
      backgroundColor: '#00000000', hasShadow: false,
      webPreferences: { preload: path.join(__dirname, 'preload-entrada.js') },
    });
    entradaWin.setAlwaysOnTop(true, 'screen-saver');
    entradaWin.loadFile(path.join(__dirname, 'renderer', 'entrada.html'));
    let feito = false;
    const fim = (t) => {
      if (feito) return; feito = true; clearTimeout(tm); ipcMain.removeListener('entrada', onEnt);
      if (entradaWin && !entradaWin.isDestroyed()) entradaWin.destroy(); entradaWin = null;
      log('digitado:', t || '(cancelado)');
      if (t) { aprendiz.registrar('usuario', t, { via: 'digitado' }); ui('caption', { who: 'user', text: t }); }
      setPhase('thinking'); res(t || '');
    };
    const onEnt = (_e, t) => fim(t);
    ipcMain.on('entrada', onEnt);
    entradaWin.on('closed', () => fim(''));
    const tm = setTimeout(() => fim(''), 120000);
    entradaWin.webContents.once('did-finish-load', () => {
      entradaWin.webContents.send('pergunta', pergunta || 'Digite');
      entradaWin.show(); entradaWin.focus(); entradaWin.webContents.focus();
    });
    setPhase('listening');
  });
}
// ---------- auto-melhoria: reinício seguro ----------
async function reiniciar() {
  const { execFileSync } = require('child_process');
  const erros = [];
  const js = ['main.js', 'config.js', 'brain.js', 'pc.js', 'aprendiz.js', 'permissoes.js', 'classificador.js', 'recursos.js', 'preload.js', 'preload-entrada.js', 'renderer/app.js', 'renderer/entrada.js', '../ui/orb.js'];
  for (const f of js) {
    const p = path.join(__dirname, f);
    if (!fs.existsSync(p)) continue;
    // (renderer/ tem package.json "type":"module", então o --check entende o ESM de lá)
    try { execFileSync('node', ['--check', p], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { erros.push(`${f}: ${String(e.stderr || e.message).split('\n').slice(0, 4).join(' ')}`); }
  }
  try { execFileSync(PY, ['-m', 'py_compile', path.join(VOZ_DIR, 'voz.py')], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { erros.push(`voz.py: ${String(e.stderr || e.message).split('\n').slice(-3).join(' ')}`); }
  if (erros.length) { log('reinício recusado', erros.join(' | ')); return { ok: false, erro: 'sintaxe quebrada, não reiniciei: ' + erros.join(' | ') }; }
  log('reinício pedido pelo próprio Orbe');
  setTimeout(async () => {
    await drained(); say('Reiniciando pra aplicar as mudanças.'); await drained();
    quitting = true;
    app.relaunch({ args: process.argv.slice(1).filter(a => a !== '--login') });
    app.exit(0);
  }, 1500);
  return { ok: true };
}

async function ouvirSoletrado(pergunta) {
  await drained();
  say(pergunta); await drained();
  setPhase('listening');
  // pausas entre letras são longas: espera 2 s de silêncio e até 40 s no total
  const t = await listenOnce(10, { silence: 2000, max: 40 });
  log('soletrado:', t);
  if (t) { aprendiz.registrar('usuario', t, { via: 'soletrado' }); ui('caption', { who: 'user', text: t }); }
  setPhase('thinking');
  return t;
}

// ---------------- ciclo da conversa ----------------
let phase = 'idle', turnOpen = false;
function setPhase(p) {
  phase = p;
  // sempre escutando: pensando/falando, a frase de ativação continua valendo e interrompe
  if (p === 'thinking' || p === 'speaking') wakeOn();
  ui('state', { idle: 'idle', listening: 'listening', thinking: 'thinking', speaking: 'speaking', confirm: 'speaking' }[p]);
}
function listen(followUp = false, preroll = false) {
  setPhase('listening'); showOrb();
  // 1,3 s de silêncio para considerar que ele terminou (o filtro do microfone zera as pausas)
  vozCmd({ cmd: 'listen', timeout: 8, silence: 1300, ...(preroll ? { preroll: true } : {}) });
}
// falas do usuário na conversa atual (o pedido "abre X" pode ter vindo uma ou duas falas antes)
let pedidosRecentes = [];
const VERBO_ABRIR = /\b(abr[aeio]\w*|mostr\w*|entr[ae]r?|acess\w*|inici\w*|carreg\w*|bot[ae] (o|a|no|na)|coloc\w* (o|a|no|na)|quero ver)\b/;
function goIdle() {
  pedidosRecentes = [];
  setPhase('idle'); wakeOn(); hideOrbSoon();
  aprendiz.agendar();          // conversa acabou: aprende em segundo plano
}
function onUserText(raw) {
  raw = (raw || '').trim();
  if (phase !== 'listening') return;
  if (!raw || raw.length < 2) return goIdle();
  // tira a chamada ("fala claudinho,") do começo — é só o chamado
  const text = aprendiz.corrigir(raw).replace(reChamada('i'), '').trim() || aprendiz.corrigir(raw);
  if (/^(obrigad|valeu|tchau|ate mais|pode parar|so isso|era isso)/.test(norm(text))) {
    aprendiz.registrar('usuario', text); aprendiz.registrar('evento', 'encerrou a conversa');
    ui('caption', { who: 'user', text }); endAfter = true; turnOpen = false; setPhase('speaking'); say('Por nada! Tô por aqui.'); return;
  }
  log('usuário:', text);
  aprendiz.registrar('usuario', text, raw !== text ? { bruto: raw } : {});
  pedidosRecentes = [...pedidosRecentes, text].slice(-3);
  ui('caption', { who: 'user', text });
  setPhase('thinking'); firstChunk = true; sbuf = ''; turnOpen = true;
  const enviar = () => brain.send(text).catch(e => brain.emit('error', e));
  const lib = garantirMemoria();
  if (lib) lib.then(() => { anunciarLiberacao(); enviar(); });
  else { anunciarLiberacao(); enviar(); }
}

// ---------- memória: o comando de voz tem prioridade ----------
// Pouca memória livre -> fecha sozinho o menos significante (processos de fundo sem janela)
// e avisa depois. O que tem janela aberta nunca é fechado sem perguntar.
const recursos = require('./recursos');
let liberando = null, liberacaoPendente = null;
function garantirMemoria() {
  if (liberando) return liberando;
  const livre = recursos.livreMB();
  if (livre >= cfg.memMin) return null;
  log('memória baixa:', livre, 'MB livres — liberando');
  liberando = recursos.liberar(cfg.memAlvo).then((r) => {
    log('memória liberada:', r.antes, '→', r.depois, 'MB; fechei', r.fechados.map(f => `${f.nome}(${f.mb}MB)`).join(', ') || 'nada');
    if (r.fechados.length) {
      liberacaoPendente = r;
      aprendiz.registrar('evento', 'fechou processos de fundo por falta de memória', { detalhe: r.fechados.map(f => f.nome).join(', ') });
    }
    return r;
  }).catch((e) => { log('liberar memória erro', e?.message || e); return null; })
    .finally(() => { liberando = null; });
  return liberando;
}
function anunciarLiberacao() {
  const r = liberacaoPendente; liberacaoPendente = null;
  if (!r) return;
  const nomes = [...new Set(r.fechados.map(f => recursos.falado(f.nome)))];
  const lista = nomes.length > 1 ? nomes.slice(0, -1).join(', ') + ' e ' + nomes.at(-1) : nomes[0];
  say(`Tava sem memória, então fechei ${lista}.`);
}
let endAfter = false;
function afterSpeech() {
  if (turnOpen || phase === 'confirm' || phase === 'listening') return;
  if (endAfter) { endAfter = false; return goIdle(); }
  if (phase === 'speaking' || phase === 'thinking') listen(true);   // conversa continua sem precisar chamar de novo
}
function trigger(src) {
  log('gatilho', src, 'fase', phase);
  if (phase === 'idle') { garantirMemoria(); vozCmd({ cmd: 'off' }); ui('caption', null); return listen(false); }
  if (phase === 'listening') { vozCmd({ cmd: 'off' }); vozWaiters.text?.(''); vozWaiters.text = null; turnOpen = false; return goIdle(); }
  // pensando / falando / confirmando -> interrompe e escuta
  aprendiz.registrar('evento', phase === 'speaking' ? 'interrompeu a resposta falada' : 'interrompeu enquanto pensava');
  stopSpeech(); turnOpen = false; liberadoNoTurno = false;
  if (vozWaiters.text) { vozWaiters.text(''); vozWaiters.text = null; }
  brain.interrupt();
  listen(false);
}

// ---------------- inicialização ----------------
let quitting = false;
const isLogin = process.argv.includes('--login');
function onVozReady() {
  if (aprendiz.vocabulario()) vozCmd({ cmd: 'vocab', text: aprendiz.vocabulario() });
  if (isLogin && cfg.loginGreeting && !greeted) {
    greeted = true;
    const h = new Date().getHours();
    const s = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
    showOrb(); setPhase('speaking');
    say(`${s}! Tô por aqui, é só me chamar.`);
  } else if (phase === 'idle') wakeOn();
}
let greeted = false;

function buildTray() {
  const img = nativeImage.createFromPath(path.join(__dirname, 'icone.png')).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip(`Orbe — ${HOTKEY.replace(/Control/, 'Ctrl').replace(/Space/, 'Espaço')} ou ${Nomes()}`);
  const refresh = () => tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Conversar  (${HOTKEY.replace(/Control/, 'Ctrl').replace(/Space/, 'Espaço')})`, click: () => trigger('tray') },
    { type: 'separator' },
    { label: `Ouvir ${Nomes()}`, type: 'checkbox', checked: cfg.wakeWord, click: (i) => { cfg.wakeWord = i.checked; saveCfg(); if (phase === 'idle') wakeOn(); } },
    { label: 'Iniciar com o Windows', type: 'checkbox', checked: app.getLoginItemSettings(loginOpts()).openAtLogin, click: (i) => setLogin(i.checked) },
    { label: 'Saudação no login', type: 'checkbox', checked: cfg.loginGreeting, click: (i) => { cfg.loginGreeting = i.checked; saveCfg(); } },
    { type: 'separator' },
    { label: 'Nova conversa (esquecer contexto)', click: () => { stopSpeech(); brain.reset(); goIdle(); } },
    { label: 'O que aprendi sobre você', click: () => require('electron').shell.openPath(PERFIL_MD) },
    { label: 'Permissões permanentes', click: () => { permissoes.ler(); require('electron').shell.openPath(permissoes.ARQ); } },
    { label: 'Esquecer o que aprendi', click: () => { aprendiz.esquecer(); brain.reset(); } },
    { label: 'Abrir log', click: () => require('electron').shell.openPath(LOG_FILE) },
    // "Sair" é de propósito: avisa o vigia para não reabrir (o flag some no próximo início)
    { label: 'Sair', click: () => { quitting = true; try { fs.writeFileSync(PARADO_FLAG, new Date().toISOString()); } catch {} app.quit(); } },
  ]));
  refresh();
  tray.on('click', () => trigger('tray'));
}
const loginOpts = () => ({ path: process.execPath, args: [path.resolve(__dirname), '--login'] });
function setLogin(on) { app.setLoginItemSettings({ ...loginOpts(), openAtLogin: on }); }

ipcMain.on('played', (_e, id) => onPlayed(id));
ipcMain.on('hover', (_e, over) => win.setIgnoreMouseEvents(!over, { forward: true }));
ipcMain.on('click', () => trigger('clique'));
ipcMain.on('log', (_e, s) => log('tela:', s));
// interrupção por voz: a tela detectou o usuário falando por cima (com cancelamento de eco)
ipcMain.on('bargein', () => {
  if (phase !== 'speaking' && phase !== 'confirm') return;
  log('interrompido por voz (fase', phase + ')');
  // respondendo por cima do "Posso…?": só para de falar; a confirmação segue e ouve a resposta
  if (phase === 'confirm') { prerollNext = true; stopSpeech(); return; }
  aprendiz.registrar('evento', 'interrompeu falando por cima');
  stopSpeech(); turnOpen = false; liberadoNoTurno = false; endAfter = false;
  if (vozWaiters.text) { vozWaiters.text(''); vozWaiters.text = null; }
  brain.interrupt();
  listen(false, true);   // aproveita o começo da fala (preroll)
});

// /orbe:resumo do Claude Code: scripts\falar.ps1 chama "electron app --falar-arquivo=<txt>"
// e o Orbe fala o texto (aparece, fala e some). Espera se estiver no meio de uma conversa.
function falarArquivo(arq, tentativa = 0) {
  if (!vozReady || phase !== 'idle') {
    if (tentativa < 40) setTimeout(() => falarArquivo(arq, tentativa + 1), 3000);
    else log('resumo descartado: Orbe ocupado');
    return;
  }
  let t = '';
  try { t = fs.readFileSync(arq, 'utf8').replace(/^﻿/, '').trim(); } catch (e) { return log('resumo: não li', arq, e.message); }
  if (!t) return;
  log('falar resumo:', t.slice(0, 120));
  showOrb(); ui('caption', null);
  setPhase('speaking'); endAfter = true; turnOpen = false; firstChunk = true; sbuf = '';
  feedText(t + '\n'); flushText();
  if (outstanding === 0) { endAfter = false; goIdle(); }
}
app.on('second-instance', (_e, argv) => {
  if (argv.includes('--vigia')) return;            // vigia chegou atrasado: já estou rodando
  const a = argv.find(x => x.startsWith('--falar-arquivo='));
  if (a) return falarArquivo(a.slice('--falar-arquivo='.length).replace(/^"|"$/g, ''));
  trigger('atalho');
});
app.whenReady().then(() => {
  // a voz tem prioridade no PC
  try { require('os').setPriority(process.pid, require('os').constants.priority.PRIORITY_ABOVE_NORMAL); } catch {}
  createWindow();
  buildTray();
  if (!cfg.loginSet) { setLogin(true); cfg.loginSet = true; saveCfg(); }
  if (!globalShortcut.register(HOTKEY, () => trigger('atalho'))) log('atalho', HOTKEY, 'indisponível');
  startVoz();
  setTimeout(() => brain.start().catch(e => log('brain start', e?.stack || e)), isLogin ? 15000 : 1500); // pré-aquece
  setTimeout(() => { classificador.aquecer(); juiz.aquecer(); }, isLogin ? 25000 : 6000);
  log('Orbe iniciado', isLogin ? '(login)' : '');
});
app.on('window-all-closed', (e) => e.preventDefault());
app.on('will-quit', () => { globalShortcut.unregisterAll(); try { vozCmd({ cmd: 'quit' }); voz?.kill(); } catch {} brain.reset(); classificador.fechar(); juiz.fechar(); });
