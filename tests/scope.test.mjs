import {test} from 'node:test'
import assert from 'node:assert/strict'
import {scopeOf} from '../shared/scope.mjs'
import {matchPeer,remotePool} from '../backend/remote.mjs'
const key=(prefix,host)=>prefix+Buffer.from(JSON.stringify([host,'test'])).toString('base64url')
const peer='remote-peer:test'
const workspaceId=key('remote-workspace:',peer)
test('uses the active device even when a remote draft has a temporary session ID',()=>{
  assert.equal(scopeOf({isRemote:false,workspaceId:'codex-project:local'}),'local')
  assert.equal(scopeOf({isRemote:true,workspaceId,isBlank:true,id:'web-remote:draft'}),peer)
  assert.equal(scopeOf({isRemote:true,id:key('web-remote:',peer)}),peer)
  assert.equal(scopeOf({isRemote:false,workspaceId}),peer)
})
test('conflicting, missing or malformed identities do not resolve as local',()=>{
  for(const s of [null,{}, {isRemote:true},{isRemote:false,id:'web-remote:invalid'},
    {isRemote:true,id:key('web-remote:','local')},{isRemote:true,workspaceId,id:key('web-remote:','remote-peer:other')}])
    assert.equal(scopeOf(s),'unknown')
})
test('only an enabled paired SSH key target can supply the remote login',()=>{
  const record={peerId:'test',nodeId:'12345678-1234-1234-1234-123456789abc',enabled:true,transportKind:'ssh',token:'unused',ssh:{authMode:'key',host:'test-server',port:22,user:'user'}}
  assert.deepEqual(Object.keys(matchPeer([record],peer)),['host','user','port','node'])
  assert.equal(matchPeer([{...record,enabled:false}],peer),undefined)
  assert.equal(matchPeer([record],'remote-peer:other'),undefined)
  assert.equal(matchPeer([{...record,ssh:{...record.ssh,host:'-invalid'}}],peer),undefined)
})
test('unknown devices return no accounts and remote mutations are rejected',async()=>{
  for(const op of ['login','import','switch','quickSwitch','pause','add','verify','cc','file'])
    await assert.rejects(remotePool('/unused',{op,kind:'codex',scope:peer}))
  for(const scope of [undefined,'unknown',peer])
    assert.deepEqual((await remotePool('/unused',{op:'quick',kind:'codex',scope})).accounts,[])
})
