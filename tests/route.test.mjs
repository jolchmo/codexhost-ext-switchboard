import test from 'node:test'
import assert from 'node:assert/strict'
import {choose,codexQuota,agyQuota} from '../backend/router.mjs'
const a={id:'a',status:'ready',left:15},b={id:'b',status:'ready',left:85}
test('balance, priority and reserve',()=>{
 assert.equal(choose([a,b],'balance'),b)
 assert.equal(choose([a,b],'priority'),a)
 assert.equal(choose([a,b],'priority',15),b)
 assert.equal(choose([a,b],'manual'),null)
 assert.equal(choose([{...b,last:123},b],'balance'),b)
})
test('skip paused, exhausted, missing and unknown',()=>{
 for(const status of ['login','missing','empty','unknown'])assert.equal(choose([{...a,status},{...b,paused:true}],'balance'),null)
})
test('Codex requires explicit allowance, checks shortest remaining window',()=>{
 const r={rateLimits:{primary:{usedPercent:45},secondary:{usedPercent:92}}}
 assert.equal(codexQuota(r).status,'unknown')
 assert.equal(codexQuota({...r,ordinaryUsageAllowed:false}).status,'empty')
 assert.equal(codexQuota({...r,ordinaryUsageAllowed:true}).left,8)
})
test('Antigravity pools do not mix quota groups',()=>{
 const r={command:{data:{groups:[{name:'Gemini Models',buckets:[{remaining_fraction:.4},{remaining_fraction:0}]},{name:'Claude and GPT models',buckets:[{remaining_fraction:.7}]}]}}}
 assert.equal(agyQuota(r,'gemini').status,'empty')
 assert.equal(agyQuota(r,'claude').left,70)
 assert.equal(agyQuota({},'gemini').status,'unknown')
})
test('priority failover applies to the next launch and recovers only with fresh allowance',()=>{
 const quota=(usedPercent,allowed)=>({...a,...codexQuota({ordinaryUsageAllowed:allowed,rateLimits:{primary:{usedPercent}}})})
 assert.equal(choose([quota(94,true),b],'priority',5).id,'a')
 assert.equal(choose([quota(95,true),b],'priority',5).id,'b')
 assert.equal(choose([quota(100,false),b],'priority').id,'b')
 assert.equal(choose([quota(0,null),b],'priority').id,'b')
 assert.equal(choose([quota(0,true),b],'priority').id,'a')
})
test('login homes are isolated and the main service cannot be stopped',async()=>{
 const {homeOf,stop,init}=await import('../backend/runtime.mjs')
 const primary={primary:true,id:'codex'}
 assert.notEqual(homeOf(primary,'/tmp'),homeOf({id:'other'},'/tmp'))
 assert.equal(stop,undefined)
 await assert.rejects(init({id:'../../bad'},'/tmp'),/无效/)
})
test('account identity only shows validated CLI login email',async()=>{
 const {accountEmail,googleEmail}=await import('../backend/identity.mjs')
 assert.equal(accountEmail('  a+b@example.com  '),'a+b@example.com')
 assert.equal(accountEmail('not an address'),'')
 assert.equal(googleEmail('Signed in as test@example.com (Google OAuth).\n'),'test@example.com')
 assert.equal(googleEmail('Error: contact support@example.com'),'')
 assert.equal(accountEmail(undefined),'')
})
test('quota cards report plan and reset time without fabricating missing windows',()=>{
 const q=codexQuota({ordinaryUsageAllowed:true,rateLimits:{planType:'plus',primary:{usedPercent:12,resetsAt:1800000000,windowDurationMins:300},secondary:{usedPercent:35,windowDurationMins:10080}}})
 assert.equal(q.plan,'plus')
 assert.equal(q.windows[0].reset,1800000000000)
 assert.equal(q.windows[1].reset,null)
 const ag=agyQuota({command:{data:{groups:[{name:'Gemini Models',buckets:[{window:'5h',remaining_fraction:.7}]}]}}},'gemini')
 assert.equal(ag.windows[0].label,'5 小时')
 assert.equal(ag.windows[0].reset,null)
})
test('incomplete CLI quota fields still produce JSON-safe cards',()=>{
 const missing=agyQuota({command:{data:{groups:[{name:'Gemini',buckets:[{remaining_fraction:.4,reset_time:'unknown'}]}]}}},'gemini')
 const overflow=codexQuota({ordinaryUsageAllowed:true,rateLimits:{primary:{usedPercent:20,resetsAt:Number.MAX_VALUE}}})
 for(const quota of [missing,overflow]){
  assert.deepEqual(quota,JSON.parse(JSON.stringify(quota)))
  assert.equal(quota.windows[0].label,'额度')
  assert.equal(quota.windows[0].reset,null)
 }
})
