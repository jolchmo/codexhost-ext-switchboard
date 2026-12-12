import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,readFile,rm,mkdir} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'

test('quick picker switches both ways in a temporary HOME, checks CLI and rejects replay', {skip:process.platform!=='darwin'}, async t=>{
  const home=await mkdtemp(join(tmpdir(),'sb-quick-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  const d=join(home,'data'),id=randomUUID()
  const accounts=[{id:'agy',kind:'agy',primary:true,name:'first'},{id,kind:'agy',name:'second'}]
  await mkdir(join(home,'.local/bin'),{recursive:true})
  await writeFile(join(home,'.local/bin/agy'),`#!/bin/sh
[ "$1" = login ] && [ "$2" = --status ] || exit 1
if grep -q first@example.test "$HOME/.gemini/antigravity-cli/antigravity-oauth-token"; then
  echo 'Signed in as first@example.test (Google OAuth).'
else
  echo 'Signed in as second@example.test (Google OAuth).'
fi
`,{mode:0o700})
  for(const a of accounts){
    const dir=join(a.primary?home:join(d,'profiles',id),'.gemini/antigravity-cli')
    await mkdir(dir,{recursive:true})
    await writeFile(join(dir,'antigravity-oauth-token'),JSON.stringify({id_token_email:a.name+'@example.test',token:{refresh_token:'fixture'}}),{mode:0o600})
  }
  await writeFile(join(d,'pool.json'),JSON.stringify({accounts,group:'gemini',modes:{agy:'balance'},reserve:0}))
  const script=`
    import {activate} from './backend/index.mjs'
    import assert from 'node:assert/strict'
    let invoke
    await activate({dataDir:process.env.HOME+'/data',handle:(_,fn)=>invoke=fn})
    const read=()=>invoke({scope:'local',op:'quick',kind:'agy'})
    const swap=row=>invoke({scope:'local',op:'quickSwitch',kind:'agy',id:row.id,value:row.ticket})
    const first=(await read()).accounts[1]
    assert.ok(first.ticket)
    const changed=await swap(first)
    assert.ok(changed.confirmed)
    assert.equal(changed.accounts.find(a=>a.primary).email,'second@example.test')
    assert.equal((await swap(first)).confirmed,false)
    assert.ok((await swap((await read()).accounts[0])).confirmed)
  `
  await promisify(execFile)(process.execPath,['--input-type=module','-e',script],{env:{HOME:home,PATH:'/usr/bin:/bin'}})
  const result=JSON.parse(await readFile(join(d,'pool.json')))
  assert.equal(result.accounts[0].primary,true)
})
