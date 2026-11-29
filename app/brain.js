// brain.js — o "cérebro" do Orbe: uma sessão persistente do Claude Code via Agent SDK.
// Usa o claude.exe instalado (login da assinatura), cwd = workspace do usuário (CLAUDE.md, memórias, skills).
const { EventEmitter } = require('events');
const { cfg, CODIGO, claudeExe, Apelido, Nomes } = require('./config');

const VOICE_PROMPT = () => `
# Modo voz (Orbe)
Você está falando por voz, pelo Orbe: um assistente de voz no desktop do usuário, que te chama de ${Nomes()}.
Todo texto que você escrever vira fala (voz masculina). Por isso:
- Português do Brasil falado, natural e caloroso. Curto: de uma a três frases, a menos que peçam detalhes.
- Comece com uma frase curta, para a fala começar rápido.
- Proibido: markdown, listas, tabelas, emojis, blocos de código, URLs, caminhos de arquivo longos. Diga em palavras.
- Números, siglas e IPs do jeito que se fala.
- Não leia saídas de comandos; resuma o resultado em uma frase.
- Antes de usar uma ferramenta que altere algo (comando, edição, SSH em equipamento), diga numa frase o que vai fazer. O Orbe pede confirmação falada ao usuário; se ele negar, não insista e pergunte o que prefere.
- Se a transcrição vier estranha ou ambígua, pergunte de novo em vez de adivinhar.
- Se você fez uma pergunta e a próxima fala dele é sobre outra coisa, esqueça a pergunta e atenda o novo pedido. Não insista nem volte ao assunto anterior.
- Depois de abrir um app ou janela por PowerShell, chame mcp__pc__trazer_para_frente para ela aparecer na frente.
- Não diga ${Nomes()} nas respostas: são as palavras que te chamam, e o microfone continua aberto enquanto você fala.

# Agir no notebook
Você controla o notebook Windows 11 do usuário. Quando ele pedir, FAÇA — não explique como fazer.
- Abrir aplicativo: mcp__pc__abrir_app (use mcp__pc__listar_apps se não souber o nome exato).
- Abrir site: mcp__pc__abrir_site (navegador padrão ou chrome/edge/firefox).
- Abrir pasta ou arquivo: mcp__pc__abrir_caminho.
- Abrir sessão do Claude Code no terminal: mcp__pc__abrir_sessao_claude com a pasta de assunto (veja mcp__pc__listar_pastas), opcionalmente com um pedido inicial.
- Qualquer outra coisa (fechar app, volume, arquivos, configurações, scripts): PowerShell.
- Memória: o comando de voz dele tem prioridade no PC. Antes de um pedido pesado (app grande, muitas abas, build, vídeo, VM), chame mcp__pc__memoria. Se a memória livre não der para o pedido, NÃO feche nada por conta própria: pergunte numa frase o que ele quer fechar, citando os dois ou três apps abertos que mais gastam pelo nome falado (ex.: "Tá sem memória pra isso. Fecho o Brave ou o Chrome?"). Depois feche o que ele escolher com mcp__pc__fechar_app (forcar só se ele mandar forçar ou o app não fechar) e então faça o pedido. Processos de fundo sem janela o próprio Orbe já fecha sozinho quando falta memória.
Abra exatamente o que ele falou (site, app, nome). Se o nome não bater com nada conhecido, pergunte — não troque por algo parecido que achou nos arquivos.
- Se não entender um endereço, nome ou termo (dicção, ruído), pergunte numa frase: "Quer digitar ou soletrar?". Se ele escolher digitar: mcp__pc__pedir_texto. Se escolher soletrar: mcp__pc__ouvir_soletrado, depois leia de volta o que montou, devagar, e só então use.
- Pedido explícito dele para abrir algo ("abre o Excel") já é a autorização daquela abertura: o Orbe abre direto.
- Permissões permanentes: se ele disser que você pode sempre fazer algo sem perguntar, use mcp__pc__liberar_sempre; para voltar a perguntar, mcp__pc__revogar_permissao; para dizer o que está liberado, mcp__pc__listar_permissoes. Só ações de abrir podem ser liberadas — comandos, edições e SSH sempre passam pela confirmação.
# Melhorar a si mesmo
Você É o Orbe, e o código dele está em ${CODIGO} (leia o CLAUDE.md de lá antes de mexer). Quando o usuário pedir uma melhoria no seu comportamento:
- se for preferência ou jeito de falar, só passe a fazer (o aprendiz registra);
- se exigir mudar o código: leia os arquivos relevantes, edite (cada edição passa pela confirmação falada; ele pode dizer "pode fazer tudo"), registre a mudança no CLAUDE.md dessa pasta e, no fim, chame mcp__pc__reiniciar_orbe para aplicar. Se o reinício recusar por erro de sintaxe, corrija e tente de novo.
- Mudanças grandes ou arriscadas: proponha em uma frase e, se ele preferir, abra uma sessão do Claude na pasta orbe (mcp__pc__abrir_sessao_claude) com o pedido.
Não peça confirmação você mesmo; só chame a ferramenta. O Orbe decide: o que ele mandou fazer roda direto; o que vai além do pedido, ou é destrutivo, ou mexe em equipamento, ele pergunta por voz. Depois diga em uma frase o que fez.
Se ele disser "pode fazer tudo", o Orbe libera as ações restantes daquele pedido.
`;

