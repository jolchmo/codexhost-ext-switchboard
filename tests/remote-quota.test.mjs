import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,realpathSync,mkdirSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {program} from '../backend/device-program.mjs'
import {remoteAccounts} from '../backend/remote.mjs'
import {pairedViews} from '../backend/paired-views.mjs'
import {views} from '../backend/views.mjs'
import {summary} from '../page/summary.mjs'
import {switchWarning} from '../shared/quota.mjs'

const slot=randomUUID(),node=randomUUID()
const scope='remote-peer:fixture',peer={node,host:'example.invalid',user:'sample',port:22}
const write=(file,value,mode=0o600)=>{
  mkdirSync(dirname(file),{recursive:true,mode:0o700})
  writeFileSync(file,value,{mode})
}

function machine(t,kind){
  const home=realpathSync(mkdtempSync(join(tmpdir(),'sb-usage-')))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const linked=join(home,'.codexhost/host-extension-data/account-switchboard/linked',kind,slot)
  write(join(home,'.codexhost/web/node-identity-v1.json'),JSON.stringify({nodeId:node}))
  write(join(linked,'enabled'),'')
  const events=join(home,'events')
  write(events,'')
  const setup=`#!/usr/bin/env python3
import os,sys,json
from pathlib import Path
h=Path.home()
def log(event):
    with open(${JSON.stringify(events)},'a') as f: print(('backup' if h.name=='${slot}' else 'main'),event,file=f)
def reply(id,result):
    print(json.dumps({'id':id,'result':result}),flush=True)
`
  write(join(home,'.local/bin',kind),setup+(kind==='codex'?`
assert sys.argv[1:]==['app-server']
assert os.environ['CODEX_HOME']==str(h/'.codex')
for line in sys.stdin:
    m=json.loads(line)
    method=m['method']
    if method=='initialize': reply(m['id'],{})
    elif method=='account/read':
        assert m['params']==dict(refreshToken=False)
        log('identity')
        print(json.dumps({'method':'noise','params':{'data':'secret'}}))
        reply(m['id'],dict(account=dict(email='user@example.test',tokens='secret')))
    elif method=='account/rateLimits/read':
        log('quota')
        assert m['params']==dict(excludeResetCreditDetails=True)
        if (h/'fail').exists():
            print(json.dumps(dict(id=m['id'],error=dict(message='network secret'))),flush=True)
        else:
            w=dict(usedPercent=17,resetsAt=1900000000,windowDurationMins=300,debug='secret')
            bucket=dict(primary=w,secondary=dict(usedPercent=32,windowDurationMins=10080),credits=dict(balance='secret'))
            reply(m['id'],dict(rateLimitsByLimitId=dict(codex=bucket),ordinaryUsageAllowed=True,token='secret'))
`:`
if sys.argv[1:]==['login','--status']:
    log('identity')
    print('Signed in as team@example.test (Google OAuth)')
elif sys.argv[1:]==['usage','--json']:
    log('quota')
    def g(name,left):
        return dict(name=name,buckets=[dict(window='weekly',remaining_fraction=left,reset_time='2030-01-01T03:00:00+03:00',token='secret'),
            dict(window='five_hour',remaining_fraction=0.85,reset_time='secret')])
    print(json.dumps(dict(command=dict(data=dict(groups=[g('Gemini models',0.45),g('Claude and GPT',0.72)])),secret='secret')))
else: sys.exit(2)
`),0o700)
  return {linked,events:()=>readFileSync(events,'utf8').trim().split('\n').filter(Boolean),
    call(op,onlyId='-',group='-',device=node){
      const r=spawnSync('python3',['-I','-S','-c',program,device,kind,op,onlyId,group,'-'],
        {env:{HOME:home,PATH:process.env.PATH},encoding:'utf8',timeout:12000})
      assert.doesNotMatch(r.stdout+r.stderr,/secret|tokens|auth\.json|credits|balance/)
      return r
    }}
}

