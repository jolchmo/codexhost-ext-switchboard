# 账号调度台 · 0.9.2

在 [CodexHost](https://github.com/BytePioneer-AI/codex-host) 里比较本机和配对设备上 Codex 与 Antigravity 账号的剩余额度，确认后切换，也可以切回原账号。适用于 **macOS 主机**，支持在已配对设备上独立登录。

[下载 0.9.2 安装包](https://github.com/jolchmo/codexhost-ext-switchboard/releases/download/v0.9.2/account-switchboard.zip) · [权限与数据说明](SECURITY.md) · [版本记录](CHANGELOG.md) · [MIT](LICENSE)

**远端重启会中断目标设备所有共用该后台的任务。** 在支持的设备上，切换远端 Codex 登录时默认勾选重启。请先确认所有工作区空闲，或取消勾选并选择「仅切换登录」。执行前还需要在 Mac 上确认。

![演示账号的额度比较和推荐](assets/preview.png)

## 第一次使用

1. 在 Mac 上安装 CodexHost 和所用工具的官方 CLI，先在官方客户端登录主账号。用 Codex 时需要 `codex`，用 Antigravity 时需要 `agy`。本机授权和切换还需要 `/usr/bin/python3`。
2. 在 CodexHost 的插件管理页导入 `account-switchboard.zip` 并启用。打开「账号调度台」，选择「本机 Mac」和工具，点「刷新额度」。首次打开不会自动查询登录或额度。
3. 点「添加账号」，填写备注并保存。点新账号旁的「独立登录」，确认后在浏览器完成官方登录。插件会自动核对身份。需要更新额度时点「刷新全部」。每个备用账号都有独立的登录目录。
4. 结束使用原账号的任务，点「切换到此账号」，核对设备、工具、当前账号和目标账号，再点「确认切换」。本机切换完成并核对双方后可以点「切回原账号」，仍需确认。

## 远端切换并重启

在主页面或快捷面板点「切换到此账号」。核对目标设备和账号，确认这台设备所有工作区都已空闲。设备支持时，默认勾选「切换后重启远端 CodexHost」。点「切换并重启」，再在 Mac 系统窗口确认。插件会在同一条 SSH 连接内核对并交换双方登录，确认交换成功后再按需重启共享后台，最后核对后台账号。后台已经使用目标邮箱时跳过重启。

要保留正在运行的后台，取消勾选并点「仅切换登录」。后台可能继续使用原账号。切换和授权均不打开 Terminal。只有 Mac 端能看到系统弹窗，远程查看网页时也需要到 Mac 上确认。

### 已经切换登录，但后台还在用旧账号

选择这台设备，点「仅刷新登录」或「刷新登录」。确认设备登录已经是目标账号、所有工作区均已空闲，再点「重启远端后台…」并在 Mac 上确认。无需再切换一次。等待后台账号与设备登录一致后再开始新任务。

如果 SSH 只找到 Node.js，插件会在 Linux 上检查相同 Node 安装目录里的官方 CodexHost 启动器。检查通过即可使用重启，不需要编辑远端 shell 配置。无法验证时，页面会说明原因，重启选项保持禁用。修复环境后请重新刷新登录。

## 切换以后看哪里

**先看「设备登录」和「后台账号」，再开始新任务。** 设备登录是新开的 CLI 读到的邮箱，后台账号是当前运行的 CodexHost 报告的邮箱。两者可能不同。后台可能保留旧登录，即便账号列表和额度已经更新。这里只比较邮箱，不能核实具体请求的账单、历史对话或同邮箱下的不同组织。

| 调度台状态 | 接下来怎么做 |
| --- | --- |
| 设备登录已切换，后台待核对 | 等待重启和核对回执。连接中断时点「刷新登录」，先核对结果再操作。 |
| 账号一致 | 检查显示的邮箱是否为目标账号。确认后再开始新任务。 |
| 账号不一致 | 新请求仍可能使用旧账号。先结束相关任务，再按下文重启并核对。 |
| 后台待核对、未检测到后台 | 无法取得可靠的后台邮箱。请先检查设备和 CodexHost 的登录，再刷新。 |
| 上次账号一致、上次账号不一致 | 已超过 60 秒，仅供参考。点刷新才重新查询。 |

插件不检测空闲状态。请确认所有工作区均已空闲，选择「重启远端后台…」，核对设备和登录，点「在 Mac 上确认重启」。Mac 系统弹窗默认取消，超时也取消。确认后才会通过 SSH 核对配对、登录和正在运行的后台，并且只请求一次重启。如果发起时两个邮箱已经一致，单独确认重启仍会重新加载后台。确认期间若后台账号已变为设备登录账号，会更新显示并跳过重启。看到新后台后还会再核对邮箱。若回执不完整，请点「刷新登录」并先检查设备，避免重复操作。

入口仅供已配对的远端 CodexHost 使用。需要能识别同一套官方 npm 安装、Node 和运行时，后台记录须归当前用户所有且仅本人可读写。未满足条件时，请在设备上手动处理。本机后台始终由你手动重启。仅切换登录、刷新额度和查看缓存均不会重启后台。有自定义启动参数或登录目录时请在目标设备手动处理。

## 常用操作

| 目标 | 操作 |
| --- | --- |
| 快速查看与切换 | 点输入框下方的单人图标，或在「入口位置」切换到窗口右侧。没有对话输入框时会使用侧边入口。 |
| 只更新一个账号 | 点击账号下的更新时间。主页面和快捷面板共用内存缓存，切换设备或工具时优先读缓存。 |
| 理解推荐 | 余量优先会比较每个账号最紧张的额度周期。也可选择按列表顺序或手动选择。过期、额度未知、暂停推荐或余量不高于保留线的账号不参与推荐。 |
| 管理账号 | 在「本机管理」改备注、调整顺序、暂停推荐或移出列表。移出会保留文件。 |
| 隐藏邮箱 | 点击「隐藏邮箱」，当前浏览器的调度台和快捷面板同步隐藏。该选项只影响界面展示。 |

额度在读取 60 秒后或到达任一重置时间后退出推荐，仍可作为上一次结果查看。点击刷新后才重新比较。无后台轮询，也不会自动切换。

<details>
<summary>快捷面板和深色界面</summary>

<img src="assets/preview-panel.png" width="340" alt="手动刷新登录和额度的快捷面板">

![深色模式下的账号调度台](assets/preview-dark.png)

</details>

## 已配对设备

使用 CodexHost 中已经启用的密钥 SSH 配对。Mac 需要能验证目标主机密钥。目标设备需要 Python 3（建议 3.8 或更高版本）、对应 CLI、标准的 `~/.codexhost` 数据目录和与配对记录一致的设备身份。

![配对设备上的剩余额度与推荐，使用演示账号](assets/preview-remote.png)

- 选择设备后点「刷新额度」，或在远程工作区打开快捷面板再点「刷新额度」。一次查询会核对登录，并按官方 CLI 提供的周期显示剩余百分比和重置时间。重置时间按浏览器所在时区显示。这里只显示用量限制，不提供账单金额。
- 点主页账号下的更新时间或快捷面板该账号右侧的刷新图标，只查询这一个账号。「刷新登录」仅核对身份，保留同一账号已有的额度时间。打开面板、切换工作区或额度过期时均不会自动连接 SSH。刷新 Codex 设备登录或主账号额度时，同时核对后台邮箱。
- 推荐只比较所选设备的当前账号与可切换的备用账号。各设备共用「本机管理」里的推荐方式、保留线和 Antigravity 额度组。按顺序推荐时，配对设备优先当前账号，然后按备用编号选择。可用状态未知、读取失败或额度过期的账号不参与推荐。
- 查询失败时保留能确认归属的历史结果。请检查目标设备上相应的官方 CLI、登录和网络，再点「刷新额度」。如果提示登录变化，先刷新整台设备。
- 从账号行选择「添加到其他设备」，选定目标并独立授权相同邮箱。也可以在目标设备页直接添加账号。插件不发送登录文件。需要时请在官方账户中允许设备码登录。
- 「待授权」表示无法确认该备用登录。点「重新授权」，核对设备和备用编号，在浏览器完成授权后等待核对。验证通过才会更新所选备用位置，其他登录保持不变。
- 远端 Codex 使用[设备码登录](https://developers.openai.com/codex/auth/)。只在 Mac 打开的官方 `auth.openai.com/codex/device` 页面输入授权窗口内的设备码。Antigravity 则在 Google 登录后把一次性授权码填回 Mac 窗口。操作完成窗口自动关闭，取消或超时会停止等待。官方网页可能仍保留在浏览器中。
- 报告目标邮箱不匹配或重复登录时，不保存新的备用账号。授权成功会刷新目标设备的登录列表，额度仍需手动更新。回执不确定时先核对目标，避免重复操作。

## 支持范围和数据

- 支持文件形式的个人登录。切换要求两个登录文件在同一磁盘、仅本人可读写，且都能核对邮箱。钥匙串登录、API 密钥和共享文件不适用。
- 远端切换需要 macOS 或支持 `renameat2` 的 Linux。远端连接和授权窗口依赖运行 CodexHost 的 Mac，Web 浏览器所在设备可以不同。
- 只应向可信用户开放宿主。授权访问宿主的人可以使用插件的账号操作。卸载前请查看 [数据保留与退出](SECURITY.md#数据保留与退出)。
- 从早期版本升级时，原有备注、配置和登录文件保留。曾经在多台设备共用的登录不会自动变成独立授权。建议逐台重新登录。

## 构建和验证

建议使用 Node.js 24、npm、zip 和 unzip。使用打包好的 ZIP 无需自行构建。

```sh
npm ci
npm test
npm run pack
TEST_PLUGIN_DIR=dist/plugin npm run test:ui
npm run test:host
npm run test:native
```

构建产物为 `dist/account-switchboard.zip`。前端测试需要 Chrome，宿主测试需要已安装 CodexHost CLI 的 Mac。测试程序使用临时 HOME、演示账号和模拟配对设备。通过 `PREVIOUS_ZIP` 可指定旧版安装包验证升级与回退。`npm run preview` 仅从演示数据生成截图。

已在隔离的 macOS CodexHost Web 0.44.1 和 0.44.2 上验证。测试中，Mac 上的 Web 0.44.0 在加载插件代码前就无法启动插件进程，建议先更新 Mac 宿主。配对设备使用的原生重启命令独立于插件进程。

`test:native` 在临时目录使用 0.44.0、0.44.1 和 0.44.2 的 macOS 原生启动器重启测试后台，使用模拟的 CLI 演示设备登录和后台账号的差异。Linux 的启动器查找、切换与重启在独立的模拟设备上测试。桌面端、真实远端重启和第三方授权服务未纳入自动化验证。

## English

[Download Account Switchboard 0.9.2](https://github.com/jolchmo/codexhost-ext-switchboard/releases/download/v0.9.2/account-switchboard.zip) for a macOS CodexHost. Finish all work on the paired device before approving a restart. It can interrupt every workspace sharing that Host.

Use the browser and a native Mac dialog to sign in without opening Terminal. When switching on a supported remote device, leave the restart option checked to reload the shared Host after verification. Clear it for a login-only switch. A paired Host restart needs explicit review and Mac confirmation and can interrupt every workspace on the device. A matching email does not verify billing. Compare cached Codex and Antigravity quotas on your Mac or a selected paired device, sign in separately on each device, and confirm account changes. Import the release ZIP and choose Refresh quotas to query the CLI on the selected device. Refresh sign-ins checks identities only. No quota polling occurs in the background. File-based sign-ins only. The backend runs local commands and can use existing key-based SSH pairings. Review [permissions and data handling](SECURITY.md) before enabling it.
