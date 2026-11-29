# desinstalar.ps1 — fecha o Orbe, tira do início do Windows e apaga a instalação.
# Uso: powershell -ExecutionPolicy Bypass -File desinstalar.ps1 [-Destino <pasta>] [-ApagarDados]
# -ApagarDados também apaga %APPDATA%\Orbe (config, permissões, o que ele aprendeu, log).
param(
  [string]$Destino = (Join-Path $env:LOCALAPPDATA 'Orbe'),
  [switch]$ApagarDados
)
$ErrorActionPreference = 'Stop'

Unregister-ScheduledTask -TaskName 'Orbe vigia' -Confirm:$false -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='electron.exe'" |
  Where-Object { $_.CommandLine -and $_.CommandLine -like "*$Destino*" } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep 2

# entradas de "iniciar com o Windows" que apontam para esta instalação
$run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$props = Get-ItemProperty $run
foreach ($p in $props.PSObject.Properties) {
  if ($p.Name -notlike 'PS*' -and "$($p.Value)" -like "*$Destino*") {
    Remove-ItemProperty $run -Name $p.Name
    Write-Host "Removido do início do Windows: $($p.Name)"
  }
}

$lnk = Join-Path ([Environment]::GetFolderPath('Programs')) 'Orbe.lnk'
if (Test-Path $lnk) { Remove-Item $lnk -Force }
if (Test-Path $Destino) { Remove-Item $Destino -Recurse -Force; Write-Host "Apagado: $Destino" }
if ($ApagarDados) {
  $dados = Join-Path $env:APPDATA 'Orbe'
  if (Test-Path $dados) { Remove-Item $dados -Recurse -Force; Write-Host "Apagado: $dados" }
} else {
  Write-Host "Seus dados ficaram em $env:APPDATA\Orbe (use -ApagarDados para apagar)."
}
Write-Host 'Orbe desinstalado.' -ForegroundColor Green
