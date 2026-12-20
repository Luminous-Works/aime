; AIME Desktop - the licence page for the NSIS installer.
;
; The page itself is inserted as page 2 of the installer, right after the
; welcome page, in nsis/eula-page.nsi. It is shown before anything is
; installed, so declining the agreement leaves the machine untouched (MUI asks
; for confirmation and aborts the install).
;
; MUI_PAGE_LICENSE opens .txt/.htm/.html files through the RichEdit control as
; PLAIN TEXT, which is why the page is fed EULA.txt - the text rendering of the
; master agreement. Feeding it eula.html would show the markup. eula.html and
; EULA.md are still installed under legal/ for anyone who wants to read the
; agreement in a browser.
;
; The file must exist at compile time, so it is read from the source tree
; (src-tauri/../legal), not from ${INSTDIR}.
!define AIME_LICENSE_FILE "${TAURIDIR}\..\legal\EULA.txt"
