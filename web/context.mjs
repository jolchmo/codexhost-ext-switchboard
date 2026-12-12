import {scopeOf} from '../shared/scope.mjs'
import {composerSlot} from './dock.mjs'
export function activate(api){
  const stopDock=composerSlot(api.dom)
  // This value belongs to one renderer tab, never to the shared backend.
  let last='unknown'
  function current(){
    const active=api.session.getActive()
    if(active)last=scopeOf(active)
    return last
  }
  function answer(e){if(typeof e.detail==='function')e.detail(current())}
  function update(session){
    if(session)last=scopeOf(session)
    window.dispatchEvent(new Event('switchboard:scope'))
  }
  window.addEventListener('switchboard:query',answer)
  const off=api.session.onChange(update)
  update(api.session.getActive())
  return ()=>{
    stopDock()
    off?.()
    window.removeEventListener('switchboard:query',answer)
    window.dispatchEvent(new Event('switchboard:scope'))
  }
}
