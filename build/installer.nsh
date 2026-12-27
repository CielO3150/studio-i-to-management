; インストーラーの追加処理。
; 利用者本人だけにインストールし(管理者の許可は不要)、選んだ場所に必ず「I-TO Software」フォルダを作る。

; 既定の保存先に使うフォルダ名(指定しないと、内部の名前 studio-management になる)
!undef APP_FILENAME
!define APP_FILENAME "I-TO Software"

!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro customPageAfterChangeDir
  Page custom itoPrepareFolder

  ; $INSTDIR の末尾を「I-TO Software」にそろえる
  Function itoAppendFolder
    ${GetFileName} "$INSTDIR" $R0
    ${if} $R0 != "I-TO Software"
      ; 1.0.0 の場所がそのまま選ばれたときは、その隣に作る
      ${if} $INSTDIR == $perUserInstallationFolder
        ${GetParent} "$INSTDIR" $R1
        StrCpy $INSTDIR $R1
      ${endif}
      ; D:\ のように「\」で終わる場所にも対応する
      StrCpy $R1 $INSTDIR 1 -1
      ${if} $R1 == "\"
        StrCpy $INSTDIR $INSTDIR -1
      ${endif}
      StrCpy $INSTDIR "$INSTDIR\I-TO Software"
    ${endif}
  FunctionEnd

  Function itoPrepareFolder
    ${if} ${isUpdated}
      Abort
    ${endif}
    ${do}
      Call itoAppendFolder
      ; 書き込めない場所なら、選び直してもらう
      ClearErrors
      CreateDirectory "$INSTDIR"
      FileOpen $R2 "$INSTDIR\.ito-check" w
      ${ifNot} ${Errors}
        FileClose $R2
        Delete "$INSTDIR\.ito-check"
        ${exitDo}
      ${endif}
      MessageBox MB_OK|MB_ICONEXCLAMATION "この場所には保存できません。$\r$\n$INSTDIR$\r$\n$\r$\n別の場所を選んでください。"
      nsDialogs::SelectFolderDialog "I-TO の保存先" "$LocalAppData\Programs"
      Pop $R3
      ${if} $R3 == error
        Quit
      ${endif}
      StrCpy $INSTDIR $R3
    ${loop}
    Abort
  FunctionEnd
!macroend

; 古いバージョンの削除 ------------------------------------------------------
; 通常は、前のバージョンのアンインストーラーが先に自動で動く。
; それが壊れている、または登録のない古いコピーが残っている場合も、下の処理で取り除く。
; データはオンラインにあり、ログイン状態や表示の設定は別の場所にあるため、どちらも消えない。
!macro customInit
  Var /GLOBAL itoOldDir
  ReadRegStr $itoOldDir HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
!macroend

; 前のアンインストーラーが動かなくても止めずに続け、あとで古いフォルダを消す
!macro customUnInstallCheck
  ClearErrors
!macroend

; I-TO が入っている、今回とは別のフォルダだけを消す
!macro itoRemoveOld DIR
  StrCpy $R1 "${DIR}"
  ${if} $R1 != ""
  ${andIf} $R1 != $INSTDIR
  ${andIf} ${FileExists} "$R1\studio-management.exe"
  ${andIf} ${FileExists} "$R1\resources\app.asar"
    ; 今回の保存先が古いフォルダの中にあるときは消さない
    StrLen $R2 "$R1\"
    StrCpy $R3 "$INSTDIR" $R2
    ${if} $R3 != "$R1\"
      RMDir /r "$R1"
    ${endif}
  ${endif}
!macroend

!macro customInstall
  !insertmacro itoRemoveOld "$itoOldDir"
  !insertmacro itoRemoveOld "$LocalAppData\Programs\studio-management"
  !insertmacro itoRemoveOld "$LocalAppData\Programs\I-TO Software"
  ; 1.0.0 の名前のショートカット
  Delete "$DESKTOP\スタジオ業務管理.lnk"
  Delete "$SMPROGRAMS\スタジオ業務管理.lnk"
  ClearErrors
!macroend
