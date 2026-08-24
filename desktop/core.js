/**
 * Core bootstrap logic for the dsh desktop shell — pure Node, no Electron
 * imports, so it is unit-testable in any environment (the harness sandbox
 * cannot run Chromium's compositor, so everything testable lives here).
 *
 * CommonJS on purpose: required by the Electron main process.
 */

'use strict'

const { spawn } = require('node:child_process')
const http = require('node:http')

const DEFAULT_URL = 'http://127.0.0.1:3080'

/** Parse the shell's command line (args after the script path). */
function parseArgv(argv) {
  const out = {
    url: null,
    profile: null,
    width: 1280,
    height: 800,
    // Standalone (packaged exe / start.mjs) uses the native window frame by
    // default; the plugin passes an explicit --frameless/--no-frameless.
    frameless: false,
    title: 'Lei-DeepSeek Harness',
    smokeTest: false,
    bootstrapTest: false,
    screenshot: null,
    noSplash: false,
  }
  for (const arg of argv) {
    if (arg.startsWith('--url=')) out.url = arg.slice('--url='.length) || null
    else if (arg.startsWith('--profile=')) out.profile = arg.slice('--profile='.length) || null
    else if (arg.startsWith('--width=')) out.width = Number.parseInt(arg.slice('--width='.length), 10) || out.width
    else if (arg.startsWith('--height=')) out.height = Number.parseInt(arg.slice('--height='.length), 10) || out.height
    else if (arg.startsWith('--title=')) out.title = arg.slice('--title='.length) || 'Lei-DeepSeek Harness'
    else if (arg === '--frameless') out.frameless = true
    else if (arg === '--no-frameless') out.frameless = false
    else if (arg === '--smoke-test') out.smokeTest = true
    else if (arg === '--bootstrap-test') out.bootstrapTest = true
    else if (arg.startsWith('--screenshot=')) out.screenshot = arg.slice('--screenshot='.length)
    else if (arg === '--no-splash') out.noSplash = true
  }
  return out
}

/** Normalize a URL to its origin (http/https only), or null. */
function normalizeOrigin(raw) {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.origin
  } catch {
    return null
  }
}

/** True when the origin answers HTTP 200-399 on `/`. */
function probe(url, timeoutMs = 2000) {
  return new Promise((resolve) => {
    let settled = false
    const finish = (ok) => {
      if (!settled) {
        settled = true
        resolve(ok)
      }
    }
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume()
      finish(res.statusCode >= 200 && res.statusCode < 400)
    })
    req.on('timeout', () => {
      req.destroy()
      finish(false)
    })
    req.on('error', () => finish(false))
  })
}

/**
 * Start `dsh web` as a console-less child.
 *
 * Windows: `detached` must stay OFF. With `detached: true` Windows allocates
 * the child its own console window, and `windowsHide: true` does not suppress
 * it (verified on Windows 11 — a visible cmd/terminal window pops up next to
 * the desktop app). With `detached: false` + `windowsHide: true`
 * (CREATE_NO_WINDOW) no console window ever appears. The child is tracked by
 * the caller and killed when the app exits (see killProcessTree).
 *
 * POSIX: `detached: true` (setsid) is kept — it detaches the child into its
 * own process group (no console concept there), which also lets
 * killProcessTree signal the whole group with a negative pid.
 *
 * @param profile - the active web profile (default "web").
 * @param port - the port to bind (default the target origin's port).
 * @returns the child, or null when spawning failed.
 */
function startDshWeb(profile, port) {
  const parts = profile && profile !== 'web' ? ['--profile', profile] : ['web']
  if (port !== undefined && port !== 3080) parts.push('--port', String(port))
  const bin = process.env.DSH_BIN
  const win32 = process.platform === 'win32'
  // Run the server from DSH_HOME when it is set, so workspace-relative state
  // (e.g. the skill explorer's project/user skill roots, which resolve
  // against process.cwd()) lands inside the user's .dsh directory instead of
  // the desktop app's temporary extraction folder.
  const dshHome = process.env.DSH_HOME
  const cwd = typeof dshHome === 'string' && dshHome.trim() !== '' ? dshHome : undefined
  try {
    const child = bin
      ? spawn(process.env.DSH_NODE || 'node', [bin, ...parts], {
          detached: !win32,
          stdio: 'ignore',
          windowsHide: true,
          cwd,
          env: { ...process.env },
        })
      : spawn(`dsh ${parts.join(' ')}`, {
          shell: true,
          detached: !win32,
          stdio: 'ignore',
          windowsHide: true,
          cwd,
          env: { ...process.env },
        })
    child.unref()
    return child
  } catch {
    return null
  }
}

