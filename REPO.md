# dsh-desktop — 代码仓库说明

本仓库包含 **dsh-desktop 插件的完整源码** 与 **可分发成品（exe）**。

| 交付形态 | 位置 | 用途 |
|---|---|---|
| 插件（npm 包 `@cheramvb/dsh-desktop`） | `lib/` `desktop/` `assets/` `scripts/` | 集成进 dsh web：侧边栏「桌面应用」入口 + agent 工具 |
| 独立 exe（便携版） | `dist\Lei-DeepSeek-Harness-<版本>.exe` | 自包含桌面应用，双击即用（Electron 运行时已内嵌，约 164 MB） |

> 面向**插件使用者**的安装文档见 [README.md](./README.md)；本文档面向**仓库维护者**（开发、打包、发布）。

---

## 一、前置要求：安装 dsh

本产品只是"壳"，运行时需要 dsh 提供的 Web 服务（`dsh web`）。按你的习惯二选一：

### 方式 A：npm 全局安装（推荐，exe 可自动拉起服务）

```powershell
npm install -g @deepseek-ai/dsh
dsh web
```

`dsh` 进入 PATH 后，插件与 exe 都能自动找到并**隐藏拉起**服务（无需先手动开浏览器）。

### 方式 B：npx 免全局安装

```powershell
# 直接以 npx 启动服务（不装全局包）
npx @deepseek-ai/dsh web
```

npx 方式下 `dsh` **不在 PATH**，exe 自动拉起服务时需要显式指定 CLI 入口：

```powershell
# 指向 dsh 的 bin 入口（路径按你实际的全局包位置调整）
$env:DSH_BIN  = "D:\nodejs\npm_global\node_modules\@deepseek-ai\dsh\lib\bin.js"
$env:DSH_NODE = "node"
# 然后运行 exe
.\dist\Lei-DeepSeek-Harness-0.1.0.exe
```

### 验证

```powershell
dsh web
# 浏览器打开 http://127.0.0.1:3080 能看到 DSH Web 界面即 OK
```

---

## 二、目录结构

```
dsh-desktop/
├── lib/                    # 插件宿主半部（运行在 dsh Node 进程）
│   ├── index.js            #   cordis 插件契约（路由/工具/设置/声明）
│   ├── routes.js           #   /api/dsh-desktop/* 路由
│   ├── launcher.js         #   Electron 解析 + 懒自举 + 隐藏启动
│   ├── http-utils.js       #   回环信任围栏
│   └── client.js           #   浏览器半部：侧边栏「桌面应用」入口
├── desktop/                # 桌面壳本体（Electron 应用）
│   ├── main.js             #   主进程：单实例/服务自举/无边框窗口/图标/恢复
│   ├── core.js             #   纯逻辑（参数/URL/探测/自举），可单测
│   ├── preload.js          #   标题栏注入 + 最小安全桥
│   ├── splash.html         #   启动画面（logo 取自 assets/logo.svg）
│   ├── icon.js             #   兜底图标生成器（desktop/icon.png 缺失时才用）
│   ├── start.mjs           #   独立启动器
│   └── start-hidden.vbs / create-shortcut.vbs
├── assets/
│   └── logo.svg            # 启动画面 logo（直接替换文件即可换图）
├── scripts/
│   ├── self-test.mjs       # 自检（文件/语法/图标/依赖/核心逻辑）
│   ├── build-exe.mjs       # 一键打包 exe
│   └── make-icon.mjs       # 生成默认图标（已有自定义图标时不覆盖）
├── dist/
│   └── Lei-DeepSeek-Harness-<版本>.exe   # ★ 打包成品（提交进仓库）
├── package.json / package-lock.json
├── cordis.patch.yml        # 插件热挂载插入行
├── electron-builder.yml    # exe 打包配置
├── README.md               # 插件市场下载文档（面向使用者）
└── REPO.md                 # 本文档（面向维护者）
```

---

## 三、开发（插件模式）

