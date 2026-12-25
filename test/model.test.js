import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planWithGemini} from '../server/model.js';

test('retries one transient Gemini 503 before returning the function call',async()=>{
 const previousKey=process.env.GEMINI_API_KEY,previousFetch=globalThis.fetch;let calls=0;
 process.env.GEMINI_API_KEY='test-key';
 globalThis.fetch=async()=>{
  calls++;
  if(calls===1)return new Response(null,{status:503});
  return new Response(JSON.stringify({candidates:[{content:{parts:[{functionCall:{args:{query:'paneer biryani'}}}]}}]}),{status:200,headers:{'Content-Type':'application/json'}});
 };
 try{
  const result=await planWithGemini('Find paneer biryani',{diet:'veg',allergens:[],city:'Mumbai',budget:500},{});
  assert.equal(calls,2);
  assert.equal(result.plan.query,'paneer biryani');
 }finally{
  globalThis.fetch=previousFetch;
  if(previousKey===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=previousKey;
 }
});

test('does not retry non-transient Gemini errors',async()=>{
 const previousKey=process.env.GEMINI_API_KEY,previousFetch=globalThis.fetch;let calls=0;
 process.env.GEMINI_API_KEY='test-key';
 globalThis.fetch=async()=>{calls++;return new Response(null,{status:404});};
 try{
  await assert.rejects(()=>planWithGemini('Find paneer biryani',{diet:'veg',allergens:[],city:'Mumbai',budget:500},{}),/Gemini HTTP 404/);
  assert.equal(calls,1);
 }finally{
  globalThis.fetch=previousFetch;
  if(previousKey===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=previousKey;
 }
});
