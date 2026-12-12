import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,mkdirSync,readFileSync,realpathSync,writeFileSync,rmSync,symlinkSync,existsSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {deviceCall,googleLogin} from './fixtures/device-client.mjs'
import {hash,remoteAccounts,deviceManager} from '../backend/remote.mjs'
import {views} from '../backend/views.mjs'

const invalid='25000000-0000-4000-8000-000000000002'
const valid='15000000-0000-4000-8000-000000000001'
const email='work@example.test'
const write=(file,text,mode=0o600)=>{
  mkdirSync(dirname(file),{mode:0o700,recursive:true})
  writeFileSync(file,text,{mode})
}
const read=file=>readFileSync(file,'utf8')
function fixture(t,kind='codex'){
  const home=realpathSync(mkdtempSync(join(tmpdir(),'sb-recover-')))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const data=join(home,'.codexhost'),node=randomUUID()
  const base=join(data,'host-extension-data/account-switchboard/linked',kind)
  const rel=kind==='codex'?'.codex/auth.json':'.gemini/antigravity-cli/antigravity-oauth-token'
  const file=id=>join(id?join(base,id):home,rel)
  const backup=(id,name)=>{
    write(file(id),name)
    write(join(base,id,'enabled'),'')
    write(join(base,id,'history'),'retain')
  }
  write(join(data,'web/node-identity-v1.json'),JSON.stringify({nodeId:node}))
  write(file(),'main@example.test')
  backup(invalid,'expired')
  backup(valid,'known@example.test')
  write(join(home,'choice'),email)
  write(join(home,'.local/bin/codex'),`#!/bin/sh
set -eu
[ "$1" = 'app-server' ] || exit 8
read init
echo '{"id":1,"result":{}}'
read initialized
read account
case "$account" in
  *account/login/start*chatgptDeviceCode*)
  [ ! -e "${home}/cancel" ] || exit 1
  echo '{"id":2,"result":{"type":"chatgptDeviceCode","loginId":"login-fixture","userCode":"MOCK-1234","verificationUrl":"https://auth.openai.com/codex/device"}}'
  if [ -f "${home}/change" ]; then printf '%s' 'changed@example.test' > "${file(invalid)}"; fi
  cat "${home}/choice" > "$CODEX_HOME/auth.json"
  echo '{"method":"account/login/completed","params":{"loginId":"login-fixture","success":true}}'
  exit 0 ;;
esac
who=$(cat "$CODEX_HOME/auth.json" 2>/dev/null || true)
case "$who" in
  expired) echo '{"id":2,"error":{"message":"refresh token revoked PRIVATE"}}' ;;
  network) echo '{"id":2,"error":{"message":"network unavailable PRIVATE"}}' ;;
  '') echo '{"id":2,"result":{"account":null}}' ;;
  *) printf '{"id":2,"result":{"account":{"email":"%s"}}}\\n' "$who" ;;
esac
`,0o700)
  write(join(home,'.local/bin/agy'),`#!/bin/sh
set -eu
if [ "$2" = '--no-browser' ]; then
  ${googleLogin}
  mkdir -p "$HOME/.gemini/antigravity-cli"
  cat "${home}/choice" > "$HOME/${rel}"
else
  who=$(cat "$HOME/${rel}" 2>/dev/null || true)
  if [ "$who" != 'expired' ] && [ -n "$who" ]; then echo "Signed in as $who (Google OAuth)"; fi
fi
`,0o700)
  const call=(op,slot='-',expected='-',previous='-',input='',peer=node)=>deviceCall([peer,kind,op,slot,expected,previous],
    {env:{HOME:home,PATH:'/usr/bin:/bin'},input,timeout:12000,encoding:'utf8'})
  const rows=()=>{
    const r=call('list')
    assert.equal(r.status,0,r.stderr)
    return remoteAccounts(kind,JSON.parse(r.stdout))
  }
  const revision=rows()[2].revision
  const reauth=()=>call('reauth',randomUUID(),'-',invalid+':'+revision)
  const untouched=()=>{
    assert.equal(read(file()),'main@example.test')
    assert.equal(read(file(valid)),'known@example.test')
    assert.equal(read(join(base,invalid,'history')),'retain')
  }
  return {home,base,node,data,call,rows,revision,reauth,file,backup,untouched}
}

test('a dead backup no longer blocks enrollment, but other read failures and the current login stay guarded',t=>{
  const {rows,file,call,untouched}=fixture(t)
  assert.equal(rows()[2].problem,'AUTH')
  assert.match(rows()[2].revision,/^[0-9a-f]{64}$/)
  assert.equal(rows()[0].revision,undefined)
  const add=()=>call('login',randomUUID(),hash(email))
  assert.equal(add().status,0)
  assert.notEqual(add().status,0)
  assert.equal(read(file(invalid)),'expired')
  untouched()
  write(file(invalid),'network')
  assert.notEqual(add().status,0)
  write(file(invalid),'expired')
  write(file(),'expired')
  assert.notEqual(add().status,0)
})

