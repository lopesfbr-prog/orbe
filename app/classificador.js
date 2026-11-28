// classificador.js — entende se a resposta a "Posso…?" é sim, não ou outra coisa.
// 1) léxico do jeito do usuário (rápido, sem rede)  2) formas aprendidas pelo aprendiz
// 3) fallback: sessão persistente e isolada do Claude (Haiku, sem ferramentas) — ~1 s aquecida.
const { DADOS, claudeExe } = require('./config');

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

const SIM = /\b(sim|s|pode|podes|podia|claro|certeza|faz|faca|facam|fazer|manda|mande|vai|va|ok|okay|oquei|beleza|blz|bora|isso|autorizo|confirmo|confirma|confirmado|positivo|fechado|perfeito|uhum|aham|ahan|demorou|tranquilo|show|segue|executa|roda|aceito|combinado|certo|exato|justamente|ta bom|tudo bem|por favor|pfv|libera|liberado)\b/;
const NAO = /\b(nao|negativo|cancela|cancelar|cancele|espera|espere|aguarda|nem|deixa|deixe|para|pare|nunca|jamais|errado|calma|nope)\b/;
const NAO_FORTE = /\b(nao pode|nao faz|nao faca|nao quero|nao precisa|melhor nao|agora nao|deixa pra la|nem pensar)\b/;

class Classificador {
  constructor({ aprendidas = () => [] } = {}) {
    this.aprendidas = aprendidas;   // () => [{frase, significa:'sim'|'nao'}]
    this.q = null; this.inbox = null; this.espera = null;
  }

  rapido(texto) {
    const t = norm(texto);
    if (!t) return 'vazio';
    for (const a of this.aprendidas() || []) {
      if (a?.frase && t.includes(norm(a.frase))) return a.significa === 'nao' ? 'nao' : 'sim';
    }
    if (NAO_FORTE.test(t)) return 'nao';
    // frase longa só conta pelo léxico se COMEÇAR com sim/não ("pode, e depois abre o X");
    // senão pode ser instrução nova ("na verdade abre o site…") — decide a IA
    const palavras = t.split(' ');
    if (palavras.length >= 5) {
      const ini = palavras.slice(0, 2).join(' ');
      if (NAO.test(ini)) return 'nao';
      if (SIM.test(ini)) return 'sim';
      return null;
    }
    const sim = SIM.test(t), nao = NAO.test(t);
    if (sim && !nao) return 'sim';
    if (nao && !sim) return 'nao';
    return null;                      // ambíguo ou desconhecido
  }

  async _start() {
    if (this.q) return;
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    const itens = []; let acorda = null;
    this.inbox = { push: (m) => { itens.push(m); acorda?.(); acorda = null; } };
    async function* fila() { while (true) { while (itens.length) yield itens.shift(); await new Promise(r => (acorda = r)); } }
    const env = { ...process.env }; delete env.ANTHROPIC_API_KEY; delete env.ELECTRON_RUN_AS_NODE;
    this.q = query({
      prompt: fila(),
      options: {
        cwd: DADOS,
        pathToClaudeCodeExecutable: claudeExe(),
        model: 'haiku', tools: [], settingSources: [], persistSession: false, env,
        systemPrompt: 'Você classifica a resposta falada (transcrita, pode ter erros) de um usuário brasileiro a uma pergunta de autorização do assistente de voz. Responda com UMA palavra: SIM (autoriza, mesmo informal: "faz lá", "manda bala", "vai fundo"), NAO (recusa ou adia), ou OUTRO (é outro assunto, uma correção ou instrução nova). Nada além da palavra.',
      },
    });
    (async () => {
      try { for await (const m of this.q) if (m.type === 'result' && this.espera) { const f = this.espera; this.espera = null; f(String(m.result || '')); } }
      catch {} finally { this.q = null; }
    })();
  }

  aquecer() { this._start().catch(() => {}); }

  // devolve 'sim' | 'nao' | 'outro' | 'vazio'
  async classificar(pergunta, resposta) {
    const r = this.rapido(resposta);
    if (r) return r;
    try {
      await this._start();
      const out = await Promise.race([
        new Promise((res) => { this.espera = res; this.inbox.push({ type: 'user', message: { role: 'user', content: `Pergunta: "${pergunta}"\nResposta: "${resposta}"` }, parent_tool_use_id: null }); }),
        new Promise((res) => setTimeout(() => res(''), 6000)),
      ]);
      const w = norm(out);
      if (/\bsim\b/.test(w)) return 'sim';
      if (/\bnao\b/.test(w)) return 'nao';
      return 'outro';
    } catch { return 'outro'; }
  }

