/**
 * Desktop-app launcher (host half).
 *
 * Resolves the Electron binary shipped with this package and spawns the
 * desktop shell (`desktop/main.js`) as a detached, console-less child. The
 * child receives the canonical loopback URL of the running dsh web server via
 * `--url=...` so it never needs to discover or print it; the URL is passed as
 * a process argument, never rendered anywhere in the UI.
 *
 * No dsh/cordis dependency here — pure Node, unit-testable.
 */

import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** This package's root directory. */
export const PKG_ROOT = fileURLToPath(new URL('..', import.meta.url))

/** The bundled desktop application directory. */
export const DESKTOP_DIR = join(PKG_ROOT, 'desktop')

/** The Electron main-process entry of the desktop app. */
export const DESKTOP_MAIN = join(DESKTOP_DIR, 'main.js')

/** Default window size when the caller supplies none. */
export const DEFAULT_SIZE = { width: 1280, height: 800 }

/**
 * Resolve the path to the bundled electron package (its package.json), or
 * null when the package is not installed at all.
 */
function resolveElectronPkg() {
  const require = createRequire(import.meta.url)
  try {
    return require.resolve('electron/package.json')
  } catch {
    return null
  }
}

/** The Electron executable path for this platform, or null when the binary is missing. */
function electronExe(manifest) {
  const dist = join(dirname(manifest), 'dist')
  const exe =
    process.platform === 'win32'
      ? join(dist, 'electron.exe')
      : process.platform === 'darwin'
        ? join(dist, 'Electron.app', 'Contents', 'MacOS', 'Electron')
        : join(dist, 'electron')
  return existsSync(exe) ? exe : null
}

/**
 * Resolve the Electron executable bundled with this package, or null when
 * Electron is not installed (e.g. the plugin was added without dependencies).
 * Pure check — never downloads anything. See ensureElectron() for the
 * self-bootstrapping variant used before launching.
 */
export function resolveElectron() {
  const manifest = resolveElectronPkg()
  return manifest === null ? null : electronExe(manifest)
}

/**
 * Ensure the Electron runtime is installed and return its executable path.
 *
 * When the package is present but the binary is missing (the common case for
 * a pnpm-based install: pnpm 10 blocks dependency postinstall scripts, so
 * electron's own install.js never ran), this runs electron's installer once
 * — it downloads the platform runtime (≈138 MB) into the electron package
 * and extracts it to dist/. Honors the standard environment variables
 * (ELECTRON_MIRROR, electron_config_cache) from the host process.
 *
 * @returns the resolved executable path, or null when unavailable.
 */
export async function ensureElectron() {
  const manifest = resolveElectronPkg()
  if (manifest === null) return null
  const ready = electronExe(manifest)
  if (ready !== null) return ready
  const pkgDir = dirname(manifest)
  try {
    await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['install.js'], {
        cwd: pkgDir,
        stdio: 'ignore',
        windowsHide: true,
        env: { ...process.env },
      })
      child.once('error', reject)
      child.once('exit', (code) => {
        if (code === 0) resolve()
        else reject(new Error(`electron install exited with code ${code}`))
      })
    })
  } catch {
    return null
  }
  return electronExe(manifest)
}

/**
 * Spawn the desktop app (detached, hidden console) pointed at `url`.
 * Ensures the Electron runtime is present first (lazy bootstrap on first
 * use), then spawns the shell.
 * @param options - launch parameters.
 * @returns the spawned child's pid, or null when Electron is unavailable.
 */
export async function launchDesktop(options) {
  const {
    url,
    profile,
    width = DEFAULT_SIZE.width,
    height = DEFAULT_SIZE.height,
    // Native frame by default; the caller (plugin config) passes the explicit
    // value, so this default only matters for direct programmatic calls.
    frameless = false,
    title = 'Lei-DeepSeek Harness',
  } = options ?? {}
  const exe = await ensureElectron()
  if (!exe) return null
  const args = [
    DESKTOP_MAIN,
    `--url=${url}`,
    `--profile=${profile ?? ''}`,
    `--width=${width}`,
    `--height=${height}`,
    `--title=${title}`,
    frameless ? '--frameless' : '--no-frameless',
  ]
  const child = spawn(exe, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  })
  child.unref()
  return child.pid
}
