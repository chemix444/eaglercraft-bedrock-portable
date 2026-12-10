'use strict';

const {
  app,
  BrowserWindow,
  Menu,
  powerSaveBlocker,
  session,
  shell
} = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ElectronBlocker, Request: AdblockRequest } = require('@ghostery/adblocker-electron');

// ---------------------------------------------------------------------------
// CLI flags
// ---------------------------------------------------------------------------
const args = process.argv.slice(1);
const isSmokeTest = args.includes('--smoke-test');
const isLaunchTest = args.includes('--launch-test');
const isTestRun = isSmokeTest || isLaunchTest;
const isMenuMode = args.includes('--menu');
const isUncapFps = args.includes('--uncap-fps');
const isStartFullscreen = args.includes('--fullscreen');
const isNoAdblock = args.includes('--no-adblock');
const angleArg = args.find((a) => a.startsWith('--angle='));
const angleBackend = angleArg ? angleArg.slice('--angle='.length).trim() || 'd3d11' : 'd3d11';

const PLAY_URL = isMenuMode
  ? 'https://eaglercraft.com/play?version=bedrock'
  : 'https://eaglercraft.com/play?version=bedrock&launch=1';

const ICON_PATH = path.resolve(__dirname, '..', 'assets', 'icon.png');

// ---------------------------------------------------------------------------
// Portable userData / sessionData path (MUST run before app.whenReady)
// ---------------------------------------------------------------------------
function resolvePortableDataDir() {
  const baseDir = app.isPackaged ? path.dirname(process.execPath) : path.resolve(__dirname, '..');
  const candidate = path.join(baseDir, 'EaglercraftData');
  try {
    fs.mkdirSync(candidate, { recursive: true });
    const probe = path.join(candidate, `.write-test-${process.pid}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return candidate;
  } catch {
    const fallback = path.join(app.getPath('appData'), 'EaglercraftBedrockPortable');
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

const userDataDir = resolvePortableDataDir();
app.setPath('userData', userDataDir);
app.setPath('sessionData', userDataDir);

// ---------------------------------------------------------------------------
// Single instance lock (skip in test modes)
// ---------------------------------------------------------------------------
let mainWindow = null;
let powerSaveId = null;

if (!isTestRun) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    process.exit(0);
  }
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

// ---------------------------------------------------------------------------
// Performance, GPU, Memory & WASM switches (MUST run before app.whenReady)
// ---------------------------------------------------------------------------
const totalRamMB = Math.floor(os.totalmem() / (1024 * 1024));
const v8MaxMB = Math.min(2048, Math.max(1024, Math.floor(totalRamMB * 0.25)));

app.commandLine.appendSwitch('js-flags', `--max-old-space-size=${v8MaxMB}`);
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-accelerated-2d-canvas');
app.commandLine.appendSwitch('enable-webgl');
app.commandLine.appendSwitch('force_high_performance_gpu');
app.commandLine.appendSwitch('use-angle', angleBackend);
app.commandLine.appendSwitch(
  'enable-features',
  'SharedArrayBuffer,WebAssemblyJSPromiseIntegration,CanvasOopRasterization'
);
app.commandLine.appendSwitch('disk-cache-size', String(256 * 1024 * 1024));
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

if (isUncapFps) {
  app.commandLine.appendSwitch('disable-gpu-vsync');
  app.commandLine.appendSwitch('disable-frame-rate-limit');
}

// ---------------------------------------------------------------------------
// Clean Desktop Chrome User-Agent & Client Hints
// ---------------------------------------------------------------------------
const CHROME_VERSION = process.versions.chrome || '138.0.0.0';
const CHROME_MAJOR = CHROME_VERSION.split('.')[0];
const CLEAN_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_VERSION} Safari/537.36`;

app.userAgentFallback = CLEAN_UA;

// ---------------------------------------------------------------------------
// Trusted domain & sign-in block helpers
// ---------------------------------------------------------------------------
function getHostname(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return '';
  try {
    const u = new URL(urlStr);
    if (u.hostname) return u.hostname.toLowerCase();
    if (u.protocol === 'blob:' && u.origin && u.origin !== 'null') {
      return new URL(u.origin).hostname.toLowerCase();
    }
    return '';
  } catch {
    return '';
  }
}

function matchesDomain(host, base) {
  return host === base || host.endsWith('.' + base);
}

function isGameDomain(urlStr) {
  const host = getHostname(urlStr);
  if (!host) return false;
  return (
    matchesDomain(host, 'eaglercraft.com') ||
    matchesDomain(host, 'eaglercraft.net') ||
    matchesDomain(host, 'eaglercraft.org')
  );
}

const MS_AUTH_DOMAINS = [
  'microsoft.com',
  'live.com',
  'microsoftonline.com',
  'xbox.com',
  'xboxlive.com',
  'msauth.net',
  'msftauth.net',
  'msauthimages.net',
  'msftauthimages.net',
  'aka.ms',
  'minecraft.net',
  'minecraftservices.com'
];

function isMicrosoftAuthDomain(urlStr) {
  const host = getHostname(urlStr);
  if (!host) return false;
  return MS_AUTH_DOMAINS.some((d) => matchesDomain(host, d));
}

function isSignInUrl(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return false;
  try {
    const u = new URL(urlStr);
    if (!matchesDomain(u.hostname.toLowerCase(), 'eaglercraft.com')) return false;
    return /^(\/[a-z]{2}(-[A-Z]{2})?)?\/(login|api\/auth)(\/|$)/i.test(u.pathname);
  } catch {
    return false;
  }
}

function isPlayPageUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    if (!matchesDomain(u.hostname.toLowerCase(), 'eaglercraft.com')) return false;
    return /^(\/[a-z]{2}(-[A-Z]{2})?)?\/play\/?$/i.test(u.pathname);
  } catch {
    return false;
  }
}

function getAppMemorySummary() {
  const metrics = app.getAppMetrics();
  let totalWorkingSetKB = 0;
  let totalPrivateKB = 0;
  const byType = {};
  for (const m of metrics) {
    const ws = m && m.memory && typeof m.memory.workingSetSize === 'number' ? m.memory.workingSetSize : 0;
    const priv = m && m.memory && typeof m.memory.privateBytes === 'number' ? m.memory.privateBytes : 0;
    totalWorkingSetKB += ws;
    totalPrivateKB += priv;
    const t = (m && m.type) || 'Unknown';
    byType[t] = (byType[t] || 0) + Math.round(ws / 1024);
  }
  return {
    processCount: metrics.length,
    totalWorkingSetMB: Math.round(totalWorkingSetKB / 1024),
    totalPrivateMB: Math.round(totalPrivateKB / 1024),
    byTypeMB: byType
  };
}

// ---------------------------------------------------------------------------
// Viewport-fill: keep Bedrock full-viewport inside the Electron window
// ---------------------------------------------------------------------------
let desiredWindowFullscreen = isStartFullscreen && !isTestRun;
let cssInjectedForPage = false;

function injectGamePageCSSOnce(webContents) {
  if (cssInjectedForPage || !webContents || webContents.isDestroyed()) return;
  const currentUrl = webContents.getURL();
  if (!isGameDomain(currentUrl)) return;
  cssInjectedForPage = true;

  const adCss = adBlockEnabled
    ? '[id*="nitro"],[class*="nitro-ad"],[data-nitro-ad],ins.adsbygoogle,[data-ad-slot]{display:none!important;}'
    : '';

  const css = `
    a[href^="/login"],
    a[href*="/api/auth/"] {
      display: none !important;
    }
    ${adCss}
    html[data-eagler-game-active="1"],
    html[data-eagler-game-active="1"] body {
      overflow: hidden !important;
      background: #000 !important;
    }
    html[data-eagler-game-active="1"] header,
    html[data-eagler-game-active="1"] footer {
      display: none !important;
    }
    [data-eagler-viewport-ancestor="1"] {
      transform: none !important;
      filter: none !important;
      backdrop-filter: none !important;
      perspective: none !important;
      contain: none !important;
      overflow: visible !important;
      z-index: auto !important;
    }
    [data-eagler-viewport-fill="1"] {
      position: fixed !important;
      inset: 0 !important;
      top: 0 !important;
      left: 0 !important;
      right: 0 !important;
      bottom: 0 !important;
      width: 100vw !important;
      height: 100vh !important;
      max-width: none !important;
      max-height: none !important;
      margin: 0 !important;
      padding: 0 !important;
      border: 0 !important;
      border-radius: 0 !important;
      z-index: 2147483640 !important;
      background: #000 !important;
    }
    [data-eagler-viewport-fill="1"] > iframe,
    [data-eagler-viewport-fill="1"] > [role="application"] {
      width: 100% !important;
      height: 100% !important;
      border: 0 !important;
    }
  `;

  webContents.insertCSS(css).catch(() => {});
}

function installViewportFillWatcher() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const currentUrl = mainWindow.webContents.getURL();
  if (!isPlayPageUrl(currentUrl)) return;

  const watcherScript = `
    (() => {
      try {
        try {
          window.sessionStorage.setItem('eagler_save_prompt_shown', '1');
        } catch {}

        if (typeof window.__eaglerViewportFillMutations !== 'number') {
          window.__eaglerViewportFillMutations = 0;
        }

        let currentFrame = null;

        const applyViewportFill = () => {
          const frame =
            document.querySelector('iframe[title*="Bedrock" i]') ||
            document.querySelector('iframe[src*="eaglercraft"]') ||
            document.querySelector('[role="application"][aria-label*="Bedrock" i]');

          if (frame) {
            const shell = frame.parentElement || frame;
            if (
              frame === currentFrame &&
              frame.isConnected &&
              shell.getAttribute('data-eagler-viewport-fill') === '1' &&
              document.documentElement.getAttribute('data-eagler-game-active') === '1'
            ) {
              return true;
            }
            currentFrame = frame;
            const prevShell = document.querySelector('[data-eagler-viewport-fill="1"]');
            if (prevShell && prevShell !== shell) {
              prevShell.removeAttribute('data-eagler-viewport-fill');
            }
            shell.setAttribute('data-eagler-viewport-fill', '1');

            document.querySelectorAll('[data-eagler-viewport-ancestor="1"]').forEach((el) => {
              el.removeAttribute('data-eagler-viewport-ancestor');
            });
            let anc = shell.parentElement;
            while (anc && anc !== document.documentElement) {
              anc.setAttribute('data-eagler-viewport-ancestor', '1');
              anc = anc.parentElement;
            }
            document.documentElement.setAttribute('data-eagler-game-active', '1');
            window.__eaglerViewportFillMutations += 1;
            return true;
          }

          if (currentFrame !== null || document.documentElement.hasAttribute('data-eagler-game-active')) {
            currentFrame = null;
            const prevShell = document.querySelector('[data-eagler-viewport-fill="1"]');
            if (prevShell) prevShell.removeAttribute('data-eagler-viewport-fill');
            document.querySelectorAll('[data-eagler-viewport-ancestor="1"]').forEach((el) => {
              el.removeAttribute('data-eagler-viewport-ancestor');
            });
            document.documentElement.removeAttribute('data-eagler-game-active');
            window.__eaglerViewportFillMutations += 1;
          }
          return false;
        };

        if (window.__eaglerViewportFillHooked) {
          applyViewportFill();
          return 'already-hooked';
        }
        window.__eaglerViewportFillHooked = true;

        applyViewportFill();

        let scheduled = false;
        const obs = new MutationObserver(() => {
          if (scheduled) return;
          scheduled = true;
          setTimeout(() => {
            scheduled = false;
            applyViewportFill();
          }, 150);
        });
        obs.observe(document.documentElement, { childList: true, subtree: true });

        return 'hooked';
      } catch (e) {
        return 'error:' + (e && e.message);
      }
    })();
  `;

  mainWindow.webContents.executeJavaScript(watcherScript, false).catch(() => {});
}

