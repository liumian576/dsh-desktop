/**
 * Preload for the dsh desktop shell.
 *
 * Two jobs:
 *  1. Expose a minimal, safe `window.dshDesktop` bridge (window controls).
 *  2. Inject the custom titlebar strip into the loaded web page so the shell
 *     has no browser chrome at all — a slim draggable bar with the app name
 *     and min/max/close buttons, isolated in a shadow root so it can never
 *     clash with the application's own styles.
 *
 * The injection is skipped on the splash page (marked with
 * `data-dsh-desktop-splash`).
 */

const { contextBridge, ipcRenderer } = require('electron')

/** Height of the injected titlebar strip, in CSS pixels. */
const CHROME_HEIGHT = 36

/** Inline SVG glyphs for the window controls (16px, stroke = currentColor). */
const SVG = {
  min: '<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><path d="M2.5 8h11" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg>',
  max: '<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.1"/></svg>',
  restore: '<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><path d="M4 6.5V4.5a1.5 1.5 0 0 1 1.5-1.5h6A1.5 1.5 0 0 1 13 4.5v6a1.5 1.5 0 0 1-1.5 1.5H9.5" fill="none" stroke="currentColor" stroke-width="1.1"/><rect x="3" y="6.5" width="7" height="7" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.1"/></svg>',
  close: '<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>',
}

/** Safe wrapper: DOM injection problems are logged, never thrown. */
let chromeInjected = false

/**
 * Page-level style guard: installed skin plugins (dsh-skins: xp / qq98 /
 * trading / ths / miku) inject their own titlebar — icon + name + window
 * buttons — into the page, marked `data-skin-chrome="titlebar"`. When one is
 * active the shell would show two titlebars (the native/system one + the
 * skin's). This rule hides every skin titlebar so only the shell's own
 * titlebar remains; it also applies to skins loaded dynamically later (CSS
 * matches at render time).
 */
function injectPageStyles() {
  try {
    if (document.getElementById('dsh-desktop-page-styles')) return
    const style = document.createElement('style')
    style.id = 'dsh-desktop-page-styles'
    style.textContent = `
      [data-skin-chrome="titlebar"] { display: none !important; }
    `
    ;(document.head ?? document.documentElement).appendChild(style)
  } catch (error) {
    console.warn('[dsh-desktop] page style guard failed:', error)
  }
}

/**
 * Active skin-titlebar guard, independent of the chrome mode: the theme/skin
 * machinery may strip our injected <style>, so a MutationObserver re-injects
 * it and hides every skin titlebar directly via an inline !important style
 * (inline !important beats any stylesheet and survives cleanup).
 */
function startSkinGuard() {
  try {
    const hideSkinTitlebars = () => {
      if (!document.getElementById('dsh-desktop-page-styles')) injectPageStyles()
      for (const el of document.querySelectorAll('[data-skin-chrome="titlebar"]')) {
        try {
          el.style.setProperty('display', 'none', 'important')
          el.setAttribute('aria-hidden', 'true')
        } catch { /* detached */ }
      }
    }
    hideSkinTitlebars()
    const guard = new MutationObserver(hideSkinTitlebars)
    guard.observe(document.documentElement, { childList: true, subtree: true })
  } catch (error) {
    console.warn('[dsh-desktop] skin guard failed:', error)
  }
}