  fechar() { try { this.q?.close(); } catch {} this.q = null; }
}

// ---------- juiz: a ação foi pedida explicitamente pelo usuário? ----------
// Ação destrutiva/irreversível ou em equipamento SEMPRE pergunta (regra do CLAUDE.md raiz),
// mesmo que pedida. O resto que o usuário mandou fazer, faz direto.
const PERIGO = /\b(remove-item|rm\s|rmdir|del\s|erase|format|diskpart|stop-computer|restart-computer|shutdown|logoff|reg\s+delete|remove-itemproperty|set-itemproperty\s+.*hklm|hklm:|bcdedit|uninstall|remove-appx|disable-|clear-|cipher\s+\/w|ssh\b|scp\b|plink|invoke-command|enter-pssession|netsh|set-netfirewall|new-netfirewall|route\s+(add|delete)|git\s+(push|reset|clean)|drop\s+table|truncate|delete\s+from|taskkill|stop-process|kill\b)/i;

class Juiz {
  constructor() { this.q = null; this.inbox = null; this.espera = null; }

  async _start() {
    if (this.q) return;
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    const itens = []; let acorda = null;
    this.inbox = { push: (m) => { itens.push(m); acorda?.(); acorda = null; } };
    async function* fila() { while (true) { while (itens.length) yield itens.shift(); await new Promise(r => (acorda = r)); } }
    const env = { ...process.env }; delete env.ANTHROPIC_API_KEY; delete env.ELECTRON_RUN_AS_NODE;
    this.q = query({
      prompt: fila(),
      options: {
        cwd: DADOS,
        pathToClaudeCodeExecutable: claudeExe(),
        model: 'haiku', tools: [], settingSources: [], persistSession: false, env,
        systemPrompt: `Você é o juiz de permissões de um assistente de voz no notebook Windows do usuário.
Recebe as últimas falas do usuário (transcritas, podem ter erros) e uma ação que o assistente quer executar.
Responda com UMA palavra:
- PEDIU: a ação é exatamente (ou um passo necessário e óbvio de) algo que o usuário mandou fazer nessas falas, e não é destrutiva. Consultas (ler, listar, ver espaço, status) que respondem a pergunta dele também contam. Criar arquivo NOVO ou escrever o conteúdo que ele ditou também conta. Ex.: ele disse "abre o Excel e escreve Maria na A1" e a ação escreve "Maria" na A1; ele disse "faz uma lista de compras no bloco de notas" e a ação cria um .txt novo com a lista e abre.
- PERGUNTAR: o usuário não pediu isso, ou a ação vai além do pedido, ou apaga/sobrescreve dados, desliga/reinicia, instala/desinstala, mexe em rede, registro do Windows, segurança, ou acessa outro equipamento.
Na dúvida, PERGUNTAR. Nada além da palavra.`,
      },
    });
    (async () => {
      try { for await (const m of this.q) if (m.type === 'result' && this.espera) { const f = this.espera; this.espera = null; f(String(m.result || '')); } }
      catch {} finally { this.q = null; }
    })();
  }

  aquecer() { this._start().catch(() => {}); }

  // true = foi pedido e é seguro: executar sem perguntar
  async pedido(falas, ferramenta, input, descricao) {
    if (!falas?.length) return false;
    const texto = JSON.stringify(input);
    if (PERIGO.test(texto)) return false;
    try {
      await this._start();
      const out = await Promise.race([
        new Promise((res) => { this.espera = res; this.inbox.push({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content:
          `Falas do usuário (da mais antiga à mais recente):\n${falas.map(f => '- "' + f + '"').join('\n')}\n\nAção: ${ferramenta}\nDescrição: ${descricao || '-'}\nDetalhe: ${texto.slice(0, 1500)}` } }); }),
        new Promise((res) => setTimeout(() => res(''), 7000)),
      ]);
      return /\bPEDIU\b/i.test(out);
    } catch { return false; }
  }

  fechar() { try { this.q?.close(); } catch {} this.q = null; }
}

module.exports = { Classificador, Juiz, PERIGO };
