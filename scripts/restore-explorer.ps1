param(
    [switch]$DryRun,
    [switch]$KeepRunning,
    [switch]$NoExplorerRestart,
    [switch]$RemoveAutostart
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$CandidateExes = @(
    (Join-Path $ScriptDir "..\ggshell.exe"),
    (Join-Path $ScriptDir "..\src-tauri\target\release\ggshell.exe"),
    (Join-Path $ScriptDir "..\src-tauri\target\debug\ggshell.exe")
)
$GgshellExe = $CandidateExes | Where-Object { Test-Path $_ } | Select-Object -First 1

$AppDataDir = if ($env:APPDATA) { Join-Path $env:APPDATA "GGShell" } else { Join-Path $env:TEMP "GGShell" }
$FlagFile = Join-Path $AppDataDir "taskbar_hidden.flag"
$WinlogonPath = "HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Winlogon"
$RunPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"

Write-Host "[GGShell Recovery] Mode: $(if ($DryRun) { 'DRY-RUN (no changes made)' } else { 'LIVE RECOVERY' })"

# 1. Inspect and restore HKCU Winlogon\Shell if overridden by GGShell or guardian
$winlogonProps = Get-ItemProperty -Path $WinlogonPath -ErrorAction SilentlyContinue
if ($null -ne $winlogonProps -and $null -ne $winlogonProps.PSObject.Properties["Shell"]) {
    $currentShell = [string]$winlogonProps.Shell
    if ($currentShell -match "guardian\.exe|ggshell\.exe") {
        Write-Host "[1/5] Removing per-user Winlogon\Shell override: $currentShell"
        if (-not $DryRun) {
            Remove-ItemProperty -Path $WinlogonPath -Name "Shell" -Force
        }
    } else {
        Write-Host "[1/5] Winlogon\Shell points to another shell ('$currentShell'); leaving untouched."
    }
} else {
    Write-Host "[1/5] No custom HKCU Winlogon\Shell override found."
}

# 2. Stop guardian.exe / ggshell.exe unless -KeepRunning
if (-not $KeepRunning) {
    $procs = Get-Process -Name "guardian", "ggshell" -ErrorAction SilentlyContinue
    if ($procs) {
        Write-Host "[2/5] Stopping running guardian/ggshell processes ($($procs.Count))"
        if (-not $DryRun) {
            $procs | Stop-Process -Force -ErrorAction SilentlyContinue
            Start-Sleep -Milliseconds 250
        }
    } else {
        Write-Host "[2/5] No running guardian/ggshell processes."
    }
} else {
    Write-Host "[2/5] -KeepRunning specified; leaving running processes active."
}

# 3. Call ggshell.exe --restore-taskbar if available
if ($GgshellExe) {
    $resolvedExe = (Resolve-Path $GgshellExe).Path
    Write-Host "[3/5] Running `"$resolvedExe`" --restore-taskbar"
    if (-not $DryRun) {
        & $resolvedExe --restore-taskbar | Out-Null
    }
} else {
    Write-Host "[3/5] ggshell.exe not found near script; using direct Win32 fallback."
}

# 4. Read original autohide state, remove hidden taskbar flag file, and force EnableWindow + SW_SHOWNA via Win32 P/Invoke
$RestoreAutohide = $null
if (Test-Path $FlagFile) {
    try {
        $flagLines = Get-Content -Path $FlagFile -ErrorAction SilentlyContinue
        if ($flagLines -contains "orig_autohide=0") { $RestoreAutohide = $false }
        elseif ($flagLines -contains "orig_autohide=1") { $RestoreAutohide = $true }
    } catch {}
    Write-Host "[4/5] Clearing taskbar flag file: $FlagFile"
    if (-not $DryRun) {
        Remove-Item -Path $FlagFile -Force -ErrorAction SilentlyContinue
    }
} else {
    Write-Host "[4/5] No taskbar_hidden.flag present."
}

if (-not $DryRun) {
    $typeDef = @"
using System;
using System.Runtime.InteropServices;

public static class GgTaskbarRescue {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int left, top, right, bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct APPBARDATA {
        public uint cbSize;
        public IntPtr hWnd;
        public uint uCallbackMessage;
        public uint uEdge;
        public RECT rc;
        public IntPtr lParam;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindowW(string lpClassName, string lpWindowName);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindowExW(IntPtr parent, IntPtr after, string lpClassName, string lpWindowName);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool EnableWindow(IntPtr hWnd, [MarshalAs(UnmanagedType.Bool)] bool bEnable);

    [DllImport("shell32.dll")]
    public static extern IntPtr SHAppBarMessage(uint dwMessage, ref APPBARDATA pData);

    public static void RestoreAll(int autohideMode) {
        const int SW_SHOWNA = 8;
        const uint ABM_SETSTATE = 0x0000000A;
        const int ABS_AUTOHIDE = 0x00000001;

        IntPtr primary = FindWindowW("Shell_TrayWnd", null);
        if (primary != IntPtr.Zero) {
            EnableWindow(primary, true);
            ShowWindow(primary, SW_SHOWNA);
        }
        IntPtr sec = IntPtr.Zero;
        while ((sec = FindWindowExW(IntPtr.Zero, sec, "Shell_SecondaryTrayWnd", null)) != IntPtr.Zero) {
            EnableWindow(sec, true);
            ShowWindow(sec, SW_SHOWNA);
        }
        if (primary != IntPtr.Zero && autohideMode >= 0) {
            APPBARDATA abd = new APPBARDATA();
            abd.cbSize = (uint)Marshal.SizeOf(typeof(APPBARDATA));
            abd.hWnd = primary;
            abd.lParam = (IntPtr)(autohideMode == 1 ? ABS_AUTOHIDE : 0);
            SHAppBarMessage(ABM_SETSTATE, ref abd);

            EnableWindow(primary, true);
            ShowWindow(primary, SW_SHOWNA);
            sec = IntPtr.Zero;
            while ((sec = FindWindowExW(IntPtr.Zero, sec, "Shell_SecondaryTrayWnd", null)) != IntPtr.Zero) {
                EnableWindow(sec, true);
                ShowWindow(sec, SW_SHOWNA);
            }
        }
    }
}
"@
    if (-not ("GgTaskbarRescue" -as [type])) {
        Add-Type -TypeDefinition $typeDef -ErrorAction Stop | Out-Null
    }
    $autohideArg = if ($RestoreAutohide -eq $true) { 1 } elseif ($RestoreAutohide -eq $false) { 0 } else { -1 }
    [GgTaskbarRescue]::RestoreAll($autohideArg)
}

# 5. Start explorer.exe if no Explorer shell process exists in current user session
$currentSessionId = (Get-Process -Id $PID).SessionId
$sessionExplorer = Get-Process -Name "explorer" -ErrorAction SilentlyContinue |
    Where-Object { $_.SessionId -eq $currentSessionId }
if (-not $NoExplorerRestart -and -not $sessionExplorer) {
    Write-Host "[5/5] Starting explorer.exe in session $currentSessionId"
    if (-not $DryRun) {
        Start-Process -FilePath "$env:SystemRoot\explorer.exe" | Out-Null
    }
} else {
    Write-Host "[5/5] Windows Explorer already running (or -NoExplorerRestart specified)."
}

# Also report or clean up GGShell autostart (Scheduled Task + HKCU\Run)
$taskPresent = $false
try {
    $ts = New-Object -ComObject Schedule.Service
    $ts.Connect()
    $null = $ts.GetFolder("\").GetTask("GGShell")
    $taskPresent = $true
} catch {
    $taskPresent = $false
}

if ($RemoveAutostart) {
    if ($taskPresent) {
        Write-Host "[Info] Removing Scheduled Task '\GGShell'"
        if (-not $DryRun) {
            & schtasks.exe /Delete /TN "\GGShell" /F 2>$null | Out-Null
        }
    }
    if (Get-ItemProperty -Path $RunPath -Name "GGShell" -ErrorAction SilentlyContinue) {
        Write-Host "[Info] Removing HKCU Run 'GGShell'"
        if (-not $DryRun) {
            Remove-ItemProperty -Path $RunPath -Name "GGShell" -Force -ErrorAction SilentlyContinue
        }
    }
} else {
    $runProps = Get-ItemProperty -Path $RunPath -ErrorAction SilentlyContinue
    if ($taskPresent) {
        Write-Host "[Info] Fast autostart Scheduled Task '\GGShell' is currently enabled. Pass -RemoveAutostart or toggle off in Settings if unwanted."
    } elseif ($null -ne $runProps -and $null -ne $runProps.PSObject.Properties["GGShell"]) {
        Write-Host "[Info] HKCU Run autostart is currently enabled ($($runProps.GGShell)). Toggle off in Settings if unwanted."
    }
}

Write-Host "[GGShell Recovery] Done."
