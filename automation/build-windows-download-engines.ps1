$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$resourcesRoot = Join-Path $repoRoot "resources\download-engines"
$aria2Root = Join-Path $resourcesRoot "aria2"
$libtorrentRoot = Join-Path $resourcesRoot "libtorrent"
$licensesRoot = Join-Path $resourcesRoot "licenses"
$buildRoot = Join-Path $env:RUNNER_TEMP "vivid-libtorrent-build"
$aria2Archive = Join-Path $env:RUNNER_TEMP "aria2-1.37.0-win-64bit-build1.zip"
$aria2Extract = Join-Path $env:RUNNER_TEMP "aria2-1.37.0"

New-Item -ItemType Directory -Force -Path $aria2Root, $libtorrentRoot, $licensesRoot | Out-Null

$vcpkgRoot = $env:VCPKG_INSTALLATION_ROOT
if (!$vcpkgRoot) { throw "VCPKG_INSTALLATION_ROOT is not available on this Windows runner." }
$vcpkgExe = Join-Path $vcpkgRoot "vcpkg.exe"
if (!(Test-Path $vcpkgExe)) { throw "vcpkg executable not found: $vcpkgExe" }

$baseline = "cdf9806d2285c3a1894247ee2f53172f75f315e8"
git -C $vcpkgRoot fetch --depth=1 origin $baseline
if ($LASTEXITCODE -ne 0) { throw "Could not fetch the pinned vcpkg registry baseline." }
git -C $vcpkgRoot checkout --detach $baseline
if ($LASTEXITCODE -ne 0) { throw "Could not check out the pinned vcpkg registry baseline." }
& (Join-Path $vcpkgRoot "bootstrap-vcpkg.bat") -disableMetrics
if ($LASTEXITCODE -ne 0) { throw "Could not bootstrap the pinned vcpkg toolchain." }
$vcpkgExe = Join-Path $vcpkgRoot "vcpkg.exe"

Write-Host "Configuring pinned static x64 libtorrent and JSON dependencies..."
$toolchain = Join-Path $vcpkgRoot "scripts\buildsystems\vcpkg.cmake"
$nativeSource = Join-Path $repoRoot "desktop\native\libtorrent"
$tripletOverlay = Join-Path $repoRoot "automation\vcpkg-triplets"
$releaseTriplet = Join-Path $tripletOverlay "x64-windows-static.cmake"
if (!(Test-Path $releaseTriplet)) { throw "The release-only x64 vcpkg triplet is missing." }
$installedRoot = Join-Path $buildRoot "vcpkg_installed"
$binaryCacheRoot = Join-Path $env:RUNNER_TEMP "vivid-vcpkg-binary-cache"
New-Item -ItemType Directory -Force -Path $binaryCacheRoot | Out-Null
$env:VCPKG_DEFAULT_BINARY_CACHE = $binaryCacheRoot
cmake -S $nativeSource -B $buildRoot "-DCMAKE_TOOLCHAIN_FILE=$toolchain" "-DVCPKG_MANIFEST_DIR=$nativeSource" "-DVCPKG_INSTALLED_DIR=$installedRoot" -DVCPKG_TARGET_TRIPLET=x64-windows-static "-DVCPKG_OVERLAY_TRIPLETS=$tripletOverlay" -DVCPKG_MANIFEST_MODE=ON -DCMAKE_BUILD_TYPE=Release
if ($LASTEXITCODE -ne 0) { throw "CMake configuration failed for the libtorrent worker." }

cmake --build $buildRoot --config Release --parallel
if ($LASTEXITCODE -ne 0) { throw "The libtorrent worker did not compile." }

$worker = Get-ChildItem -Path $buildRoot -Recurse -File -Filter "vivid-libtorrent-worker.exe" | Select-Object -First 1
if (!$worker) { throw "CMake did not produce vivid-libtorrent-worker.exe." }
Copy-Item $worker.FullName (Join-Path $libtorrentRoot "vivid-libtorrent-worker.exe") -Force

Write-Host "Downloading pinned aria2 1.37.0 Windows x64 release..."
Invoke-WebRequest -Uri "https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0-win-64bit-build1.zip" -OutFile $aria2Archive
Expand-Archive -Path $aria2Archive -DestinationPath $aria2Extract -Force
Copy-Item -Path (Join-Path $aria2Extract "*") -Destination $aria2Root -Recurse -Force
$aria2Binary = Get-ChildItem -Path $aria2Extract -Recurse -File -Filter "aria2c.exe" | Select-Object -First 1
if (!$aria2Binary) { throw "The pinned aria2 archive did not contain aria2c.exe." }
Copy-Item $aria2Binary.FullName (Join-Path $aria2Root "aria2c.exe") -Force
$stagedArchiveBinary = Join-Path (Join-Path $aria2Root (Split-Path $aria2Binary.DirectoryName -Leaf)) "aria2c.exe"
if (Test-Path $stagedArchiveBinary) {
  # The adapter launches the root aria2c.exe; the nested archive copy is redundant.
  Remove-Item $stagedArchiveBinary -Force
}
Get-ChildItem -Path $aria2Extract -Recurse -File -Filter "*.dll" | ForEach-Object {
  Copy-Item $_.FullName (Join-Path $aria2Root $_.Name) -Force
}
$aria2Version = & (Join-Path $aria2Root "aria2c.exe") --version 2>&1 | Out-String
if ($aria2Version -notmatch "aria2 version 1\.37\.0") { throw "Unexpected aria2 binary version: $aria2Version" }

Write-Host "Adding upstream license texts and corresponding aria2 source..."
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/aria2/aria2/release-1.37.0/COPYING" -OutFile (Join-Path $licensesRoot "aria2-GPL-2.0-COPYING.txt")
Invoke-WebRequest -Uri "https://github.com/aria2/aria2/archive/refs/tags/release-1.37.0.tar.gz" -OutFile (Join-Path $licensesRoot "aria2-1.37.0-source.tar.gz")
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/arvidn/libtorrent/RC_2_0/LICENSE" -OutFile (Join-Path $licensesRoot "libtorrent-BSD-3-Clause.txt")
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/nlohmann/json/v3.12.0/LICENSE.MIT" -OutFile (Join-Path $licensesRoot "nlohmann-json-MIT.txt")

$installedShare = Join-Path $installedRoot "x64-windows-static\share"
if (Test-Path $installedShare) {
  Get-ChildItem -Path $installedShare -Directory | ForEach-Object {
    $copyright = Join-Path $_.FullName "copyright"
    if (Test-Path $copyright) {
      Copy-Item $copyright (Join-Path $licensesRoot ("vcpkg-" + $_.Name + "-copyright.txt")) -Force
    }
  }
}

$required = @(
  (Join-Path $aria2Root "aria2c.exe"),
  (Join-Path $libtorrentRoot "vivid-libtorrent-worker.exe"),
  (Join-Path $licensesRoot "aria2-GPL-2.0-COPYING.txt"),
  (Join-Path $licensesRoot "aria2-1.37.0-source.tar.gz"),
  (Join-Path $licensesRoot "libtorrent-BSD-3-Clause.txt"),
  (Join-Path $licensesRoot "nlohmann-json-MIT.txt")
)
foreach ($file in $required) {
  if (!(Test-Path $file)) { throw "Required native download engine artifact missing: $file" }
}
Write-Host "Native Windows download engines staged successfully."
Get-ChildItem -Path $resourcesRoot -Recurse -File | ForEach-Object {
  Write-Host ("{0} ({1:N2} MiB)" -f $_.FullName, ($_.Length / 1MB))
}
