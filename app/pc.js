// pc.js — "mãos" do Orbe no Windows: ferramentas MCP embutidas (in-process).
// As de ação passam pela confirmação falada (canUseTool); as de consulta são liberadas.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { shell } = require('electron');

const { cfg, CODIGO } = require('./config');
const RAIZ = cfg.workspace;
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

// ---------- catálogo de apps do Menu Iniciar ----------
let apps = [];
function carregarApps() {
  execFile('powershell.exe', ['-NoProfile', '-Command',
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress'],
    { windowsHide: true, maxBuffer: 8 << 20 }, (err, out) => {
      if (err) return;
      try { apps = JSON.parse(out).map(a => ({ nome: a.Name, id: a.AppID, n: norm(a.Name) })); } catch {}
    });
}
carregarApps();
setInterval(carregarApps, 30 * 60 * 1000);

const APELIDOS = {
  'navegador': null, 'browser': null, 'internet': null,               // null = navegador padrão
  'chrome': 'google chrome', 'edge': 'microsoft edge', 'firefox': 'firefox',
  'terminal': 'terminal', 'prompt': 'terminal', 'powershell': 'windows powershell',
  'explorador': 'explorador de arquivos', 'arquivos': 'explorador de arquivos', 'explorer': 'explorador de arquivos',
  'notas': 'bloco de notas', 'notepad': 'bloco de notas', 'calculadora': 'calculadora',
  'configuracoes': 'configuracoes', 'vscode': 'visual studio code', 'vs code': 'visual studio code', 'code': 'visual studio code',
  'word': 'word', 'excel': 'excel', 'outlook': 'outlook', 'teams': 'teams', 'whatsapp': 'whatsapp',
};

function acharApp(nome) {
  let q = norm(nome);
  if (q in APELIDOS) q = APELIDOS[q] ?? q;
  if (!apps.length) return { erro: 'catálogo de apps ainda carregando' };
  const exato = apps.filter(a => a.n === q);
  if (exato.length) return { app: exato[0] };
  const comeca = apps.filter(a => a.n.startsWith(q));
  if (comeca.length === 1) return { app: comeca[0] };
  const contem = apps.filter(a => a.n.includes(q));
  if (contem.length === 1) return { app: contem[0] };
  const cands = (comeca.length ? comeca : contem.length ? contem
    : apps.map(a => ({ a, s: q.split(' ').filter(w => w.length > 2 && a.n.includes(w)).length })).filter(x => x.s).sort((x, y) => y.s - x.s).map(x => x.a)).slice(0, 6);
  if (cands.length === 1) return { app: cands[0] };
  // prefere o mais curto quando um nome contém o outro (ex.: "Excel" vs "Excel Viewer")
  if (cands.length > 1 && cands.every(c => c.n.includes(cands.reduce((m, x) => x.n.length < m.n.length ? x : m).n)))
    return { app: cands.reduce((m, x) => x.n.length < m.n.length ? x : m) };
  return { candidatos: cands.map(c => c.nome) };
}

// traz a janela recém-aberta para a frente (o Windows só a faria piscar na barra de tarefas)
function trazerFrente({ processo = '', titulo = '', segundos = 10 } = {}) {
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'frente.ps1'), '-Segundos', String(segundos)];
  if (processo) args.push('-Processo', processo);
  if (titulo) args.push('-Titulo', titulo);
  return new Promise(r => execFile('powershell.exe', args, { windowsHide: true, timeout: (segundos + 5) * 1000 },
    (err, out) => r(!err && /frente/.test(String(out)))));
}
// navegador padrão do Windows -> nome do processo
function processoNavegadorPadrao() {
  const chave = 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice';
  return new Promise(r => execFile('reg', ['query', chave, '/v', 'ProgId'], { windowsHide: true }, (e, out) => {
    const p = String(out || '');
    r(/Chrome/i.test(p) ? 'chrome' : /Firefox/i.test(p) ? 'firefox' : /Brave/i.test(p) ? 'brave' : 'msedge');
  }));
}
// palavra mais característica do nome do app para achar a janela pelo título ("Google Chrome" -> "Chrome")
const tituloDe = (nome) => String(nome).replace(/^(microsoft|google|adobe)\s+/i, '').split(/\s+/)[0];

