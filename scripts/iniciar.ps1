# iniciar.ps1 — (re)inicia o Orbe FORA de qualquer sessão do Claude Code ou terminal.
# Lançado direto de um terminal, o Orbe vira filho dele e pode morrer junto quando o terminal
# fecha. Abrindo o atalho do Menu Iniciar pelo explorer.exe, quem cria o processo é o shell do
# Windows (igual a um clique do usuário ou ao início com o Windows): fica independente.
# (Win32_Process.Create via WMI não serve: o processo também herda um job.)
# Uso: powershell -ExecutionPolicy Bypass -File iniciar.ps1 [-Destino <instalação>] [-SoParar]
param(
  [string]$Destino = (Join-Path $env:LOCALAPPDATA 'Orbe'),
  [switch]$SoParar
)
$app = Join-Path $Destino 'app'
$exe = Join-Path $app 'node_modules\electron\dist\electron.exe'
$lnk = Join-Path ([Environment]::GetFolderPath('Programs')) 'Orbe.lnk'

Get-CimInstance Win32_Process -Filter "Name='electron.exe'" |
  Where-Object { $_.CommandLine -and $_.CommandLine -like "*$app*" } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
if ($SoParar) {
  $dados = Join-Path $env:APPDATA 'Orbe'; New-Item -ItemType Directory -Force $dados | Out-Null
  Set-Content (Join-Path $dados 'parado.flag') (Get-Date -Format o)
  'Orbe parado (o vigia não reabre até o próximo início)'; exit 0
}
if (-not (Test-Path $exe)) { 'Orbe não instalado'; exit 1 }
Start-Sleep 2

# atalho no Menu Iniciar (também serve para o usuário abrir à mão)
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
$s.TargetPath = $exe; $s.Arguments = "`"$app`""; $s.WorkingDirectory = $app
$s.IconLocation = (Join-Path $app 'icone.ico'); if (-not (Test-Path $s.IconLocation)) { $s.IconLocation = "$exe,0" }
$s.Description = 'Orbe — assistente de voz'; $s.Save()

explorer.exe $lnk
Start-Sleep 3
$p = Get-CimInstance Win32_Process -Filter "Name='electron.exe'" |
  Where-Object { $_.CommandLine -like "*$app*" -and $_.CommandLine -notlike '*--type=*' } | Select-Object -First 1
if (-not $p) { 'falhou: o Orbe não abriu'; exit 1 }
"Orbe iniciado (PID $($p.ProcessId)), independente deste terminal"
