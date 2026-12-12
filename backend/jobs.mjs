import {randomUUID} from 'node:crypto'

// CodexHost kills the entire extension if one invocation lasts 10 s.
// Start once, then collect results in separate, bounded invocations.
export function dispatch(run,now=Date.now){
  const jobs=new Map()
  return ({method,params,key}={})=>{
    for(const [k,v] of jobs)if(v.done&&now()-v.finished>120000)jobs.delete(k)
    if(key){
      const job=jobs.get(key)
      if(!job)return {error:'expired'}
      if(!job.done)return {key}
      jobs.delete(key)
      return job.result
    }
    if(!['devices','pool'].includes(method)||!params)return {error:'invalid'}
    if(jobs.size>=64)return {error:'busy'}
    const id=randomUUID(),job={done:false}
    jobs.set(id,job)
    const finish=result=>Object.assign(job,{done:true,finished:now(),result})
    Promise.resolve().then(()=>run(method,params)).then(value=>finish({value}),err=>{
      const code=['busy','expired','unsupported','invalid target','network config'].includes(err?.message)?err.message:'failed'
      finish({error:code})
    })
    return {key:id}
  }
}
