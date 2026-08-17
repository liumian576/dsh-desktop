/**
 * dsh desktop shell — Electron main process.
 *
 * A chromeless desktop window around the DeepSeek Harness Web GUI. All
 * internal plumbing is hidden from the user:
 *   - the window is frameless with a custom injected titlebar (no browser
 *     chrome, no address bar, no menu, no devtools);
 *   - the local URL and the underlying `dsh web` invocation are never
 *     rendered anywhere in the UI;
 *   - when the service is not already running (standalone launch), `dsh web`
 *     is started as a console-less child (no terminal window on Windows) and
 *     the shell waits for it with a friendly splash screen;
 *   - clicking X hides the window to the system tray instead of quitting; the
 *     app stays resident until 退出 in the tray menu, which also stops the
 *     `dsh web` child this app started itself (no orphan console/server).
 *
 * All environment-independent logic lives in core.js (unit-tested); this file
 * owns the Electron lifecycle only.
 *
 * Test hooks: `--smoke-test` loads the target, dumps the element tree near
 * the top edge, captures a screenshot, prints one JSON line, and exits.
 */

'use strict'

const { app, BrowserWindow, Menu, Tray, nativeImage, ipcMain, session, shell } = require('electron')
const { writeFileSync, readFileSync, existsSync, mkdirSync, appendFileSync } = require('node:fs')
const { join } = require('node:path')
const { makeIconPng, makeIconIco } = require('./icon.js')
const { parseArgv, normalizeOrigin, ensureServer, killProcessTree, DEFAULT_URL } = require('./core.js')

const APP_NAME = 'Lei-DeepSeek Harness'
const APP_ID = 'com.deepseek.dsh-desktop'
const SPLASH_PATH = join(__dirname, 'splash.html')
const PRELOAD_PATH = join(__dirname, 'preload.js')

let mainWin = null
let splashWin = null
let currentOrigin = DEFAULT_URL
let iconPath = null
let icoPath = null
let recoverAttempts = 0

// System tray: the window's X hides to the tray instead of quitting; the app
// keeps running until the tray menu's 退出 is used.
let tray = null
let isQuitting = false
let trayHintShown = false

// The `dsh web` child this app started itself (standalone launch). It is
// killed when the app exits so no console window / orphan server is left
// behind. Servers that were already running are never touched.
let managedServer = null

/** ------------------------------------------------------------------ logging */

function logDir() {
  const dir = join(app.getPath('userData'), 'logs')
  mkdirSync(dir, { recursive: true })
  return dir
}

function appendLog(line) {
  try {
    appendFileSync(join(logDir(), 'desktop.log'), `${new Date().toISOString()} ${line}\n`)
  } catch {
    /* logging must never break the app */
  }
}

/** ------------------------------------------------------------------ tray */

/** Show / restore / focus the main window (tray click, second instance). */
function showMainWindow() {
  if (mainWin === null) return
  if (mainWin.isMinimized()) mainWin.restore()
  mainWin.show()
  mainWin.focus()
}

/** Port of the target origin (for killing the server this app started). */
function originPort(origin) {
  try {
    return Number(new URL(origin).port || 80)
  } catch {
    return 3080
  }
}

/** Remember a `dsh web` child this app started, so it dies with the app. */
function adoptServer(result) {
  if (result && result.started && result.child) {
    const child = result.child
    const port = originPort(currentOrigin)
    managedServer = { child, port, kill: () => killProcessTree(child, port) }
    appendLog(`server: managing child pid ${child.pid} (port ${port})`)
  } else {
    appendLog('server: reusing an already-running service')
  }
}

/**
 * Create the system tray icon. The X button hides the window here; the tray
 * menu is the only way to fully quit (besides the OS killing the process).
 */
function createTray(title) {
  if (tray !== null || iconPath === null) return
  try {
    tray = new Tray(nativeImage.createFromPath(iconPath))
    tray.setToolTip(title)
    const menu = Menu.buildFromTemplate([
      {
        label: '显示主窗口',
        click: showMainWindow,
      },
      {
        label: '退出',
        click: () => {
          isQuitting = true
          app.quit()
        },
      },
    ])
    tray.setContextMenu(menu)
    tray.on('click', showMainWindow)
    tray.on('double-click', showMainWindow)
    appendLog('tray: created')
  } catch (error) {
    appendLog(`tray creation failed: ${String(error)}`)
    tray = null
  }
}

