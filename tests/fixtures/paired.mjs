import assert from 'node:assert/strict'
import {access,mkdir,readFile,writeFile,rm,readdir} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {fakeHost} from './host-identity.mjs'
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
  const host=await fakeHost(target,save)
  const ssh=join(cwd,'mock-ssh'),prompt=join(cwd,'mock-approval')
  const allow=async yes=>save(join(cwd,'decision'),yes?'approve':'cancel')
  const loginAs=email=>save(join(cwd,'next-login'),loginFile(email))
  await loginAs('recovered@example.test')
  await allow(false)
  await save(join(cwd,'checked-program'),program)
  await save(ssh,`#!/usr/bin/python3
import os,sys,shlex
from pathlib import Path
cwd=Path("${cwd}")
args=shlex.split(sys.argv[-1])
assert sys.argv[-2]=='machine.invalid' and 'StrictHostKeyChecking=yes' in sys.argv
assert args[:4]==['python3','-I','-S','-c'] and args[4]==(cwd/'checked-program').read_text()
assert args[5:7]==['${node}','codex'] and args[7] in ('list','quota','reauth','login','switch','retire','reloadHost')
assert sys.argv[1]=='-T' and not sys.stdin.isatty()
with open('${home}/ssh-starts','a') as log: print(args[7],file=log)
os.chdir('${target}')
os.execve(sys.executable,args,dict(HOME='${target}',PATH='/usr/bin:/bin'))
`,0o700)
  await save(join(target,'.local/bin/codex'),`#!${process.execPath}
const fs=require('node:fs')
const file=process.env.CODEX_HOME+'/auth.json'
if(!file.startsWith('${target}/'))process.exit(3)
if(process.argv[2]!=='app-server')process.exit(4)
fs.appendFileSync('${home}/remote-cli-starts',file+'\\n')
const raw=fs.existsSync(file)?fs.readFileSync(file,'utf8'):''
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {method,id,params}=JSON.parse(line)
  if(!id)return
  if(method==='initialize')return console.log(JSON.stringify({id,result:{}}))
  if(method==='account/login/start'){
    if(raw||params.type!=='chatgptDeviceCode'||!file.includes('/linked/codex/'))process.exit(5)
    // A person cannot finish device authorization before the prompt opens.
    // Wait for a fresh dialog, not a fixed delay that can race its startup.
    const dialogs=()=>fs.statSync('${home}/auth-dialogs',{throwIfNoEntry:false})?.size||0
    const before=dialogs()
    console.log(JSON.stringify({id,result:{type:'chatgptDeviceCode',loginId:'disposable-login',userCode:'MOCK-1234',verificationUrl:'https://auth.openai.com/codex/device'}}))
    if(fs.existsSync('${cwd}/cancel-login'))return
    const end=Date.now()+7500
    const timer=setInterval(()=>{
      if(Date.now()>end)process.exit(7)
      if(dialogs()<=before)return
      clearInterval(timer)
      fs.writeFileSync(file,fs.readFileSync('${cwd}/next-login'),{mode:0o600})
      console.log(JSON.stringify({method:'account/login/completed',params:{loginId:'disposable-login',success:true}}))
    },25)
    return
  }
  if(method==='account/login/cancel'){
    if(params.loginId!=='disposable-login')process.exit(6)
    fs.appendFileSync('${home}/canceled-logins','cancel\\n')
    process.exit(0)
  }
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
if sys.argv[1]=='-l':
    import json,time
    assert sys.argv[2:4]==['JavaScript','-e'] and 'MOCK-1234' not in str(sys.argv)
    data=json.load(sys.stdin)
    if data.get('local'):
        assert data['device']=='本机 Mac'
    else:
        assert data['device']=='demo@machine.invalid:22' and data['challenge']=='MOCK-1234'
        with open('${home}/auth-dialogs','a') as f: print('prompt',file=f)
        if Path('${cwd}/cancel-login').exists():
            print('CANCELED')
            sys.exit(0)
    time.sleep(12)
    sys.exit(9)
assert sys.argv[1]=='-e' and 'default button "取消"' in sys.argv[2]
assert sys.argv[3]=='--' and 'demo@machine.invalid:22' in str(sys.argv[4:])
if '切换远端账号' in sys.argv[2]:
    assert len(sys.argv)==6 and 'd640' in sys.argv[4]
    if '并重启' in sys.argv[5]:
        assert '所有工作区' in sys.argv[4] and '中断' in sys.argv[4]
    else: assert '不重启' in sys.argv[4]
    with open('${home}/switch-prompts','a') as f: print('prompt',file=f)
elif '重启远端 CodexHost' in sys.argv[2]:
    assert len(sys.argv)==5 and '已确认空闲' in sys.argv[2]
    assert '运行中的任务' in sys.argv[4] and '共享后台' in sys.argv[4] and '~/.codex' in sys.argv[4]
    with open('${home}/restart-prompts','a') as f: print('ask',file=f)
else:
    assert len(sys.argv)==6 and '4a81b2' in str(sys.argv[4:])
print(Path('${cwd}/decision').read_text())
`,0o700)
  const cancelLogin=async flag=>{
    const path=join(cwd,'cancel-login')
    if(flag)await save(path,'cancel')
    else await rm(path,{force:true})
  }
  return {host,ssh,prompt,allow,expire,cancelLogin,loginAs,read:()=>read(bad),async verify(){
    host.close()
    assert.ok(!(await readdir(linked)).some(name=>name.startsWith('.pending-')))
    assert.equal(await read(target),loginFile('remote@example.test'))
    assert.equal(await read(good),loginFile('studio@example.test'))
    assert.equal(await read(bad),loginFile('recovered@example.test'))
    await assert.rejects(access(join(bad,'enabled')),{code:'ENOENT'})
  }}
}
