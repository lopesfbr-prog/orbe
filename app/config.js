// config.js — configuração e caminhos do Orbe, num lugar só.
// Arquivo do usuário: %APPDATA%\orbe\orbe.json (criado na primeira execução).
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

let DADOS;
try { DADOS = require('electron').app.getPath('userData'); }          // %APPDATA%\orbe
catch { DADOS = path.join(process.env.APPDATA || os.homedir(), 'orbe'); } // fora do Electron (testes)
fs.mkdirSync(DADOS, { recursive: true });

const CODIGO = path.resolve(__dirname, '..');   // onde o Orbe está instalado (app/, ui/, voz/)
const ARQ = path.join(DADOS, 'orbe.json');

const PADRAO = {
  nomes: ['claudinho', 'orbe'], // chamam o Orbe, sozinhos ou com "fala" antes (precisam existir no Vosk pt)
  wakeWord: true,              // ouvir a frase de ativação
  atalho: 'Control+Alt+Space',
  voz: 'pt-BR-AntonioNeural',  // qualquer voz pt-BR do edge-tts (ex.: pt-BR-FranciscaNeural)
  modelo: 'sonnet',            // modelo do cérebro (sonnet, opus, haiku)
  workspace: os.homedir(),     // pasta onde o Claude trabalha e onde abre as sessões
  termos: 'Claude, Chrome',    // nomes que ajudam a transcrição
  subir: 240,                  // px acima do canto inferior direito (fica fora das notificações)
  loginGreeting: true,
  memMin: 800,                 // MB livres abaixo disso: fecha processos de fundo sem janela
  memAlvo: 1500,               // ...até chegar a isto
};

function ler() {
  let c = {};
  try { c = JSON.parse(fs.readFileSync(ARQ, 'utf8')); } catch {}
  // config da 0.1 (apelido único) continua valendo
  if (!c.nomes && c.apelido) c.nomes = [c.apelido];
  delete c.apelido; delete c.chamada;
  return { ...PADRAO, ...c };
}
const cfg = ler();
function salvar() { fs.writeFileSync(ARQ, JSON.stringify(cfg, null, 2)); }
if (!fs.existsSync(ARQ)) salvar();

// claude.exe do Claude Code (login da assinatura): config > PATH > instalação padrão
function claudeExe() {
  if (cfg.claude && fs.existsSync(cfg.claude)) return cfg.claude;
  const padrao = path.join(os.homedir(), '.local', 'bin', 'claude.exe');
  if (fs.existsSync(padrao)) return padrao;
  try {
    const achados = execFileSync('where.exe', ['claude'], { windowsHide: true, encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
    return achados.find(p => /\.exe$/i.test(p)) || achados[0];
  } catch { return padrao; }
}

const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// regex que casa "(fala) <nome>" no começo de uma fala normalizada (sem acentos)
const semAcento = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
function reChamada(flags = '') {
  const nomes = cfg.nomes.map(n => escRe(semAcento(n))).join('|');
  return new RegExp(`^\\s*(fala\\s*,?\\s*)?(${nomes})\\b[\\s,.!?]*`, flags);
}
const cap = (n) => n.charAt(0).toUpperCase() + n.slice(1);
const Apelido = () => cap(cfg.nomes[0] || 'Claude');
const Nomes = () => cfg.nomes.map(n => `"${cap(n)}"`).join(' ou ');   // "Claudinho" ou "Orbe"

module.exports = { cfg, salvar, DADOS, CODIGO, claudeExe, reChamada, Apelido, Nomes, semAcento };