/** One-time balloon telling the user the app is still running in the tray. */
function notifyFirstHide() {
  if (trayHintShown || tray === null) return
  trayHintShown = true
  try {
    if (typeof tray.displayBalloon === 'function') {
      tray.displayBalloon({
        title: APP_NAME,
        content: '窗口已最小化到托盘，程序仍在后台运行。点击托盘图标可重新打开，右键可退出。',
      })
    }
  } catch (error) {
    appendLog(`tray balloon failed: ${String(error)}`)
  }
}

/** ------------------------------------------------------------------ windows */

function createSplash() {
  splashWin = new BrowserWindow({
    width: 420,
    height: 300,
    frame: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    backgroundColor: '#0a0c12',
    ...(iconPath ? { icon: process.platform === 'win32' && icoPath !== null ? icoPath : iconPath } : {}),
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: false,
      nodeIntegration: true,
      sandbox: false,
      devTools: false,
    },
  })
  splashWin.loadFile(SPLASH_PATH)
  splashWin.once('ready-to-show', () => {
    splashWin?.show()
  })
  splashWin.on('closed', () => {
    splashWin = null
  })
}

function sendSplash(event, payload) {
  if (splashWin !== null && !splashWin.isDestroyed()) {
    splashWin.webContents.send(event, payload)
  }
}

function closeSplash() {
  if (splashWin !== null && !splashWin.isDestroyed()) {
    splashWin.close()
  }
  splashWin = null
}

function harden(win, origin) {
  win.removeMenu()
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    try {
      if (new URL(url).origin !== origin) event.preventDefault()
    } catch {
      event.preventDefault()
    }
  })
  win.webContents.on('did-finish-load', () => {
    recoverAttempts = 0
  })
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _url, isMainFrame) => {
    if (isMainFrame && !win.isDestroyed()) {
      appendLog(`did-fail-load ${errorCode} ${errorDescription}`)
      // A server that died under us is restarted hidden, then the page reloads.
      if (recoverAttempts < 3) {
        recoverAttempts += 1
        void recover(win)
      } else {
        sendSplash('dsh-desktop:splash-error', '连接已中断，请重试')
      }
    }
  })
}

/**
 * Ensure the web service is up again (starting `dsh web` hidden if needed)
 * and reload the page. Best-effort recovery after a dropped connection.
 */
async function recover(win) {
  try {
    const opts = parseArgv(process.argv.slice(2))
    const result = await ensureServer(currentOrigin, opts.profile)
    if (result.started) adoptServer(result)
    if (result.ready && !win.isDestroyed() && mainWin === win) {
      win.loadURL(`${currentOrigin}/`)
    }
  } catch (error) {
    appendLog(`recover failed: ${String(error)}`)
  }
}

function createMainWindow(opts) {
  const win = new BrowserWindow({
    width: opts.width,
    height: opts.height,
    minWidth: 720,
    minHeight: 480,
    show: false,
    frame: !opts.frameless,
    backgroundColor: '#0d1117',
    title: opts.title,
    autoHideMenuBar: true,
    ...(iconPath ? { icon: process.platform === 'win32' && icoPath !== null ? icoPath : iconPath } : {}),
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      devTools: false,
      spellcheck: false,
      additionalArguments: [opts.frameless ? '--dsh-desktop-chrome' : '--dsh-desktop-no-chrome'],
    },
  })
  mainWin = win
  harden(win, currentOrigin)

  // Keep the window title fixed (the configured app title) instead of letting
  // the loaded page title ("<session> — DeepSeek Harness") override it. The
  // system title bar then shows the branded title in native-frame mode, and
  // the shell stays distinguishable from a browser tab in both modes.
  win.on('page-title-updated', (event) => {
    event.preventDefault()
    win.setTitle(opts.title)
  })

  win.on('maximize', () => win.webContents.send('dsh-desktop:maximized', true))
  win.on('unmaximize', () => win.webContents.send('dsh-desktop:maximized', false))

  // X (system title bar or injected chrome) hides to the tray instead of
  // quitting; the app keeps running until 退出 in the tray menu.
  win.on('close', (event) => {
    if (isQuitting) return
    event.preventDefault()
    win.hide()
    notifyFirstHide()
  })

  win.on('closed', () => {
    mainWin = null
  })

  win.webContents.once('did-finish-load', () => {
    if (win.isDestroyed()) return
    if (opts.smokeTest) {
      win.show()
      void runSmokeTest(win, opts)
      return
    }
    closeSplash()
    win.show()
    // Diagnostics: currently always-on for the duplicate-titlebar
    // investigation; re-gate behind DSH_DESKTOP_DIAG=1 afterwards.
    void dumpDomSummary(win)
  })
  return win
}

