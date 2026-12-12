import {request as invokeTask} from '../shared/request.mjs'
import {accountAlias, accountName, changed, setHiddenEmail} from '../shared/changes.mjs'
import {switchAction,switchDetails,requestRemoteSwitch,switchLabel,switchSummary} from '../shared/switch.mjs'
import {onExpiry, percent, stale, switchWarning} from '../shared/quota.mjs'
import {hostState,hostStrip,hostReview,requestRestart} from '../shared/host-status.mjs'
import {summary, statusText} from './summary.mjs'
import {bindPosition} from '../shared/position.mjs'
import {icon} from './icons.mjs'
import {quotaColumns} from './usage.mjs'
import {recoveryReview} from './recovery.mjs'
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
function button(op,title,id='',cl='',accessible=''){
  const state=op==='kind'?` aria-pressed="${cl==='selected'}"`:''
  const description=accessible?` title="${esc(accessible)}" aria-label="${esc(accessible)}"`:''
  return `<button type="button" data-device="${op}" data-id="${esc(id)}" class="${cl}"${state}${description}>${title}</button>`
}
const toolButton=(op,symbol,label,cl='')=>button(op,icon(symbol)+'<span>'+label+'</span>','',cl,label)
const shortDeviceName=d=>d.scope==='local'?'本机 Mac':d.label.split('@').at(-1).replace(/:\d+$/,'')

