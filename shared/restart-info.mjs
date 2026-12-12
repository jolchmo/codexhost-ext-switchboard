// Only a fixed reason code crosses SSH and the host IPC. No command line,
// paths, versions or error strings from the target are rendered.
const issues={
  NODE:'SSH 环境找不到后台正在使用的 Node.js。',
  NO_LAUNCHER:'找不到与当前后台配套的 CodexHost 启动器。',
  LAUNCHER:'找到的 CodexHost 启动器与当前后台不匹配。',
  LAYOUT:'无法确认当前后台属于受支持的 CodexHost 安装。',
  LOGIN_HOME:'登录目录非标准、缺失或使用了符号链接。',
  DATA_HOME:'后台数据目录与标准目录不一致。',
  PROCESS:'无法核实正在运行的进程与这套安装相符。',
  VERSION:'CodexHost 安装版本与当前后台不一致。',
  PERMISSION:'无法验证安装文件和目录的归属或权限。',
  INCOMPLETE:'当前 CodexHost 安装缺少必要文件。',
  PAIR:'无法确认配对目标与本机是两台不同的设备。',
  UNVERIFIED:'无法核实远端 CodexHost 安装。'
}

export function knownIssue(code){
  return typeof code==='string'&&Object.hasOwn(issues,code)
}
export function restartHint(report){
  if(report?.state==='offline')return '未检测到正在运行的远端后台。'
  if(!report||report.state!=='known')return '未能核对后台账号，请刷新登录。'
  return knownIssue(report.restartReason)?issues[report.restartReason]:issues.UNVERIFIED
}