/** ------------------------------------------------------------------ smoke test */

async function runSmokeTest(win, opts) {
  try {
    await new Promise((resolve) => setTimeout(resolve, 1600))
    const dump = await win.webContents.executeJavaScript(`(() => {
      const pts = [[160,8],[400,8],[700,8],[1000,8],[1300,8],[160,20],[700,20],[1300,20],[700,44],[160,120],[1300,120],[700,300]]
      const at = (x, y) => {
        const el = document.elementFromPoint(x, y)
        if (!el) return { x, y, tag: null }
        return {
          x, y, tag: el.tagName, id: el.id || null,
          cls: typeof el.className === 'string' ? el.className.slice(0, 90) : null,
          chrome: !!el.closest('#dsh-desktop-chrome'),
        }
      }
      return {
        title: document.title,
        rootTag: document.body && document.body.firstElementChild ? document.body.firstElementChild.tagName : null,
        points: pts.map(([x, y]) => at(x, y)),
      }
    })()`)
    const image = await win.webContents.capturePage()
    writeFileSync(opts.screenshot || join(logDir(), 'smoke.png'), image.toPNG())
    console.log('DSH_DESKTOP_SMOKE_OK ' + JSON.stringify({ ...dump, shot: opts.screenshot || 'smoke.png' }))
    app.exit(0)
  } catch (error) {
    console.log('DSH_DESKTOP_SMOKE_FAIL ' + JSON.stringify({ error: String(error) }))
    app.exit(1)
  }
}

/** ------------------------------------------------------------------ boot */

let booting = false

async function boot(opts) {
  if (booting) return
  booting = true
  if (mainWin !== null) {
    if (mainWin.isMinimized()) mainWin.restore()
    mainWin.show()
    mainWin.focus()
    booting = false
    return
  }
  const result = await ensureServer(currentOrigin, opts.profile, (message) => {
    sendSplash('dsh-desktop:splash-message', message)
  })
  if (result.ready) {
    booting = false
    if (result.started) adoptServer(result)
    createMainWindow(opts)
    mainWin.loadURL(`${currentOrigin}/`)
    return
  }
  booting = false
  sendSplash('dsh-desktop:splash-error', '启动失败，请点击重试')
  appendLog(`server not ready: ${result.reason ?? 'unknown'}`)
}

function registerIpc() {
  ipcMain.on('dsh-desktop:window-minimize', () => mainWin?.minimize())
  ipcMain.on('dsh-desktop:window-toggle-maximize', () => {
    if (mainWin === null) return
    if (mainWin.isMaximized()) mainWin.unmaximize()
    else mainWin.maximize()
  })
  ipcMain.on('dsh-desktop:window-close', () => mainWin?.close())
  // Closed loop: from inside the shell, open the web app in the default
  // browser (the shell's own window.open / navigation hardening does not
  // apply — this goes through Electron's shell.openExternal).
  ipcMain.on('dsh-desktop:open-in-browser', () => {
    try {
      void shell.openExternal(`${currentOrigin}/`)
    } catch (error) {
      appendLog(`open-in-browser failed: ${String(error)}`)
    }
  })
  ipcMain.on('dsh-desktop:chrome-count', (_event, count) => {
    appendLog(`chrome-count ${count}`)
  })
  ipcMain.on('dsh-desktop:splash-retry', () => {
    const opts = parseArgv(process.argv.slice(2))
    void boot(opts)
  })
}

