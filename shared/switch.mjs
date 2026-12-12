import {restartHint} from './restart-info.mjs'
import {hostState} from './host-status.mjs'
import {request} from './request.mjs'
import {accountName} from './changes.mjs'

export const switchLabel='切换到此账号'
export const runningNote='请先结束相关任务。正在运行的任务可能仍使用原账号。'

// A verified CLI login tells us which identity was selected, not what a running
// process has cached or whether the provider will charge for a specific request.
export function usageNotice(kind){
  return kind==='agy'
    ?'切换生效后，新任务按此 Google 账号的方案消耗额度和计费。使用独立 API 密钥的请求除外。'
    :'切换只更新设备登录。请核对后台账号后再开始新任务，额度和费用取决于实际使用的账号或工作区。'
}

export function switchSummary(kind,current,target,hidden,combined=false){
  const name=row=>String(accountName(row,hidden)).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
  return `<div class="sb-switch-pair">
    <div><small>设备登录</small><strong>${name(current)}</strong></div>
    <span aria-hidden="true">→</span>
    <div><small>切换到</small><strong>${name(target)}</strong></div>
  </div><p class="sb-billing">${combined?'核对后台账号后再开始新任务。额度和费用取决于实际使用的账号或工作区。':usageNotice(kind)}</p>`
}

export function switchAction(data,restart){
  if(!data?.remote)return '确认切换'
  if(data.kind==='agy')return '在 Mac 上确认切换'
  return restart?'切换并重启':'仅切换登录'
}

export function switchDetails(data,restart){
  if(!data?.remote||data.kind!=='codex')return `<p class="sb-impact">${runningNote} 共用此登录的应用也会受影响，原账号保留为备用。</p>`
  const {restart:available,report}=hostState(data)
  const toggle=`<label class="sb-restart-option"><input data-restart type="checkbox" ${available?restart?'checked':'':'disabled'}><span>切换后重启远端 CodexHost</span></label>`
  const effect=!available?restartHint(report)+'本次只能切换登录，后台可能继续使用原账号。':
    restart?'请先结束任务。所有工作区会短暂断开，运行中的任务会中断。':'后台可能继续消耗原账号的额度。'
  return `${toggle}<p class="sb-switch-impact">${effect}</p><p class="sb-impact">原账号保留为备用。下一步在 Mac 上确认。</p>`
}

// Mint an approval for this device, profile, view and exact mode only when
// the user confirms. A cached list or login-only approval cannot restart a Host.
export async function requestRemoteSwitch(api,scope,kind,data,id,restart,stillHere,onProgress){
  const invalid=()=>Object.assign(Error(),{notice:'设备或账号已变化，请刷新登录后重新选择。'})
  if(!data?.remote||data.failed||kind!==data.kind||!scope?.startsWith('remote-peer:')||data.scope&&data.scope!==scope||
    !data.viewId||!id||restart&&!hostState(data).restart||!stillHere())throw invalid()
  const params={scope,kind,id,viewId:data.viewId}
  const approval=await api.backend.invoke('snapshot',{...params,intent:restart?'switchRestart':'switch'})
  if(!approval?.ticket||!stillHere())throw invalid()
  return request(api,'devices',{...params,op:'switch',mode:restart?'restart':'login',ticket:approval.ticket},onProgress)
}
