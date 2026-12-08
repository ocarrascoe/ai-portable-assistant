# Windows PowerShell background runner for AI Portable Assistant (AIPA).
# Loads %USERPROFILE%\.aipa\.env, points AIPA_CONFIG at %USERPROFILE%\.aipa\aipa.toml,
# and executes `aipa-broker.exe serve`.

param(
    [string]$AipaHome = $(Join-Path $env:USERPROFILE ".aipa"),
    [string]$BrokerBin = ""
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Split-Path -Parent $ScriptDir

if ([string]::IsNullOrWhiteSpace($BrokerBin)) {
    $BrokerBin = Join-Path $RepoRoot "apps\broker-rs\target\release\aipa-broker.exe"
}

if (-not (Test-Path $BrokerBin)) {
    Write-Error "aipa-broker.exe not found at $BrokerBin. Run scripts\aipa-setup.ps1 first."
    exit 1
}

$EnvFile = Join-Path $AipaHome ".env"
$ConfigFile = Join-Path $AipaHome "aipa.toml"

if (-not (Test-Path $EnvFile)) {
    Write-Error "Missing $EnvFile. Run scripts\aipa-setup.ps1 to initialize configuration."
    exit 1
}

if (-not (Test-Path $ConfigFile)) {
    Write-Error "Missing $ConfigFile. Run scripts\aipa-setup.ps1 to initialize configuration."
    exit 1
}

Get-Content -LiteralPath $EnvFile -Encoding UTF8 | ForEach-Object {
    $line = $_.Trim()
    if ([string]::IsNullOrWhiteSpace($line) -or $line.StartsWith("#")) {
        return
    }
    $eqIdx = $line.IndexOf("=")
    if ($eqIdx -le 0) {
        return
    }
    $key = $line.Substring(0, $eqIdx).Trim()
    $rawVal = $line.Substring($eqIdx + 1).Trim()

    if ($rawVal.StartsWith("'") -and $rawVal.EndsWith("'") -and $rawVal.Length -ge 2) {
        $val = $rawVal.Substring(1, $rawVal.Length - 2).Replace("'\''", "'")
    } elseif ($rawVal.StartsWith('"') -and $rawVal.EndsWith('"') -and $rawVal.Length -ge 2) {
        $val = $rawVal.Substring(1, $rawVal.Length - 2)
    } else {
        $val = $rawVal
    }

    [System.Environment]::SetEnvironmentVariable($key, $val, "Process")
}

[System.Environment]::SetEnvironmentVariable("AIPA_CONFIG", $ConfigFile, "Process")

& $BrokerBin serve
exit $LASTEXITCODE
