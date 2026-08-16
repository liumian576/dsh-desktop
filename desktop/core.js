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
function probe(url, timeoutMs = 1000) {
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
 * Start `dsh web` as a detached, console-less child.
 * @param profile - the active web profile (default "web").
 * @param port - the port to bind (default the target origin's port).
 * @returns the child, or null when spawning failed.
 */
function startDshWeb(profile, port) {
  const parts = profile && profile !== 'web' ? ['--profile', profile] : ['web']
  if (port !== undefined && port !== 3080) parts.push('--port', String(port))
  const bin = process.env.DSH_BIN
  try {
    const child = bin
      ? spawn(process.env.DSH_NODE || 'node', [bin, ...parts], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
          env: { ...process.env },
        })
      : spawn(`dsh ${parts.join(' ')}`, {
          shell: true,
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
          env: { ...process.env },
        })
    child.unref()
    return child
  } catch {
    return null
  }
}

/**
 * Make sure the web service answers on `origin`; start `dsh web` hidden when
 * it does not, and poll until it is ready (or a deadline passes).
 * @returns {Promise<{ready: boolean, started: boolean, reason?: string}>}
 */
async function ensureServer(origin, profile) {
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
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 600))
    if (await probe(root)) return { ready: true, started: true }
    if (exited) break
  }
  return { ready: false, started: true, reason: exited ? 'exited' : 'timeout' }
}

module.exports = {
  DEFAULT_URL,
  parseArgv,
  normalizeOrigin,
  probe,
  startDshWeb,
  ensureServer,
}
