$ErrorActionPreference = 'Stop'
Set-Location 'C:\Users\User\Downloads\binaryderivpilot\binaryderivpilot.com\apps\web'
$src = Join-Path (Resolve-Path '..\..').Path '.env'
if (-not (Test-Path '.env.production')) {
  Copy-Item $src '.env.production' -Force
}
$lines = Get-Content '.env.production' | Where-Object { $_ -notmatch '^\s*VITE_E2E_AUTH_BYPASS\s*=' }
$lines + 'VITE_E2E_AUTH_BYPASS=false' | Set-Content '.env.production' -Encoding utf8
Remove-Item Env:VITE_E2E_AUTH_BYPASS -ErrorAction SilentlyContinue
npm run build
if ($LASTEXITCODE -ne 0) { throw "npm run build failed ($LASTEXITCODE)" }
Write-Host 'BUILD_OK'