// ---------------------------------------------------------------------------
// Game Window Protections: F11 only wrapper key, no browser shortcuts/zoom
// ---------------------------------------------------------------------------
function applyGameWindowProtections(win) {
  if (!win || win.isDestroyed()) return;

  win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});

  win.webContents.on('did-finish-load', () => {
    if (!win.isDestroyed()) {
      win.webContents.setZoomFactor(1);
    }
  });

  win.on('app-command', (event, cmd) => {
    if (
      cmd === 'browser-backward' ||
      cmd === 'browser-forward' ||
      cmd === 'browser-refresh' ||
      cmd === 'browser-home' ||
      cmd === 'browser-stop' ||
      cmd === 'browser-search'
    ) {
      event.preventDefault();
    }
  });

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;

    // F11 is the ONLY wrapper shortcut: toggles Electron window fullscreen
    // while Bedrock stays full-viewport inside the Electron window.
    if (
      input.key === 'F11' &&
      !input.control &&
      !input.alt &&
      !input.meta &&
      !input.shift
    ) {
      event.preventDefault();
      if (mainWindow && !mainWindow.isDestroyed()) {
        desiredWindowFullscreen = !mainWindow.isFullScreen();
        mainWindow.setFullScreen(desiredWindowFullscreen);
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Main Window (starts windowed 1280x720 by default; F11 toggles fullscreen)
// ---------------------------------------------------------------------------
function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 720,
    center: true,
    fullscreen: desiredWindowFullscreen,
    autoHideMenuBar: true,
    backgroundColor: '#0f0f11',
    title: 'Eaglercraft Bedrock',
    icon: ICON_PATH,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      webgl: true,
      spellcheck: false
    }
  });

  Menu.setApplicationMenu(null);

  if (!isTestRun) {
    powerSaveId = powerSaveBlocker.start('prevent-display-sleep');
  }

  mainWindow.once('ready-to-show', () => {
    if (!isSmokeTest && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      if (desiredWindowFullscreen && !mainWindow.isFullScreen()) {
        mainWindow.setFullScreen(true);
      }
    }
  });

  mainWindow.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) {
      cssInjectedForPage = false;
    }
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (isSignInUrl(targetUrl)) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('dom-ready', () => {
    injectGamePageCSSOnce(mainWindow.webContents);
    installViewportFillWatcher();
  });

  mainWindow.webContents.on('did-finish-load', () => {
    injectGamePageCSSOnce(mainWindow.webContents);
    installViewportFillWatcher();
  });

  mainWindow.webContents.on('did-navigate-in-page', (_event, navUrl) => {
    if (isSignInUrl(navUrl)) {
      mainWindow.loadURL('https://eaglercraft.com/play?version=bedrock');
      return;
    }
    injectGamePageCSSOnce(mainWindow.webContents);
    installViewportFillWatcher();
  });

  function attachChildWindowHandlers(childWin, initialUrl) {
    if (!childWin || childWin.isDestroyed()) return;
    const childUrl = initialUrl || childWin.webContents.getURL() || '';

    if (isMicrosoftAuthDomain(childUrl)) {
      childWin.setMenuBarVisibility(false);
    } else {
      applyGameWindowProtections(childWin);
    }

    childWin.webContents.setWindowOpenHandler(createWindowOpenHandler(childWin));
    childWin.webContents.on('did-create-window', (nestedWin, details) => {
      attachChildWindowHandlers(nestedWin, details && details.url);
    });
  }

  function createWindowOpenHandler(parentWin) {
    return (details) => {
      if (isSignInUrl(details.url)) {
        return { action: 'deny' };
      }

      if (isMicrosoftAuthDomain(details.url)) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: parentWin || mainWindow,
            width: 540,
            height: 740,
            center: true,
            fullscreen: false,
            autoHideMenuBar: true,
            backgroundColor: '#0f0f11',
            title: 'Microsoft Sign-In',
            icon: ICON_PATH,
            webPreferences: {
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true
            }
          }
        };
      }

      if (isGameDomain(details.url)) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            autoHideMenuBar: true,
            backgroundColor: '#0f0f11',
            icon: ICON_PATH,
            webPreferences: {
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
              backgroundThrottling: false,
              webgl: true
            }
          }
        };
      }

      shell.openExternal(details.url).catch(() => {});
      return { action: 'deny' };
    };
  }

  applyGameWindowProtections(mainWindow);

  mainWindow.webContents.on('did-create-window', (childWin, details) => {
    attachChildWindowHandlers(childWin, details && details.url);
  });

  mainWindow.webContents.setWindowOpenHandler(createWindowOpenHandler(mainWindow));

  mainWindow.on('closed', () => {
    if (powerSaveId !== null && powerSaveBlocker.isStarted(powerSaveId)) {
      powerSaveBlocker.stop(powerSaveId);
      powerSaveId = null;
    }
    mainWindow = null;
  });

  const startUrl = isSmokeTest ? 'https://eaglercraft.com/play?version=bedrock' : PLAY_URL;
  mainWindow.loadURL(startUrl);
}

