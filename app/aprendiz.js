// aprendiz.js — inteligência de aprendizado em paralelo do Orbe.
//
// 1. Registra cada diálogo e cada sinal (interrupção, ação negada/autorizada,
//    transcrição corrigida) em aprendizado/dialogos/AAAA-MM-DD.jsonl.
// 2. Quando a conversa termina, roda em segundo plano uma sessão separada e
//    isolada do Claude (sem ferramentas) que lê o perfil atual + o diálogo novo
//    e devolve o perfil revisado.
// 3. O perfil volta para a conversa (prompt) e para a voz (vocabulário e
//    correções de transcrição).
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const { DADOS, claudeExe, Apelido } = require('./config');

const DIR = path.join(DADOS, 'aprendizado');
const DIALOGOS = path.join(DIR, 'dialogos');
const PERFIL_JSON = path.join(DIR, 'perfil.json');
const PERFIL_MD = path.join(DIR, 'perfil.md');

const VAZIO = { estilo: [], preferencias: [], atalhos: [], correcoes: [], confirmacoes: [], vocabulario: [], rotinas: [], evitar: [], conversas: 0, atualizado: null };

const SISTEMA = () => `Você é o módulo de aprendizado do Orbe, o assistente de voz (o Claude, apelidado de ${Apelido()}) no notebook Windows do usuário.
Sua única tarefa: ler o PERFIL atual e um DIÁLOGO novo (com sinais de comportamento) e devolver o PERFIL revisado, para que o assistente se adapte ao usuário.

Aprenda com evidência, não com suposição:
- estilo: como o usuário quer ser respondido (tamanho, tom, nível de detalhe). Sinais fortes: "interrompeu" = resposta longa demais ou errada; pedir "fala mais" = curta demais.
- preferencias: gostos e escolhas estáveis (navegador preferido, apps, como chama as coisas).
- atalhos: frases recorrentes do usuário mapeadas para uma ação concreta, ex. {"quando":"abre o painel","fazer":"abrir_site https://... (painel da empresa)"}. Só registre quando a ação foi de fato confirmada/executada no diálogo.
- correcoes: erros de transcrição da voz, quando o diálogo mostra o que ele quis dizer, ex. {"ouvido":"exel","correto":"Excel"}. "ouvido" deve ser a forma errada exata, em minúsculas.
- confirmacoes: o jeito dele de autorizar ou recusar quando o Orbe pergunta "Posso…?", ex. {"frase":"faz lá","significa":"sim"}, {"frase":"deixa quieto","significa":"nao"}. Aprenda com os sinais "autorizou ação"/"negou ação" e com a fala logo antes. Só frases curtas e inequívocas.
- vocabulario: nomes próprios e termos técnicos que ele usa (ajudam a transcrição). Máx. 40.
- rotinas: padrões de uso (horários, sequências de pedidos).
- evitar: o que ele negou, reclamou ou corrigiu.

Regras:
- Mescle com o perfil atual: mantenha o que segue válido, reforce o que se repetiu, remova o que foi contradito, sem duplicar.
- Itens curtos, uma linha, em português. No máximo 12 itens por lista (exceto vocabulario).
- NUNCA guarde senhas, tokens, códigos, números de documento ou dados sensíveis de terceiros.
- Se o diálogo não ensinou nada, devolva o perfil igual.
- Responda SOMENTE com o JSON do perfil, sem texto antes ou depois, com as chaves: estilo, preferencias, atalhos, correcoes, confirmacoes, vocabulario, rotinas, evitar.`;

class Aprendiz extends EventEmitter {
  constructor() {
    super();
    fs.mkdirSync(DIALOGOS, { recursive: true });
    this.perfil = { ...VAZIO };
    try { this.perfil = { ...VAZIO, ...JSON.parse(fs.readFileSync(PERFIL_JSON, 'utf8')) }; } catch {}
    this.pendente = [];
    this.rodando = false;
    this.timer = null;
  }

  // ---------- registro ----------
  registrar(quem, texto, extra = {}) {
    if (quem === 'evento' && /autorizou|negou/.test(texto) && this.ultimaResposta) extra = { ...extra, resposta: this.ultimaResposta };
    const e = { t: new Date().toISOString(), quem, texto, ...extra };
    this.pendente.push(e);
    const dia = e.t.slice(0, 10);
    fs.appendFile(path.join(DIALOGOS, `${dia}.jsonl`), JSON.stringify(e) + '\n', () => {});
  }

