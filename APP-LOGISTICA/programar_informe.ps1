# Crea (o actualiza) la tarea de Windows que envia el informe diario. Corre cada 15 minutos; la hora de envio
# se elige en la app: Configuracion > Informe diario. Para quitarla:
#   Unregister-ScheduledTask -TaskName 'Logistica Basica - Informe diario'
$dir = $PSScriptRoot
$py = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\pythonw.exe'
if (-not (Get-Item $py -ErrorAction SilentlyContinue)) { $py = (Get-Command pythonw.exe).Source }
$action = New-ScheduledTaskAction -Execute $py -Argument '-B informe_diario.py' -WorkingDirectory $dir
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 15) -RepetitionDuration (New-TimeSpan -Days 3650)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'Logistica Basica - Informe diario' -Description 'Informe diario de logistica por correo' -Action $action -Trigger $trigger -Settings $settings -Force | Select-Object TaskName, State
