#Requires -Version 5.1
<#
.SYNOPSIS
    Encerra os servidores locais do BarbaFlow (backend na porta 8000 e frontend na porta 5173).
.DESCRIPTION
    - Mata somente processos que estejam ouvindo nas portas 8000/5173 e cuja linha de comando
      corresponda ao BarbaFlow (uvicorn app.main:app ou Vite deste projeto).
    - Nao apaga banco, nao remove usuarios e nao altera backend\.env.
    - Se a porta estiver ocupada por outro programa, apenas avisa e nao encerra o processo.
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\stop-barbaflow.ps1
#>
[CmdletBinding()]
param(
    [int]$WaitSeconds = 15
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootNorm = $Root.TrimEnd('\').ToLowerInvariant()
$Targets = @(
    @{ Name = 'Backend'; Port = 8000; Pattern = 'uvicorn' },
    @{ Name = 'Frontend'; Port = 5173; Pattern = 'vite' }
)

function Get-PortOwner {
    param([int]$Port)
    try {
        $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop | Select-Object -First 1
        if ($conn) { return [int]$conn.OwningProcess }
    } catch { }
    return $null
}

function Get-ProcessInfo {
    param([int]$ProcessId)
    try {
        return Get-CimInstance Win32_Process -Filter ("ProcessId={0}" -f $ProcessId) -ErrorAction Stop
    } catch {
        return $null
    }
}

$stoppedAny = $false
$pending = @()

foreach ($target in $Targets) {
    $port = [int]$target.Port
    $ownerPid = Get-PortOwner -Port $port
    if (-not $ownerPid) {
        Write-Host ("[BarbaFlow] Porta {0} ({1}) ja esta livre." -f $port, $target.Name) -ForegroundColor DarkGray
        continue
    }
    $info = Get-ProcessInfo -ProcessId $ownerPid
    $cmdLine = ''
    if ($info -and $info.CommandLine) { $cmdLine = [string]$info.CommandLine }
    $cmdLower = $cmdLine.ToLowerInvariant()
    $matchesProject = ($cmdLower -like ("*" + $RootNorm + "*")) -or ($cmdLower -like '*uvicorn*app.main:app*')
    $matchesRole = $cmdLower -like ('*' + $target.Pattern + '*')
    if (-not ($matchesProject -and $matchesRole)) {
        Write-Host ("[BarbaFlow] Porta {0} ocupada pelo PID {1}, mas nao parece ser o {2} do BarbaFlow. Nao sera encerrado." -f $port, $ownerPid, $target.Name) -ForegroundColor Yellow
        Write-Host ("             Linha de comando: {0}" -f $cmdLine)
        continue
    }
    Write-Host ("[BarbaFlow] Encerrando {0} (porta {1}, PID {2})..." -f $target.Name, $port, $ownerPid)
    & taskkill.exe /PID $ownerPid /T /F 2>&1 | Out-Null
    $pending += $target
    $stoppedAny = $true
}

if (-not $stoppedAny -and $pending.Count -eq 0) {
    Write-Host '[BarbaFlow] Nada para encerrar.'
    exit 0
}

foreach ($target in $pending) {
    $port = [int]$target.Port
    $deadline = (Get-Date).AddSeconds($WaitSeconds)
    while ((Get-Date) -lt $deadline) {
        if (-not (Get-PortOwner -Port $port)) { break }
        Start-Sleep -Milliseconds 300
    }
    if (Get-PortOwner -Port $port) {
        Write-Host ("[BarbaFlow] A porta {0} ({1}) ainda esta ocupada apos a tentativa de encerramento. Feche a janela correspondente manualmente." -f $port, $target.Name) -ForegroundColor Yellow
    } else {
        Write-Host ("[BarbaFlow] Porta {0} ({1}) liberada." -f $port, $target.Name) -ForegroundColor Green
    }
}

exit 0
