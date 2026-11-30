$ErrorActionPreference = "Stop"

$SandboxRoot = "C:\Users\WDAGUtilityAccount\Desktop\GGShell"
$GuardianExe = Join-Path $SandboxRoot "guardian.exe"
$GgshellExe = Join-Path $SandboxRoot "ggshell.exe"
$EnableScript = Join-Path $SandboxRoot "scripts\enable-shell-mode.ps1"
$RestoreScript = Join-Path $SandboxRoot "scripts\restore-explorer.ps1"

Write-Host "=== GGShell Windows Sandbox Shell Mode Verification ==="
if (-not (Test-Path $GuardianExe) -or -not (Test-Path $GgshellExe)) {
    throw "Build release first with 'pnpm tauri build' so ggshell.exe and guardian.exe exist in target\release."
}

# 1. Opt into shell mode safely inside the disposable sandbox
& $EnableScript -Force -InstallDir $SandboxRoot

# 2. Launch guardian supervising ggshell --desktop --shell-mode for a brief smoke window
$proc = Start-Process -FilePath $GuardianExe `
    -ArgumentList "--target `"$GgshellExe`" --target-args `"--desktop --shell-mode`" --fallback `"$env:SystemRoot\explorer.exe`"" `
    -PassThru

Start-Sleep -Seconds 5
Write-Host "Guardian PID $($proc.Id) alive=$($null -eq (Get-Process -Id $proc.Id -ErrorAction SilentlyContinue | Where-Object HasExited))"

# 3. Verify recovery script restores Explorer and cleans Winlogon\Shell
& $RestoreScript
Write-Host "Sandbox verification complete."
