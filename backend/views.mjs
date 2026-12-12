import {randomUUID} from 'node:crypto'

// Only display fields enter this cache. A snapshot never holds an operation ticket,
// a login file, an import preview or terminal output. Nothing is written to disk.
export function views(){
  const entries=new Map()
  const key=(scope,kind)=>JSON.stringify([scope,kind])
  const binding=peer=>peer?JSON.stringify([peer.node,peer.host,peer.user,peer.port]):null
  const forget=(scope,kind)=>entries.delete(key(scope,kind))
  function read(scope,kind,peer=null){
    const entry=entries.get(key(scope,kind))
    if(!entry)return null
    if(entry.peer!==binding(peer)){
      forget(scope,kind)
      return null
    }
    return entry.view
  }
  function remember(result,peer=null){
    const {scope='local',kind,accounts}=result
    const previous=read(scope,kind,peer)
    const primary=accounts.find(a=>a.primary)?.email
    if(!accounts.length||accounts.every(a=>!a.email&&a.status==='unknown')){
      if(previous)previous.failed=true
      return
    }
    const rows=accounts.map(a=>{
      const row={id:a.id,name:a.name||'',email:a.email||'',primary:!!a.primary,
        online:!!a.online,pending:!!a.pending,paused:!!a.paused,status:a.status,
        canSwitch:peer?!!(a.email&&primary&&!a.primary&&a.email.toLowerCase()!==primary.toLowerCase()):!!a.ticket}
      if(a.problem)row.problem=a.problem
      if(peer&&Number.isFinite(a.checked))row.checked=a.checked
      if(peer&&a.quotaProblem)row.quotaProblem=a.quotaProblem
      if(peer&&!a.primary&&a.revision)row.revision=a.revision
      if(Number.isFinite(a.last))row.last=a.last
      if(a.quota)row.quota=structuredClone(a.quota)
      else if(a.email&&['ready','empty'].includes(a.status)&&Number.isFinite(a.checked))
        row.quota={checked:a.checked,status:a.status,left:a.left,windows:structuredClone(a.windows||[])}
      else if(a.status==='signed'&&a.email&&(kind!=='agy'||previous?.group===result.group)){
        // A login-only refresh must not erase historical quota for the same identity.
        const prior=previous?.accounts.find(b=>b.id===a.id&&b.email===a.email)
        if(prior?.quota){
          const failed=a.quotaProblem||previous.failed||peer&&prior.revision!==a.revision
          row.quota=failed?{...prior.quota,invalidated:true}:prior.quota
        }
        if(!row.quotaProblem&&prior?.quotaProblem)row.quotaProblem=prior.quotaProblem
      }
      return row
    })
    const now=Date.now()
    const checked=Math.max(0,...accounts.map(a=>a.checked||0))||now
    // Repainting an unchanged list in another tab must not void a pending selection.
    const same=previous&&!previous.failed&&rows.length===previous.accounts.length&&rows.every((a,i)=>{
      const b=previous.accounts[i]
      return a.id===b.id&&a.primary===b.primary&&a.email===b.email&&a.canSwitch===b.canSwitch&&a.name===b.name&&a.revision===b.revision
    })
    const view={scope,kind,remote:!!peer,device:peer?.host||'本机',accounts:rows,checked,
      mode:result.mode||'manual',reserve:result.reserve??0,viewId:same?previous.viewId:randomUUID()}
    if(result.group)view.group=result.group
    entries.set(key(scope,kind),{view,peer:binding(peer)})
  }
  function select({scope,kind,id,viewId},peer=null){
    const view=read(scope,kind,peer)
    if(!view||view.failed||view.viewId!==viewId)return
    const from=view.accounts.find(a=>a.primary)
    const to=view.accounts.find(a=>a.id===id&&a.canSwitch)
    if(from?.email&&to?.email)return {from,to}
  }
  return {remember,read,select,forget}
}
