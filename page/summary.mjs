import {choose, eligible, percent, stale} from '../shared/quota.mjs'

const strategies = {balance: '余量优先', priority: '按顺序推荐', manual: '手动选择'}

export function summary({accounts, mode, reserve, remote}, now = Date.now()) {
  const candidates = accounts.filter(row => row.primary || row.ticket || (remote && row.canSwitch))
  const picked = choose(candidates, mode, reserve, now)
  const count = candidates.filter(row => eligible(row, reserve, now)).length
  const old = accounts.some(row => !row.pending && !row.paused && stale(row, now))
  const strategy = strategies[mode]
  const metaParts = mode === 'manual' ? [strategy] : [strategy, '保留 ' + reserve + '%', count + ' 个符合条件']
  let reason
  if (mode === 'manual') reason = '按需选择账号，确认后才会切换'
  else if (picked) {
    const why = mode === 'priority' ? '按顺序首个符合条件' : '可用余量最高'
    const limiting = picked.windows?.find(w => w.left === picked.left)
    const period = limiting?.label === '周' ? '每周' : limiting?.label === '额度' ? '' : limiting?.label ?? ''
    reason = why + '，' + period + '额度剩余 ' + percent(picked.left)
  } else if (remote && !accounts.some(row => row.primary && row.email)) reason = '请先核对这台设备的当前登录'
  else if (remote && accounts.some(row => row.quotaProblem)) reason = '额度读取失败，点「刷新额度」重试'
  else if (remote && candidates.every(row => row.status === 'signed')) reason = '点「刷新额度」后比较这台设备上的账号'
  else if (old) reason = '部分数据已过期，刷新后再比较'
  else if (accounts.every(row => row.paused || row.pending)) reason = '账号均已暂停推荐或待验证'
  else if (candidates.some(row => !row.paused && row.status === 'ready' && row.left <= reserve)) reason = '可选账号的余量均未超过保留线'
  else if (accounts.some(row => row.status === 'empty')) reason = '暂无额度充足且可切换的账号'
  else reason = '请检查当前登录、账号状态和额度'
  if (picked && old) reason += '，已排除过期数据'
  else if (picked && remote && candidates.some(row => row.email && ['unknown','signed'].includes(row.status)))
    reason += '，仅比较已核实的额度'
  return {picked, meta:metaParts.join(' · '), metaParts, reason}
}

export function statusText(row, local, now = Date.now()) {
  if (row.status === 'unread') return '尚未读取登录'
  if (row.pending) return '待验证'
  if (row.status === 'missing') return '未找到 CLI'
  if (row.status === 'login') return '待登录'
  if (!row.email) return ({NETWORK:'工作区网络查询失败',TIMEOUT:'身份查询超时',AUTH:'登录需要重新授权',CLI:'CLI 未返回身份'})[row.problem] || '身份未确认'
  if (row.quotaProblem) return ({NETWORK:'额度查询网络异常',TIMEOUT:'额度查询超时',AUTH:'请在设备上核对额度授权',CLI:'未能读取额度'})[row.quotaProblem] || '额度未知'
  if (!local && !row.windows) return '已登录'
  if (row.online) return '旧实例运行中'
  if (stale(row, now)) return '待刷新'
  if (row.status === 'empty') return '额度耗尽'
  if (row.status === 'unknown') return row.windows?.length?'可用状态未知':'额度未知'
  return '已登录'
}
