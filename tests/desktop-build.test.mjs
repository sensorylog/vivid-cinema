import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.ok(pkg.build.files.includes("**/*"), "the canonical _headers file must ship with the local desktop server");
  assert.ok(!pkg.build.files.includes("!_headers"), "the local desktop CSP source must not be excluded from packaging");


test("Windows offline engine partitions state and files by account/profile owner", () => {
  const main = fs.readFileSync(new URL("../desktop/main.cjs", import.meta.url), "utf8");
  const preload = fs.readFileSync(new URL("../desktop/preload.cjs", import.meta.url), "utf8");
  const engine = fs.readFileSync(new URL("../desktop/download-engine.cjs", import.meta.url), "utf8");
  const offline = fs.readFileSync(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  assert.match(main, /vivid-download-set-owner/);
  assert.match(main, /resolveLegacyDownloadStorage/);
  assert.match(main, /ownerId\.endsWith\("::owner"\)/);
  assert.match(preload, /setOwner: ownerId => ipcRenderer\.invoke/);
  assert.match(engine, /createHash\("sha256"\)/);
  assert.match(engine, /ownerHash/);
  assert.match(engine, /vivid-downloads/);
  assert.match(offline, /engine\.setOwner\(owner\)/);
  assert.match(offline, /vivid:profile-changed/);
  assert.match(offline, /requireDesktopProfileReady/);
  assert.doesNotMatch(offline, /document\.body\.inert/);
  assert.match(offline, /await searchTitle\(request\)/);
  assert.ok(offline.indexOf("await bootstrapDesktopProfile()") < offline.indexOf('sessionStorage.getItem("vivid:pending-desktop-download")'));
});

test("Windows upgrade PR pushes do not package before explicit acceptance", () => {
  const workflow = fs.readFileSync(path.join(root, ".github/workflows/windows-desktop.yml"), "utf8");
  assert.match(workflow, /branches:\s*\n\s*- main/);
  assert.doesNotMatch(workflow, /- "windows-upgrade\/\*\*"/);
  assert.match(workflow, /run_windows_package/);
  assert.match(workflow, /inputs\.run_windows_package == true/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
});

test("desktop packaging is opt-in and preserves existing scripts", () => {
  assert.equal(pkg.scripts["desktop:start"], "electron desktop/main.cjs");
  assert.match(pkg.scripts["desktop:dist"], /make-windows-icon\.cjs/);
  assert.match(pkg.scripts["desktop:dist"], /electron-builder --win nsis portable/);
  assert.match(pkg.scripts["desktop:dist"], /--publish never/);
  assert.match(pkg.scripts.test, /tests\/desktop-build\.test\.mjs/);
  assert.equal(pkg.scripts["check:syntax"], "node automation/check-syntax.mjs");
  assert.ok(pkg.scripts["test:rules"]);
});
test("Windows installer and portable executable targets use Vivid branding", () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/, "package version must be valid semantic version");
  assert.ok(pkg.devDependencies.electron);
  assert.ok(pkg.devDependencies["electron-builder"]);
  assert.match(pkg.scripts["desktop:publish"], /electron-builder --win nsis --publish onTagOrDraft/);
  assert.deepEqual(pkg.build.publish[0], { provider: "github", owner: "sensorylog", repo: "vivid-cinema", releaseType: "draft" });
  assert.ok(pkg.build.files.includes("!node_modules/**"));
  assert.ok(pkg.build.files.includes("!dist-native-player-sources/**"));
  assert.ok(pkg.build.files.includes("!Vivid-Cinema-Native-Player-Sources.zip"));
  assert.ok(pkg.build.files.includes("!cloudflare/node_modules/**"));
  assert.ok(pkg.build.files.includes("!desktop/node_modules/hls.js/dist/**/*.map"));
  assert.ok(pkg.build.files.includes("!desktop/node_modules/hls.js/dist/hls.js"));
  assert.ok(pkg.build.files.includes("!desktop/node_modules/webtorrent/webtorrent.chromeapp.js"));
  assert.ok(!pkg.build.files.includes("!desktop/node_modules/hls.js/dist/hls.min.js"));
  assert.ok(pkg.build.files.includes("desktop/node_modules/hls.js/dist/hls.min.js"));

  assert.deepEqual(pkg.build.extraResources, [
    { from: "resources/download-engines", to: "download-engines", filter: ["**/*"] },
    { from: "resources/native-player", to: "native-player", filter: ["**/*"] }
  ]);
  assert.ok(fs.existsSync(path.join(root, "resources", "download-engines", "README.md")));
  const nativeBuild = fs.readFileSync(path.join(root, "automation", "build-windows-download-engines.ps1"), "utf8");
  assert.match(nativeBuild, /x64-windows-static/);
  assert.match(nativeBuild, /aria2-1\.37\.0-win-64bit-build1\.zip/);
  assert.match(nativeBuild, /stagedArchiveBinary/);
  assert.match(nativeBuild, /VCPKG_OVERLAY_TRIPLETS/);
  const releaseTriplet = fs.readFileSync(path.join(root, "automation", "vcpkg-triplets", "x64-windows-static.cmake"), "utf8");
  assert.match(releaseTriplet, /VCPKG_BUILD_TYPE release/);
  assert.match(releaseTriplet, /VCPKG_TARGET_ARCHITECTURE x64/);
  const windowsWorkflow = fs.readFileSync(path.join(root, ".github", "workflows", "windows-desktop.yml"), "utf8");
  assert.match(windowsWorkflow, /vivid-win-x64-vcpkg-v5-/);
  assert.match(windowsWorkflow, /automation\/vcpkg-triplets\/x64-windows-static\.cmake/);

  const playerBuild = fs.readFileSync(path.join(root, "automation", "build-windows-native-player.ps1"), "utf8");
  assert.match(playerBuild, /unusedRuntimeFiles/);
  const playerVerify = fs.readFileSync(path.join(root, "automation", "verify-windows-native-player-package.ps1"), "utf8");
  assert.match(playerVerify, /asarCli/);
  assert.match(playerVerify, /duplicateAria2/);
  assert.match(playerVerify, /Start-Process -FilePath \$appExecutable/);
  assert.match(playerVerify, /first-app-page-loaded/);
  assert.match(playerVerify, /window-ready-to-show/);
  assert.match(playerVerify, /taskkill\.exe \/PID/);

  const desktopRuntime = JSON.parse(fs.readFileSync(path.join(root, "desktop", "package.json"), "utf8"));
  assert.equal(desktopRuntime.dependencies["ffmpeg-static"], undefined);
  assert.equal(desktopRuntime.dependencies["ffprobe-static"], undefined);
  assert.deepEqual(pkg.build.asarUnpack, []);
  assert.ok(desktopRuntime.dependencies["hls.js"]);
  assert.equal(desktopRuntime.name, "vivid-cinema-desktop-runtime");
  assert.equal(desktopRuntime.private, true);
  assert.equal(desktopRuntime.version, pkg.version);
  assert.equal(desktopRuntime.dependencies["electron-updater"], "6.8.12");
  assert.deepEqual(pkg.build.win.target.map((target) => target.target), ["nsis", "portable"]);
  assert.equal(pkg.build.asar, true);
  assert.equal(pkg.build.win.icon, "icons/vivid-icon.ico");
  assert.equal(pkg.build.nsis.installerIcon, "icons/vivid-icon.ico");
  assert.equal(pkg.build.nsis.uninstallerIcon, "icons/vivid-icon.ico");
  assert.equal(pkg.build.nsis.oneClick, false);
  assert.equal(pkg.build.nsis.createDesktopShortcut, true);
  assert.equal(pkg.build.win.icon, "icons/vivid-icon.ico");
  assert.equal(pkg.build.nsis.installerIcon, "icons/vivid-icon.ico");
  assert.equal(pkg.build.nsis.uninstallerIcon, "icons/vivid-icon.ico");
  assert.ok(fs.existsSync(path.join(root, "icons", "vivid-icon.ico")));
  assert.ok(fs.existsSync(path.join(root, "icons", "vivid-icon.svg")));
  assert.ok(fs.existsSync(path.join(root, "icons", "vivid-icon-180.png")));
});
test("desktop navigation uses a permanent full sidebar and never locks page scrolling", () => {
  const shell = fs.readFileSync(path.join(root, "scripts", "app-shell.js"), "utf8");
  const styles = fs.readFileSync(path.join(root, "styles", "vivid-app-shell.css"), "utf8");
  const start = shell.indexOf("function syncDesktopNavigation()");
  const end = shell.indexOf("function syncMoreNavigation(", start);
  const desktop = shell.slice(start, end);
  assert.match(desktop, /vivid-sidebar-layout/);
  assert.match(desktop, /vivid-navlinks/);
  assert.doesNotMatch(desktop, /vivid-sidebar-expanded|data-vivid-sidebar-toggle|addEventListener\("wheel"|pageScrollLock|lockPageScroll|unlockPageScroll|scrollTo\(|vivid-navigation-trigger|vivid-navigation-backdrop/);
  assert.match(styles, /--vivid-sidebar-width:76px/);
  assert.match(styles, /padding-left:var\(--vivid-sidebar-width\)!important/);
  assert.match(styles, /overflow-y:auto!important/);
  assert.match(styles, /vivid-navlinks a span/);
  assert.match(styles, /a:hover span/);
  assert.match(styles, /a:focus-visible span/);
  assert.match(styles, /@media\(max-width:640px\)/);
  assert.match(styles, /padding-left:0!important/);
});
test("Windows desktop navigation exposes the dedicated Offline library tab", () => {
  const shell = fs.readFileSync(path.join(root, "scripts", "app-shell.js"), "utf8");
  assert.match(shell, /window\.vividDownloads\?\.available/);
  assert.match(shell, /navLink\("my-downloads\.html", "bi-cloud-download", "Offline", page === "downloads-library"\)/);
  const mobileNavigation = shell.slice(shell.indexOf("function syncMobileNavigation"), shell.indexOf("function syncNavigation"));
  assert.doesNotMatch(mobileNavigation, /my-downloads\.html/, "Offline remains Windows desktop-only");
});

test("desktop runtime stays on bundled local pages and uses Cloudflare only for APIs", () => {
  const main = fs.readFileSync(path.join(root, "desktop", "main.cjs"), "utf8");
  const preload = fs.readFileSync(path.join(root, "desktop", "preload.cjs"), "utf8");
  assert.match(preload, /if \(location\.hostname === "localhost"\)/);
  assert.match(preload, /trustedHosts = new Set\(\["localhost"\]\)/);
  assert.doesNotMatch(preload, /vivid-cinema\.pages\.dev/);
  assert.match(main, /app\.getAppPath\(\)/);
  assert.match(main, /"ETag": etag/);
  assert.match(main, /writeHead\(304, cacheHeaders\)/);
  assert.match(main, /if-none-match/);
  assert.match(main, /"Cache-Control": isHtml \? "no-cache" : "private, max-age=2592000, immutable"/);
  assert.match(main, /HOSTED_APP_URL = "https:\/\/vivid-cinema\.pages\.dev\/home\.html"/);
  assert.doesNotMatch(main, /vivid-cinema\.web\.app|FIREBASE_FALLBACK|fallbackToFirebase/);
  assert.match(main, /loadURL\(localOrigin \+ "\/home\.html"\)/);
  assert.match(main, /loading bundled Windows interface/);
  assert.doesNotMatch(main, /win\.loadURL\(HOSTED_APP_URL\)/);
  assert.match(main, /const localUrl = localOrigin \+ target\.pathname \+ target\.search \+ target\.hash/);

  assert.match(main, /bundled Windows interface loads from localhost/);
  assert.doesNotMatch(main, /HOSTED_LOAD_TIMEOUT_MS|Cloudflare Pages app load timed out/);
  assert.doesNotMatch(main, /clearHostedLoadTimeout/, "startup must not call an undefined hosted-load timeout helper");
  assert.match(main, /did-fail-load/);
  assert.match(main, /LOADING_HTML/);
  assert.match(main, /loadURL\(LOADING_URL\)/);
  assert.match(main, /localOrigin \+ "\/home\.html"/);
  assert.match(main, /nodeIntegration:\s*false/);
  assert.match(main, /contextIsolation:\s*true/);
  assert.match(main, /sandbox:\s*true/);
  assert.match(main, /setWindowOpenHandler/);
  assert.match(main, /isFirebaseAuthPopup/);
  assert.match(main, /function isTrustedAppReferrer\(referrerUrl\)/);
  assert.match(main, /const trustedAppSource = isTrustedAppReferrer\(referrer\?\.url\)/);
  assert.match(main, /target\.hostname === "vivid-cinema\.firebaseapp\.com"/);
  assert.doesNotMatch(main, /target\.hostname\.endsWith\("\.firebaseapp\.com"\)/);
  assert.match(main, /function safeExternalTarget\(rawUrl\)/);
  assert.match(main, /target\.protocol !== "https:"/);
  assert.match(main, /hostname\.endsWith\("\.localhost"\)/);
  assert.match(main, /replace\(\/\\\.\$\/, ""\)/);
  assert.match(main, /function openExternalUrl\(rawUrl\)/);
  assert.match(main, /openExternalUrl\(target\.href\)/);
  const downloadTrustStart = main.indexOf("function isTrustedDownloadSender");
  const downloadTrustEnd = main.indexOf("\nfunction ", downloadTrustStart + 1);
  const downloadTrust = main.slice(downloadTrustStart, downloadTrustEnd);
  assert.doesNotMatch(downloadTrust, /HOSTED_APP_ORIGIN/);
  assert.match(main, /startsWith\(absoluteRoot \+ path\.sep\)/);
  const hostingHeaders = fs.readFileSync(path.join(root, "_headers"), "utf8");
  const hostingCsp = hostingHeaders.match(/^\s*Content-Security-Policy:\s*(.+)$/m)?.[1]?.trim();
  assert.ok(hostingCsp, "Vivid Hosting must define a canonical Content Security Policy");
  assert.match(main, /readFileSync\(path\.join\(absoluteRoot, "_headers"\)/);
  assert.match(main, /"Content-Security-Policy": contentSecurityPolicy/);
  assert.match(main, /"Cross-Origin-Opener-Policy": "same-origin-allow-popups"/);
  assert.match(main, /cacheHeaders\["Permissions-Policy"\] = permissionsPolicy/);
  assert.match(main, /PROXIED_API_PATHS/);
  assert.doesNotMatch(main, /api\/anime-premium\/(?:membership|page-checkout|pricing|webhook|cancel)/);
  assert.match(main, /api\/anime-premium\/playback/);
  assert.match(main, /api\/anime-premium\/progress/);
  assert.match(main, /api\/anime-premium\/profile/);
  assert.match(main, /api\/african-stories\/submissions/);
  assert.match(main, /api\/ai/);
  assert.match(main, /const timeoutMs = parsedUrl\.pathname === "\/api\/ai" \? 60000 : 20000/);
  assert.match(main, /AbortSignal\.timeout\(timeoutMs\)/);
  assert.match(main, /Origin: HOSTED_APP_ORIGIN/);
  assert.match(main, /proxyCloudflareApiRequest/);
  assert.match(main, /cloudflare-api-unreachable/);
  assert.match(main, /request-too-large/);
  assert.match(main, /vivid-icon\.ico/);
  assert.match(main, /fullscreen:\s*true/);
  assert.match(main, /win\.setFullScreen\(!win\.isFullScreen\(\)\)/);
  assert.match(main, /input\.key === "F11"/);
  assert.match(main, /icon:\s*appIcon/);
  assert.match(main, /setAppUserModelId\("com\.axisvision\.vividcinema"\)/);
  assert.match(main, /win\.show\(\)/);
  assert.match(main, /requestSingleInstanceLock\(\)/);
  assert.match(main, /second-instance/);
  assert.match(main, /Menu\.setApplicationMenu/);
  assert.match(main, /About Vivid Cinema/);
  assert.match(main, /CmdOrCtrl\+R/);
  assert.match(main, /CmdOrCtrl\+Shift\+R/);
  assert.match(main, /CmdOrCtrl\+0/);
  assert.match(main, /input\.key === "F12"/);
  assert.match(main, /input\.key\.toLowerCase\(\) === "i"/);
});
test("file and native WebView entry points redirect before Firebase modules initialize", () => {
  const redirect = fs.readFileSync(path.join(root, "scripts", "platform-origin-redirect.js"), "utf8");
  assert.match(redirect, /window\.location\.protocol === "file:"/);
  assert.match(redirect, /appassets\.androidplatform\.net/);
  assert.match(redirect, /isUntrustedNativeOrigin/);
  assert.doesNotMatch(redirect, /\\bElectron\\b/);
  assert.match(redirect, /https:\/\/vivid-cinema\.pages\.dev\//);
  assert.match(redirect, /window\.location\.replace\(target\.href\)/);
  const syntaxChecker = fs.readFileSync(path.join(root, "automation", "check-syntax.mjs"), "utf8");
  assert.match(syntaxChecker, /scripts\/platform-origin-redirect\.js/);
  for (const page of ["index.html", "home.html", "for-you.html"]) {
    const source = fs.readFileSync(path.join(root, page), "utf8");
    const tag = '<script defer src="scripts/platform-origin-redirect.js"></script>';
    assert.ok(source.includes(tag), page + " includes the native-origin redirect");
    assert.ok(source.indexOf(tag) < source.indexOf('type="module"'), page + " redirects before Firebase modules run");
  }
});
test("native-origin redirect routes only unsupported wrappers to trusted hosting", () => {
  const redirectSource = fs.readFileSync(path.join(root, "scripts", "platform-origin-redirect.js"), "utf8");
  const runRedirect = (href, userAgent) => {
    const parsed = new URL(href);
    let destination = null;
    const location = {
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      pathname: parsed.pathname,
      search: parsed.search,
      hash: parsed.hash,
      replace(value) { destination = value; }
    };
    vm.runInNewContext(redirectSource, {
      window: { location },
      navigator: { userAgent },
      URL
    });
    return destination;
  };

  assert.equal(
    runRedirect("file:///android_asset/www/home.html?source=apk#recall", "Android WebView"),
    "https://vivid-cinema.pages.dev/home.html?source=apk#recall"
  );
  assert.equal(
    runRedirect(
      "https://08293d6d.vivid-cinema.pages.dev/for-you.html?source=apk",
      "Mozilla/5.0 (Linux; Android 14; Pixel Build/UP1A; wv) AppleWebKit/537.36"
    ),
    "https://vivid-cinema.pages.dev/for-you.html?source=apk"
  );
  assert.equal(
    runRedirect(
      "https://vivid-cinema.web.app/home.html",
      "Mozilla/5.0 (Linux; Android 14; Pixel Build/UP1A; wv) AppleWebKit/537.36"
    ),
    "https://vivid-cinema.pages.dev/home.html"
  );
  assert.equal(
    runRedirect("http://localhost:1234/home.html", "Mozilla/5.0 Windows Electron/36.4.0"),
    null
  );
  assert.equal(
    runRedirect("https://08293d6d.vivid-cinema.pages.dev/home.html", "Mozilla/5.0 Chrome/130.0"),
    null
  );
});
test("Windows icon preparation creates a valid ICO container from the checked-in Vivid PNG", () => {
  const script = fs.readFileSync(path.join(root, "desktop", "make-windows-icon.cjs"), "utf8");
  assert.match(script, /vivid-icon-180\.png/);
  assert.match(script, /vivid-icon\.ico/);
  assert.match(script, /writeFileSync/);
});
test("Windows app checks for updates and offers download plus restart-to-install", () => {
  const main = fs.readFileSync(path.join(root, "desktop", "main.cjs"), "utf8");
  const preloadPath = path.join(root, "desktop", "preload.cjs");
  assert.ok(fs.existsSync(preloadPath));
  const preload = fs.readFileSync(preloadPath, "utf8");
  const redirect = fs.readFileSync(path.join(root, "scripts", "platform-origin-redirect.js"), "utf8");
  assert.match(main, /require\("electron-updater"\)/);
  assert.match(main, /function ensureAutoUpdater\(\)/);
  assert.match(main, /const \{ autoUpdater: updater \} = require\("electron-updater"\)/);
  assert.match(main, /function ensureDownloadEngine\(\)/);
  assert.match(main, /const \{ DesktopDownloadEngine \} = require\("\.\/download-engine\.cjs"\)/);
  const startupImports = main.slice(0, main.indexOf("const appRoot"));
  assert.doesNotMatch(startupImports, /require\(["'](?:electron-updater|\.\/(?:download-engine|local-transcode-engine)\.cjs)["']\)/);
  assert.match(main, /return ensureDownloadEngine\(\)\.start\(result, media\)/);
  assert.match(main, /return ensureDownloadEngine\(\)\.search\(query\)/);
  assert.match(main, /configureDownloadEngine\(\);\s*configureOfflineMediaProtocol\(\);\s*desktopServicesReady = true;\s*const initialWindow = createWindow\(\);/, "IPC handlers and the media protocol must be registered before the renderer window opens");
  const ready = main.slice(main.indexOf("app.whenReady()"), main.indexOf('app.on("window-all-closed"'));
  assert.doesNotMatch(ready, /new DesktopDownloadEngine/);
  assert.match(main, /autoUpdater\.autoDownload = false/);
  assert.match(main, /ensureAutoUpdater\(\)\.checkForUpdates\(\)/);
  assert.match(main, /setInterval\(check, 6 \* 60 \* 60 \* 1000\)/);
  assert.match(main, /vivid-update-download/);
  assert.match(main, /vivid-update-install/);
  assert.match(main, /PORTABLE_EXECUTABLE_FILE/);
  assert.match(preload, /Vivid Cinema update/);
  assert.match(preload, /trustedHosts = new Set\(\["localhost"\]\)/);
  assert.doesNotMatch(preload, /vivid-cinema\.web\.app/, "desktop update UI must not trust Firebase Hosting");
  assert.match(preload, /trustedHosts/);
  assert.match(preload, /hardwareConcurrency/);
  assert.match(preload, /vivid-performance-legacy/);
  assert.match(preload, /vivid-performance\.css/);
  assert.ok(fs.existsSync(path.join(root, "styles", "vivid-performance.css")));
  assert.doesNotMatch(preload, /netlify/i, "desktop update UI must not depend on the retired host");
  assert.doesNotMatch(main, /netlify/i, "desktop runtime must not depend on the retired host");
  assert.doesNotMatch(redirect, /netlify/i, "native redirect must use the current primary host");
  assert.match(preload, /Restart & install/);
  assert.match(preload, /vivid-update-status/);
  assert.ok(fs.existsSync(path.join(root, "styles", "vivid-desktop-update.css")));
  const offlineRenderer = fs.readFileSync(path.join(root, "scripts", "downloads", "desktop-offline.js"), "utf8");
  const downloadsPage = fs.readFileSync(path.join(root, "my-downloads.html"), "utf8");
});

test("Windows workflow validates upgrade branches and gates release publication", () => {
  const file = path.join(root, ".github", "workflows", "windows-desktop.yml");
  assert.ok(fs.existsSync(file));
  const workflow = fs.readFileSync(file, "utf8");
  assert.match(workflow, /workflow_dispatch/);
  assert.ok(workflow.includes("actions/checkout@v7"));
  assert.ok(workflow.includes("actions/setup-node@v7"));
  assert.ok(workflow.includes("actions/upload-artifact@v7"));
  assert.equal(workflow.includes("actions/checkout@v4"), false);
  assert.equal(workflow.includes("actions/setup-node@v4"), false);
  assert.equal(workflow.includes("actions/upload-artifact@v4"), false);
  assert.match(workflow, /npm --ignore-scripts run desktop:dist/);
  assert.match(workflow, /gh release upload \$tag \$releaseFiles --clobber/);
  const offlineDownloads = fs.readFileSync(path.join(root, "scripts", "downloads", "desktop-offline.js"), "utf8");
  assert.match(offlineDownloads, /query\+" 480p"/);
  assert.match(offlineDownloads, /query\+" 720p"/);
  assert.match(offlineDownloads, /Results sorted by smallest file size first/);
  assert.match(offlineDownloads, /sizeBytes\(a\.size\)-sizeBytes\(b\.size\)/);
  assert.match(workflow, /Run full application regression suite[\s\S]*?npm test/);
  assert.ok(workflow.indexOf("Build and stage Windows x64 download engines") < workflow.indexOf("Verify native player inside the unpacked Windows application"));
  assert.match(workflow, /GH_TOKEN:.*secrets\.GITHUB_TOKEN/);
  assert.match(workflow, /contents: write/);
  assert.match(workflow, /Decide whether this push publishes a release/);
  assert.match(workflow, /Ensure matching release tag exists before publishing/);
  assert.match(workflow, /git merge-base --is-ancestor/);
  assert.match(workflow, /gh release view \$tag --json isDraft -q \.isDraft/);
  assert.match(workflow, /All required Windows release assets already exist in the draft/);
  assert.match(workflow, /steps\.build-release\.outputs\.built == 'true'/);
  assert.match(workflow, /Create or reuse draft release for electron-builder/);
  assert.ok(workflow.indexOf("Ensure matching release tag exists before publishing") < workflow.indexOf("Create or reuse draft release for electron-builder"));
  assert.ok(workflow.indexOf("Create or reuse draft release for electron-builder") < workflow.indexOf("Build auto-updatable Windows release files"));
  assert.ok(workflow.indexOf("Build auto-updatable Windows release files") < workflow.indexOf("Verify updater metadata was generated"));
  assert.doesNotMatch(workflow, /Wait for Android APK in draft release/);
  assert.doesNotMatch(workflow, /Vivid-Cinema-Android\.apk/);
  assert.match(workflow, /Android is released separately/);
  assert.match(workflow, /Verify draft release contains all required assets/);
  assert.doesNotMatch(workflow, /WIN_CSC_LINK|WIN_CSC_KEY_PASSWORD|Require Windows code-signing credentials|Verify Windows Authenticode signatures/);
  assert.match(workflow, /if \(!\$release\.isDraft\)/);
  assert.match(workflow, /did not become public after verification/);
  assert.match(workflow, /git tag -a \$tag/);
  assert.ok(workflow.includes('git fetch origin "refs/tags/${tag}:refs/tags/${tag}"'));
  assert.match(workflow, /git push origin "refs\/tags\/\$tag"/);
  assert.match(workflow, /Verify updater metadata was generated/);
  assert.match(workflow, /Build auto-updatable Windows release files/);
  assert.match(workflow, /Verify desktop runtime lockfile is synchronized/);
  assert.match(workflow, /working-directory: desktop/);
  assert.match(workflow, /npm ci --omit=dev --no-audit --no-fund/);
  assert.doesNotMatch(workflow, /Commit regenerated desktop runtime lockfile/);
  assert.match(workflow, /gh release create/);
  assert.match(workflow, /--draft/);
  assert.match(workflow, /Publish verified Windows release/);
  assert.ok(workflow.includes("gh release edit $tag --draft=false"));
  assert.match(workflow, /--verify-tag/);
  assert.match(workflow, /gh release view \$tag --json isDraft,assets/);
  assert.match(workflow, /Vivid-Cinema-Setup-\$version\.exe\.blockmap/);
  assert.match(workflow, /latest\.yml/);
  assert.match(workflow, /workflow_dispatch/);
  assert.doesNotMatch(workflow, /pull_request/);
  assert.match(workflow, /if: github\.ref == 'refs\/heads\/main' \|\| \(github\.event_name == 'workflow_dispatch' && inputs\.run_windows_package == true\)/);
  assert.match(workflow, /windows-latest/);
  assert.match(workflow, /run: npm run desktop:dist/);
  assert.match(workflow, /Vivid-Cinema-Setup/);
  assert.match(workflow, /Vivid-Cinema-Portable/);
  assert.match(workflow, /Vivid-Cinema-Portable-\$version\.exe/);
});


test("native dropdown options keep readable contrast in Windows Chromium", () => {
  const css = fs.readFileSync(path.join(root, "styles", "vivid-audit-fixes.css"), "utf8");
  assert.ok(css.includes("select option,"));
  assert.ok(css.includes("background-color:#111318;color:#f4f2ed"));
  assert.ok(css.includes('html[data-vivid-theme="light"] select option,'));
  assert.ok(css.includes("background-color:#fff;color:#111216"));
  assert.ok(css.includes("select{color-scheme:dark}"));
  assert.ok(css.includes('html[data-vivid-theme="light"] select{color-scheme:light}'));
});


test("Windows desktop recovers from failed later-page navigation instead of leaving a black screen", () => {
  const main = fs.readFileSync(path.join(root, "desktop", "main.cjs"), "utf8");
  assert.match(main, /RECOVERY_HTML/);
  assert.match(main, /RECOVERY_URL/);
  assert.match(main, /navigationRecoveryInProgress/);
  assert.match(main, /recoverAppNavigation/);
  assert.match(main, /showAppRecoveryPage/);
  assert.match(main, /renderer process exited/);
  assert.match(main, /render-process-gone/);
  assert.match(main, /app page navigation failed; retrying its existing origin/);
  assert.match(main, /!hostedAppLoaded/);
  assert.match(main, /https:\/\/vivid-cinema\.pages\.dev\/home\.html/);
  assert.match(main, /Try offline copy/);
  assert.match(main, /localOrigin \+ "\/home\.html"/);
});

test("desktop download runtime dependencies are isolated and installed before launch or packaging", () => {
  const runtime = JSON.parse(fs.readFileSync(path.join(root, "desktop", "package.json"), "utf8"));
  const runtimeLock = JSON.parse(fs.readFileSync(path.join(root, "desktop", "package-lock.json"), "utf8"));
  assert.equal(runtime.dependencies.webtorrent, "1.9.7");
  assert.equal(runtime.dependencies["torrent-search-api"], "2.1.4");
  assert.equal(runtimeLock.name, runtime.name);
  assert.equal(runtimeLock.version, runtime.version);
  assert.deepEqual(runtimeLock.packages[""].dependencies, runtime.dependencies);
  assert.equal(runtimeLock.packages[""].devDependencies, undefined);
  assert.equal(pkg.scripts["predesktop:start"], undefined);
  assert.equal(pkg.scripts["predesktop:dist"], undefined);
  assert.ok(pkg.build.files.includes("desktop/node_modules/**"));
});

test("legacy desktop profile removes continuous decorative work", () => {
  const atmosphere = fs.readFileSync(path.join(root, "scripts", "atmosphere.js"), "utf8");
  const homeBreathe = fs.readFileSync(path.join(root, "scripts", "home-breathe.js"), "utf8");
  const hero = fs.readFileSync(path.join(root, "scripts", "tflix-hero.js"), "utf8");
  assert.match(atmosphere, /legacyPerformance/);
  assert.match(atmosphere, /requestAnimationFrame\(update\)/);
  assert.match(atmosphere, /if\(!legacyPerformance\s*&&\s*!reduceMotion/);
  assert.match(atmosphere, /legacyPerformance \|\| reduceMotion/);
  assert.match(homeBreathe, /legacyPerformance \|\| reduceMotion \|\| !art \|\| !artVisible \|\| document\.hidden/);
  assert.match(hero, /if \(legacyPerformance\)/);
  assert.match(hero, /setTimeout\(advanceHero, NO_TRAILER_HOLD_MS\)/);
});


test("Vivid offline movie playback uses the embedded MPV surface instead of Chromium video", () => {
  const player = fs.readFileSync(path.join(root, "scripts", "downloads", "desktop-offline.js"), "utf8");
  const page = fs.readFileSync(path.join(root, "my-downloads.html"), "utf8");
  const styles = fs.readFileSync(path.join(root, "styles", "my-downloads.css"), "utf8");
  const mpv = fs.readFileSync(path.join(root, "desktop", "mpv-player-prototype.cjs"), "utf8");
  const main = fs.readFileSync(path.join(root, "desktop", "main.cjs"), "utf8");
  assert.match(page, /id="offline-player-surface"/);
  assert.match(page, /<video id="offline-player"[^>]*hidden/);
  assert.match(player, /engine\.openNativePlayerDownload\(job\.id,fileIndex,getNativePlayerBounds\(\)\)/);
  assert.match(player, /engine\.openNativePlayerLocal\(getNativePlayerBounds\(\)\)/);
  assert.match(mpv, /--osc=yes/);
  assert.match(mpv, /--wid=/);
  assert.match(main, /audio-track/);
  assert.match(main, /subtitle-track/);
  assert.match(styles, /#offline-custom-controls[\s\S]*display:none!important/);
  assert.doesNotMatch(player, /createTranscodePlayer|startCompatibilityPlayback/);
});
test("Ultra Player adds explicit resume choices, safe series-next matching and cinema auto-hide", () => {
  const player = fs.readFileSync(path.join(root, "scripts", "downloads", "desktop-offline.js"), "utf8");
  const page = fs.readFileSync(path.join(root, "my-downloads.html"), "utf8");
  const styles = fs.readFileSync(path.join(root, "styles", "my-downloads.css"), "utf8");
  assert.match(page, /offline-resume-continue/);
  assert.match(page, /offline-resume-restart/);
  assert.match(page, /offline-next-episode/);
  assert.match(player, /getPlaybackPosition\(jobId,fileIndex\)/);
  const resumePromptPosition = player.indexOf('byId("offline-resume-prompt").hidden=false;', player.indexOf("function showResumePrompt"));
  const pauseForResumePrompt = player.indexOf("player.pause();", player.indexOf("function showResumePrompt"));
  assert.match(player, /pendingResumePosition/);
  assert.ok(resumePromptPosition >= 0 && pauseForResumePrompt > resumePromptPosition, "show resume prompt before pausing so the old saved position is not overwritten");
  assert.match(player, /Continue from /);
  assert.match(player, /clearPlaybackPosition/);
  assert.match(player, /function findNextEpisode\(job\)/);
  assert.match(player, /nextEpisode===episode\+1/);
  assert.match(player, /setTimeout\(\(\)=>\{/);
  assert.match(player, /controls-hidden/);
  assert.match(styles, /offline-player-section:fullscreen/);
  assert.match(styles, /controls-hidden \.offline-custom-controls/);
});


test("Ultra Player subtitle sync applies offsets from original cue timings", () => {
  const player = fs.readFileSync(path.join(root, "scripts", "downloads", "desktop-offline.js"), "utf8");
  const page = fs.readFileSync(path.join(root, "my-downloads.html"), "utf8");
  assert.match(page, /offline-subtitle-offset/);
  assert.match(player, /function applySubtitleOffset\(\)/);
  assert.match(player, /cue\.startTime=Math\.max\(0,base\.start\+offset\)/);
  assert.match(player, /cue\.endTime=Math\.max\(cue\.startTime\+0\.001,base\.end\+offset\)/);
  assert.match(player, /renderExternalSubtitle\(\)/);
});


test("Ultra Player exposes embedded and external subtitle track selection", () => {
  const player = fs.readFileSync(path.join(root, "scripts", "downloads", "desktop-offline.js"), "utf8");
  const page = fs.readFileSync(path.join(root, "my-downloads.html"), "utf8");
  assert.match(page, /offline-subtitle-track/);
  assert.match(player, /function refreshSubtitleTracks\(\)/);
  assert.match(player, /player\.textTracks/);
  assert.match(player, /tracks\[index\]\.mode=selected>=0&&index===selected\?"showing":"disabled"/);
});


test("Ultra Player shows seek feedback and uses precise keyboard seeking without page scrolling", () => {
  const player = fs.readFileSync(path.join(root, "scripts", "downloads", "desktop-offline.js"), "utf8");
  const page = fs.readFileSync(path.join(root, "my-downloads.html"), "utf8");
  const styles = fs.readFileSync(path.join(root, "styles", "my-downloads.css"), "utf8");
  assert.match(page, /offline-seek-feedback/);
  assert.match(player, /feedback\.textContent=seconds<0\?"−10 seconds":"\+10 seconds"/);
  assert.match(player, /event\.preventDefault\(\);seekBy\(event\.shiftKey\?30:5\)/);
  assert.match(player, /event\.preventDefault\(\);seekBy\(event\.shiftKey\?-30:-5\)/);
  assert.match(styles, /@keyframes offline-seek-back/);
  assert.match(styles, /@keyframes offline-seek-forward/);
});


test("Windows Offline Library Stage 3 keeps download controls while grouping titles and simplifying statuses", () => {
  const page = fs.readFileSync(path.join(root, "my-downloads.html"), "utf8");
  const library = fs.readFileSync(path.join(root, "scripts", "downloads", "desktop-offline.js"), "utf8");
  const styles = fs.readFileSync(path.join(root, "styles", "my-downloads.css"), "utf8");
  assert.match(page, /id="offline-library-tools"/);
  assert.match(page, /id="offline-library-tools"[^>]*hidden/);
  assert.match(page, /offline-library-count" hidden/);
  assert.match(library, /byId\("offline-library-tools"\)\.hidden=false/);
  assert.match(library, /byId\("offline-library-count"\)\.hidden=false/);
  assert.match(library, /vivid-desktop-offline-library/);
  assert.match(library, /offline-list-title"\)\.textContent="Your library"/);
  assert.match(styles, /body\.vivid-desktop-offline-library \.offline-progress/);
  assert.match(styles, /body\.vivid-desktop-offline-library \.offline-job-actions button/);
  assert.match(styles, /\.offline-progress\{height:4px/);
  assert.match(styles, /body\.vivid-desktop-offline-library \.offline-progress\{width:100%/);
  for (const filter of ["all", "downloading", "saved", "series", "attention"]) {
    assert.match(page, new RegExp('data-library-filter="' + filter + '"'));
  }
  assert.match(library, /function matchesLibrary\(job\)/);
  assert.match(library, /function episodeMarkup\(job\)/);
  assert.match(library, /function actionMarkup\(job\)/);
  assert.match(library, /data-action="pause"/);
  assert.match(library, /data-action="resume"/);
  assert.match(library, /data-action="cancel"/);
  assert.match(library, /data-action="play"/);
  assert.match(library, /data-action="play-file"/);
  assert.match(library, /image\.tmdb\.org\/t\/p\/w342/);
  assert.match(library, /async function hydratePosterArtwork\(\)/);
  assert.match(library, /tmdbApi\.tvDetailsBasic\(media\.id\)/);
  assert.match(library, /tmdbApi\.movieDetailsBasic\(media\.id\)/);
  assert.match(library, /candidateMedia\.poster_path=poster/);
  assert.match(library, /return "Downloading"/);
  assert.doesNotMatch(library, /job\.phase \|\| "Connecting to peers"/);
  assert.match(library, /poster\.split\("\/"\)\.includes\("\.\."\)/);
  assert.doesNotMatch(library, /discoveryDetail|lastNoPeerSource|trackerAnnounces/);
  assert.match(styles, /offline-library-tools\[hidden\].*display:none!important/);
  assert.match(styles, /offline-series-card/);
  assert.match(styles, /offline-media-card/);
  assert.match(styles, /prefers-reduced-motion/);
});


test("Windows desktop navigation keeps Home Search visible and restores previous-page Back", () => {
  const shell = fs.readFileSync(path.join(root, "scripts", "app-shell.js"), "utf8");
  const home = fs.readFileSync(path.join(root, "home.html"), "utf8");
  const searchPage = fs.readFileSync(path.join(root, "search.html"), "utf8");
  const liquidGlass = fs.readFileSync(path.join(root, "styles", "vivid-liquid-glass.css"), "utf8");

  // Home's shared header is rebuilt at startup. The Windows branch must use
  // the dedicated Search page route, not the website-only in-page dialog.
  assert.ok(shell.includes('search.href = "search.html"'));
  assert.match(shell, /search\.href = "search\.html"/);
  assert.ok(fs.existsSync(path.join(root, "search.html")), "the dedicated Vivid Search page must ship in the Windows app");
  assert.ok(fs.existsSync(path.join(root, "scripts", "search-page.js")), "the Vivid Search page runtime must ship in the Windows app");
  assert.ok(pkg.build.files.includes("**/*"), "the Windows package must include the Search page and its runtime");
  const serviceWorker = fs.readFileSync(path.join(root, "service-worker.js"), "utf8");
  assert.ok(serviceWorker.includes("./search.html"), "the Search page must be available in the offline app shell");
  assert.ok(serviceWorker.includes("./scripts/search-page.js"), "the Search page runtime must be precached");
  assert.match(shell, /function buildPrimaryLinks\(page\)/);
  assert.match(shell, /vivid-windows-desktop/);
  assert.match(home, /data-search-trigger/);
  assert.match(searchPage, /id="search-page-input"/);
  assert.match(searchPage, /scripts\/search-page\.js/);
  assert.match(liquidGlass, /body\.vivid-windows-desktop \.vivid-topbar \.vivid-navlinks > a\[href="search\.html"\]/);
  const desktopStyles = fs.readFileSync(path.join(root, "styles", "vivid-desktop.css"), "utf8");
  assert.doesNotMatch(desktopStyles, /\.vivid-search-trigger[\s\S]{0,180}display\s*:\s*none\s*!important/);
  assert.match(home, /vivid-liquid-glass\.css\?v=lg6/);

  // Every Windows content page gets a Back control; Home gets one only when
  // it was reached from another internal page. Direct entry remains sensible.
  assert.match(shell, /  assert.match(shell, /function pushNavigationRoute\(route\)/);
  assert.match(shell, /function previousVividRoute\(\)/);
  assert.match(shell, /function navigateToPreviousVividPage\(event\)/);
  assert.match(shell, /history\.back\(\)/);
});


test("Vivid Native Player is integrated, packaged and isolated behind trusted IPC", () => {
  const main = fs.readFileSync(path.join(root, "desktop", "main.cjs"), "utf8");
  const preload = fs.readFileSync(path.join(root, "desktop", "preload.cjs"), "utf8");
  const page = fs.readFileSync(path.join(root, "my-downloads.html"), "utf8");
  const renderer = fs.readFileSync(path.join(root, "scripts", "downloads", "desktop-offline.js"), "utf8");
  const player = fs.readFileSync(path.join(root, "desktop", "mpv-player-prototype.cjs"), "utf8");
  const buildPlayer = fs.readFileSync(path.join(root, "automation", "build-windows-native-player.ps1"), "utf8");
  const verifyPlayerPackage = fs.readFileSync(path.join(root, "automation", "verify-windows-native-player-package.ps1"), "utf8");
  const workflow = fs.readFileSync(path.join(root, ".github", "workflows", "windows-desktop.yml"), "utf8");
  assert.match(main, /createMpvPlayerPrototype/);
  const nativeBuild = fs.readFileSync(path.join(root, "automation", "build-windows-native-player.ps1"), "utf8");
  const nativeVerify = fs.readFileSync(path.join(root, "automation", "verify-windows-native-player-package.ps1"), "utf8");
  assert.match(nativeBuild, /player\/lua\/osc\.lua/);
  assert.match(nativeBuild, /Join-Path \$resourceRoot "scripts"/);
  assert.match(nativeBuild, /osc\.lua/);
  assert.match(nativeVerify, /scripts\\osc\.lua/);

  assert.match(main, /vivid-native-player-open-download/);
  assert.match(main, /vivid-native-player-open-local/);
  assert.match(main, /vivid-native-player-command/);
  assert.match(main, /createNativePlayerHost/);
  assert.match(main, /getNativeWindowHandle/);
  assert.match(main, /vivid-native-player-bounds/);
  assert.match(main, /isTrustedDownloadSender\(event\)/);
  assert.match(main, /nativePlayerExecutablePath/);
  assert.match(main, /setPlaybackPosition\(current\.jobId/);
  assert.match(main, /stopNativePlayer\(\)/);
  assert.match(main, /hostWindow\.hide\(\)/);
  assert.match(main, /hostWindow\.destroy\(\)/);
  const stopStart = main.indexOf("async function stopNativePlayer()");
  const stopEnd = main.indexOf("\nfunction resolveNativePlayerScreenBoundsForWindow", stopStart);
  const stopBody = main.slice(stopStart, stopEnd);
  assert.ok(stopStart >= 0 && stopEnd > stopStart, "native player shutdown function must be present");
  assert.doesNotMatch(stopBody, /hostWindow\.close\(\)/, "explicit MPV shutdown must destroy, not close, the embedded host");
  assert.match(preload, /openNativePlayerDownload/);
  assert.match(preload, /openNativePlayerLocal/);
  assert.match(preload, /nativePlayerCommand/);
  assert.match(preload, /onNativePlayerState/);
  assert.match(page, /id="offline-player-surface"/);
  assert.match(main, /createNativePlayerHost/);
  assert.match(main, /getNativeWindowHandle/);
  assert.match(preload, /updateNativePlayerBounds/);
  assert.match(renderer, /openNativePlayerDownload/);
  assert.match(renderer, /isTitleAllowed/);
  assert.match(renderer, /offline-player-surface/);
  assert.match(renderer, /engine\.openNativePlayerDownload\(job\.id,fileIndex,getNativePlayerBounds\(\)\)/);
  assert.doesNotMatch(renderer, /startCompatibilityPlayback|openDownloadTranscode/);
  assert.match(renderer, /onNativePlayerState/);
  assert.match(player, /--input-ipc-server=/);
  assert.match(player, /"--idle=once"/, "MPV must establish IPC before opening a selected media file");
  assert.match(player, /const loadfileArgs = Number\(startAt\) > 0/);
  assert.match(player, /\[media, "replace", -1, \{ start: String\(Number\(startAt\)\) \}\]/);
  assert.match(player, /request\("loadfile", loadfileArgs\)/);
  assert.match(player, /MPV output:/, "startup errors must retain MPV diagnostics instead of hiding the exit reason");
  assert.match(player, /--hwdec=/);
  assert.match(player, /--wid=/);
  assert.match(player, /MPV must be attached to a Vivid host window/);
  assert.match(player, /--osc=yes/);
  assert.match(player, /observe_property/);
  assert.match(player, /getTracks/);
  assert.match(buildPlayer, /0cccb9d22b802d041d32c5d607d8ba8096c7275c114ed3403340359099373166/);
  assert.match(buildPlayer, /mpv-x86_64-20261209-git-afd386480c/);
  assert.match(buildPlayer, /vulkan-1\.dll/);
  assert.match(verifyPlayerPackage, /vulkan-1\.dll/);
  assert.match(workflow, /Build and stage native mpv Windows player/);
  assert.match(workflow, /Verify native player inside the unpacked Windows application/);
  const normalizedPackageVerifier = verifyPlayerPackage.replace(/\\/g, "/");
  assert.ok(normalizedPackageVerifier.includes("dist-desktop/win-unpacked"), "the verifier must inspect the unpacked Windows app");
  assert.ok(normalizedPackageVerifier.includes("resources/native-player") && normalizedPackageVerifier.includes('"mpv.exe"'), "the verifier must check the packaged native player path and executable");
  assert.match(verifyPlayerPackage, /mpv --version|\$mpv --version/);
  assert.match(verifyPlayerPackage, /vulkan-1\.dll/);
  assert.deepEqual(pkg.build.extraResources, [
    { from: "resources/download-engines", to: "download-engines", filter: ["**/*"] },
    { from: "resources/native-player", to: "native-player", filter: ["**/*"] }
  ]);
});

test("Windows runtime is current, hardened, and the offline shell cache is invalidated", () => {
  assert.equal(pkg.devDependencies.electron, "45.7.0");
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(pkg.build.electronFuses, {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    loadBrowserProcessSpecificV8Snapshot: false,
    grantFileProtocolExtraPrivileges: false
  });
  assert.equal(pkg.dependencies["electron-updater"], undefined);
  assert.equal(pkg.build.compression, "maximum", "Windows artifacts should use maximum supported compression");
  const preload = fs.readFileSync(path.join(root, "desktop", "preload.cjs"), "utf8");
  assert.doesNotMatch(preload, /\bBuffer\b|\bsetImmediate\b|\bclearImmediate\b|require\(["'](?:events|timers|url)["']\)/);
  const serviceWorker = fs.readFileSync(path.join(root, "service-worker.js"), "utf8");
  assert.match(serviceWorker, /CACHE_NAME = "vivid-cinema-shell-v\d+"/);
  assert.ok(serviceWorker.includes("./scripts/downloads/desktop-offline.js?windows-mpv-embedded-v2"));
  const offlineRenderer = fs.readFileSync(path.join(root, "scripts", "downloads", "desktop-offline.js"), "utf8");
  const myDownloads = fs.readFileSync(path.join(root, "scripts", "my-downloads.js"), "utf8");
  assert.ok(myDownloads.includes('import("./downloads/desktop-offline.js?windows-mpv-embedded-v2")'));
});

test("Windows desktop keeps MPV as the only offline movie player", () => {
  const preload = fs.readFileSync(path.join(root, "desktop", "preload.cjs"), "utf8");
  const offline = fs.readFileSync(path.join(root, "scripts", "downloads", "desktop-offline.js"), "utf8");
  const page = fs.readFileSync(path.join(root, "my-downloads.html"), "utf8");
  assert.ok(preload.includes("vivid-desktop-app"));
  assert.ok(preload.includes("overflow-y: auto !important"));
  assert.ok(preload.includes("touch-action: pan-x pan-y !important"));
  assert.ok(preload.includes("not(.vivid-search-open)"));
  assert.ok(preload.includes("position: static !important"));
  assert.match(page, /id="offline-player-surface"/);
  assert.match(offline, /engine\.openNativePlayerDownload\(job\.id,fileIndex,getNativePlayerBounds\(\)\)/);
  assert.match(offline, /engine\.openNativePlayerLocal\(getNativePlayerBounds\(\)\)/);
  assert.doesNotMatch(offline, /startCompatibilityPlayback|createTranscodePlayer|openDownloadTranscode/);
  assert.doesNotMatch(offline, /player\.src=mediaUrl/);
});


test("Windows app packages and activates the complete merged Vivid redesign", () => {
  const main = fs.readFileSync(path.join(root, "desktop", "main.cjs"), "utf8");
  const preload = fs.readFileSync(path.join(root, "desktop", "preload.cjs"), "utf8");
  const shell = fs.readFileSync(path.join(root, "scripts", "app-shell.js"), "utf8");
  const home = fs.readFileSync(path.join(root, "home.html"), "utf8");
  const sidebar = fs.readFileSync(path.join(root, "styles", "vivid-reference-sidebar.css"), "utf8");
  const referenceHome = fs.readFileSync(path.join(root, "styles", "vivid-reference-home.css"), "utf8");

  // Electron serves the repository's bundled pages locally. The redesign is
  // not fetched from the website and is not a separate, drifting UI copy.
  assert.match(main, /app\.getAppPath\(\)/);
  assert.match(main, /loadURL\(localOrigin \+ "\/home\.html"\)/);
  assert.doesNotMatch(main, /win\.loadURL\(HOSTED_APP_URL\)/);
  assert.match(pkg.build.files.join("\n"), /\*\*\/\*/);
  for (const excluded of ["!home.html", "!styles/**", "!scripts/**", "!my-downloads.html", "!awards.html", "!celebrities.html"]) {
    assert.ok(!pkg.build.files.includes(excluded), "Windows package must include " + excluded.slice(1));
  }

  // The Windows preload bridge activates the native desktop variant while
  // keeping the same cross-page shell and latest reference navigation.
  assert.match(preload, /if \(location\.hostname === "localhost"\)/);
  assert.match(preload, /available: true/);
  assert.match(shell, /window\.vividDownloads\?\.available === true/);
  assert.match(shell, /classList\.add\("vivid-windows-desktop"\)/);
  assert.match(shell, /vivid-reference-sidebar\.css\?v=reference-sidebar-1/);
  assert.match(shell, /vivid-reference-home\.css\?v=reference-home-3/);
  assert.match(sidebar, /--vivid-sidebar-width: 232px/);
  assert.match(sidebar, /width: 232px/);
  assert.match(referenceHome, /body\.vivid-cinema-home\.vivid-sidebar-layout/);

  // Every new redesign destination is a real bundled route, not a dead tab.
  for (const page of ["awards.html", "celebrities.html", "discover.html", "search.html", "library.html", "title.html", "watch.html", "my-downloads.html"]) {
    assert.ok(fs.existsSync(path.join(root, page)), "Windows bundle route exists: " + page);
  }
  assert.match(shell, /awards\.html/);
  assert.match(shell, /celebrities\.html/);
  assert.match(shell, /navLink\("my-downloads\.html", "bi-cloud-download", "Offline"/);
  const mobileNavigation = shell.slice(shell.indexOf("function syncMobileNavigation"), shell.indexOf("function syncNavigation"));
  assert.doesNotMatch(mobileNavigation, /my-downloads\.html/, "the Windows-only Offline destination must not leak into mobile navigation");

  // Website redesign work must not displace the Windows-native feature bridge.
  assert.match(preload, /openNativePlayerDownload/);
  assert.match(preload, /openNativePlayerLocal/);
  assert.match(preload, /vivid-download-search/);
  assert.match(preload, /vivid-download-start/);
  assert.match(home, /scripts\/app-shell\.js\?v=nav-fix-1/);
});
