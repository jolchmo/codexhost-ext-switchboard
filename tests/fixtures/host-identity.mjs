import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdir,symlink,readFile} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {randomBytes} from 'node:crypto'

// A real loopback HTTP endpoint with a disposable descriptor and launcher.
// Only a successful synthetic restart changes the served identity.
export async function fakeHost(target,save){
  assert.match(target,/^\/private\/tmp\/sb-mock-mac-[a-zA-Z0-9]+\/paired-read-test\/device$/)
  const token=randomBytes(32).toString('hex'),pid=process.pid
  const data=join(target,'.codexhost')
  const pkg=join(target,'.local/lib/node_modules/@codexhost/cli-linux-x64')
  const binary=join(pkg,'bin/codexhost'),runtime=join(pkg,'app/host-runtime.mjs')
  const local=join(target,'.local/bin')
  const ready=join(data,'shared-host-ready.json')
  const marker=join(data,'restarts')
  const descriptor=join(data,'console/hosts/host-'+pid+'.json')
  let reads=0
  const server=createServer(async (req,res)=>{
    let body=''
    for await(const chunk of req)body+=chunk
    if(req.method!=='POST'||req.url!=='/rpc'||req.headers.authorization!=='Bearer '+token||
       JSON.stringify(JSON.parse(body))!==JSON.stringify({method:'codexhost/account/refresh',params:{}})){
      res.writeHead(403).end();return
    }
    reads++
    const emails=['old@example.test','remote@example.test','studio@example.test','remote@example.test']
    const email=emails[existsSync(marker)?(await readFile(marker,'utf8')).trim().split('\n').length:0]
    res.writeHead(200,{'content-type':'application/json'})
    res.end(JSON.stringify({result:{version:2,phase:'ready',currentAccountId:'current',
      accounts:[{accountId:'current',email,token:'never-return-this'}],private:'ignored-secret'}}))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  server.unref()
  await save(ready,JSON.stringify({pid,started_at_micros:Date.now()*1000,runtime,executable:process.execPath,version:'0.44.1'}))
  await save(descriptor,JSON.stringify({schemaVersion:1,pid,token,port:server.address().port,runtimePath:runtime}))
  await save(join(pkg,'package.json'),JSON.stringify({name:'@codexhost/cli-linux-x64',version:'0.44.1'}))
  await save(runtime,'// Synthetic target')
  await save(binary,`#!/usr/bin/python3
from pathlib import Path
import os,sys,json
data=Path('${data}')
assert Path.home()==Path('${target}') and Path(os.getenv('CODEXHOST_DATA_DIR'))==data
assert sys.argv[1:]==['host','restart-existing','--node','${process.execPath}','--host-runtime','${runtime}','--data',str(data)]
ready=data/'shared-host-ready.json'
info=json.loads(ready.read_text())
info['started_at_micros']+=1
with (data/'restarts').open('a') as f: print('restart',file=f)
ready.write_text(json.dumps(info))
print('ignored-secret')
`,0o700)
  await mkdir(local,{recursive:true})
  await symlink(binary,join(local,'codexhost'))
  await symlink(process.execPath,join(local,'node'))
  return {
    close:()=>server.close(),
    reads:()=>reads,
    restarts:async()=>existsSync(marker)?(await readFile(marker,'utf8')).trim().split('\n').length:0,
    descriptor,ready,token
  }
}
