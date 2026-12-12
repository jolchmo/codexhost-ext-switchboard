import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,readFile,realpath,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {authorizationDialog,localSupervisor,validChallenge} from '../backend/authorization.mjs'
import {confirmSwitchScript,switchReply} from '../backend/switch-remote.mjs'
import {requestRemoteSwitch} from '../shared/switch.mjs'
import {views} from '../backend/views.mjs'
import {dispatch} from '../backend/jobs.mjs'
import {request} from '../shared/request.mjs'

const slot=randomUUID(),revision='d'.repeat(64)
const previous={email:'first@example.test',state:'known',generation:'a'.repeat(64),supported:true}
const account={id:slot,email:'second@example.test',status:'signed',revision}
const primary={id:'codex',email:previous.email,primary:true,host:previous,status:'signed'}
const peer={host:'example.invalid',node:randomUUID(),user:'fixture',port:22}
const scope='remote-peer:fixture',kind='codex'
const header='SWITCHED '+slot+'\n'
const packet=body=>header+JSON.stringify({slot,revision,...body})
const reply=(message,combined=true)=>switchReply(message,kind,account,previous,combined)
const input={scope,kind,remote:true,accounts:[primary,account],viewId:'v1'}

test('Mac handoff accepts only typed, bounded challenges, never a general web URL',()=>{
  assert.ok(validChallenge('codex','A7FG-3H2B'))
  const google='https://accounts.google.com/o/oauth2/v2/auth?client_id=example.apps.googleusercontent.com&response_type=code'
  assert.ok(validChallenge('agy',google))
  for(const item of ['abc',google,'$(open)','ABC DEF','https://auth.openai.com/codex/device','A'.repeat(30),'DEMO-0234\nSTOP'])
    assert.equal(validChallenge('codex',item),false)
  for(const item of [google.replace('google.com','google.com.invalid'),google.replace('https','http'),google+'#ignored',
    google.replace('code','token'),google.replace('google.com','google.com@invalid'),google.replace('example.apps.googleusercontent.com','invalid')])
    assert.equal(validChallenge('agy',item),false)
  assert.doesNotMatch(authorizationDialog,/clipboard|pasteboard|doShellScript|eval\(/i)
  assert.match(confirmSwitchScript,/default button "取消".*giving up after 65/)
})

test('native authorization reads private stdin, supports cancellation and timeout without opening any windows',{skip:process.platform!=='darwin'},()=>{
  // Keep the real JXA Foundation stdin reader and loop. Substitute every
  // interactive boundary before invoking osascript. Fail closed on drift.
  const simulate=(result,local=false)=>{
    const script=authorizationDialog
      .replace('Application.currentApplication()','({activate:function(){},displayDialog:function(){'+result+'}})')
      .replaceAll('$.NSWorkspace.sharedWorkspace.openURL($.NSURL.URLWithString(address))','Boolean($.NSURL.URLWithString(address))')
    assert.doesNotMatch(script,/NSWorkspace|Application\.currentApplication|\.openURL/)
    return execFileSync('/usr/bin/osascript',['-l','JavaScript','-e',script],{input:JSON.stringify({kind,device:'demo',local,challenge:'MOCK-9999'}),encoding:'utf8',timeout:4000}).trim()
  }
  assert.equal(simulate('return {gaveUp:true}'),'TIMEOUT')
  assert.equal(simulate('throw {errorNumber:-128}',true),'CANCELED')
  assert.equal(simulate('throw {errorNumber:1}'),'FAILED')
})

test('losing the parent pipe stops and reaps the disposable local login CLI',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'switchboard-test-')))
  t.after(()=>rm(root,{recursive:true,force:true}))
  await writeFile(join(root,'codex'),`#!/usr/bin/python3
import os,sys,time
assert sys.argv[1:]==['login']
with open('created','w') as f: f.write(str(os.getpid()))
time.sleep(12)
`,{mode:0o700})
  const child=spawn('/usr/bin/python3',['-I','-S','-c',localSupervisor,'codex'],{
    cwd:root,env:{HOME:root,PATH:root},stdio:['pipe','ignore','ignore']})
  t.after(()=>child.stdin.end())
  const end=once(child,'close')
  let pid=0
  for(let i=0;i<100&&!pid;i++){
    pid=Number(await readFile(join(root,'created'),'utf8').catch(()=>''))
    if(!pid)await delay(25)
  }
  assert.ok(pid>1)
  child.stdin.end()
  assert.equal((await end)[0],125)
  assert.throws(()=>process.kill(pid,0),{code:'ESRCH'})
})

