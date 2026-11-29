# instalar.ps1 — instala (ou atualiza) o Orbe em %LOCALAPPDATA%\Orbe e liga o app.
# Uso: powershell -ExecutionPolicy Bypass -File instalar.ps1 [-Destino <pasta>] [-SemIniciar]
# Rodar de novo atualiza o código e mantém venv, modelos e dados (%APPDATA%\Orbe).
param(
  [string]$Destino = (Join-Path $env:LOCALAPPDATA 'Orbe'),
  [switch]$SemIniciar,
  [switch]$SemVigia
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Origem = Split-Path -Parent $PSScriptRoot           # raiz do repositório/plugin
function Passo($t) { Write-Host "`n==> $t" -ForegroundColor Cyan }
function Falha($t) { Write-Host "ERRO: $t" -ForegroundColor Red; exit 1 }

# ---------- pré-requisitos ----------
Passo 'Conferindo pré-requisitos'
if ($env:OS -ne 'Windows_NT') { Falha 'o Orbe só roda no Windows 10/11.' }

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Falha 'Node.js 18+ não encontrado. Instale em https://nodejs.org (ou: winget install OpenJS.NodeJS.LTS).' }
$nv = [int]((& node --version).TrimStart('v').Split('.')[0])
if ($nv -lt 18) { Falha "Node.js $nv é antigo; precisa do 18 ou mais novo." }

$py = $null
foreach ($c in @(@('py', '-3'), @('python'))) {
  if (Get-Command $c[0] -ErrorAction SilentlyContinue) {
    try {
      $v = & $c[0] @($c[1..9] | Where-Object { $_ }) -c "import sys; print('%d.%d' % sys.version_info[:2])" 2>$null
      if ($v -and [version]$v -ge [version]'3.10') { $py = $c; break }
    } catch {}
  }
}
if (-not $py) { Falha 'Python 3.10+ não encontrado. Instale em https://python.org (ou: winget install Python.Python.3.12).' }

$claude = Get-Command claude -ErrorAction SilentlyContinue
if (-not $claude -and -not (Test-Path "$env:USERPROFILE\.local\bin\claude.exe")) {
  Falha 'Claude Code não encontrado. Instale (https://claude.com/claude-code) e faça login com "claude" uma vez.'
}
Write-Host "Node $nv, Python $v, Claude Code ok"

# ---------- para o Orbe se estiver rodando desta pasta ----------
$rodando = Get-CimInstance Win32_Process -Filter "Name='electron.exe'" |
  Where-Object { $_.CommandLine -and $_.CommandLine -like "*$Destino*" }
if ($rodando) { Passo 'Fechando o Orbe que está rodando'; $rodando | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } ; Start-Sleep 2 }

# ---------- copia o código ----------
Passo "Copiando o código para $Destino"
New-Item -ItemType Directory -Force $Destino | Out-Null
foreach ($d in 'app', 'ui', 'voz', 'scripts') {
  robocopy (Join-Path $Origem $d) (Join-Path $Destino $d) /E /NFL /NDL /NJH /NJS /NP /XD node_modules .venv modelos __pycache__ | Out-Null
  if ($LASTEXITCODE -ge 8) { Falha "falha ao copiar $d" }
}
Copy-Item (Join-Path $Origem 'CLAUDE.md') $Destino -Force -ErrorAction SilentlyContinue
$LASTEXITCODE = 0

# ---------- app (Electron + Agent SDK) ----------
Passo 'Instalando dependências do app (npm)'
Push-Location (Join-Path $Destino 'app')
& npm install --omit=dev --no-audit --no-fund
if ($LASTEXITCODE) { Pop-Location; Falha 'npm install falhou' }
if (-not (Test-Path 'node_modules\electron\dist\electron.exe')) {
  Write-Host 'Baixando o binário do Electron...'
  & node node_modules\electron\install.js
  if (-not (Test-Path 'node_modules\electron\dist\electron.exe')) { Pop-Location; Falha 'o Electron não baixou' }
}
Pop-Location

# ---------- voz (Python) ----------
$voz = Join-Path $Destino 'voz'
$vpy = Join-Path $voz '.venv\Scripts\python.exe'
if (-not (Test-Path $vpy)) {
  Passo 'Criando o ambiente Python da voz'
  & $py[0] @($py[1..9] | Where-Object { $_ }) -m venv (Join-Path $voz '.venv')
  if (-not (Test-Path $vpy)) { Falha 'não consegui criar o venv' }
}
Passo 'Instalando dependências da voz (pip)'
& $vpy -m pip install --upgrade pip -q
& $vpy -m pip install -q -r (Join-Path $voz 'requirements.txt')
if ($LASTEXITCODE) { Falha 'pip install falhou' }

# ---------- modelos ----------
$modelos = Join-Path $voz 'modelos'
New-Item -ItemType Directory -Force $modelos | Out-Null
$vosk = Join-Path $modelos 'vosk-model-small-pt-0.3'
if (-not (Test-Path (Join-Path $vosk 'final.mdl'))) {
  Passo 'Baixando o modelo de ativação (Vosk pt, 31 MB)'
  $zip = Join-Path $env:TEMP 'vosk-model-small-pt-0.3.zip'
  Invoke-WebRequest 'https://alphacephei.com/vosk/models/vosk-model-small-pt-0.3.zip' -OutFile $zip
  Expand-Archive $zip -DestinationPath $modelos -Force
  Remove-Item $zip -Force
}
Passo 'Baixando/conferindo o modelo de transcrição (Whisper small, ~470 MB na primeira vez)'
& $vpy -c "from faster_whisper import WhisperModel; WhisperModel('small', device='cpu', compute_type='int8', download_root=r'$modelos\whisper'); print('whisper ok')"
if ($LASTEXITCODE) { Falha 'não consegui baixar o modelo Whisper' }

# ---------- vigia: reabre o Orbe se ele sumir ----------
if (-not $SemVigia) {
  Passo 'Registrando o vigia (tarefa agendada "Orbe vigia", a cada minuto)'
  $a = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $Destino 'scriptsigia.ps1')`" -Destino `"$Destino`""
  $t1 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
  $t2 = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  $s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 2)
  $p = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName 'Orbe vigia' -Description 'Reabre o Orbe (assistente de voz) se ele sumir.' -Action $a -Trigger $t1, $t2 -Settings $s -Principal $p -Force | Out-Null
}

# ---------- pronto ----------
$electron = Join-Path $Destino 'app\node_modules\electron\dist\electron.exe'
Write-Host "`nOrbe instalado em $Destino" -ForegroundColor Green
Write-Host 'Atalho: Ctrl+Alt+Espaço · Voz: "Orbe" ou "Claudinho" · Config: %APPDATA%\Orbe\orbe.json'
if (-not $SemIniciar) {
  # pelo explorer (atalho no Menu Iniciar): o Orbe não fica preso a este terminal/sessão
  & (Join-Path $Destino 'scripts\iniciar.ps1') -Destino $Destino
  Write-Host 'Carrega a voz em ~20 s. Ele também passa a abrir com o Windows.'
}