/** Diagnostic: dump a compact top-of-page DOM summary to the log. */
async function dumpDomSummary(win) {
  try {
    await new Promise((resolve) => setTimeout(resolve, 2500))
    if (win.isDestroyed()) return
    // Enumerate every window this app owns — catches a lingering splash or a
    // stray second main window.
    const windows = BrowserWindow.getAllWindows().map((w) => ({
      title: w.getTitle(),
      visible: w.isVisible(),
      bounds: w.getBounds(),
      destroyed: w.isDestroyed(),
    }))
    appendLog('windows ' + JSON.stringify(windows))
    const summary = await win.webContents.executeJavaScript(`(() => {
      const at = (x, y) => {
        const el = document.elementFromPoint(x, y)
        if (!el) return { y, tag: null }
        return { y, tag: el.tagName, id: el.id || null, cls: typeof el.className === 'string' ? el.className.slice(0, 70) : null }
      }
      const chrome = [...document.querySelectorAll('#dsh-desktop-chrome')].map((el) => {
        const r = el.getBoundingClientRect()
        return { top: Math.round(r.top), height: Math.round(r.height), parent: el.parentElement ? el.parentElement.tagName : null }
      })
      const bodyTop = [...document.body.children].slice(0, 8).map((el) => ({
        tag: el.tagName, id: el.id || null, cls: typeof el.className === 'string' ? el.className.slice(0, 50) : null,
      }))
      // Every button inside the top 160px of the window, with its tooltip.
      const topButtons = []
      const walk = (el, depth) => {
        if (depth > 14) return
        if (el.nodeType !== 1) return
        const r = el.getBoundingClientRect()
        if (r.top < 200 && r.top >= 30 && el.tagName === 'BUTTON') {
          topButtons.push({
            tag: el.tagName, title: el.getAttribute('title') || el.getAttribute('aria-label') || '',
            text: (el.textContent || '').trim().slice(0, 20), top: Math.round(r.top), height: Math.round(r.height),
            cls: typeof el.className === 'string' ? el.className.slice(0, 40) : null,
          })
        }
        for (const child of el.children) walk(child, depth + 1)
      }
      walk(document.documentElement, 0)
      const elAtTab = document.elementFromPoint(360, 50)
      const tabHtml = elAtTab ? elAtTab.outerHTML.slice(0, 2500) : null
      const tabParentHtml = elAtTab && elAtTab.parentElement ? elAtTab.parentElement.outerHTML.slice(0, 2500) : null
      // Full header HTML: the conversation header (title row + action slot +
      // tabs) is the most likely "second bar" the user sees.
      let headerHtml = null
      const headerEl = document.querySelector('header')
      if (headerEl) {
        headerHtml = headerEl.outerHTML.slice(0, 6000)
      }
      // All interactive/icon elements inside the header region (y 36..120).
      const headerBits = []
      if (headerEl) {
        for (const el of headerEl.querySelectorAll('button, [role="button"], svg')) {
          const r = el.getBoundingClientRect()
          if (r.top >= 30 && r.top < 140 && r.width > 0) {
            headerBits.push({
              tag: el.tagName, top: Math.round(r.top), left: Math.round(r.left),
              title: el.getAttribute('title') || el.getAttribute('aria-label') || '',
              cls: typeof el.className === 'string' ? String(el.className).slice(0, 40) : null,
              text: (el.textContent || '').trim().slice(0, 14),
            })
          }
        }
      }
      // Verify the skin-titlebar guard: a probe element marked like a skin
      // titlebar must be fully hidden (height 0) by the injected page CSS.
      const probe = document.createElement('div')
      probe.setAttribute('data-skin-chrome', 'titlebar')
      probe.style.cssText = 'position:fixed;top:0;left:0;right:0;height:40px;background:red'
      document.body.appendChild(probe)
      const probeHidden = (() => {
        const r = probe.getBoundingClientRect()
        const cs = getComputedStyle(probe)
        return { height: Math.round(r.height), display: cs.display }
      })()
      probe.remove()
      // Guard diagnostics: is the page-style element still present, and do any
      // of its rules match the probe selector?
      const guardEl = document.getElementById('dsh-desktop-page-styles')
      let guardRuleHit = false
      for (const sheet of document.styleSheets) {
        try {
          for (const rule of sheet.cssRules) {
            if (rule.selectorText && rule.selectorText.includes('data-skin-chrome')) {
              guardRuleHit = true
              break
            }
          }
        } catch { /* cross-origin sheet */ }
        if (guardRuleHit) break
      }
      const guardInfo = {
        present: guardEl !== null,
        css: guardEl ? guardEl.textContent.trim().slice(0, 140) : null,
        ruleHit: guardRuleHit,
        sheets: document.styleSheets.length,
      }
      // Coordinate grid probe: map the whole top strip.
      const grid = []
      for (const y of [40, 50, 60, 70, 80, 90, 100, 120, 140, 160]) {
        for (const x of [150, 400, 800, 1200, 1350, 1450, 1530]) {
          const el = document.elementFromPoint(x, y)
          if (!el) continue
          grid.push({
            x, y, tag: el.tagName,
            id: el.id || null,
            cls: typeof el.className === 'string' ? String(el.className).slice(0, 44) : null,
            title: el.getAttribute('title') || el.getAttribute('aria-label') || '',
            text: (el.textContent || '').trim().slice(0, 12),
          })
        }
      }
      // Full-document scan for anything titlebar/header/bar-like.
      const barLike = []
      const walkAll = (el, depth) => {
        if (depth > 22 || el.nodeType !== 1) return
        const cls = typeof el.className === 'string' ? el.className : ''
        const id = el.id || ''
        if (/titlebar|title-bar|windowbar|appbar|topbar|drag|frame|caption/i.test(cls + ' ' + id)) {
          const r = el.getBoundingClientRect()
          if (r.width > 200 && r.height > 10 && r.height < 90) {
            barLike.push({ tag: el.tagName, id: el.id || null, cls: String(cls).slice(0, 60), top: Math.round(r.top), height: Math.round(r.height) })
          }
        }
        for (const child of el.children) walkAll(child, depth + 1)
      }
      walkAll(document.documentElement, 0)
      return {
        chrome,
        points: [50, 100, 150, 200, 250].map((y) => at(360, y)),
        bodyTop,
        topButtons: topButtons.slice(0, 30),
        tabHtml,
        tabParentHtml,
        headerHtml,
        headerBits: headerBits.slice(0, 40),
        grid,
        barLike: barLike.slice(0, 30),
        probeHidden,
        guardInfo,
        title: document.title,
      }
    })()`)
    appendLog('dom-summary ' + JSON.stringify(summary))
    try {
      const image = await win.webContents.capturePage()
      const shot = join(logDir(), 'snapshot.png')
      writeFileSync(shot, image.toPNG())
      appendLog(`snapshot ${shot}`)
    } catch (error) {
      appendLog(`snapshot failed: ${String(error)}`)
    }
  } catch (error) {
    appendLog(`dom-summary failed: ${String(error)}`)
  }
}

