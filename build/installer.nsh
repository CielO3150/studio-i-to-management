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