const solto = (cmd, args, opts = {}) => { const p = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false, ...opts }); p.unref(); return p; };
const psq = (s) => "'" + String(s).replace(/'/g, "''") + "'";

function acharPasta(pasta) {
  if (!pasta) return RAIZ;
  if (/^[a-z]:\\/i.test(pasta) && fs.existsSync(pasta)) return pasta;
  const subs = fs.readdirSync(RAIZ, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.')).map(d => d.name);
  const q = norm(pasta);
  let achou = subs.find(s => norm(s) === q) || subs.find(s => norm(s).startsWith(q))
    || subs.find(s => norm(s).includes(q)) || subs.find(s => norm(s).length > 2 && q.includes(norm(s)));
  if (!achou) {
    // procura numa tabela "| `pasta` | descrição |" do CLAUDE.md do workspace (ex.: "financeiro" -> fin)
    try {
      const md = fs.readFileSync(path.join(RAIZ, 'CLAUDE.md'), 'utf8');
      for (const m of md.matchAll(/^\|\s*`([^`]+)`\s*\|\s*(.+?)\s*\|\s*$/gm)) {
        const nome = m[1].split('/')[0];
        if (subs.includes(nome) && norm(m[2]).split(' ').some(w => w.length > 2 && (w === q || q.split(' ').includes(w)))) { achou = nome; break; }
      }
    } catch {}
  }
  return achou ? path.join(RAIZ, achou) : null;
}

// ---------- descrição falada de cada ação (usada na confirmação) ----------
function descrever(acao, a) {
  switch (acao) {
    case 'abrir_app': return { q: `Posso abrir ${a.nome}?`, detail: `abrir app: ${a.nome}` };
    case 'abrir_site': return { q: `Posso abrir ${a.descricao || 'o site'}${a.navegador ? ' no ' + a.navegador : ''}?`, detail: a.url };
    case 'abrir_caminho': return { q: `Posso abrir ${path.basename(a.caminho) || a.caminho}?`, detail: a.caminho };
    case 'abrir_sessao_claude': return { q: `Posso abrir uma sessão do Claude na pasta ${a.pasta || 'raiz'}${a.pedido ? ', já com o pedido' : ''}?`, detail: `wt → claude em ${a.pasta || RAIZ}${a.pedido ? '\n' + a.pedido : ''}` };
    case 'fechar_app': return { q: a.forcar ? `Posso forçar ${a.descricao || a.processo} a fechar?` : `Posso fechar ${a.descricao || a.processo}?`, detail: `fechar ${a.processo}${a.forcar ? ' (forçado)' : ''}` };
  }
  return null;
}

// ---------- soletração falada -> texto ----------
const LETRAS = {
  a: 'a', ah: 'a', be: 'b', bê: 'b', ce: 'c', cê: 'c', se: 'c', de: 'd', dê: 'd', e: 'e', é: 'e', eh: 'e', efe: 'f',
  ge: 'g', gê: 'g', je: 'g', aga: 'h', agá: 'h', i: 'i', jota: 'j', ka: 'k', cá: 'k', ca: 'k', ele: 'l', eme: 'm',
  ene: 'n', o: 'o', ó: 'o', oh: 'o', pe: 'p', pê: 'p', que: 'q', quê: 'q', erre: 'r', ere: 'r', esse: 's', es: 's',
  te: 't', tê: 't', u: 'u', ve: 'v', vê: 'v', dablio: 'w', dáblio: 'w', dabliu: 'w', dabliú: 'w', xis: 'x', ipsilon: 'y',
  ípsilon: 'y', ipslon: 'y', ze: 'z', zê: 'z',
  ponto: '.', traco: '-', traço: '-', hifen: '-', hífen: '-', menos: '-', barra: '/', arroba: '@', underline: '_', underscore: '_',
  zero: '0', um: '1', uma: '1', dois: '2', duas: '2', tres: '3', três: '3', quatro: '4', cinco: '5', seis: '6',
  sete: '7', oito: '8', nove: '9',
};
const IGNORAR = new Set(['letra', 'de', 'do', 'da', 'e', 'o', 'a', 'com']); // só quando ambíguos no meio de palavras
function soletrar(texto) {
  const toks = String(texto).toLowerCase().replace(/[,;!?]/g, ' ').replace(/(\S)\.(?=\s|$)/g, '$1 ').split(/\s+/).filter(Boolean);
  let out = '';
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t === 'letra') continue;
    if (t === 'com' && out.endsWith('.')) { out += 'com'; continue; }        // "ponto com"
    if (t in LETRAS) { out += LETRAS[t]; continue; }
    if (/^[a-z0-9.\-]$/.test(t)) { out += t; continue; }
    if (/^[a-z0-9.\-]+$/.test(t) && t.length <= 4) { out += t; continue; }  // "br", "io", "net" ditos como sílaba
    if (IGNORAR.has(t)) continue;
    out += t;                                                                // palavra dita inteira
  }
  return out.replace(/\.{2,}/g, '.');
}

async function criarServidor(hooks = {}) {
  const permissoes = require('./permissoes');
  const { createSdkMcpServer, tool } = await import('@anthropic-ai/claude-agent-sdk');
  const { z } = require('zod');
  const ok = (t) => ({ content: [{ type: 'text', text: t }] });
  const erro = (t) => ({ content: [{ type: 'text', text: t }], isError: true });

  return createSdkMcpServer({
    name: 'pc',
    version: '1.0.0',
    instructions: 'Ferramentas para agir no notebook Windows do usuário. Prefira estas às de terminal para abrir apps, sites, pastas e sessões do Claude. Toda ação é confirmada por voz pelo Orbe antes de executar.',
    tools: [
      tool('listar_apps', 'Lista apps instalados (Menu Iniciar) cujo nome contém o filtro. Use para descobrir o nome exato antes de abrir_app.',
        { filtro: z.string().describe('parte do nome, ex.: "chrome", "office"') },
        async ({ filtro }) => {
          const q = norm(filtro);
          const r = apps.filter(a => a.n.includes(q)).slice(0, 25).map(a => a.nome);
          return ok(r.length ? r.join('\n') : 'nenhum app com esse nome');
        }, { alwaysLoad: true }),
      tool('listar_pastas', `Lista as subpastas do workspace ${RAIZ} (onde se abre sessões do Claude).`, {},
        async () => ok(fs.readdirSync(RAIZ, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.')).map(d => d.name).join('\n')), { alwaysLoad: true }),
      tool('pedir_texto', 'Abre um campinho de texto na tela para o usuário DIGITAR algo (ex.: o endereço de um site que você não entendeu pela voz). Espera ele digitar e devolve o texto. Use quando ele escolher digitar.',
        { pergunta: z.string().describe('o que mostrar acima do campo, ex.: "Digite o site"') },
        async ({ pergunta }) => {
          const t = await hooks.pedirTexto?.(pergunta);
          return t ? ok(`o usuário digitou: ${t}`) : erro('o usuário cancelou ou não digitou nada');
        }, { alwaysLoad: true }),
      tool('ouvir_soletrado', 'Ouve o usuário SOLETRAR algo letra por letra ("a, u, tê, ó, ponto, i, ó") e devolve o texto montado. Use quando ele escolher soletrar. Depois leia de volta o resultado e confirme antes de usar.',
        { pergunta: z.string().optional().describe('frase falada antes de ouvir, ex.: "Pode soletrar o site."') },
        async ({ pergunta }) => {
          const bruto = await hooks.ouvirSoletrado?.(pergunta || 'Pode soletrar, letra por letra.');
          if (!bruto) return erro('não ouvi nada');
          return ok(`montado: ${soletrar(bruto)}\n(transcrição bruta: "${bruto}")`);
        }, { alwaysLoad: true }),
      tool('reiniciar_orbe', `Reinicia o próprio Orbe para aplicar mudanças feitas no código dele (${CODIGO}). Antes confere a sintaxe de todos os arquivos; se algo estiver quebrado, NÃO reinicia e devolve o erro para você corrigir. Use no fim, depois de terminar e confirmar as edições.`, {},
        async () => {
          const r = await hooks.reiniciar?.();
          return r?.ok ? ok('reiniciando em instantes (a conversa atual será encerrada)') : erro(r?.erro || 'não foi possível reiniciar');
        }, { alwaysLoad: true }),
      tool('listar_permissoes', 'Lista as ações que o Orbe faz sem pedir confirmação (permissões permanentes).', {},
        async () => ok(permissoes.descrever()), { alwaysLoad: true }),
      tool('liberar_sempre', 'Registra uma permissão permanente quando o usuário disser que pode sempre fazer algo sem perguntar (ex.: "pode sempre abrir o Excel"). Só ações de abrir.',
        { acao: z.enum(['abrir_app', 'abrir_site', 'abrir_caminho', 'abrir_sessao_claude']), alvo: z.string().describe('nome do app, domínio/navegador do site, caminho ou pasta; vazio = qualquer') },
        async ({ acao, alvo }) => { try { permissoes.liberar(acao, alvo); return ok(`liberado: ${acao} ${alvo || '(qualquer)'}`); } catch (e) { return erro(e.message); } },
        { alwaysLoad: true }),
      tool('revogar_permissao', 'Remove uma permissão permanente (o usuário quer que você volte a perguntar).',
        { acao: z.enum(['abrir_app', 'abrir_site', 'abrir_caminho', 'abrir_sessao_claude']), alvo: z.string().optional() },
        async ({ acao, alvo }) => { const n = permissoes.revogar(acao, alvo || ''); return n ? ok(`removidas ${n}`) : erro('não havia essa permissão'); },
        { alwaysLoad: true }),
      tool('memoria', 'Mostra a memória livre do PC e os apps abertos (com janela) que mais consomem. Use antes de pedidos pesados (abrir app grande, várias abas, rodar build, vídeo) para ver se há recurso.', {},
        async () => {
          const s = await require('./recursos').situacao();
          return ok(`livre: ${s.livreMB} MB de ${s.totalMB} MB\napps abertos que mais gastam:\n` + s.apps.map(a => `- ${a.processo} (${a.mb} MB)${a.titulo ? ': ' + a.titulo.slice(0, 60) : ''}`).join('\n'));
        }, { alwaysLoad: true }),
      tool('fechar_app', 'Fecha um app aberto educadamente (como clicar no X: o app pode pedir para salvar). forcar=true só se o usuário mandar forçar ou o app não fechar.',
        { processo: z.string().describe('nome do processo, ex.: "brave", "EXCEL"'), descricao: z.string().optional().describe('nome falado, ex.: "o Brave"'), forcar: z.boolean().optional() },
        async ({ processo, forcar }) => {
          const r = await require('./recursos').fecharApp(processo, !!forcar);
          if (r === 'fechado' || r.startsWith('forcado')) return ok(`${processo}: ${r}`);
          if (r === 'nenhum') return erro(`nenhum ${processo} aberto`);
          return erro(`${processo} continua aberto (talvez pedindo para salvar): ${r}`);
        }, { alwaysLoad: true }),
      tool('trazer_para_frente', 'Traz para a frente a janela de um app já aberto (ou que você acabou de abrir por PowerShell), pelo nome do processo e/ou parte do título. Ex.: {titulo:"Excel"}.',
        { processo: z.string().optional(), titulo: z.string().optional() },
        async ({ processo, titulo }) => (await trazerFrente({ processo, titulo })) ? ok('janela na frente') : erro('não achei a janela ou o Windows não deixou'),
        { alwaysLoad: true }),
      tool('abrir_app', 'Abre um aplicativo do Windows pelo nome (ex.: "Google Chrome", "Excel", "Calculadora", "navegador").',
        { nome: z.string() },
        async ({ nome }) => {
          const r = acharApp(nome);
          if (r.app === undefined && APELIDOS[norm(nome)] === null) { shell.openExternal('about:blank').catch(() => {}); return ok('abri o navegador padrão'); }
          if (r.erro) return erro(r.erro);
          if (!r.app) return erro(r.candidatos?.length ? `ambíguo; candidatos: ${r.candidatos.join(', ')}` : 'não achei esse app');
          solto('explorer.exe', [`shell:AppsFolder\\${r.app.id}`]);
          const veio = await trazerFrente({ titulo: tituloDe(r.app.nome), segundos: 15 });
          return ok(`abri ${r.app.nome}${veio ? ' (janela na frente)' : ' (não consegui confirmar a janela na frente)'}`);
        }, { alwaysLoad: true }),
      tool('abrir_site', 'Abre uma URL no navegador (padrão do Windows, ou um específico).',
        { url: z.string(), navegador: z.enum(['chrome', 'edge', 'firefox']).optional(), descricao: z.string().optional().describe('nome falado do site, ex.: "o painel do banco"') },
        async ({ url, navegador }) => {
          if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
          let u; try { u = new URL(url); } catch { return erro('URL inválida'); }
          if (!/^https?:$/.test(u.protocol)) return erro('só http/https');
          if (!navegador) {
            await shell.openExternal(u.href);
            const veio = await trazerFrente({ processo: await processoNavegadorPadrao() });
            return ok(`abri ${u.href}${veio ? '' : ' (não consegui confirmar a janela na frente)'}`);
          }
          // chama o .exe direto e SEM modo oculto: o navegador herda o "oculto" e cria a janela invisível
          const exe = [
            { chrome: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', edge: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', firefox: 'C:\\Program Files\\Mozilla Firefox\\firefox.exe' }[navegador],
            { chrome: path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe') }[navegador],
          ].find(p => p && fs.existsSync(p));
          if (!exe) return erro(`não achei o ${navegador} instalado`);
          solto(exe, [u.href], { windowsHide: false });
          // sem isto o Windows só faz a janela piscar na barra de tarefas
          const veio = await trazerFrente({ processo: navegador === 'edge' ? 'msedge' : navegador });
          return ok(`abri ${u.href} no ${navegador}${veio ? '' : ', mas não consegui trazer a janela para a frente'}`);
        }, { alwaysLoad: true }),
      tool('abrir_caminho', 'Abre uma pasta no Explorador ou um arquivo no app associado.',
        { caminho: z.string() },
        async ({ caminho }) => {
          if (!fs.existsSync(caminho)) return erro('caminho não existe');
          const e = await shell.openPath(caminho);
          if (e) return erro(e);
          const dir = fs.statSync(caminho).isDirectory();
          await trazerFrente(dir ? { processo: 'explorer', titulo: path.basename(caminho) } : { titulo: path.basename(caminho, path.extname(caminho)) });
          return ok(`abri ${caminho}`);
        }, { alwaysLoad: true }),
      tool('abrir_sessao_claude', `Abre uma nova janela do Windows Terminal com o Claude Code rodando numa subpasta do workspace ${RAIZ} (ou caminho absoluto), opcionalmente já com um pedido inicial.`,
        { pasta: z.string().optional().describe('nome da subpasta do workspace; vazio = o próprio workspace'), pedido: z.string().optional() },
        async ({ pasta, pedido }) => {
          const dir = pasta ? acharPasta(pasta) : RAIZ;
          if (!dir) return erro(`não achei a pasta "${pasta}"; use listar_pastas`);
          const args = ['-w', 'new', 'new-tab', '--title', `Claude · ${path.basename(dir)}`, '-d', dir, 'claude'];
          if (pedido) args.push(pedido.replace(/;/g, '\\;'));
          solto('wt.exe', args);
          await trazerFrente({ processo: 'WindowsTerminal', titulo: 'Claude' });
          return ok(`abri o Claude em ${dir}`);
        }, { alwaysLoad: true }),
    ],
  });
}

// liberadas sem confirmação: consulta, entrada de texto/soletração e gestão das permissões de abrir
const LEITURA = ['memoria', 'trazer_para_frente','listar_apps', 'listar_pastas', 'pedir_texto', 'ouvir_soletrado', 'listar_permissoes', 'liberar_sempre', 'revogar_permissao'].map(n => 'mcp__pc__' + n);
module.exports = { criarServidor, descrever, LEITURA, acharApp, acharPasta, soletrar };
