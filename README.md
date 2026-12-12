# 账号调度台 · Account Switchboard

在 [CodexHost](https://github.com/BytePioneer-AI/codex-host) 里比较本机和配对设备上 Codex 与 Antigravity 账号的剩余额度，确认后切换，也可以切回原账号。适用于 **macOS 主机**，支持在已配对设备上独立登录。

[下载 0.9.1 安装包](https://github.com/jolchmo/codexhost-ext-switchboard/releases/download/v0.9.1/account-switchboard.zip) · [权限与数据说明](SECURITY.md) · [版本记录](CHANGELOG.md) · [MIT](LICENSE)

![演示账号的额度比较和推荐](assets/preview.png)

## 第一次使用

1. 在 Mac 上安装 CodexHost 和所用工具的官方 CLI，先在官方客户端登录主账号。用 Codex 时需要 `codex`，用 Antigravity 时需要 `agy`。本机切换还需要 `/usr/bin/python3`。
2. 在 CodexHost 的插件管理页导入 `account-switchboard.zip` 并启用。打开「账号调度台」，选择「本机 Mac」和工具，点「刷新额度」。首次打开不会自动查询登录或额度。
3. 点「添加账号」，填写备注并保存。点新账号旁的「独立登录」，确认后在 Mac 终端完成官方登录，回到插件点「刷新全部」。每个备用账号都有独立的登录目录。
4. 结束使用原账号的任务，点「切换到此账号」，核对设备、工具、当前账号和目标账号，再点「确认切换」。本机切换完成并核对双方后可以点「切回原账号」，仍需确认。

**请先核对宿主显示的账号，再开启新任务。** 切换会影响共用该登录文件的应用。运行中的任务可能继续沿用原登录。若宿主仍显示旧账号，请在任务结束后自行重启。插件只能核对 CLI 登录，无法核对实际账单或同邮箱下的不同组织。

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
- 点主页账号下的更新时间或快捷面板该账号右侧的刷新图标，只查询这一个账号。「刷新登录」仅核对身份，保留同一账号已有的额度时间。打开面板、切换工作区或额度过期时均不会自动连接 SSH。
- 推荐只比较所选设备的当前账号与可切换的备用账号。各设备共用「本机管理」里的推荐方式、保留线和 Antigravity 额度组。按顺序推荐时，配对设备优先当前账号，然后按备用编号选择。可用状态未知、读取失败或额度过期的账号不参与推荐。
- 查询失败时保留能确认归属的历史结果。请检查目标设备上相应的官方 CLI、登录和网络，再点「刷新额度」。如果提示登录变化，先刷新整台设备。
- 从账号行选择「添加到其他设备」，选定目标并独立授权相同邮箱。也可以在目标设备页直接添加账号。插件不发送登录文件。需要时请在官方账户中允许设备码登录。
- 「待授权」表示无法确认该备用登录。点「重新授权」，核对设备和备用编号，在终端完成登录后刷新。验证通过才会更新所选备用位置，其他登录保持不变。
- 远端切换需要在终端输入 `YES`。完成后点「刷新登录」。回执不确定时先核对当前登录，避免重复操作。

## 支持范围和数据

- 支持文件形式的个人登录。切换要求两个登录文件在同一磁盘、仅本人可读写，且都能核对邮箱。钥匙串登录、API 密钥和共享文件不适用。
- 远端切换需要 macOS 或支持 `renameat2` 的 Linux。远端连接和终端交互依赖运行 CodexHost 的 Mac，Web 浏览器所在设备可以不同。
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
```

构建产物为 `dist/account-switchboard.zip`。前端测试需要 Chrome，宿主测试需要已安装 CodexHost CLI 的 Mac。测试程序使用临时 HOME、演示账号和模拟配对设备。通过 `PREVIOUS_ZIP` 可指定旧版安装包验证升级与回退。`npm run preview` 仅从演示数据生成截图。

0.9.1 已在 macOS 的 CodexHost Web 0.44.1 和 0.44.2 隔离实例上验证。桌面端、真实远程网络和第三方授权服务未纳入这次自动化验证。

## English

Account Switchboard is a community extension for a macOS CodexHost host. Compare cached Codex and Antigravity quotas on your Mac or a selected paired device, sign in separately on each device, and confirm account changes. Import the release ZIP and choose Refresh quotas to query the CLI on the selected device. Refresh sign-ins checks identities only. No quota polling occurs in the background. File-based sign-ins only. The backend runs local commands and can use existing key-based SSH pairings. Review [permissions and data handling](SECURITY.md) before enabling it.