test('a switch receipt survives a lost restart response without reporting a confirmed Host',()=>{
  for(const raw of [header,header+'incomplete',packet({code:'RESTARTED',host:previous}),packet({code:'UNCERTAIN'}),packet({slot:randomUUID()})]){
    const result=reply(raw)
    assert.equal(result.swapped,true)
    assert.ok(!result.confirmed)
    assert.equal(result.host,undefined)
    assert.match(result.notice,/已切换.*暂勿重复/)
    assert.doesNotMatch(result.notice,/已重启|账号与设备登录一致/)
  }
  assert.equal(reply('SWITCHED '+randomUUID()).swapped,undefined)
  assert.match(reply('SB_ERROR '+slot+' HOST_CHANGED').notice,/未切换也未重启/)
  assert.match(reply('SB_ERROR '+slot+' RESTORED').notice,/已恢复/)
  assert.doesNotMatch(reply('stdout-private').notice,/private/)
  const changed={...previous,generation:'b'.repeat(64)}
  const stale=reply(packet({code:'RESTARTED',host:changed}))
  assert.equal(stale.confirmed,false)
  assert.match(stale.notice,/不一致/)
  const aligned=reply(packet({code:'RESTARTED',host:{...changed,email:account.email}}))
  assert.ok(aligned.confirmed)
  assert.match(aligned.notice,/后台账号与设备登录一致/)
})

test('lost acknowledgements never restore old green markers, while a verified login-only switch separates both accounts',()=>{
  const cache=views()
  cache.remember(input,peer)
  const current=()=>cache.read(scope,kind,peer)
  const start=current()
  cache.afterSwitch(scope,kind,peer,start.viewId,slot,reply(packet({code:'LOGIN',host:previous}),false))
  assert.deepEqual(current().accounts.map(a=>a.email),[account.email,primary.email])
  assert.equal(current().accounts[0].host.email,primary.email)
  assert.notEqual(start.viewId,current().viewId)
  cache.afterSwitch(scope,kind,peer,current().viewId,slot,reply(header))
  assert.equal(current().failed,true)
  assert.equal(current().accounts[0].host,undefined)
  assert.equal(current().accounts[1].canSwitch,false)
})

test('switch mode is bound at preview and a workspace change prevents dispatch',async()=>{
  const calls=[]
  let active=false
  const api={backend:{invoke:async (op,payload)=>{
    calls.push([op,payload])
    active=false
    return op==='snapshot'?{ticket:'once'}:{value:{confirmed:true}}
  }}}
  await assert.rejects(requestRemoteSwitch(api,scope,kind,input,slot,true,()=>active))
  assert.equal(calls.length,0)
  active=true
  await assert.rejects(requestRemoteSwitch(api,scope,kind,input,slot,true,()=>active))
  assert.equal(calls.length,1)
  assert.equal(calls[0][1].intent,'switchRestart')
  await requestRemoteSwitch(api,scope,kind,input,slot,false,()=>true)
  assert.equal(calls[1][1].intent,'switch')
  assert.equal(calls[2][1].params.mode,'login')
  assert.doesNotMatch(JSON.stringify(calls),/@example|generation|authorization/)
})

test('job polling exposes only fixed status messages and reports an acknowledged login even after IPC loss',async()=>{
  let release
  const handler=dispatch((_,__,progress)=>{progress('reloading');progress('DO-NOT-RETURN');return new Promise(r=>release=r)})
  const {key}=handler({method:'devices',params:{op:'switch'}})
  await Promise.resolve()
  assert.deepEqual(handler({key}),{key,stage:'reloading'})
  release({confirmed:true})
  const progress=[]
  let calls=0
  const api={backend:{invoke:async()=>{
    if(++calls===1)return {key}
    if(calls===2)return {key,stage:'reloading'}
    throw Error('ignored')
  }}}
  await assert.rejects(request(api,'devices',{op:'switch'},text=>progress.push(text)),e=>/已切换.*中断/.test(e.notice))
  assert.match(progress[0],/已切换.*核对远端后台/)
  assert.equal(calls,3)
})
