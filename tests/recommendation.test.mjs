import test from 'node:test'
import assert from 'node:assert/strict'
import {choose, eligible, expiresAt, stale} from '../shared/quota.mjs'
import {summary, statusText} from '../page/summary.mjs'
import {accountName} from '../shared/changes.mjs'
import {deviceManager} from '../backend/remote.mjs'

const now = 100_000
const first = {id:'first', primary:true, status:'ready', email:'one@example.test', checked:now, left:25}
const second = {id:'second', ticket:'approved', status:'ready', email:'two@example.test', checked:now, left:80}

test('a reset or cache deadline invalidates a recommendation, including the precise boundary', () => {
  const soon = {...second, windows:[{reset:now+10_000},{reset:now+2_000},{reset:null}]}
  assert.equal(expiresAt(soon),now+2_000)
  assert.equal(stale(soon,now+1_999),false)
  assert.equal(choose([first,soon],'balance',0,now+2_000),first)
  assert.equal(stale(first,now+60_000),true)
  assert.equal(choose([first,second],'balance',0,now+60_000),null)
  assert.equal(eligible({...first,windows:[{reset:null},{reset:NaN}]},0,now),true)
})

test('dashboard follows priority order, keeps manual selection manual and explains exclusions', () => {
  const data={accounts:[first,second],reserve:5,mode:'balance'}
  assert.equal(summary(data,now).picked,second)
  assert.match(summary(data,now).reason,/80%/)
  assert.equal(summary({...data,mode:'priority'},now).picked,first)
  assert.equal(summary({...data,mode:'manual'},now).picked,null)
  for(const row of [{...second,paused:true},{...second,pending:true},{...second,ticket:''},{...second,checked:now-60_000}]){
    const info=summary({...data,accounts:[first,row]},now)
    assert.equal(info.picked,first)
    assert.match(info.meta,/1 个符合条件/)
  }
  assert.match(summary({...data,reserve:80},now).reason,/保留线/)
  assert.match(summary(data,now+60_000).reason,/过期/)
  assert.match(summary({...data,accounts:[{...first,paused:true}]},now).reason,/暂停/)
  assert.equal(statusText({...first,status:'empty'},true,now),'额度耗尽')
  assert.equal(statusText(first,true,now+60_000),'待刷新')
  assert.equal(statusText(first,false,now+60_000),'已登录')
})

test('an email in a custom label stays out of hidden account names', () => {
  assert.equal(accountName({...second,name:'work user@example.test'},true),'备用账号')
  assert.equal(accountName({...first,name:'my main'},true),'my main')
  assert.equal(accountName({...second,name:'work'},false),second.email)
  assert.equal(accountName({...first,name:'user@example.test'},true),'当前账号')
  assert.equal(accountName({...first,name:'原默认账号'},true),'原主账号')
})

test('device refresh targets exactly one local account and issues a new one-use confirmation',async()=>{
  const calls=[]
  const manage=deviceManager('/unused/fake/plugin', async req=>{
    calls.push(req)
    if(req.op==='switch')return {notice:'checked',changed:true,confirmed:true}
    return {accounts:[first,second]}
  })
  const base={kind:'codex',scope:'local'}
  const r=await manage({...base,op:'list',onlyId:second.id})
  assert.equal(calls[0].op,'refreshOne')
  assert.equal(calls[0].id,second.id)
  assert.ok(r.ticket)
  const swap={...base,op:'switch',id:second.id,ticket:r.ticket}
  assert.deepEqual(await manage(swap),{notice:'checked',changed:true,confirmed:true})
  await assert.rejects(manage(swap),/expired/)
  assert.equal(calls.length,2)
  assert.equal(calls[1].value,second.ticket)
  await assert.rejects(manage({...base,op:'list',onlyId:{id:'other'}}),/unsupported/)
})

test('no device action ticket is issued if the identity list is unavailable',async()=>{
  const manage=deviceManager('/unused/fake/plugin',async()=>({accounts:[]}))
  const r=await manage({scope:'local',kind:'codex',op:'list'})
  assert.equal(r.ticket,'')
})

test('equal remaining quota keeps the active account while explicit priority continues to respect the list',()=>{
  const current={...first,left:80,last:12345}
  assert.equal(choose([second,current],'balance',5,now),current)
  assert.equal(choose([second,current],'priority',5,now),second)
})
