import {position,watchPosition} from '../shared/position.mjs'

const region='[data-cx-region="composer-dock"]'
const quota=':scope > .remu-quota-dock-mount'

// Only the web contribution has api.dom. Reserve our own place in the host's
// flex row, without wrapping or moving any host or reMU element.
export function composerSlot(dom){
  if(!dom?.mount)return ()=>{}
  let mount,dock,frame=0
  const notify=()=>window.dispatchEvent(new Event('switchboard:dock'))
  const observer=new MutationObserver(records=>{
    // Chat streaming is unrelated. Check for a new footer, a replaced mount
    // or a late quota pill, not every token or every quota percentage.
    if(dock){
      if(!dock.isConnected||mount.container.parentElement!==dock||records.some(r=>r.target===dock))schedule()
      return
    }
    if(records.some(r=>Array.from(r.addedNodes).some(n=>
      n.nodeType===1&&(n.matches(region)||n.querySelector(region)))))schedule()
  })
  function release(){
    mount?.dispose()
    mount=dock=null
  }
  function sync(){
    frame=0
    const next=document.querySelector('[data-cx-region="conversation"] '+region)||document.querySelector(region)
    if(next!==dock||mount&&mount.container.parentElement!==dock){
      release()
      if(next){
        mount=dom.mount(next,'append')
        if(mount){
          dock=next
          mount.container.className='switchboard-quick-slot'
        }
      }
    }
    if(mount){
      const pill=dock.querySelector(quota)
      if(pill&&pill.nextElementSibling!==mount.container)
        dock.insertBefore(mount.container,pill.nextSibling)
    }
    notify()
  }
  function schedule(){
    if(!frame)frame=requestAnimationFrame(sync)
  }
  function stop(){
    observer.disconnect()
    cancelAnimationFrame(frame)
    frame=0
    release()
    notify()
  }
  function apply(value){
    if(value==='side')return stop()
    observer.observe(document.documentElement,{childList:true,subtree:true})
    sync()
  }
  const unlisten=watchPosition(apply)
  apply(position())
  return ()=>{unlisten();stop()}
}
