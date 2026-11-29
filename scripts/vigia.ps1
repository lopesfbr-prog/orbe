# vigia.ps1 — o Orbe não pode sumir. Roda a cada minuto pela tarefa agendada "Orbe vigia"
# (criada pelo instalar.ps1). Se o Orbe não estiver rodando, abre de novo pelo explorer
# (independente de qualquer terminal ou sessão). Respeita quem fechou de propósito:
# "Sair" na bandeja e iniciar.ps1 -SoParar criam %APPDATA%\Orbe\parado.flag.
param([string]$Destino = (Join-Path $env:LOCALAPPDATA 'Orbe'))
$app = Join-Path $Destino 'app'
$exe = Join-Path $app 'node_modules\electron\dist\electron.exe'
$dados = Join-Path $env:APPDATA 'Orbe'
$lnk = Join-Path $Destino 'Orbe-vigia.lnk'

if (Test-Path (Join-Path $dados 'parado.flag')) { exit 0 }
if (-not (Test-Path $exe)) { exit 0 }
$vivo = Get-CimInstance Win32_Process -Filter "Name='electron.exe'" |
  Where-Object { $_.CommandLine -like "*$app*" -and $_.CommandLine -notlike '*--type=*' }
if ($vivo) { exit 0 }

if (-not (Test-Path $lnk)) {
  $s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
  # --vigia: se outra instância já estiver subindo, a segunda não abre a escuta
  $s.TargetPath = $exe; $s.Arguments = "`"$app`" --vigia"; $s.WorkingDirectory = $app; $s.Save()
}
Add-Content (Join-Path $dados 'orbe.log') ("[{0}] vigia: Orbe não estava rodando — reabrindo" -f (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')) -Encoding UTF8
explorer.exe $lnk
