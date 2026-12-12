import {build} from 'esbuild'
import {chmod,copyFile,lstat,mkdir,readFile,rm,utimes} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {dirname,resolve} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

const manifest=JSON.parse(await readFile('manifest.json','utf8'))
const pkg=JSON.parse(await readFile('package.json','utf8'))
assert.equal(manifest.id,'account-switchboard')
assert.equal(manifest.version,pkg.version)
assert.equal(manifest.author,pkg.author)
assert.ok(manifest.author?.trim())
assert.equal(manifest.repository,pkg.repository.url.replace(/^git\+/,'').replace(/\.git$/,''))
for(const locale of ['zh-CN','en']){
  for(const field of ['name','description','details'])assert.ok(manifest[field][locale]?.trim())
}
const images=[manifest.icon,...manifest.screenshots]
assert.ok(images.every(file=>/^assets\/[a-z-]+\.png$/.test(file)))
assert.equal(new Set(images).size,images.length)
assert.ok(images.length<=5)

// Include only reviewed files. Scratch files, local state and test tools must stay out of releases.
const files=[
  'manifest.json','LICENSE',...images,
  'page/index.mjs','page/devices.mjs','page/icons.mjs','page/recovery.mjs',
  'page/summary.mjs','page/usage.mjs','page/style.css',
  'shared/changes.mjs','shared/position.mjs','shared/quota.mjs','shared/request.mjs',
  'shared/scope.mjs','shared/switch.mjs','shared/host-status.mjs','shared/restart-info.mjs',
  'web/context.mjs','web/dock.mjs','web/style.css',
  'widget/index.mjs','widget/placement.mjs','widget/style.css'
]
const out=resolve('dist/plugin')
const zip=resolve('dist/account-switchboard.zip')
await rm('dist',{recursive:true,force:true})
for(const file of files){
  assert.ok((await lstat(file)).isFile(),file)
  const dest=resolve(out,file)
  await mkdir(dirname(dest),{recursive:true})
  await copyFile(file,dest)
}
const backend='backend/index.mjs'
assert.equal(manifest.backend.entry,backend)
await build({entryPoints:[backend],outfile:resolve(out,backend),format:'esm',platform:'node',bundle:true})
files.push(backend)
for(const file of files){
  const path=resolve(out,file)
  if(file.endsWith('.mjs')){
    const code=await readFile(path,'utf8')
    assert.doesNotMatch(code,/\beval\s*\(|\bnew\s+Function\b/)
    if(file!==backend)assert.doesNotMatch(code,/\bchild_process\b|['"]node:/)
    else assert.doesNotMatch(code,/['"]Terminal['"]|['"]-tt['"]|\.command['"]|输入 YES|\/usr\/bin\/open|\.cc-switch|SB_ERROR.*READY|stdin\.buffer\.read|host','stop|SIGTERM|confirmCopyScript|approvedLogin/)
  }
  const fixed=new Date('2000-01-01T00:00:00Z')
  await chmod(path,0o644)
  await utimes(path,fixed,fixed)
}
const opts={cwd:out,env:{PATH:'/usr/bin:/bin',TZ:'UTC',COPYFILE_DISABLE:'1'}}
execFileSync('zip',['-Xq',zip,...files.sort()],opts)
execFileSync('unzip',['-tq',zip],opts)
assert.deepEqual(execFileSync('unzip',['-Z1',zip],opts).toString().trim().split('\n'),files)
const digest=createHash('sha256').update(await readFile(zip)).digest('hex')
console.log('Built',manifest.id,manifest.version,files.length,'files, SHA-256',digest)