```powershell
# 1) 装依赖（国内网络先设镜像，Electron 约 138 MB）
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
npm install

# 2) 免重启热挂载（junction + profile patch 行，几秒生效）
New-Item -ItemType Junction -Path "<profile>\node_modules\@cheramvb\dsh-desktop" `
  -Target "<本仓库绝对路径>"
#   然后往 <profile>/cordis.patch.yml 插入：
#   - insert:
#       - id: desktop
#         name: '@cheramvb/dsh-desktop'

# 3) 自检（发布前必跑，全绿再发）
node scripts/self-test.mjs
```

> 改完 `lib/` 或 `desktop/` 源码后，运行中的服务需**重启 dsh web** 才加载新代码（junction 只解决了安装路径，不是热重载 lib）。

---

## 四、构建 exe

```powershell
npm run build:exe
```

- 产物：`dist\Lei-DeepSeek-Harness-<版本>.exe`（约 164 MB，自包含 Electron 运行时，目标机器无需装 Node.js）
- 构建前置：Node.js ≥ 22.19.0（推荐 24.18.0）；`node_modules` 里需有 electron-builder（`npm install` 过即可）
- ⚠️ **exe 不含插件代码**：`files` 白名单只打壳的 7 个文件（main.js / preload.js / splash.html / core.js / icon.js / package.json / icon.png），`lib/` 不在 exe 里——exe 只是空壳浏览器，内容由它连的 `dsh web` 现场提供。改 `lib/` 刷新页面即生效、改 `desktop/` 重启壳即生效，**都不需要重打 exe**；只有分发 exe 给他人时才需重打
- 图标：维护 `desktop/icon.png`（**≥256×256**，小于 256 会被打包脚本用默认图覆盖）；运行时优先用它，缺失时才回退 `icon.js` 生成的默认图标
- 产物形态：exe 只是壳，**不包含 dsh 本体**；运行机器需按第一章装好 dsh

> 打包会重建 `dist\` 下所有中间产物（win-unpacked 等约 700 MB），只留 exe 可随时删掉其余。

---

## 五、exe 使用

| 用法 | 命令 |
|---|---|
| 直接双击 | 自动探测/拉起 `dsh web`，弹出桌面窗口（无控制台、不弹浏览器） |
| 指定服务地址 | `.\Lei-DeepSeek-Harness-0.1.0.exe --url=http://127.0.0.1:3080` |
| 指定 profile | `--profile=web` |
| 窗口参数 | `--width=1280 --height=800 --title="..." --frameless / --no-frameless` |

单实例：重复打开只聚焦已有窗口；关闭窗口不影响后台 `dsh web` 服务；断线自动隐藏重启并恢复。

---

## 六、发布插件

```powershell
npm login
npm publish --access public     # scoped 包默认私有，必须 --access public
```

用户安装：

```powershell
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
dsh plugin --profile web add @cheramvb/dsh-desktop
dsh web                          # 重启生效
```

---

## 七、仓库维护注意事项

- **exe 进版本库**：`.gitignore` 默认忽略 `dist/`，已用例外规则放行 `dist/Lei-DeepSeek-Harness-*.exe`，`git add` 可直接提交 exe。
- **exe 与源码一致性**：每次改源码后，仓库里的 exe 需 `npm run build:exe` 重建再提交，否则 exe 是旧代码（版本号变更时文件名也会变）。
- **`desktop/icon.png` 被 gitignore**（视为生成物）：全新 clone 没有它时运行时会自动回退默认图标；要提交自定义图标用 `git add -f desktop/icon.png`。
- **发布前自检**：`node scripts/self-test.mjs` 全绿再 `npm publish`。
- **懒自举**：插件在 pnpm 10 下安装时 Electron 二进制可能缺失，首次点击「桌面应用」会自动补装（无需用户配置）；仅当补装失败（网络/磁盘）才需要手动 `node <profile>\node_modules\electron\install.js`。
