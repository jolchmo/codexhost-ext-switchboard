import test from 'node:test'
import assert from 'node:assert/strict'
import {dispatch} from '../backend/jobs.mjs'
import {request} from '../shared/request.mjs'

test('slow operation survives host deadline and is executed only once',async()=>{
  let count=0,time=0,done
  const handler=dispatch(()=>{count++;return new Promise(resolve=>done=resolve)},()=>time)
  const {key}=handler({method:'devices',params:{op:'list'}})
  await Promise.resolve()
  time+=45000
  assert.deepEqual(handler({key}),{key})
  done('complete')
  await new Promise(r=>setImmediate(r))
  assert.deepEqual(handler({key}),{value:'complete'})
  assert.deepEqual(handler({key}),{error:'expired'})
  assert.equal(count,1)
})
test('renderer receives only sanitized errors and does not replay actions',async()=>{
  let n=0
  const run=dispatch(()=>{n++;throw Error('private message')})
  const api={backend:{invoke:(name,params)=>{assert.equal(name,'task');return run(params)}}}
  await assert.rejects(request(api,'pool',{op:'login'}),err=>err.notice.includes('操作未完成')&&!err.notice.includes('private'))
  assert.equal(n,1)
})
test('a rejected result collection is classified without exposing host details or replaying a switch',async()=>{
  const calls=[]
  const api={backend:{invoke:async(name,params)=>{
    calls.push(params)
    if(params.key)throw Error('private host diagnostics')
    return {key:'pending'}
  }}}
  const action={op:'switch'}
  await assert.rejects(request(api,'devices',action),error=>error.transport===true&&!String(error).includes('private'))
  assert.deepEqual(calls,[{method:'devices',params:action},{key:'pending'}])
})
