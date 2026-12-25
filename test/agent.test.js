import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Commerce} from '../server/commerce.js';
import {Genie} from '../server/agent.js';

test('preserves explicit constraints and rejects generic conflicting Gemini intent',async()=>{
 const previousKey=process.env.GEMINI_API_KEY,previousFetch=globalThis.fetch;
 process.env.GEMINI_API_KEY='test-key';
 globalThis.fetch=async()=>new Response(JSON.stringify({
  candidates:[{content:{parts:[{functionCall:{args:{
   query:'spicy vegetarian',min_spice:4,max_spice:3
  }}}]}}],
  usageMetadata:{promptTokenCount:1}
 }),{status:200,headers:{'Content-Type':'application/json'}});
 const commerce=new Commerce(':memory:');
 const {user}=commerce.evalUser({diet:'veg',allergens:['peanut'],city:'Bengaluru',budget:500});
 const calls=[];
 try{
  const genie=new Genie(commerce);
  const result=await genie.chat(user.id,'Find spicy vegetarian food under ₹300',async(name,args)=>{
   calls.push({name,args});
   if(name==='view_cart')return commerce.cart(user.id);
   if(name==='search_restaurants')return {restaurants:[],dishes:[],total_matches:0};
   throw new Error('Unexpected MCP tool '+name);
  });
  const search=calls.find(entry=>entry.name==='search_restaurants');
  assert.equal(result.mode,'gemini');
  assert.equal(search.args.query,undefined);
  assert.equal(search.args.diet,'veg');
  assert.equal(search.args.max_price,300);
  assert.equal(search.args.min_spice,4);
  assert.equal(search.args.max_spice,undefined);
 }finally{
  commerce.db.close();
  globalThis.fetch=previousFetch;
  if(previousKey===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=previousKey;
 }
});