function injectChrome() {
  try {
    // Standard-frame mode (--no-frameless): the OS title bar exists, so no
    // injected chrome. The mode arrives through additionalArguments.
    if (process.argv.includes('--dsh-desktop-no-chrome')) return
    if (document.documentElement.hasAttribute('data-dsh-desktop-splash')) return
    // Module-level + DOM guards: the injection must be strictly idempotent
    // even if the preload context is ever evaluated more than once.
    if (chromeInjected) return
    if (document.getElementById('dsh-desktop-chrome')) {
      chromeInjected = true
      return
    }

    const host = document.createElement('div')
    host.id = 'dsh-desktop-chrome'
    host.style.cssText = [
      'position:fixed',
      'top:0',
      'left:0',
      'right:0',
      `height:${CHROME_HEIGHT}px`,
      'z-index:2147483647',
      '-webkit-app-region:drag',
      'user-select:none',
      'color-scheme:light dark',
    ].join(';')

    const shadow = host.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    style.textContent = `
      :host { all: initial; }
      .bar {
        display: flex; align-items: center; width: 100%; height: 100%;
        color-scheme: light dark;
        color: light-dark(#33373e, #cdd3dc);
        background: light-dark(rgba(248, 249, 251, 0.94), rgba(15, 18, 24, 0.92));
        border-bottom: 1px solid light-dark(rgba(0,0,0,0.08), rgba(255,255,255,0.06));
        font-family: "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif;
        font-size: 12.5px;
      }
      .brand {
        display: flex; align-items: center; gap: 8px;
        padding: 0 14px; min-width: 0; white-space: nowrap; overflow: hidden;
        letter-spacing: 0.01em;
      }
      .brand svg { flex: none; }
      .grow { flex: 1; }
      .ctl {
        display: inline-flex; align-items: center; justify-content: center;
        width: 46px; height: 100%; border: none; background: transparent;
        color: inherit; cursor: pointer; padding: 0;
        -webkit-app-region: no-drag;
        transition: background 0.12s ease, color 0.12s ease;
      }
      .ctl:hover { background: light-dark(rgba(0,0,0,0.07), rgba(255,255,255,0.09)); }
      .ctl.close:hover { background: #e5484d; color: #fff; }
      .ctl svg { display: block; }
      .ctl[hidden] { display: none; }
    `
    shadow.appendChild(style)

    const bar = document.createElement('div')
    bar.className = 'bar'
    bar.innerHTML =
      '<span class="brand">' +
      '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="13" rx="3.5" fill="#4f6ef7"/><path d="M8 3.8l1.1 2.7 2.9.2-2.2 1.8.8 2.8L8 9.8 5.4 11.3l.8-2.8L4 6.7l2.9-.2z" fill="#fff"/></svg>' +
      '<span>DeepSeek Harness</span></span>' +
      '<span class="grow"></span>' +
      '<button class="ctl" data-action="min" title="最小化" aria-label="最小化">' + SVG.min + '</button>' +
      '<button class="ctl" data-action="max" title="最大化" aria-label="最大化">' + SVG.max + SVG.restore + '</button>' +
      '<button class="ctl close" data-action="close" title="关闭" aria-label="关闭">' + SVG.close + '</button>'
    shadow.appendChild(bar)

    const maxBtn = bar.querySelector('[data-action="max"]')
    const [maxSvg, restoreSvg] = maxBtn.querySelectorAll('svg')
    restoreSvg.hidden = true
    ipcRenderer.on('dsh-desktop:maximized', (_event, maximized) => {
      maxBtn.title = maximized ? '还原' : '最大化'
      maxBtn.setAttribute('aria-label', maxBtn.title)
      maxSvg.hidden = maximized
      restoreSvg.hidden = !maximized
    })

    bar.querySelectorAll('.ctl').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        const action = button.dataset.action
        if (action === 'min') ipcRenderer.send('dsh-desktop:window-minimize')
        else if (action === 'max') ipcRenderer.send('dsh-desktop:window-toggle-maximize')
        else if (action === 'close') ipcRenderer.send('dsh-desktop:window-close')
      })
    })

    document.documentElement.appendChild(host)
    chromeInjected = true

    // Defensive dedup: if anything ever creates a second titlebar host, drop
    // the extras immediately so the shell never shows two titlebars.
    const dedup = new MutationObserver(() => {
      const hosts = document.querySelectorAll('#dsh-desktop-chrome')
      for (let i = 1; i < hosts.length; i++) hosts[i].remove()
    })
    dedup.observe(document.documentElement, { childList: true, subtree: true })

    // Diagnostic: report how many titlebar hosts exist (for the log).
    ipcRenderer.send('dsh-desktop:chrome-count', document.querySelectorAll('#dsh-desktop-chrome').length)
  } catch (error) {
    console.warn('[dsh-desktop] chrome injection failed:', error)
  }
}

// Always: hide skin-injected titlebars (the shell's own titlebar — injected
// chrome or the native frame — must stay the only one), and inject the page
// style guard. The chrome itself is only injected in frameless mode.
injectPageStyles()
startSkinGuard()
if (process.argv.includes('--dsh-desktop-no-chrome')) {
  // Native-frame mode: the OS title bar is the only titlebar; no chrome.
} else if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', injectChrome, { once: true })
} else {
  injectChrome()
}

contextBridge.exposeInMainWorld('dshDesktop', {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
  },
  window: {
    minimize: () => ipcRenderer.send('dsh-desktop:window-minimize'),
    toggleMaximize: () => ipcRenderer.send('dsh-desktop:window-toggle-maximize'),
    close: () => ipcRenderer.send('dsh-desktop:window-close'),
  },
  // Open the web app in the default browser (round-trip with the web GUI's
  // 「桌面应用」 entry). The main process resolves the current service origin.
  openInBrowser: () => ipcRenderer.send('dsh-desktop:open-in-browser'),
})
