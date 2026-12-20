' Inicia "Seguimiento de Compras Design" (http://localhost:8081) oculto, con la salida en servidor.log.
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "C:\Users\Javier\Desktop\logistica\compras-design"
sh.Run "cmd /c ""C:\Program Files\nodejs\node.exe"" server.js >> servidor.log 2>&1", 0, False