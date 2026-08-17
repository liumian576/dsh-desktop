# dsh-desktop — DSH 桌面应用插件

以 Node/Electron 为载体，把 DeepSeek Harness Web 界面（dsh web）封装成一个**无浏览器元素的桌面应用**：独立的原生窗口、应用图标、自定义标题栏。点击桌面应用就是在后台调用 `dsh web`——但这一切对用户完全不可见：窗口里看不到地址栏、看不到 URL、看不到命令、没有菜单、没有开发者工具。

## 特性

- **桌面壳**：Electron 无边框窗口，注入自定义标题栏（拖动区域 + 最小化/最大化/关闭），无任何浏览器元素。
- **一键启动**：Web 界面侧边栏新增「桌面应用」入口；也可直接双击桌面图标独立启动。
- **服务自举**：独立启动时若本地服务未运行，会**隐藏地**启动 `dsh web`（无控制台窗口，Windows 下不弹任何终端窗口），就绪后自动加载；断线后自动尝试恢复。
- **托盘驻留**：点窗口右上角 X（系统或自定义标题栏）**不退出程序**，而是最小化到右下角系统托盘后台驻留；点击托盘图标重新打开窗口，右键托盘菜单可「显示主窗口」或「退出」。
- **退出清理**：独立启动时由桌面应用自启的 `dsh web` 服务在应用退出时一并关闭，不留控制台窗口和孤儿进程；插件已运行的宿主服务不受影响。
- **信息隐藏**：内部 URL 与 `dsh web` 命令只存在于进程参数与宿主内部，UI 永不展示；单实例、禁止弹窗/跳转、禁用开发者工具。
- **可配置**：窗口尺寸、是否无边框、应用名等可在 DSH 设置面板调整。
- **插件集成**：作为 dsh 插件热挂载（服务端路由 + 客户端入口 + agent 工具 `desktop_launch` + 系统提示词声明）。

## 安装

### 1. 安装插件

在插件目录装好依赖（下载 Electron 运行时，约 120MB；国内网络建议先设置镜像）：

```powershell
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
cd D:\DeepseekHarness\plugin-dev\dsh-desktop
npm install
```

把它加进 web profile（二选一，本地开发用 `link:`，发布后可用 npm 包名）：

```powershell
dsh plugin --profile web add link:D:\DeepseekHarness\plugin-dev\dsh-desktop
# 或发布到 npm 后：dsh plugin --profile web add @cheramvb/dsh-desktop
```

### 2. 重启服务

插件是热挂载的 bundle 行，需要重启 dsh web 服务后生效：

```powershell
# 停止当前 dsh web，然后重新启动
dsh web
```

刷新浏览器后，侧边栏会出现「桌面应用」入口；点击即弹出桌面窗口。

### 3. （可选）桌面快捷方式

```powershell
wscript D:\DeepseekHarness\plugin-dev\dsh-desktop\desktop\create-shortcut.vbs
```

### 免重启热挂载（dsh web 保持运行）

dsh 启动器默认开启 HMR 并监听用户层 patch 文件，插件行可以实时激活，无需重启：

1. 把插件包链接进 profile 的 `node_modules`（junction）：
   ```powershell
   New-Item -ItemType Junction -Path "D:\DeepseekHarness\.dsh\profiles\web\node_modules\@cheramvb\dsh-desktop" `
     -Target "D:\DeepseekHarness\plugin-dev\dsh-desktop"
   ```
2. 在 profile 用户层补丁（`D:\DeepseekHarness\.dsh\profiles\web\cordis.patch.yml`）里插入插件行：
   ```yaml
   - insert:
       - id: desktop
         name: '@cheramvb/dsh-desktop'
   ```
   运行中的服务几秒内即生效（`/api/dsh-desktop/status` 返回 200）。
   注意：不要与上面的 bundle 安装方式叠加——下次启动时 loader 会因重复行 id 报错。
3. 刷新浏览器页面，「桌面应用」入口即出现在侧边栏。

注意：在 profile 里裸跑 `pnpm install` 会清理 junction，用上面的命令重建即可。
本机当前即采用热挂载方式（与本机其他 `@linxin666/*` 插件一致）。

会在桌面创建「DeepSeek Harness」图标，双击即可独立启动（无需先开浏览器）。

## 使用

- **从 Web 界面**：侧边栏「桌面应用」→ 桌面窗口弹出（若已打开则聚焦）。
- **独立启动**：双击桌面快捷方式 / `node desktop/start.mjs`。
- **Agent**：模型可通过 `desktop_launch` 工具直接打开桌面应用。

窗口行为：单实例（重复打开只聚焦已有窗口）；点 X 最小化到托盘驻留（不退出程序），托盘菜单可重新打开或退出；独立启动自启的 `dsh web` 随应用退出关闭；从插件启动时关闭窗口不影响宿主已运行的服务；服务未运行时会自动隐藏启动。

## 常见问题

- **提示「当前环境未安装桌面运行组件」**：Electron 未装上，检查插件目录 `node_modules/electron/dist` 是否存在，或重新 `npm install`。
- **下载 Electron 慢/失败**：设置 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 后重新 `npm install`。
- **窗口顶部被自定义标题栏遮挡**：在设置中关闭「无边框窗口」即可回退到系统标题栏。
- **出现两个标题栏（皮肤插件干扰）**：部分已安装的皮肤插件（dsh-skins：xp / qq98 / trading / ths / miku）会注入自己的标题栏（图标+名称+窗口按钮），统一带 `data-skin-chrome="titlebar"` 标记。桌面壳会自动隐藏它们（CSS 规则 + MutationObserver 内联 `display:none !important`，可抵御其他插件清理注入样式的行为），保证注入的标题栏是唯一一个。
- **端口不是 3080**：通过插件启动时自动使用当前服务地址；独立启动时默认探测 `127.0.0.1:3080`，可用 `--url=http://127.0.0.1:<port>` 指定。

## 开发与自检

```powershell
node scripts/self-test.mjs      # 静态自检（文件、语法、图标、Electron 解析、核心逻辑）
node desktop/start.mjs --smoke-test --screenshot=out.png   # 启动冒烟测试并截图
node desktop/start.mjs --bootstrap-test   # 无窗口验证引导逻辑（适合无桌面环境）
```

## 目录结构

```
dsh-desktop/
├── cordis.patch.yml     # bundle 插入行（热挂载）
├── lib/
│   ├── index.js         # 服务端 cordis 插件（路由/工具/设置/声明）
│   ├── routes.js        # /api/dsh-desktop 路由
│   ├── launcher.js      # Electron 解析与隐藏启动
│   ├── http-utils.js    # 回环信任围栏
│   └── client.js        # 浏览器端：侧边栏「桌面应用」入口
└── desktop/             # 桌面应用本体（Electron）
    ├── main.js          # 主进程：单实例/服务自举/无边框窗口/恢复
    ├── core.js          # 纯逻辑（参数/URL/探测/自举），可单测
    ├── preload.js       # 标题栏注入 + 最小安全桥
    ├── splash.html      # 启动画面（含友好错误提示，不显示技术细节）
    ├── icon.js          # 运行时生成应用图标
    ├── start.mjs        # 独立启动器
    ├── start-hidden.vbs # 双击入口（隐藏控制台）
    └── create-shortcut.vbs
```

## 安全说明

- `/api/dsh-desktop/*` 路由带回环信任围栏，局域网暴露的 dsh web 无法调用。
- 桌面窗口禁止弹窗、外部跳转与开发者工具；仅开放剪贴板与全屏权限。
- 内部地址与命令不出现在任何界面文案中。
