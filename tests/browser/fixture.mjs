import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'

// Only the renderer assets are visible to this synthetic origin. Nothing is served over the network.
export async function openFixture(context, options = {}) {
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(5000)
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'http://switchboard.test') return route.abort()
    if (url.pathname === '/') return route.fulfill({contentType:'text/html', body:
      '<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><title>账号调度台</title><style>body{margin:0;background:#f6f8fb}</style><body><main></main><aside></aside></body></html>'})
    if (!/^\/(page|shared|web|widget)\/[a-z-]+\.(mjs|css)$/.test(url.pathname)) return route.abort()
    const path = resolve(process.env.TEST_PLUGIN_DIR || '.', url.pathname.slice(1))
    return route.fulfill({contentType:url.pathname.endsWith('.css')?'text/css':'text/javascript',body:await readFile(path)})
  })
  await page.goto('http://switchboard.test')
  await page.evaluate(async options => {
    const [web, view, widget] = await Promise.all([import('/web/context.mjs'),import('/page/index.mjs'),import('/widget/index.mjs')])
    const now = options.fixedTime || Date.now()
    if(options.fixedTime)Date.now=()=>now
    const hour = 3_600_000
    const accounts = [
      {id:'codex',primary:true,name:'本机主账号',plan:'plus',email:'personal@example.com',left:18},
      {id:'work',name:'工作账号',plan:'pro',email:'studio@example.com',left:74},
      {id:'spare',name:'备用账号',plan:'plus',email:'backup@example.com',left:0}
    ].map((row,i)=>({...row,checked:now-i*8_000,status:row.left?'ready':'empty',
      ticket:i?'ticket-'+i:undefined, windows:[
        {label:'5 小时',left:[32,86,0][i],reset:now+(2+i)*hour},
        {label:'周',left:[18,74,25][i],reset:now+(48+i*20)*hour}
      ]}))
    const scopes = [{scope:'local',label:'本机 Mac'},{scope:'remote-peer:demo',label:'demo@dev-server:22'}]
    let session={isRemote:false},listener
    const cache=new Map(),limits=new Map()
    const controls=window.fixture={accounts,scopes,calls:[],lookups:[],mode:'balance',reserve:5,cache,
      expireBackup(){
        this.backups=[{id:'paired-slot',name:'备用 1',email:'other@example.test',status:'signed',revision:'a'.repeat(64)},
          {id:'25000000-0000-4000-8000-0000004a81b2',name:'备用 2',email:'',status:'unknown',problem:'AUTH',revision:'b'.repeat(64)}]
        this.setScope('remote-peer:demo')
      },
      setScope(scope){
        session=scope==='local'?{isRemote:false}:scope==='unknown'?{isRemote:true}:
          {isRemote:true,workspaceId:'remote-workspace:'+btoa(JSON.stringify([scope,'workspace']))}
        listener(session)
      },
      update(){ window.dispatchEvent(new CustomEvent('switchboard-changed',{detail:{kind:'codex'}})) },
      hold(op){this.block=op;this.pause=new Promise(resolve=>{this.release=resolve})}
    }
    const api={dom:{mount(target,where){
      if(options.noMount)return
      const container=document.createElement('div')
      container.setAttribute('data-cx-web-ext-mount','account-switchboard')
      target[where](container)
      return {container,dispose:()=>container.remove()}
    }},session:{getActive:()=>session,onChange:fn=>{listener=fn;return ()=>{listener=()=>{}}}},backend:{
      async invoke(name,input){
        if(name==='snapshot'){
          const {scope,kind,id,viewId}=input
          controls.lookups.push({scope,kind,select:!!id})
          const view=cache.get(scope+'/'+kind)
          if(!id)return structuredClone(view||null)
          return view&&view.viewId===viewId&&view.accounts.some(a=>a.id===id&&a.canSwitch)?{ticket:'authorized-'+id}:null
        }
        if(name!=='task')throw Error('unexpected invocation')
        const {method,params}=input
        const result=await this.run(method,params)
        const {scope,kind}=params
        const value=result.value
        if(value?.accounts&&!value.unread){
          const rows=value.accounts.map(({ticket,...a})=>({...a,canSwitch:!!ticket||!!(value.remote&&a.email&&!a.primary),
            quota:a.windows?{status:a.status,windows:a.windows,checked:a.checked,left:a.left}:null}))
          value.viewId=JSON.stringify(rows.map(a=>[a.id,a.email]))
          cache.set(scope+'/'+kind,{scope,kind,device:value.device,remote:!!value.remote,mode:value.mode,reserve:value.reserve,
            accounts:rows,checked:Date.now(),viewId:value.viewId})
        }
        return result
      },
      async run(method,params){
        const {op,kind,scope,id}=params
        controls.calls.push({method,...params})
        if(op===controls.block){controls.block='';await controls.pause}
        if(op===controls.reject){controls.reject='';return {error:'expired'}}
        if(op==='devices')return {value:structuredClone(scopes)}
        if(op==='link')return {value:{notice:'请在 Mac 终端独立登录，完成后刷新。',interactive:true}}
        if(options.cold&&op==='list'&&params.preferCache&&!cache.has(scope+'/'+kind)){
          if(scope!=='local')return {value:{remote:true,unread:true,ticket:'',accounts:[]}}
          return {value:{kind,accounts:accounts.map(({id,primary,name})=>({id,primary,name,status:'unread'})),ticket:'session',mode:'balance',reserve:5}}
        }
        if(scope!=='local'){
          if(op==='switch')return {value:'请在 Mac 终端确认。'}
          if(op==='reauth')return {value:{interactive:true,notice:'已在 Mac 终端打开独立授权，请完成后刷新。'}}
          if(op==='retire'){
            controls.backups=controls.backups.filter(a=>a.id!==id)
            return {value:{retired:true,notice:'已移出备用账号，保留登录文件。'}}
          }
          if(op==='list'&&controls.dropReads>0){
            controls.dropReads--
            throw Error('Backend IPC message is not JSON-serializable')
          }
          const rows=[{id:kind,primary:true,name:'远程登录',status:'signed',email:'remote@example.com'},
            ...structuredClone(controls.backups||[]),...(controls.paired?[structuredClone(controls.paired)]:[])]
          for(const [i,a] of rows.entries()){
            if(!a.email)continue
            a.status='signed'
            a.canSwitch=!a.primary&&a.email!==rows[0].email
            const key=JSON.stringify([scope,kind,a.id,a.email])
            if(id==='quota'&&(!params.onlyId||a.id===params.onlyId)){
              const {left,windows,status}=controls.accounts[i%3]
              limits.set(key,{left,windows:structuredClone(windows),status,checked:Date.now()-(controls.remoteAge||0)})
            }
            Object.assign(a,limits.get(key))
          }
          return {value:{remote:true,device:'dev-server',kind,ticket:'remote-ticket',mode:controls.mode,
            reserve:controls.reserve,group:'gemini',accounts:rows}}
        }
        const swap=op==='quickSwitch'||op==='switch'
        if(swap){
          const from=accounts.find(a=>a.primary), to=accounts.find(a=>a.id===id)
          const primaryId=from.id
          from.primary=false;from.ticket='return-ticket';from.id=to.id
          to.primary=true;to.id=primaryId;delete to.ticket
          if(method==='devices')return {value:{notice:controls.unconfirmed?'尚未核对两端登录':'已核对两端登录',changed:true,confirmed:!controls.unconfirmed}}
        }
        if(op==='mode')controls.mode=params.value
        if(op==='reserve')controls.reserve=params.value
        const rows=kind==='agy'?[{...accounts[0],primary:true,id:'agy',name:'Google 账号',email:'gemini@example.com'}]:structuredClone(accounts)
        if(['quick','quickRefresh','quickSwitch'].includes(op))for(const a of rows)a.quota={windows:a.windows,status:a.status,checked:a.checked}
        return {value:{accounts:rows,kind,ticket:'session',mode:controls.mode,reserve:controls.reserve,
          group:'gemini',confirmed:swap,changed:swap,notice:swap?'已核对两端登录':''}}
      }
    }}
    const dockStyle=document.createElement('link')
    dockStyle.rel='stylesheet';dockStyle.href='/web/style.css'
    document.head.append(dockStyle)
    await new Promise((resolve,reject)=>{dockStyle.onload=resolve;dockStyle.onerror=reject})
    const contexts = [web.activate(api)]
    for (const [root,name,mod] of [['main','page',view],['aside','widget',widget]]) {
      const shadow=document.querySelector(root).attachShadow({mode:'open'})
      const element=document.createElement('div')
      const style=document.createElement('link')
      style.rel='stylesheet';style.href='/'+name+'/style.css'
      shadow.append(style,element)
      await new Promise((resolve,reject)=>{style.onload=resolve;style.onerror=reject})
      contexts.push(mod.mount(element,api))
    }
    controls.dispose=()=>contexts.reverse().forEach(off=>off())
  }, options)
  await page.locator('.sb-entry.live').waitFor()
  return {page,errors}
}
