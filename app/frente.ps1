# frente.ps1 — traz para a frente a janela de um app recém-aberto.
# O Windows só deixa o processo em primeiro plano trocar o foco (senão a janela só pisca
# na barra de tarefas). Um toque sintético de Alt + AttachThreadInput liberam essa trava.
# Uso: -Processo chrome   (nome do processo)   e/ou   -Titulo Excel   (parte do título)
# Criado pelo próprio Orbe em 28/11/2026; generalizado para qualquer app no mesmo dia.
param([string]$Processo = '', [string]$Titulo = '', [int]$Segundos = 10)

Add-Type -Namespace Orbe -Name Win -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
[DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr p);
[DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool f);
[DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
'@

function Achar {
    $ps = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }
    if ($Processo) { $ps = $ps | Where-Object { $_.ProcessName -like "*$Processo*" } }
    if ($Titulo)   { $ps = $ps | Where-Object { $_.MainWindowTitle -like "*$Titulo*" } }
    $ps | Sort-Object StartTime -Descending -ErrorAction SilentlyContinue | Select-Object -First 1
}

$fim = (Get-Date).AddSeconds($Segundos)
while ((Get-Date) -lt $fim) {
    Start-Sleep -Milliseconds 350
    $j = Achar
    if (-not $j) { continue }
    $h = $j.MainWindowHandle
    if ([Orbe.Win]::GetForegroundWindow() -eq $h) { "frente: $($j.MainWindowTitle)"; exit 0 }
    $fg = [Orbe.Win]::GetForegroundWindow()
    $t1 = [Orbe.Win]::GetWindowThreadProcessId($fg, [IntPtr]::Zero)
    $t2 = [Orbe.Win]::GetCurrentThreadId()
    [void][Orbe.Win]::AttachThreadInput($t2, $t1, $true)
    [Orbe.Win]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)          # Alt pressionado
    if ([Orbe.Win]::IsIconic($h)) { [void][Orbe.Win]::ShowWindow($h, 9) } else { [void][Orbe.Win]::ShowWindow($h, 5) }
    [void][Orbe.Win]::BringWindowToTop($h)
    [void][Orbe.Win]::SetForegroundWindow($h)
    [Orbe.Win]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)          # Alt solto
    [void][Orbe.Win]::AttachThreadInput($t2, $t1, $false)
    Start-Sleep -Milliseconds 250
    if ([Orbe.Win]::GetForegroundWindow() -eq $h) { "frente: $($j.MainWindowTitle)"; exit 0 }
}
'falhou'
exit 1
