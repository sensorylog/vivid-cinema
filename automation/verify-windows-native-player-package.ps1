$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot
try {
  node desktop/make-windows-icon.cjs
  if ($LASTEXITCODE -ne 0) { throw "Could not prepare the Windows app icon." }

  npx electron-builder --win --x64 --dir --publish never
  if ($LASTEXITCODE -ne 0) { throw "electron-builder could not create the unpacked x64 app." }

  $appRoot = Join-Path $repoRoot "dist-desktop\win-unpacked"
  $resourceRoot = Join-Path $appRoot "resources\native-player"
  $mpv = Join-Path $resourceRoot "mpv.exe"
  if (!(Test-Path $mpv)) { throw "The packaged Windows app is missing resources/native-player/mpv.exe." }
  if (!(Test-Path (Join-Path $appRoot "resources\app.asar"))) { throw "The packaged Windows app is missing app.asar." }

  $dlls = @(Get-ChildItem -Path $resourceRoot -Recurse -File -Filter "*.dll")
  if ($dlls.Count -eq 0) { throw "The packaged native player is missing its runtime DLLs." }

  $requiredNotices = @(
    "mpv-LICENSE-GPL.txt",
    "mpv-LICENSE-LGPL.txt",
    "FFmpeg-GPLv3.txt",
    "FFmpeg-LGPLv2.1.txt",
    "VIVID-NATIVE-PLAYER-NOTICE.txt"
  )
  foreach ($notice in $requiredNotices) {
    if (!(Test-Path (Join-Path $resourceRoot "licenses\$notice"))) {
      throw "The packaged native player is missing license notice $notice."
    }
  }

  $version = & $mpv --version 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0 -or $version -notmatch "mpv") { throw "The packaged mpv executable failed its version check." }

  $totalBytes = (Get-ChildItem -Path $appRoot -Recurse -File | Measure-Object -Property Length -Sum).Sum
  $nativeBytes = (Get-ChildItem -Path $resourceRoot -Recurse -File | Measure-Object -Property Length -Sum).Sum
  Write-Host ("Unpacked Windows app size: {0:N1} MiB" -f ($totalBytes / 1MB))
  Write-Host ("Native player runtime size: {0:N1} MiB" -f ($nativeBytes / 1MB))
  Write-Host ("Native player DLL count: {0}" -f $dlls.Count)
  Write-Host "The unpacked Windows app contains and can execute the packaged native mpv runtime."
}
finally {
  Pop-Location
}
