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
  $vulkanLoader = Join-Path $resourceRoot "vulkan-1.dll"
  if (!(Test-Path $vulkanLoader)) { throw "The packaged Windows app is missing the MPV Vulkan loader (vulkan-1.dll)." }
  $asarPath = Join-Path $appRoot "resources\app.asar"
  if (!(Test-Path $asarPath)) { throw "The packaged Windows app is missing app.asar." }

  foreach ($unused in @("doc", "installer", "mpv.com", "mpv-register.bat", "mpv-unregister.bat", "updater.bat")) {
    if (Test-Path (Join-Path $resourceRoot $unused)) {
      throw "The packaged native player still contains unused upstream file: $unused"
    }
  }

  $ia32Probe = Join-Path $appRoot "resources\app.asar.unpacked\desktop\node_modules\ffprobe-static\bin\win32\ia32\ffprobe.exe"
  if (Test-Path $ia32Probe) { throw "The x64 Windows app unexpectedly includes the unused 32-bit FFprobe binary." }
  $unusedFfprobePlatforms = @(
    "darwin\arm64\ffprobe",
    "darwin\x64\ffprobe",
    "linux\x64\ffprobe",
    "linux\ia32\ffprobe"
  )
  foreach ($relativePath in $unusedFfprobePlatforms) {
    $unusedProbe = Join-Path $appRoot ("resources\app.asar.unpacked\desktop\node_modules\ffprobe-static\bin\" + $relativePath)
    if (Test-Path $unusedProbe) { throw "The Windows x64 app unexpectedly includes an unused FFprobe platform binary: $relativePath" }
  }
  $requiredProbe = Join-Path $appRoot "resources\app.asar.unpacked\desktop\node_modules\ffprobe-static\bin\win32\x64\ffprobe.exe"
  if (!(Test-Path $requiredProbe)) { throw "The Windows x64 app is missing its required FFprobe binary." }

  $duplicateAria2 = Join-Path $appRoot "resources\download-engines\aria2\aria2-1.37.0-win-64bit-build1\aria2c.exe"
  if (Test-Path $duplicateAria2) { throw "The Windows app contains a duplicate aria2 executable." }

  $asarCli = Join-Path $repoRoot "node_modules\.bin\asar.cmd"
  if (!(Test-Path $asarCli)) { throw "The asar CLI is required to audit packaged app contents." }
  $asarEntries = & $asarCli list $asarPath
  if ($LASTEXITCODE -ne 0) { throw "Could not inspect the packaged app.asar contents." }
  if (($asarEntries -join [Environment]::NewLine) -match "dist-native-player-sources|Vivid-Cinema-Native-Player-Sources") {
    throw "The native player source archive was incorrectly included inside the installed app."
  }

  $asarEntryPaths = @($asarEntries | ForEach-Object { $_.Replace('\', '/').TrimStart('/') })
  if ($asarEntryPaths -match "^cloudflare/node_modules/") {
    throw "The installed Windows app contains Cloudflare build-time node_modules that are not used by the desktop runtime."
  }
  if ($asarEntryPaths -match "^desktop/node_modules/hls\.js/dist/.*\.map$") {
    throw "The installed Windows app contains HLS source maps that are not needed at runtime."
  }
  if ($asarEntryPaths -notcontains "desktop/node_modules/hls.js/dist/hls.min.js") {
    Write-Host "HLS.js ASAR entries:"
    $asarEntryPaths | Where-Object { $_ -match "hls\.js" } | ForEach-Object { Write-Host "  $_" }
    throw "The installed Windows app is missing the local minified HLS runtime required by offline playback."
  }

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

  $env:PATH = $resourceRoot + ";" + $env:PATH
  $version = & $mpv --version 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0 -or $version -notmatch "mpv") { throw "The packaged mpv executable failed its version check." }

  $totalBytes = (Get-ChildItem -Path $appRoot -Recurse -File | Measure-Object -Property Length -Sum).Sum
  $nativeBytes = (Get-ChildItem -Path $resourceRoot -Recurse -File | Measure-Object -Property Length -Sum).Sum
  Write-Host ("Unpacked Windows app size: {0:N1} MiB" -f ($totalBytes / 1MB))
  Write-Host ("Native player runtime size: {0:N1} MiB" -f ($nativeBytes / 1MB))
  Write-Host ("Native player DLL count: {0}" -f $dlls.Count)
  Write-Host "Vulkan loader staged and resolved: $vulkanLoader"
  Write-Host "Largest packaged files:"
  Get-ChildItem -Path $appRoot -Recurse -File | Sort-Object Length -Descending | Select-Object -First 30 | ForEach-Object {
    Write-Host ("  {0:N1} MiB  {1}" -f ($_.Length / 1MB), $_.FullName)
  }

  # app.asar is one large file in the unpacked app. Extract it in CI so the
  # audit can identify oversized bundled assets and dependencies individually.
  $asarAuditRoot = Join-Path $env:RUNNER_TEMP "vivid-app-asar-size-audit"
  if (Test-Path $asarAuditRoot) { Remove-Item $asarAuditRoot -Recurse -Force }
  & $asarCli extract $asarPath $asarAuditRoot
  if ($LASTEXITCODE -ne 0) { throw "Could not extract app.asar for the packaged-file size audit." }
  Write-Host "Largest files inside app.asar:"
  Get-ChildItem -Path $asarAuditRoot -Recurse -File | Sort-Object Length -Descending | Select-Object -First 30 | ForEach-Object {
    Write-Host ("  {0:N1} MiB  {1}" -f ($_.Length / 1MB), $_.FullName.Substring($asarAuditRoot.Length + 1))
  }
  Write-Host "Largest app.asar top-level folders:"
  Get-ChildItem -Path $asarAuditRoot -Force | ForEach-Object {
    if ($_.PSIsContainer) {
      $bytes = (Get-ChildItem -Path $_.FullName -Recurse -File | Measure-Object -Property Length -Sum).Sum
      Write-Host ("  {0:N1} MiB  {1}/" -f ($bytes / 1MB), $_.Name)
    } elseif ($_.Length -gt 1048576) {
      Write-Host ("  {0:N1} MiB  {1}" -f ($_.Length / 1MB), $_.Name)
    }
  }
  Remove-Item $asarAuditRoot -Recurse -Force
  Write-Host "The unpacked Windows app contains the x64 native runtime without build-only source archives."
  Write-Host "Launching the packaged Windows app for a local renderer startup smoke test..."
  $appExecutable = Join-Path $appRoot "Vivid Cinema.exe"
  if (!(Test-Path $appExecutable)) { throw "The packaged Vivid Cinema executable is missing." }
  $startupStdout = Join-Path $env:RUNNER_TEMP "vivid-packaged-app.stdout.log"
  $startupStderr = Join-Path $env:RUNNER_TEMP "vivid-packaged-app.stderr.log"
  Remove-Item $startupStdout, $startupStderr -Force -ErrorAction SilentlyContinue
  $appProcess = Start-Process -FilePath $appExecutable -ArgumentList @("--vivid-perf") -WorkingDirectory $appRoot -PassThru -RedirectStandardOutput $startupStdout -RedirectStandardError $startupStderr
  try {
    $startupDeadline = (Get-Date).AddSeconds(45)
    $appReady = $false
    while ((Get-Date) -lt $startupDeadline) {
      $appProcess.Refresh()
      $stdoutText = if (Test-Path $startupStdout) { Get-Content $startupStdout -Raw -ErrorAction SilentlyContinue } else { "" }
      $stderrText = if (Test-Path $startupStderr) { Get-Content $startupStderr -Raw -ErrorAction SilentlyContinue } else { "" }
      $startupText = [string]$stdoutText + [Environment]::NewLine + [string]$stderrText
      if ($startupText -match "\[Vivid startup\] first-app-page-loaded: \d+ms" -and $startupText -match "\[Vivid startup\] window-ready-to-show: \d+ms") {
        $appReady = $true
        break
      }
      if ($appProcess.HasExited) {
        throw "Packaged Vivid Cinema exited before its local page became ready. Startup log: $startupText"
      }
      Start-Sleep -Seconds 1
    }
    if (!$appReady) {
      $stdoutText = if (Test-Path $startupStdout) { Get-Content $startupStdout -Raw -ErrorAction SilentlyContinue } else { "" }
      $stderrText = if (Test-Path $startupStderr) { Get-Content $startupStderr -Raw -ErrorAction SilentlyContinue } else { "" }
      throw "Packaged Vivid Cinema did not reach a ready local page within 45 seconds. Startup logs: $stdoutText $stderrText"
    }
    Write-Host ("Packaged app startup smoke test passed; local page and window ready. " + (($startupText | Select-String -Pattern "\[Vivid startup\] (electron-app-ready|local-server-ready|first-app-page-loaded|window-ready-to-show):" -AllMatches).Matches.Value -join "; "))
  }
  finally {
    $appProcess.Refresh()
    if (!$appProcess.HasExited) {
      & taskkill.exe /PID $appProcess.Id /T /F | Out-Null
      Wait-Process -Id $appProcess.Id -Timeout 10 -ErrorAction SilentlyContinue
    }
  }
}
finally {
  Pop-Location
}
