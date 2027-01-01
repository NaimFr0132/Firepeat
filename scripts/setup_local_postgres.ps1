# Menyiapkan PostgreSQL di laptop untuk FIREPEAT. PostGIS harus sudah terpasang.
# Membuat akun firepeat, basis data firepeat, dan firepeat_template. Basis data lain tidak disentuh.
param([string]$Bin = "C:\Program Files\PostgreSQL\18\bin")
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot
$envFile = Join-Path $root ".env"
$line = Select-String -Path $envFile -Pattern '^DB_PASSWORD=([A-Za-z0-9_-]+)$'
if (-not $line) { throw "DB_PASSWORD tidak ditemukan di .env" }
$pw = $line.Matches[0].Groups[1].Value

$sql = @"
\set ON_ERROR_STOP on
SELECT 'CREATE ROLE firepeat' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'firepeat') \gexec
ALTER ROLE firepeat LOGIN CREATEDB PASSWORD '$pw';
SELECT 'CREATE DATABASE firepeat_template OWNER firepeat TEMPLATE template0 ENCODING ''UTF8''' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'firepeat_template') \gexec
\connect firepeat_template
CREATE EXTENSION IF NOT EXISTS postgis;
\connect postgres
SELECT 'CREATE DATABASE firepeat OWNER firepeat TEMPLATE firepeat_template' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'firepeat') \gexec
"@
$secure = Read-Host "Kata sandi akun postgres" -AsSecureString
$env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
try { $sql | & "$Bin\psql.exe" -X -q -h localhost -U postgres -d postgres } finally { $env:PGPASSWORD = $null }
if ($LASTEXITCODE -ne 0) { throw "Gagal. Periksa pesan di atas; skrip aman dijalankan ulang." }
Write-Host "Selesai. Basis data firepeat siap." -ForegroundColor Green
