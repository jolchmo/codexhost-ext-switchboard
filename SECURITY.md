# 权限与数据说明

账号调度台具有读写本机登录文件的能力。请只在自己管理的 Mac 和受信任的 CodexHost 环境启用。仅把宿主访问权交给有权操作这些账号的人。界面确认用于防止误操作，不能代替宿主访问控制。

## 命令与触发条件

发布包中只有 `backend/index.mjs` 使用 Node 的 `child_process`。它由下列源码打包生成。界面传递操作名、账号和设备标识以及限定操作的短时凭据，不提供运行用户自定义命令或读取任意路径的接口。

| 操作 | 后端行为 | 可核查源码 |
| --- | --- | --- |
| 打开面板、切换设备或工具 | 读取账号配置、已有配对记录和内存中的上次结果。无缓存时等待用户刷新。 | [index](backend/index.mjs) · [views](backend/views.mjs) |
| 刷新登录或额度 | 本机按账号调用 `codex login status`、`codex app-server` 或 `agy login --status`、`agy usage --json`。确认切换时也会重新读取身份。 | [runtime](backend/runtime.mjs) · [router](backend/router.mjs) |
| 添加或重新登录 | 创建独立目录，使用 `/usr/bin/open` 在 Mac Terminal 打开限定的登录命令，由用户完成官方授权。启动文件仅本人可执行，启动时自行移除。 | [runtime](backend/runtime.mjs) |
| 本机切换 | 核对一次性凭据、双方邮箱、文件类型、所有权、权限与设备号。通过系统 Python 调用 macOS 的 `renamex_np(RENAME_SWAP)`，交换两个登录文件，随后核对双方登录。 | [default](backend/default.mjs) · [identity](backend/identity.mjs) |
| 配对设备操作 | `/usr/bin/ssh` 连接已有密钥配对，严格校验主机密钥，关闭 SSH 认证代理转发和端口转发。目标端 Python 验证节点身份后完成所选操作。 | [remote](backend/remote.mjs) · [device program](backend/device-program.mjs) |
| 刷新配对设备额度 | 选定设备上的 `codex app-server` 先读身份，再调用 `account/rateLimits/read`。Antigravity 使用 `agy login --status` 和 `agy usage --json`。单账号刷新仅在目标账号的 HOME 下调用 CLI。 | [device program](backend/device-program.mjs) · [paired views](backend/paired-views.mjs) |
| 移出远端备用账号 | `/usr/bin/osascript` 在 Mac 显示确认框，默认取消。确认后只停用对应列表标记，保留登录文件。 | [retire](backend/retire.mjs) |

每台设备独立授权。远端 Codex 使用设备码登录，Antigravity 使用无浏览器登录。需要在目标端核对所选账号时会传递邮箱的 SHA-256 摘要。SSH 读回账号邮箱、状态和备用位置的校验信息。点击「刷新额度」时还会返回各周期的剩余百分比、重置时间及可用状态。原始 CLI 响应、登录凭据、点数明细和账单信息不会随额度查询回传。调度台在目标端和 Mac 端分别检查字段，按配对身份、工具和账号区分内存缓存。远端切换必须在终端确认，脚本仅交换目标机器上的文件。

官方 CLI 可能连接其服务提供方。插件没有遥测、独立网络服务或第三方登录同步服务。它不会扫描其他账号管理器，不提供上传登录文件、跨设备传送登录文件、永久删除已有备用登录或控制共享宿主进程的功能。若保留了早期的旧实例，插件只检查其运行状态以阻止冲突操作。

## 数据保留与退出

- 插件数据位于宿主分配的 `host-extension-data/account-switchboard/`。`pool.json` 保存账号备注、顺序和调度设置，也可能含用于匹配账号的摘要。`profiles/` 保存本机备用账号的独立 HOME。目标设备使用 `linked/` 保存远端备用账号。
- 本机当前登录由官方 CLI 管理。Codex 使用 `CODEX_HOME/auth.json` 或 `~/.codex/auth.json`，Antigravity 使用 `~/.gemini/antigravity-cli/antigravity-oauth-token`。备用目录中也可能有登录文件。请保护整个目录，不要分享备份或将它提交到代码仓库。
- 界面会接收账号邮箱和额度摘要。隐藏邮箱仅改变展示。浏览器保存入口位置、工具偏好、隐私开关和视图变更通知。完整登录文件和令牌不传给页面。额度快照只保存在内存，重新加载后可能需要刷新。
- 可选的本地 `device-network.json` 仅为匹配节点、主机、用户和端口的配对设置目标机器自己的回环 HTTP 代理。页面无法指定代理。只有受信任的本机用户应能修改配置。
- 移出列表不会注销账号。需要退出时，请在对应的 CLI 或服务提供方管理登录。卸载前先核对当前登录、需要保留的历史与备用目录。已存在的登录和会话可能在插件停用后继续有效。

## 使用限制

核对依据是 CLI 报告的邮箱。同邮箱的不同组织无法区分。请在切换前结束相关任务并暂停其他切换工具。插件不会替你终止运行中的任务。如果核对结果不明确，先在目标设备检查并刷新，确认账号后再开始新任务。

测试用例中的登录、主机名、终端确认与 SSH 连接均为演示数据。开发辅助脚本不会进入安装包。`scripts/install-local.mjs` 仅供开发者主动安装到本机回环地址上的 Web 宿主，它会使用该宿主的本地授权。

## 反馈问题

公开报告只需插件版本、宿主版本、平台和脱敏后的复现步骤。不要附加登录文件、令牌、设备码、带登录参数的 URL、完整邮箱、SSH 配置或未处理的日志。涉及敏感细节时请先联系维护者安排私下沟通。
