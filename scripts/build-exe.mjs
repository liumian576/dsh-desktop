/**
 * One-command portable-exe build.
 *
 * Steps:
 *   1. Copy the SOURCE icon (desktop/icon.png — the one you edit) into the
 *      build resources dir (build/icon.png). electron-builder writes its
 *      converted artifacts only inside build/, so your source icon is never
 *      overwritten by a build.
 *   2. Validate the icon is >= 256x256 (electron-builder requirement) and
 *      warn/regenerate otherwise.
 *   3. Run electron-builder with the config and mirrors pre-set.
 *
 * Usage:  npm run build:exe
 */

import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sourceIcon = join(root, 'desktop', 'icon.png')
const buildIcon = join(root, 'build', 'icon.png')

function pngSize(buffer) {
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

// 1 + 2. prepare the build icon
mkdirSync(join(root, 'build'), { recursive: true })
if (!existsSync(sourceIcon)) {
  console.log('[build] desktop/icon.png missing — generating the default icon…')
  const { makeIconPng } = require(join(root, 'desktop', 'icon.js'))
  writeFileSync(sourceIcon, makeIconPng(512))
}
const src = readFileSync(sourceIcon)
const { width, height } = pngSize(src)
if (width < 256 || height < 256) {
  console.warn(
    `[build] WARNING: desktop/icon.png is ${width}x${height} — electron-builder needs >= 256x256. ` +
      'Regenerating a 512x512 default icon; put your own 512px PNG at desktop/icon.png to use it.',
  )
  const { makeIconPng } = require(join(root, 'desktop', 'icon.js'))
  writeFileSync(sourceIcon, makeIconPng(512))
}
copyFileSync(sourceIcon, buildIcon)
console.log(`[build] icon prepared: ${sourceIcon} (${width}x${height}) -> ${buildIcon}`)

// 3. run electron-builder
process.env.ELECTRON_BUILDER_BINARIES_MIRROR ??= 'https://npmmirror.com/mirrors/electron-builder-binaries/'
process.env.ELECTRON_MIRROR ??= 'https://npmmirror.com/mirrors/electron/'
process.env.electron_config_cache ??= join(root, '..', '.electron-cache')
process.env.ELECTRON_BUILDER_CACHE ??= join(root, '..', '.electron-builder-cache')

const args = [
  join(root, 'node_modules', 'electron-builder', 'out', 'cli', 'cli.js'),
  '--win',
  'portable',
  '--config',
  join(root, 'electron-builder.yml'),
]
console.log('[build] running electron-builder…')
const child = spawn(process.execPath, args, { stdio: 'inherit', cwd: root })
child.on('exit', (code) => process.exit(code ?? 1))
child.on('error', (error) => {
  console.error('[build] failed to start electron-builder:', error)
  process.exit(1)
})
