import {request as invokeTask} from '../shared/request.mjs'
import {accountName, changed, hiddenEmail, listen} from '../shared/changes.mjs'
import {choose, onExpiry, percent, stale, switchWarning} from '../shared/quota.mjs'
import {watchScope} from '../shared/scope.mjs'
import {switchAction,switchDetails,requestRemoteSwitch,switchLabel,switchSummary} from '../shared/switch.mjs'
import {bindPosition} from '../shared/position.mjs'
import {hostState,hostStrip,hostReview,requestRestart} from '../shared/host-status.mjs'
import {placePicker} from './placement.mjs'
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const pref=(key,fallback='')=>{try{return localStorage.getItem('switchboard.'+key)??fallback}catch{return fallback}}
const store=(key,value)=>{try{localStorage.setItem('switchboard.'+key,value)}catch{}}
function timestamp(ms){
  const date=new Date(ms)
  const today=date.toDateString()===new Date(Date.now()).toDateString()
  return date.toLocaleString('zh-CN',{...(today?{}:{month:'numeric',day:'numeric'}),hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
}

export function mount(root,api){
  const wrap=document.createElement('div')
  wrap.className='sq'
  root.append(wrap)
  const trigger=document.createElement('button')
  trigger.type='button'
  trigger.className='sq-trigger'
  trigger.title='快速切换账号'
  trigger.setAttribute('aria-label',trigger.title)
  trigger.setAttribute('aria-expanded','false')
  trigger.setAttribute('aria-haspopup','dialog')
  trigger.innerHTML=`<svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true" fill="none"
    stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="10" cy="6.3" r="3.4"/>
    <path d="M3.6 17.1c0-3.5 2.7-5.1 6.4-5.1s6.4 1.6 6.4 5.1"/>
  </svg>`
  const panel=document.createElement('div')
  panel.className='sq-panel'
  panel.setAttribute('role','dialog')
  panel.setAttribute('aria-label',trigger.title)
  panel.hidden=true
  wrap.append(trigger,panel)
  const position=bindPosition(panel)
  const placement=placePicker(wrap,trigger,panel)
  let restartOnSwitch=false,reviewingHost=false,kind=pref('quickKind')==='agy'?'agy':'codex',selected='',data=null,seq=0,busy=''
  const ac=new AbortController(),opts={signal:ac.signal}
  let scope='unknown',hidden=hiddenEmail(),stopTimer=()=>{},lastSwitch
  const cache=new Map()
  const pending=new Map()
  const key=()=>JSON.stringify([scope,kind])
  const context=watchScope(api,next=>{
    scope=next
    busy='';panel.inert=false
    cache.clear()
    lastSwitch=null
    close()
  })
  function quotaNote(row){
    const q=row?.quota
    if(!q){
      if(!row.email)return ''
      const hint=row.quotaProblem?'额度读取失败':row.status==='unknown'?'额度未知':data?.remote?'尚未读取额度':''
      return hint?'<small class="sq-quota">'+hint+'</small>':''
    }
    const old=stale(q)||!!data?.failed
    if(data.remote){
      const prefix=row.quotaProblem?'读取失败 · 上次结果':old?'上次结果':q.status==='empty'?'额度耗尽':q.status==='unknown'?'可用状态未知':''
      const periods=q.windows.map(w=>{
        const reset=Number.isFinite(w.reset)?w.reset<=Date.now()?'到期，请刷新':
          new Date(w.reset).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})+' 重置':'重置时间未知'
        return esc((w.label==='周'?'每周':w.label)+' '+percent(w.left)+' · '+reset)
      })
      return `<small class="sq-quota${old?' sq-old':''}" title="额度更新于 ${esc(timestamp(q.checked))}">${[prefix,...periods].filter(Boolean).join('<br>')}</small>`
    }
    const text=q.status==='empty'?'额度耗尽':q.windows?.map(w=>w.label+' '+percent(w.left)).join(' · ')
    if(!text)return ''
    return `<small class="sq-quota${old?' sq-old':''}" title="额度更新于 ${esc(timestamp(q.checked))}">${old?'上次 · ':q.status==='empty'?'':'剩余　'}${esc(text)}</small>`
  }
  function rowAction(row,current){
    if(row.pending)return '待验证'
    if(!row.email&&row.problem==='AUTH')return '待授权'
    if(row.status==='missing')return '未安装'
    if(!row.email)return row.status==='login'?'未登录':'无法确认'
    if(row.primary)return data?.failed?'上次登录':kind==='codex'?'设备登录':'当前账号'
    if(row.online)return '旧实例运行中'
    if(row.canSwitch)return lastSwitch?.viewId===data.viewId&&row.id===lastSwitch?.id?'切回原账号':switchLabel
    if(!current?.email)return '请先核对当前登录'
    if(row.email.toLowerCase()===current.email.toLowerCase())return '同一账号'
    return data.remote?'备用':'不可用'
  }
  function draw(message=''){
    const rows=data?.accounts??[]
    stopTimer()
    stopTimer=onExpiry(rows.flatMap(r=>[r.quota,r.host]).filter(Boolean),()=>draw(message))
    const target=rows.find(a=>a.id===selected&&a.canSwitch)
    const current=rows.find(a=>a.primary)
    const warning=target?switchWarning(target,data.reserve):''
    const pool=rows.filter(a=>a.primary||a.canSwitch).map(a=>({...a,...a.quota}))
    const picked=data?.mode&&!data.failed?choose(pool,data.mode,data.reserve):null
    const off=busy||data?.failed?'disabled':''
    const old=rows.some(a=>a.quota&&(data.failed||stale(a.quota)))
    const group=data?.remote&&kind==='agy'?(data.group==='claude'?'Claude / GPT':'Gemini'):''
    if(!message&&data?.failed&&!data.awaitingLogin)message='上次刷新未成功，已保留缓存。请刷新后再切换。'
    if(!message&&!target&&data?.remote&&!data.awaitingLogin&&rows.some(a=>!a.primary&&!a.email&&a.problem==='AUTH'))message='请在「插件 → 账号调度台」重新授权或移出失效的备用登录。'
    if(!message&&!data)message=scope==='unknown'?'请先打开一个工作区。':'尚无缓存，点「刷新额度」读取账号和余量。'
    panel.innerHTML=`
      <header><strong>账号 · ${esc(scope==='local'?'本机':data?.device||(scope==='unknown'?'未识别设备':'远程设备'))}</strong><button data-act="close" aria-label="关闭">×</button></header>
      <nav>${['codex','agy'].map(k=>`<button data-act="${k}" aria-pressed="${kind===k}">${k==='codex'?'Codex':'Antigravity'}</button>`).join('')}</nav>
      ${group?`<small class="sq-group">额度组 · ${group}</small>`:''}
      ${message?`<p role="status">${esc(message)}</p>`:''}
      ${!target&&!reviewingHost&&busy!=='reloadHost'&&busy!=='switch'?hostStrip(data,hidden,{compact:true,disabled:!!busy}):''}
      ${reviewingHost?hostReview(data,hidden,data.device,true):target?`<div class="sq-confirm">${switchSummary(kind,current,target,hidden,restartOnSwitch)}${quotaNote(target)}</div>
        ${warning?'<p class="sq-warning">'+esc(warning)+'</p>':''}
        ${switchDetails(data,restartOnSwitch)}
        <footer><button data-act="cancel">取消</button><button class="sq-ok" data-act="apply">${switchAction(data,restartOnSwitch)}</button></footer>`
      :rows.map((a,i)=>{
        const recommended=!a.primary&&a.id===picked?.id
        const row=`<button class="sq-row" data-act="select" data-i="${i}" ${a.canSwitch?off:'disabled'}><span>${esc(accountName(a,hidden))}${quotaNote(a)}</span><small>${recommended?'<em>推荐</em>':''}${rowAction(a,current)}</small></button>`
        if(!data.remote||!a.email)return row
        const label='刷新 '+accountName(a,hidden)+' 的额度'
        return `<div class="sq-item">${row}<button class="sq-one" data-act="quotaOne" data-i="${i}" title="${esc(label)}" aria-label="${esc(label)}" ${off}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 5v5h-5M4 19v-5h5M4.6 9A8 8 0 0 1 18 6.7l2 2.5M19.4 15A8 8 0 0 1 6 17.3l-2-2.5"/></svg>
        </button></div>`
      }).join('')}
      ${scope!=='unknown'&&!target&&!reviewingHost?`<footer><small class="sq-time">${data?'缓存 · '+esc(timestamp(data.checked)):'暂未更新'}${old?'<br>额度已过期':''}</small><div>
        <button data-act="quota" ${busy?'disabled':''}>刷新额度</button><button data-act="reload" ${busy?'disabled':''}>刷新登录</button>
      </div></footer>`:''}
      ${!target&&!reviewingHost?position.render():''}`
    panel.setAttribute('aria-busy',String(!!busy))
  }
  // Opening never runs a CLI, SSH, or quota request. The first lookup after a
  // remount reads the host's display-only snapshot; subsequent opens are synchronous.
  const snapshot=(params,extra={})=>api.backend.invoke('snapshot',{...params,...extra})
  async function show(){
    const k=key(),id=++seq
    reviewingHost=false;selected='';busy='';hidden=hiddenEmail(hidden)
    data=cache.get(k)||null
    if(scope==='unknown'||cache.has(k)&&!pending.has(k))return draw()
    busy='snapshot'
    draw(pending.has(k)?'正在刷新，保留上次结果…':'正在读取缓存…')
    try{
      if(pending.has(k))await pending.get(k).catch(()=>{})
      if(id!==seq)return
      const value=await snapshot({scope,kind})
      if(id!==seq)return
      busy='';data=value
      cache.set(k,data)
      draw()
    }catch{
      if(id!==seq)return
      busy=''
      draw('暂时无法读取缓存，请点刷新重试。')
    }
  }
  async function perform(params,action,target,requestId){
    const {scope,kind}=params
    const remote=scope!=='local'
    if(action==='reloadHost')return requestRestart(api,scope,kind,data,()=>!ac.signal.aborted&&context.read()===scope&&requestId===seq)
    if(target){
      if(remote)return requestRemoteSwitch(api,scope,kind,data,target.id,restartOnSwitch,
        ()=>!ac.signal.aborted&&context.read()===scope&&requestId===seq,
        text=>{if(!ac.signal.aborted&&context.read()===scope&&requestId===seq)draw(text)})
      // Never retain an approval in a view. Mint one for this exact pair at
      // confirmation time. The switch still rechecks both live identities.
      const approval=await snapshot(params,{id:target.id,viewId:data.viewId})
      if(!approval?.ticket||ac.signal.aborted||context.read()!==scope||requestId!==seq)
        throw Object.assign(Error(),{notice:'账号或设备已变化，请刷新后重新选择。'})
      return invokeTask(api,'pool',{...params,op:'quickSwitch',id:target.id,value:approval.ticket})
    }
    if(remote)return invokeTask(api,'devices',{...params,op:'list',id:action==='quota'?'quota':'refresh',preferCache:false})
    return invokeTask(api,'pool',{...params,op:action==='quota'?'quickRefresh':'quick'})
  }
  async function load(action,target,onlyId){
    if(busy||scope==='unknown'||context.read()!==scope||panel.hidden)return
    const id=++seq,k=key(),params={scope,kind,...(onlyId?{onlyId,viewId:data.viewId}:{})}
    const restart=action==='reloadHost'
    reviewingHost=false;selected='';busy=action
    panel.inert=!!target||restart
    draw(restart?'请在 Mac 上确认。等待重启及核对结果…':target&&data.remote?(restartOnSwitch?'请在 Mac 上确认。等待切换、重启和核对…':'请在 Mac 上确认切换登录…'):target?'正在核对登录并切换…':action==='quota'?'正在刷新额度…':'正在刷新登录…')
    const job=perform(params,action,target,id)
    pending.set(k,job)
    try{
      const result=await job
      if(result.changed)changed(params.kind,wrap)
      else if(params.scope!=='local')changed(params.kind,wrap,'remoteView')
      else if(action==='quota')changed(params.kind,wrap,'quota')
      else changed(params.kind,wrap,'view')
      if(id!==seq)return
      const latest=await snapshot(params)
      if(id!==seq)return
      data=latest
      if(target&&result.confirmed&&data&&data.accounts.some(a=>a.primary&&a.email===target.email))
        lastSwitch={viewId:data.viewId,id:target.id}
      cache.set(k,data)
      busy=''
      draw(target||result.failed||!result.accounts?.length?result.notice:'')
    }catch(error){
      if(id!==seq)return
      if(data){data={...data,failed:true};cache.set(k,data)}
      busy=''
      draw(error.notice||(restart?'重启回执未确认，请刷新登录核对，勿重复重启。':target?'未能确认切换结果，请刷新核对。':'刷新失败，请检查连接后重试。'))
    }finally{
      if(pending.get(k)===job){
        pending.delete(k)
        if(seq!==id)cache.delete(k)
      }
      if(seq===id)panel.inert=false
    }
  }
  function close(restoreFocus=false){
    if(busy==='switch'||busy==='reloadHost')return
    reviewingHost=false
    stopTimer()
    ++seq;panel.hidden=true;panel.replaceChildren();data=null;selected='';busy=''
    trigger.setAttribute('aria-expanded','false')
    if(restoreFocus)trigger.focus({preventScroll:true})
  }
  trigger.onclick=async e=>{
    context.read()
    if(!panel.hidden)return close()
    panel.hidden=false;trigger.setAttribute('aria-expanded','true');placement.layout()
    await show()
    if(!e.detail&&!panel.hidden&&trigger.matches(':focus'))
      panel.querySelector('nav [aria-pressed=true]')?.focus({preventScroll:true})
  }
  panel.onchange=e=>{
    if(selected&&!busy&&e.target.matches('[data-restart]')&&hostState(data).restart){
      restartOnSwitch=e.target.checked
      draw()
      panel.querySelector('[data-restart]')?.focus({preventScroll:true})
    }
  }
  panel.onclick=e=>{
    const b=e.target.closest('button')
    if(!b||b.disabled||busy==='switch'||busy==='reloadHost')return
    const act=b.dataset.act
    if(act==='close')return close(true)
    if(act==='codex'||act==='agy'){if(kind===act)return;kind=act;store('quickKind',kind);return show()}
    if(act==='reload'||act==='quota')return load(act)
    if(act==='quotaOne')return load('quota',null,data.accounts[Number(b.dataset.i)].id)
    if(act==='reviewHost'&&hostState(data).restart){reviewingHost=true;draw();return}
    if(act==='confirmHost'&&reviewingHost&&hostState(data).restart)return load('reloadHost')
    if(act==='select'){restartOnSwitch=hostState(data).restart;selected=data.accounts[Number(b.dataset.i)].id;draw();return}
    if(act==='cancel'){reviewingHost=false;selected='';draw();return}
    if(act==='apply'){
      const row=data.accounts.find(a=>a.id===selected)
      if(row?.canSwitch&&!data.failed)load('switch',row)
    }
  }
  window.addEventListener('pointerdown',e=>{if(!panel.hidden&&!e.composedPath().includes(trigger)&&!e.composedPath().includes(wrap)&&!e.composedPath().includes(root.getRootNode().host))close()},{...opts,capture:true})
  window.addEventListener('keydown',e=>{if(!panel.hidden&&e.key==='Escape')close(true)},opts)
  const unlisten=listen(wrap,(changedKind,reason)=>{
    if(reason!=='policy'&&(reason==='remoteView')!==(scope!=='local'))return
    if(changedKind)cache.delete(JSON.stringify([scope,changedKind]))
    else cache.clear()
    if(panel.hidden||changedKind&&changedKind!==kind)return
    if(reason==='view'||reason==='remoteView'||reason==='policy'){
      if(!busy&&!selected)show()
    }else close()
  },value=>{hidden=value;if(busy==='switch'||busy==='reloadHost')draw(busy==='switch'?'正在核对登录并切换…':'正在处理远端重启…');else close()})
  return ()=>{++seq;stopTimer();unlisten();context.stop();ac.abort();position.stop();placement.stop();cache.clear();wrap.remove()}
}
