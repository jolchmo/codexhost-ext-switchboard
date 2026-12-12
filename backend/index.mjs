import {dispatch} from './jobs.mjs'
import {views} from './views.mjs'
import {localHost} from './host.mjs'
import {remotePool,deviceManager,hash} from './remote.mjs'
import {switchFiles,exchangeSlots} from './default.mjs'
import {randomUUID} from 'node:crypto'
import {join,dirname} from 'node:path'
import {readFile,writeFile,rename,mkdir} from 'node:fs/promises'
import {choose,stale} from '../shared/quota.mjs'
import {init,login,probe,ready} from './runtime.mjs'

export async function activate(ctx){
  if(process.platform!=='darwin'){
    ctx.handle('task',()=>({error:'platform'}))
    ctx.handle('snapshot',()=>null)
    return
  }
  const d=ctx.dataDir, file=join(d,'pool.json')
  await mkdir(d,{recursive:true,mode:0o700})
  let state
  try{state=JSON.parse(await readFile(file,'utf8'))}
  catch(e){
    if(e.code!=='ENOENT')throw e
    state={group:'gemini',modes:{codex:'balance',agy:'balance'},reserve:0,
      accounts:['codex','agy'].map(kind=>({id:kind,kind,primary:true,name:'本机主账号'}))}
  }
  // Old pools may contain private import metadata. Never mirror unknown fields to the UI.
  if(!Array.isArray(state.accounts)||state.accounts.length>20||state.accounts.some(a=>
      !['codex','agy'].includes(a.kind)||typeof a.name!=='string'||
      (a.primary?a.id!==a.kind:!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(a.id)))||
      new Set(state.accounts.map(a=>a.id)).size!==state.accounts.length)throw Error('账号配置异常，请检查本机账号列表。')
  function display(a){
    const row={id:a.id,name:a.name,kind:a.kind,primary:!!a.primary,pending:!!a.pending,paused:!!a.paused}
    if(Number.isFinite(a.last))row.last=a.last
    return row
  }
  const cache=new Map()
  const snapshots=views()
  let lastHost
  const tickets=new Map()
  let queue=Promise.resolve()
  const cacheKey=a=>a.id+(a.kind==='agy'?state.group:'')
  function clearAccount(a){
    if(!a)return
    if(a.kind==='agy')for(const group of ['gemini','claude'])cache.delete(a.id+group)
    else cache.delete(a.id)
  }
  function invalidateSwitch(kind,id){
    snapshots.forget('local',kind)
    clearAccount(state.accounts.find(row=>row.kind===kind&&row.primary))
    clearAccount(state.accounts.find(row=>row.kind===kind&&row.id===id))
    for(const [key,entry] of tickets)if(entry.kind===kind)tickets.delete(key)
  }
  async function check(a,refresh,keepCached=false){
    const safe=display(a),expectedHash=a.expectedHash
    if(a.pending)return {...safe,status:'pending',online:false}
    const key=cacheKey(a)
    let v=cache.get(key)
    if(keepCached&&!refresh&&!v)return {...safe,status:'unread',online:!!await ready(a,d)}
    // Expiry removes a quota from recommendations, not from the last known list.
    // Plain dashboard reads use preferCache. Confirmed switches re-check both identities.
    if(refresh || !v){
      v={...await probe(a,d,state.group),checked:Date.now()}
      if(!v.email&&['ready','empty'].includes(v.status))v={status:'unknown',checked:v.checked}
      cache.set(key,v)
    }
    if(expectedHash&&(!v.email||hash(v.email)!==expectedHash))return {...safe,status:"login"}
    return {...safe,...v,online:!!await ready(a,d)}
  }
  async function identity(a){
    const safe=display(a),expectedHash=a.expectedHash
    if(a.pending)return {...safe,status:'pending'}
    const info=await probe(a,d,state.group,true)
    const old=cache.get(cacheKey(a))
    if(old&&old.email!==info.email)clearAccount(a)
    if(!old||old.email!==info.email)cache.set(cacheKey(a),{...info,checked:Date.now()})
    if(expectedHash&&(!info.email||hash(info.email)!==expectedHash))return {...safe,status:"login"}
    return {...safe,...info,checked:Date.now(),online:!!await ready(a,d)}
  }
  function cachedQuota(row){
    const v=cache.get(cacheKey(row))
    if(!row.email||row.email!==v?.email||stale(v)||!['ready','empty'].includes(v.status))return
    const {checked,status,left,windows}=v
    return {checked,status,left,windows}
  }
  async function rows(kind,refresh,onlyId,cacheOnly){
    return Promise.all(state.accounts.filter(a=>a.kind===kind).map(a=>check(a,onlyId?a.id===onlyId:refresh && (!a.paused || refresh==='all'),!!onlyId||cacheOnly)))
  }
  async function handle({op,kind,id,value,approvalUntil=Infinity,preferCache=false}={}){
    if(!['codex','agy'].includes(kind))throw Error('工具无效')
    if(!['list','refresh','refreshOne','quick','quickRefresh','quickSwitch','switch','verify','add','rename','pause','up','mode','group','reserve','login','forget'].includes(op))throw Error('unsupported')
    const a=state.accounts.find(x=>x.id===id&&x.kind===kind)
    const name=typeof value==='string'?value.trim().slice(0,36):''
    const quick=['quick','quickRefresh','quickSwitch'].includes(op)
    const changing=op==='switch'||op==='quickSwitch'
    const before=structuredClone(state)
    let notice='',rollback,switched,previous,changed=false
    try{
      if(changing){
        const ticket=tickets.get(value)
        tickets.delete(value)
        const primary=state.accounts.find(x=>x.primary&&x.kind===kind)
        if(!ticket||ticket.quick!==quick||ticket.id!==id||ticket.kind!==kind||ticket.until<=Date.now()||!primary||!a||a.primary||a.pending)throw Error('expired')
        const [from,to]=await Promise.all([identity(primary),identity(a)])
        if(ticket.until<=Date.now()||approvalUntil<=Date.now())throw Error('expired')
        if(!from.email || !to.email || from.email!==ticket.from || to.email!==ticket.to || to.online ||
          to.status!=='signed')throw Error('account changed')
        rollback=await switchFiles(d,kind,id,from.email,to.email)
        delete a.expectedHash
        exchangeSlots(primary,a)
        a.last=Date.now()
        previous=from.email
        switched=to.email
        invalidateSwitch(kind,id)
      }else if(op==='verify'&&a?.pending&&!a.primary){
        delete a.pending
        const checked=await check(a,true)
        a.paused=!['ready','empty'].includes(checked.status)
        notice=a.paused?'登录未能验证，已暂停参与。请检查连接或重新登录。':'验证成功，该账号已加入调度。'
      }else if(op==='add'&&name){
        if(state.accounts.length>=20)throw Error('最多 20 个配置')
        const item={kind,name,id:randomUUID()}
        await init(item,d)
        state.accounts.push(item)
        notice='已创建独立目录。点击「独立登录」完成官方授权，再刷新额度。'
      }else if(op==='rename'&&a&&name)a.name=name
      else if(op==='pause'&&a&&!a.pending)a.paused=!a.paused
      else if(op==='up'&&a){
        const list=state.accounts,i=list.indexOf(a),j=list.findLastIndex((x,k)=>k<i&&x.kind===kind)
        if(j>=0)[list[i],list[j]]=[list[j],list[i]]
      }else if(op==='mode'&&['manual','balance','priority'].includes(value))state.modes[kind]=value
      else if(op==='group'&&['gemini','claude'].includes(value))state.group=value
      else if(op==='reserve'&&[0,5,10,20].includes(value))state.reserve=value
      else if(op==='login'&&a&&!a.primary&&!await ready(a,d)){
        const result=await login(a,d)
        notice=result.notice
        if(result.saved){
          clearAccount(a)
          cache.set(cacheKey(a),{email:result.email,checked:Date.now(),status:'signed'})
          changed=true
          delete a.pending
          delete a.expectedHash
          for(const [key,entry] of tickets)if(entry.kind===kind)tickets.delete(key)
        }
      }else if(op==='forget'&&a&&!a.primary&&!await ready(a,d)){
        clearAccount(a)
        state.accounts=state.accounts.filter(x=>x!==a)
        notice='已移出列表，保留本机数据目录 profiles/'+a.id
      }else if(!['list','refresh','quick','quickRefresh'].includes(op) && !(op==='refreshOne'&&a&&!a.pending))throw Error('操作不可用，请检查名称或先停止独立实例')
      if(JSON.stringify(before)!==JSON.stringify(state)){
        await writeFile(file+'.tmp',JSON.stringify(state),{mode:0o600})
        await rename(file+'.tmp',file)
        changed=true
      }
    }catch(e){
      state=before
      switched=null
      if(rollback)await rollback().catch(()=>{changed=true;notice='无法自动恢复，请先核对本机登录。'})
      if(changing&&e.message!=='expired')invalidateSwitch(kind,id)
      if(changing&&e.message==='expired')notice='切换确认已过期。请刷新后重新选择账号。'
      if(changing&&!notice){
        const messages={
          'account changed':'登录状态已变化，未切换。请刷新并重新核对账号。',
          'identity mismatch':'文件中的登录与当前身份不符，未切换。请检查登录方式并刷新。',
          'unsafe file':'登录文件的类型、归属或访问权限不符合要求，未切换。',
          'different volumes':'两个登录目录不在同一磁盘，无法安全交换。',
          'profile path':'备用账号目录异常，未切换。请重新检查登录目录。'
        }
        if(Object.hasOwn(messages,e.message))notice=messages[e.message]
      }
      if(!notice)notice=changing?'切换未确认。请刷新额度并检查两个账号的登录和文件权限，仅支持同一磁盘上的独立文件登录。':
        op==='login'?'未能完成授权，请检查本机 CLI、登录目录和旧实例状态。':'操作未完成，请检查账号名称和实例状态。'
    }
    const accounts=quick&&op!=='quickRefresh'
      ?await Promise.all(state.accounts.filter(a=>a.kind===kind).map(identity))
      :await rows(kind,op==='refresh'||op==='quickRefresh'?'all':false,op==='refreshOne'?a?.id:null,!changing&&(preferCache||op!=='list'))
    const current=accounts.find(x=>x.primary)
    if(kind==='codex'&&current){
      const live=quick||changing||op==='refresh'||op==='refreshOne'&&current.id===id
      if(live)lastHost={email:current.email,report:await localHost(dirname(dirname(d)))}
      if(lastHost?.email===current.email&&lastHost?.report&&current.status!=='unread')current.host=lastHost.report
    }
    if(quick)for(const row of accounts){
      const quota=cachedQuota(row)
      if(quota)row.quota=quota
    }
    const confirmed=!!switched&&current?.email===switched&&accounts.find(row=>row.id===id)?.email===previous
    if(switched){
      if(!confirmed)notice='登录文件已交换，但尚未核对两端登录。请先刷新核对，暂勿发送任务。'
      else notice=kind==='agy'?'已切换本机登录，原账号已保留。请核对 Antigravity 账号。':
        '已切换本机 CLI 登录，原账号已保留。请核对后台账号后再开始新任务。'
    }
    for(const [key,t] of tickets)if(t.until<Date.now())tickets.delete(key)
    for(const row of accounts){
      if(!current?.email||row.primary||row.online||!row.email||row.email.toLowerCase()===current.email.toLowerCase()||!['ready','empty','signed','unknown'].includes(row.status))continue
      row.ticket=randomUUID()
      tickets.set(row.ticket,{quick,kind,id:row.id,from:current.email,to:row.email,until:Date.now()+300000})
    }
    const mode=state.modes[kind]
    const result={kind,accounts,confirmed,changed,mode,group:state.group,reserve:state.reserve,notice,next:choose(accounts.filter(x=>x.primary||x.ticket),mode,state.reserve)?.id??null}
    if(op==='reserve')snapshots.forget('local',kind==='codex'?'agy':'codex')
    if(accounts.some(row=>row.status!=='unread'))snapshots.remember(result)
    else snapshots.forget('local',kind)
    return result
  }
  const manage=deviceManager(d,handle,async(kind,expectedHash)=>{
    const {accounts}=await handle({op:'quick',kind})
    if(accounts.some(a=>a.email&&hash(a.email)===expectedHash))return {unchanged:true,notice:'本机已存在此账号。'}
    let item=state.accounts.find(a=>a.kind===kind&&!a.primary&&a.expectedHash===expectedHash)
    const added=!item
    if(added){
      if(state.accounts.length>=20)return {unchanged:true,notice:'本机账号已达上限。'}
      item={kind,id:randomUUID(),name:'跨设备备用',expectedHash,paused:true}
    }
    const result=await login(item,d,added)
    if(!result.saved)return {unchanged:true,notice:result.notice}
    if(added){
      const next={...state,accounts:[...state.accounts,item]}
      await writeFile(file+'.tmp',JSON.stringify(next),{mode:0o600})
      await rename(file+'.tmp',file)
      state=next
    }
    clearAccount(item)
    cache.set(cacheKey(item),{email:result.email,checked:Date.now(),status:'signed'})
    await handle({op:'list',kind,preferCache:true})
    return {saved:true,changed:true,updated:'local',notice:'已在本机添加并核对备用登录，当前登录不变。'}
  },snapshots,kind=>({mode:state.modes[kind],reserve:state.reserve,group:state.group}))
  function enqueue(method,params,progress){
    if(method==='pool'&&params?.scope!=='local')return remotePool(d,params)
    // A browser login must not hold the local CLI queue for a different
    // device. The remote manager locks the specific paired node instead.
    if(method==='devices'&&(params?.op==='devices'||
      params?.scope!=='local'&&['list','switch','retire','reloadHost','reauth','add'].includes(params?.op)||
      params?.op==='link'&&params.target!=='local'))return manage(params,progress)
    if(method==='pool'&&params?.approvalUntil!==undefined)throw Error('unsupported')
    const result=queue.then(()=>method==='devices'?manage(params,progress):handle(params))
    queue=result.catch(()=>{})
    return result
  }
  // A direct, bounded lookup stays off the CLI queue, even while another view is refreshing.
  ctx.handle('snapshot',async({scope,kind,id,viewId,intent})=>{
    if(!['codex','agy'].includes(kind))return null
    if(scope!=='local')return manage({op:'snapshot',scope,kind,id,viewId,intent})
    if(intent)return null
    if(!id)return snapshots.read(scope,kind)
    const pair=snapshots.select({scope,kind,id,viewId})
    if(!pair)return null
    for(const [key,t] of tickets)if(t.until<Date.now())tickets.delete(key)
    const ticket=randomUUID()
    tickets.set(ticket,{quick:true,kind,id,from:pair.from.email,to:pair.to.email,until:Date.now()+300000})
    return {ticket}
  })
  ctx.handle('task',dispatch(enqueue))
  ctx.handle('devices',params=>enqueue('devices',params))
  ctx.handle('pool',params=>enqueue('pool',params))
}
