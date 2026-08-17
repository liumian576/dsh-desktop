/**
 * Diagnostic: probe what `window.dshDesktop` actually is inside the shell
 * page. Zero-intrusion — creates one hidden BrowserWindow with the SAME
 * preload.js the real shell uses, loads the running dsh web, prints the
 * bridge state, and exits. Requires the dsh web service to be up.
 *
 * Usage:  node_modules\.bin\electron scripts\diag-bridge.cjs [--url=http://127.0.0.1:3080]
 */
'use strict'
const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')

const url = process.argv.find((a) => a.startsWith('--url='))?.slice(6) || 'http://127.0.0.1:3080'

app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1000,
    height: 700,
    show: false,
    webPreferences: {
      preload: join(__dirname, '..', 'desktop', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      devTools: false,
      additionalArguments: ['--dsh-desktop-no-chrome'],
    },
  })
  try {
    await win.loadURL(url)
    await new Promise((r) => setTimeout(r, 3000))
    const report = await win.webContents.executeJavaScript(`(() => {
      const b = window.dshDesktop
      return {
        typeof: typeof b,
        isUndefined: typeof b === 'undefined',
        keys: b ? Object.keys(b) : null,
        openInBrowserType: b ? typeof b.openInBrowser : null,
        platform: b ? b.platform : null,
        windowKeys: b && b.window ? Object.keys(b.window) : null,
        styleGuardPresent: !!document.getElementById('dsh-desktop-page-styles'),
        chromePresent: !!document.getElementById('dsh-desktop-chrome'),
      }
    })()`)
    console.log('DSH_DESKTOP_BRIDGE_DIAG ' + JSON.stringify(report))
  } catch (error) {
    console.log('DSH_DESKTOP_BRIDGE_DIAG_FAIL ' + JSON.stringify({ error: String(error) }))
  }
  app.exit(0)
})
