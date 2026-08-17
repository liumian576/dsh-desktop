/**
 * dsh-desktop — server half.
 *
 * A cordis plugin row that mounts the desktop-shell capability on the web
 * profile: the /api/dsh-desktop status + launch routes, a `desktop_launch`
 * agent tool, a settings section, and a system-prompt announcement.
 *
 * The desktop app itself (the Electron shell) ships inside this package under
 * `desktop/`; the launch route spawns it detached with the canonical loopback
 * URL of this running web server on its command line. The URL never crosses
 * the browser boundary and is never rendered in any UI.
 */

import z from '@deepseek-ai/schemastery'
import { installSettingsSection, settingsNamespace } from '@deepseek-ai/dsh-settings'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { launchDesktop, resolveElectron, DEFAULT_SIZE } from './launcher.js'
import { makeRoutes } from './routes.js'

/** Stable cordis plugin name. */
export const name = 'desktop'

/** Services required before the desktop capability can mount. */
export const inject = ['webServer', 'tools', 'systemPrompt']

/** Settings namespace of the desktop capability — the section the web settings surface edits. */
export const DESKTOP_SETTINGS_NAMESPACE = settingsNamespace('dsh-desktop')

export const Config = z.object({
  enabled: z.boolean().default(true),
  announceToAgent: z.boolean().default(true),
  width: z.natural().min(640).max(7680).default(DEFAULT_SIZE.width),
  height: z.natural().min(480).max(4320).default(DEFAULT_SIZE.height),
  // Default OFF: the shell uses the native window frame (system title bar,
  // system window buttons). Enabling it switches to the chromeless window
  // with the injected custom titlebar.
  frameless: z.boolean().default(false),
  title: z.string().default('Lei-DeepSeek Harness'),
})

/** Schema default, re-read for hand-built test contexts (the loader applies them normally). */
const DEFAULTS = {
  enabled: true,
  announceToAgent: true,
  width: DEFAULT_SIZE.width,
  height: DEFAULT_SIZE.height,
  frameless: false,
  title: 'Lei-DeepSeek Harness',
}

/** Order of the announcement section within the tool-guidance band. */
const SECTION_ORDER = 160

/** Model-facing announcement: plugin presence, capabilities, and limits. */
export const GUIDANCE =
  '本机已安装 dsh-desktop 插件（DSH 桌面应用）：以 Node/Electron 为载体，把 DSH Web 界面封装成无浏览器元素的桌面应用窗口。能力：侧边栏「桌面应用」入口一键启动桌面壳；桌面应用内置 DSH 服务（未运行时自动隐藏启动 dsh web，无控制台窗口）；窗口右上角 X 不会退出程序，而是最小化到右下角系统托盘后台驻留，托盘图标可重新打开窗口或右键退出；独立启动（未连接宿主）时，退出应用会同时关闭它自启的 dsh web 服务；无边框窗口、自定义标题栏、单实例、应用图标。限制：依赖 Electron 运行时（dsh plugin add 时自动安装，国内网络可用 ELECTRON_MIRROR 镜像加速）；桌面窗口仅面向本机用户，不替代浏览器访问；从插件启动时窗口关闭不影响宿主已运行的 dsh web 服务。用户提到「桌面应用 / 桌面壳 / 独立窗口 / 打开桌面版 / 托盘」时即指本插件，请据此协作。'

/** One text content block (the only render shape this tool emits). */
function text(value) {
  return [{ type: 'text', text: value }]
}

