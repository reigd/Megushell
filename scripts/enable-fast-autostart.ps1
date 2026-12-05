param(
    [switch]$Disable,
    [switch]$DryRun,
    [switch]$NoElevate,
    [string]$ExePath
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $ExePath) {
    $Candidates = @(
        (Join-Path $ScriptDir "..\ggshell.exe"),
        (Join-Path $ScriptDir "..\src-tauri\target\release\ggshell.exe")
    )
    foreach ($c in $Candidates) {
        if (Test-Path $c) {
            $ExePath = (Resolve-Path $c).Path
            break
        }
    }
}

if (-not $Disable -and (-not $ExePath -or -not (Test-Path $ExePath))) {
    throw "Could not find ggshell.exe. Pass -ExePath <path> or build release first."
}

$CurrentIdentity = [Security.Principal.WindowsIdentity]::GetCurrent()
$CurrentSid = $CurrentIdentity.User.Value
$Principal = New-Object Security.Principal.WindowsPrincipal($CurrentIdentity)
$IsElevated = $Principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

$WinlogonPath = "HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Winlogon"
$RunPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
$ArsoPath = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon\UserARSO\$CurrentSid"

Write-Host "[GGShell Fast Autostart] Mode: $(if ($Disable) { 'DISABLE' } else { 'ENABLE' })$(if ($DryRun) { ' (DRY-RUN)' } else { '' })"
if ($ExePath) {
    Write-Host "[GGShell Fast Autostart] Executable: $ExePath"
}
Write-Host "[GGShell Fast Autostart] User SID: $CurrentSid (Elevated=$IsElevated)"

if ($DryRun) {
    if ($Disable) {
        Write-Host "[DRY-RUN] Would remove Scheduled Task '\GGShell' and HKCU Run 'GGShell'."
    } else {
        Write-Host "[DRY-RUN] Would set HKCU Winlogon\RestartApps=1, register Scheduled Task '\GGShell' (LogonTrigger, Priority=4, ExecutionTimeLimit=PT0S, LeastPrivilege), remove HKCU Run 'GGShell', and set UserARSO OptOut=0."
    }
    exit 0
}

if ($Disable) {
    if (Get-ItemProperty -Path $RunPath -Name "GGShell" -ErrorAction SilentlyContinue) {
        Remove-ItemProperty -Path $RunPath -Name "GGShell" -Force -ErrorAction SilentlyContinue
        Write-Host "[1/2] Removed HKCU Run 'GGShell'."
    }

    $taskExists = $false
    try {
        $ts = New-Object -ComObject Schedule.Service
        $ts.Connect()
        $null = $ts.GetFolder("\").GetTask("GGShell")
        $taskExists = $true
    } catch {
        $taskExists = $false
    }

    if ($taskExists) {
        if (-not $IsElevated) {
            if ($NoElevate) {
                throw "Administrator privileges are required to delete Scheduled Task '\GGShell'."
            }
            $argList = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$($MyInvocation.MyCommand.Path)`"", "-Disable", "-NoElevate")
            $proc = Start-Process -FilePath "powershell.exe" -ArgumentList $argList -Verb RunAs -Wait -PassThru
            exit $proc.ExitCode
        }
        & schtasks.exe /Delete /TN "\GGShell" /F | Out-Null
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to delete Scheduled Task '\GGShell' (exit=$LASTEXITCODE)."
        }
        Write-Host "[2/2] Deleted Scheduled Task '\GGShell'."
    } else {
        Write-Host "[2/2] Scheduled Task '\GGShell' not present."
    }
    Write-Host "[GGShell Fast Autostart] Disabled."
    exit 0
}

# Enable HKCU RestartApps (works without elevation) for ARSO pre-unlock session resume.
if (-not (Test-Path $WinlogonPath)) {
    New-Item -Path $WinlogonPath -Force | Out-Null
}
Set-ItemProperty -Path $WinlogonPath -Name "RestartApps" -Value 1 -Type DWord -Force
Write-Host "[1/3] Enabled HKCU Winlogon\RestartApps = 1."

if (-not $IsElevated) {
    if ($NoElevate) {
        throw "Administrator privileges are required to register Scheduled Task '\GGShell' with Priority=4 and LogonTrigger."
    }
    Write-Host "[2/3] Requesting UAC elevation to register Scheduled Task '\GGShell'..."
    $argList = @(
        "-NoProfile",
        "-ExecutionPolicy", "Bypass",
        "-File", "`"$($MyInvocation.MyCommand.Path)`"",
        "-ExePath", "`"$ExePath`"",
        "-NoElevate"
    )
    $proc = Start-Process -FilePath "powershell.exe" -ArgumentList $argList -Verb RunAs -Wait -PassThru
    if ($proc.ExitCode -ne 0) {
        throw "Elevated fast-autostart registration failed (exit=$($proc.ExitCode))."
    }
    # Ensure legacy HKCU Run entry is cleaned up in the original user's context as well.
    if (Get-ItemProperty -Path $RunPath -Name "GGShell" -ErrorAction SilentlyContinue) {
        Remove-ItemProperty -Path $RunPath -Name "GGShell" -Force -ErrorAction SilentlyContinue
    }
    Write-Host "[3/3] Fast autostart enabled via Scheduled Task '\GGShell'."
    exit 0
}

& $ExePath --install-autostart --autostart-exe $ExePath --autostart-user-sid $CurrentSid
if ($LASTEXITCODE -ne 0) {
    throw "ggshell.exe --install-autostart failed (exit=$LASTEXITCODE)."
}

try {
    if (-not (Test-Path $ArsoPath)) {
        New-Item -Path $ArsoPath -Force | Out-Null
    }
    Set-ItemProperty -Path $ArsoPath -Name "OptOut" -Value 0 -Type DWord -Force
    Write-Host "[2/3] Configured UserARSO OptOut = 0 for $CurrentSid."
} catch {
    Write-Warning "Could not update UserARSO OptOut: $($_.Exception.Message)"
}

if (Get-ItemProperty -Path $RunPath -Name "GGShell" -ErrorAction SilentlyContinue) {
    Remove-ItemProperty -Path $RunPath -Name "GGShell" -Force -ErrorAction SilentlyContinue
}
Write-Host "[3/3] Registered Scheduled Task '\GGShell' (LogonTrigger, Priority=4, ExecutionTimeLimit=PT0S)."
