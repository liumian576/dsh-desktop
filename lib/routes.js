/**
 * The /api/dsh-desktop route family: status probe and the launch action.
 *
 * Both endpoints carry a loopback-only trust fence (plus browser same-origin
 * markers, mirroring the pairing routes): they spawn a local GUI process, so
 * LAN-exposed dsh web deployments must never serve them.
 *
 * The launch route responds with `{ ok, pid }` only — the canonical URL is
 * never returned to the browser; it is handed to the desktop child process
 * directly through its command line inside the host.
 */

import { writeJson, isLoopbackRequest } from './http-utils.js'

/** Route family dependencies. */
export function makeRoutes({ launch, isSupported }) {
  return [
    {
      kind: 'exact',
      path: '/api/dsh-desktop/status',
      handler: async (req, res) => {
        if (!isLoopbackRequest(req)) {
          writeJson(res, 403, { error: 'forbidden: loopback-only' })
          return
        }
        if (req.method !== 'GET') {
          writeJson(res, 405, { error: `method not allowed: ${req.method}` })
          return
        }
        writeJson(res, 200, { supported: isSupported() })
      },
    },
    {
      kind: 'exact',
      path: '/api/dsh-desktop/launch',
      handler: async (req, res) => {
        if (!isLoopbackRequest(req)) {
          writeJson(res, 403, { error: 'forbidden: loopback-only' })
          return
        }
        if (req.method !== 'POST') {
          writeJson(res, 405, { error: `method not allowed: ${req.method}` })
          return
        }
        try {
          const result = await launch()
          if (result === null) {
            writeJson(res, 409, { error: 'desktop runtime not installed' })
            return
          }
          writeJson(res, 200, { ok: true, pid: result })
        } catch (error) {
          writeJson(res, 500, {
            error: error instanceof Error ? error.message : String(error),
          })
        }
      },
    },
  ]
}