// ------------------------------------------------------------------ lifecycle

/**
 * Register the AUMID in the Start Menu so Windows shows the app's icon in
 * the taskbar even in unpackaged (plugin) mode: the taskbar resolves a
 * window's AUMID to registered shortcuts and uses their icon; without one
 * it falls back to the executable's icon (electron.exe → Electron logo).
 * Idempotent — replaced on every launch to refresh the icon.
 */
function ensureStartMenuShortcut() {
  if (process.platform !== 'win32' || icoPath === null) return
  try {
    // 'create' (not 'replace' — that op fails in this Electron version) and it
    // overwrites on subsequent launches, refreshing the icon each time.
    const dir = join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')
    const path = join(dir, `${APP_NAME}.lnk`)
    const ok = shell.writeShortcutLink(path, 'create', {
      target: process.execPath,
      args: `"${join(__dirname, 'main.js')}"`,
      cwd: __dirname,
      icon: icoPath,
      appUserModelId: APP_ID,
      description: APP_NAME,
    })
    appendLog(`taskbar shortcut ${ok ? 'registered' : 'failed'}: ${path}`)
  } catch (error) {
    appendLog(`taskbar shortcut failed: ${String(error)}`)
  }
}

// One identity for every launch form (plugin shell, standalone start.mjs,
// packaged exe): pin a fixed userData path so the single-instance lock below
// is SHARED across all of them. Without this the plugin shell and the exe
// each get their own app identity → their own lock → two windows coexist
// ("每次打开都是新的").
app.setPath('userData', join(app.getPath('appData'), 'dsh-desktop'))