  // conversa terminou: aprende daqui a pouco, em segundo plano
  agendar(ms = 15000) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.aprender().catch(e => this.emit('log', 'aprendiz erro ' + (e?.stack || e))), ms);
  }

  // ---------- uso do perfil ----------
  corrigir(texto) {
    let t = texto;
    for (const { ouvido, correto } of this.perfil.correcoes || []) {
      if (!ouvido || !correto) continue;
      const re = new RegExp(`(^|[^\\p{L}])${ouvido.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^\\p{L}])`, 'giu');
      t = t.replace(re, `$1${correto}`);
    }
    return t;
  }

  vocabulario() { return (this.perfil.vocabulario || []).join(', '); }

  paraPrompt() {
    const p = this.perfil;
    const sec = (titulo, itens, fmt = (x) => x) => itens?.length ? `${titulo}:\n${itens.map(x => '- ' + fmt(x)).join('\n')}\n` : '';
    const corpo = [
      sec('Como responder', p.estilo),
      sec('Preferências', p.preferencias),
      sec('Atalhos (frase dele → ação)', p.atalhos, (a) => `"${a.quando}" → ${a.fazer}`),
      sec('Rotinas', p.rotinas),
      sec('Evitar', p.evitar),
    ].join('');
    return corpo ? `# O que você já aprendeu sobre o usuário (conversas anteriores pelo Orbe)\n${corpo}` : '';
  }

  // ---------- aprendizado ----------
  async aprender() {
    if (this.rodando || !this.pendente.length) return;
    const lote = this.pendente.splice(0);
    if (!lote.some(e => e.quem === 'usuario')) return;
    this.rodando = true;
    try {
      const { query } = await import('@anthropic-ai/claude-agent-sdk');
      const atual = { ...this.perfil }; delete atual.conversas; delete atual.atualizado;
      const dialogo = lote.map(e => {
        const h = e.t.slice(11, 16);
        if (e.quem === 'evento') return `[${h}] (sinal: ${e.texto}${e.detalhe ? ' — ' + e.detalhe : ''})`;
        return `[${h}] ${e.quem === 'usuario' ? 'USUÁRIO' : 'ORBE'}: ${e.texto}${e.bruto && e.bruto !== e.texto ? `  (transcrição bruta: "${e.bruto}")` : ''}`;
      }).join('\n');
      const prompt = `PERFIL ATUAL:\n${JSON.stringify(atual, null, 1)}\n\nDIÁLOGO NOVO (${new Date().toLocaleDateString('pt-BR', { weekday: 'long' })}):\n${dialogo}`;

      const env = { ...process.env }; delete env.ANTHROPIC_API_KEY; delete env.ELECTRON_RUN_AS_NODE;
      let texto = '';
      for await (const m of query({
        prompt,
        options: {
          cwd: DIR,
          pathToClaudeCodeExecutable: claudeExe(),
          model: process.env.ORBE_MODELO_APRENDIZ || 'sonnet',
          systemPrompt: SISTEMA(),
          tools: [], settingSources: [], maxTurns: 1, persistSession: false,
          env,
        },
      })) {
        if (m.type === 'result') texto = m.result || '';
      }
      const json = texto.slice(texto.indexOf('{'), texto.lastIndexOf('}') + 1);
      const novo = JSON.parse(json);
      const lista = (x) => Array.isArray(x) ? x : [];
      this.perfil = {
        estilo: lista(novo.estilo), preferencias: lista(novo.preferencias), atalhos: lista(novo.atalhos),
        correcoes: lista(novo.correcoes).filter(c => c?.ouvido && c?.correto),
        confirmacoes: lista(novo.confirmacoes).filter(c => c?.frase && (c.significa === 'sim' || c.significa === 'nao')).slice(0, 20),
        vocabulario: lista(novo.vocabulario).slice(0, 40), rotinas: lista(novo.rotinas), evitar: lista(novo.evitar),
        conversas: (this.perfil.conversas || 0) + 1, atualizado: new Date().toISOString(),
      };
      fs.writeFileSync(PERFIL_JSON, JSON.stringify(this.perfil, null, 2));
      fs.writeFileSync(PERFIL_MD, this.paraHumano());
      this.emit('atualizado', this.perfil);
    } catch (e) {
      this.pendente.unshift(...lote);          // tenta de novo na próxima
      throw e;
    } finally {
      this.rodando = false;
    }
  }

  paraHumano() {
    const p = this.perfil;
    const l = (t, xs, f = (x) => x) => `## ${t}\n${xs?.length ? xs.map(x => '- ' + f(x)).join('\n') : '- (nada ainda)'}\n`;
    return `# O que o Orbe aprendeu\n\nConversas analisadas: ${p.conversas} · atualizado em ${p.atualizado ? new Date(p.atualizado).toLocaleString('pt-BR') : '-'}\n\n` +
      [l('Como responder', p.estilo), l('Preferências', p.preferencias), l('Atalhos', p.atalhos, a => `"${a.quando}" → ${a.fazer}`),
       l('Correções de transcrição', p.correcoes, c => `"${c.ouvido}" → ${c.correto}`),
       l('Jeito de dizer sim/não', p.confirmacoes, c => `"${c.frase}" = ${c.significa}`), l('Vocabulário', p.vocabulario?.length ? [p.vocabulario.join(', ')] : []),
       l('Rotinas', p.rotinas), l('Evitar', p.evitar)].join('\n');
  }

  esquecer() {
    this.perfil = { ...VAZIO }; this.pendente = [];
    try { fs.unlinkSync(PERFIL_JSON); fs.unlinkSync(PERFIL_MD); } catch {}
    this.emit('atualizado', this.perfil);
  }
}

module.exports = { Aprendiz, PERFIL_MD };
