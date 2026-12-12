import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,mkdir,readFile,rm,chmod,symlink,unlink} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {switchFiles,exchangeSlots} from '../backend/default.mjs'
async function setup(t,kind){
 const base=await mkdtemp(join(tmpdir(),'sb-local-'))
 t.after(()=>rm(base,{recursive:true,force:true}))
 const id=randomUUID(),d=join(base,'data'),rel=kind==='codex'?'.codex/auth.json':'.gemini/antigravity-cli/antigravity-oauth-token'
 const paths=[join(base,rel),join(d,'profiles',id,rel)]
 const emails=['one@example.test','two@example.test']
 for(const [i,path] of paths.entries()){
   await mkdir(dirname(path),{recursive:true})
   const email=emails[i]
   const t={refresh_token:'fixture-'+i,access_token:'fixture',id_token:'x.'+Buffer.from(JSON.stringify({email})).toString('base64url')+'.x'}
   await writeFile(path,JSON.stringify(kind==='codex'?{tokens:t}:{token:t,id_token_email:email}),{mode:0o600})
 }
 return {paths,read:()=>Promise.all(paths.map(p=>readFile(p,'utf8'))),swap:(to=emails[1])=>switchFiles(d,kind,id,emails[0],to,base)}
}
for(const kind of ['codex','agy'])test(kind+' exchanges isolated logins and rolls back byte for byte',{skip:process.platform!=='darwin'},async t=>{
 const {read,swap}=await setup(t,kind)
 const before=await read()
 const undo=await swap()
 assert.deepEqual(await read(),[before[1],before[0]])
 await undo()
 assert.deepEqual(await read(),before)
})
test('stale identity, readable files and symlinks cannot switch',async t=>{
 const {paths,read,swap}=await setup(t,'codex')
 const before=await read()
 await assert.rejects(swap('other@example.test'))
 await chmod(paths[1],0o644)
 await assert.rejects(swap())
 assert.deepEqual(await read(),before)
 await unlink(paths[1])
 await symlink(paths[0],paths[1])
 await assert.rejects(swap())
 assert.equal((await read())[0],before[0])
})
test('labels and priority stay with their owners',()=>{
 const a={id:'agy',primary:true,name:'A'},b={id:'uuid',name:'B'},accounts=[a,b]
 exchangeSlots(a,b)
 assert.equal(accounts.find(x=>x.primary).name,'B')
 assert.equal(a.id,'uuid')
 exchangeSlots(b,a)
 assert.deepEqual(accounts,[{id:'agy',primary:true,name:'A'},{id:'uuid',name:'B'}])
})