/**
 * Terminate a `dsh web` child and its whole descendant tree, best effort.
 *
 * Windows: the child is the `cmd.exe` wrapper (shell: true), so killing it
 * alone would orphan the real server. Two stages:
 *   1. `taskkill /pid <pid> /t /f` — kills the wrapper and its descendants;
 *   2. when a `port` is given, anything still listening on it is terminated
 *      directly (the real `dsh web` node process), covering environments
 *      where the tree walk is restricted.
 * POSIX: the child leads its own process group (detached), so a negative pid
 * signals the whole group; SIGTERM first, SIGKILL after a short grace.
 *
 * @param child - the child returned by startDshWeb.
 * @param port - optional server port; anything still listening on it is also
 *   terminated (Windows only).
 * @returns a promise that resolves when termination was attempted.
 */
function killProcessTree(child, port) {
  return new Promise((resolve) => {
    if (child === null || typeof child.pid !== 'number') {
      resolve()
      return
    }
    const pid = child.pid
    if (process.platform === 'win32') {
      let settled = false
      const finish = () => {
        if (!settled) {
          settled = true
          resolve()
        }
      }
      const killer = spawn('taskkill', ['/pid', String(pid), '/t', '/f'], {
        windowsHide: true,
        stdio: 'ignore',
      })
      killer.once('exit', () => {})
      killer.once('error', () => {})
      // Give taskkill a moment, then terminate the wrapper directly and, if a
      // port is known, whatever still listens on it (the real server).
      setTimeout(() => {
        try {
          child.kill()
        } catch { /* already gone */ }
        if (port !== undefined) {
          killPortListener(port).then(finish)
        } else {
          finish()
        }
      }, 1200)
    } else {
      try {
        process.kill(-pid, 'SIGTERM')
      } catch { /* already gone */ }
      setTimeout(() => {
        try {
          process.kill(-pid, 'SIGKILL')
        } catch { /* already gone */ }
        resolve()
      }, 500)
    }
  })
}

/**
 * Terminate every process listening on `port` (Windows). Used as the last
 * resort when killing the wrapper tree did not stop the server.
 * @returns a promise resolving after the lookup/termination attempt.
 */
function killPortListener(port) {
  return new Promise((resolve) => {
    let net
    try {
      net = spawn('netstat', ['-ano'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    } catch {
      resolve()
      return
    }
    let out = ''
    net.stdout.on('data', (chunk) => {
      out += chunk
    })
    net.once('error', () => resolve())
    net.once('close', () => {
      const pids = new Set()
      const re = /TCP\s+(\S+):(\d+)\s+\S+\s+LISTENING\s+(\d+)/i
      for (const line of out.split(/\r?\n/)) {
        const m = re.exec(line)
        if (m !== null && Number(m[2]) === port) pids.add(Number(m[3]))
      }
      for (const target of pids) {
        try {
          process.kill(target)
        } catch { /* already gone */ }
      }
      resolve()
    })
  })
}

/**
 * Make sure the web service answers on `origin`; start `dsh web` hidden when
 * it does not, and poll until it is ready (or a deadline passes).
 * @param origin - target origin.
 * @param profile - the active web profile.
 * @param onProgress - optional callback for wait progress (pure JS, no
 *   electron dependency — the caller renders it, e.g. into the splash).
 * @returns {Promise<{ready: boolean, started: boolean, child?: object, reason?: string}>}
 *   `child` is the spawned `dsh web` process when this call started it
 *   (started === true) — the caller owns its lifecycle (see killProcessTree).
 */
async function ensureServer(origin, profile, onProgress) {
  const root = `${origin}/`
  if (await probe(root)) return { ready: true, started: false }
  let port
  try {
    port = Number(new URL(origin).port || 80)
  } catch {
    port = 3080
  }
  const child = startDshWeb(profile, port)
  if (child === null) return { ready: false, started: false, reason: 'spawn-failed' }
  let exited = false
  child.once('exit', () => {
    exited = true
  })
  child.once('error', () => {
    exited = true
  })
  // Cold `dsh web` starts (first boot after a reboot, heavy plugin tree) can
  // take well over a minute — be generous (150 s) and report progress.
  const startedAt = Date.now()
  const deadline = startedAt + 150000
  let lastProgress = 0
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 600))
    if (await probe(root)) return { ready: true, started: true, child }
    if (exited) break
    if (onProgress && Date.now() - lastProgress > 4000) {
      lastProgress = Date.now()
      onProgress(`正在启动 dsh web 服务…（${Math.round((Date.now() - startedAt) / 1000)}s）`)
    }
  }
  return { ready: false, started: true, reason: exited ? 'exited' : 'timeout', child }
}

module.exports = {
  DEFAULT_URL,
  parseArgv,
  normalizeOrigin,
  probe,
  startDshWeb,
  ensureServer,
  killProcessTree,
}
