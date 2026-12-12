import {test} from 'node:test'
import assert from 'node:assert/strict'
import {realpathSync,mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {deviceCall,googleLogin} from './fixtures/device-client.mjs'
import {randomUUID} from 'node:crypto'
import {deviceManager,hash} from '../backend/remote.mjs'

test('remote enrollment, identity checks, cancel, switch, revert and refusal to restart in isolated HOME',t=>{
  const home=realpathSync(mkdtempSync(join(tmpdir(),'switchboard-')))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const node=randomUUID(),slot=randomUUID()
  const data=home+'/.codexhost'
  const login='.gemini/antigravity-cli/antigravity-oauth-token'
  for(const dir of ['.local/bin','.gemini/antigravity-cli','.codexhost/web'])mkdirSync(home+'/'+dir,{recursive:true})
  writeFileSync(data+'/web/node-identity-v1.json',JSON.stringify({nodeId:node}))
  writeFileSync(home+'/'+login,'a@test.invalid',{mode:0o600})
  writeFileSync(home+'/.local/bin/agy',`#!/bin/sh
if [ "$2" = "--no-browser" ]; then
  ${googleLogin}
  mkdir -p "$HOME/.gemini/antigravity-cli"
  echo b@test.invalid > "$HOME/${login}"
else
  echo "Signed in as $(cat "$HOME/${login}") (Google OAuth)"
fi`,{mode:0o700})
  const call=(op,to='b',from='a',yes='YES',peer=node)=>deviceCall([peer,'agy',op,slot,hash(to+'@test.invalid'),hash(from+'@test.invalid')],{env:{HOME:home,PATH:process.env.PATH},encoding:'utf8',input:op==='switch'&&yes==='YES'?JSON.stringify({mode:'login',slot,revision:JSON.parse(call('list').stdout)[1]?.revision})+'\n':'',timeout:8000})
  const rows=()=>JSON.parse(call('list').stdout).map(a=>a.email)
  assert.notEqual(call('list','b','a','YES',randomUUID()).status,0)
  assert.notEqual(call('login','c').status,0)
  assert.deepEqual(rows(),['a@test.invalid'])
  assert.equal(call('login').status,0)
  assert.notEqual(call('switch','b','a','NO').status,0)
  assert.notEqual(call('switch','b','c').status,0)
  assert.deepEqual(rows(),['a@test.invalid','b@test.invalid'])
  assert.equal(call('switch').status,0)
  assert.deepEqual(rows(),['b@test.invalid','a@test.invalid'])
  assert.equal(call('switch','a','b').status,0)
  assert.deepEqual(rows(),['a@test.invalid','b@test.invalid'])
  assert.notEqual(call('restart').status,0)
  assert.deepEqual(rows(),['a@test.invalid','b@test.invalid'])
})
test('device approval cannot change tools or be replayed',async()=>{
  const manage=deviceManager('/unused/subdir/plugin',async()=>({accounts:[{id:'agy',primary:true}]}))
  const req={scope:'local',kind:'agy'}
  const {ticket}=await manage({...req,op:'list'})
  assert.ok(ticket)
  await assert.rejects(manage({...req,ticket,op:'invalid',kind:'codex'}),/expired/)
  await assert.rejects(manage({...req,ticket,op:'invalid'}),/expired/)
})
