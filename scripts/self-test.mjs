/**
 * dsh-desktop self test — static checks that need no GUI and no dsh host.
 *
 * Verifies: file layout, JS syntax of every shipped module, Electron binary
 * resolution, PNG icon validity, and the cordis patch shape.
 * Run:  node scripts/self-test.mjs
 */

import { existsSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveElectron, DESKTOP_MAIN, PKG_ROOT } from '../lib/launcher.js'

const require = createRequire(import.meta.url)

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

let failures = 0
function check(label, ok, detail = '') {
  if (ok) console.log(`  ok   ${label}`)
  else {
    failures += 1
    console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

console.log('dsh-desktop self test')

// 1. layout
console.log('file layout')
const required = [
  'package.json',
  'cordis.patch.yml',
  'lib/index.js',
  'lib/routes.js',
  'lib/http-utils.js',
  'lib/launcher.js',
  'lib/client.js',
  'desktop/main.js',
  'desktop/preload.js',
  'desktop/splash.html',
  'desktop/start.mjs',
  'desktop/start-hidden.vbs',
  'desktop/create-shortcut.vbs',
  'desktop/icon.js',
]
for (const file of required) check(`exists ${file}`, existsSync(join(root, file)))

// 2. JS syntax of every shipped module (node --check)
console.log('syntax')
const jsFiles = [
  'lib/index.js',
  'lib/routes.js',
  'lib/http-utils.js',
  'lib/launcher.js',
  'lib/client.js',
  'desktop/main.js',
  'desktop/preload.js',
  'desktop/start.mjs',
  'desktop/core.js',
  'desktop/icon.js',
  'scripts/make-icon.mjs',
  'scripts/build-exe.mjs',
  'scripts/self-test.mjs',
]
for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', join(root, file)], { stdio: 'ignore' })
    check(`syntax ${file}`, true)
  } catch {
    check(`syntax ${file}`, false)
  }
}

// 3. Electron resolution
console.log('electron runtime')
const exe = resolveElectron()
check('electron binary resolved', exe !== null, exe === null ? 'run `npm install` first' : '')
if (exe !== null) check('electron exe exists', existsSync(exe))
check('desktop main exists', existsSync(DESKTOP_MAIN))

// 4. icon
console.log('icon')
try {
  const { makeIconPng } = require('../desktop/icon.js')
  const png = makeIconPng(64)
  const sig = png.subarray(0, 8).toString('hex')
  check('png signature', sig === '89504e470d0a1a0a')
  check('png ihdr size', png.readUInt32BE(16) === 64)
  const hasIdat = png.includes(Buffer.from('IDAT'))
  check('png idat present', hasIdat)
  check('png iend present', png.includes(Buffer.from('IEND')))
} catch (error) {
  check('icon generation', false, String(error))
}

// 5. core logic (no GUI needed)
console.log('core logic')
const core = require('../desktop/core.js')
{
  const opts = core.parseArgv([
    '--url=http://127.0.0.1:9000',
    '--profile=web',
    '--width=1000',
    '--smoke-test',
    '--no-frameless',
  ])
  check('parseArgv url', opts.url === 'http://127.0.0.1:9000')
  check('parseArgv profile', opts.profile === 'web')
  check('parseArgv width', opts.width === 1000)
  check('parseArgv smoke', opts.smokeTest === true)
  check('parseArgv frameless', opts.frameless === false)
}
{
  check('normalizeOrigin ok', core.normalizeOrigin('http://127.0.0.1:3080/foo') === 'http://127.0.0.1:3080')
  check('normalizeOrigin https', core.normalizeOrigin('https://localhost:8443') === 'https://localhost:8443')
  check('normalizeOrigin rejects ftp', core.normalizeOrigin('ftp://x') === null)
  check('normalizeOrigin rejects junk', core.normalizeOrigin('not a url') === null)
}
{
  const live = await core.probe('http://127.0.0.1:3080/')
  check('probe live server', live === true, 'the dsh web server should answer on 127.0.0.1:3080')
  const dead = await core.probe('http://127.0.0.1:59999/', 500)
  check('probe dead port', dead === false)
}

// 5. cordis patch sanity
console.log('cordis patch')
const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
check('patch has insert block', patch.includes('insert:') && patch.includes("name: '@cheramvb/dsh-desktop'"))

console.log(failures === 0 ? '\nPASS' : `\n${failures} failure(s)`)
process.exit(failures === 0 ? 0 : 1)
