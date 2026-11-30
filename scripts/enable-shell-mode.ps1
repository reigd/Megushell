param(
    [switch]$DryRun,
    [switch]$Force,
    [string]$InstallDir
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $InstallDir) {
    $Candidates = @(
        (Join-Path $ScriptDir ".."),
        (Join-Path $ScriptDir "..\src-tauri\target\release")
    )
    foreach ($c in $Candidates) {
        if ((Test-Path (Join-Path $c "guardian.exe")) -and (Test-Path (Join-Path $c "ggshell.exe"))) {
            $InstallDir = (Resolve-Path $c).Path
            break
        }
    }
}

if (-not $InstallDir) {
    throw "Could not find guardian.exe and ggshell.exe together. Pass -InstallDir <path> or build release first."
}

$GuardianExe = Join-Path $InstallDir "guardian.exe"
$GgshellExe = Join-Path $InstallDir "ggshell.exe"
if (-not (Test-Path $GuardianExe) -or -not (Test-Path $GgshellExe)) {
    throw "Missing guardian.exe or ggshell.exe under '$InstallDir'."
}

if (-not $Force -and -not $DryRun) {
    Write-Warning "Shell mode replaces explorer.exe as your per-user Windows shell (HKCU\Winlogon\Shell)."
    Write-Warning "Limitations (see docs/limitations.md): no Windows Start menu, Win+X tray icons, or native notifications."
    Write-Warning "Apple-recommended test environment: VM or Windows Sandbox (scripts\ggshell-sandbox.wsb)."
    $reply = Read-Host "Type YES to opt in on this user account"
    if ($reply -cne "YES") {
        Write-Host "Cancelled. No registry keys were modified."
        exit 0
    }
}

$WinlogonPath = "HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Winlogon"
$AppDataDir = if ($env:APPDATA) { Join-Path $env:APPDATA "GGShell" } else { Join-Path $env:TEMP "GGShell" }
$BackupFile = Join-Path $AppDataDir "winlogon-shell-backup.txt"
$ShellCmd = "`"$GuardianExe`" --target `"$GgshellExe`" --target-args `"--desktop --shell-mode`" --fallback `"$env:SystemRoot\explorer.exe`""

Write-Host "[GGShell Shell Mode] InstallDir: $InstallDir"
Write-Host "[GGShell Shell Mode] Winlogon Shell value -> $ShellCmd"

if ($DryRun) {
    Write-Host "[DRY-RUN] Registry unchanged. Recovery script: $(Join-Path $ScriptDir 'restore-explorer.ps1')"
    exit 0
}

if (-not (Test-Path $AppDataDir)) {
    New-Item -Path $AppDataDir -ItemType Directory -Force | Out-Null
}
if (-not (Test-Path $WinlogonPath)) {
    New-Item -Path $WinlogonPath -Force | Out-Null
}

$existing = (Get-ItemProperty -Path $WinlogonPath -Name "Shell" -ErrorAction SilentlyContinue).Shell
if ($existing -and -not ($existing -match "guardian\.exe|ggshell\.exe")) {
    [IO.File]::WriteAllText($BackupFile, $existing, (New-Object System.Text.UTF8Encoding $false))
}

Set-ItemProperty -Path $WinlogonPath -Name "Shell" -Value $ShellCmd -Type String -Force
Write-Host "Shell mode enabled for current user. Sign out and sign back in to activate, or run scripts\restore-explorer.ps1 to revert."