/** Build the desktop_launch agent tool. */
function desktopLaunchTool(resolveConfig) {
  return defineTool({
    name: 'desktop_launch',
    description:
      'Launch the DSH desktop application (the Node/Electron shell that embeds the DeepSeek Harness Web GUI in a chromeless native window). Triggers: open the desktop app, desktop version, 桌面应用, 打开桌面版.',
    parameters: {
      width: { type: 'integer', description: 'Optional window width override (default from settings).' },
      height: { type: 'integer', description: 'Optional window height override (default from settings).' },
      frameless: {
        type: 'boolean',
        description: 'Optional: use the chromeless frame (default true).',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          pid: { type: 'integer' },
          error: { type: 'string' },
        },
      },
      render: (_args, value) =>
        text(
          value.ok
            ? `desktop app launched (pid ${value.pid})`
            : `desktop launch failed: ${value.error ?? 'unknown error'}`,
        ),
    },
    async execute(args) {
      const config = resolveConfig()
      const pid = await launchDesktop({
        url: currentUrl(),
        profile: currentProfile(),
        width: args.width ?? config.width,
        height: args.height ?? config.height,
        frameless: args.frameless ?? config.frameless,
        title: config.title,
      })
      if (pid === null) return { ok: false, error: 'desktop runtime not installed' }
      return { ok: true, pid }
    },
  })
}

/** The canonical loopback URL of the running web server (never exposed to the browser). */
function currentUrl() {
  // Read the live webserver port lazily — at mount time the server may not
  // have bound yet; fall back to the default when unavailable.
  const port = serverRef?.port
  return port !== undefined ? `http://127.0.0.1:${String(port)}` : _url
}

/** The active web profile name, when known (used to rebuild the server if the shell is started standalone). */
function currentProfile() {
  return _profile
}

let serverRef = null
let _url = 'http://127.0.0.1:3080'
let _profile = 'web'

/**
 * Mount the desktop capability: routes, tool, guidance, settings.
 * @param ctx - host plugin context carrying webServer/tools/systemPrompt.
 * @param config - resolved plugin config (schema defaults applied by the loader).
 */
export function apply(ctx, config) {
  serverRef = ctx.get('webServer') ?? null
  // The active profile is the launcher's `--profile` when set, else "web".
  _profile = process.env.DSH_PROFILE ?? 'web'

  let current = () => config ?? {}
  const resolve = () => {
    const value = current()
    return {
      enabled: value.enabled ?? DEFAULTS.enabled,
      announceToAgent: value.announceToAgent ?? DEFAULTS.announceToAgent,
      width: value.width ?? DEFAULTS.width,
      height: value.height ?? DEFAULTS.height,
      frameless: value.frameless ?? DEFAULTS.frameless,
      title: value.title ?? DEFAULTS.title,
    }
  }

  let disposeRoutes
  let disposeTool
  let disposeSection

  const sync = () => {
    if (disposeSection !== void 0) {
      disposeSection()
      disposeSection = void 0
    }
    if (disposeRoutes !== void 0) {
      disposeRoutes()
      disposeRoutes = void 0
    }
    if (disposeTool !== void 0) {
      disposeTool()
      disposeTool = void 0
    }
    const value = resolve()
    if (!value.enabled) return
    if (value.announceToAgent) {
      disposeSection = ctx.systemPrompt.section({
        name: 'plugin:dsh-desktop',
        order: SECTION_ORDER,
        text: GUIDANCE,
      })
    }
    const routes = makeRoutes({
      launch: () =>
        launchDesktop({
          url: currentUrl(),
          profile: currentProfile(),
          width: value.width,
          height: value.height,
          frameless: value.frameless,
          title: value.title,
        }),
      isSupported: () => resolveElectron() !== null,
    })
    disposeRoutes = ctx.effect(() => {
      const disposers = routes.map((route) => ctx.webServer.register(route))
      return () => {
        for (const dispose of disposers) dispose()
      }
    }, 'dsh-desktop: routes')
    disposeTool = ctx.effect(() => {
      const disposer = ctx.tools.register(desktopLaunchTool(resolve))
      return () => disposer()
    }, 'dsh-desktop: tool')
  }

  installSettingsSection(ctx, DESKTOP_SETTINGS_NAMESPACE, Config, config ?? {}, {
    setSource: (source) => {
      current = source
      sync()
    },
    onChange: sync,
  })
  sync()
}