// ---------------------------------------------------------------------------
// Ad & Tracker Blocker (@ghostery/adblocker-electron)
// ---------------------------------------------------------------------------
let adBlocker = null;
let adBlockEnabled = !isNoAdblock;
let adBlockBlockedCount = 0;
let adBlockEngineSource = 'uninitialized';
let adBlockError = null;

async function initAdBlocker(targetSession) {
  const cachedPath = path.join(userDataDir, 'adblocker-engine.bin');
  const bundledPath = path.resolve(__dirname, '..', 'assets', 'adblocker-engine.bin');

  try {
    if (fs.existsSync(cachedPath) && fs.statSync(cachedPath).size > 10240) {
      const buf = fs.readFileSync(cachedPath);
      adBlocker = ElectronBlocker.deserialize(new Uint8Array(buf));
      adBlockEngineSource = 'cached';
    } else if (fs.existsSync(bundledPath) && fs.statSync(bundledPath).size > 10240) {
      const buf = fs.readFileSync(bundledPath);
      adBlocker = ElectronBlocker.deserialize(new Uint8Array(buf));
      adBlockEngineSource = 'bundled';
    } else {
      adBlocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch);
      adBlockEngineSource = 'live';
      try {
        fs.writeFileSync(cachedPath, Buffer.from(adBlocker.serialize()));
      } catch {
        // Non-fatal if cache write fails
      }
    }

    // Prevent heavy per-DOM-mutation IPC chatter while gameplay is running
    if (adBlocker.config) {
      adBlocker.config.enableMutationObserver = false;
    }

    const origOnBeforeRequest = adBlocker.onBeforeRequest.bind(adBlocker);
    adBlocker.onBeforeRequest = (details, callback) => {
      const reqUrl = details && details.url ? details.url : '';
      if (
        !reqUrl ||
        reqUrl.startsWith('blob:') ||
        reqUrl.startsWith('data:') ||
        isGameDomain(reqUrl) ||
        isMicrosoftAuthDomain(reqUrl)
      ) {
        callback({});
        return;
      }
      return origOnBeforeRequest(details, (resp) => {
        if (resp && (resp.cancel || resp.redirectURL)) {
          adBlockBlockedCount += 1;
        }
        callback(resp);
      });
    };

    if (adBlockEnabled) {
      adBlocker.enableBlockingInSession(targetSession);
    }

    if (!isTestRun) {
      const shouldRefresh =
        !fs.existsSync(cachedPath) ||
        Date.now() - fs.statSync(cachedPath).mtimeMs > 7 * 24 * 60 * 60 * 1000;
      if (shouldRefresh) {
        setTimeout(() => {
          ElectronBlocker.fromPrebuiltAdsAndTracking(fetch)
            .then((fresh) => {
              fs.writeFileSync(cachedPath, Buffer.from(fresh.serialize()));
            })
            .catch(() => {});
        }, 10000);
      }
    }
  } catch (err) {
    adBlockError = err && err.message ? err.message : String(err);
    adBlockEnabled = false;
  }
}

