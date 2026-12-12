// A real, throwaway CodexHost Web instance with synthetic logins and no network peers.
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {readFile,rm,copyFile,mkdir,writeFile} from 'node:fs/promises'
import {join,dirname,resolve} from 'node:path'
import {createServer} from 'node:net'
import {setTimeout as delay} from 'node:timers/promises'
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {temporaryMac,loginFile} from '../fixtures/mac.mjs'
import {pairedFixture} from '../fixtures/paired.mjs'
import {request} from '../../shared/request.mjs'

const run=promisify(execFile)
// npm prepends parent directories' node_modules bins, which may be unrelated to this host.
const binaries=(await run('/usr/bin/which',['-a','codexhost'])).stdout.trim().split('\n')
const cli=process.env.SWITCHBOARD_TEST_CLI||binaries.find(path=>!path.includes('/node_modules/.bin/'))||binaries[0]
const server=createServer()
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const {port}=server.address()
await new Promise(resolve=>server.close(resolve))
assert.equal(process.platform,'darwin','This integration check requires macOS')
const mac=await temporaryMac()
const {home,data,paths}=mac
const env={...mac.env,PATH:mac.env.PATH+':'+dirname(cli),TMPDIR:'/private/tmp',CODEXHOST_STOCK_CODEX_PATH:join(mac.bin,'codex'),CODEXHOST_UI_LOCALE:'zh-CN'}
const config={cwd:home,env,timeout:30000}
const readReady=async name=>JSON.parse(await readFile(join(data,name+'.json'),'utf8'))
const auth=()=>Promise.all(paths.map(file=>readFile(file,'utf8')))
const before=await auth()
let browser
const previous=process.env.PREVIOUS_ZIP
const oldDir=join(home,'previous-version')
const installer=resolve('scripts/install-local.mjs')
async function install(cwd){
  const manifest=JSON.parse(await readFile(join(cwd,'manifest.json'),'utf8'))
  assert.equal(manifest.id,'account-switchboard')
  const pool=join(mac.dir,'pool.json')
  const original=await readFile(pool,'utf8')
  await run(process.execPath,[installer],{env,cwd,timeout:15000})
  const installed=join(data,'host-extensions',manifest.id)
  const active=JSON.parse(await readFile(join(installed,'active.json'),'utf8'))
  assert.equal(JSON.parse(await readFile(join(installed,active.generation,'manifest.json'),'utf8')).version,manifest.version)
  assert.equal(await readFile(pool,'utf8'),original)
  assert.deepEqual(await auth(),before)
  console.log('verified installation and preserved account data',manifest.version)
}
async function cleanup(){
  await browser?.close()
  const ps=async()=> (await run('/bin/ps',['-axo','pid=,command='])).stdout.split('\n')
    .filter(line=>line.includes(data)&&/codexhost|web-server.mjs|host-runtime.mjs|extension-worker/i.test(line))
    .map(line=>Number(line.trim().split(/\s+/)[0])).filter(pid=>pid>1&&pid!==process.pid)
  // Match only the random temporary data path, never a host in the user's real HOME.
  for(let attempt=0;attempt<4;attempt++){
    const owned=await ps()
    if(!owned.length)break
    for(const pid of owned)try{process.kill(pid,'SIGTERM')}catch{}
    await delay(500)
  }
  assert.deepEqual(await ps(),[],'isolated host still running')
  await rm(home,{recursive:true,force:true})
}
let stage='start'
function testClient(ready){
  // Exercise the host's actual IPC validator before the dashboard primes the quota cache.
  const url=new URL('/api/ch/v1/rpc',ready.address)
  const token=new URL(ready.loginUrl).searchParams.get('token')
  assert.ok(token)
  return {backend:{invoke:async(method,params)=>{
    const response=await fetch(url,{method:'POST',redirect:'error',
      headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify({method:'codexhost/extensions/backend/invoke',params:{id:'account-switchboard',method,params}})})
    const packet=await response.json()
    assert.ok(response.ok&&!packet.error,'host rejected the cold quick picker response')
    return packet.result.result
  }}}
}
async function count(file){
  try{return (await readFile(join(home,file),'utf8')).trim().split('\n').filter(Boolean).length}
  catch(e){if(e.code==='ENOENT')return 0;throw e}
}
async function checkColdPicker(ready){
  const api=testClient(ready)
  const params={scope:'local',kind:'codex'}
  const before=await count('cli-starts')
  assert.equal(await api.backend.invoke('snapshot',params),null)
  assert.equal(await count('cli-starts'),before)
  const result=await request(api,'pool',{op:'quick',...params,id:'',value:''})
  assert.equal(result.accounts.length,3)
  assert.ok(result.accounts.every(a=>a.status==='signed'&&!Object.hasOwn(a,'quota')))
  const after=await count('cli-starts')
  assert.equal(after-before,3)
  for(let i=0;i<5;i++){
    const view=await api.backend.invoke('snapshot',params)
    assert.equal(view.accounts.length,3)
    assert.doesNotMatch(JSON.stringify(view),/ticket|access-fixture|refresh-fixture/)
  }
  assert.equal(await count('cli-starts'),after)
  console.log('zero CLI launches for cold and warm snapshots, three on an explicit login read')
}
async function installListFixture(){
  // Use the real bundled backend and page with a second synthetic HOME.
  assert.match(home,/^\/private\/tmp\/sb-mock-mac-[a-zA-Z0-9]+$/)
  assert.equal(env.CODEXHOST_DATA_DIR,join(home,'.codexhost'))
  const cwd=join(home,'paired-read-test')
  const archive=join(cwd,'dist/account-switchboard.zip')
  await mkdir(dirname(archive),{recursive:true})
  await run('/usr/bin/unzip',['-q',resolve('dist/account-switchboard.zip'),'-d',cwd])
  const entry=join(cwd,'backend/index.mjs')
  const original=await readFile(entry,'utf8')
  const record={peerId:'mock',enabled:true,nodeId:'55bf39b2-ec1d-4efa-8824-51bce2887692',
    transportKind:'ssh',ssh:{authMode:'key',host:'machine.invalid',port:22,user:'demo'}}
  const device=await pairedFixture(home,cwd,record.nodeId)
  const patched=original.replace('web/remote-peers-v1.json','test-peers.json')
    .replaceAll('/usr/bin/ssh',device.ssh).replaceAll('/usr/bin/osascript',device.prompt)
  assert.ok(patched.includes('test-peers.json')&&patched.includes(device.ssh)&&patched.includes(device.prompt))
  assert.doesNotMatch(patched,/\/usr\/bin\/(ssh|osascript|open)/)
  assert.doesNotMatch(original,/\.command['"]|['"]Terminal['"]|['"]-tt['"]|输入 YES/)
  await writeFile(entry,patched)
  await writeFile(join(data,'test-peers.json'),JSON.stringify([record]))
  const self=join(data,'web/node-identity-v1.json')
  await mkdir(dirname(self),{recursive:true})
  await writeFile(self,JSON.stringify({nodeId:'9ca6c637-f259-4861-a940-6ef53e062541'}),{flag:'wx',mode:0o600})
    .catch(e=>{if(e.code!=='EEXIST')throw e})
  await run('/usr/bin/zip',['-qr',archive,'manifest.json','page','web','shared','widget','backend','assets'],{cwd})
  await install(cwd)
  return device
}
async function openDashboard(ready){
  const page=await browser.newPage({locale:'zh-CN',viewport:{width:1440,height:1000}})
  page.setDefaultTimeout(10000)
  await page.goto(ready.loginUrl,{waitUntil:'domcontentloaded'})
  await dismissReleaseNotes(page)
  await page.keyboard.press('Escape')
  await page.locator('button[aria-label="插件"],button[aria-label="Plugins"]').first().click()
  await page.getByText('账号调度台',{exact:true}).first().click()
  await page.locator('.sb-board').waitFor()
  await page.keyboard.press('Escape')
  return page
}
async function dismissReleaseNotes(page){
  const ack=page.getByRole('button',{name:'我知道了',exact:true})
  // A fresh browser context may show the host's welcome dialog just after the
  // composer renders. Dismiss it before opening a picker that closes on outside clicks.
  const appeared=await ack.waitFor({state:'visible',timeout:4000}).then(()=>true,error=>{
    if(error.name!=='TimeoutError')throw error
    return false
  })
  if(appeared){
    await ack.click()
    await ack.waitFor({state:'hidden'})
  }
  await page.addLocatorHandler(ack,async()=>ack.click())
}
async function checkComposer(ready){
  const page=await browser.newPage({locale:'zh-CN',viewport:{width:1200,height:820}})
  page.setDefaultTimeout(10000)
  await page.goto(ready.loginUrl,{waitUntil:'domcontentloaded'})
  await dismissReleaseNotes(page)
  const row=page.locator('[data-cx-region="composer-dock"]').first()
  await row.locator('.switchboard-quick-slot .sq-trigger').waitFor()
  const before=await count('cli-starts')
  // Simulate only the adjacent extension's delayed quota capsule. The footer,
  // layout, web mount, widget and backend are the actual host and packaged plugin.
  await row.evaluate(el=>{
    window.addEventListener('switchboard:query',e=>e.detail('local'))
    const meter=document.createElement('div')
    meter.className='remu-quota-dock-mount'
    meter.textContent='84% · 64% · 29% · 77%'
    el.append(meter)
  })
  const entry=page.locator('.remu-quota-dock-mount + .switchboard-quick-slot > .sq-trigger')
  await entry.click()
  await page.locator('.sq-row').filter({hasText:'studio@example.test'}).waitFor()
  const a=await entry.boundingBox(),q=await page.locator('.remu-quota-dock-mount').boundingBox()
  assert.ok(a.x>q.x+q.width&&Math.abs(a.y+a.height/2-q.y-q.height/2)<1)
  const panel=await page.locator('.sq-panel').boundingBox()
  assert.ok(panel.y+panel.height<a.y)
  await page.locator('.sq-panel [data-position=side]').click()
  await page.locator('.sq > .sq-trigger').waitFor()
  await page.locator('.sq-panel [data-position=composer]').click()
  await entry.waitFor()
  assert.equal(await page.locator('.sq-trigger').count(),1)
  await page.keyboard.press('Escape')
  assert.equal(await count('cli-starts'),before)
  await page.close()
  console.log('composer footer, late quota capsule and side placement passed without extra CLI calls')
}
async function checkPicker(page,scope,file,expected){
  // This throwaway host has no project open. Supply the documented device
  // scope event for the test, while exercising the real widget, bridge and host.
  await page.evaluate(device=>{
    window.testDevice=event=>event.detail(device)
    window.addEventListener('switchboard:query',window.testDevice)
  },scope)
  try{
    await page.keyboard.press('Escape')
    const before=await count(file)
    for(let i=0;i<4;i++){
      await page.locator('.sq-trigger').click()
      await page.locator('.sq-row').filter({hasText:expected}).waitFor()
      assert.match(await page.locator('.sq-time').textContent(),/缓存/)
      await page.keyboard.press('Escape')
    }
    assert.equal(await count(file),before)
    console.log('dashboard -> four widget opens, no extra',file)
  }finally{
    await page.evaluate(()=>{
      window.removeEventListener('switchboard:query',window.testDevice)
      delete window.testDevice
    })
  }
}
try{
  await run(cli,['web','--background','--host','127.0.0.1','--port',String(port),'--data',data],config)
  const ready=await readReady('web-service-ready')
  for(const url of [ready.address,ready.loginUrl]){
    const u=new URL(url)
    assert.ok(['127.0.0.1','localhost'].includes(u.hostname)&&u.port===String(port))
  }
  console.log('isolated host ready',ready.version)
  stage='install'
  if(previous){
    const archive=resolve(previous)
    await mkdir(join(oldDir,'dist'),{recursive:true})
    const manifest=(await run('/usr/bin/unzip',['-p',archive,'manifest.json'])).stdout
    await writeFile(join(oldDir,'manifest.json'),manifest)
    await copyFile(archive,join(oldDir,'dist/account-switchboard.zip'))
    await install(oldDir)
  }
  await install(process.cwd())
  stage='quick picker without cached quotas'
  await checkColdPicker(ready)
  stage='open'
  browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||'chrome',headless:true})
  stage='native composer placement'
  await checkComposer(ready)
  stage='open dashboard'
  const beforeDashboard=await count('cli-starts')
  const page=await openDashboard(ready)
  stage='dashboard'
  await page.locator('.sb-board [data-device=device][data-id=local]').first().click()
  await page.locator('.sb-entry.live').waitFor()
  assert.equal(await page.locator('.sb-entry').count(),3)
  assert.equal(await count('cli-starts'),beforeDashboard)
  await page.locator('.sb-head [data-device=refresh]').click()
  await page.locator('.sb-suggestion').filter({hasText:'studio@example.test'}).waitFor()
  console.log('dashboard loaded all three synthetic accounts')
  stage='quick picker cache from the dashboard'
  const lastStarts=await count('cli-starts')
  const cache=await testClient(ready).backend.invoke('snapshot',{scope:'local',kind:'codex'})
  assert.equal(cache.accounts[1].quota.left,74)
  assert.equal(await count('cli-starts'),lastStarts)
  await checkPicker(page,'local','cli-starts','studio@example.test')
  stage='privacy'
  await page.locator('[data-device=privacy]').click()
  assert.doesNotMatch(await page.locator('.sb-board').innerHTML(),/@example.test/)
  await page.locator('[data-device=privacy]').click()
  await page.locator('[data-device=strategy]').click()
  await page.locator('[data-op=mode][data-id=priority]').click()
  await page.locator('[data-op=mode][data-id=priority].selected').waitFor()
  await page.locator('[data-op=devices]').click()
  await page.locator('.sb-suggestion').filter({hasText:'建议使用设备登录账号'}).waitFor()
  await page.locator('[data-device=strategy]').click()
  await page.locator('[data-op=mode][data-id=balance]').click()
  await page.locator('[data-op=mode][data-id=balance].selected').waitFor()
  await page.locator('[data-op=devices]').click()
  await page.locator('.sb-suggestion').filter({hasText:'studio@example.test'}).waitFor()
  assert.deepEqual(await auth(),before)
  console.log('privacy and strategy changes verified, original login preserved')
  stage='refresh'
  const probes=async()=> (await readFile(join(home,'probes'),'utf8')).trim().split('\n')
  const n=(await probes()).length
  await page.locator('.sb-entry').nth(1).locator('[data-device=refreshOne]').click()
  await page.locator('.sb-entry.updating').waitFor({state:'detached'})
  assert.deepEqual((await probes()).slice(n),['studio'])
  stage='confirm'
  await page.locator('[data-device=suggested]').click()
  assert.deepEqual(await page.locator('.sb-review .sb-switch-pair strong').allTextContents(),['personal@example.test','studio@example.test'])
  assert.match(await page.locator('.sb-review .sb-billing').textContent(),/额度和费用/)
  assert.deepEqual(await auth(),before)
  await page.locator('[data-device=confirm]').click()
  await page.locator('.sb-entry.live').filter({hasText:'studio@example.test'}).waitFor()
  assert.deepEqual(await auth(),[before[1],before[0],before[2]])
  stage='return'
  await page.locator('[data-device=return]').click()
  await page.locator('[data-device=confirm]').click()
  await page.locator('.sb-entry.live').filter({hasText:'personal@example.test'}).waitFor()
  assert.deepEqual(await auth(),before)
  console.log('targeted refresh, reviewed switch and byte-for-byte return passed')
  await page.close()
  stage='paired list through host IPC'
  const device=await installListFixture()
  const paired=await openDashboard(ready)
  await paired.locator('.sb-layout aside [data-id="remote-peer:mock"]').click()
  await paired.locator('.sb-first').filter({hasText:'SSH'}).waitFor()
  assert.equal(await count('ssh-starts'),0)
  await paired.locator('.sb-first [data-device=refresh]').click()
  await paired.locator('.sb-entry.live').filter({hasText:'remote@example.test'}).waitFor()
  const backup=paired.locator('.sb-entry:not(.live)')
  assert.equal(await backup.count(),1)
  assert.match(await backup.textContent(),/studio@example.test/)
  assert.ok(await backup.locator('[data-device=switch]').isEnabled())
  assert.equal(await backup.locator('[data-device=switch]').textContent(),'切换到此账号')
  const api=testClient(ready)
  const requestView={scope:'remote-peer:mock',kind:'codex'}
  const beforeReads=await count('ssh-starts')
  assert.equal(beforeReads,1)
  for(let i=0;i<5;i++){
    const view=await api.backend.invoke('snapshot',requestView)
    assert.equal(view.accounts.length,2)
    assert.equal(view.accounts[1].canSwitch,true)
    assert.doesNotMatch(JSON.stringify(view),/ticket/)
  }
  assert.equal(await count('ssh-starts'),beforeReads)
  console.log('five remote snapshot reads reused the one simulated SSH response')
  await checkPicker(paired,requestView.scope,'ssh-starts','remote@example.test')
  await paired.locator('.sb-layout aside [data-id="remote-peer:mock"]').click()
  await paired.locator('.sb-entry.live').filter({hasText:'remote@example.test'}).waitFor()
  assert.equal(await count('ssh-starts'),beforeReads)
  await paired.locator('[data-device=refresh]').click()
  await paired.locator('.sb-entry.updating').first().waitFor({state:'detached'})
  assert.equal(await count('ssh-starts'),beforeReads+1)
  await backup.locator('[data-device=switch]').click()
  assert.equal(await paired.locator('[data-device=confirm]').textContent(),'切换并重启')
  await paired.locator('[data-device=cancel]').click()
  assert.deepEqual(await auth(),before)
  console.log('two synthetic paired logins rendered via real host IPC, no SSH connection made')
  stage='paired quota through host IPC'
  assert.equal(await count('quota-starts'),0)
  const cliBefore=await count('remote-cli-starts')
  const localBefore=await count('cli-starts')
  await paired.locator('.sb-head [data-device=quota]').click()
  await backup.locator('.sb-pick').waitFor()
  const all=await api.backend.invoke('snapshot',requestView)
  assert.deepEqual(all.accounts.map(a=>a.quota.left),[24,67])
  assert.doesNotMatch(JSON.stringify(all),/ignored-secret|never-return-this|fixture|ticket|auth.json/)
  assert.deepEqual(await backup.locator('.sb-window b').allTextContents(),['83%','67%'])
  assert.equal(await backup.locator('.sb-time').filter({hasText:'重置'}).count(),2)
  assert.equal(await count('ssh-starts'),beforeReads+2)
  assert.equal(await count('remote-cli-starts'),cliBefore+2)
  assert.equal(await count('quota-starts'),2)
  await backup.locator('[data-device=refreshOne]').click()
  await paired.locator('.sb-entry.updating').first().waitFor({state:'detached'})
  const single=await api.backend.invoke('snapshot',requestView)
  assert.equal(single.accounts[0].quota.checked,all.accounts[0].quota.checked)
  assert.ok(single.accounts[1].quota.checked>all.accounts[1].quota.checked)
  assert.equal(await count('remote-cli-starts'),cliBefore+3)
  assert.equal(await count('quota-starts'),3)
  assert.equal((await readFile(join(home,'quota-starts'),'utf8')).trim().split('\n').at(-1),'backup')
  await paired.locator('.sb-head [data-device=refresh]').click()
  await paired.locator('.sb-entry.updating').first().waitFor({state:'detached'})
  const login=await api.backend.invoke('snapshot',requestView)
  assert.deepEqual(login.accounts.map(a=>a.quota),single.accounts.map(a=>a.quota))
  assert.equal(await count('quota-starts'),3)
  await paired.evaluate(device=>{
    window.testDevice=event=>event.detail(device)
    window.addEventListener('switchboard:query',window.testDevice)
  },requestView.scope)
  await paired.locator('.sq-trigger').click()
  await paired.locator('.sq-row').filter({hasText:'推荐'}).waitFor()
  assert.match(await paired.locator('.sq-row').nth(1).textContent(),/83%.*重置.*67%.*重置/)
  assert.equal(await count('ssh-starts'),beforeReads+4)
  await paired.locator('[data-act=quotaOne]').first().click()
  await paired.locator('.sq-panel[aria-busy=false]').waitFor()
  assert.equal(await count('quota-starts'),4)
  assert.equal((await readFile(join(home,'quota-starts'),'utf8')).trim().split('\n').at(-1),'main')
  await paired.locator('[data-act=quota]').click()
  await paired.locator('.sq-panel[aria-busy=false]').waitFor()
  await paired.keyboard.press('Escape')
  await paired.locator('.sb-entry .sb-pick').waitFor()
  assert.equal(await count('quota-starts'),6)
  assert.equal(await count('ssh-starts'),beforeReads+6)
  assert.equal(await count('cli-starts'),localBefore)
  await paired.evaluate(()=>{
    window.removeEventListener('switchboard:query',window.testDevice)
    delete window.testDevice
  })
  assert.deepEqual(await auth(),before)
  console.log('remote quota, shared snapshot, login-only refresh and single-profile reads from both views passed')
  stage='paired restart and account checks'
  const prior=await api.backend.invoke('snapshot',requestView)
  const strip=paired.locator('.sb .sh-state')
  await strip.filter({hasText:'账号不一致'}).waitFor()
  assert.deepEqual(await strip.locator('.sh-identity strong').allTextContents(),['remote@example.test','old@example.test'])
  assert.ok(!JSON.stringify(prior).includes(device.host.token))
  const reads=device.host.reads(),confirm=paired.locator('[data-device=confirmHost]')
  assert.equal(reads,6,'login and primary quota reads only')
  await paired.locator('[data-device=reviewHost]').click()
  await paired.locator('.sh-confirm [data-device=cancel]').click()
  assert.equal(await count('restart-prompts'),0)
  await paired.locator('[data-device=reviewHost]').click()
  await confirm.click()
  await paired.locator('.sb-note').filter({hasText:'已取消'}).waitFor()
  assert.equal(await count('restart-prompts'),1)
  assert.equal(await count('ssh-starts'),beforeReads+6)
  assert.equal(await device.host.restarts(),0)
  assert.equal(device.host.reads(),reads)
  await device.allow(true)
  await paired.locator('[data-device=reviewHost]').click()
  await confirm.click()
  await paired.locator('.sb-note').filter({hasText:'远端 CodexHost 已重启'}).waitFor()
  await strip.filter({hasText:'账号一致'}).waitFor()
  assert.deepEqual(await strip.locator('.sh-identity strong').allTextContents(),['remote@example.test','remote@example.test'])
  assert.equal(await count('restart-prompts'),2)
  assert.equal(await count('ssh-starts'),beforeReads+7)
  assert.equal(await device.host.restarts(),1)
  assert.equal(device.host.reads(),reads+2,'one preflight and one post-restart report')
  const updated=await api.backend.invoke('snapshot',requestView)
  assert.notEqual(updated.viewId,prior.viewId)
  assert.notEqual(updated.accounts[0].host.generation,prior.accounts[0].host.generation)
  assert.deepEqual(updated.accounts.map(a=>a.quota),prior.accounts.map(a=>a.quota))
  assert.ok(!JSON.stringify(updated).includes(device.host.token))
  assert.doesNotMatch(JSON.stringify(updated),/ignored-secret|never-return-this|fixture|ticket|auth.json/)
  assert.equal(await count('quota-starts'),6)
  assert.equal(await count('cli-starts'),localBefore)
  assert.deepEqual(await auth(),before)
  await device.allow(false)
  console.log('paired Host mismatch, inline cancel, native cancel, recheck after one restart and unchanged quotas verified')
  stage='remote switch: cancellation, single combined dispatch, login-only and aligned reuse'
  const preview={...requestView,id:updated.accounts[1].id,viewId:updated.viewId}
  const basic=await api.backend.invoke('snapshot',{...preview,intent:'switch'})
  const elevate={...preview,op:'switch',mode:'restart',ticket:basic.ticket}
  const refused=error=>error.notice?.includes('过期')
  await assert.rejects(request(api,'devices',elevate),refused)
  await assert.rejects(request(api,'devices',{...elevate,mode:'login'}),refused)
  const combined=await api.backend.invoke('snapshot',{...preview,intent:'switchRestart'})
  await assert.rejects(request(api,'devices',{...elevate,mode:'login',ticket:combined.ticket}),refused)
  assert.equal(await count('switch-prompts'),0)
  const switchRow=async restart=>{
    await backup.locator('[data-device=switch]').click()
    assert.ok(await paired.locator('.sb-review [data-restart]').isChecked())
    if(!restart)await paired.locator('.sb-review [data-restart]').uncheck()
    await paired.locator('[data-device=confirm]').click()
  }
  await switchRow(true)
  await paired.locator('.sb-note').filter({hasText:'已取消'}).waitFor()
  assert.equal(await count('ssh-starts'),beforeReads+7)
  assert.equal(await device.host.restarts(),1)
  await device.allow(true)
  await switchRow(true)
  await paired.locator('.sb-note').filter({hasText:'远端 CodexHost 已重启'}).waitFor()
  await strip.filter({hasText:'账号一致'}).waitFor()
  assert.equal(await count('ssh-starts'),beforeReads+8)
  assert.equal(await device.host.restarts(),2)
  const switched=await api.backend.invoke('snapshot',requestView)
  assert.deepEqual(switched.accounts.map(a=>a.email),['studio@example.test','remote@example.test'])
  assert.deepEqual(switched.accounts.map(a=>a.quota),updated.accounts.map(a=>a.quota).reverse())
  assert.equal(switched.accounts[0].host.email,'studio@example.test')
  await switchRow(false)
  await paired.locator('.sb-note').filter({hasText:'未重启后台'}).waitFor()
  await strip.filter({hasText:'账号不一致'}).waitFor()
  assert.equal(await count('ssh-starts'),beforeReads+9)
  assert.equal(await device.host.restarts(),2)
  await switchRow(true)
  await paired.locator('.sb-note').filter({hasText:'没有重启'}).waitFor()
  assert.equal(await device.host.restarts(),2)
  await switchRow(true)
  await paired.locator('.sb-note').filter({hasText:'远端 CodexHost 已重启'}).waitFor()
  assert.equal(await count('switch-prompts'),5)
  assert.equal(await count('ssh-starts'),beforeReads+11)
  assert.equal(await count('quota-starts'),6)
  assert.equal(await device.host.restarts(),3)
  assert.deepEqual(await auth(),before)
  console.log('combined switch uses one non-TTY connection, preserves quota timestamps, skips an aligned Host and supports login only')
  stage='expired remote login'
  await device.expire()
  await paired.locator('[data-device=refresh]').click()
  const row=paired.locator('.sb-entry').filter({has:paired.locator('[data-id$="4a81b2"]')})
  await row.locator('[data-device=reauth]').waitFor()
  assert.ok(await row.locator('[data-device=retire]').isEnabled())
  assert.equal(await paired.locator('[data-device=copy],[data-device=replace],[data-device=restart],[data-purge]').count(),0)
  assert.deepEqual(await auth(),before)
  stage='cancel device code without overwriting the original backup'
  await device.cancelLogin(true)
  await row.locator('[data-device=reauth]').click()
  await paired.locator('[data-device=confirm]').click()
  await paired.locator('.sb-note').filter({hasText:'已取消授权'}).waitFor()
  assert.equal(await device.read(),'expired')
  assert.equal(await count('canceled-logins'),1)
  await device.cancelLogin(false)
  stage='independent login in the same backup directory'
  await row.locator('[data-device=reauth]').click()
  await paired.locator('[data-device=confirm]').click()
  await paired.locator('.sb-note').filter({hasText:'已核对目标设备'}).waitFor()
  assert.equal(await count('auth-dialogs'),2)
  assert.doesNotMatch(await paired.locator('.sb').textContent(),/MOCK-1234|disposable-login|终端/)
  assert.equal(await count('quota-starts'),6)
  await row.filter({hasText:'recovered@example.test'}).waitFor()
  assert.equal(await device.read(),loginFile('recovered@example.test'))
  stage='retire only after Mac confirmation'
  await device.allow(false)
  await row.locator('[data-device=retire]').click()
  await paired.locator('[data-device=confirm]').click()
  await paired.locator('.sb-note').filter({hasText:'已取消移出'}).waitFor()
  assert.equal(await device.read(),loginFile('recovered@example.test'))
  await device.allow(true)
  await row.locator('[data-device=retire]').click()
  assert.equal(await paired.locator('[data-purge]').count(),0)
  await paired.locator('[data-device=confirm]').click()
  await paired.locator('.sb-note').filter({hasText:'已移出备用账号'}).waitFor()
  assert.equal(await paired.locator('.sb-entry').count(),2)
  stage='add independently and match a cross-device selection with no terminal'
  const priorQuotaReads=await count('quota-starts')
  await device.loginAs('additional@example.test')
  await paired.locator('[data-device=add]').click()
  assert.equal(await paired.locator('[data-device=confirm]').textContent(),'在浏览器中授权')
  await paired.locator('[data-device=confirm]').click()
  await paired.locator('.sb-note').filter({hasText:'已核对目标设备'}).waitFor()
  assert.equal(await paired.locator('.sb-entry').count(),3)
  await paired.locator('.sb-entry').filter({hasText:'additional@example.test'}).waitFor()
  // Use the isolated Host's API with synthetic local logins for the link operation.
  const link=async()=>{
    const from={scope:'local',kind:'codex'}
    const listed=await request(api,'devices',{...from,op:'list',preferCache:true})
    return request(api,'devices',{...from,op:'link',id:'codex',ticket:listed.ticket,target:requestView.scope})
  }
  await request(api,'pool',{scope:'local',kind:'codex',op:'quick'})
  await device.loginAs('wrong@example.test')
  const denied=await link()
  assert.equal(denied.saved,false)
  assert.match(denied.notice,/邮箱与所选账号不同/)
  await device.loginAs('personal@example.test')
  const accepted=await link()
  assert.equal(accepted.saved,true)
  const enrolled=await api.backend.invoke('snapshot',requestView)
  assert.equal(enrolled.accounts.length,4)
  assert.equal(enrolled.accounts[0].email,'remote@example.test')
  assert.ok(enrolled.accounts.some(a=>a.email==='personal@example.test'))
  assert.doesNotMatch(JSON.stringify([enrolled,accepted,denied]),/MOCK-1234|disposable-login|wrong@example|access-fixture|refresh-fixture|auth\.json/)
  assert.equal(await count('auth-dialogs'),5)
  assert.equal(await count('quota-starts'),priorQuotaReads)
  assert.equal((await link()).saved,false)
  assert.equal(await count('auth-dialogs'),5)
  await device.verify()
  assert.deepEqual(await auth(),before)
  console.log('browser enrollment, mismatched identity, verified link and duplicate rejection passed without leaking a code into IPC')
  stage='local enrollment with independent sign-in'
  await paired.locator('.sb-layout aside [data-id=local]').click()
  await paired.locator('[data-device=add]').waitFor()
  assert.equal(await paired.locator('[data-device=import],[data-device=restart]').count(),0)
  await paired.locator('[data-device=add]').click()
  await paired.locator('input[aria-label=账号备注]').fill('New profile')
  await paired.locator('form button.primary').click()
  const entry=paired.locator('article').filter({hasText:'New profile'})
  await entry.locator('[data-op=login].primary').click()
  const slot=await entry.locator('[data-op=loginNow]').getAttribute('data-id')
  const added=join(mac.dir,'profiles',slot,'.codex/auth.json')
  await assert.rejects(readFile(added),{code:'ENOENT'})
  await entry.locator('[data-op=loginNow]').click()
  await paired.locator('.sb-note').filter({hasText:'备用登录已更新并核对'}).waitFor()
  assert.equal(await readFile(added,'utf8'),loginFile('new@example.test'))
  await paired.locator('[data-op=refresh]').click()
  await entry.filter({hasText:'new@example.test'}).waitFor()
  await entry.locator('summary').click()
  await entry.locator('[data-op=forget]').click()
  await entry.locator('[data-op=forgetNow]').click()
  await entry.waitFor({state:'detached'})
  assert.equal(await readFile(added,'utf8'),loginFile('new@example.test'))
  assert.deepEqual(await auth(),before)
  console.log('added and signed in an isolated local backup, then removed the listing without deleting files')
  await paired.close()
  console.log('independent reauthorization, canceled actions and file-preserving removal passed in isolated homes')
  if(previous){
    stage='rollback'
    await install(oldDir)
  }
}catch(error){
  const msg=String(error.stderr||error.message).replace(/https?:\/\/[^\s]+/g,'[URL]').replace(/[a-zA-Z0-9_-]{36,}/g,'[redacted]')
  console.error('isolated test failed during '+stage,msg.slice(0,750))
  process.exitCode=1
}finally{await cleanup()}
