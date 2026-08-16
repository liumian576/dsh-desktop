#!/usr/bin/env node
/**
 * Standalone launcher for the dsh desktop shell.
 *
 * Resolves the Electron runtime bundled with this package and spawns the
 * desktop app detached (no console window). The app itself probes the local
 * web service and starts `dsh web` hidden when it is not running — clicking
 * this app is exactly "run dsh web", with nothing shown to the user.
 *
 * Usage:
 *   node desktop/start.js [--url=<origin>] [--width=1280] [--height=800]
 *
 * Test hook: `node desktop/start.js --smoke-test --screenshot=<path>` inherits
 * stdout so the smoke-test report is visible.
 */

import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const main = join(here, 'main.js')

/** Resolve the Electron executable bundled with this package. */
function resolveElectron() {
  const require = createRequire(import.meta.url)
  try {
    const manifest = require.resolve('electron/package.json')
    const dist = join(dirname(manifest), 'dist')
    const exe =
      process.platform === 'win32'
        ? join(dist, 'electron.exe')
        : process.platform === 'darwin'
          ? join(dist, 'Electron.app', 'Contents', 'MacOS', 'Electron')
          : join(dist, 'electron')
    return existsSync(exe) ? exe : null
  } catch {
    return null
  }
}

const exe = resolveElectron()
if (exe === null) {
  console.error(
    'dsh-desktop: desktop runtime (Electron) is not installed.\n' +
      'Install it with:  npm install  (inside the plugin package)\n' +
      'or add the plugin through dsh:  dsh plugin --profile web add dsh-desktop',
  )
  process.exit(1)
}

const args = [main, ...process.argv.slice(2)]
const verbose = args.includes('--smoke-test') || args.includes('--bootstrap-test')
const child = spawn(exe, args, {
  detached: !verbose,
  stdio: verbose ? 'inherit' : 'ignore',
  windowsHide: true,
})
if (!verbose) child.unref()
