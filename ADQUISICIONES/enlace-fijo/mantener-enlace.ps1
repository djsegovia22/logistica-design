# Mantiene publicado "Adquisiciones Design" en su link fijo (pages.dev).
# Abre un túnel rápido de Cloudflare hacia la app local (puerto 8081) y avisa al link fijo cuál es el link del túnel.
# Si el túnel se cae o el PC pierde internet, lo vuelve a abrir y avisa el link nuevo. Corre oculto al iniciar Windows.
$ErrorActionPreference = 'Continue'
$base   = Split-Path -Parent $MyInvocation.MyCommand.Path
$app    = Split-Path -Parent $base
$cfg    = Get-Content (Join-Path $base 'enlace.json') -Raw | ConvertFrom-Json   # { "URL_FIJA": "https://....pages.dev", "CLAVE_ENLACE": "..." }
$exe    = 'C:\Program Files (x86)\cloudflared\cloudflared.exe'
$cfLog  = Join-Path $base 'cloudflared.log'
$miLog  = Join-Path $base 'enlace.log'
$local  = 'http://127.0.0.1:8081'

function Log($m) { Add-Content -Path $miLog -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $m"; if ((Get-Item $miLog).Length -gt 1MB) { Move-Item $miLog "$miLog.anterior" -Force } }
function Responde($u, $t = 10) { try { $null = Invoke-WebRequest "$u/login" -UseBasicParsing -TimeoutSec $t -MaximumRedirection 0 -ErrorAction Stop; $true } catch { [bool]($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -lt 500) } }
function Avisar($u) {
  try { $r = Invoke-WebRequest "$($cfg.URL_FIJA)/__origen" -Method Post -Body $u -Headers @{ 'x-clave-enlace' = $cfg.CLAVE_ENLACE } -UseBasicParsing -TimeoutSec 15 -ErrorAction Stop; $r.Content -eq 'ok' } catch { $false }
}
function Registrado() {
  try { (Invoke-WebRequest "$($cfg.URL_FIJA)/__origen" -Headers @{ 'x-clave-enlace' = $cfg.CLAVE_ENLACE } -UseBasicParsing -TimeoutSec 15 -ErrorAction Stop).Content.Trim() } catch { $null }
}

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Log 'Inicio'
while ($true) {
  # 1) La app local debe estar arriba
  if (-not (Responde $local 5)) {
    Log 'La app local no responde; se inicia server.js'
    Start-Process wscript.exe -ArgumentList "`"$(Join-Path $app 'iniciar-oculto.vbs')`"" -WindowStyle Hidden
    Start-Sleep 10
  }

  # 2) Abrir el túnel
  Remove-Item $cfLog -ErrorAction SilentlyContinue
  $p = Start-Process $exe -ArgumentList "tunnel --no-autoupdate --url $local" -WindowStyle Hidden -RedirectStandardError $cfLog -RedirectStandardOutput "$cfLog.out" -PassThru
  $tunel = $null
  for ($i = 0; $i -lt 45 -and -not $p.HasExited; $i++) {
    Start-Sleep 2
    $m = Select-String -Path $cfLog -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($m) { $tunel = $m.Matches[0].Value; break }
  }
  if (-not $tunel) { Log 'No se obtuvo link del túnel (¿sin internet?); se reintenta en 30 s'; if (-not $p.HasExited) { Stop-Process $p.Id -Force }; Start-Sleep 30; continue }
  Log "Túnel abierto: $tunel"

  # 3) Mientras el túnel viva: asegurar que el link fijo apunte a él, y que el túnel responda
  $fallas = 0; $avisado = $false
  while (-not $p.HasExited) {
    if (-not $avisado -or (Registrado) -ne $tunel) {
      if (Avisar $tunel) { if (-not $avisado) { Log "Link fijo apuntando a $tunel" }; $avisado = $true } else { Log 'No se pudo avisar al link fijo; se reintenta' }
    }
    if (Responde $tunel 20) { $fallas = 0 } else { $fallas++ }
    if ($fallas -ge 5) { Log 'El túnel dejó de responder; se reinicia'; Stop-Process $p.Id -Force -ErrorAction SilentlyContinue; break }
    Start-Sleep 60
  }
  Log 'Túnel cerrado; se vuelve a abrir en 5 s'
  Start-Sleep 5
}
