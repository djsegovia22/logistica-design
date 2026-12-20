' DESIGN Bodega: abre la app en una ventana propia de Edge.
Set sh = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
url = "https://design-bodega.pages.dev"
edge = sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Microsoft\Edge\Application\msedge.exe"
If Not fs.FileExists(edge) Then edge = sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\Microsoft\Edge\Application\msedge.exe"
WScript.Sleep 8000
If fs.FileExists(edge) Then
  sh.Run """" & edge & """ --app=" & url & " --start-maximized", 1, False
Else
  sh.Run url, 1, False
End If
