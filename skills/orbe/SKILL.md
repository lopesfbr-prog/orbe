---
name: orbe
description: Instala, liga, desliga, configura, atualiza ou desinstala o Orbe — o assistente de voz do Windows em forma de orbe de névoa que usa o Claude Code como cérebro. Use quando o usuário pedir "instala o Orbe", "liga/abre o Orbe", "o Orbe não responde", "troca a voz / a palavra de ativação do Orbe", "desinstala o Orbe" ou /orbe.
---

# Orbe

O Orbe é um app Electron com um sidecar Python de voz. Esta skill só cuida do
ciclo de vida dele; quem conversa com o usuário é o próprio Orbe, depois de
instalado.

- Código do plugin: dois níveis acima deste arquivo (a pasta que contém
  `scripts/`, `app/`, `voz/`, `ui/`). Chame de `<plugin>` abaixo.
- Instalação: `%LOCALAPPDATA%\Orbe` (código, venv, modelos).
- Dados do usuário: `%APPDATA%\Orbe` (`orbe.json`, `permissoes.json`,
  `aprendizado\`, `orbe.log`).
- Só Windows 10/11. Precisa de Node.js 18+, Python 3.10+ e o Claude Code com
  login feito (o Orbe usa o login da assinatura, não uma API key).

## Instalar ou atualizar
1. Diga ao usuário o que vai acontecer: copia o código para
   `%LOCALAPPDATA%\Orbe`, roda `npm install` e `pip install`, baixa ~500 MB de
   modelos de voz na primeira vez e coloca o Orbe para iniciar com o Windows.
   Peça confirmação antes de rodar.
2. Rode (pode levar alguns minutos; use timeout longo ou segundo plano):
   `powershell -NoProfile -ExecutionPolicy Bypass -File "<plugin>\scripts\instalar.ps1"`
3. Se faltar um pré-requisito, o script diz qual e como instalar. Repasse ao
   usuário e não instale programas por conta própria sem ele pedir.
4. Ao terminar, explique: Ctrl+Alt+Espaço, clique no orbe, ou diga "Orbe" ou
   "Claudinho" (com ou sem "Fala"). Fale também do `/orbe:resumo`, que faz o
   Orbe falar um resumo da última resposta do Claude Code.
   Ele leva ~20 s para carregar a voz. Ícone na bandeja com as opções.

Atualizar é rodar o mesmo script: troca o código e mantém modelos e dados.
Avise que isso desfaz mudanças que o próprio Orbe tenha feito no código
instalado (a auto-melhoria por voz edita `%LOCALAPPDATA%\Orbe`).

## Ligar / desligar
Sempre pelo script, nunca com `Start-Process` direto. Lançado de dentro desta
sessão, o Orbe ficaria preso a ela e morreria quando ela fechasse. O script
abre o Orbe pelo atalho do Menu Iniciar, via explorer, e ele fica independente.
- Ligar ou reiniciar: `powershell -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\Orbe\scripts\iniciar.ps1"`
- Desligar: o mesmo comando com `-SoParar` (pergunte antes), ou bandeja → Sair.
  Os dois avisam o vigia (tarefa agendada "Orbe vigia") para não reabrir. Se o
  Orbe só cair, o vigia o reabre em até 1 minuto.

## Configurar
Edite `%APPDATA%\Orbe\orbe.json` e reinicie o Orbe:

| Chave | Padrão | O que faz |
|---|---|---|
| `nomes` | `["claudinho", "orbe"]` | nomes que chamam o Orbe, sozinhos ou com "fala" antes (palavras do vocabulário do Vosk pt) |
| `wakeWord` | `true` | ouvir a frase de ativação |
| `atalho` | `Control+Alt+Space` | atalho global (formato Electron) |
| `voz` | `pt-BR-AntonioNeural` | voz do edge-tts (ex.: `pt-BR-FranciscaNeural`, `pt-BR-ThalitaMultilingualNeural`) |
| `modelo` | `sonnet` | modelo do cérebro (`sonnet`, `opus`, `haiku`) |
| `workspace` | pasta do usuário | onde o Claude trabalha e abre sessões |
| `termos` | `Claude, Chrome` | nomes que ajudam a transcrição |
| `subir` | `240` | px acima do canto inferior direito |
| `loginGreeting` | `true` | saudação ao entrar no Windows |
| `memMin` / `memAlvo` | `800` / `1500` | MB livres: abaixo de `memMin`, fecha processos de fundo sem janela até `memAlvo` |
| `claude` | (auto) | caminho do `claude.exe`, se não estiver no PATH |

A palavra de ativação precisa existir no modelo Vosk pt; palavras inventadas
são ignoradas por ele. Se o usuário quiser uma palavra fora do vocabulário,
explique e sugira uma alternativa.

## Diagnosticar
Leia `%APPDATA%\Orbe\orbe.log`:
- `voz pronta` não aparece: venv ou modelo com problema; rode o instalador de novo.
- `wake ouviu:` com confiança baixa: microfone com filtro/supressão de ruído
  agressivo; sugira desligar "Aprimoramentos de áudio" do microfone no Windows.
- `brain erro` com login/401: o usuário precisa rodar `claude` e fazer login.

## Desinstalar
Confirme antes. Pergunte se quer apagar também os dados (o que ele aprendeu).
`powershell -NoProfile -ExecutionPolicy Bypass -File "<plugin>\scripts\desinstalar.ps1" [-ApagarDados]`
