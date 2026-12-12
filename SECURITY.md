# 账号调度台权限与数据说明

账号调度台可在各设备上读写本机的登录文件，并在两次确认后重启配对设备的 CodexHost 共享后台。请只在自己管理的 Mac 和受信任的 CodexHost 环境启用。仅把宿主访问权交给有权操作这些账号的人。界面确认用于防止误操作，不能代替宿主访问控制。

## 命令与触发条件

发布包中只有 `backend/index.mjs` 使用 Node 的 `child_process`。它由下列源码打包生成。界面传递操作名、账号和设备标识以及限定操作的短时凭据，不提供运行用户自定义命令或读取任意路径的接口。

| 操作 | 后端行为 | 可核查源码 |
| --- | --- | --- |
| 打开面板、切换设备或工具 | 读取账号配置、已有配对记录和内存中的上次结果。无缓存时等待用户刷新。 | [index](backend/index.mjs) · [views](backend/views.mjs) |
| 刷新登录或额度 | 本机按账号调用 `codex login status`、`codex app-server` 或 `agy login --status`、`agy usage --json`。确认切换时也会重新读取身份。 | [runtime](backend/runtime.mjs) · [router](backend/router.mjs) |
| 添加或重新登录 | 在独立目录启动官方 CLI，使用浏览器和 Mac 系统窗口。窗口与 CLI 都有时限。不会创建终端启动脚本。 | [runtime](backend/runtime.mjs) · [authorization](backend/authorization.mjs) · [device auth](backend/device-auth.mjs) |
| 本机切换 | 核对一次性凭据、双方邮箱、文件类型、所有权、权限与设备号。通过系统 Python 调用 macOS 的 `renamex_np(RENAME_SWAP)`，交换两个登录文件，随后核对双方登录。 | [default](backend/default.mjs) · [identity](backend/identity.mjs) |
| 配对设备操作 | `/usr/bin/ssh -T` 连接已有密钥配对，严格校验主机密钥，关闭 SSH 认证代理转发和端口转发。目标端 Python 验证节点身份后完成所选操作。 | [remote](backend/remote.mjs) · [device program](backend/device-program.mjs) |
| 刷新配对设备额度 | 选定设备上的 `codex app-server` 先读身份，再调用 `account/rateLimits/read`。Antigravity 使用 `agy login --status` 和 `agy usage --json`。单账号刷新仅在目标账号的 HOME 下调用 CLI。 | [device program](backend/device-program.mjs) · [paired views](backend/paired-views.mjs) |
| 核对 Codex 后台账号 | 在相应设备上读取仅本人可读的后台记录，向该设备本地记录指定的回环端口发送 `codexhost/account/refresh`。仅提取当前账号邮箱和状态。 | [host](backend/host.mjs) · [host program](backend/host-program.mjs) |
| 远端切换和重启 | 主页面或快捷面板确认后，使用独立的一次性凭据，在 Mac 系统弹窗再次确认。目标设备加锁核对并交换登录，按选择调用同一安装的原生 `host restart-existing`。 | [remote](backend/remote.mjs) · [switch](backend/switch-remote.mjs) · [host program](backend/host-program.mjs) |
| 移出远端备用账号 | `/usr/bin/osascript` 在 Mac 显示确认框，默认取消。确认后只停用对应列表标记，保留登录文件。 | [retire](backend/retire.mjs) |

每台设备独立授权。远端 Codex 使用设备码登录，Antigravity 使用无浏览器登录。需要在目标端核对所选账号时会传递邮箱的 SHA-256 摘要。SSH 读回账号邮箱、状态和备用位置的校验信息。点击「刷新额度」时还会返回各周期的剩余百分比、重置时间及可用状态。原始 CLI 响应、登录凭据、点数明细和账单信息不会随额度查询回传。调度台在目标端和 Mac 端分别检查字段，按配对身份、工具和账号区分内存缓存。远端切换需要在 Mac 系统窗口确认，只交换目标机器上的登录文件。

