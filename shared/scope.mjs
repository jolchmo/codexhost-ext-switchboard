function device(value,prefix){
  if(typeof value!=='string'||!value.startsWith(prefix))return null
  try{
    const encoded=value.slice(prefix.length).replace(/-/g,'+').replace(/_/g,'/')
    const pair=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))))
    if(Array.isArray(pair)&&pair.length===2&&typeof pair[0]==='string'&&pair[0].startsWith('remote-peer:'))return pair[0]
  }catch{}
  return 'unknown'
}
export function scopeOf(session){
  if(!session)return 'unknown'
  const workspace=device(session.workspaceId,'remote-workspace:')
  const thread=device(session.id,'web-remote:')
  if(workspace&&thread&&workspace!==thread&&!(session.isBlank&&thread==='unknown'))return 'unknown'
  if(workspace||thread)return workspace||thread
  if(session.isRemote!==false||session.id?.startsWith('remote-control:'))return 'unknown'
  return 'local'
}
export function watchScope(api,update){
  let last
  function read(){
    let scope='unknown'
    window.dispatchEvent(new CustomEvent('switchboard:query',{detail:s=>{scope=s}}))
    if(scope!==last){last=scope;update(scope)}
    return scope
  }
  window.addEventListener('switchboard:scope',read)
  read()
  return {read,stop:()=>window.removeEventListener('switchboard:scope',read)}
}
