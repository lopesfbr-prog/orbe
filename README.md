# Orbe

**O Claude Code com voz, no seu Windows.** Um orbe de névoa luminosa no canto da
tela, inspirado no estilo da Siri. Você chama com **"Orbe"**, **"Claudinho"** ou
**Ctrl+Alt+Espaço**, conversa em português e ele responde falando. Ele também
abre apps, sites e sessões do Claude Code, mexe no notebook quando você manda e
aprende o seu jeito com o tempo.

> Feito em pt-BR, para Windows 10/11. Usa o seu login do Claude Code
> (assinatura); não precisa de API key.

## O que ele faz
- **Ouve sempre.** Ativa por voz ("Orbe" ou "Claudinho", com ou sem "Fala"), pelo atalho ou clicando no orbe. Chamada duvidosa, como o primeiro "Orbe" depois de um silêncio, é conferida pelo Whisper em vez de ser descartada.
- **A voz tem prioridade.** Faltou memória: ele fecha sozinho o que roda escondido (Phone Link, Copilot, widgets, navegador sem janela) e avisa. Nada com janela aberta é fechado sem perguntar. Pedido pesado demais: ele pergunta o que você quer fechar.
- **`/orbe:resumo`:** no Claude Code, faz o Orbe falar um resumo curto da última resposta, para quem não quer ler textão.
- **Independente e sempre de pé.** Roda sozinho, aberto pelo Windows, sem depender de nenhuma sessão do Claude Code. Um vigia (tarefa agendada "Orbe vigia") confere a cada minuto e reabre o Orbe se ele cair. Se você fechar pelo "Sair", o vigia respeita. Se a tela travar, ela recarrega sozinha.
- **Ouve mesmo com barulho.** Se o detector de voz não tiver certeza (chuva, ventilador), o Whisper confere o áudio antes de desistir do seu pedido.
- **Fala com voz neural.** Começa a falar na primeira frase, enquanto o resto ainda está sendo pensado.
- **Pode ser interrompido.** Falar por cima corta a voz na hora e ele ouve o novo pedido (com cancelamento de eco).
- **Age no PC.** Abre aplicativos, sites (no navegador que você pedir), pastas e sessões do Claude Code no Windows Terminal, e traz a janela para a frente. Qualquer outra coisa, ele faz pelo PowerShell.
- **Pergunta só o necessário.** O que você mandou fazer, ele faz direto. Ação que vai além do pedido pergunta antes: "Posso…?". Apagar, desligar, mexer em rede ou acessar outra máquina pergunta sempre. Ele entende "pode", "faz lá", "claro", "manda ver"…
- **Tem permissões permanentes.** Diga "pode sempre abrir o Chrome sem perguntar".
- **Se não entender um nome,** oferece abrir um campinho para você digitar ou ouvir você soletrar.
- **Aprende em paralelo.** Depois de cada conversa, revisa seu perfil: estilo de resposta, preferências, atalhos, correções de transcrição, seu jeito de dizer sim e não, e vocabulário. Tudo fica no seu PC.
- **Melhora a si mesmo.** Peça por voz uma mudança no comportamento dele: ele edita o próprio código (confirmando cada edição), checa a sintaxe e reinicia.

## Instalação