授权交互使用单独的进程管道。远端 Codex 调用 [官方 App Server 的设备码流程](https://developers.openai.com/codex/app-server/#authentication)，一次性设备码经现有 SSH 连接到达 Mac 授权窗口。只打开固定的 `https://auth.openai.com/codex/device`。远端 Antigravity 使用 `agy login --no-browser`，Mac 仅接收 Google 官方 OAuth 入口，系统窗口将用户提交的一次性授权码通过同一 SSH 连接交给目标 CLI。请只在自己信任的配对设备上操作，核对浏览器的账号和授权对象。

设备码、授权链接和一次性授权码不进入插件页面、任务状态、命令行参数或插件日志。调度台不会自动复制这些内容到剪贴板。官方页面仍可出现在浏览器历史中。Mac 授权窗口约五分钟后超时。保存前再次核对目标配对、登录身份及必要的目录状态。取消或连接在保存确认前中断时，清理未完成的登录目录。保存后未收到回执时需核对目标设备。

官方 CLI 可能连接其服务提供方。插件没有遥测、独立网络服务或第三方登录同步服务。它不会扫描其他账号管理器，不提供上传登录文件、跨设备传送登录文件或永久删除已有备用登录的功能。若保留了早期的旧实例，插件只检查其运行状态以阻止冲突操作。

## 后台账号核对与远端重启

- 只有点击刷新、核对切换或重启时才查询 CodexHost。回环连接固定使用 `127.0.0.1`，端口和授权来自同一用户的服务记录。目标设备上的授权信息、进程号、原始答复、会话内容和路径不会传回页面。远端摘要包含邮箱、状态、重启支持标记和用于防止误操作的后台实例摘要。插件不读取会话日志。
- 只有密钥 SSH 配对且目标节点与本机不同才提供重启。远端操作需要在网页查看影响，再在 Mac 上点「已确认空闲，切换并重启」或「已确认空闲，重启」。确认凭据仅对应当前视图、操作和设备，90 秒过期。Mac 弹窗默认取消，65 秒无响应也取消。插件不会自行核查运行中的任务。
- 执行前重新核对节点、安装、设备登录、后台实例和后台账号状态。SSH 环境中 `CODEX_HOME` 指向其他目录或标准目录为符号链接时不提供重启。目标程序在设备上加锁并调用对应的原生启动器。插件不会读取目标进程的环境变量，无法发现或复原全部自定义启动选项。若重启时连接中断，后台可能仍在完成重启。先看目标设备并刷新登录，插件不会自动重发。远端重启可能中断所有共用该后台的任务。插件没有本机后台重启或整机重启入口。
- 切换页默认勾选可用的远端重启选项，用户可以改为仅切换登录。两种确认凭据不能互换。组合操作发现后台已与目标邮箱一致时跳过重启。用户在两个邮箱一致的情况下单独确认重启，仍会执行重启。设备使用自定义 Codex 目录、非标准启动参数或其他安装方式时，请优先在设备上自行核对和操作。

### Linux 启动器检查

非交互 SSH 能找到 Node.js 但找不到 `codexhost` 时，插件只检查已核实的 Node 安装目录中的 `bin/codexhost`。该路径必须是指向同一 npm 安装中官方 CLI 包装脚本的符号链接，且平台包、版本、运行时、文件和目录权限均符合要求。如果 PATH 已指向其他安装，拒绝重启。插件不会加载 shell 配置或写入远端 PATH。

这条备用检查在目标设备本地核对 Linux 进程的归属、`/proc/<pid>/exe` 以及最多 32 KiB 的启动参数。检查运行时路径和明确指定的登录、数据目录。原始启动参数和进程路径不记录、不回传。检查失败只向界面传递限定的原因代码。执行时仍使用当前安装的绝对路径，保留重启前的身份复核、设备锁和二次确认。

## 数据保留与退出

- 插件数据位于宿主分配的 `host-extension-data/account-switchboard/`。`pool.json` 保存账号备注、顺序和调度设置，也可能含用于匹配账号的摘要。`profiles/` 保存本机备用账号的独立 HOME。目标设备使用 `linked/` 保存远端备用账号。
- 本机当前登录由官方 CLI 管理。Codex 使用 `CODEX_HOME/auth.json` 或 `~/.codex/auth.json`，Antigravity 使用 `~/.gemini/antigravity-cli/antigravity-oauth-token`。备用目录中也可能有登录文件。请保护整个目录，不要分享备份或将它提交到代码仓库。
- 界面会接收账号邮箱和额度摘要。隐藏邮箱仅改变展示。浏览器保存入口位置、工具偏好、隐私开关和视图变更通知。完整登录文件和令牌不传给页面。额度快照只保存在内存，重新加载后可能需要刷新。
- 可选的本地 `device-network.json` 仅为匹配节点、主机、用户和端口的配对设置目标机器自己的回环 HTTP 代理。页面无法指定代理。只有受信任的本机用户应能修改配置。
- 移出列表不会注销账号。需要退出时，请在对应的 CLI 或服务提供方管理登录。卸载前先核对当前登录、需要保留的历史与备用目录。已存在的登录和会话可能在插件停用后继续有效。

## 使用限制

设备登录和后台账号都按报告的邮箱核对。同邮箱的不同组织无法区分，单次扣费归属也无法核实。请在切换和重启前结束相关任务并暂停其他切换工具。如果核对结果不明确，先在目标设备检查并刷新，确认账号后再开始新任务。

测试用例中的登录、主机名、系统弹窗与 SSH 连接均为演示数据。开发辅助脚本不会进入安装包。`scripts/install-local.mjs` 仅供开发者主动安装到本机回环地址上的 Web 宿主，它会使用该宿主的本地授权。

## 反馈问题

公开报告只需插件版本、宿主版本、平台和脱敏后的复现步骤。不要附加登录文件、令牌、设备码、带登录参数的 URL、完整邮箱、SSH 配置或未处理的日志。涉及敏感细节时请先联系维护者安排私下沟通。
