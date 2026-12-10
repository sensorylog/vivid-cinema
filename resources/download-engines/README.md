# Windows download engine resources

The Windows x64 release workflow stages the native helpers in this directory before electron-builder packages the application.

- `aria2/aria2c.exe`: pinned aria2 1.37.0 Windows x64 binary and any runtime DLLs from its upstream release archive.
- `libtorrent/vivid-libtorrent-worker.exe`: Vivid's isolated C++ worker, compiled against the static x64 libtorrent and nlohmann-json packages.
- `licenses/`: upstream license notices, vcpkg dependency notices, and the corresponding aria2 1.37.0 source archive required for GPL source distribution.

The app does not download or install engines at runtime. If native helpers are absent, the existing WebTorrent path remains available.
