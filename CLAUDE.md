# Orbe — notas de arquitetura (para o próprio Orbe e para quem for mexer)

O Orbe é o Claude Code com voz: um orbe de névoa luminosa no canto inferior
direito do Windows. Este arquivo vai junto na instalação; quando o usuário pede
uma melhoria por voz, o Orbe lê isto antes de editar o próprio código e
registra aqui o que mudou.

## Estrutura
- `ui/orb.js`: renderizador WebGL1 do orbe (simplex 3D + fBm + domain warping,
  filamentos aditivos, fresnel, halo). Estados `idle|listening|thinking|speaking`,
  `feed(analyser)`, `setLevel()`. `ui/demo.html` é uma demo isolada (servir por HTTP).
- `voz/voz.py`: sidecar Python, JSON por linha no stdin/stdout, dono do microfone.
  - Ativação: Vosk em gramática restrita (`ORBE_CHAMADA` com confiança ≥ 0,75,
    ou só `ORBE_APELIDO` com ≥ 0,85).
  - Escuta: VAD de energia com piso adaptativo; `preroll` reaproveita o último ~1 s.
  - STT: faster-whisper `small` int8, com `initial_prompt` de termos e vocabulário aprendido.
  - TTS: edge-tts (`ORBE_VOZ`), rate +6%.
- `app/` (Electron 45 + `@anthropic-ai/claude-agent-sdk`):
  - `config.js`: `%APPDATA%\Orbe\orbe.json`, caminhos, localização do `claude.exe`, regex da chamada (`nomes`).
  - `main.js`: janela transparente sem foco e click-through fora do orbe,
    bandeja, atalho, autostart, fila ordenada de TTS, quebra em frases, fases da
    conversa, confirmação falada e interrupção.
  - `brain.js`: sessão persistente do `claude.exe` com `cwd = workspace` e o prompt de voz.
  - `pc.js`: servidor MCP embutido `pc`, com estas ferramentas:
    - abrir: `abrir_app` (catálogo `Get-StartApps`), `abrir_site`, `abrir_caminho`, `abrir_sessao_claude` (Windows Terminal);
    - janelas: `trazer_para_frente`;
    - entrada: `pedir_texto`, `ouvir_soletrado`;
    - permissões: `listar_permissoes`, `liberar_sempre`, `revogar_permissao`;
    - consulta: `listar_apps`, `listar_pastas`;
    - `reiniciar_orbe`.
  - `frente.ps1`: traz uma janela para a frente (Alt sintético + AttachThreadInput + SetForegroundWindow).
  - `classificador.js`:
    - `Classificador`: decide se a resposta ao "Posso…?" é sim, não ou outro.
      Usa um léxico informal pt-BR, as formas aprendidas e um fallback em Haiku.
    - `Juiz`: diz se a ação foi pedida explicitamente.
    - `PERIGO`: regex de ações que sempre perguntam.
  - `aprendiz.js`: registra diálogos e, após cada conversa, uma sessão isolada
    revisa `aprendizado/perfil.json`. O perfil traz estilo, preferências,
    atalhos, correções de transcrição, confirmações, vocabulário, rotinas e o que evitar.
  - `permissoes.js`: `permissoes.json`, com ações de abrir liberadas para sempre.
  - `renderer/`: tela, fila de áudio Web Audio → AnalyserNode → orbe. Também
    faz o barge-in: `getUserMedia` com `echoCancellation` detecta o usuário
    falando por cima da voz do Orbe. Ainda em `renderer/`: `entrada.html`, o campinho de digitar.

## Autorização (ordem)
1. Pedido explícito de abrir ("abre o Excel") autoriza as ferramentas `abrir_*`.
2. Permissões permanentes (`permissoes.json`), só para ações de abrir.
3. Juiz: se a ação é exatamente o que o usuário mandou e não casa com `PERIGO`, faz direto.
4. O resto pergunta por voz.
   - "sim / pode / faz lá" autoriza.
   - "pode fazer tudo" libera o resto do pedido.
   - "pode sempre" grava uma permissão permanente.
   - "não", ou silêncio, nega.
   - Uma frase que não é sim nem não vira instrução nova.

Nunca usar `bypassPermissions`. Apagar, formatar, desligar, mexer em rede,
registro ou SSH sempre passa pela confirmação falada.

## Auto-melhoria
O Orbe pode editar este código (cada edição é confirmada por voz) e chamar
`mcp__pc__reiniciar_orbe`. Antes de reiniciar, ele roda `node --check` em todo o JS e
`py_compile` no `voz.py`, e só reinicia se tudo passar. `renderer/package.json` tem
`"type":"module"` só para o `--check` entender o ESM.

## Problemas conhecidos
- Microfones com supressão de ruído agressiva (ex.: Intel Smart Sound) entregam
  silêncio digital e cortam o começo da fala. Desligar "Aprimoramentos de áudio".
- As notificações do Windows ficam numa camada que app comum não ultrapassa
  (exigiria UIAccess); por isso o orbe fica `subir` px acima do canto.
- Sem TTS offline: se o edge-tts cair, o Orbe fica mudo.

## Ativação (0.2)
- `nomes` (padrão claudinho e orbe): cada um sozinho ou com "fala".
  - Limiar direto: 0,85 sozinho e 0,75 com "fala". Nome curto (≤ 5 letras) é
    mais exigente: 0,9 e 0,8.
  - Entre 0,5 e o limiar, o Whisper confere os últimos ~3 s com o nome como dica.
- Palavras-isca na gramática (sobre, obra, ordem, orla, forte…) impedem o Vosk
  de forçar falas parecidas num nome curto.

## Memória (0.2)
- `recursos.js`: se `os.freemem()` < `memMin`, fecha **só** processos sem
  janela, numa lista fechada: companheiros de fundo, navegadores e apps
  residentes sem janela e, por último, sync de nuvem. Depois anuncia o que
  fechou.
- Pedido pesado: o prompt manda consultar `mcp__pc__memoria` e perguntar o que
  fechar (`mcp__pc__fechar_app`, educado; `forcar` só se mandarem).

## Resumo falado e independência (0.2)
- `scripts/falar.ps1` abre uma segunda instância com `--falar-arquivo=<txt>`, e
  o `falarArquivo()` do `main.js` fala o texto. Sem o Orbe, usa edge-tts direto.
  Quem chama é a skill `/orbe:resumo`.
- `scripts/iniciar.ps1` abre o Orbe pelo atalho do Menu Iniciar via
  `explorer.exe`, para ele não ficar preso ao job do terminal ou da sessão que
  o lançou. `Start-Process` e `Win32_Process.Create` herdam o job.

## Sempre de pé (0.2.1)
- `scripts/vigia.ps1`, pela tarefa agendada "Orbe vigia" (a cada minuto e no
  logon), reabre o Orbe pelo explorer com `--vigia` se ele não estiver
  rodando. A segunda instância ignora `--vigia`.
- `%APPDATA%\Orbe\parado.flag`, criado pelo "Sair" e pelo `iniciar.ps1
  -SoParar` e apagado no início, impede o vigia de reabrir quem foi fechado de
  propósito.
- O instalador registra o vigia; `-SemVigia` pula. O desinstalador remove.
- Se o renderer cair ou travar, a tela recarrega. O app e o `voz.py` rodam com
  prioridade de CPU acima do normal.
- Escuta "vazia" (o VAD de energia não viu fala, ex.: ruído alto) com pico ≥
  ruído×1,3 vai para o Whisper, com VAD Silero e o filtro de alucinações
  `_fala_real`. Se for fala real, vale.

## Registro de mudanças feitas pelo próprio Orbe
(vazio)
