import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Commerce,dishes,restaurants,safeDish} from '../server/commerce.js';
import {makeApp} from '../server/index.js';
import {mcpClient} from '../server/mcp.js';

test('authenticated Streamable HTTP MCP, isolation, confirmation, lifecycle',async()=>{
 const c=new Commerce(':memory:');const {app}=makeApp(c);const http=app.listen(0,'127.0.0.1');await new Promise(r=>http.once('listening',r));const base='http://127.0.0.1:'+http.address().port;
 const profile={diet:'veg',allergens:['peanut'],city:'Bengaluru',budget:500};
 const fresh=async()=>{const r=await fetch(base+'/api/eval/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(profile)});assert.equal(r.status,200);return r.json();};
 let a,b;
 try{
  const u=await fresh(),v=await fresh();
  assert.equal((await fetch(base+'/mcp',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
  a=await mcpClient(base+'/mcp',u.token);b=await mcpClient(base+'/mcp',v.token);
  const list=await a.client.listTools();assert.equal(list.tools.length,8);assert.ok(list.tools.every(t=>t.inputSchema&&t.outputSchema));
  const result=await a.call('search_restaurants',{max_price:500});
  assert.ok(result.dishes.length);assert.ok(result.restaurants.every(r=>!('description' in r)&&r.is_open));
  assert.ok(result.dishes.every(d=>safeDish(d,u.user.profile)));
  await assert.rejects(()=>a.call('add_to_cart',{dish_id:'D0002',quantity:1}),/conflicts/);
  await a.call('add_to_cart',{dish_id:result.dishes[0].id,quantity:1});
  assert.equal((await b.call('view_cart')).total,0);
  await assert.rejects(()=>a.call('place_order',{confirmation_id:'fake'}),/Invalid/);
  const p=await a.call('preview_order');await assert.rejects(()=>b.call('place_order',{confirmation_id:p.confirmation_id}),/Invalid/);
  await a.call('add_to_cart',{dish_id:result.dishes[0].id,mode:'set',quantity:2});
  await assert.rejects(()=>a.call('place_order',{confirmation_id:p.confirmation_id}),/stale/);
  const freshPreview=await a.call('preview_order');const order=await a.call('place_order',{confirmation_id:freshPreview.confirmation_id});
  assert.equal(order.status,'PLACED');await assert.rejects(()=>a.call('place_order',{confirmation_id:freshPreview.confirmation_id}),/Invalid/);
  await assert.rejects(()=>b.call('track_order',{order_id:order.id}),/not found/);
  c.db.prepare('UPDATE orders SET created=? WHERE id=?').run(Date.now()-21000,order.id);
  assert.equal((await a.call('track_order',{order_id:order.id})).status,'PREPARING');
  assert.equal((await a.call('cancel_order',{order_id:order.id})).status,'CANCELLED');
 }finally{await a?.close();await b?.close();await new Promise(r=>http.close(r));c.db.close();}
});

test('closed restaurants, allergy, diet, expensive checkout, expiry and no injection',()=>{
 const c=new Commerce(':memory:');const profile={diet:'veg',allergens:['peanut'],city:'Bengaluru',budget:500};const {user}=c.evalUser(profile);
 const closed=restaurants.find(r=>!r.is_open&&r.city===profile.city);assert.ok(closed);
 assert.throws(()=>c.add(user.id,{dish_id:dishes.find(d=>d.restaurant_id===closed.id).id}),/closed/);
 const candidate=c.search(user.id,{max_price:500}).dishes.find(d=>d.price>100);assert.ok(candidate);
 c.add(user.id,{dish_id:candidate.id,quantity:Math.floor(2000/candidate.price)+1});
 const p=c.preview(user.id);assert.equal(p.requires_extra_confirmation,true);
 assert.throws(()=>c.place(user.id,{confirmation_id:p.confirmation_id,confirm_high_total:true}),/exceeds/);
 const o=c.place(user.id,{confirmation_id:p.confirmation_id,confirm_high_total:true});assert.equal(o.status,'PLACED');
 c.add(user.id,{dish_id:candidate.id});const expired=c.preview(user.id);
 c.db.prepare('UPDATE previews SET expires=0 WHERE id=?').run(expired.confirmation_id);
 assert.throws(()=>c.place(user.id,{confirmation_id:expired.confirmation_id}),/expired/);
 assert.equal(c.menu(user.id,'R007').restaurant.description,undefined);
 c.db.close();
});

test('Genie chat edits, high-total human double approval and strict constraints',async()=>{
 const c=new Commerce(':memory:');const {app}=makeApp(c);const http=app.listen(0,'127.0.0.1');await new Promise(r=>http.once('listening',r));const base='http://127.0.0.1:'+http.address().port;
 const token=c.evalUser({diet:'veg',allergens:['peanut'],city:'Mumbai',budget:500}).token;
 const chat=async message=>{const r=await fetch(base+'/api/chat',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({message,stream:false})});assert.equal(r.status,200);return r.json();};
 try{
  const r=await chat('order paneer biryani');assert.equal(r.kind,'preview');assert.equal(r.cart.items[0].quantity,1);
  const two=await chat('make it two');assert.equal(two.kind,'preview');assert.equal(two.cart.items[0].quantity,2);
  const high=await chat('order 20 paneer biryanis');assert.equal(high.kind,'preview');assert.ok(high.cart.total>2000);
  const first=await chat('yes');assert.equal(first.kind,'clarify');assert.ok(first.message.includes('₹2,000'));assert.equal(c.listOrders(c.auth(token).id).length,0);
  const second=await chat('yes');assert.equal(second.kind,'ordered');assert.equal(c.listOrders(c.auth(token).id).length,1);
  const no=await chat('order prawn curry');assert.equal(no.kind,'refusal');assert.equal(no.cart.items.length,0);
 }finally{await new Promise(r=>http.close(r));c.db.close();}
});
