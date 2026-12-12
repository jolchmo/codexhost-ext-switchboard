import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {realpath,mkdtemp,writeFile,mkdir,rm,chmod,rename,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {views} from '../backend/views.mjs'
import {deviceManager,remoteAccounts,separateHost} from '../backend/remote.mjs'
import {hostReport,localHost,restartReply,confirmHostScript} from '../backend/host.mjs'
import {hostState,hostStrip,hostReview,requestRestart} from '../shared/host-status.mjs'

const id='codex',scope='remote-peer:demo',kind='codex',version='a'.repeat(64),next='b'.repeat(64)
const peer={host:'machine.invalid',port:22,user:'demo',node:randomUUID()}
const signed={id,primary:true,status:'signed',email:'new@example.test'}
const report={state:'known',email:'old@example.test',supported:true,generation:version,checked:Date.now()}
const view=(host=report)=>({kind,scope,remote:true,viewId:'view',accounts:[{...signed,host}]})

test('a matching CLI and shared Host email is distinct from a changed, stale, unavailable or missing Host',()=>{
  const now=Date.now()
  const same=view({...report,email:'NEW@example.test',checked:now})
  assert.equal(hostState(same).label,'账号一致')
  assert.equal(hostState(same,now+60000).label,'上次账号一致')
  assert.equal(hostState(same,now+60000).status,'cached')
  assert.equal(hostState(view()).status,'different')
  assert.match(hostStrip(view(),false),/账号不一致.*设备登录.*new@example\.test.*后台账号.*old@example\.test.*仍消耗后台账号/s)
  assert.match(hostStrip(view(),false,{waiting:true}),/后台待核对.*刷新登录/)
  assert.doesNotMatch(hostStrip(view(),false,{waiting:true}),/reviewHost|@example/)
  const old=view({...report,checked:now-61000})
  assert.match(hostStrip(old,false),/上次账号不一致.*刷新后再判断/s)
  for(const state of ['unknown','offline','unidentified']){
    const item=view({state,checked:now})
    assert.equal(hostState(item).status,'pending')
    assert.doesNotMatch(hostStrip(item,false),/账号一致|reviewHost/)
  }
  assert.equal(hostState({...same,failed:true}).label,'后台待核对')
  assert.equal(hostState({...same,failed:true}).restart,false)
  assert.equal(hostStrip({...same,kind:'agy'},false),'')
  assert.doesNotMatch(hostStrip({...same,remote:false},false),/reviewHost/)
  assert.match(hostStrip(view({...report,supported:false}),false),/手动处理/)
})

test('privacy includes the comparison, preview, tooltip and restart controls in both views',()=>{
  for(const compact of [true,false]){
    const data=view()
    const strip=hostStrip(data,true,{compact})
    const preview=hostReview(data,true,'<dev>',compact)
    assert.doesNotMatch(strip+preview,/@example|<dev>|aaa{16}/)
    assert.match(strip,/账号不一致/)
    assert.match(preview,/&#60;dev&#62;.*任务会中断.*取消.*确认重启/s)
    assert.match(strip,compact?/data-act="reviewHost"/:/data-device="reviewHost"/)
  }
  assert.match(confirmHostScript,/default button "取消" cancel button "取消".*giving up after 65/)
})

test('only the primary Codex report reaches display data, without private descriptors or CLI payloads',()=>{
  const raw={...report,token:'secret',port:12345,runtimePath:'secret',accounts:['secret']}
  const checked=123
  assert.deepEqual(hostReport(raw,checked),{checked,state:'known',email:report.email})
  assert.deepEqual(hostReport({...raw,email:'<bad>'},checked),{checked,state:'unknown'})
  assert.equal(hostReport({...raw,generation:'bad'},checked,true).supported,undefined)
  assert.equal(hostReport({...raw,supported:'true'},checked,true).supported,false)
  const rows=remoteAccounts(kind,[{...signed,host:raw},{...signed,id:randomUUID(),primary:false,host:raw}],{checked})
  assert.deepEqual(rows[0].host,{...report,checked})
  assert.equal(rows[1].host,undefined)
  assert.doesNotMatch(JSON.stringify(rows),/secret|runtimePath|token|12345/)
  assert.equal(remoteAccounts('agy',[{id:'agy',host:raw}])[0].host,undefined)
})

test('a missing, public, or linked Host descriptor fails closed without a local action',async t=>{
  const data=await realpath(await mkdtemp(join(tmpdir(),'sb-owner-')))
  t.after(()=>rm(data,{recursive:true,force:true}))
  const path=join(data,'shared-host-ready.json')
  assert.equal((await localHost(data)).state,'offline')
  await writeFile(path,'{}')
  await chmod(path,0o644)
  assert.equal((await localHost(data)).state,'unknown')
  await rename(path,path+'.private')
  await symlink(path+'.private',path)
  assert.equal((await localHost(data)).state,'unknown')
})

test('a command exit alone never proves that the right Host account was picked up',()=>{
  for(const packet of [null,{code:'UNCERTAIN'},{code:'RESTARTED',host:report},{code:'RESTARTED',host:null}]){
    const reply=restartReply(packet,report,signed.email)
    assert.equal(reply.outcome,'uncertain')
    assert.doesNotMatch(reply.notice,/已重启/)
    assert.match(reply.notice,/暂勿重复/)
  }
  for(const code of ['BUSY','CHANGED','LOGIN_CHANGED','UNSUPPORTED','CHECK_FAILED'])
    assert.equal(restartReply({code},report,signed.email).outcome,'refused')
  assert.equal(restartReply({code:'RECHECK'},report,signed.email).outcome,'recheck')
  for(const [email,expected] of [[null,/待核对/],[signed.email,/登录一致/],[report.email,/不一致/]]){
    const result=restartReply({code:'RESTARTED',host:{...report,generation:next,email,token:'secret'}},report,signed.email)
    assert.equal(result.outcome,'restarted')
    assert.match(result.notice,expected)
    assert.doesNotMatch(JSON.stringify(result),/secret/)
  }
})

test('an old view or reused restart approval cannot switch, target a different peer or authorize another operation',async t=>{
  const root=await mkdtemp(join(tmpdir(),'sb-approval-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const web=join(root,'web')
  await mkdir(web)
  const self=randomUUID()
  await writeFile(join(web,'node-identity-v1.json'),JSON.stringify({nodeId:self}))
  const data=join(root,'host-extension-data/account-switchboard')
  assert.equal(await separateHost(data,peer),true)
  assert.equal(await separateHost(data,{...peer,host:'127.0.0.1'}),false)
  assert.equal(await separateHost(data,{...peer,node:self}),false)
  const pair=async node=>writeFile(join(web,'remote-peers-v1.json'),JSON.stringify([{peerId:'demo',nodeId:node,
    transportKind:'ssh',enabled:true,ssh:{...peer,authMode:'key'}}]))
  await pair(peer.node)
  const cache=views()
  cache.remember(view(),peer)
  const manage=deviceManager(join(root,'host-extension-data/account-switchboard'),null,null,cache)
  const {viewId}=cache.read(scope,kind,peer)
  const make={op:'snapshot',scope,kind,intent:'reloadHost',viewId,id}
  for(const change of [{kind:'agy'},{scope:'local'},{id:randomUUID()},{viewId:'bad'},{intent:'other'}])
    assert.equal(await manage({...make,...change}),null)
  const list=await manage({op:'list',scope,kind,preferCache:true})
  const execute={op:'reloadHost',id,kind,scope,viewId}
  await assert.rejects(manage({...execute,ticket:list.ticket}),/expired/)
  const {ticket}=await manage(make)
  await assert.rejects(manage({...execute,op:'retire',ticket}),/expired/)
  await assert.rejects(manage({...execute,ticket}),/expired/)
  const previous=await manage(make)
  cache.remember(view({...report,generation:next}),peer)
  await assert.rejects(manage({...execute,ticket:previous.ticket}),/expired/)
  const active=cache.read(scope,kind,peer)
  const changed=await manage({...make,viewId:active.viewId})
  await pair(randomUUID())
  await assert.rejects(manage({...execute,viewId:active.viewId,ticket:changed.ticket}),/expired/)
  cache.afterRestart(scope,peer,active.viewId)
  const final=cache.read(scope,kind,peer)
  assert.equal(final.failed,true)
  assert.equal(final.accounts[0].host.state,'unknown')
  assert.notEqual(final.viewId,active.viewId)
})

test('changing workspace during approval does not dispatch, and all restart arguments are opaque',async()=>{
  const calls=[]
  let here=true
  const api={backend:{async invoke(name,params){
    calls.push([name,params])
    if(name==='snapshot'){here=false;return {ticket:'once'}}
    return {value:{outcome:'canceled'}}
  }}}
  await assert.rejects(requestRestart(api,scope,kind,view(),()=>here))
  assert.equal(calls.length,1)
  await assert.rejects(requestRestart(api,'local',kind,view(),()=>true))
  assert.equal(calls.length,1)
  await requestRestart(api,scope,kind,view(),()=>true)
  assert.deepEqual(calls[2],['task',{method:'devices',params:{scope,kind,viewId:'view',id,op:'reloadHost',ticket:'once'}}])
  assert.doesNotMatch(JSON.stringify(calls),/@example|token|generation/)
})


test('a lost switch receipt suppresses old approvals and account reports until manual recheck',()=>{
  const cache=views()
  const input=view()
  const other={id:randomUUID(),email:'work@example.test',status:'signed',name:'Backup'}
  input.accounts.push(other)
  cache.remember(input,peer)
  const old=cache.read(scope,kind,peer)
  cache.waitForLogin(scope,peer)
  const pending=cache.read(scope,kind,peer)
  assert.notEqual(old.viewId,pending.viewId)
  assert.equal(pending.awaitingLogin,true)
  assert.equal(pending.failed,true)
  assert.equal(pending.accounts[0].host,undefined)
  assert.equal(pending.accounts[1].canSwitch,false)
  assert.equal(cache.select({scope,kind,id:other.id,viewId:old.viewId},peer),undefined)
  assert.match(hostStrip(pending,false),/刷新登录.*后台账号/)
  cache.remember(input,peer)
  assert.equal(cache.read(scope,kind,peer).awaitingLogin,undefined)
  assert.equal(cache.read(scope,kind,peer).accounts[1].canSwitch,true)
})

test('an already aligned report is accepted only for this device login and unchanged Host generation',()=>{
  const account={...report,email:signed.email}
  const reply=host=>restartReply({code:'ALIGNED',host},report,signed.email)
  assert.equal(reply(account).outcome,'aligned')
  assert.match(reply(account).notice,/没有重启/)
  assert.equal(reply({...account,generation:next}).outcome,'refused')
  assert.equal(reply(report).outcome,'refused')
})

test('incomplete identity data or an untrusted remote flag cannot enable restart',()=>{
  for(const raw of [{...report,state:'unknown'},{...report,state:'unidentified'},
    {...report,email:'<not-a-login>'},{...report,email:''},{...report,generation:'invalid'}]){
    const projected=hostReport(raw,Date.now(),true)
    assert.ok(!projected.supported)
    assert.equal(hostState(view(projected)).restart,false)
    assert.doesNotMatch(hostStrip(view(projected),false),/reviewHost/)
  }
  assert.equal(hostState(view({...report,state:'unknown'})).restart,false)
  assert.equal(hostState(view({...report,generation:''})).restart,false)
  assert.match(hostReview(view(),false,'test-device'),/\.codex.*自定义目录/s)
})

test('only a fixed remote restart diagnostic can enter the panel and it invalidates approvals',()=>{
  const blocked={...report,supported:false,restartReason:'VERSION'}
  const checked=Date.now()
  const projected=hostReport(blocked,checked,true)
  assert.equal(projected.restartReason,'VERSION')
  assert.match(hostStrip(view(projected),false),/版本与当前后台不一致/)
  assert.equal(hostReport({...blocked,supported:true},checked,true).supported,false)
  for(const unexpected of ['constructor','__proto__','/opt/private','<svg onload=alert(1)>',{email:'private'},['VERSION']]){
    const clean=hostReport({...blocked,restartReason:unexpected},checked,true)
    assert.equal(clean.restartReason,undefined)
    assert.doesNotMatch(hostStrip(view(clean),false),/onload|private|constructor|__proto__/)
  }
  assert.equal(hostReport(blocked,checked,false).restartReason,undefined)
  const cache=views()
  cache.remember(view(projected),peer)
  const before=cache.read(scope,kind,peer)
  cache.remember(view({...projected,restartReason:'NODE'}),peer)
  const during=cache.read(scope,kind,peer)
  assert.notEqual(before.viewId,during.viewId)
  cache.remember(view(),peer)
  const after=cache.read(scope,kind,peer)
  assert.notEqual(during.viewId,after.viewId)
  assert.equal(hostState(after).restart,true)
})
