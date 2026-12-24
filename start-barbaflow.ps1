#Requires -Version 5.1
<#
.SYNOPSIS
    Inicia o BarbaFlow (backend FastAPI na porta 8000 e frontend Vite na porta 5173)
    em duas janelas PowerShell separadas, usando a configuracao persistente backend\.env.
.DESCRIPTION
    - Nao cria usuarios, nao executa provisionamento e nao altera o banco.
    - Usa o ambiente ja existente: backend\.venv e frontend\node_modules.
    - Se uma porta ja estiver em uso, nao inicia duplicado e informa o ocorrido.
    - As janelas continuam abertas mesmo se voce fechar o terminal que chamou este script.
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\start-barbaflow.ps1
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\start-barbaflow.ps1 -BackendOnly
#>
[CmdletBinding()]
param(
    [switch]$BackendOnly,
    [switch]$FrontendOnly
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $Root 'backend'
$FrontendDir = Join-Path $Root 'frontend'
$Python = Join-Path $BackendDir '.venv\Scripts\python.exe'
$EnvFile = Join-Path $BackendDir '.env'
$BackendPort = 8000
$FrontendPort = 5173

function Get-PortOwner {
    param([int]$Port)
    try {
        $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop | Select-Object -First 1
        if ($conn) { return [int]$conn.OwningProcess }
    } catch { }
    return $null
}

function Encode-Script {
    param([string]$Text)
    return [Convert]::ToBase64String([System.Text.Encoding]::Unicode.GetBytes($Text))
}

function Start-BarbaFlowWindow {
    param([string]$Title, [string]$Script, [int]$Port, [string]$Name)
    $body = "`$Host.UI.RawUI.WindowTitle = '$Title'`r`n" + $Script
    $encoded = Encode-Script $body
    $proc = Start-Process -FilePath 'powershell.exe' -ArgumentList @(
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $encoded
    ) -PassThru
    Write-Host ("[BarbaFlow] Janela do {0} aberta (PID {1}). Aguardando a porta {2}..." -f $Name, $proc.Id, $Port)
    return $proc.Id
}

function Wait-BackendReady {
    param([int]$Port, [int]$TimeoutSeconds = 45)
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        try {
            $resp = Invoke-WebRequest -UseBasicParsing -Uri ("http://127.0.0.1:{0}/api/health" -f $Port) -TimeoutSec 2
            if ($resp.StatusCode -eq 200) { return $true }
        } catch { }
        Start-Sleep -Milliseconds 500
    }
    return $false
}

function Wait-PortOpen {
    param([int]$Port, [int]$TimeoutSeconds = 45)
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if (Get-PortOwner -Port $Port) { return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
}

if ($BackendOnly -and $FrontendOnly) {
    Write-Host '[BarbaFlow] Use apenas um dos parametros: -BackendOnly ou -FrontendOnly.' -ForegroundColor Red
    exit 1
}

if (-not $FrontendOnly) {
    if (-not (Test-Path -LiteralPath $EnvFile)) {
        Write-Host ('[BarbaFlow] Arquivo de configuracao nao encontrado: {0}' -f $EnvFile) -ForegroundColor Red
        Write-Host '[BarbaFlow] Crie o backend\.env conforme o README (secao "Comecando localmente"). Nada foi iniciado.'
        exit 1
    }
    if (-not (Test-Path -LiteralPath $Python)) {
        Write-Host ('[BarbaFlow] Python da venv nao encontrado: {0}' -f $Python) -ForegroundColor Red
        Write-Host '[BarbaFlow] Crie o ambiente com: cd backend; python -m venv .venv; .\.venv\Scripts\pip install -r requirements.txt -r requirements-dev.txt'
        exit 1
    }
}

$npm = $null
if (-not $BackendOnly) {
    if (-not (Test-Path -LiteralPath (Join-Path $FrontendDir 'node_modules'))) {
        Write-Host '[BarbaFlow] frontend\node_modules nao encontrado. Rode: cd frontend; npm install' -ForegroundColor Red
        exit 1
    }
    $npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $npmCmd) {
        Write-Host '[BarbaFlow] npm.cmd nao encontrado no PATH. Instale o Node.js 20+ e tente novamente.' -ForegroundColor Red
        exit 1
    }
    $npm = $npmCmd.Source
}

