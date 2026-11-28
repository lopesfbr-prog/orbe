// permissoes.js — lista persistente do que o Orbe pode fazer sem perguntar.
// Só ações de ABRIR (apps, sites, pastas, sessões do Claude) podem entrar aqui.
// Terminal, edição de arquivos e SSH sempre pedem confirmação falada.
const fs = require('fs');
const path = require('path');

const ARQ = path.join(require('./config').DADOS, 'permissoes.json');
const ACOES = {
  abrir_app: 'abrir aplicativo',
  abrir_site: 'abrir site',
  abrir_caminho: 'abrir pasta ou arquivo',
  abrir_sessao_claude: 'abrir sessão do Claude',
};
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 .\-:/\\]+/g, ' ').replace(/\s+/g, ' ').trim();

const PADRAO = {
  _leia: 'Ações que o Orbe faz sem perguntar. "alvo" vazio = qualquer alvo daquela ação. Só ações de abrir; terminal/edição/SSH sempre perguntam.',
  liberados: [],
};

function ler() {
  try { return JSON.parse(fs.readFileSync(ARQ, 'utf8')); }
  catch { fs.writeFileSync(ARQ, JSON.stringify(PADRAO, null, 2)); return JSON.parse(JSON.stringify(PADRAO)); }
}
function gravar(d) { fs.writeFileSync(ARQ, JSON.stringify(d, null, 2)); }

// a ação (sem o prefixo mcp__pc__) com esse input está liberada?
function liberado(acao, input) {
  if (!ACOES[acao]) return null;
  const alvo = norm(JSON.stringify(input));
  return ler().liberados.find(r => r.acao === acao && (!r.alvo || alvo.includes(norm(r.alvo)))) || null;
}

function liberar(acao, alvo, origem = 'voz') {
  if (!ACOES[acao]) throw new Error('só ações de abrir podem ser liberadas: ' + Object.keys(ACOES).join(', '));
  const d = ler(); alvo = norm(alvo);
  d.liberados = d.liberados.filter(r => !(r.acao === acao && norm(r.alvo) === alvo));
  d.liberados.push({ acao, alvo, desde: new Date().toISOString().slice(0, 10), origem });
  gravar(d);
}

function revogar(acao, alvo) {
  const d = ler(); const antes = d.liberados.length; alvo = norm(alvo);
  d.liberados = d.liberados.filter(r => !(r.acao === acao && (!alvo || norm(r.alvo) === alvo || norm(r.alvo).includes(alvo))));
  gravar(d); return antes - d.liberados.length;
}

function descrever() {
  const l = ler().liberados;
  return l.length ? l.map(r => `${ACOES[r.acao] || r.acao}: ${r.alvo || 'qualquer um'}`).join('\n') : 'nenhuma permissão permanente';
}

module.exports = { ARQ, ACOES, liberado, liberar, revogar, descrever, ler };