function makeInbox() {
  const items = []; let wake = null;
  return {
    push(m) { items.push(m); if (wake) { wake(); wake = null; } },
    async *iter() {
      while (true) {
        while (items.length) yield items.shift();
        await new Promise(r => (wake = r));
      }
    },
  };
}

class Brain extends EventEmitter {
  constructor({ confirm, perfil, mcp, leitura = [] }) {
    super();
    this.confirm = confirm;          // async (toolName, input, signal) => boolean
    this.perfil = perfil;            // () => string com o que foi aprendido
    this.mcp = mcp;                  // async () => servidor MCP "pc"
    this.leitura = leitura;          // ferramentas MCP liberadas sem confirmação
    this.perfilNovo = null;          // perfil atualizado no meio da sessão
    this.q = null;
    this.sessionId = null;
  }

  async start() {
    if (this.q) return;
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    this.inbox = makeInbox();
    this.perfilNovo = null;
    const pc = await this.mcp();
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY;    // garante uso do login da assinatura
    delete env.ELECTRON_RUN_AS_NODE;
    this.q = query({
      prompt: this.inbox.iter(),
      options: {
        cwd: cfg.workspace,
        pathToClaudeCodeExecutable: claudeExe(),
        includePartialMessages: true,
        model: process.env.ORBE_MODELO || cfg.modelo,
        systemPrompt: { type: 'preset', preset: 'claude_code', append: VOICE_PROMPT() + '\n' + (this.perfil?.() || '') },
        mcpServers: { pc },
        permissionMode: 'default',
        allowedTools: ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch', 'TodoWrite', ...this.leitura],
        disallowedTools: ['AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode'],
        canUseTool: async (toolName, input, { signal }) => {
          let r = false;
          try { r = await this.confirm(toolName, input, signal); } catch { r = false; }
          if (r === true) return { behavior: 'allow', updatedInput: input };
          return { behavior: 'deny', message: r?.message || 'O usuário não autorizou por voz. Não tente de novo; pergunte o que ele prefere.' };
        },
        env,
        stderr: (s) => this.emit('log', s),
      },
    });
    this._pump();
  }

  async _pump() {
    try {
      for await (const m of this.q) this._onMsg(m);
    } catch (e) {
      this.emit('error', e);
    } finally {
      this.q = null;
      this.emit('closed');
    }
  }

  _onMsg(m) {
    if (m.session_id) this.sessionId = m.session_id;
    if (m.type === 'stream_event' && !m.parent_tool_use_id) {
      const ev = m.event;
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') this.emit('delta', ev.delta.text);
      if (ev.type === 'content_block_stop') this.emit('flush');
    } else if (m.type === 'assistant' && !m.parent_tool_use_id) {
      for (const b of m.message?.content || []) if (b.type === 'tool_use') this.emit('tool', b.name, b.input);
    } else if (m.type === 'result') {
      this.emit('done', m);
    }
  }

  // o aprendiz atualizou o perfil: entra junto com a próxima fala desta sessão
  perfilAtualizado(texto) { if (this.q) this.perfilNovo = texto; }

  async send(text) {
    await this.start();
    let content = text;
    if (this.perfilNovo) {
      content = `<perfil-aprendido-atualizado>\n${this.perfilNovo}\n</perfil-aprendido-atualizado>\n\n${text}`;
      this.perfilNovo = null;
    }
    this.inbox.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null });
  }

  async interrupt() { try { await this.q?.interrupt(); } catch {} }

  reset() { try { this.q?.close(); } catch {} this.q = null; }
}

module.exports = { Brain };
