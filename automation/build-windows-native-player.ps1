$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$resourceRoot = Join-Path $repoRoot "resources\native-player"
$sourceRoot = Join-Path $repoRoot "dist-native-player-sources"
$sourceZip = Join-Path $repoRoot "Vivid-Cinema-Native-Player-Sources.zip"
$archive = Join-Path $env:RUNNER_TEMP "vivid-mpv-x86_64-20261209.7z"
$extractRoot = Join-Path $env:RUNNER_TEMP "vivid-mpv-extract"
$archiveUrl = "https://github.com/shinchiro/mpv-winbuild-cmake/releases/download/20261209/mpv-x86_64-20261209-git-afd386480c.7z"
$expectedSha256 = "0cccb9d22b802d041d32c5d607d8ba8096c7275c114ed3403340359099373166"

Write-Host "Downloading pinned mpv Windows x64 runtime..."
Invoke-WebRequest -Uri $archiveUrl -OutFile $archive
$actualSha256 = (Get-FileHash -Path $archive -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actualSha256 -ne $expectedSha256) {
  throw "mpv archive SHA-256 mismatch. Expected $expectedSha256, got $actualSha256."
}

$sevenZipCommand = Get-Command "7z.exe" -ErrorAction SilentlyContinue
$sevenZip = if ($sevenZipCommand) { $sevenZipCommand.Source } else { Join-Path $env:ProgramFiles "7-Zip\7z.exe" }
if (!(Test-Path $sevenZip)) { throw "7-Zip is required to unpack the pinned mpv runtime." }
if (Test-Path $extractRoot) { Remove-Item $extractRoot -Recurse -Force }
if (Test-Path $sourceRoot) { Remove-Item $sourceRoot -Recurse -Force }
if (Test-Path $sourceZip) { Remove-Item $sourceZip -Force }
New-Item -ItemType Directory -Force -Path $extractRoot, $resourceRoot, $sourceRoot | Out-Null
& $sevenZip x $archive "-o$extractRoot" -y | Out-Host
if ($LASTEXITCODE -ne 0) { throw "Could not extract the pinned mpv archive." }

$binary = Get-ChildItem -Path $extractRoot -Recurse -File -Filter "mpv.exe" | Select-Object -First 1
if (!$binary) { throw "The pinned mpv archive did not contain mpv.exe." }
Get-ChildItem -Path $resourceRoot -Force | Remove-Item -Recurse -Force
Copy-Item -Path (Join-Path $binary.DirectoryName "*") -Destination $resourceRoot -Recurse -Force

# MPV is launched with --no-config, so explicitly stage and load its upstream OSC controller.
$oscRoot = Join-Path $resourceRoot "scripts"
New-Item -ItemType Directory -Force -Path $oscRoot | Out-Null
$oscUrl = "https://raw.githubusercontent.com/mpv-player/mpv/afd386480c/player/lua/osc.lua"
Invoke-WebRequest -Uri $oscUrl -OutFile (Join-Path $oscRoot "osc.lua")
if (!(Test-Path (Join-Path $oscRoot "osc.lua"))) { throw "The pinned MPV OSC controller script was not staged." }

# The pinned MPV binary imports the Vulkan loader at process startup. Stage the
# official LunarG runtime loader beside MPV so clean Windows installs do not
# fail with a missing vulkan-1.dll before playback can begin.
$vulkanVersion = "1.4.363.0"
$vulkanArchive = Join-Path $env:RUNNER_TEMP "VulkanRT-X64-$vulkanVersion-Components.zip"
$vulkanExtract = Join-Path $env:RUNNER_TEMP "vivid-vulkan-runtime"
$vulkanUrl = "https://sdk.lunarg.com/sdk/download/$vulkanVersion/windows/VulkanRT-X64-$vulkanVersion-Components.zip"
$expectedVulkanSha256 = "a25a927aa8b9f0371048f1861cf88ac3b9bc9b1fb332c42d897c8ab32695769a"
Invoke-WebRequest -Uri $vulkanUrl -OutFile $vulkanArchive
$actualVulkanSha256 = (Get-FileHash -Path $vulkanArchive -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actualVulkanSha256 -ne $expectedVulkanSha256) {
  throw "Vulkan runtime archive SHA-256 mismatch. Expected $expectedVulkanSha256, got $actualVulkanSha256."
}
if (Test-Path $vulkanExtract) { Remove-Item $vulkanExtract -Recurse -Force }
New-Item -ItemType Directory -Force -Path $vulkanExtract | Out-Null
Expand-Archive -Path $vulkanArchive -DestinationPath $vulkanExtract -Force
$vulkanLoader = Get-ChildItem -Path $vulkanExtract -Recurse -File -Filter "vulkan-1.dll" |
  Where-Object { $_.FullName -notmatch "[\\/]x86[\\/]" } | Select-Object -First 1