$failed = $false

if (-not $FrontendOnly) {
    $owner = Get-PortOwner -Port $BackendPort
    if ($owner) {
        Write-Host ("[BarbaFlow] Backend ja esta rodando na porta {0} (PID {1}); nao sera iniciado novamente." -f $BackendPort, $owner) -ForegroundColor Yellow
    } else {
        $backendScript = @"
Set-Location -LiteralPath '$BackendDir'
Write-Host 'BarbaFlow backend - http://127.0.0.1:$BackendPort (Ctrl+C ou stop-barbaflow.ps1 para encerrar)'
& '$Python' -m uvicorn app.main:app --host 127.0.0.1 --port $BackendPort
if (`$LASTEXITCODE -ne 0) {
    Write-Host ''
    Write-Host "Backend encerrou com codigo `$LASTEXITCODE. Verifique a mensagem acima."
    Read-Host 'Pressione Enter para fechar esta janela'
}
"@
        [void](Start-BarbaFlowWindow -Title 'BarbaFlow Backend (8000)' -Script $backendScript -Port $BackendPort -Name 'backend')
        if (Wait-BackendReady -Port $BackendPort) {
            Write-Host ("[BarbaFlow] Backend pronto em http://127.0.0.1:{0} (health OK)." -f $BackendPort) -ForegroundColor Green
        } else {
            Write-Host ("[BarbaFlow] Backend nao respondeu em http://127.0.0.1:{0}/api/health dentro do tempo esperado. Veja a janela do backend." -f $BackendPort) -ForegroundColor Red
            $failed = $true
        }
    }
}

if (-not $BackendOnly) {
    $owner = Get-PortOwner -Port $FrontendPort
    if ($owner) {
        Write-Host ("[BarbaFlow] Frontend ja esta rodando na porta {0} (PID {1}); nao sera iniciado novamente." -f $FrontendPort, $owner) -ForegroundColor Yellow
    } else {
        $frontendScript = @"
Set-Location -LiteralPath '$FrontendDir'
Write-Host 'BarbaFlow frontend - http://localhost:$FrontendPort (Ctrl+C ou stop-barbaflow.ps1 para encerrar)'
& '$npm' run dev -- --host 127.0.0.1 --port $FrontendPort --strictPort
if (`$LASTEXITCODE -ne 0) {
    Write-Host ''
    Write-Host "Frontend encerrou com codigo `$LASTEXITCODE. Verifique a mensagem acima."
    Read-Host 'Pressione Enter para fechar esta janela'
}
"@
        [void](Start-BarbaFlowWindow -Title 'BarbaFlow Frontend (5173)' -Script $frontendScript -Port $FrontendPort -Name 'frontend')
        if (Wait-PortOpen -Port $FrontendPort) {
            Write-Host ("[BarbaFlow] Frontend pronto em http://localhost:{0}." -f $FrontendPort) -ForegroundColor Green
        } else {
            Write-Host ("[BarbaFlow] Frontend nao abriu a porta {0} dentro do tempo esperado. Veja a janela do frontend." -f $FrontendPort) -ForegroundColor Red
            $failed = $true
        }
    }
}

Write-Host ''
if ($failed) {
    Write-Host '[BarbaFlow] Inicializacao concluida com falha. Use .\stop-barbaflow.ps1 para encerrar o que subiu e verifique as janelas abertas.' -ForegroundColor Red
    exit 1
}
Write-Host '[BarbaFlow] Pronto para uso:'
if (-not $FrontendOnly) { Write-Host '  Backend:  http://127.0.0.1:8000  (docs: http://127.0.0.1:8000/docs)' }
if (-not $BackendOnly) { Write-Host '  Site:     http://localhost:5173' }
if (-not $FrontendOnly) { Write-Host '  Login da equipe:  http://localhost:5173/login' }
if (-not $BackendOnly) { Write-Host '  Area do cliente:  http://localhost:5173/cliente' }
Write-Host '[BarbaFlow] Para encerrar tudo: powershell -ExecutionPolicy Bypass -File .\stop-barbaflow.ps1'
exit 0
