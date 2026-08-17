/**
 * Runtime PNG icon generator.
 *
 * Produces a small branded app icon (dark rounded square with a soft
 * indigo gradient and a white spark) as a real PNG buffer, so the desktop
 * app has a proper taskbar/window icon without shipping binary assets.
 * Pure Node (zlib + a hand-rolled CRC32) — no native deps.
 *
 * CommonJS on purpose: it is `require`d by the Electron main process
 * (desktop/main.js), which must stay CommonJS.
 */

'use strict'

const zlib = require('node:zlib')

/** CRC-32 (IEEE) table-driven implementation. */
const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

function crc32(buffer) {
  let crc = -1
  for (let i = 0; i < buffer.length; i++) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ -1) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([len, body, crc])
}

/** Signed distance to a rounded rectangle (negative = inside). */
function roundedRectDist(x, y, w, h, r) {
  const cx = Math.max(r, Math.min(w - r, x))
  const cy = Math.max(r, Math.min(h - r, y))
  return Math.hypot(x - cx, y - cy) - r
}

/** Signed distance to a 4-point star centered at (0,0) with radius r. */
function starDist(x, y, r) {
  const ax = Math.abs(x)
  const ay = Math.abs(y)
  return Math.max(ax * 0.62 + ay * 0.62 - r * 0.72, Math.min(ax, ay) - r * 0.16)
}

/**
 * Render the app icon.
 * @param size - square edge length in pixels (default 256).
 * @returns a PNG buffer (RGBA).
 */
function makeIconPng(size = 256) {
  const radius = size * 0.22
  const gradTop = [79, 110, 247] // #4f6ef7
  const gradBottom = [38, 52, 138] // #26348a
  const spark = [255, 255, 255]
  const raw = Buffer.alloc(size * (1 + size * 4))
  let p = 0
  for (let y = 0; y < size; y++) {
    raw[p++] = 0 // filter: none
    const t = y / (size - 1)
    const bg = [
      gradTop[0] + (gradBottom[0] - gradTop[0]) * t,
      gradTop[1] + (gradBottom[1] - gradTop[1]) * t,
      gradTop[2] + (gradBottom[2] - gradTop[2]) * t,
    ]
    for (let x = 0; x < size; x++) {
      const dRect = roundedRectDist(x + 0.5, y + 0.5, size, size, radius)
      const dStar = starDist((x - size / 2) / size, (y - size / 2) / size, 0.34)
      const inside = dRect < 0
      let r = bg[0]
      let g = bg[1]
      let b = bg[2]
      if (dStar < 0) {
        const k = Math.max(0, Math.min(1, 1 + dStar / 0.1))
        r = spark[0] + (r - spark[0]) * k
        g = spark[1] + (g - spark[1]) * k
        b = spark[2] + (b - spark[2]) * k
      }
      raw[p++] = inside ? Math.round(r) : 0
      raw[p++] = inside ? Math.round(g) : 0
      raw[p++] = inside ? Math.round(b) : 0
      raw[p++] = inside ? 255 : 0
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type: RGBA
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
  return png
}

/**
 * Wrap a PNG buffer in a minimal ICO container (single PNG-compressed frame).
 * Windows prefers ICO for the taskbar/window icons; the 256px frame is stored
 * as PNG inside the ICO (Vista+ format), no transcoding needed.
 * @param pngBuffer - a square PNG buffer (ideally 256x256).
 * @returns an .ico buffer.
 */
function makeIconIco(pngBuffer) {
  const header = Buffer.alloc(22)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(1, 4) // count: 1 image
  header.writeUInt8(0, 6) // width (0 = 256)
  header.writeUInt8(0, 7) // height (0 = 256)
  header.writeUInt8(0, 8) // palette
  header.writeUInt8(0, 9) // reserved
  header.writeUInt16LE(1, 10) // planes
  header.writeUInt16LE(32, 12) // bit count
  header.writeUInt32LE(pngBuffer.length, 14) // bytes in resource
  header.writeUInt32LE(22, 18) // image data offset (right after the header)
  return Buffer.concat([header, pngBuffer])
}

module.exports = { makeIconPng, makeIconIco }
