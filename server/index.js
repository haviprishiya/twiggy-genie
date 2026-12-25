import express from 'express';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import { Commerce, Fault, ProfileSchema, cities, allergens, diets } from './commerce.js';
import { handleMcp, invoke, mcpClient } from './mcp.js';
import { Genie } from './agent.js';

const account=z.object({email:z.string().email().max(254),password:z.string().min(8).max(128),profile:ProfileSchema});
const credentials=account.pick({email:true,password:true});
const bearer=req=>req.get('Authorization')?.match(/^Bearer ([^ ]+)$/i)?.[1];
const dataQuery=q=>Object.fromEntries(Object.entries(q).map(([k,v])=>[k,['price','max_price','budget','rating','min_rating','max_eta','max_delivery_eta','delivery_eta','min_spice','max_spice','limit','dish_limit'].includes(k)?Number(v):['veg','veg_only'].includes(k)?v==='true':['allergens','exclude_allergens'].includes(k)?String(v).split(','):v]));
const asEvent=(res,event,value)=>res.write('event: '+event+'\ndata: '+JSON.stringify(value)+'\n\n');
export function makeApp(commerce=new Commerce()){
 const app=express(),genie=new Genie(commerce);
 app.disable('x-powered-by');app.use(express.json({limit:'64kb'}));
 app.use((req,res,next)=>{res.set('X-Content-Type-Options','nosniff');res.set('Referrer-Policy','no-referrer');if(req.path.startsWith('/api')||req.path==='/mcp')res.set('Cache-Control','no-store');next();});
 const attempts=new Map();
 function limiter(max,windowMs){return(req,res,next)=>{
  const key=req.path+':'+req.ip, now=Date.now();let state=attempts.get(key);
  if(!state||state.until<now){state={until:now+windowMs,count:0};attempts.set(key,state);}
  if(++state.count>max)return res.status(429).json({error:'Too many requests. Try again later.'});
  if(attempts.size>10000)for(const [k,v] of attempts)if(v.until<now)attempts.delete(k);
  next();
 };}
 function auth(req,res,next){try{req.token=bearer(req);req.user=commerce.auth(req.token);next();}catch(e){next(e);}}
 app.get('/api/health',(req,res)=>res.json({status:'ok',mode:process.env.GEMINI_API_KEY?'gemini-enabled':'local',catalogue:3000}));
 app.get('/api/options',(req,res)=>res.json({cities,allergens,diets}));
 app.post('/api/eval/token',limiter(300,60000),(req,res)=>res.json(commerce.evalUser(ProfileSchema.parse(req.body))));
 app.post('/api/auth/signup',limiter(15,60000),(req,res)=>{const a=account.parse(req.body);res.status(201).json(commerce.create(a.email,a.password,a.profile));});
 app.post('/api/auth/login',limiter(20,60000),(req,res)=>{const a=credentials.parse(req.body);res.json(commerce.login(a.email,a.password));});
 app.post('/api/auth/logout',auth,(req,res)=>{commerce.logout(req.token);res.json({ok:true});});
 app.get('/api/profile',auth,(req,res)=>res.json(req.user));
 app.put('/api/profile',auth,(req,res)=>{const merged={...req.user.profile,...req.body};if(req.body.city&&req.body.city!==req.user.profile.city&&req.body.lat===undefined&&req.body.lng===undefined){delete merged.lat;delete merged.lng;}const user=commerce.profile(req.user.id,merged);genie.reset(req.user.id);res.json(user);});
 app.get('/api/restaurants',auth,(req,res)=>res.json(invoke(commerce,req.user.id,'search_restaurants',dataQuery(req.query))));
 app.get('/api/restaurants/:id/menu',auth,(req,res)=>res.json(invoke(commerce,req.user.id,'get_menu',{restaurant_id:req.params.id})));
 app.get('/api/cart',auth,(req,res)=>res.json(invoke(commerce,req.user.id,'view_cart')));
 app.post('/api/cart',auth,(req,res)=>res.json(invoke(commerce,req.user.id,'add_to_cart',req.body)));
 app.post('/api/orders/preview',auth,(req,res)=>res.json(invoke(commerce,req.user.id,'preview_order')));
 app.post('/api/orders',auth,(req,res)=>res.status(201).json(invoke(commerce,req.user.id,'place_order',req.body)));
 app.get('/api/orders',auth,(req,res)=>res.json(commerce.listOrders(req.user.id)));
 app.get('/api/orders/:id',auth,(req,res)=>res.json(invoke(commerce,req.user.id,'track_order',{order_id:req.params.id})));
 app.post('/api/orders/:id/cancel',auth,(req,res)=>res.json(invoke(commerce,req.user.id,'cancel_order',{order_id:req.params.id})));
 app.get('/api/events',auth,(req,res)=>{
  res.set({'Content-Type':'text/event-stream','Connection':'keep-alive','X-Accel-Buffering':'no'});res.flushHeaders();
  let previous='';const tick=()=>{const orders=commerce.listOrders(req.user.id);const snapshot=JSON.stringify(orders);if(snapshot!==previous){asEvent(res,'orders',orders);previous=snapshot;}else res.write(': heartbeat\n\n');};
  tick();const timer=setInterval(tick,3000);res.on('close',()=>clearInterval(timer));
 });
 app.all('/mcp',auth,async(req,res)=>{if(req.method!=='POST')return res.status(405).set('Allow','POST').json({jsonrpc:'2.0',error:{code:-32600,message:'Method not allowed'},id:null});await handleMcp(req,res,commerce,req.user.id);});
 const active=new Set();
 app.post('/api/chat',auth,limiter(90,60000),async(req,res)=>{
  const {message,stream}=z.object({message:z.string().trim().min(1).max(2000),stream:z.boolean().default(true)}).parse(req.body);
  if(active.has(req.user.id))throw new Fault('Wait for the current chat response',409);
  active.add(req.user.id);let client;
  try{
   // Same authenticated remote MCP endpoint used by external clients. The loopback
   // hostname is fixed; we never use client-controlled Host headers for this URL.
   const port=req.socket.localPort;
   client=await mcpClient('http://127.0.0.1:'+port+'/mcp',req.token);
   if(stream){res.set({'Content-Type':'text/event-stream','Connection':'keep-alive','X-Accel-Buffering':'no'});res.flushHeaders();}
   const result=await genie.chat(req.user.id,message,client.call,entry=>{if(stream&&!res.destroyed)asEvent(res,'tool',entry);});
   if(!stream)return res.json(result);
   for(const chunk of result.message.match(/.{1,45}(?:\s|$)|.{1,45}/gs)||[])if(!res.destroyed){asEvent(res,'delta',chunk);await new Promise(r=>setTimeout(r,9));}
   if(!res.destroyed){asEvent(res,'done',result);res.end();}
  }catch(e){if(res.headersSent){if(!res.destroyed){asEvent(res,'error',{error:e.message});res.end();}}else throw e;}
  finally{active.delete(req.user.id);await client?.close().catch(()=>{});}
 });
 const dist=fileURLToPath(new URL('../dist',import.meta.url));
 if(existsSync(dist)){app.use(express.static(dist));app.get(/^(?!\/api|\/mcp).*/,(_req,res)=>res.sendFile(resolve(dist,'index.html')));}
 else app.get('/',(_req,res)=>res.send('Twiggy Genie API is running. Run npm run build for the web app.'));
 app.use((err,req,res,next)=>{
  if(res.headersSent)return next(err);
  const status=err instanceof z.ZodError?400:err.status||500;
  if(status>=500)console.error(err);
  const error=err instanceof z.ZodError?err.issues.map(i=>i.path.join('.')+': '+i.message).join('; '):status>=500?'Internal server error':err.message;
  if(req.path==='/mcp')return res.status(status).json({jsonrpc:'2.0',error:{code:status===401?-32001:-32602,message:error},id:req.body?.id??null});
  res.status(status).json({error});
 });
 return {app,commerce,genie};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const {app}=makeApp();const port=Number(process.env.PORT||3000);
 app.listen(port,'0.0.0.0',()=>console.log('Twiggy Genie on http://localhost:'+port));
}
