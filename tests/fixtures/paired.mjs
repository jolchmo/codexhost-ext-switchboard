import assert from 'node:assert/strict'
import {access,mkdir,readFile,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {loginFile} from './mac.mjs'
import {program} from '../../backend/device-program.mjs'

// Run the packaged device program under a disposable second HOME. No network
// connection, native prompt, external terminal or actual account is involved.
export async function pairedFixture(home,cwd,node){
  assert.match(home,/^\/private\/tmp\/sb-mock-mac-[a-zA-Z0-9]+$/)
  const target=join(cwd,'device'),data=join(target,'.codexhost')
  const save=async(file,value,mode=0o600)=>{
    await mkdir(dirname(file),{recursive:true,mode:0o700})
    await writeFile(file,value,{mode})
  }
  const linked=join(data,'host-extension-data/account-switchboard/linked/codex')
  const good=join(linked,'4d9e80a6-4227-4223-952b-1686a139d640')
  const bad=join(linked,'8d9e80a6-4227-4223-952b-1686a14a81b2')
  const login=h=>join(h,'.codex/auth.json')
  const read=h=>readFile(login(h),'utf8')
  const expire=async()=>{
    await save(login(bad),'expired')
    await save(join(bad,'enabled'),'')
  }
  await save(join(data,'web/node-identity-v1.json'),JSON.stringify({nodeId:node}))
  await save(login(target),loginFile('remote@example.test'))
  await save(login(good),loginFile('studio@example.test'))
  await save(join(good,'enabled'),'')
  const ssh=join(cwd,'mock-ssh'),prompt=join(cwd,'mock-approval'),terminal=join(cwd,'mock-terminal')
  const allow=async yes=>save(join(cwd,'decision'),yes?'approve':'cancel')
  await allow(false)
  await save(join(cwd,'checked-program'),program)
  await save(ssh,`#!/usr/bin/python3
import os,sys,shlex
from pathlib import Path
cwd=Path("${cwd}")
args=shlex.split(sys.argv[-1])
assert sys.argv[-2]=='machine.invalid' and 'StrictHostKeyChecking=yes' in sys.argv
assert args[:4]==['python3','-I','-S','-c'] and args[4]==(cwd/'checked-program').read_text()
assert args[5:7]==['${node}','codex'] and args[7] in ('list','quota','reauth','retire')
assert sys.argv[1]==('-tt' if args[7]=='reauth' else '-T')
with open('${home}/ssh-starts','a') as log: print(args[7],file=log)
os.chdir('${target}')
os.execve(sys.executable,args,dict(HOME='${target}',PATH='/usr/bin:/bin'))
`,0o700)
  await save(join(target,'.local/bin/codex'),`#!${process.execPath}
const fs=require('node:fs')
const file=process.env.CODEX_HOME+'/auth.json'
if(!file.startsWith('${target}/'))process.exit(3)
if(process.argv[2]==='login'&&process.argv[3]==='--device-auth'){
  fs.writeFileSync(file,${JSON.stringify(loginFile('recovered@example.test'))},{mode:0o600})
  process.exit(0)
}
if(process.argv[2]!=='app-server')process.exit(4)
fs.appendFileSync('${home}/remote-cli-starts',file+'\\n')
const raw=fs.readFileSync(file,'utf8')
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {method,id,params}=JSON.parse(line)
  if(!id)return
  if(method==='initialize')return console.log(JSON.stringify({id,result:{}}))
  if(method==='account/rateLimits/read'){
    if(!params.excludeResetCreditDetails)process.exit(6)
    const main=process.env.HOME==='${target}'
    fs.appendFileSync('${home}/quota-starts',(main?'main':'backup')+'\\n')
    const resetsAt=Math.floor(Date.now()/1000)+4000
    const bucket={primary:{usedPercent:main?76:17,windowDurationMins:300,resetsAt},
      secondary:{usedPercent:main?62:33,windowDurationMins:10080,resetsAt:resetsAt+86400},credits:{balance:'never-return-this'}}
    return console.log(JSON.stringify({id,result:{rateLimitsByLimitId:{codex:bucket},ordinaryUsageAllowed:true,token:'ignored-secret'}}))
  }
  if(method!=='account/read'||params.refreshToken!==false)process.exit(5)
  if(raw==='expired')return console.log(JSON.stringify({id,error:{message:'refresh token revoked'}}))
  const email=JSON.parse(Buffer.from(JSON.parse(raw).tokens.id_token.split('.')[1],'base64url')).email
  console.log(JSON.stringify({id,result:{account:{email}}}))
})
`,0o700)
  await save(prompt,`#!/usr/bin/python3
import sys
from pathlib import Path
assert sys.argv[1]=='-e' and 'default button "取消"' in sys.argv[2]
assert sys.argv[3]=='--' and len(sys.argv)==6
assert 'demo@machine.invalid:22' in str(sys.argv[4:]) and '4a81b2' in str(sys.argv[4:])
print(Path('${cwd}/decision').read_text())
`,0o700)
  await save(terminal,`#!/usr/bin/python3
import os,sys
from pathlib import Path
assert sys.argv[1:3]==['-a','Terminal']
path=Path(sys.argv[3])
root=Path('${home}/.codexhost/host-extension-data/account-switchboard')
assert path.suffix=='.command' and path.stat().st_mode & 0o077==0
if path.resolve().parent==root:
    assert '${ssh}' in path.read_text()
else:
    assert path.resolve().parent.parent==root/'profiles'
    assert path.read_text().endswith('codex login\\n')
    assert 'access-fixture' not in path.read_text() and 'refresh-fixture' not in path.read_text()
os.execve('/bin/sh',['sh',str(path)],dict(HOME='${home}',PATH='/usr/bin:/bin'))
`,0o700)
  return {ssh,prompt,terminal,allow,expire,read:()=>read(bad),async verify(){
    assert.equal(await read(target),loginFile('remote@example.test'))
    assert.equal(await read(good),loginFile('studio@example.test'))
    assert.equal(await read(bad),loginFile('recovered@example.test'))
    await assert.rejects(access(join(bad,'enabled')),{code:'ENOENT'})
  }}
}
