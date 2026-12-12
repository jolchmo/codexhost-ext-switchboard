import {request as invokeTask} from '../shared/request.mjs'
import {accountAlias, accountName, changed, hiddenEmail, listen, setHiddenEmail} from '../shared/changes.mjs'
import {runningNote, switchLabel, switchSummary} from '../shared/switch.mjs'
import {choose, onExpiry, stale, switchWarning} from '../shared/quota.mjs'
import {hostStrip,hostState} from '../shared/host-status.mjs'
import {devices} from './devices.mjs'
import {watchScope} from '../shared/scope.mjs'
import {icon} from './icons.mjs'
import {quotaColumns} from './usage.mjs'
const labels={unread:'尚未读取',signed:'已登录',pending:'待验证',ready:'可用',login:'待登录',empty:'额度耗尽',unknown:'额度未知',missing:'缺少 CLI'}
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const modes=[['balance','余量优先','推荐剩余额度最高的账号'],['priority','按顺序推荐','按列表顺序跳过余量不足的账号'],['manual','手动选择','只显示设备登录与各账号额度']]
export function mount(root,api){
  let hidden=hiddenEmail()
  let board,stopTimer=()=>{},reloadAfter=false
  const identity=a=>accountName(a,hidden)
  let managing=false,seq=0,scope='unknown'
  let settingsOpen=false,confirmId=null
  let kind='codex',data,busy=false,closed=false,form=null
  const el=document.createElement('div')
  el.className='sb'
  root.replaceChildren(el)
  function btn(op,text,id='',cl='',disabled=false){
    return '<button type="button" data-op="'+op+'" data-id="'+esc(id)+'" class="'+cl+'" '+(disabled?'disabled':'')+'>'+text+'</button>'
  }

  function draw(){
    if(closed||!data)return
    stopTimer()
    const {mode,accounts,group,reserve,notice}=data
    const picked=choose(accounts.filter(row=>row.primary||row.ticket),mode,reserve)
    const next=picked?.id,usage=quotaColumns(accounts)
    if(!form)stopTimer=onExpiry([...accounts,...accounts.map(a=>a.host).filter(Boolean)],draw)
    const current=accounts.find(a=>a.primary)
    const aligned=kind!=='codex'||hostState(data).status==='same'
    const target=accounts.find(a=>a.ticket&&a.id===confirmId)
    const name=kind==='codex'?'Codex':'Antigravity'
    el.innerHTML=`
      <header class="sb-manager"><div class="sb-flex">${btn('devices',icon('back')+'返回调度台')}<h1>本机账号管理</h1></div>
        <div class="sb-tools">${btn('privacy',icon(hidden?'eye':'hide')+(hidden?'显示邮箱':'隐藏邮箱'))}${btn('refresh',icon('refresh')+'刷新全部')}${btn('new',icon('add')+'添加账号','','sb-add')}</div>
      </header>
      <nav>${btn('kind','Codex','codex',kind==='codex'?'selected':'')}${btn('kind','Antigravity','agy',kind==='agy'?'selected':'')}
        ${kind==='agy'?'<select aria-label="额度组" data-op="group"><option value="gemini">Gemini 模型组</option><option value="claude" '+(group==='claude'?'selected':'')+'>Claude / GPT 模型组</option></select>':''}
      </nav>
      ${hostStrip(data,hidden)}
      ${target?`<div class="sb-switch-review"  role="alert">
        <h3>切换本机 ${name} 账号</h3>
        ${switchSummary(kind,current,target,hidden)}
        ${switchWarning(target,reserve)?'<p class="sb-warning">'+esc(switchWarning(target,reserve))+'</p>':''}
        <p class="sb-impact">${runningNote} 请暂停其他切换工具。共用本机登录的应用也会受影响，原账号保留为备用。</p>
        <div class="sb-flex">${btn('switch','确认切换',target.id,'primary')}${btn('cancel','取消')}</div>
      </div>`:''}
      ${notice?'<div class="sb-note" role="status">'+esc(notice)+'</div>':''}
      <div class="sb-line"><h3>${name} 账号 · ${accounts.length}</h3>
        ${btn('settings',icon('sliders',15)+modes.find(m=>m[0]===mode)?.[1]+icon(settingsOpen?'down':'right',14),'','sb-settings')}</div>
      ${settingsOpen?`<div class="sb-options">
        <div class="sb-modes">${modes.map(([v,t,desc])=>btn('mode','<b>'+t+'</b><small>'+desc+'</small>',v,v===mode?'selected':'')).join('')}</div>
        <div class="sb-line"><label>保留额度 <select data-op="reserve">${[0,5,10,20].map(r=>'<option '+(reserve===r?'selected':'')+' value="'+r+'">'+r+'%</option>').join('')}</select></label><small>两种工具共用保留线，只有余量高于保留线才会推荐。</small></div>
      </div>`:''}
      ${form&&!form.id?'<small class="sb-enroll">先填写备注，再点「登录」在浏览器中独立授权。登录后按需刷新额度，当前账号保持不变。</small>':''}
      ${form?'<form><input required maxlength="36" aria-label="账号备注" placeholder="账号备注，例如 工作账号" value="'+esc(form.name)+'"><button class="primary">保存</button>'+btn('cancel','取消')+'</form>':''}
      <div class="sb-table">${accounts.map((a,i)=>`
        <article class="${a.primary?'sb-active':''}">
          <div class="sb-flex"><span class="sb-num">${String(i+1).padStart(2,'0')}</span>
          <div class="sb-identity">
            <b>${esc(identity(a))}</b> ${a.primary?(aligned?'<em>':'<em class="sb-device-login">')+(kind==='codex'?'设备登录':a.email?'当前账号':'本机登录')+'</em>':a.id===next?'<em>推荐</em>':''}
            <small>${[a.email&&!hidden&&a.name!=='本机主账号'?accountAlias(a):'',a.plan?.toUpperCase(),a.online?'请手动关闭旧实例':'',stale(a)?'待刷新':labels[a.status],a.paused&&!a.pending?'暂停推荐':''].filter(Boolean).map(esc).join(' · ')}</small>
          </div></div>
          <div class="sb-bars ${stale(a)?'sb-old':''}">
            <div class="sb-usage">${usage(a)}</div>
            ${a.checked?btn('refreshOne',icon('refresh',12)+new Date(a.checked).toLocaleTimeString('zh-CN',{hour12:false})+' 更新',a.id,'sb-refresh'):''}
          </div>
          <div class="sb-flex actions">
            ${a.pending?btn('verify','验证并启用',a.id,'primary'):!a.primary&&!a.online&&['login','unread'].includes(a.status)?btn('login',a.status==='unread'?'独立登录':'登录',a.id,'primary'):a.primary?'':btn('select',a.ticket?switchLabel:'暂不可切换',a.id,a.id===picked?.id?'primary':'',!a.ticket)}
            <details><summary aria-label="管理账号">•••</summary><div>${btn('rename','改备注',a.id)}${a.pending?'':btn('pause',a.paused?'恢复推荐':'暂停推荐',a.id)}${i?btn('up','上移一位',a.id):''}
              ${!a.primary?btn('login','官方登录',a.id,'',!!a.online)+btn('forget','移出列表',a.id,'danger',!!a.online):''}</div></details>
          </div>
        </article>`).join('')}</div>
      <footer>${kind==='codex'?'设备登录来自本机 CLI，后台账号由 CodexHost 报告。这里只比较邮箱，无法核实单次计费。若仍显示原账号，请等任务结束后手动重启本机后台并核对。':'切换后请核对 Antigravity 显示的账号。'}<br>新旧账号均需登录并能识别邮箱。保留额度仅用于推荐。</footer>`
    el.querySelectorAll('.sb-refresh').forEach(b=>{
      b.title='仅刷新此账号的额度'
      b.setAttribute('aria-label','刷新账号 '+identity(accounts.find(a=>a.id===b.dataset.id))+' 的额度')
    })
    if(target)el.querySelector('[role=alert]').scrollIntoView({block:'nearest'})
    if(notice&&!target)el.querySelector('[role=status]').scrollIntoView({block:'nearest'})
    if(form)el.querySelector('input')?.focus()
  }
  async function call(op,id,value){
    if(busy)return
    const version=++seq,requestedKind=kind
    stopTimer()
    busy=true
    el.inert=true
    const msg=document.createElement('div')
    msg.className='sb-loading';msg.textContent=op==='login'?'请在浏览器中完成独立登录，授权结束后自动核对…':op==='switch'?'正在核对并切换本机登录…':'正在同步账号…'
    if(op==='refreshOne'){
      const button=[...el.querySelectorAll('.sb-refresh')].find(b=>b.dataset.id===id)
      if(button)button.innerHTML=icon('refresh',12)+'刷新中…'
    }else el.prepend(msg)
    try{
      const result=await invokeTask(api,'pool',{scope:'local',kind,op,id:id??'',value:value??'',preferCache:op==='list'})
      if(result.changed)changed(op==='reserve'?null:requestedKind,el,['mode','group','reserve'].includes(op)?'policy':'account')
      else changed(requestedKind,el,'view')
      if(closed||version!==seq)return
      data=result
      draw()
    }
    catch(error){
      if(!closed&&seq===version){
        data=null
        el.innerHTML='<p role="status">'+esc(error.notice||'无法连接调度后台，请检查插件状态。')+'</p>'+btn('refresh','重试')+btn('devices','返回调度台')
      }
    }finally{
      msg.remove()
      if(seq===version){
        busy=false;el.inert=false
        if(reloadAfter){reloadAfter=false;call('list')}
      }
    }
  }
  function dashboard(selected=scope){
    stopTimer();board?.close();reloadAfter=false
    ++seq;busy=false;el.inert=false;managing=true;data=null;confirmId=null;form=null
    hidden=hiddenEmail(hidden)
    board=devices(el,api,scope,kind,hidden,(k,h,op)=>{
      board.close();board=null
      kind=k;hidden=h;managing=false;settingsOpen=op==='strategy'
      form=op==='add'?{id:'',name:''}:null
      call('list')
    },selected)
  }
  el.onclick=e=>{
    const old=scope;context.read();if(scope!==old)return
    const b=e.target.closest('button[data-op]')
    if(!b)return
    const {op,id}=b.dataset
    if(op==='devices')return dashboard('local')
    if(op==='settings'){settingsOpen=!settingsOpen;draw();return}
    if(op==='privacy')return setHiddenEmail(!hidden)
    confirmId=null
    if(op==='select'){confirmId=id;data.notice='';form=null;draw();return}
    if(op==='switch'){
      const ticket=data.accounts.find(a=>a.id===id)?.ticket
      if(ticket)call(op,id,ticket)
      return
    }
    if(op==='new'||op==='rename'){form={id,name:data.accounts.find(x=>x.id===id)?.name||''};draw();return}
    form=null
    if(op==='cancel'){draw();return}
    if(op==='kind'){settingsOpen=false;kind=id;call('list');return}
    if(op==='login'){
      const item=data.accounts.find(a=>a.id===id)
      if(!item||item.primary||item.online)return
      form=null
      confirmId=null
      const section=b.closest('article')
      const review=document.createElement('div')
      review.className='sb-review sb-login-review'
      review.setAttribute('role','region')
      review.setAttribute('aria-label','独立登录')
      review.innerHTML='<section><h3>独立登录</h3>'+btn('cancel','取消')+'</section>'+
        '<p class="sb-impact">在浏览器中登录 '+(kind==='codex'?'Codex':'Antigravity')+'，仅更新「'+esc(identity(item))+'」的备用登录。原有备用登录可能被替换，当前账号保持不变。</p>'+
        btn('loginNow','在浏览器中授权',id,'primary')
      el.querySelector('.sb-login-review')?.remove()
      section.querySelector('details')?.removeAttribute('open')
      section.append(review)
      review.scrollIntoView({block:'nearest'})
      return
    }
    if(op==='forget'){
      const section=b.closest('details')
      section.innerHTML='<div class="sb-confirm">'+'移出后保留登录文件。要再次使用，请重新添加。'+btn(op+'Now','确认',id,'danger')+btn('cancel','取消')+'</div>'
      return
    }
    call(op.replace(/Now$/,''),id,id)
  }
  el.oninput=e=>{if(form&&e.target.tagName==='INPUT')form.name=e.target.value}
  el.onchange=e=>{if(!managing&&e.target.tagName==='SELECT'){const op=e.target.dataset.op;call(op,'',op==='reserve'?Number(e.target.value):e.target.value)}}
  el.onsubmit=e=>{e.preventDefault();const v=el.querySelector('input').value.trim();if(!v)return;const {id}=form;form=null;call(id?'rename':'add',id,v)}
  const unlisten=listen(el,(changedKind,reason)=>{
    if(reason==='view')return
    if(managing)return board?.changed(changedKind,reason)
    if(reason==='remoteView')return
    if(reason==='quota'&&(form||busy||confirmId))return
    if(changedKind&&changedKind!==kind)return
    confirmId=null;form=null
    if(busy){reloadAfter=true;return}
    call('list')
  },value=>{
    hidden=value
    if(managing)board?.setPrivacy(hidden)
    else if(data)draw()
  })
  const context=watchScope(api,next=>{
    managing=false;scope=next
    ++seq;busy=false;form=null;confirmId=null;data=null
    dashboard()
  })
  return ()=>{
    context.stop()
    closed=true
    ++seq;board?.close();stopTimer();unlisten()
    el.remove()
  }
}
