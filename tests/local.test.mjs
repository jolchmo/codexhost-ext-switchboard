import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {readFile,rm} from 'node:fs/promises'
import {temporaryMac} from './fixtures/mac.mjs'

async function scenario(t, name){
  const mac=await temporaryMac()
  t.after(()=>rm(mac.home,{recursive:true,force:true}))
  const auth=()=>Promise.all(mac.paths.map(path=>readFile(path,'utf8')))
  const initial=await auth()
  const entry=process.env.TEST_PLUGIN_DIR||'.'
  const {stdout}=await promisify(execFile)(process.execPath,['tests/fixtures/exercise.mjs',name,entry,mac.home],{env:mac.env,timeout:25_000})
  assert.match(stdout,/done/)
  assert.deepEqual(await auth(),initial)
}

test('single refresh only probes its target, quick reads reuse matching fresh quota and reject stale identity',{skip:process.platform!=='darwin'},t=>scenario(t,'cache'))
test('the picker reuses long-lived display data but rechecks a changed login before switching',
  {skip:process.platform!=='darwin'},t=>scenario(t,'picker'))
test('Codex switches and restores both files, rejects a repeated request and never claims a partial check succeeded',
  {skip:process.platform!=='darwin'},t=>scenario(t,'switch'))

test('cold dashboard and account management do not start the CLI, removed methods are rejected',{skip:process.platform!=='darwin'},t=>scenario(t,'public'))