// Single instance: a second launch focuses the existing window (and switches
// it to a new origin when the caller passed a different one).
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    const opts = parseArgv(argv)
    const target = normalizeOrigin(opts.url || process.env.DSH_WEB_URL || DEFAULT_URL)
    if (target !== null && target !== currentOrigin && mainWin !== null) {
      currentOrigin = target
      mainWin.loadURL(`${target}/`)
    }
    showMainWindow()
  })

  app.setName(APP_NAME)
  app.setAppUserModelId(APP_ID)
  // Software rendering by default: the shell is a text UI and this avoids
  // GPU-driver crashes on machines with flaky graphics stacks.
  app.disableHardwareAcceleration()

  app.whenReady().then(async () => {
    // Window/taskbar icon: prefer the user's real icon (desktop/icon.png —
    // maintained by hand, e.g. their own PNG copied from build/), falling back
    // to the runtime-generated placeholder only when that file is missing.
    // On Windows the window/taskbar gets an .ico (PNG-compressed frame) — the
    // platform reliably picks it up for the taskbar button; the PNG is kept
    // for the tray icon and non-Windows paths.
    try {
      const dir = join(app.getPath('userData'), 'assets')
      mkdirSync(dir, { recursive: true })
      iconPath = join(dir, 'icon.png')
      icoPath = join(dir, 'icon.ico')
      const shipped = join(__dirname, 'icon.png')
      if (existsSync(shipped)) {
        const png = readFileSync(shipped)
        writeFileSync(iconPath, png)
        writeFileSync(icoPath, makeIconIco(png))
        appendLog('icon: using shipped desktop/icon.png (+ ico)')
      } else {
        const png = makeIconPng(256)
        writeFileSync(iconPath, png)
        writeFileSync(icoPath, makeIconIco(png))
        appendLog('icon: desktop/icon.png missing — generated placeholder')
      }
    } catch (error) {
      appendLog(`icon preparation failed: ${String(error)}`)
    }

    const opts = parseArgv(process.argv.slice(2))
    app.setName(opts.title)

    const target = normalizeOrigin(opts.url || process.env.DSH_WEB_URL || DEFAULT_URL)
    if (target === null) {
      appendLog(`invalid target url: ${opts.url ?? process.env.DSH_WEB_URL}`)
      app.exit(1)
      return
    }
    currentOrigin = target

    registerIpc()

    if (!opts.smokeTest && !opts.bootstrapTest) {
      Menu.setApplicationMenu(null)
      session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
        callback(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen'].includes(permission))
      })
      // Taskbar icon source (Windows): register the AUMID shortcut so the
      // taskbar shows the branded icon even in unpackaged plugin mode.
      if (process.platform === 'win32') ensureStartMenuShortcut()
      // Tray (X → minimize-to-tray) only in the real app, not in test modes.
      createTray(opts.title)
    }

    // Bootstrap test: run the full boot logic without creating any window.
    // Used by the self test in environments where Chromium's compositor
    // cannot start (headless/service contexts).
    if (opts.bootstrapTest) {
      const result = await ensureServer(currentOrigin, opts.profile)
      console.log(
        'DSH_DESKTOP_BOOTSTRAP_OK ' +
          JSON.stringify({ origin: currentOrigin, ready: result.ready, started: result.started, reason: result.reason ?? null }),
      )
      if (result.started && result.child) await killProcessTree(result.child, originPort(currentOrigin))
      app.exit(result.ready ? 0 : 1)
      return
    }

    if (opts.smokeTest) {
      createMainWindow(opts)
      mainWin.loadURL(`${currentOrigin}/`)
      return
    }

    if (!opts.noSplash) createSplash()
    void boot(opts)
  })

  // The app lives in the tray: closing every window must not quit it. Only a
  // real quit (tray 退出 / OS shutdown) tears it down.
  app.on('window-all-closed', () => {
    if (isQuitting) app.quit()
  })

  // Real quit: stop hiding the X, tear down the tray, and kill the `dsh web`
  // server this app started itself so no console window or orphan process is
  // left behind. Servers that were already running are untouched.
  app.on('before-quit', (event) => {
    isQuitting = true
    if (tray !== null) {
      tray.destroy()
      tray = null
    }
    const server = managedServer
    managedServer = null
    if (server !== null) {
      // Keep the app alive until the process tree is actually gone.
      event.preventDefault()
      appendLog(`server: stopping self-started dsh web (pid ${server.child.pid})`)
      server.kill().finally(() => app.exit(0))
    }
  })
}
