' Mantiene la app de Adquisiciones Design publicada en https://adquisiciones-design.pages.dev (corre oculto)
Set sh = CreateObject("WScript.Shell")
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""C:\Users\Javier\Desktop\logistica\compras-design\enlace-fijo\mantener-enlace.ps1""", 0, False