test('legacy credential transfer, deletion and service controls fail closed on the device',t=>{
  const {call,revision,rows,file,untouched}=fixture(t)
  for(const op of ['receive','replace','restart','copy','stop']){
    const r=call(op,randomUUID(),hash(email),invalid+':'+revision,'fixture')
    assert.notEqual(r.status,0)
    assert.doesNotMatch(r.stdout,/READY|ADDED|UPDATED/)
  }
  assert.notEqual(call('retire',invalid,revision,'purge').status,0)
  assert.equal(rows().length,3)
  assert.equal(read(file(invalid)),'expired')
  untouched()
})

test('at the backup limit only independent reauthorization of the same slot is allowed',t=>{
  const {call,backup,rows,reauth,file,untouched}=fixture(t)
  for(let i=0;i<10;i++)backup(randomUUID(),'other'+i+'@example.test')
  assert.equal(rows().length,13)
  assert.notEqual(call('login',randomUUID(),hash(email)).status,0)
  assert.equal(reauth().status,0)
  assert.equal(read(file(invalid)),email)
  assert.equal(rows().length,13)
  untouched()
})

for(const kind of ['codex','agy'])test(kind+' reauthorization uses an independent login in the original backup position',t=>{
  const {rows,file,home,reauth,untouched}=fixture(t,kind)
  write(join(home,'choice'),'known@example.test')
  assert.notEqual(reauth().status,0)
  assert.equal(read(file(invalid)),'expired')
  write(join(home,'choice'),email)
  const r=reauth()
  assert.equal(r.status,0,r.stderr)
  assert.equal(rows()[2].email,email)
  assert.equal(read(file(invalid)),email)
  untouched()
})

test('cancellation, changed metadata, a signed backup or stale node never overwrite a login',t=>{
  const {home,file,call,rows,reauth,revision,untouched}=fixture(t)
  write(join(home,'cancel'),'')
  assert.notEqual(reauth().status,0)
  assert.equal(read(file(invalid)),'expired')
  rmSync(join(home,'cancel'))
  const wrong=call('reauth',randomUUID(),'-',invalid+':'+revision,'',randomUUID())
  assert.notEqual(wrong.status,0)
  assert.notEqual(call('reauth',randomUUID(),'-',valid+':'+rows()[1].revision).status,0)
  write(join(home,'change'),'')
  assert.notEqual(reauth().status,0)
  assert.equal(read(file(invalid)),'changed@example.test')
  assert.notEqual(reauth().status,0)
  assert.match(call('retire',invalid,revision,'keep').stdout,/CHANGED/)
  assert.equal(read(file(invalid)),'changed@example.test')
  untouched()
})

test('retiring a listed backup preserves its file, history and the active login',t=>{
  const mode='keep'
  const {base,call,revision,rows,file,untouched}=fixture(t)
  const remove=()=>call('retire',invalid,revision,mode)
  assert.notEqual(call('retire','codex',revision,mode).status,0)
  assert.match(call('retire',valid,revision,mode).stdout,/CHANGED/)
  assert.notEqual(call('retire',invalid,revision,'other').status,0)
  assert.equal(rows().length,3)
  assert.match(remove().stdout,/RETIRED/)
  assert.match(remove().stdout,/CHANGED/)
  assert.equal(existsSync(join(base,invalid,'enabled')),false)
  assert.deepEqual(rows().map(a=>a.id),['codex',valid])
  assert.equal(read(file(invalid)),'expired')
  untouched()
})

test('unsafe backup paths cannot be removed or replaced',t=>{
  const {call,rows,revision,reauth,file,untouched}=fixture(t)
  rmSync(file(invalid))
  symlinkSync(file(),file(invalid))
  assert.equal(rows()[2].revision,undefined)
  assert.match(call('retire',invalid,revision,'keep').stdout,/CHANGED/)
  assert.notEqual(reauth().status,0)
  untouched()
})

test('backend rejects obsolete operations, forged actions, changed peers and quick tickets',async t=>{
  const {node,data,rows}=fixture(t)
  const record={enabled:true,nodeId:node,peerId:'mock',transportKind:'ssh',ssh:{authMode:'key',host:'test.invalid',port:22,user:'demo'}}
  const save=r=>write(join(data,'web/remote-peers-v1.json'),JSON.stringify([r]))
  save(record)
  const peer={host:record.ssh.host,user:record.ssh.user,port:22,node}
  const scope='remote-peer:mock',kind='codex',cache=views()
  const accounts=rows()
  cache.remember({scope,kind,accounts},peer)
  const manager=deviceManager(join(data,'host-extension-data/account-switchboard'),async()=>assert.fail('unexpected local read'),null,cache)
  const list=()=>manager({op:'list',preferCache:true,scope,kind})
  const request=(ticket,op,id=invalid,more={})=>manager({op,scope,kind,ticket,id,...more})
  for(const [op,id] of [['sources',invalid],['replace',invalid],['retire',invalid],['reauth',valid],['copy',valid],['restart',valid]]){
    const {ticket}=await list()
    await assert.rejects(request(ticket,op,id,{purge:true}),/unsupported/)
    await assert.rejects(request(ticket,op,id),/expired/)
  }
  const {viewId}=await manager({op:'snapshot',scope,kind})
  const quick=await manager({op:'snapshot',scope,kind,id:valid,viewId})
  await assert.rejects(request(quick.ticket,'retire',valid,{purge:true}),/expired/)
  const paired=await list()
  save({...record,nodeId:randomUUID()})
  await assert.rejects(request(paired.ticket,'retire',invalid,{purge:false}),/expired/)
})
