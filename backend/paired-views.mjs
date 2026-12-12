// A display refresh never authorizes a switch. Approvals are issued separately
// by the device manager and checked again against the current paired identity.
export function pairedViews(snapshots,settings,probe,currentPeer){
  const inFlight=new Map()
  function snapshot(scope,kind,peer){
    const view=snapshots.read(scope,kind,peer)
    if(!view)return null
    const policy=settings(kind)
    // A model group change keeps the sign-ins, never another group's limits.
    const accounts=kind==='agy'&&view.group!==policy.group
      ?view.accounts.map(({quota,quotaProblem,...row})=>row):view.accounts
    return {...view,...policy,accounts}
  }
  async function refresh(req,peer,baseline){
    const {scope,kind,onlyId}=req
    const policy=settings(kind)
    const result=await probe({scope,kind,op:onlyId?'refreshOne':req.id==='quota'?'refresh':'quick',
      id:onlyId,group:policy.group},peer)
    if(JSON.stringify(await currentPeer(scope))!==JSON.stringify(peer))throw Error('invalid target')
    if(snapshots.read(scope,kind,peer)!==baseline)throw Error('expired')
    if(kind==='agy'&&settings(kind).group!==policy.group)throw Error('expired')
    if(onlyId&&result.accounts.length){
      const row=result.accounts[0]
      const old=baseline.accounts.find(a=>a.id===onlyId)
      // A changed login can mean that two rows have been swapped. Never merge
      // one side of such a change with an older view of the other side.
      if(row.email!==old.email){
        result.accounts=[]
        result.notice=row.email?'该账号的登录已变化，请刷新整台设备的登录或额度。':
          '未能核对这个账号的登录，请刷新整台设备的登录或额度。'
      }else{
        result.accounts=snapshot(scope,kind,peer).accounts.map(a=>a.id===onlyId?{...row,name:a.name}:a)
      }
    }
    snapshots.remember({...result,...policy},peer)
    return result
  }
  async function list(req,peer){
    const {scope,kind,onlyId,viewId,id,preferCache}=req
    const base={scope,kind,remote:true,device:peer.host,notice:'',accounts:[]}
    const cached=preferCache===true&&!onlyId&&id!=='quota'&&id!=='refresh'
    let notice=''
    if(!cached){
      const baseline=snapshots.read(scope,kind,peer)
      if(onlyId&&(!baseline||baseline.failed||viewId!==baseline.viewId||
        !baseline.accounts.some(a=>a.id===onlyId&&a.email)))throw Error('expired')
      const key=JSON.stringify([scope,kind])
      const detail=JSON.stringify([peer,onlyId||'',id==='quota',settings(kind).group])
      let active=inFlight.get(key)
      if(active&&(active.detail!==detail||active.baseline!==baseline))throw Error('busy')
      if(!active){
        const job=refresh(req,peer,baseline).finally(()=>inFlight.delete(key))
        active={job,detail,baseline}
        inFlight.set(key,active)
      }
      const result=await active.job
      if(!snapshots.read(scope,kind,peer))return {...base,...result,failed:true}
      notice=result.notice
    }
    const view=snapshot(scope,kind,peer)
    if(!view)return {...base,unread:true}
    // Dashboard rows use the same fields as local rows. The picker uses the
    // nested quota so its login refresh cannot give an old limit a new date.
    const accounts=view.accounts.map(({quota,checked,...row})=>quota?{...row,...quota}:row)
    if(cached)base.cachedAt=view.checked
    if(view.awaitingLogin)notice=notice||'设备状态待核对，请刷新登录后再操作。'
    else if(view.failed)notice=(notice||'上次读取失败。')+' 已保留上次结果，请刷新后再操作。'
    return {...base,...view,accounts,notice}
  }
  const reading=(scope,kind)=>inFlight.has(JSON.stringify([scope,kind]))
  return {list,snapshot,reading}
}
