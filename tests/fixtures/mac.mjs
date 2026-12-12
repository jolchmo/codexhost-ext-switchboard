import {mkdtemp, mkdir, realpath, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {randomUUID} from 'node:crypto'

export function loginFile(email) {
  return JSON.stringify({auth_mode:'chatgpt',tokens:{
    access_token:'access-fixture',refresh_token:'refresh-fixture',
    id_token:'demo.'+Buffer.from(JSON.stringify({email})).toString('base64url')+'.demo'
  }})
}

export async function temporaryMac(){
  const home=await realpath(await mkdtemp(join(tmpdir(),'sb-mock-mac-')))
  const data=join(home,'.codexhost')
  const dir=join(data,'host-extension-data/account-switchboard')
  const bin=join(home,'.local/bin')
  await mkdir(bin,{recursive:true})
  const accounts=[
    {kind:'codex',id:'codex',name:'本机主账号',primary:true},
    {kind:'codex',id:randomUUID(),name:'工作账号'},
    {kind:'codex',id:randomUUID(),name:'备用账号'},
    {kind:'agy',id:'agy',name:'本机主账号',primary:true}
  ]
  const paths=[]
  for (const [i,a] of accounts.slice(0,3).entries()){
    const file=join(a.primary?home:join(dir,'profiles',a.id),'.codex/auth.json')
    paths.push(file)
    await mkdir(dirname(file),{recursive:true,mode:0o700})
    await writeFile(file,loginFile(['personal','studio','backup'][i]+'@example.test'),{mode:0o600})
  }
  await writeFile(join(dir,'pool.json'),JSON.stringify({accounts,group:'gemini',modes:{codex:'balance',agy:'balance'},reserve:5}),{mode:0o600})
  await writeFile(join(bin,'codex'),`#!${process.execPath}
const fs=require('node:fs'),readline=require('node:readline')
const base=${JSON.stringify(home)}
const file=process.env.CODEX_HOME+'/auth.json'
if(!file.startsWith(base+'/'))process.exit(8)
fs.appendFileSync(base+'/cli-starts',process.argv[2]+'\\n')
if(process.argv[2]==='login'&&process.argv[3]==='status')process.exit(0)
if(process.argv[2]==='login'&&process.argv.length===3){
  if(!file.startsWith(base+'/.codexhost/host-extension-data/account-switchboard/profiles/'))process.exit(9)
  fs.writeFileSync(file,${JSON.stringify(loginFile('new@example.test'))},{mode:0o600,flag:'wx'})
  process.exit(0)
}
if(process.argv[2]!=='app-server')process.exit(2)
const raw=JSON.parse(fs.readFileSync(file))
const email=JSON.parse(Buffer.from(raw.tokens.id_token.split('.')[1],'base64url')).email
const name=email.split('@')[0]
readline.createInterface({input:process.stdin}).on('line',line=>{
  const {id,method}=JSON.parse(line)
  if(!id)return
  let result={}
  if(method==='account/read'){
    const hide=process.env.HOME!==base&&name==='personal'&&fs.existsSync(base+'/hide-backup')
    result={account:hide?null:{email}}
  }
  if(method==='account/rateLimits/read'){
    fs.appendFileSync(base+'/probes',name+'\\n')
    const left={personal:18,studio:74,backup:0}[name]??50
    const allowed=fs.existsSync(base+'/unknown-usage')&&name==='studio'?null:true
    result={ordinaryUsageAllowed:allowed,rateLimits:{planType:'plus',primary:{windowDurationMins:300,usedPercent:100-left,resetsAt:Math.floor(Date.now()/1000)+3600}}}
  }
  console.log(JSON.stringify({id,result}))
})`,{mode:0o700})
  await writeFile(join(bin,'agy'),"#!/bin/sh\necho 'not logged in' >&2\nexit 1\n",{mode:0o700})
  const env={HOME:home,CODEX_HOME:join(home,'.codex'),CODEXHOST_DATA_DIR:data,LANG:'en_US.UTF-8',PATH:bin+':/usr/local/bin:/usr/bin:/bin'}
  return {home,data,dir,bin,paths,accounts,env}
}