test('Codex probes the selected profile once, sends no raw usage or auth data and preserves identity on quota failure',t=>{
  const m=machine(t,'codex')
  for(const r of [m.call('quota','../elsewhere'),m.call('quota',randomUUID()),m.call('quota',slot,'-',randomUUID())])
    assert.notEqual(r.status,0)
  assert.deepEqual(m.events(),[])
  const r=m.call('quota',slot)
  assert.equal(r.status,0,r.stderr)
  const [row]=remoteAccounts('codex',JSON.parse(r.stdout),{quota:true,onlyId:slot})
  assert.equal(row.primary,false)
  assert.equal(row.email,'user@example.test')
  assert.equal(row.quota.left,68)
  assert.deepEqual(row.quota.windows,[{label:'5 小时',left:83,reset:1900000000000},{label:'周',left:68,reset:null}])
  assert.deepEqual(m.events(),['backup identity','backup quota'])
  write(join(m.linked,'fail'),'')
  const [fail]=remoteAccounts('codex',JSON.parse(m.call('quota',slot).stdout),{quota:true,onlyId:slot})
  assert.equal(fail.status,'signed')
  assert.equal(fail.quotaProblem,'NETWORK')
  assert.ok(!fail.problem&&!fail.quota)
  const login=JSON.parse(m.call('list').stdout)
  assert.equal(login.length,2)
  assert.ok(login.every(row=>!row.usage))
  assert.equal(m.events().filter(s=>s.endsWith('quota')).length,2)
})

test('Antigravity returns only the selected group and normalizes ISO times on the peer',t=>{
  const m=machine(t,'agy')
  assert.notEqual(m.call('quota','agy','other').status,0)
  assert.deepEqual(m.events(),[])
  for(const [group,left] of [['claude',72],['gemini',45]]){
    const r=m.call('quota','agy',group)
    assert.equal(r.status,0,r.stderr)
    const [row]=remoteAccounts('agy',JSON.parse(r.stdout),{onlyId:'agy',quota:true})
    assert.equal(row.quota.left,left)
    assert.equal(row.quota.status,'ready')
    assert.deepEqual(row.quota.windows,[{label:'周',left,reset:Date.parse('2030-01-01T00:00Z')},{label:'5 小时',left:85,reset:null}])
  }
  assert.deepEqual(m.events(),['main identity','main quota','main identity','main quota'])
})

const usage=(left,allowed=true)=>({allowed,windows:[{left,reset:null,mins:300}]})
test('remote usage cannot infer allowance, trust a supplied label, inject output or turn missing percentages into zero',()=>{
  const main={id:'codex',email:'one@example.test'}
  const row=usage=>remoteAccounts('codex',[{...main,usage,token:'secret'}],{quota:true})[0]
  assert.equal(row(usage(80,null)).quota.status,'unknown')
  assert.equal(row(usage(80,false)).quota.status,'empty')
  assert.equal(row(usage(0)).quota.status,'empty')
  for(const bad of [undefined,{},usage(null),usage(NaN),usage(101),usage(-2),usage('secret'),{...usage(1),windows:Array(9).fill(usage(1).windows[0])}]){
    const result=row(bad)
    assert.equal(result.quotaProblem,'CLI')
    assert.equal(result.quota,undefined)
    assert.deepEqual(result,JSON.parse(JSON.stringify(result)))
  }
  const safe=row({allowed:true,windows:[{label:'secret',left:12,mins:0,reset:Infinity}]})
  assert.deepEqual(safe.quota.windows,[{label:'额度',left:12,reset:null}])
  assert.doesNotMatch(JSON.stringify(safe),/secret/)
  assert.throws(()=>remoteAccounts('codex',[main,main]))
  assert.throws(()=>remoteAccounts('codex',[main],{onlyId:slot}))
  assert.throws(()=>remoteAccounts('codex',[main,{id:slot},{id:slot}]))
  assert.throws(()=>remoteAccounts('codex',[main,...Array.from({length:13},()=>({id:randomUUID()}))]))
})

function pair(kind='codex'){
  const state={group:'gemini',mode:'balance',reserve:0}
  const cache=views()
  const log=[]
  const run={peer,main:'one@example.test',backup:'two@example.test',when:Date.now(),left:82}
  const probe=async req=>{
    log.push(req)
    if(run.wait)await run.wait
    const rows=[{id:kind,email:run.main,usage:usage(10)},{id:slot,email:run.backup,usage:run.fail?null:usage(run.left),reason:'TIMEOUT'}]
    const onlyId=req.id||''
    const accounts=run.offline?[]:remoteAccounts(kind,onlyId?rows.filter(a=>a.id===onlyId):rows,
      {onlyId,quota:req.op!=='quick',checked:run.when})
    return {kind,scope,remote:true,accounts,notice:run.offline?'offline':''}
  }
  const pair=pairedViews(cache,()=>({...state}),probe,async()=>run.peer)
  return {cache,run,log,state,list:(id='',params={})=>pair.list({scope,kind,id,preferCache:!id,...params},peer),
    snap:()=>pair.snapshot(scope,kind,peer)}
}

