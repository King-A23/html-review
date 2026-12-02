!define HR_INSTALLER_DIR "${__FILEDIR__}"

!macro customHeader
  !ifndef BUILD_UNINSTALLER
    ; electron-builder uses the same association manifest for install and uninstall.
    ; Replace only the registration macro so existing Windows defaults are preserved.
    !macroundef APP_ASSOCIATE
    !addincludedir "${HR_INSTALLER_DIR}"
    !include "open-with.nsh"
  !endif
!macroend

!macro customInstall
  !insertmacro UPDATEFILEASSOC
!macroend
