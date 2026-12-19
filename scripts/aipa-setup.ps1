# Deterministic Windows PowerShell onboarding & workstation launcher for AI Portable Assistant (AIPA).

param(
    [switch]$Check,
    [switch]$DownloadWhisperModel,
    [switch]$InstallBridge,
    [switch]$InstallService,
    [switch]$DisableRemoteCommands,
    [string]$AipaHome = $(Join-Path $env:USERPROFILE ".aipa"),
    [switch]$Help,
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$ForwardArgs
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Split-Path -Parent $ScriptDir
$BrokerManifest = Join-Path $RepoRoot "apps\broker-rs\Cargo.toml"
$BrokerBin = Join-Path $RepoRoot "apps\broker-rs\target\release\aipa-broker.exe"
$BridgeDir = Join-Path $RepoRoot "extensions\vscode-aipa-bridge"
$WhisperDir = Join-Path $AipaHome "models"
$WhisperModel = Join-Path $WhisperDir "ggml-small.bin"
$WhisperUrl = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin"

function Show-Usage {
    @"
Usage: powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 [OPTIONS]

Deterministic Windows workstation setup for AI Portable Assistant (AIPA).

Options:
  -Check                 Run non-destructive environment diagnostics (Tailscale, ntfy, tools)
  -DownloadWhisperModel  Download offline Whisper ggml-small.bin to %USERPROFILE%\.aipa\models\
  -InstallBridge           Build vscode-aipa-bridge, install into %USERPROFILE%\.vscode\extensions\, sync secret
  -DisableRemoteCommands   With -InstallBridge: disable remote command execution (Q&A + file edits only)
  -InstallService          Register & start a user-level Scheduled Task ('AIPA Broker')
  -AipaHome <DIR>        Target config directory (default: %USERPROFILE%\.aipa)
  -Help                  Show this help message
  [setup options...]     Forwarded to aipa-broker.exe setup (e.g. --non-interactive --profile enterprise_safe)
"@
}

function Ensure-BrokerBinary {
    if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
        Write-Error "Rust toolchain ('cargo') was not found in PATH. Install from https://rustup.rs (or: winget install Rustlang.Rustup)."
        exit 1
    }

    $needsBuild = -not (Test-Path $BrokerBin)
    if (-not $needsBuild) {
        $binTime = (Get-Item $BrokerBin).LastWriteTimeUtc
        $srcDir = Join-Path $RepoRoot "apps\broker-rs\src"
        $newer = Get-ChildItem -Path $srcDir -Recurse -File | Where-Object { $_.LastWriteTimeUtc -gt $binTime } | Select-Object -First 1
        if ($newer -or ((Get-Item $BrokerManifest).LastWriteTimeUtc -gt $binTime)) {
            $needsBuild = $true
        }
    }

    if ($needsBuild) {
        Write-Host "Building release binary for aipa-broker.exe..."
        & cargo build --release --manifest-path $BrokerManifest
        if ($LASTEXITCODE -ne 0) {
            exit $LASTEXITCODE
        }
    }
}

function Download-Whisper {
    New-Item -ItemType Directory -Force -Path $WhisperDir | Out-Null
    if ((Test-Path $WhisperModel) -and ((Get-Item $WhisperModel).Length -gt 0)) {
        Write-Host "[OK] Whisper model already exists at $WhisperModel"
        return
    }
    Write-Host "Downloading ggml-small.bin to $WhisperModel ..."
    $tmp = "$WhisperModel.tmp"
    Invoke-WebRequest -Uri $WhisperUrl -OutFile $tmp -UseBasicParsing
    Move-Item -Force $tmp $WhisperModel
    Write-Host "[OK] Downloaded Whisper model to $WhisperModel"
}