test('login-only and one-row reads preserve the right timestamp. Failed quota is kept as history, never recommended',async()=>{
  const {run,list,snap,log,state}=pair()
  assert.equal((await list()).unread,true)
  assert.equal(snap(),null)
  assert.equal(log.length,0)
  const full=await list('quota')
  const {viewId}=full
  const now=run.when
  assert.equal(summary(full,now).picked.id,slot)
  state.reserve=20
  state.mode='priority'
  assert.equal(summary(await list(),now).picked.id,slot)
  state.mode='manual'
  assert.equal(summary(await list(),now).picked,null)
  state.mode='balance'
  run.when+=1000
  const login=await list('refresh')
  assert.equal(login.accounts[1].checked,now)
  assert.equal(snap().checked,run.when)
  assert.equal(snap().accounts[1].quota.checked,now)
  run.left=92
  const single=await list('quota',{onlyId:slot,viewId})
  assert.equal(single.accounts[0].checked,now)
  assert.equal(single.accounts[1].left,92)
  assert.equal(single.accounts[1].name,'备用 1')
  assert.equal(single.accounts[1].checked,run.when)
  assert.deepEqual(log.map(a=>a.op),['refresh','quick','refreshOne'])
  run.fail=true
  run.when+=1000
  const failed=await list('quota',{onlyId:slot,viewId})
  assert.equal(failed.accounts[1].quotaProblem,'TIMEOUT')
  assert.equal(failed.accounts[1].left,92)
  assert.ok(failed.accounts[1].invalidated)
  assert.equal(summary(failed,run.when).picked,null)
  assert.match(switchWarning(snap().accounts[1],20,run.when),/过期/)
  assert.equal(summary(await list('refresh'),run.when).picked,null)
  run.fail=false
  assert.equal(summary(await list('quota'),run.when).picked.id,slot)
  assert.equal(summary(await list(),run.when+60_000).picked,null)
})

test('cache is isolated across groups, re-pairs and profile changes, including reads in flight',async()=>{
  const {run,list,snap,state,log}=pair('agy')
  const {viewId}=await list('quota')
  state.group='claude'
  assert.equal(snap().accounts[0].quota,undefined)
  assert.equal((await list()).accounts[1].left,undefined)
  await list('quota',{onlyId:slot,viewId})
  assert.equal(snap().accounts[0].quota,undefined)
  assert.equal(log.at(-1).group,'claude')
  await assert.rejects(list('quota',{onlyId:slot,viewId:'changed'}),/expired/)
  run.backup='changed@example.test'
  const refused=await list('quota',{onlyId:slot,viewId})
  assert.equal(refused.failed,true)
  assert.match(refused.notice,/登录已变化/)
  assert.equal(snap().accounts[1].email,'two@example.test')
  await assert.rejects(list('quota',{onlyId:slot,viewId}),/expired/)
  const fresh=await list('refresh')
  assert.equal(fresh.accounts[1].left,undefined)
  run.peer={...peer,node:randomUUID()}
  await assert.rejects(list('quota'),/invalid target/)
})

test('a concurrent identical refresh reuses the same query, cached reads never block and failed transport disables selection',async()=>{
  const {cache,run,list,log,snap}=pair()
  const {viewId}=await list('quota')
  let release
  run.wait=new Promise(resolve=>{release=resolve})
  const jobs=[list('quota'),list('quota')]
  assert.equal(log.length,2)
  await assert.rejects(list('refresh'),/busy/)
  assert.equal((await list()).accounts.length,2)
  release()
  await Promise.all(jobs)
  assert.equal(log.length,2)
  run.offline=true
  const offline=await list('quota')
  assert.equal(offline.failed,true)
  assert.match(offline.notice,/offline.*保留上次结果/)
  assert.equal(snap().accounts.length,2)
  assert.equal(cache.select({scope,kind:'codex',id:slot,viewId},peer),undefined)
  assert.equal((await list()).failed,true)
  run.offline=false
  const restored=await list('refresh')
  assert.notEqual(restored.viewId,viewId)
  assert.equal(summary(restored,run.when).picked,null)
  assert.equal(summary(await list('quota'),run.when).picked.id,slot)
})
