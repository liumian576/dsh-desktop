# dsh-desktop — DSH 桌面应用插件

把 DeepSeek Harness Web 界面（`dsh web`）封装成**无浏览器元素的桌面应用**：独立原生窗口、应用图标、自定义标题栏。点击桌面应用就是在后台调用 `dsh web`，但窗口里看不到地址栏、URL、命令、菜单和开发者工具。

> 本文档是**插件安装说明**（功能介绍 + 安装步骤）。产品整体介绍（含 exe 部署使用）见 [README.OVERVIEW.md](./README.OVERVIEW.md)。

---

## 功能介绍

- **桌面壳**：原生无边框窗口 + 自定义标题栏（拖动区 / 最小化 / 最大化 / 关闭），无任何浏览器元素。
- **一键启动**：dsh web 侧边栏新增「桌面应用」入口，点击即弹出桌面窗口；也支持双击桌面快捷方式独立启动。
- **服务自举**：独立启动时若本地服务未运行，会**隐藏地**启动 `dsh web`（无控制台窗口，Windows 下不弹任何终端），就绪后自动加载；断线自动恢复。
- **单实例**：重复打开只聚焦已有窗口。
- **托盘驻留**：点窗口右上角 X（系统或自定义标题栏）**不退出程序**，而是最小化到右下角系统托盘后台驻留；点击托盘图标重新打开窗口，右键托盘菜单可「显示主窗口」或「退出」。
- **退出清理**：独立启动时由桌面应用自启的 `dsh web` 服务会在应用退出时一并关闭，不留控制台窗口和孤儿进程；插件已运行的宿主服务不受影响。
- **信息隐藏**：内部 URL 与 `dsh web` 命令只存在于进程参数与宿主内部，UI 永不展示；禁止弹窗/跳转、禁用开发者工具。
- **可配置**：窗口尺寸、是否无边框、应用名可在 DSH 设置面板调整。
- **Agent 集成**：模型可通过 `desktop_launch` 工具直接打开桌面应用。
- **懒自举**：Electron 运行时缺失时，首次点击自动补装，无需手动配置。

---

## 插件安装

**前置要求**：已安装 dsh 并运行 `dsh web`（插件模式用户本来就在用，无需额外准备）；本机 Node.js ≥ 22。

### 1. 从插件市场安装（推荐）

```powershell
# 国内网络强烈建议先设 Electron 镜像
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
dsh plugin --profile web add @cheramvb/dsh-desktop
```

安装过程分两阶段：插件包本体（约 45 KB，秒下）+ Electron 运行时（zip 约 138 MB，解压后约 347 MB；若安装时未装上，**首次点击会自动补装**）。

### 2. 重启服务

```powershell
dsh web
```

刷新浏览器后，侧边栏出现「桌面应用」入口，点击即弹出桌面窗口。

### 免重启热挂载（dsh web 保持运行）

```powershell
# 1) 把包链接进 profile 的 node_modules（junction）
New-Item -ItemType Junction -Path "<profile>\node_modules\@cheramvb\dsh-desktop" `
  -Target "<插件目录绝对路径>"
```

```yaml
# 2) 在 <profile>/cordis.patch.yml 插入行（几秒内热生效）
- insert:
    - id: desktop
      name: '@cheramvb/dsh-desktop'
```

刷新浏览器页面即出现入口。注意：**不要与上面的 bundle 安装叠加**（下次启动会报重复行 id）。

---

## 使用

- **Web 界面**：侧边栏「桌面应用」→ 桌面窗口弹出（已打开则聚焦）。
- **Agent**：对话中说「打开桌面版 / 打开桌面应用」，模型调用 `desktop_launch` 工具打开。
- **独立启动**：`node desktop/start.mjs`，或双击桌面快捷方式；服务未运行时自动隐藏启动 `dsh web`。

窗口行为：单实例；点 X 最小化到托盘驻留（不退出），托盘菜单可重新打开或退出；独立启动自启的 `dsh web` 随应用退出关闭；从插件启动时关闭窗口不影响宿主服务；断线自动隐藏重启并恢复。

---

## 常见问题

| 现象 | 解决 |
|---|---|
| Electron 下载慢/卡住 | `$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"` 后重装 |
| 首次点击长时间无反应/提示「未安装桌面运行组件」 | 正在自动补装 Electron（约 1~4 分钟，按钮显示「启动中…」）；补装失败时手动执行 `node <profile>\node_modules\electron\install.js` |
| 缓存目录不可写（`EPERM ...\AppData\Local\electron`） | 设 `$env:electron_config_cache = "<可写目录>"`（**小写**） |
| 窗口顶部被自定义标题栏遮挡 | 设置中关闭「无边框窗口」回退系统标题栏 |

---

## 安全说明

- `/api/dsh-desktop/*` 路由带**回环信任围栏**，局域网暴露的 dsh web 无法调用。
- 窗口禁止弹窗与外部跳转、禁用开发者工具，仅开放剪贴板与全屏权限。
- 内部 URL 与 `dsh web` 命令不展示在任何界面文案中。
