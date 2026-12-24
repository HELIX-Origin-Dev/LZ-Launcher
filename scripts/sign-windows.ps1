<#
.SYNOPSIS
    Custom Tauri Windows sign command (bundle.windows.signCommand).

.DESCRIPTION
    Signs one PE file with signtool by cert-store thumbprint, or
    skips it when the file's PE machine type does not match this
    host's architecture. Cross-arch signtool calls fail with
    "This file format cannot be signed because it is not
    recognized" (e.g. an x64 runner signing LZ's bundled ARM64
    7z.dll resources, which ship for both arches by design).
    Foreign-arch payloads stay unsigned; the native-arch app
    exe and installers are signed.

    Invoked by Tauri bundling with %1 replaced by the file path.
#>
param(
    [Parameter(Mandatory = $true)][string]$Thumbprint,
    [string]$TimestampUrl = 'http://timestamp.digicert.com',
    [Parameter(Mandatory = $true)][string]$FilePath
)

$ErrorActionPreference = 'Stop'

$bytes = [IO.File]::ReadAllBytes($FilePath)
if ($bytes.Length -lt 0x40 -or $bytes[0] -ne 0x4D -or $bytes[1] -ne 0x5A) {
    Write-Host "Skipping non-PE file: $FilePath"
    exit 0
}
$peOff = [BitConverter]::ToInt32($bytes, 0x3C)
$machine = [BitConverter]::ToUInt16($bytes, $peOff + 4)
$hostArch = $env:PROCESSOR_ARCHITECTURE
$match = ($machine -eq 0x8664 -and $hostArch -eq 'AMD64') -or
         ($machine -eq 0xAA64 -and $hostArch -eq 'ARM64') -or
         ($machine -eq 0x14c -and $hostArch -eq 'x86')
if (-not $match) {
    Write-Host "Skipping foreign-arch PE (machine 0x$($machine.ToString('X4')) on $hostArch): $FilePath"
    exit 0
}

$signtoolCmd = Get-Command signtool -ErrorAction SilentlyContinue
if ($signtoolCmd) {
    $signtoolPath = $signtoolCmd.Source
} else {
    $binDir = switch ($hostArch) { 'ARM64' { 'arm64' } 'x86' { 'x86' } default { 'x64' } }
    $kitsBin = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
    $signtoolPath = Get-ChildItem -Path $kitsBin -Directory -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending |
        ForEach-Object { Join-Path $_.FullName "$binDir\signtool.exe" } |
        Where-Object { Test-Path $_ } |
        Select-Object -First 1
    if (-not $signtoolPath) { $signtoolPath = 'signtool' }
}

& $signtoolPath sign /fd SHA256 /sha1 $Thumbprint /tr $TimestampUrl /td SHA256 $FilePath
exit $LASTEXITCODE
