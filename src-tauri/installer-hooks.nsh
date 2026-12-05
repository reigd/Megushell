; GGShell NSIS hooks (runs in currentUser mode without requiring admin elevation)

!macro NSIS_HOOK_POSTINSTALL
  CreateShortcut "$SMPROGRAMS\GGShell Restore Explorer.lnk" "powershell.exe" '-NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\restore-explorer.ps1"' "$INSTDIR\ggshell.exe" 0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Restore any hidden taskbar, remove GGShell autostart, and clear GGShell Winlogon\Shell overrides before removing files
  IfFileExists "$INSTDIR\scripts\restore-explorer.ps1" 0 ggshell_preun_fallback
    nsExec::ExecToStack 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\scripts\restore-explorer.ps1" -NoExplorerRestart'
    Pop $0
    Pop $1
    Goto ggshell_preun_cleanup

  ggshell_preun_fallback:
  IfFileExists "$INSTDIR\ggshell.exe" 0 ggshell_preun_cleanup
    nsExec::ExecToStack '"$INSTDIR\ggshell.exe" --restore-taskbar'
    Pop $0
    Pop $1

  ggshell_preun_cleanup:
  nsExec::ExecToStack 'schtasks.exe /Delete /TN "\GGShell" /F'
  Pop $0
  Pop $1
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "GGShell"
  Delete "$SMPROGRAMS\GGShell Restore Explorer.lnk"
!macroend
