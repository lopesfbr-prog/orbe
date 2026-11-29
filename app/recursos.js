// recursos.js — memória do notebook. Pedido do usuário (29/11/2026): o comando de voz tem
// prioridade. Se faltar memória para o Orbe agir, falar e pensar, ele fecha sozinho o que
// é menos significante; se faltar para o que foi pedido, ele pergunta o que fechar.
const os = require('os');
const { execFile } = require('child_process');

const MB = 1024 * 1024;
const livreMB = () => Math.round(os.freemem() / MB);
const totalMB = () => Math.round(os.totalmem() / MB);

// Sacrificáveis, do menos para o mais significante. Só processos SEM janela aberta.
// 1: companheiros de fundo, sem dado do usuário (vários o Windows reabre sozinho)
const NIVEL1 = ['phoneexperiencehost', 'crossdeviceservice', 'yourphone', 'copilotapp', 'copilotapphost',
  'widgets', 'widgetservice', 'gamebar', 'gamebarftserver', 'xboxpcapp', 'xboxgamebarwidgets',
  'searchhost', 'startmenuexperiencehost', 'lockapp', 'm365copilot'];
// navegadores e apps "residentes" que ficaram rodando sem NENHUMA janela
const SEM_JANELA = ['msedge', 'chrome', 'brave', 'firefox', 'opera', 'ms-teams', 'teams', 'discord', 'slack', 'spotify'];
// 2: sincronização de nuvem (pausa o sync até reabrir)
const NIVEL2 = ['onedrive', 'googledrivefs', 'dropbox', 'icloudservices', 'icloud'];
// nunca: sistema, antivírus, o próprio Orbe/Claude, terminais
const NUNCA = /^(system|idle|registry|smss|csrss|wininit|winlogon|services|lsass|svchost|dwm|explorer|fontdrvhost|memory compression|msmpeng|nissrv|securityhealth\w*|audiodg|ctfmon|sihost|taskhostw|runtimebroker|electron|claude|node|python|powershell|pwsh|windowsterminal|openconsole|conhost|cmd)$/i;

function processos() {
  const ps = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Process | Select-Object Name,Id,@{n='MB';e={[int]($_.WorkingSet64/1MB)}},@{n='Janela';e={[int64]$_.MainWindowHandle -ne 0}},MainWindowTitle | ConvertTo-Json -Compress";
  return new Promise((res) => execFile('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, maxBuffer: 16 << 20, timeout: 15000 },
    (e, out) => { try { res(JSON.parse(out)); } catch { res([]); } }));
}

// agrupa por nome: um app = todos os processos dele
function agrupar(lista) {
  const g = new Map();
  for (const p of lista) {
    const n = String(p.Name).toLowerCase();
    const a = g.get(n) || { nome: p.Name, ids: [], mb: 0, janela: false, titulo: '' };
    a.ids.push(p.Id); a.mb += p.MB || 0;
    if (p.Janela) { a.janela = true; if (!a.titulo && p.MainWindowTitle) a.titulo = p.MainWindowTitle; }
    g.set(n, a);
  }
  return [...g.values()];
}

const matar = (ids) => new Promise((res) => execFile('taskkill.exe', ['/F', ...ids.flatMap(i => ['/PID', String(i)])], { windowsHide: true }, () => res()));

// 1) libera memória sozinho, até "alvo" MB livres. Devolve os nomes amigáveis do que fechou.
async function liberar(alvo = 1500, simular = false) {
  const antes = livreMB();
  if (antes >= alvo && !simular) return { fechados: [], antes, depois: antes };
  const apps = agrupar(await processos()).filter(a => !NUNCA.test(a.nome) && !a.janela);
  const nivel = (a) => { const n = a.nome.toLowerCase(); return NIVEL1.includes(n) ? 1 : SEM_JANELA.includes(n) ? 1.5 : NIVEL2.includes(n) ? 2 : 9; };
  const fila = apps.filter(a => nivel(a) < 9).sort((x, y) => nivel(x) - nivel(y) || y.mb - x.mb);
  const fechados = [];
  let estimado = antes;
  for (const a of fila) {
    if (estimado >= alvo && !simular) break;
    if (!simular) await matar(a.ids);
    fechados.push({ nome: a.nome, mb: a.mb });
    estimado += a.mb;
  }
  await new Promise(r => setTimeout(r, 800));
  return { fechados, antes, depois: livreMB() };
}

// 2) para o cérebro decidir o que perguntar: memória e os apps abertos (com janela) que mais gastam
async function situacao() {
  const apps = agrupar(await processos()).filter(a => a.janela && !NUNCA.test(a.nome)).sort((x, y) => y.mb - x.mb).slice(0, 8);
  return { livreMB: livreMB(), totalMB: totalMB(), apps: apps.map(a => ({ processo: a.nome, titulo: a.titulo, mb: a.mb })) };
}

// fecha um app educadamente (como clicar no X); força só se pedido
function fecharApp(processo, forcar = false) {
  const nome = String(processo).replace(/\.exe$/i, '').replace(/'/g, "''");
  const ps = forcar
    ? `$p = Get-Process -Name '${nome}' -ErrorAction SilentlyContinue; if (-not $p) { 'nenhum'; exit }; $p | ForEach-Object { taskkill /F /PID $_.Id | Out-Null }; 'forcado ' + $p.Count`
    : `$p = Get-Process -Name '${nome}' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }; if (-not $p) { 'nenhum'; exit }; $p | ForEach-Object { [void]$_.CloseMainWindow() }; Start-Sleep 4; $r = Get-Process -Name '${nome}' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }; if ($r) { 'aberto ' + ($r | Select-Object -First 1).MainWindowTitle } else { 'fechado' }`;
  return new Promise((res) => execFile('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, timeout: 20000 }, (e, out) => res(String(out || e?.message || '').trim())));
}

// nomes falados dos processos mais comuns
const FALADO = { phoneexperiencehost: 'o Phone Link', crossdeviceservice: 'o serviço de celular', copilotapp: 'o Copilot', copilotapphost: 'o Copilot',
  widgets: 'os widgets', widgetservice: 'os widgets', msedge: 'o Edge em segundo plano', chrome: 'o Chrome em segundo plano', brave: 'o Brave em segundo plano',
  onedrive: 'o OneDrive', googledrivefs: 'o Google Drive', searchhost: 'a busca do Windows', startmenuexperiencehost: 'o menu iniciar', gamebar: 'a Xbox Game Bar',
  'ms-teams': 'o Teams', teams: 'o Teams', spotify: 'o Spotify', discord: 'o Discord' };
const falado = (n) => FALADO[String(n).toLowerCase()] || n;

module.exports = { livreMB, totalMB, liberar, situacao, fecharApp, falado };
