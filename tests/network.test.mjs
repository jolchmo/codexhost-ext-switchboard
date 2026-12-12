import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,realpath,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {deviceProxy,remoteAccounts} from '../backend/remote.mjs'
const account={email:'person@example.test',kind:'codex',id:randomUUID()}
async function setup(t){
  const dir=await realpath(await mkdtemp(join(tmpdir(),'sb-approval-')))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  return dir
}

test('the paired network setting is private to a single node and only accepts loopback HTTP without credentials',async t=>{
  const d=await setup(t)
  const peer={host:'example',user:'nobody',port:22,node:randomUUID()}
  const config=proxy=>writeFile(join(d,'device-network.json'),JSON.stringify({codex:[{...peer,proxy}]}))
  assert.equal(await deviceProxy(d,peer),'')
  const valid='http://127.0.0.1:7890'
  await config(valid)
  assert.equal(await deviceProxy(d,peer),valid)
  for(const diff of [{host:'other'},{user:'other'},{node:randomUUID()},{port:123}])
    assert.equal(await deviceProxy(d,{...peer,...diff}),'')
  for(const proxy of ['https://outside.example','http://login@127.0.0.1:7890','http://127.0.0.1:70123','http://127.0.0.1:70/']){
    await config(proxy)
    await assert.rejects(deviceProxy(d,peer),/network config/)
  }
})
test('a normal remote list and a partially unavailable list cross strict host IPC without undefined properties',()=>{
  for(const kind of ['codex','agy']){
    const primary={id:kind,email:'default@example.test'}
    const backup={id:randomUUID(),email:account.email}
    for(const reason of ['NETWORK','TIMEOUT','AUTH','CLI','private reason',null]){
      const input=[primary,backup,{id:randomUUID(),reason}]
      const rows=remoteAccounts(kind,input)
      assert.deepEqual(rows,JSON.parse(JSON.stringify(rows)))
      assert.deepEqual(rows.map(a=>a.status),['signed','signed','unknown'])
      assert.equal(rows[2].problem,['NETWORK','TIMEOUT','AUTH','CLI'].includes(reason)?reason:undefined)
      assert.ok(!Object.hasOwn(rows[0],'problem')&&!Object.hasOwn(rows[1],'problem'))
    }
    assert.throws(()=>remoteAccounts(kind,[backup,primary]))
  }
})
