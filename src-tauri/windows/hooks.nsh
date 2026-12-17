; Offers Jotsy for text files: in Explorer's "Open with" and in Settings > Default apps, and
; "Edit with Jotsy" for any file. The types are the ones the vault tree shows (vault.rs, NOTE_ and
; CODE_EXTENSIONS); a test there keeps this list in step.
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
  !insertmacro ${DO} "txt"
  !insertmacro ${DO} "markdown"
  !insertmacro ${DO} "log"
  !insertmacro ${DO} "csv"
  !insertmacro ${DO} "tsv"
  !insertmacro ${DO} "json"
  !insertmacro ${DO} "jsonc"
  !insertmacro ${DO} "xml"
  !insertmacro ${DO} "yaml"
  !insertmacro ${DO} "yml"
  !insertmacro ${DO} "toml"
  !insertmacro ${DO} "ini"
  !insertmacro ${DO} "cfg"
  !insertmacro ${DO} "conf"
  !insertmacro ${DO} "properties"
  !insertmacro ${DO} "py"
  !insertmacro ${DO} "pyw"
  !insertmacro ${DO} "pyi"
  !insertmacro ${DO} "mel"
  !insertmacro ${DO} "js"
  !insertmacro ${DO} "mjs"
  !insertmacro ${DO} "cjs"
  !insertmacro ${DO} "ts"
  !insertmacro ${DO} "jsx"
  !insertmacro ${DO} "tsx"
  !insertmacro ${DO} "vue"
  !insertmacro ${DO} "svelte"
  !insertmacro ${DO} "css"
  !insertmacro ${DO} "scss"
  !insertmacro ${DO} "less"
  !insertmacro ${DO} "html"
  !insertmacro ${DO} "htm"
  !insertmacro ${DO} "c"
  !insertmacro ${DO} "h"
  !insertmacro ${DO} "cc"
  !insertmacro ${DO} "cpp"
  !insertmacro ${DO} "hpp"
  !insertmacro ${DO} "cs"
  !insertmacro ${DO} "java"
  !insertmacro ${DO} "kt"
  !insertmacro ${DO} "swift"
  !insertmacro ${DO} "go"
  !insertmacro ${DO} "rs"
  !insertmacro ${DO} "rb"
  !insertmacro ${DO} "php"
  !insertmacro ${DO} "lua"
  !insertmacro ${DO} "sql"
  !insertmacro ${DO} "r"
  !insertmacro ${DO} "sh"
  !insertmacro ${DO} "ps1"
  !insertmacro ${DO} "psm1"
  !insertmacro ${DO} "bat"
  !insertmacro ${DO} "cmd"
  !insertmacro ${DO} "glsl"
  !insertmacro ${DO} "hlsl"
  !insertmacro ${DO} "shader"
  !insertmacro ${DO} "usda"
  !insertmacro ${DO} "diff"
  !insertmacro ${DO} "patch"
  !insertmacro ${DO} "tex"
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
  ; "Edit with Jotsy" on any file, as other editors do; double-click still does what it did.
  WriteRegStr SHCTX "Software\Classes\*\shell\Jotsy" "" "Edit with Jotsy"
  WriteRegStr SHCTX "Software\Classes\*\shell\Jotsy" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "Software\Classes\*\shell\Jotsy\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  !insertmacro JotsyEachType JotsyType
  !insertmacro JotsyRefresh
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; An update installs again right away: the user's defaults must not lose Jotsy in between.
  ${If} $UpdateMode <> 1
  !insertmacro JotsyEachType JotsyUntype
  DeleteRegKey SHCTX "Software\Classes\Jotsy.TextFile"
  DeleteRegKey SHCTX "Software\Classes\*\shell\Jotsy"
  DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "Jotsy"
  DeleteRegKey SHCTX "Software\Jotsy\Capabilities"
  DeleteRegKey /ifempty SHCTX "Software\Jotsy"
  !insertmacro JotsyRefresh
  ${EndIf}
!macroend
