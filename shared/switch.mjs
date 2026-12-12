import {accountName} from './changes.mjs'

export const switchLabel='切换到此账号'
export const runningNote='请先结束相关任务。正在运行的任务可能仍使用原账号。'

// A verified CLI login tells us which identity was selected, not what a running
// process has cached or whether the provider will charge for a specific request.
export function usageNotice(kind){
  return kind==='agy'
    ?'切换生效后，新任务按此 Google 账号的方案消耗额度和计费。使用独立 API 密钥的请求除外。'
    :'切换生效后，新任务的额度消耗和费用计入此账号或所属工作区。'
}

export function switchSummary(kind,current,target,hidden){
  const name=row=>String(accountName(row,hidden)).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
  return `<div class="sb-switch-pair">
    <div><small>当前账号</small><strong>${name(current)}</strong></div>
    <span aria-hidden="true">→</span>
    <div><small>切换到</small><strong>${name(target)}</strong></div>
  </div><p class="sb-billing">${usageNotice(kind)}</p>`
}
