import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {views} from '../backend/views.mjs'
import {deviceManager} from '../backend/remote.mjs'

const scope='remote-peer:mock',kind='codex',id=randomUUID()
const peer={host:'dummy.invalid',port:22,user:'me',node:randomUUID()}
const input={scope,kind,accounts:[
  {id:kind,primary:true,name:'remote',email:'main@example.test',checked:100,status:'signed'},
  {id,name:'other',email:'other@example.test',checked:200,status:'signed',ticket:'private-ticket',tokens:'private'}
]}

test('snapshots are isolated by tool and paired node and never persist approval fields',()=>{
  const cache=views()
  cache.remember(input,peer)
  const view=cache.read(scope,kind,peer)
  assert.equal(view.checked,200)
  assert.equal(view.accounts[1].canSwitch,true)
  assert.deepEqual(view,JSON.parse(JSON.stringify(view)))
  assert.doesNotMatch(JSON.stringify(view),/private|ticket|tokens/)
  assert.equal(cache.read('local',kind),null)
  assert.equal(cache.read(scope,'agy',peer),null)
  assert.equal(cache.read(scope,kind,{...peer,node:randomUUID()}),null)
  assert.equal(cache.read(scope,kind,peer),null)
})
test('a failed read keeps display rows but blocks selection until a successful refresh',()=>{
  const cache=views()
  cache.remember(input,peer)
  const previous=cache.read(scope,kind,peer)
  const selection={scope,kind,viewId:previous.viewId,id}
  assert.ok(cache.select(selection,peer))
  cache.remember({...input,accounts:[]},peer)
  const failed=cache.read(scope,kind,peer)
  assert.ok(failed.failed)
  assert.equal(failed.accounts.length,2)
  assert.ok(!cache.select(selection,peer))
  cache.remember(input,peer)
  assert.ok(!cache.select(selection,peer))
  assert.ok(cache.select({...selection,viewId:cache.read(scope,kind,peer).viewId},peer))
})
test('remote picker approval can only be used once, for its exact row, action and peer',async t=>{
  const data=await mkdtemp(join(tmpdir(),'sb-view-'))
  t.after(()=>rm(data,{recursive:true,force:true}))
  await mkdir(join(data,'web'))
  const record={enabled:true,nodeId:peer.node,peerId:'mock',transportKind:'ssh',
    ssh:{authMode:'key',host:peer.host,port:peer.port,user:peer.user}}
  const pair=r=>writeFile(join(data,'web/remote-peers-v1.json'),JSON.stringify([r]))
  await pair(record)
  const cache=views()
  cache.remember(input,peer)
  const call=deviceManager(join(data,'host-extension-data/account-switchboard'),null,null,cache)
  const result=await call({scope,kind,op:'list',preferCache:true})
  assert.equal(result.cachedAt,200)
  const {viewId}=await call({scope,kind,op:'snapshot'})
  const approval=()=>call({scope,kind,op:'snapshot',id,viewId})
  for(const override of [{op:'restart'},{op:'copy'},{id:randomUUID()},{kind:'agy'}]){
    const {ticket}=await approval()
    const args={scope,kind,op:'switch',id,ticket}
    await assert.rejects(call({...args,...override}),/expired/)
    await assert.rejects(call(args),/expired/)
  }
  const {ticket}=await approval()
  await pair({...record,nodeId:randomUUID()})
  await assert.rejects(call({scope,kind,op:'switch',id,ticket}),/expired/)
  assert.equal(await approval(),null)
})