### Pré-requisitos
- Windows 10 ou 11, com microfone e alto-falante.
- [Claude Code](https://claude.com/claude-code) instalado, com login feito (rode `claude` uma vez).
- [Node.js](https://nodejs.org) 18+ e [Python](https://python.org) 3.10+.
- ~1 GB livre: os modelos de voz são ~500 MB.

### Pelo Claude Code (recomendado)
```
/plugin marketplace add lopesfbr-prog/orbe
/plugin install orbe@orbe
```
Depois, numa sessão do Claude Code, peça: **"instala o Orbe"**. A skill roda o
instalador, explica cada passo e liga o app.

### Manual
```powershell
git clone https://github.com/lopesfbr-prog/orbe
powershell -ExecutionPolicy Bypass -File orbe\scripts\instalar.ps1
```

O instalador:
- copia o app para `%LOCALAPPDATA%\Orbe`;
- instala as dependências (npm e pip num venv próprio);
- baixa os modelos Vosk e Whisper;
- inicia o Orbe, que passa a abrir junto com o Windows.

Para atualizar, rode o instalador de novo.

## Usando
| Você diz | Ele faz |
|---|---|
| "Orbe" (espera aparecer) "abre o Excel" | abre o Excel e traz para a frente |
| "Fala, Claudinho" … "abre o YouTube no Chrome" | abre o site no Chrome |
| "Tô sem memória? Abre o Photoshop" | confere a memória e, se faltar, pergunta o que fechar |
| `/orbe:resumo` (digitado no Claude Code) | o Orbe fala o resumo da última resposta |
| "Abre uma sessão do Claude na pasta projetos" | abre o Windows Terminal com o `claude` lá |
| "Quanto de espaço tem no disco C?" | consulta e responde em uma frase |
| "Pode sempre abrir o Chrome sem perguntar" | grava a permissão |
| "Obrigado" / "tchau" | encerra a conversa |

O ícone na bandeja tem estas opções:
- conversar;
- ligar ou desligar a palavra de ativação;
- iniciar com o Windows;
- saudação no login;
- nova conversa;
- **O que aprendi sobre você**;
- permissões;
- esquecer o aprendizado;
- log.

## Configuração
Fica em `%APPDATA%\Orbe\orbe.json`. Depois de editar, reinicie o Orbe pela bandeja (Sair) e abra de novo.

```json
{
  "nomes": ["claudinho", "orbe"],
  "voz": "pt-BR-AntonioNeural",
  "modelo": "sonnet",
  "workspace": "C:\\Users\\voce\\projetos",
  "termos": "Claude, Chrome, nomes que você usa",
  "atalho": "Control+Alt+Space",
  "subir": 240
}
```
- **`nomes`**: como você chama o Orbe, sozinho ou com "Fala" antes. As palavras precisam existir no vocabulário do modelo Vosk em português.
- **`memMin` / `memAlvo`** (padrão 800 / 1500 MB): abaixo de `memMin` livres, ele fecha processos de fundo até chegar a `memAlvo`.
- **`voz`**: qualquer voz pt-BR do edge-tts, por exemplo `pt-BR-FranciscaNeural`.
- **`workspace`**: a pasta onde o Claude trabalha e abre sessões. Se ela tiver um `CLAUDE.md` com uma tabela `| \`pasta\` | descrição |`, dá para abrir sessões pelo assunto ("abre uma sessão do financeiro").

## Como funciona
```
microfone ─► voz.py (Vosk: ativação · VAD · Whisper: transcrição)
                │ texto
                ▼
            main.js ──► brain.js ──► Claude Code (Agent SDK, sessão persistente)
                │            ▲              │ ferramentas
                │            └── canUseTool ◄┘ (juiz + confirmação falada)
                │ frases
                ▼
            voz.py (edge-tts) ─► renderer (Web Audio ► AnalyserNode ► orbe WebGL)
```
O orbe é um shader WebGL de ruído simplex 3D com domain warping, que reage ao
áudio de verdade. Os detalhes de arquitetura estão em [`CLAUDE.md`](CLAUDE.md).

## Privacidade
- **O que sai do PC:** suas falas transcritas vão para o Claude, como numa sessão normal do Claude Code. O texto que ele fala vai para o serviço de voz da Microsoft (edge-tts).
- **O que fica no PC:** a ativação e a transcrição (Vosk e Whisper) rodam localmente, e o áudio do microfone nunca sai do PC. O que ele aprende fica em `%APPDATA%\Orbe\aprendizado`.

## Limitações
- Só Windows e só pt-BR.
- Microfones com supressão de ruído agressiva (ex.: Intel Smart Sound) podem cortar o começo da fala. Desligue "Aprimoramentos de áudio" nas propriedades do microfone.
- O orbe fica acima das janelas, mas não acima das notificações do Windows; por isso ele fica um pouco acima do canto.
- Sem voz offline: se o edge-tts estiver fora do ar, ele fica mudo.

## Desinstalar
```powershell
powershell -ExecutionPolicy Bypass -File scripts\desinstalar.ps1            # mantém seus dados
powershell -ExecutionPolicy Bypass -File scripts\desinstalar.ps1 -ApagarDados
```

## Licença
MIT. Os modelos baixados têm licenças próprias: Vosk é Apache 2.0, Whisper é MIT.