function Check-TailscaleAndNtfy {
    Write-Host ""
    Write-Host "Network & Notification Readiness:"

    $tsCmd = Get-Command tailscale -ErrorAction SilentlyContinue
    if ($tsCmd) {
        try {
            $tsJsonRaw = & $tsCmd.Source status --json 2>$null
            if ($LASTEXITCODE -eq 0 -and $tsJsonRaw) {
                $tsJson = $tsJsonRaw | ConvertFrom-Json
                $dnsName = ""
                if ($tsJson.Self -and $tsJson.Self.DNSName) {
                    $dnsName = $tsJson.Self.DNSName.TrimEnd(".")
                }
                $tsIp = (& $tsCmd.Source ip -4 2>$null | Select-Object -First 1)
                if ($dnsName) {
                    Write-Host "  [OK]      tailscale    logged in (MagicDNS: $dnsName, IP: $tsIp)"
                } else {
                    Write-Host "  [WARN]    tailscale    installed, sign in required (run: tailscale up)"
                }
            } else {
                Write-Host "  [WARN]    tailscale    installed, not signed in yet (run: tailscale up)"
            }
        } catch {
            Write-Host "  [WARN]    tailscale    unable to query status (sign in via Tailscale tray app or 'tailscale up')"
        }
    } else {
        Write-Host "  [MISSING] tailscale    install via: winget install Tailscale.Tailscale"
    }

    $envFile = Join-Path $AipaHome ".env"
    if (Test-Path $envFile) {
        $ntfyLine = Get-Content $envFile | Where-Object { $_ -match '^AIPA_NTFY_TOPIC=' } | Select-Object -First 1
        if ($ntfyLine) {
            Write-Host "  [OK]      ntfy         topic configured in $envFile"
        } else {
            Write-Host "  [INFO]    ntfy         not configured yet (pass --ntfy-auto or --ntfy-topic <topic>)"
        }
    } else {
        Write-Host "  [INFO]    ntfy         no .env yet in $AipaHome"
    }

    $extEntry = Join-Path $env:USERPROFILE ".vscode\extensions\aipa.vscode-aipa-bridge-0.1.0\dist\extension.js"
    if (Test-Path $extEntry) {
        Write-Host "  [OK]      vscode-bridge installed at $(Split-Path (Split-Path $extEntry))"
    } else {
        Write-Host "  [MISSING] vscode-bridge not installed yet (run: scripts\aipa-setup.ps1 -InstallBridge)"
    }
}