export function devices(root,api,active,initialKind,privacy,manage,selected=active){
  const box=document.createElement('div')
  box.className='sb-board'
  const position=bindPosition(box)
  root.replaceChildren(box)
  let scope=selected,kind=initialKind,hidden=privacy,list=[],rows=[],ticket='',panel,notice='',busy=false,serial=0
  let data,refreshing='',returnId='',pendingDevice='',failed=false,stopTimer=()=>{},closed=false,reloadAfter=false
  const invoke=(op,params={},progress)=>invokeTask(api,'devices',{scope,kind,op,...params},progress)
  const label=s=>esc(list.find(d=>d.scope===s)?.label||'选择设备')
  const name=a=>esc(accountName(a,hidden))
  const tool=()=>kind==='codex'?'Codex':'Antigravity'
  function review(){
    const {op,id,target}=panel
    const a=rows.find(r=>r.id===id)
    if(['reauth','retire'].includes(op))return recoveryReview(panel,a,label(scope),tool(),name,button)
    const from=rows.find(r=>r.primary)
    const restart=!!panel.restart
    const link=op==='link'
    const titles={link:'添加到其他设备',switch:'切换账号',add:'添加备用账号'}
    const details=op==='switch'?switchDetails(data,restart):'<p class="sb-impact">在浏览器中独立授权。完成后自动核对备用登录，设备当前账号不变。</p>'
    const caution=op==='switch'?switchWarning(a,data.reserve):''
    return `<div class="sb-review" role="region" aria-label="${titles[op]}"><section><h3>${titles[op]}</h3>${button('cancel','取消')}</section>
    <small>${label(scope)} · ${tool()}${link?' · '+name(a):''}</small>
    ${link?`<label>目标设备 <select aria-label="目标设备"><option value="">请选择…</option>${list.filter(x=>x.scope!==scope).map(x=>`<option value="${esc(x.scope)}" ${target===x.scope?'selected':''}>${label(x.scope)}</option>`).join('')}</select></label>
    ${target?`<p class="sb-impact">在浏览器中用所选邮箱独立授权。两端当前登录不变，登录文件留在各自设备上。</p>
      ${button('authorize','在目标设备独立登录','','primary')}`:''}`:`${op==='switch'?switchSummary(kind,from,a,hidden,restart):''}${details}${caution?'<p class="sb-warning">'+esc(caution)+'</p>':''}${button('confirm',op==='switch'?switchAction(data,restart):'在浏览器中授权','','primary')}`}</div>`
  }
  function recommendation(info){
    const {picked,meta,reason}=info
    const heading=data.mode==='manual'?'手动选择账号':!picked?'暂无推荐':picked.primary?(kind==='codex'?'建议使用设备登录账号':'建议继续使用当前账号'):'推荐使用 '+name(picked)
    const group=kind==='agy'?(data.group==='claude'?'Claude / GPT':'Gemini')+' · ':''
    const [mode,reserved,count]=info.metaParts
    const settings=icon('sliders',15)+'<span>'+group+esc(mode)+
      (reserved?'<span class="sb-reserve"> · '+esc(reserved)+'</span>':'')+
      (count?'<span class="sb-eligible"> · '+esc(count)+'</span>':'')+'</span>'+icon('right',13)
    const indicator=picked?`<svg viewBox="0 0 48 48" fill="none" stroke-width="3.5" aria-hidden="true">
      <circle cx="24" cy="24" r="20"/><circle cx="24" cy="24" r="20" pathLength="100" stroke-dasharray="${picked.left} 100" stroke-linecap="round" transform="rotate(-90 24 24)"/>
      </svg><b>${esc(percent(picked.left))}</b>`:icon(data.mode==='manual'?'sliders':'refresh',21)
    return `<section class="sb-suggestion ${picked?'':'sb-neutral'}" aria-label="调度建议">
      <div class="sb-advice"><div class="sb-ring" aria-hidden="true">${indicator}</div>
        <div><strong>${heading}</strong><small>${esc(reason)}</small></div></div>
      <div class="sb-suggestion-actions">
        ${data.remote?`<span class="sb-policy" title="在本机管理中调整所有设备的推荐策略">${group}${esc(meta)}</span>`:
          button('strategy',settings,'','sb-adjust','调整策略，'+group+meta)}
        ${picked&&!picked.primary?button('suggested','切换到推荐账号',picked.id,'primary'):''}
      </div>
    </section>`
  }
  function deviceTab(d){
    const local=d.scope==='local',activeDevice=d.scope===active
    const host=shortDeviceName(d)
    if(scope==='unknown'){
      return `<button type="button" data-device="device" data-id="${esc(d.scope)}" class="sb-device-choice">
        <span class="sb-device-art">${icon(local?'laptop':'server',23)}</span>
        <span><b>${esc(host)}</b><small>${local?'查看额度、调度和管理账号':label(d.scope)}</small></span>${icon('right')}
      </button>`
    }
    const duplicate=!local&&list.some(x=>x!==d&&shortDeviceName(x)===host)
    return `<button type="button" data-device="device" data-id="${esc(d.scope)}" title="${label(d.scope)}"
      class="${d.scope===scope?'selected':''}" aria-pressed="${d.scope===scope}">
      ${icon(local?'laptop':'server',17)}<b>${duplicate?label(d.scope):esc(host)}</b>${activeDevice?'<small>当前工作区</small>':''}
    </button>`
  }
  function draw(){
    if(closed)return
    stopTimer()
    const local=scope==='local',current=rows.find(a=>a.primary)
    const unread=!!data?.unread||!!(local&&rows.length&&rows.every(a=>a.status==='unread'))
    const needMain=local&&current&&!current.email&&['missing','login'].includes(current.status)
    const info=rows.length&&!failed&&!unread&&!needMain&&!data?.awaitingLogin&&(local||ticket||busy)?summary(data):null
    if(info)stopTimer=onExpiry([...rows,...(current?.host?[current.host]:[])],draw)
    const waitingForLogin=data?.awaitingLogin||!local&&!ticket&&!busy&&!failed&&rows.length>0
    const check=hostState(data)
    const verified=kind!=='codex'||!failed&&!waitingForLogin&&check.status==='same'
    const host=hostStrip(failed&&data?{...data,failed:true}:data,hidden,{disabled:!!busy,waiting:waitingForLogin})
    const tab=(k,t)=>button('kind',t,k,kind===k?'selected':'')
    const usage=quotaColumns(rows)
    const row=(a,i)=>{
      const canSwitch=!a.primary&&a.email&&current?.email&&a.email.toLowerCase()!==current.email.toLowerCase()&&(!local||a.ticket)
      const picked=info?.picked?.id===a.id
      const inHost=kind==='codex'&&!waitingForLogin&&!failed&&check.mismatch&&!check.old&&check.report.email.toLowerCase()===a.email?.toLowerCase()
      const backup=!local&&!a.primary
      const needsLogin=backup&&!a.email&&(a.problem==='AUTH'||a.status==='login')
      const status=needsLogin?'原邮箱无法确认 · 编号 '+a.id.slice(-6):statusText(a,local)
      const blocked=local&&!a.primary&&a.email&&!canSwitch&&!a.online?
        (!current?.email?'请先核对当前登录':current.email.toLowerCase()===a.email.toLowerCase()?'与当前账号相同':'暂不可切换'):''
      const alias=!hidden&&a.email&&local&&a.name!=='本机主账号'?accountAlias(a):''
      const extra=[alias,a.plan?.toUpperCase(),status,blocked,a.paused&&!a.pending?'暂停推荐':'',backup&&!a.revision?'请刷新后管理备用登录':''].filter(Boolean)
      const time=a.checked?new Date(a.checked).toLocaleTimeString('zh-CN',{hour12:false}):''
      const updating=busy==='refresh'&&(!refreshing||refreshing===a.id)
      const refresh=(local&&!a.pending||!local&&a.email&&!failed&&!!(ticket||busy))?`<button type="button" data-device="refreshOne" data-id="${esc(a.id)}"
        aria-label="刷新 ${name(a)} 的额度" class="sb-refresh" title="仅刷新此账号的额度">${icon('refresh',12)}${updating?(!local&&busyOp==='login'?'核对登录…':'刷新中…'):time?esc(time)+' 更新':'刷新额度'}</button>`:''
      const monogram=hidden||!a.email?icon('profile',19):esc(a.email.slice(0,1).toUpperCase())
      return `<div class="sb-entry ${a.primary?'live':''} ${updating?'updating':''}" aria-busy="${updating}">
        <div class="sb-who">
          <span class="sb-avatar tone-${i%4}" aria-hidden="true">${monogram}</span>
          <div><div class="sb-name"><strong>${name(a)}</strong>
            ${a.primary?`<em class="${verified?'sb-current':'sb-device-login'}">${waitingForLogin||failed?'上次登录':kind==='codex'||!a.email?'设备登录':'当前账号'}</em>`:needsLogin?'<em class="sb-auth">待授权</em>':picked?'<em class="sb-pick">推荐</em>':backup&&!a.email?'':'<em>备用</em>'}
            ${inHost?'<em class="sb-auth">后台账号</em>':''}</div>
            <small>${extra.map(esc).join(' · ')}</small>${refresh}
          </div>
        </div>
        <div class="sb-usage ${stale(a)||failed?'sb-old':''}">${usage(a)}</div>
        <div class="sb-row-actions ${backup?'sb-backup-actions':''}">
          ${canSwitch?button('switch',switchLabel,a.id):''}
          ${local&&!a.email&&a.status!=='unread'?button('manage','管理登录',a.id):''}
          ${a.email&&list.length>1?button('link','添加到其他设备',a.id,'sb-link'):''}
          ${needsLogin&&a.revision?button('reauth','重新授权',a.id,'primary'):''}
          ${backup&&a.revision?button('retire','移出列表',a.id,'sb-link sb-retire'):''}
        </div>
        ${panel?.id===a.id?review():''}
      </div>`
    }
    const loading=busy==='load'||busy==='action'
    const message=busy!=='action'?'正在核对设备和账号…':
      busyOp==='reloadHost'?'请在 Mac 上确认。正在等待远端重启和后台账号核对结果…':
      busyOp==='retire'?'请在 Mac 上确认移出备用账号。':
      ['add','link','reauth'].includes(busyOp)?'请在 Mac 上完成浏览器授权，或在授权窗口点「取消授权」。':
      busyOp==='switchRestart'?'请在 Mac 上确认。正在等待切换、重启和账号核对结果…':
      busyOp==='switch'&&!local?'请在 Mac 上确认，正在核对设备登录…':
      local&&busyOp==='switch'?'正在核对并切换本机登录…':'正在等待操作结果，请留意 Mac 上的系统窗口…'
    const devices=list.map(deviceTab).join('')
    const showReturn=scope!==active&&active!=='unknown'&&list.some(x=>x.scope===active)
    const identity=local?'本机账号':label(scope)
    const accountCount=rows.length?`<span class="sb-count" aria-label="${rows.length} 个账号">${rows.length}</span>`:''
    const tabs=`<div class="sb-tabs" role="group" aria-label="选择工具">${tab('codex','Codex')}${tab('agy','Antigravity')}</div>`
    const reading=busy==='refresh'&&!refreshing
    const tools=`<div class="sb-tools">
      ${toolButton('privacy',hidden?'eye':'hide',hidden?'显示邮箱':'隐藏邮箱')}
      ${!local&&unread?'':!local&&scope!=='unknown'?toolButton('refresh','profile',reading&&busyOp==='login'?'核对中…':'刷新登录')+
        toolButton('quota','refresh',reading&&busyOp==='quota'?'刷新中…':'刷新额度'):
        toolButton('refresh','refresh',reading?'正在刷新…':'刷新')}
    </div>`
    const follow=pendingDevice&&list.some(d=>d.scope===pendingDevice)
      ?button('checkTarget','查看 '+esc(shortDeviceName(list.find(d=>d.scope===pendingDevice))),pendingDevice):''
    const result=notice?`<div class="sb-note" role="status">${esc(notice)}${follow}${returnId?button('return','切回原账号',returnId):''}${!follow&&!local&&!busy&&!ticket&&rows.length?button('refresh','刷新登录'):''}</div>`:''
    const waiting=`<div class="sb-wait" role="status">${icon('refresh',19)}<span>${esc(phaseText||message)}</span></div>`
    if(scope==='unknown'){
      box.innerHTML=`<div class="sb-layout sb-start">
        <header><h1>选择设备</h1>${tools}</header>
        <div class="sb-toolbar">${tabs}<span>选择一台设备，查看它的 ${tool()} 账号。</span></div>
        ${result}${loading?waiting:`<aside aria-label="选择设备">${devices}</aside>`}
        <div class="sb-bottom">${position.render()}</div>
      </div>`
    }else box.innerHTML=`<div class="sb-layout">
      <header class="sb-head">
        <aside aria-label="选择设备">${devices||'<b>设备</b>'}</aside>${tools}
      </header>
      <div class="sb-main">
        <div class="sb-toolbar">
          ${tabs}
          <div class="sb-tools">${local?toolButton('manage','sliders','本机管理'):''}${toolButton('add','add','添加账号','sb-add')}</div>
        </div>
        ${result}
        ${loading?waiting:`
          ${panel?.op==='reviewHost'?hostReview(data,hidden,list.find(x=>x.scope===scope)?.label||'远端设备'):host}
          ${needMain?`<section class="sb-suggestion sb-neutral">
            <div class="sb-advice"><div class="sb-ring">${icon('laptop',21)}</div><div>
              <strong>${current.status==='missing'?'未找到 '+tool()+' CLI':'请先登录本机主账号'}</strong>
              <small>请在 Mac 上通过官方 ${tool()} CLI 完成登录，再点「刷新」核对当前账号。</small>
            </div></div></section>`:unread?`<section class="sb-suggestion sb-neutral sb-first">
            <div class="sb-advice"><div class="sb-ring">${icon(local?'laptop':'server',21)}</div><div>
              <strong>${local?'读取本机登录和额度':'读取配对设备的登录和额度'}</strong>
              <small>${local?'刷新时会调用本机 '+tool()+' CLI，结果仅缓存在内存中。':'仅在点击刷新时通过 SSH 调用设备上的 '+tool()+' CLI。登录凭据留在设备上。'}</small>
            </div></div>${local?button('refresh','刷新额度','','primary'):
              `<div class="sb-suggestion-actions">${button('refresh','仅刷新登录')}${button('quota','刷新额度','','primary')}</div>`}</section>`:info?recommendation(info):''}
          <div class="sb-list-head"><h1>${identity}</h1>${accountCount}
            ${showReturn?button('device',icon('back',14)+'回到当前工作区',active,'sb-return'):''}
          </div>
          ${panel?.op==='add'?review():''}
          ${rows.length?`<div class="sb-table ${local?'':'sb-remote'}">${[...rows].sort((a,b)=>Number(!!b.primary)-Number(!!a.primary)).map(row).join('')}</div>`:
            notice||unread?'':`<div class="sb-state">${icon('empty',28)}<h2>暂无 ${tool()} 账号</h2><p>可通过上方「添加账号」添加备用登录。</p></div>`}
          `}
      </div>
      <div class="sb-bottom">
        ${position.render()}
        ${ticket&&!unread&&kind==='agy'?'<small>若仍显示原账号，请在任务结束后自行重启宿主。</small>':''}
      </div>
    </div>`
    box.querySelectorAll('button[data-device]').forEach(b=>{
      const op=b.dataset.device
      b.disabled=op!=='privacy'&&(busy==='action'||(busy&&!['device','kind'].includes(op))||
        (!ticket&&['switch','link','confirm','authorize','reauth','retire','reviewHost','confirmHost'].includes(op))||
        (!local&&op==='add'&&!ticket))
    })
    const selected=box.querySelector('aside .selected')
    if(selected&&selected.parentElement.scrollWidth>selected.parentElement.clientWidth)
      selected.parentElement.scrollLeft=selected.offsetLeft-(selected.parentElement.clientWidth-selected.offsetWidth)/2
    if(panel)box.querySelector('.sb-review,.sh-confirm')?.scrollIntoView({block:'nearest'})
  }
  let busyOp='',phaseText=''
  async function load({action,refresh=false,quota=false,onlyId='',message='',sync=false}={}){
    const version=++serial,requestedKind=kind,approval=ticket
    const restart=action?.op==='reloadHost',remoteSwitch=action?.op==='switch'&&scope!=='local'
    const retain=(refresh||!!action)&&rows.length>0
    const original=rows.find(a=>a.primary)?.email
    const destination=rows.find(a=>a.id===action?.id)?.email
    let confirmed=false,unchanged=false
    returnId='';pendingDevice=''
    phaseText=''
    busy=action?'action':retain?'refresh':'load'
    busyOp=remoteSwitch&&action.restart?'switchRestart':action?.op||(quota?'quota':'login')
    panel=null;notice=message;refreshing=onlyId;ticket=''
    if(!retain){rows=[];data=null;failed=false}
    draw()
    try{
      if(!list.length||(refresh&&!onlyId)){
        const items=await invoke('devices')
        if(version!==serial)return
        list=items
        if(!list.some(d=>d.scope===scope)){
          if(scope!=='unknown')notice='当前设备已不可用，请重新选择。'
          scope='unknown';rows=[];data=null
        }
        draw()
      }
      if(action){
        const here=()=>!closed&&version===serial
        const progress=text=>{
          if(!here())return
          phaseText=text
          const field=box.querySelector('.sb-wait span')
          if(field)field.textContent=text
        }
        const result=restart?await requestRestart(api,scope,kind,data,here):
          remoteSwitch?await requestRemoteSwitch(api,scope,kind,data,action.id,action.restart,here,progress):
          await invoke(action.op,{...action,ticket:approval},progress)
        if(((restart||remoteSwitch)&&result.outcome!=='canceled')||result.updated&&result.updated!=='local')changed(requestedKind,root,'remoteView')
        if(result?.changed)changed(requestedKind,root)
        if(version!==serial)return
        confirmed=!!result?.confirmed
        notice=typeof result==='string'?result:result?.notice||''
        unchanged=!!result?.unchanged||!!result?.updated||remoteSwitch
        if(action.op==='link'&&result?.updated)pendingDevice=action.target
      }
      if(scope!=='unknown'&&version===serial){
        const preferCache=restart||(!action||unchanged)&&!refresh
        const r=await invoke('list',{id:quota?'quota':refresh&&!onlyId?'refresh':'',onlyId,preferCache,
          ...(onlyId&&scope!=='local'?{viewId:data?.viewId||''}:{})})
        if(version!==serial)return
        data=r;rows=r.accounts;ticket=r.ticket;failed=!!r.failed
        if(!sync&&(!r.remote||!preferCache))changed(kind,root,r.remote?'remoteView':'view')
        if(confirmed&&!failed&&original&&destination&&rows.find(a=>a.primary)?.email===destination&&
           rows.some(a=>a.id===action.id&&!a.primary&&a.email===original&&(a.ticket||a.canSwitch)))returnId=action.id
        if(r.cachedAt&&!r.failed&&!notice)notice='上次读取 '+new Date(r.cachedAt).toLocaleString('zh-CN',{hour12:false})+'。'
        if(!restart&&!remoteSwitch&&r.notice&&(!r.remote||!rows.length||failed))notice=[notice,r.notice].filter(Boolean).join(' ')
      }
    }catch(error){
      if(version===serial){
        ticket='';failed=true
        const fallback=remoteSwitch?'连接中断，请刷新登录核对设备和后台，暂勿重复切换。':restart?'重启回执未确认，请刷新登录核对，勿重复重启。':action?'后台连接中断。请先查看目标设备，核对操作是否完成。':'无法读取账号列表，请刷新。'
        notice=[notice,error.notice||fallback,rows.length?'当前保留上次结果，请刷新后再操作。':''].filter(Boolean).join(' ')
      }
    }finally{
      if(version===serial){
        busy=false;refreshing=''
        if(reloadAfter&&scope==='local'){reloadAfter=false;pollChanged()}
        else {reloadAfter=false;draw()}
        if(action&&notice)box.querySelector('.sb-note')?.scrollIntoView({block:'nearest'})
      }
    }
  }
  function pollChanged(changedKind,reason){
    if(changedKind&&changedKind!==kind)return
    if(scope!=='local'){
      if(scope!=='unknown'&&['remoteView','policy'].includes(reason)&&!busy&&!panel)load({sync:true})
      return
    }
    if(reason==='remoteView')return
    if(reason==='quota'){
      if(!busy&&!panel)load({message:'本机额度已更新。',sync:true})
      return
    }
    if(busy==='action'){reloadAfter=true;return}
    load({message:'本机账号或设置已更新。',sync:true})
  }
  box.onchange=e=>{
    if(panel?.op==='switch'&&e.target.matches('[data-restart]')&&hostState(data).restart){
      panel.restart=e.target.checked
      draw()
      box.querySelector('[data-restart]')?.focus({preventScroll:true})
      return
    }
    if(panel?.op==='link'&&e.target.tagName==='SELECT'){panel.target=e.target.value;draw()}
  }
  box.onclick=e=>{
    const b=e.target.closest('[data-device]')
    if(!b||b.disabled||closed)return
    const {device:op,id}=b.dataset
    if(op==='privacy')return setHiddenEmail(!hidden)
    if(op==='device'){scope=id;return load()}
    if(op==='checkTarget'&&id===pendingDevice){scope=id;return load()}
    if(op==='kind'){kind=id;return load()}
    if(['refresh','quota','refreshOne'].includes(op))return load({refresh:true,quota:scope!=='local'&&op!=='refresh',onlyId:op==='refreshOne'?id:''})
    if(scope==='local'&&['manage','add','strategy'].includes(op))return manage(kind,hidden,op)
    if(op==='reviewHost'){
      if(!ticket||!hostState(data).restart)return
      panel={op:'reviewHost'};notice='';draw();return
    }
    if(op==='confirmHost'){
      if(!ticket||panel?.op!=='reviewHost'||!hostState(data).restart)return
      return load({action:{op:'reloadHost'}})
    }
    if(op==='confirm'||op==='authorize'){
      if(!panel||panel.op==='reviewHost'||!ticket||panel.op==='link'&&!panel.target)return
      return load({action:{...panel}})
    }
    if(op==='suggested'&&summary(data).picked?.id!==id)return draw()
    if(['switch','suggested','return'].includes(op)&&!ticket)return
    notice='';returnId='';pendingDevice=''
    panel=op==='cancel'?null:{op:['suggested','return'].includes(op)?'switch':op,id,target:''}
    if(panel?.op==='switch'&&scope!=='local')panel.restart=hostState(data).restart
    draw()
  }
  load()
  return {
    changed:pollChanged,
    setPrivacy(value){hidden=value;draw()},
    close(){closed=true;++serial;stopTimer();position.stop();box.onclick=box.onchange=null}
  }
}
