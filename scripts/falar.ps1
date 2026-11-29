# falar.ps1 — fala em voz alta o texto de um arquivo (usado pela skill /orbe:resumo).
# Com o Orbe rodando, quem fala é ele (o orbe aparece, fala e some).
# Sem o Orbe, sintetiza com edge-tts (no venv do Orbe) e toca direto.
# Uso: powershell -ExecutionPolicy Bypass -File falar.ps1 [-Arquivo <txt>] [-Destino <instalação>]
param(
  [string]$Arquivo = (Join-Path $env:APPDATA 'Orbe\resumo.txt'),
  [string]$Destino = (Join-Path $env:LOCALAPPDATA 'Orbe')
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path $Arquivo)) { Write-Output "sem texto em $Arquivo"; exit 1 }

$app = Join-Path $Destino 'app'
$electron = Join-Path $app 'node_modules\electron\dist\electron.exe'
$orbe = Get-CimInstance Win32_Process -Filter "Name='electron.exe'" |
  Where-Object { $_.CommandLine -and $_.CommandLine -like "*$app*" -and $_.CommandLine -notlike '*--type=*' }

if ($orbe) {
  # segunda instância: o Electron repassa os argumentos ao Orbe que já está aberto e sai
  Start-Process $electron -ArgumentList "`"$app`"", "--falar-arquivo=$Arquivo" -WindowStyle Hidden
  Write-Output 'falado pelo Orbe'
  exit 0
}

# reserva: sem o Orbe
$py = Join-Path $Destino 'voz\.venv\Scripts\python.exe'
if (-not (Test-Path $py)) { Write-Output 'Orbe não instalado'; exit 1 }
$voz = 'pt-BR-AntonioNeural'
try { $c = Get-Content (Join-Path $env:APPDATA 'Orbe\orbe.json') -Raw | ConvertFrom-Json; if ($c.voz) { $voz = $c.voz } } catch {}
$mp3 = Join-Path $env:TEMP 'orbe-resumo.mp3'
& $py -c "import asyncio,edge_tts,sys; t=open(sys.argv[1],encoding='utf-8-sig').read(); asyncio.run(edge_tts.Communicate(t,sys.argv[3],rate='+6%').save(sys.argv[2]))" $Arquivo $mp3 $voz
Add-Type -AssemblyName PresentationCore
$p = New-Object System.Windows.Media.MediaPlayer
$p.Open([Uri]$mp3)
$t = 0; while (-not $p.NaturalDuration.HasTimeSpan -and $t -lt 50) { Start-Sleep -Milliseconds 100; $t++ }
$p.Play()
$dur = if ($p.NaturalDuration.HasTimeSpan) { $p.NaturalDuration.TimeSpan.TotalSeconds } else { 30 }
Start-Sleep -Milliseconds ([int](($dur + 0.5) * 1000))
$p.Close()
Write-Output 'falado (sem o Orbe)'
