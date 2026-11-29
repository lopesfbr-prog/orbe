---
name: resumo
description: Fala em voz alta, pelo Orbe, um resumo curto da sua última resposta (ou do tema pedido). Use quando o usuário digitar /orbe:resumo ou /resumo, opcionalmente com um tema, ou pedir "fala o resumo", "me fala em áudio".
---

# Resumo falado

Para quem não quer ler respostas longas na tela: você resume e o Orbe fala.

1. Escreva o resumo da sua **última resposta nesta conversa**. Se veio um tema
   junto do comando ($ARGUMENTS), resuma o que foi dito sobre esse tema.
   - Português do Brasil **falado**: de 2 a 4 frases curtas, como você diria
     em voz alta.
   - Comece pela conclusão. Depois, o que a pessoa precisa decidir ou fazer, se houver.
   - Proibido: markdown, listas, emojis, URLs, caminhos de arquivo, código.
     Números, siglas e nomes do jeito que se fala.
   - Nada de "resumindo" ou "em resumo". Vá direto.
2. Grave o texto, e só ele, com a ferramenta Write, em
   `%APPDATA%\Orbe\resumo.txt`. Expanda para o caminho real, ex.:
   `C:\Users\<usuário>\AppData\Roaming\Orbe\resumo.txt`.
3. Rode o script `scripts/falar.ps1` do plugin. Ele fica dois níveis acima
   desta pasta:
   `powershell -NoProfile -ExecutionPolicy Bypass -File "<plugin>\scripts\falar.ps1"`
   - Com o Orbe aberto, ele fala: o orbe aparece, fala e some.
   - Sem o Orbe, o áudio toca direto. Se o Orbe não estiver instalado, avise e
     ofereça instalar (skill `orbe`).
4. Na tela, responda só com uma linha: `🔊 ` seguido do resumo.
