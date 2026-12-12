import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,realpathSync,writeFileSync,readFileSync,mkdirSync,rmSync,symlinkSync,chmodSync,existsSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {program} from '../backend/device-program.mjs'
import {hash,remoteAccounts} from '../backend/remote.mjs'
import {hostState,hostStrip} from '../shared/host-status.mjs'
import {switchDetails} from '../shared/switch.mjs'

// Test the actual selector against a disposable npm tree. Supply only the
// Linux /proc, architecture and process metadata, a deterministic SSH PATH,
// and an in-memory Host account report. File exchange uses the test OS.
const simulate=String.raw`
from types import SimpleNamespace,FunctionType
real_path=Path
def fixture_path(p):
    return home/'proc' if p=='/proc' else real_path(p)
probe_globals=dict(globals(),Path=fixture_path,sys=SimpleNamespace(platform='linux'),
    os=SimpleNamespace(uname=lambda:SimpleNamespace(machine='x86_64'),getuid=os.getuid,fsencode=os.fsencode))
prefix_check=FunctionType(prefix_check.__code__,probe_globals)
os.environ['PATH']=str(home/'.local/bin')
def reported(info):
    return dict(state='known',email=info['reported'])
`
const mockProgram=program.replace("if op=='reloadHost': restart_host()",simulate+"\nif op=='reloadHost': restart_host()")
assert.ok(mockProgram.includes(simulate))
function fixture(t,{nested=false}={}){
  const home=realpathSync(mkdtempSync(join(tmpdir(),'sb-npm-layout-')))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const write=(file,content,mode=0o600)=>{
    mkdirSync(dirname(file),{recursive:true,mode:0o755})
    writeFileSync(file,content,{mode})
    chmodSync(file,mode)
  }
  const link=(from,to)=>{
    mkdirSync(dirname(to),{recursive:true,mode:0o755})
    symlinkSync(from,to)
  }
  const data=join(home,'.codexhost'),prefix=join(home,'opt/node-v24-linux-x64')
  const bin=join(home,'.local/bin'),scope=join(prefix,'lib/node_modules/@codexhost')
  const node=join(prefix,'bin/node'),cli=join(scope,'cli'),pkg=join(nested?join(cli,'node_modules/@codexhost'):scope,'cli-linux-x64')
  const runtime=join(pkg,'app/host-runtime.mjs'),native=join(pkg,'bin/codexhost'),ready=join(data,'shared-host-ready.json')
  const wrapper=join(cli,'bin/codexhost.js'),entry=join(prefix,'bin/codexhost'),manifest=join(cli,'package.json')
  const proc=join(home,'proc',String(process.pid)),calls=join(home,'test-calls')
  const id=randomUUID(),slot=randomUUID(),slotDir=join(data,'host-extension-data/account-switchboard/linked/codex',slot)
  const old='first@example.test',next='second@example.test',version='0.44.0',name='@codexhost/cli-linux-x64'
  const meta={name:'@codexhost/cli',version,bin:{codexhost:'bin/codexhost.js'},optionalDependencies:{[name]:version}}
  const original={version,started_at_micros:100,runtime,executable:node,pid:process.pid,reported:old}
  write(ready,JSON.stringify(original))
  write(join(data,'web/node-identity-v1.json'),JSON.stringify({nodeId:id}))
  write(join(pkg,'package.json'),JSON.stringify({name,version}),0o644)
  write(manifest,JSON.stringify(meta),0o644)
  write(node,'fixture node',0o755)
  write(runtime,'fixture runtime',0o644)
  write(wrapper,'fixture cli',0o755)
  link(wrapper,entry)
  link(node,join(bin,'node'))
  link(node,join(proc,'exe'))
  const command=(...args)=>write(join(proc,'cmdline'),[node,runtime,'--data',data,...args,''].join('\0'))
  command()
  const main=join(home,'.codex/auth.json'),backup=join(slotDir,'.codex/auth.json')
  write(main,old)
  write(backup,next)
  write(join(slotDir,'enabled'),'')
  write(join(bin,'codex'),`#!/usr/bin/python3
import sys,os,json
assert sys.argv[1:]==['app-server']
for line in sys.stdin:
    m=json.loads(line)
    if m['method']=='initialize': print(json.dumps({'id':1,'result':{}}),flush=True)
    if m['method']=='account/read':
        assert not m['params']['refreshToken']
        with open(os.environ['CODEX_HOME']+'/auth.json') as f: email=f.read()
        print(json.dumps({'id':2,'result':{'account':{'email':email}}}),flush=True)
`,0o755)
  write(native,`#!/usr/bin/python3
import sys,json,os
from pathlib import Path
root=Path('${home}')
assert Path.home()==root
assert sys.argv[1:]==['host','restart-existing','--node','${node}','--host-runtime','${runtime}','--data','${data}']
ready=Path('${ready}')
info=json.loads(ready.read_text())
info['started_at_micros']+=1
info['reported']=(root/'.codex/auth.json').read_text()
ready.write_text(json.dumps(info))
with open('${calls}','a') as f: print('restarted',file=f)
`,0o755)
  const call=(op,ref='-',want='-',prev='-',input='')=>{
    const args=['-I','-S','-c',mockProgram,id,'codex',op,ref,want,prev]
    return spawnSync('/usr/bin/python3',args,{cwd:home,env:{HOME:home,PATH:bin},encoding:'utf8',timeout:14000,input})
  }
  const list=()=>{
    const result=call('list')
    assert.equal(result.status,0,result.stderr.slice(-320))
    assert.doesNotMatch(result.stdout,/node_modules|host-runtime|\/proc|\/opt|\.codexhost|cmdline/)
    return remoteAccounts('codex',JSON.parse(result.stdout))
  }
  const swap=rows=>{
    const host=rows[0].host
    const approval={slot,mode:'restart',generation:host.generation,prior:hash('known|'+old),revision:rows[1].revision}
    return call('switch',slot,hash(next),hash(old),JSON.stringify(approval)+'\n')
  }
  return {home,command,entry,wrapper,manifest,native,node,runtime,proc,write,bin,meta,slot,main,backup,swap,list,call,old,next,calls}
}

