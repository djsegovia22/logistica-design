# Puente permanente de DESIGN Bodega: cada 3 minutos revisa que la app y el link público sigan vivos.
# Lo inicia puente-oculto.vbs (oculto). Solo corre una copia a la vez.
$tools = $PSScriptRoot
$link  = Join-Path $tools 'link-publico.txt'
$log   = Join-Path $tools 'puente.log'
$pub   = Join-Path $tools 'publicar.ps1'

$otro = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
  Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match 'puente\.ps1' }
if ($otro) { exit 0 }

while ($true) {
  $antes = if (Test-Path $link) { ([string](Get-Content $link -Raw)).Trim() } else { '' }
  try { & $pub -Silencioso *> $null } catch { }
  $ahora = if (Test-Path $link) { ([string](Get-Content $link -Raw)).Trim() } else { '' }
  if ($ahora -and $ahora -ne $antes) {
    Add-Content -Path $log -Value ("{0}  Link: {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm'), $ahora)
  }
  Start-Sleep -Seconds 180
}
