// Exercise the shipped device program against an isolated real launcher.
// The probe CLI and both Codex homes use only synthetic file-based identities.
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {dirname,join} from 'node:path'
import {mkdir,readFile,rename,rm,symlink,writeFile,access} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {temporaryMac,loginFile} from '../fixtures/mac.mjs'
import {program} from '../../backend/device-program.mjs'
import {hash} from '../../backend/remote.mjs'

const run=promisify(execFile)
const cli=process.env.SWITCHBOARD_TEST_CLI||(await run('/usr/bin/which',['-a','codexhost'])).stdout.trim().split('\n').find(p=>!p.includes('/node_modules/.bin/'))
assert.ok(cli?.startsWith('/'))
const {home,data,bin,env,paths}=await temporaryMac()
assert.match(home,/^\/private\/tmp\/sb-mock-mac-[A-Za-z0-9]+$/)
assert.equal(data,join(home,'.codexhost'))
const node=randomUUID()
await mkdir(join(data,'web'),{recursive:true})
await writeFile(join(data,'web/node-identity-v1.json'),JSON.stringify({nodeId:node}),{mode:0o600})
await symlink(process.execPath,join(bin,'node'))
await symlink(cli,join(bin,'codexhost'))
const options={env:{...env,PATH:bin+':/usr/bin:/bin',TMPDIR:'/private/tmp',CODEXHOST_STOCK_CODEX_PATH:join(bin,'codex')},cwd:home,timeout:50000}
const readyFile=join(data,'shared-host-ready.json')
const ready=async()=>JSON.parse(await readFile(readyFile,'utf8'))
const auth=()=>Promise.all(paths.map(path=>readFile(path,'utf8')))
const original=await auth()
async function device(op,slot='-',expected='-',prior='-',context=options){
  const {stdout}=await run('/usr/bin/python3',['-I','-S','-c',program,node,'codex',op,slot,expected,prior],context)
  assert.doesNotMatch(stdout,/access-fixture|refresh-fixture|auth.json|Bearer|token|localhost|127\.0\.0\.1/)
  return JSON.parse(stdout.trim())
}
try{
  // Pin the first test Host to the second synthetic account directory.
  // This keeps the report different from the device CLI even when the Host
  // refreshes its own account during a long review. No race with a file watcher.
  for(const path of paths)await writeFile(join(dirname(path),'config.toml'),'cli_auth_credentials_store = "file"\n')
  await run(cli,['host','ensure','--data',data,'--codex-home',dirname(paths[1])],options)
  const owner=await ready()
  const [main]=await device('list')
  assert.equal(main.email,'personal@example.test')
  assert.equal(main.host.email,'studio@example.test')
  assert.ok(main.host.supported,'disposable npm launcher is not recognized')
  const key=main.host.generation
  assert.match(key,/^[0-9a-f]{64}$/)
  const prev=hash(main.host.state+'|'+(main.host.email||''))
  const custom={...options,env:{...options.env,CODEX_HOME:dirname(paths[2])}}
  const [blocked]=await device('list','-','-','-',custom)
  assert.equal(blocked.host.supported,false)
  assert.equal((await device('reloadHost',key,hash(main.email),prev,custom)).code,'UNSUPPORTED')
  const descriptor=join(data,'console/hosts/host-'+owner.pid+'.json')
  // Move the private descriptor inside this private, disposable test directory.
  // Neither a missing account RPC nor a failed check can authorize a restart.
  await rename(descriptor,descriptor+'.hold')
  try{
    const [hidden]=await device('list')
    assert.equal(hidden.host.state,'unknown')
    assert.equal(hidden.host.supported,false)
    assert.equal((await device('reloadHost',key,hash(main.email),prev)).code,'CHANGED')
  }finally{await rename(descriptor+'.hold',descriptor)}
  assert.equal((await device('reloadHost',key,hash('wrong@example.test'),prev)).code,'LOGIN_CHANGED')
  assert.equal((await device('reloadHost',key,hash(main.email),hash('wrong'))).code,'CHANGED')
  assert.equal((await ready()).pid,owner.pid)
  const reply=await device('reloadHost',key,hash(main.email),prev)
  assert.equal(reply.code,'RESTARTED')
  assert.notEqual(reply.host.generation,key)
  assert.ok(reply.host.supported)
  const latest=await ready()
  assert.notEqual(latest.pid,owner.pid)
  assert.equal((await device('reloadHost',key,hash(main.email),prev)).code,'CHANGED')
  assert.equal((await ready()).pid,latest.pid)
  assert.equal(reply.host.email,main.email)
  // If the Host caught up while confirmation was open, don't restart it.
  const aligned=await device('reloadHost',reply.host.generation,hash(main.email),prev)
  assert.equal(aligned.code,'ALIGNED')
  assert.equal(aligned.host.email,main.email)
  assert.equal((await ready()).pid,latest.pid)
  assert.deepEqual(await auth(),original)
  // A second disposable profile exercises the exact combined command on a
  // real, temporary native Host. The synthetic CLI never calls an API.
  const slot=randomUUID()
  const dir=join(data,'host-extension-data/account-switchboard/linked/codex',slot)
  const second=join(dir,'.codex/auth.json')
  const extra=loginFile('combined@example.test')
  await mkdir(dirname(second),{recursive:true,mode:0o700})
  await writeFile(second,extra,{mode:0o600})
  await writeFile(join(dir,'enabled'),'',{mode:0o600})
  const [active,backup]=await device('list')
  const cmd=['/usr/bin/python3','-I','-S','-c',program,node,'codex','switch',slot,hash(backup.email),hash(active.email)]
  const permit={slot,mode:'restart',revision:backup.revision,generation:active.host.generation,prior:hash('known|'+active.host.email)}
  const call=async approval=>{
    const job=run(cmd[0],cmd.slice(1),options)
    job.child.stdin.end(JSON.stringify(approval)+'\n')
    try{return (await job).stdout}catch(e){return e.stdout}
  }
  assert.match(await call({...permit,generation:key}),/HOST_CHANGED/)
  assert.match(await call({...permit,revision:hash('stale')}),/CHANGED/)
  assert.match(await call({...permit,prior:hash('changed host')}),/HOST_CHANGED/)
  assert.deepEqual(await auth(),original)
  assert.equal((await ready()).pid,latest.pid)
  const packet=await call(permit)
  assert.doesNotMatch(packet,/access-fixture|refresh-fixture|auth.json|Bearer|token|localhost|127\.0\.0\.1/)
  assert.ok(packet.startsWith('SWITCHED '+slot+'\n'))
  const switched=JSON.parse(packet.trim().split('\n')[1])
  assert.ok(['RESTARTED','ALIGNED'].includes(switched.code),switched.code)
  assert.equal(switched.host.email,backup.email)
  assert.equal(await readFile(paths[0],'utf8'),extra)
  assert.equal(await readFile(second,'utf8'),original[0])
  const activeAfter=await ready()
  assert.equal(activeAfter.pid!==latest.pid,switched.code==='RESTARTED')
  assert.match(await call(permit),/CHANGED/)
  assert.equal((await ready()).pid,activeAfter.pid)
  const [final]=await device('list')
  assert.equal(final.host.email,backup.email)
  assert.equal(final.email,backup.email)
  const forced=await device('reloadHost',final.host.generation,hash(backup.email),hash('known|'+backup.email))
  assert.equal(forced.code,'RESTARTED')
  assert.equal(forced.host.email,backup.email)
  assert.notEqual((await ready()).pid,activeAfter.pid)
  assert.equal(await readFile(paths[0],'utf8'),extra)
  console.log('Explicit standalone restart with already matching emails verified')
  console.log('Verified atomic switch with Host result',switched.code,'and stale combined approval rejected before exchange')
  console.log('Isolated CodexHost',owner.version,'standalone restart and new PID verified, already aligned skipped, custom home, missing descriptor, changed login, changed Host report and replay blocked. Report:',reply.host.state)
}finally{
  await run(cli,['host','stop','--data',data],options)
  await assert.rejects(access(readyFile),{code:'ENOENT'})
  await rm(home,{recursive:true,force:true})
}