function Read-EnvValueFromFile([string]$EnvFile, [string]$VarName) {
    $prefix = "$VarName="
    foreach ($rawLine in (Get-Content -LiteralPath $EnvFile -Encoding UTF8)) {
        $line = $rawLine.Trim()
        if ($line.StartsWith($prefix)) {
            $rhs = $line.Substring($prefix.Length).Trim()
            if ($rhs.StartsWith("'") -and $rhs.EndsWith("'") -and $rhs.Length -ge 2) {
                return $rhs.Substring(1, $rhs.Length - 2).Replace("'\''", "'")
            }
            return $rhs.Trim("'`"")
        }
    }
    return ""
}

function Install-VscodeBridge {
    if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
        Write-Error "'pnpm' is required to build extensions\vscode-aipa-bridge. Install Node.js LTS then run: corepack enable pnpm"
        exit 1
    }

    Write-Host "Building vscode-aipa-bridge..."
    Push-Location $BridgeDir
    try {
        & pnpm install --frozen-lockfile
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        & pnpm run build
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } finally {
        Pop-Location
    }

    $extTarget = Join-Path $env:USERPROFILE ".vscode\extensions\aipa.vscode-aipa-bridge-0.1.0"
    if (Test-Path $extTarget) {
        Remove-Item -Recurse -Force $extTarget
    }
    New-Item -ItemType Directory -Force -Path (Join-Path $extTarget "dist") | Out-Null
    Copy-Item (Join-Path $BridgeDir "package.json") (Join-Path $extTarget "package.json")
    Copy-Item (Join-Path $BridgeDir "dist\*.js") (Join-Path $extTarget "dist")
    Write-Host "[OK] Installed VS Code extension into $extTarget"

    $envFile = Join-Path $AipaHome ".env"
    if (-not (Test-Path $envFile)) {
        Write-Host "[WARN] $envFile not found yet; run setup first, then re-run -InstallBridge to sync aipaBridge.secret."
        return
    }

    $secret = Read-EnvValueFromFile $envFile "AIPA_COPILOT_BRIDGE_SECRET"
    if ([string]::IsNullOrWhiteSpace($secret)) {
        Write-Host "[WARN] AIPA_COPILOT_BRIDGE_SECRET is empty in $envFile; skipped settings.json sync."
        return
    }
    $defaultAgent = (Read-EnvValueFromFile $envFile "AIPA_AGENT_PROVIDER").Trim().ToLowerInvariant()
    $configuredAgents = @((Read-EnvValueFromFile $envFile "AIPA_ENABLED_AGENTS") -split "," | ForEach-Object {
        $agent = $_.Trim().ToLowerInvariant()
        if ($agent -eq "github-copilot") { "copilot" } else { $agent }
    } | Where-Object { $_ })
    if ($defaultAgent -eq "github-copilot") { $defaultAgent = "copilot" }
    if ($defaultAgent) { $configuredAgents += $defaultAgent }
    $uniqueAgents = @($configuredAgents | Select-Object -Unique)
    if ($configuredAgents -notcontains "copilot" -and $configuredAgents -notcontains "github-copilot") {
        Write-Host "[INFO] Copilot is not enabled in this broker configuration; skipped bridge settings."
        return
    }

    $rawWorkspaces = Read-EnvValueFromFile $envFile "AIPA_AGENT_WORKSPACES_COPILOT"
    if ([string]::IsNullOrWhiteSpace($rawWorkspaces)) {
        if ($uniqueAgents.Count -gt 1) {
            Write-Error "Multi-agent setup requires AIPA_AGENT_WORKSPACES_COPILOT; refusing to use global workspaces."
            exit 1
        }
        $rawWorkspaces = Read-EnvValueFromFile $envFile "AIPA_ALLOWED_WORKSPACES"
    }
    $allowedWorkspaces = @()
    if (-not [string]::IsNullOrWhiteSpace($rawWorkspaces)) {
        $allowedWorkspaces = @($rawWorkspaces.Split([System.IO.Path]::PathSeparator) | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    }

    $settingsPath = Join-Path $env:APPDATA "Code\User\settings.json"
    New-Item -ItemType Directory -Force -Path (Split-Path $settingsPath) | Out-Null

    $settingsObj = @{}
    if (Test-Path $settingsPath) {
        $rawSettings = (Get-Content -LiteralPath $settingsPath -Raw -Encoding UTF8).Trim()
        if ($rawSettings) {
            try {
                $parsed = $rawSettings | ConvertFrom-Json
                $parsed.PSObject.Properties | ForEach-Object { $settingsObj[$_.Name] = $_.Value }
            } catch {
                Write-Error "Could not parse existing $settingsPath as JSON. Remove comments/trailing commas or configure aipaBridge.secret manually in VS Code."
                exit 1
            }
        }
    }

    $settingsObj["aipaBridge.secret"] = $secret
    $settingsObj["aipaBridge.port"] = 8766
    $settingsObj["aipaBridge.autoStart"] = $true
    if ($DisableRemoteCommands) {
        $settingsObj["aipaBridge.allowCommandExecution"] = $false
        Write-Host "[INFO] Windows safe mode: aipaBridge.allowCommandExecution set to false (Q&A + reviewed file_edits only)."
    } else {
        Write-Host "[INFO] Windows lacks macOS Seatbelt OS isolation; re-run -InstallBridge -DisableRemoteCommands for Q&A + file_edit only mode."
    }
    if ($allowedWorkspaces.Count -gt 0) {
        $settingsObj["aipaBridge.allowedWorkspaces"] = $allowedWorkspaces
    }

    $jsonText = ($settingsObj | ConvertTo-Json -Depth 10)
    $tmpPath = "$settingsPath.tmp"
    [System.IO.File]::WriteAllText($tmpPath, $jsonText + "`n", (New-Object System.Text.UTF8Encoding($false)))
    Move-Item -Force $tmpPath $settingsPath
    Write-Host "[OK] Synced aipaBridge settings into $settingsPath (secret hidden)"
    Write-Host "Next inside VS Code: run Command Palette -> 'Developer: Reload Window' (once), then verify 'AIPA: Show Copilot Bridge Status'."
}

function Install-WindowsTask {
    Ensure-BrokerBinary
    $runnerScript = Join-Path $RepoRoot "scripts\broker_runner.ps1"
    $taskName = "AIPA Broker"
    $argString = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$runnerScript`" -AipaHome `"$AipaHome`""

    $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $argString
    $trigger = New-ScheduledTaskTrigger -AtLogOn
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable

    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
    Start-ScheduledTask -TaskName $taskName
    Write-Host "[OK] Registered and started Scheduled Task '$taskName' (runs at user logon, no admin required)"
}

if ($Help) {
    Show-Usage
    exit 0
}

if ($Check) {
    Ensure-BrokerBinary
    & $BrokerBin setup --check
    Check-TailscaleAndNtfy
    exit 0
}

if ($DownloadWhisperModel) {
    Download-Whisper
    exit 0
}

if ($InstallBridge) {
    Install-VscodeBridge
    exit 0
}

if ($InstallService) {
    Install-WindowsTask
    exit 0
}

Ensure-BrokerBinary

$argsList = [System.Collections.Generic.List[string]]::new()
if ($ForwardArgs) {
    foreach ($a in $ForwardArgs) { $argsList.Add($a) }
}
if (-not ($argsList -contains "--output-dir")) {
    New-Item -ItemType Directory -Force -Path $AipaHome | Out-Null
    $argsList.Add("--output-dir")
    $argsList.Add($AipaHome)
}

& $BrokerBin setup @argsList
exit $LASTEXITCODE
