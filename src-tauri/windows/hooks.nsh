; Offers Jotsy for text files: in Explorer's "Open with" and in Settings > Default apps.
; Nothing becomes the default here. Tauri's own fileAssociations would take the types over on
; install, and double-clicking a .py file, say, would stop running it.

!macro JotsyType EXT
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".${EXT}" ""
  WriteRegStr SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "Jotsy.TextFile" ""
  WriteRegStr SHCTX "Software\Jotsy\Capabilities\FileAssociations" ".${EXT}" "Jotsy.TextFile"
!macroend

!macro JotsyUntype EXT
  DeleteRegValue SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "Jotsy.TextFile"
!macroend

!macro JotsyEachType DO
  !insertmacro ${DO} "md"
  !insertmacro ${DO} "markdown"
  !insertmacro ${DO} "txt"
  !insertmacro ${DO} "log"
  !insertmacro ${DO} "csv"
  !insertmacro ${DO} "json"
  !insertmacro ${DO} "xml"
  !insertmacro ${DO} "yaml"
  !insertmacro ${DO} "yml"
  !insertmacro ${DO} "toml"
  !insertmacro ${DO} "ini"
  !insertmacro ${DO} "cfg"
  !insertmacro ${DO} "conf"
  !insertmacro ${DO} "py"
  !insertmacro ${DO} "mel"
  !insertmacro ${DO} "js"
  !insertmacro ${DO} "ts"
  !insertmacro ${DO} "jsx"
  !insertmacro ${DO} "tsx"
  !insertmacro ${DO} "css"
  !insertmacro ${DO} "html"
  !insertmacro ${DO} "c"
  !insertmacro ${DO} "h"
  !insertmacro ${DO} "cpp"
  !insertmacro ${DO} "hpp"
  !insertmacro ${DO} "cs"
  !insertmacro ${DO} "java"
  !insertmacro ${DO} "go"
  !insertmacro ${DO} "rs"
  !insertmacro ${DO} "lua"
  !insertmacro ${DO} "sql"
  !insertmacro ${DO} "sh"
  !insertmacro ${DO} "ps1"
!macroend

; SHCNE_ASSOCCHANGED: Explorer reads the associations again.
!macro JotsyRefresh
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\Jotsy.TextFile" "" "Text file"
  WriteRegStr SHCTX "Software\Classes\Jotsy.TextFile\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "Software\Classes\Jotsy.TextFile\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName" "Jotsy"
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  WriteRegStr SHCTX "Software\Jotsy\Capabilities" "ApplicationName" "Jotsy"
  WriteRegStr SHCTX "Software\Jotsy\Capabilities" "ApplicationDescription" "A lightweight editor for notes and text files"
  WriteRegStr SHCTX "Software\RegisteredApplications" "Jotsy" "Software\Jotsy\Capabilities"
  !insertmacro JotsyEachType JotsyType
  !insertmacro JotsyRefresh
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; An update installs again right away: the user's defaults must not lose Jotsy in between.
  ${If} $UpdateMode <> 1
  !insertmacro JotsyEachType JotsyUntype
  DeleteRegKey SHCTX "Software\Classes\Jotsy.TextFile"
  DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "Jotsy"
  DeleteRegKey SHCTX "Software\Jotsy\Capabilities"
  DeleteRegKey /ifempty SHCTX "Software\Jotsy"
  !insertmacro JotsyRefresh
  ${EndIf}
!macroend
