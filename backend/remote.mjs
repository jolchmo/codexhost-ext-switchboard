import {readFile} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {confirmRetire,retireBackup} from './retire.mjs'
import {accountEmail} from './identity.mjs'
import {pairedViews} from './paired-views.mjs'
import {views} from './views.mjs'

const run=promisify(execFile)
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function matchPeer(peers,scope){
  if(!Array.isArray(peers)||typeof scope!=='string'||!scope.startsWith('remote-peer:'))return
  const p=peers.find(x=>x.enabled===true&&'remote-peer:'+x.peerId===scope)
  const ssh=p?.ssh
  if(!p||p.transportKind!=='ssh'||ssh?.authMode!=='key'||!uuid.test(p.nodeId)||
    !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,252}$/.test(ssh.host)||!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(ssh.user)||
    !Number.isInteger(ssh.port)||ssh.port<1||ssh.port>65535)return
  return {host:ssh.host,user:ssh.user,port:ssh.port,node:p.nodeId}
}
import {program} from './device-program.mjs'
import {randomUUID,createHash} from 'node:crypto'
import {writeFile} from 'node:fs/promises'
const quote=s=>"'"+s.replaceAll("'","'\\''")+"'"
export const hash=email=>createHash('sha256').update(email.trim().toLowerCase()).digest('hex')
async function peers(d){
  try{
    const items=JSON.parse(await readFile(join(dirname(dirname(d)),'web/remote-peers-v1.json'),'utf8'))
    return Array.isArray(items)?items:[]
  }catch{return []}
}

// A local per-pair setting may use the target machine's own loopback proxy.
// It cannot be specified by a page request, share a proxy between peers or carry credentials.
export async function deviceProxy(d,p){
  if(!p)return ''
  let records
  try{records=JSON.parse(await readFile(join(d,'device-network.json'),'utf8'))}
  catch(e){if(e.code==='ENOENT')return '';throw Error('network config')}
  if(!Array.isArray(records?.codex))throw Error('network config')
  const match=records.codex.find(r=>r.node===p.node&&r.host===p.host&&r.user===p.user&&r.port===p.port)
  if(!match)return ''
  const url=match.proxy
  if(typeof url!=='string'||!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(url)||Number(url.split(':').at(-1))>65535)throw Error('network config')
  return url
}
function command(p,kind,op,slot='-',expected='-',previous='-'){
  if(!p||!['list','quota','login','reauth','switch','retire'].includes(op))throw Error('unsupported')
  const args=['python3','-I','-S','-c',program,p.node,kind,op,slot,expected,previous]
  if(p.proxy&&kind==='codex')args.push(p.proxy)
  return ['/usr/bin/ssh',['list','quota','retire'].includes(op)?'-T':'-tt','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=5','-o','ClearAllForwardings=yes','-o','ForwardAgent=no','-l',p.user,'-p',String(p.port),'--',p.host,args.map(quote).join(' ')]
}
// The SSH reply is untrusted. Only bounded percentages, fixed period labels and
// numeric reset times survive both checks. Never mirror raw CLI output to IPC.
function readUsage(usage,checked){
  if(!Array.isArray(usage?.windows)||usage.windows.length>8)return
  const windows=[]
  for(const w of usage.windows){
    if(!Number.isFinite(w?.left)||w.left<0||w.left>100||![0,300,10080].includes(w.mins))return
    const reset=Number.isFinite(w.reset)&&w.reset>=0&&w.reset<=8.64e12?w.reset*1000:null
    windows.push({label:w.mins===300?'5 小时':w.mins===10080?'周':'额度',left:w.left,reset})
  }
  if(usage.allowed===false)return {checked,status:'empty',left:0,windows}
  if(!windows.length)return
  if(usage.allowed!==true)return {checked,status:'unknown',windows}
  const left=Math.min(...windows.map(w=>w.left))
  return {checked,status:left>0?'ready':'empty',left,windows}
}
const problems=['NETWORK','TIMEOUT','AUTH','CLI']
export function remoteAccounts(kind,rows,{onlyId='',quota=false,checked=Date.now()}={}){
  if(!Array.isArray(rows)||!rows.length||rows.length>13||onlyId&&rows.length!==1)throw Error('invalid list')
  const ids=new Set()
  return rows.map((r,i)=>{
    const primary=r.id===kind
    if(typeof r.id!=='string'||(!primary&&!uuid.test(r.id))||ids.has(r.id)||
      (onlyId?r.id!==onlyId:primary!==(i===0)))throw Error('invalid remote account')
    ids.add(r.id)
    const email=accountEmail(r.email)
    const status=email?'signed':['login','missing'].includes(r.status)?r.status:'unknown'
    const account={id:r.id,primary,name:primary?'远程登录':onlyId?'备用账号':'备用 '+i,email,status,checked}
    if(!email&&problems.includes(r.reason))account.problem=r.reason
    if(!primary&&typeof r.revision==='string'&&/^[a-f0-9]{64}$/.test(r.revision))account.revision=r.revision
    if(quota&&email){
      const usage=readUsage(r.usage,checked)
      if(usage)account.quota=usage
      else account.quotaProblem=problems.includes(r.reason)?r.reason:'CLI'
    }
    return account
  })
}
export async function remotePool(d,params,expected){
  const {scope,kind,op,id,group='gemini'}=params
  const quota=op==='refresh'||op==='refreshOne'
  const onlyId=op==='refreshOne'?id:''
  if(!['codex','agy'].includes(kind)||!['quick','list','refresh','refreshOne'].includes(op)||
    (op==='refreshOne'&&(typeof id!=='string'||id!==kind&&!uuid.test(id)))||
    !['gemini','claude'].includes(group))throw Error('remote read only')
  const result={kind,scope:scope||'unknown',device:'远程设备',remote:true,accounts:[],notice:'无法确认当前设备，未读取本机账号。'}
  if(!scope||scope==='unknown'){result.device='未识别设备';return result}
  try{
    const p=matchPeer(await peers(d),scope)
    if(expected&&JSON.stringify(p)!==JSON.stringify(expected))throw Error('invalid target')
    if(!p){result.notice='此连接不支持读取远程登录，已隔离本机账号。';return result}
    result.device=p.host
    if(kind==='codex')p.proxy=await deviceProxy(d,p)
    const [file,...args]=command(p,kind,quota?'quota':'list',onlyId||'-',quota&&kind==='agy'?group:'-')
    // Count connection and read time against freshness, independent of the peer's clock.
    const checked=Date.now()
    const {stdout}=await run(file,args,{timeout:76000,maxBuffer:65536})
    result.accounts=remoteAccounts(kind,JSON.parse(stdout.trim().split('\n').at(-1)),{quota,onlyId,checked})
    result.notice=''
  }catch(e){result.notice=e.message==='network config'?'该设备的调度台网络设置无效，请检查本机配置。':'设备未连接或身份核对失败。未读取本机账号。'}
  return result
}

