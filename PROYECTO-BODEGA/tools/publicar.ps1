param([switch]$Silencioso)
# Publica DESIGN Bodega en internet desde este PC (no toca otros proyectos ni procesos).
# Uso: clic derecho > Ejecutar con PowerShell. Al final muestra el link público.
# Con -Silencioso (lo usa puente.ps1) no muestra nada ni espera nada.
$dir   = Split-Path -Parent $PSScriptRoot
$tools = $PSScriptRoot
$exe   = Join-Path $tools 'design-tunnel.exe'   # cloudflared con otro nombre, para que nada más lo confunda
$err   = Join-Path $tools 'tunnel.err.log'
$out   = Join-Path $tools 'tunnel.out.log'
$url   = Join-Path $tools 'link-publico.txt'
Set-Location $dir

function Say($t) { if (-not $Silencioso) { Write-Host $t } }
function Up($u) { try { (Invoke-WebRequest -Uri $u -TimeoutSec 10 -UseBasicParsing).StatusCode -eq 200 } catch { $false } }
# dos intentos, para no cambiar el link por una falla momentánea de red
function UpTwice($u) { if (Up $u) { return $true }; Start-Sleep -Seconds 5; Up $u }

# 1) servidor de la app (puerto 5191)
if (-not (UpTwice 'http://127.0.0.1:5191/')) {
  & npx vite build | Out-Null
  Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','npx vite preview' -WorkingDirectory $dir -WindowStyle Hidden
  Start-Sleep -Seconds 6
}

# 2) túnel (solo se reinicia el nuestro, identificado por su propio nombre)
$cur = if (Test-Path $url) { (Get-Content $url -Raw).Trim() } else { '' }
if ($cur -and (Get-Process design-tunnel -ErrorAction SilentlyContinue) -and (UpTwice $cur)) { Say "Link público: $cur"; exit 0 }
Get-Process design-tunnel -ErrorAction SilentlyContinue | Stop-Process -Force
Remove-Item $err, $out -ErrorAction SilentlyContinue
Start-Process -FilePath $exe -ArgumentList 'tunnel','--no-autoupdate','--url','http://127.0.0.1:5191' -RedirectStandardError $err -RedirectStandardOutput $out -WindowStyle Hidden
$new = $null
for ($i = 0; $i -lt 20 -and -not $new; $i++) {
  Start-Sleep -Seconds 2
  $log = if (Test-Path $err) { [string](Get-Content $err -Raw) } else { '' }
  $m = [regex]::Match($log, 'https://[a-z0-9-]+\.trycloudflare\.com')
  if ($m.Success) { $new = $m.Value }
}
if ($new) { Set-Content -Path $url -Value $new -NoNewline; Say "Link público: $new" } else { Say 'No se pudo abrir el túnel. Revisa tools\tunnel.err.log' }
