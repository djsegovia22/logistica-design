' Se ejecuta al encender Windows (acceso directo en la carpeta Inicio).
' Inicia Seguimiento de Compras oculto (si no esta ya corriendo) y abre el navegador.
Set sh = CreateObject("WScript.Shell")
carpeta = "C:\Users\Javier\Desktop\logistica\compras-design"
url = "http://localhost:8081"

Function Responde()
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setTimeouts 2000, 2000, 2000, 2000
  http.Open "GET", url, False
  http.Send
  Responde = (Err.Number = 0 And http.Status > 0)
  On Error GoTo 0
End Function

If Not Responde() Then
  sh.Run "wscript.exe """ & carpeta & "\iniciar-oculto.vbs""", 0, False
  For i = 1 To 30
    WScript.Sleep 2000
    If Responde() Then Exit For
  Next
End If

sh.Run url