// ---------------------------------------------------------------------------
// App Ready: Configure Session Headers, Permissions & Launch / Tests
// ---------------------------------------------------------------------------
app.whenReady().then(async () => {
  const defaultSession = session.defaultSession;
  defaultSession.setUserAgent(CLEAN_UA);

  defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders };

    let uaKey = 'User-Agent';
    let chUaKey = null;
    let chFullKey = null;

    for (const k of Object.keys(headers)) {
      const lower = k.toLowerCase();
      if (lower === 'user-agent') uaKey = k;
      else if (lower === 'sec-ch-ua') chUaKey = k;
      else if (lower === 'sec-ch-ua-full-version-list') chFullKey = k;
    }

    headers[uaKey] = CLEAN_UA;

    if (chUaKey) {
      headers[chUaKey] = `"Google Chrome";v="${CHROME_MAJOR}", "Chromium";v="${CHROME_MAJOR}", "Not.A/Brand";v="99"`;
    }
    if (chFullKey) {
      headers[chFullKey] = `"Google Chrome";v="${CHROME_VERSION}", "Chromium";v="${CHROME_VERSION}", "Not.A/Brand";v="99.0.0.0"`;
    }

    callback({ requestHeaders: headers });
  });

  const allowedGamePermissions = new Set([
    'pointerLock',
    'keyboardLock',
    'fullscreen',
    'automatic-fullscreen',
    'screen-wake-lock',
    'system-wake-lock',
    'media',
    'audioCapture',
    'clipboard-read',
    'clipboard-sanitized-write',
    'persistent-storage',
    'storage-access',
    'top-level-storage-access',
    'window-management',
    'midi',
    'speaker-selection',
    'fileSystem'
  ]);

  const allowedMicrosoftAuthPermissions = new Set([
    'clipboard-read',
    'clipboard-sanitized-write',
    'storage-access',
    'top-level-storage-access'
  ]);

  const isTrustedGamePermissionContext = (webContents, requestingOrigin, details, permission) => {
    const explicitUrl =
      requestingOrigin ||
      (details && details.securityOrigin) ||
      (details && details.requestingUrl) ||
      '';

    if (explicitUrl && isMicrosoftAuthDomain(explicitUrl)) {
      return allowedMicrosoftAuthPermissions.has(permission);
    }

    if (!allowedGamePermissions.has(permission)) return false;

    if (explicitUrl) {
      if (isGameDomain(explicitUrl)) {
        return true;
      }
      try {
        const parsed = new URL(explicitUrl);
        if (parsed.hostname) return false;
      } catch {
        // Non-URL / opaque string falls through to opaque check below
      }
    }

    const isOpaqueOrigin =
      !explicitUrl ||
      explicitUrl === 'null' ||
      explicitUrl.startsWith('about:') ||
      explicitUrl.startsWith('blob:');

    if (isOpaqueOrigin) {
      const wcUrl = webContents && !webContents.isDestroyed() ? webContents.getURL() : '';
      const mainUrl = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.getURL() : '';
      return isGameDomain(wcUrl) || isGameDomain(mainUrl);
    }

    return false;
  };

  defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const origin = (details && (details.requestingUrl || details.securityOrigin)) || webContents.getURL();
    return callback(isTrustedGamePermissionContext(webContents, origin, details, permission));
  });

  defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    return isTrustedGamePermissionContext(webContents, requestingOrigin, details, permission);
  });

  const rawGameInputPreload = path.join(__dirname, 'game-input-preload.js');
  const unpackedGameInputPreload = rawGameInputPreload.replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
  const gameInputPreloadPath = fs.existsSync(unpackedGameInputPreload)
    ? unpackedGameInputPreload
    : rawGameInputPreload;

  defaultSession.registerPreloadScript({
    type: 'frame',
    filePath: gameInputPreloadPath
  });

  await initAdBlocker(defaultSession);

  if (isSmokeTest) {
    createMainWindow();
    let finished = false;
    const finishSmoke = async () => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      clearTimeout(settleTimer);
      try {
        const title = mainWindow.webContents.getTitle();
        const url = mainWindow.webContents.getURL();
        const navInfo = await mainWindow.webContents.executeJavaScript(`({
          readyState: document.readyState,
          userAgent: navigator.userAgent,
          deviceMemory: navigator.deviceMemory ?? null,
          hardwareConcurrency: navigator.hardwareConcurrency ?? null,
          crossOriginIsolated: window.crossOriginIsolated,
          hasSharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
          hasWasm: typeof WebAssembly !== 'undefined',
          savePromptSuppressed: sessionStorage.getItem('eagler_save_prompt_shown') === '1',
          emailModalPresent: Boolean(document.querySelector('input[type="email"]'))
        })`);
        const blobOriginCheck = {
          blobHost: getHostname('blob:https://support.eaglercraft.net/1234'),
          blobIsGame: isGameDomain('blob:https://support.eaglercraft.net/1234')
        };
        const permissionChecks = {
          eaglerPointerLock: isTrustedGamePermissionContext(mainWindow.webContents, 'https://eaglercraft.com', {}, 'pointerLock'),
          supportPointerLock: isTrustedGamePermissionContext(mainWindow.webContents, 'https://support.eaglercraft.net', {}, 'pointerLock'),
          blobPointerLock: isTrustedGamePermissionContext(mainWindow.webContents, 'blob:https://support.eaglercraft.net/test', {}, 'pointerLock'),
          aboutBlankPointerLock: isTrustedGamePermissionContext(mainWindow.webContents, 'about:blank', {}, 'pointerLock'),
          evilPointerLock: isTrustedGamePermissionContext(mainWindow.webContents, 'https://evil.example.com', {}, 'pointerLock')
        };
        const signInDisabledCheck = {
          loginBlocked: isSignInUrl('https://eaglercraft.com/login'),
          googleAuthBlocked: isSignInUrl('https://eaglercraft.com/api/auth/google'),
          discordAuthBlocked: isSignInUrl('https://eaglercraft.com/api/auth/discord'),
          playAllowed: !isSignInUrl('https://eaglercraft.com/play?version=bedrock')
        };
        const msAuthCheck = {
          liveLoginAllowed: isMicrosoftAuthDomain('https://login.live.com/oauth20_authorize.srf'),
          msLinkAllowed: isMicrosoftAuthDomain('https://www.microsoft.com/link'),
          entraAllowed: isMicrosoftAuthDomain('https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize'),
          xboxAllowed: isMicrosoftAuthDomain('https://sisu.xboxlive.com/connect/XboxLive/'),
          akaMsAllowed: isMicrosoftAuthDomain('https://aka.ms/remoteconnect'),
          eaglerLoginNotMs: !isMicrosoftAuthDomain('https://eaglercraft.com/login'),
          evilNotMs: !isMicrosoftAuthDomain('https://evil.example.com'),
          liveNotBlockedBySignInRule: !isSignInUrl('https://login.live.com/oauth20_authorize.srf'),
          msLinkNotBlockedBySignInRule: !isSignInUrl('https://www.microsoft.com/link')
        };
        const inputGuardCheck = await mainWindow.webContents.executeJavaScript(`(() => {
          let f5SawUnhandledInGame = false;
          const f5Listener = (e) => { f5SawUnhandledInGame = (e.defaultPrevented === false); };
          document.body.addEventListener('keydown', f5Listener, false);
          const f5Ev = new KeyboardEvent('keydown', { key: 'F5', cancelable: true, bubbles: true });
          document.body.dispatchEvent(f5Ev);
          document.body.removeEventListener('keydown', f5Listener, false);

          let ctrlWSawUnhandledInGame = false;
          const ctrlWListener = (e) => { ctrlWSawUnhandledInGame = (e.defaultPrevented === false); };
          document.body.addEventListener('keydown', ctrlWListener, false);
          const ctrlWEv = new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, cancelable: true, bubbles: true });
          document.body.dispatchEvent(ctrlWEv);
          document.body.removeEventListener('keydown', ctrlWListener, false);

          return {
            guardActive: document.documentElement?.dataset?.eaglerInputGuard === '1',
            f5SawUnhandledInGame,
            f5DefaultPreventedAfterBubble: f5Ev.defaultPrevented === true,
            ctrlWSawUnhandledInGame,
            ctrlWDefaultPreventedAfterBubble: ctrlWEv.defaultPrevented === true
          };
        })()`);
        const gpuFeatureStatus = app.getGPUFeatureStatus();
        const matchCheck = adBlocker
          ? {
              nitroBlocked: Boolean(
                adBlocker.match(
                  AdblockRequest.fromRawDetails({
                    url: 'https://s.nitropay.com/ads-123.js',
                    sourceUrl: 'https://eaglercraft.com/play?version=bedrock',
                    type: 'script'
                  })
                ).match
              ),
              adsenseBlocked: Boolean(
                adBlocker.match(
                  AdblockRequest.fromRawDetails({
                    url: 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js',
                    sourceUrl: 'https://eaglercraft.com/play?version=bedrock',
                    type: 'script'
                  })
                ).match
              ),
              eaglerAllowed: !adBlocker.match(
                AdblockRequest.fromRawDetails({
                  url: 'https://eaglercraft.com/play?version=bedrock',
                  sourceUrl: 'https://eaglercraft.com/',
                  type: 'document'
                })
              ).match,
              supportAllowed: !adBlocker.match(
                AdblockRequest.fromRawDetails({
                  url: 'https://support.eaglercraft.net/',
                  sourceUrl: 'https://eaglercraft.com/',
                  type: 'subFrame'
                })
              ).match
            }
          : null;
        const result = {
          ok: true,
          electronVersion: process.versions.electron,
          chromeVersion: process.versions.chrome,
          chromiumMajor: Number(CHROME_MAJOR),
          startsWindowed: !mainWindow.isFullScreen(),
          userDataDir,
          v8MaxMB,
          totalRamMB,
          appMemory: getAppMemorySummary(),
          angleBackend,
          adBlockEnabled,
          adBlockEngineSource,
          adBlockBlockedCount,
          adBlockError,
          matchCheck,
          blobOriginCheck,
          permissionChecks,
          signInDisabledCheck,
          msAuthCheck,
          inputGuardCheck,
          title,
          url,
          navInfo,
          gpuFeatureStatus
        };
        console.log(JSON.stringify(result, null, 2));
        app.exit(0);
      } catch (err) {
        console.error(JSON.stringify({ ok: false, error: String(err) }, null, 2));
        app.exit(1);
      }
    };

    let settleTimer = null;
    const timeout = setTimeout(() => {
      if (finished) return;
      finished = true;
      const url = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.getURL() : '';
      const title = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.getTitle() : '';
      console.error(JSON.stringify({ ok: false, error: 'Smoke test timed out', url, title }, null, 2));
      app.exit(1);
    }, 30000);

    mainWindow.webContents.on('dom-ready', () => {
      if (finished) return;
      const curUrl = mainWindow.webContents.getURL();
      const curTitle = mainWindow.webContents.getTitle();
      if (curUrl.includes('eaglercraft.com') && curTitle && !/ddos-guard/i.test(curTitle)) {
        clearTimeout(settleTimer);
        settleTimer = setTimeout(finishSmoke, 2500);
      }
    });

    mainWindow.webContents.once('did-finish-load', () => {
      const curTitle = mainWindow.webContents.getTitle();
      if (!/ddos-guard/i.test(curTitle)) {
        finishSmoke();
      }
    });
    return;
  }

  if (isLaunchTest) {
    createMainWindow();
    const consoleErrors = [];
    mainWindow.webContents.on('console-message', (event) => {
      if (event && event.level >= 3 && typeof event.message === 'string') {
        consoleErrors.push(event.message.slice(0, 200));
      }
    });

    setTimeout(async () => {
      try {
        const launchState = await mainWindow.webContents.executeJavaScript(`(() => {
          const frame =
            document.querySelector('iframe[title*="Bedrock" i]') ||
            document.querySelector('iframe[src*="eaglercraft"]') ||
            document.querySelector('[role="application"][aria-label*="Bedrock" i]');
          const rect = frame ? frame.getBoundingClientRect() : null;
          return {
            url: location.href,
            readyState: document.readyState,
            savePromptSuppressed: sessionStorage.getItem('eagler_save_prompt_shown') === '1',
            emailModalPresent: Boolean(document.querySelector('input[type="email"]')),
            dialogCount: document.querySelectorAll('[role="dialog"]').length,
            viewportFillActive: document.documentElement.getAttribute('data-eagler-game-active') === '1',
            viewportFillMutations: window.__eaglerViewportFillMutations ?? 0,
            frameTag: frame ? frame.tagName : null,
            frameSrc: frame && frame.src ? frame.src : null,
            windowSize: { width: window.innerWidth, height: window.innerHeight },
            frameRect: rect ? { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) } : null
          };
        })()`);
        console.log(
          JSON.stringify(
            {
              ok: true,
              startsWindowed: !mainWindow.isFullScreen(),
              v8MaxMB,
              appMemory: getAppMemorySummary(),
              adBlockBlockedCount,
              launchState,
              consoleErrorCount: consoleErrors.length,
              consoleErrors: consoleErrors.slice(0, 10)
            },
            null,
            2
          )
        );
        app.exit(0);
      } catch (err) {
        console.error(JSON.stringify({ ok: false, error: String(err) }, null, 2));
        app.exit(1);
      }
    }, 12000);
    return;
  }

  createMainWindow();
});

app.on('window-all-closed', () => {
  app.quit();
});
