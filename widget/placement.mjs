// One real button moves between the sidebar and the composer's flex row. The
// dialog stays in the widget shadow root, outside the composer's clipping area.
export function placePicker(wrap,trigger,panel){
  let slot,frame=0
  const ac=new AbortController()
  const resize=new ResizeObserver(schedule)
  const visibility=new IntersectionObserver(schedule,{threshold:[0,1]})
  const changes=new MutationObserver(schedule)
  function schedule(){
    if(!frame&&!ac.signal.aborted)frame=requestAnimationFrame(layout)
  }
  function layout(){
    cancelAnimationFrame(frame)
    frame=0
    const r=slot?.getBoundingClientRect()
    const docked=!!(slot?.isConnected&&r.width&&r.height&&r.top>=0&&r.bottom<=innerHeight&&
      r.left>=0&&r.right<=innerWidth&&!slot.closest('[hidden],[inert],[aria-hidden=true]')&&
      getComputedStyle(slot).visibility==='visible')
    const parent=docked?slot:wrap
    if(trigger.parentElement!==parent){
      const focused=trigger.matches(':focus')
      parent.prepend(trigger)
      if(focused)trigger.focus({preventScroll:true})
    }
    wrap.classList.toggle('sq-docked',docked)
    if(!docked||panel.hidden)return
    const width=Math.min(340,innerWidth-16)
    const left=Math.max(8,Math.min(r.right-width,innerWidth-width-8))
    const above=r.top>=innerHeight-r.bottom
    panel.style.setProperty('--sq-left',Math.round(left)+'px')
    panel.style.setProperty('--sq-top',above?'auto':Math.round(r.bottom+8)+'px')
    panel.style.setProperty('--sq-bottom',above?Math.round(innerHeight-r.top+8)+'px':'auto')
    panel.style.setProperty('--sq-height',Math.floor((above?r.top:innerHeight-r.bottom)-16)+'px')
  }
  function connect(){
    const next=document.querySelector('[data-cx-region="composer-dock"] > .switchboard-quick-slot')
    if(next!==slot){
      resize.disconnect();visibility.disconnect();changes.disconnect()
      slot=next
      if(slot){
        const dock=slot.parentElement
        for(const el of [slot,dock,dock.parentElement])if(el)resize.observe(el)
        visibility.observe(slot)
        changes.observe(dock,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['hidden']})
        for(let parent=dock.parentElement;parent;parent=parent.parentElement)
          changes.observe(parent,{attributes:true,attributeFilter:['hidden','inert','aria-hidden']})
      }
    }
    layout()
  }
  window.addEventListener('switchboard:dock',connect,{signal:ac.signal})
  window.addEventListener('resize',schedule,{signal:ac.signal})
  window.addEventListener('scroll',()=>{if(slot&&!panel.hidden)schedule()},{signal:ac.signal,capture:true,passive:true})
  connect()
  return {layout,stop(){
    ac.abort();resize.disconnect();visibility.disconnect();changes.disconnect()
    cancelAnimationFrame(frame)
    trigger.remove()
  }}
}