test('a missing SSH command still permits a verified single switch and restart through the live Node installation',t=>{
  const f=fixture(t)
  assert.equal(existsSync(join(f.bin,'codexhost')),false)
  const rows=f.list()
  assert.equal(rows[0].host.supported,true)
  const result=f.swap(rows)
  assert.equal(result.status,0,result.stderr.slice(-250))
  const [marker,line]=result.stdout.trim().split('\n')
  assert.equal(marker,'SWITCHED '+f.slot)
  const reply=JSON.parse(line)
  assert.equal(reply.code,'RESTARTED')
  assert.equal(reply.host.email,f.next)
  assert.equal(reply.host.supported,true)
  assert.notEqual(reply.host.generation,rows[0].host.generation)
  assert.equal(f.list()[0].email,f.next)
  assert.equal(readFileSync(f.backup,'utf8'),f.old)
  assert.notEqual(f.swap(rows).status,0)
  assert.equal(readFileSync(f.calls,'utf8'),'restarted\n')
})

test('an already switched login can be adopted without another exchange in the same Linux layout',t=>{
  const f=fixture(t)
  f.write(f.main,f.next)
  f.write(f.backup,f.old)
  const [primary]=f.list()
  assert.notEqual(primary.email,primary.host.email)
  const result=f.call('reloadHost',primary.host.generation,hash(f.next),hash('known|'+f.old))
  assert.equal(result.status,0)
  const reply=JSON.parse(result.stdout)
  assert.equal(reply.code,'RESTARTED')
  assert.equal(reply.host.email,f.next)
  assert.equal(readFileSync(f.backup,'utf8'),f.old)
  assert.equal(readFileSync(f.calls,'utf8'),'restarted\n')
})

test('an npm platform dependency nested under the official wrapper can be verified',t=>{
  const f=fixture(t,{nested:true})
  f.command('--codex-home',join(f.home,'.codex'))
  const [active]=f.list()
  assert.equal(active.host.supported,true)
  assert.equal(existsSync(f.calls),false)
})

const invalid=[
  ['a different CLI on PATH','LAUNCHER',f=>f.write(join(f.bin,'codexhost'),'unexpected',0o755)],
  ['a missing sibling','NO_LAUNCHER',f=>rmSync(f.entry)],
  ['a redirected npm symlink','LAUNCHER',f=>{rmSync(f.entry);symlinkSync(f.node,f.entry)}],
  ['a mismatched CLI version','VERSION',f=>f.write(f.manifest,JSON.stringify({...f.meta,version:'0.0.1'}))],
  ['the wrong platform dependency','VERSION',f=>f.write(f.manifest,JSON.stringify({...f.meta,optionalDependencies:{}}))],
  ['an unsafe wrapper','PERMISSION',f=>chmodSync(f.wrapper,0o777)],
  ['an unsafe prefix directory','PERMISSION',f=>chmodSync(dirname(f.entry),0o777)],
  ['an unsafe native executable','PERMISSION',f=>chmodSync(f.native,0o777)],
  ['a non-executable CLI wrapper','PERMISSION',f=>chmodSync(f.wrapper,0o644)],
  ['a writable CLI manifest','PERMISSION',f=>chmodSync(f.manifest,0o666)],
  ['a truncated process command','PROCESS',f=>f.write(join(f.proc,'cmdline'),f.node+'\0'+f.runtime)],
  ['oversize process arguments','PROCESS',f=>f.command('x'.repeat(32768))],
  ['a stale process executable','PROCESS',f=>{rmSync(join(f.proc,'exe'));symlinkSync(f.runtime,join(f.proc,'exe'))}],
  ['a different runtime','PROCESS',f=>f.write(join(f.proc,'cmdline'),'node\0other.mjs\0')],
  ['an explicit nonstandard login','LOGIN_HOME',f=>f.command('--codex-home='+join(f.home,'another'))],
  ['a second data directory','DATA_HOME',f=>f.command('--data',join(f.home,'other'))],
  ['a missing Node executable','NODE',f=>rmSync(join(f.bin,'node'))]
]
for(const [why,reason,change] of invalid)test('refuse '+why+' before changing the device login',t=>{
  const f=fixture(t),first=f.list()
  assert.ok(first[0].host.supported)
  change(f)
  const accounts=f.list()
  const view={remote:true,kind:'codex',viewId:'test',accounts}
  assert.equal(accounts[0].host.restartReason,reason)
  assert.equal(hostState(view).restart,false)
  assert.doesNotMatch(hostStrip(view,false),/reviewHost|node_modules/)
  assert.match(switchDetails(view,false),/disabled.*本次只能切换登录/s)
  const result=f.swap(first)
  assert.notEqual(result.status,0)
  assert.match(result.stdout,/HOST_CHANGED/)
  assert.equal(readFileSync(f.main,'utf8'),f.old)
  assert.equal(readFileSync(f.backup,'utf8'),f.next)
  assert.equal(existsSync(f.calls),false)
})