if (!$vulkanLoader) { throw "The official Vulkan runtime archive did not contain the x64 vulkan-1.dll loader." }
Copy-Item $vulkanLoader.FullName (Join-Path $resourceRoot "vulkan-1.dll") -Force
if (!(Test-Path (Join-Path $resourceRoot "vulkan-1.dll"))) { throw "The MPV runtime is missing vulkan-1.dll." }
$vulkanLoaderPath = Join-Path $resourceRoot "vulkan-1.dll"
$vulkanLoaderBytes = [System.IO.File]::ReadAllBytes($vulkanLoaderPath)
$peOffset = [BitConverter]::ToInt32($vulkanLoaderBytes, 0x3c)
$machine = [BitConverter]::ToUInt16($vulkanLoaderBytes, $peOffset + 4)
if ($machine -ne 0x8664) { throw ("The staged Vulkan loader is not x64 (PE machine 0x{0:X4})." -f $machine) }


# Vivid launches mpv.exe directly; upstream documentation, installer helpers and
# shell registration scripts are not part of the runtime and only inflate setup.
$unusedRuntimeFiles = @("doc", "installer", "mpv.com", "mpv-register.bat", "mpv-unregister.bat", "updater.bat")
foreach ($relativePath in $unusedRuntimeFiles) {
  $unusedPath = Join-Path $resourceRoot $relativePath
  if (Test-Path $unusedPath) { Remove-Item $unusedPath -Recurse -Force }
}

$stagedBinary = Join-Path $resourceRoot "mpv.exe"
if (!(Test-Path $stagedBinary)) { throw "mpv.exe was not staged in resources/native-player." }
$env:PATH = $resourceRoot + ";" + $env:PATH
$version = & $stagedBinary --version 2>&1 | Out-String
if ($LASTEXITCODE -ne 0 -or $version -notmatch "mpv") { throw "The staged mpv runtime failed its version check." }

$licenseRoot = Join-Path $resourceRoot "licenses"
New-Item -ItemType Directory -Force -Path $licenseRoot | Out-Null
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/mpv-player/mpv/afd386480c/LICENSE.GPL" -OutFile (Join-Path $licenseRoot "mpv-LICENSE-GPL.txt")
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/mpv-player/mpv/afd386480c/LICENSE.LGPL" -OutFile (Join-Path $licenseRoot "mpv-LICENSE-LGPL.txt")
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/FFmpeg/FFmpeg/ebbe65a1f/COPYING.LGPLv2.1" -OutFile (Join-Path $licenseRoot "FFmpeg-LGPLv2.1.txt")
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/FFmpeg/FFmpeg/ebbe65a1f/COPYING.GPLv3" -OutFile (Join-Path $licenseRoot "FFmpeg-GPLv3.txt")
Invoke-WebRequest -Uri "https://github.com/mpv-player/mpv/archive/afd386480c.tar.gz" -OutFile (Join-Path $sourceRoot "mpv-source-afd386480c.tar.gz")
Invoke-WebRequest -Uri "https://github.com/FFmpeg/FFmpeg/archive/ebbe65a1f.tar.gz" -OutFile (Join-Path $sourceRoot "FFmpeg-source-ebbe65a1f.tar.gz")
Invoke-WebRequest -Uri "https://github.com/shinchiro/mpv-winbuild-cmake/archive/refs/tags/20261209.zip" -OutFile (Join-Path $sourceRoot "mpv-winbuild-cmake-source-20261209.zip")
Compress-Archive -Path (Join-Path $sourceRoot "*") -DestinationPath $sourceZip -CompressionLevel Optimal
@"
Vivid Cinema native Windows player runtime

Backend: mpv x86_64 Windows build
Release: 20261209
mpv commit: afd386480c
Archive SHA-256: $expectedSha256
Upstream archive: $archiveUrl
Upstream build project: https://github.com/shinchiro/mpv-winbuild-cmake
The x86_64 baseline build is used, not x86_64-v3, so older x64 CPUs are supported.
The official LunarG Vulkan runtime loader is staged as vulkan-1.dll beside mpv.exe.
Vulkan runtime version: $vulkanVersion
Vulkan runtime archive SHA-256: $expectedVulkanSha256

MPV runs as a managed child process and renders into a Vivid-owned native child window inside the app.
Vivid communicates with MPV over a random local Windows named pipe; the IPC endpoint is never exposed over TCP.
The Vulkan loader is sourced from the official LunarG Vulkan Runtime Components archive.

Source references:
- mpv: https://github.com/mpv-player/mpv/tree/afd386480c
- FFmpeg: https://github.com/FFmpeg/FFmpeg/tree/ebbe65a1f
- Windows build scripts: https://github.com/shinchiro/mpv-winbuild-cmake

The matching mpv, FFmpeg and Windows build-recipe source archives are supplied separately as Vivid-Cinema-Native-Player-Sources.zip to avoid inflating the installed application. Review the complete transitive dependency notices against the pinned upstream build before public redistribution.
"@ | Set-Content -Path (Join-Path $licenseRoot "VIVID-NATIVE-PLAYER-NOTICE.txt") -Encoding UTF8

Get-ChildItem -Path $resourceRoot -Recurse -File | ForEach-Object {
  Write-Host ("{0} ({1:N2} MiB)" -f $_.FullName, ($_.Length / 1MB))
}
Write-Host "Pinned mpv runtime staged and verified."
