/**
 * Generate the static app icon (desktop/icon.png) used by the desktop
 * shortcut. The Electron app also regenerates its own icon at runtime; this
 * file only exists so shortcuts/taskbars have something to point at.
 */

import { existsSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const { makeIconPng } = require('../desktop/icon.js')

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'desktop', 'icon.png')
// Never clobber a hand-maintained icon: this script only seeds the default
// placeholder when desktop/icon.png does not exist yet.
if (existsSync(out)) {
  console.log(`[make-icon] desktop/icon.png already exists — keeping it (your custom icon stays untouched)`)
  process.exit(0)
}
writeFileSync(out, makeIconPng(256))
console.log(`icon written: ${out}`)