async function terminal(d,args){
  const file=join(d,randomUUID()+'.command')
  await writeFile(file,'#!/bin/sh\numask 077\n/bin/unlink "$0" || exit 1\ncd "$HOME" || exit 1\nexec '+args.map(quote).join(' ')+'\n',{mode:0o700,flag:'wx'})
  await run('/usr/bin/open',['-a','Terminal',file])
}
const backupRef=a=>a.id+':'+a.revision
const defaults=()=>({mode:'balance',group:'gemini',reserve:0})
export function deviceManager(d,handle,enroll,snapshots=views(),settings=defaults){
  const sessions=new Map()
  const paired=pairedViews(snapshots,settings,(req,p)=>remotePool(d,req,p),async scope=>matchPeer(await peers(d),scope))
  return async ({op,scope,kind,id,target,ticket,onlyId,viewId,preferCache,purge})=>{
    const records=await peers(d)
    const devices=[{scope:'local',label:'本机 Mac'}]
    for(const r of records){
      const key='remote-peer:'+r.peerId,p=matchPeer(records,key)
      if(p)devices.push({scope:key,label:p.user+'@'+p.host+':'+p.port})
    }
    if(op==='devices')return devices
    const peer=s=>s==='local'?null:matchPeer(records,s)
    const p=peer(scope)
    if(op==='snapshot'&&!p){if(scope!=='local')snapshots?.forget(scope,kind);return null}
    if(p===undefined||!['codex','agy'].includes(kind))throw Error('invalid target')
    for(const [k,v] of sessions)if(v.until<Date.now())sessions.delete(k)
    if(op==='snapshot'){
      if(!id)return paired.snapshot(scope,kind,p)
      const pair=snapshots?.select({scope,kind,id,viewId},p)
      if(!pair)return null
      const key=randomUUID()
      sessions.set(key,{scope,kind,viewId,selection:id,accounts:[pair.from,pair.to],until:Date.now()+180000,
        targets:[JSON.stringify([scope,p])]})
      return {ticket:key}
    }
    if(op==='list'){
      if(onlyId&&typeof onlyId!=='string')throw Error('unsupported')
      const result=p?await paired.list({scope,kind,id,onlyId,viewId,preferCache},p):
        await handle({scope,kind,op:onlyId?'refreshOne':id==='refresh'?'refresh':'list',id:onlyId,preferCache:preferCache===true})
      if(result.failed||!result.accounts.length)return {...result,ticket:''}
      const key=randomUUID()
      sessions.set(key,{scope,kind,viewId:result.viewId,accounts:result.accounts,until:Date.now()+180000,
        targets:devices.map(x=>JSON.stringify([x.scope,peer(x.scope)]))})
      return {...result,ticket:key}
    }
    const v=sessions.get(ticket)
    sessions.delete(ticket)
    if(!v||v.until<=Date.now()||v.scope!==scope||v.kind!==kind||!v.targets.includes(JSON.stringify([scope,p])))throw Error('expired')
    if(p){
      const latest=snapshots.read(scope,kind,p)
      if(!latest||latest.failed||latest.viewId!==v.viewId)throw Error('expired')
    }
    if(v.selection&&(op!=='switch'||id!==v.selection))throw Error('expired')
    const a=v.accounts.find(x=>x.id===id)
    const main=v.accounts.find(x=>x.primary)
    const backup=p&&a&&!a.primary&&uuid.test(a.id)&&/^[a-f0-9]{64}$/.test(a.revision)
    const repairable=backup&&!a.email&&(a.problem==='AUTH'||a.status==='login')
    if(op==='retire'&&backup&&purge===undefined){
      const label=devices.find(x=>x.scope===scope).label
      let ok
      try{ok=await confirmRetire(label,kind,a)}
      catch{return {notice:'无法打开 Mac 系统确认框，未移出账号。',unchanged:true}}
      if(!ok)return {notice:'已取消移出，备用登录未改变。',unchanged:true}
      if(v.until<=Date.now())throw Error('expired')
      if(JSON.stringify(matchPeer(await peers(d),scope))!==JSON.stringify(p))throw Error('invalid target')
      const result=await retireBackup(command(p,kind,'retire',a.id,a.revision,'keep'),a.id)
      snapshots?.forget(scope,kind)
      return result
    }
    let args
    if(op==='switch'&&a?.email&&!a.primary&&main?.email&&hash(a.email)!==hash(main.email)){
      if(!p&&a.ticket){
        const r=await handle({op:'switch',kind,id,value:a.ticket,approvalUntil:v.until})
        return {notice:r.notice,confirmed:r.confirmed,changed:r.changed}
      }
      if(!p||!uuid.test(id))throw Error()
      if(kind==='codex')p.proxy=await deviceProxy(d,p)
      args=command(p,kind,'switch',id,hash(a.email),hash(main.email))
    }else if(op==='reauth'&&repairable){
      if(kind==='codex')p.proxy=await deviceProxy(d,p)
      await terminal(d,command(p,kind,'reauth',randomUUID(),'-',backupRef(a)))
      snapshots?.forget(scope,kind)
      return {interactive:true,notice:'已在 Mac 终端打开「'+a.name+'」的独立授权。完成后请刷新此设备核对登录。'}
    }else if(op==='link'&&a?.email&&scope!==target&&v.targets.includes(JSON.stringify([target,peer(target)]))){
      const dest=peer(target)
      if(!dest){
        const notice=await enroll(kind,hash(a.email))
        return {notice,interactive:true,changed:true}
      }
      if(kind==='codex')dest.proxy=await deviceProxy(d,dest)
      args=command(dest,kind,'login',randomUUID(),hash(a.email))
    }else if(op==='add'&&p){
      if(kind==='codex')p.proxy=await deviceProxy(d,p)
      args=command(p,kind,'login',randomUUID())
    }else throw Error('unsupported')
    await terminal(d,args)
    if(op==='link')snapshots?.forget(target,kind)
    else if(p)snapshots?.forget(scope,kind)
    const action=op==='switch'?'切换':'独立登录'
    const notice='请在 Mac 终端完成'+action+'，再刷新目标设备核对登录。'
    return op==='switch'?notice:{notice,interactive:true}
  }
}
