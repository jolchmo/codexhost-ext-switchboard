import {restartHint} from './restart-info.mjs'
import {stale} from './quota.mjs'
import {request} from './request.mjs'
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')

export function hostState(data,now=Date.now()){
  const main=data?.accounts?.find(a=>a.primary)
  const report=main?.host
  const old=!!report&&(!Number.isFinite(report.checked)||stale(report,now))
  const known=!data?.failed&&report?.state==='known'&&!!report.email&&!!main?.email
  const mismatch=known&&report.email.toLowerCase()!==main.email.toLowerCase()
  const restart=!!(data?.remote&&data.kind==='codex'&&data.viewId&&known&&report?.supported===true&&!report.restartReason&&report.generation)
  const status=!known?'pending':old?'cached':mismatch?'different':'same'
  const label=known?(old?'上次':'')+(mismatch?'账号不一致':'账号一致'):
    !data?.failed&&report?.state==='offline'?(old?'上次未检测到后台':'未检测到后台'):'后台待核对'
  const detail=known&&old?'这是上次的核对结果，请刷新后再判断。':
    mismatch?'新任务可能仍消耗后台账号的额度。'+(data.remote&&!restart?'':'请先结束任务，再'+(data.remote?'重启远端后台':'手动重启本机 CodexHost')+'并核对。'):
    known?'':
    data?.failed?'请刷新登录后再操作。':!main?.email?'尚未确认设备登录。':
    report?.state==='offline'?'请确认这台设备的 CodexHost 已启动。':'无法确认后台登录，请在 CodexHost 设置中核对账号。'
  return {main,report,known,old,mismatch,restart,status,label,detail}
}
export function hostStrip(data,hidden,{compact=false,disabled=false,waiting=false}={}){
  if(data?.kind!=='codex')return ''
  const {main,report,known,old,mismatch,restart,status,label,detail}=hostState(data)
  if(!main||main.status==='unread')return ''
  if(waiting||data.awaitingLogin)return '<div class="sh-state pending" role="status"><b>后台待核对</b><span>请点「刷新登录」核对设备和后台账号。</span></div>'
  const email=value=>!value?'未确认':hidden?'邮箱已隐藏':esc(value)
  const time=report?.checked&&!data.failed?new Date(report.checked).toLocaleString('zh-CN',{
    ...(new Date(report.checked).toDateString()===new Date(Date.now()).toDateString()?{}:{month:'numeric',day:'numeric'}),
    hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}):''
  const explanation='设备登录由 CLI 读取，后台账号由运行中的 CodexHost 报告。这里只比较邮箱，无法确认单次请求的计费归属。'
  const unavailable=data.remote&&known&&!restart
  const hint=unavailable?'无法在这里重启。'+restartHint(report)+(mismatch?'请在目标设备手动处理，或修复后刷新登录。':'请检查后刷新登录。'):''
  return `<div class="sh-state ${status}" role="region" aria-label="Codex 登录核对">
    <div class="sh-title" title="${explanation}" aria-description="${explanation}"><b>${label}</b>${time?'<small>'+esc(time)+' 核对</small>':''}</div>
    <div class="sh-identity"><span>${data.failed?'上次登录':'设备登录'}</span><strong>${email(main.email)}</strong></div>
    <div class="sh-identity"><span>后台账号</span><strong>${email(data.failed?'':report?.email)}</strong></div>
    ${restart?`<button type="button" class="sh-restart" ${compact?'data-act':'data-device'}="reviewHost" ${disabled?'disabled':''} aria-label="重启远端 CodexHost">重启远端后台…</button>`:''}
    ${detail||hint?'<p>'+esc([detail,hint].filter(Boolean).join(' '))+'</p>':''}
  </div>`
}
export function hostReview(data,hidden,device,compact=false){
  const {main,report,known,mismatch}=hostState(data)
  const target=main?.email&&!hidden?' · 设备登录 '+esc(main.email):''
  const current=report?.email&&!hidden?'上次核对的后台账号为 '+esc(report.email)+'。':''
  const attr=compact?'data-act':'data-device'
  return `<div class="sh-confirm" role="region" aria-label="重启远端 CodexHost">
    <strong>重启远端 CodexHost？</strong><div>${esc(device)}${target}</div>
    ${known&&!mismatch?'<p>上次核对的邮箱一致。确认后仍会重启后台，重新加载登录。</p>':''}
    <p>${current}将读取这台设备的 ~/.codex 登录。所有工作区会短暂断开，运行中的任务会中断。</p>
    <p>请确认远端任务已结束。仅重启共享后台。自定义目录或启动参数请在设备上手动处理。</p>
    <div class="sh-controls"><button type="button" ${attr}="cancel">取消</button><button type="button" ${attr}="confirmHost">在 Mac 上确认重启</button></div>
  </div>`
}
export async function requestRestart(api,scope,kind,data,stillHere){
  const intent='reloadHost'
  const params={scope,kind,viewId:data?.viewId,id:'codex'}
  if(!hostState(data).restart||!scope?.startsWith('remote-peer:')||data.scope&&data.scope!==scope||kind!=='codex'||!stillHere())
    throw Object.assign(Error('invalid'),{notice:'目标设备已变化，未重启。请刷新登录。'})
  const approval=await api.backend.invoke('snapshot',{...params,intent})
  if(!approval?.ticket||!stillHere())throw Object.assign(Error(),{notice:'设备或登录已变化，未重启。请刷新登录。'})
  return request(api,'devices',{...params,op:intent,ticket:approval.ticket})
}
