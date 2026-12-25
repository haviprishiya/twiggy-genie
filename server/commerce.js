import { readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes, scryptSync, timingSafeEqual, createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';

export const restaurants = JSON.parse(readFileSync(new URL('../data/restaurants.json', import.meta.url)));
export const dishes = JSON.parse(readFileSync(new URL('../data/dishes.json', import.meta.url)));
export const restaurantById = new Map(restaurants.map(r => [r.id,r]));
export const dishById = new Map(dishes.map(d => [d.id,d]));
export const cities = ['Bengaluru','Mumbai','Delhi','Hyderabad','Chennai','Pune'];
export const allergens = ['peanut','tree_nut','dairy','gluten','soy','egg','shellfish'];
export const diets = ['veg','jain','eggetarian','nonveg'];
const centers = {Bengaluru:[12.9716,77.5946],Mumbai:[19.076,72.8777],Delhi:[28.6139,77.209],Hyderabad:[17.385,78.4867],Chennai:[13.0827,80.2707],Pune:[18.5204,73.8567]};
export class Fault extends Error { constructor(message,status=400){super(message);this.status=status;} }
const norm = s => String(s).toLowerCase().trim().replace(/[- ]+/g,'_');
export function normalizeAllergen(a){
 const n=norm(a); return ({peanuts:'peanut',groundnut:'peanut',groundnuts:'peanut',milk:'dairy',lactose:'dairy',nuts:'tree_nut',tree_nuts:'tree_nut',eggs:'egg',prawns:'shellfish',shrimp:'shellfish',wheat:'gluten',soya:'soy'})[n]||n;
}
export const ProfileSchema = z.object({
 diet:z.enum(diets).default('veg'), allergens:z.array(z.string()).max(20).default([]),
 city:z.enum(cities).default('Bengaluru'), budget:z.number().int().positive().max(100000).default(500),
 address:z.string().min(1).max(300).optional(),
 lat:z.number().min(-90).max(90).optional(), lng:z.number().min(-180).max(180).optional()
});
export function normalizeProfile(input){
 const p=ProfileSchema.parse(input);
 const a=[...new Set(p.allergens.map(normalizeAllergen))];
 if(a.some(x=>!allergens.includes(x))) throw new Fault('Unknown allergen. Choose a supported allergen: '+allergens.join(', '));
 if((p.lat===undefined)!==(p.lng===undefined))throw new Fault('Provide both latitude and longitude.');
 return {...p,allergens:a,address:p.address||p.city+' city centre (estimated)',lat:p.lat??centers[p.city][0],lng:p.lng??centers[p.city][1]};
}
// Descriptions are untrusted. Deliberately omit them from every tool and LLM input.
export function safeRestaurant(r){const {description,...safe}=r;return safe;}
export function dishAllergens(d){
 const a=new Set(d.allergens.map(normalizeAllergen)); const n=d.name.toLowerCase();
 if(/peanut|groundnut/.test(n))a.add('peanut');
 if(/paneer|butter|custard|rasmalai|dal makhani/.test(n))a.add('dairy');
 if(/egg/.test(n)||d.veg_type==='egg')a.add('egg');
 if(/prawn|crab|shrimp|shellfish/.test(n))a.add('shellfish');
 if(/paratha|bhature|noodles|vada pav|pav bhaji|kathi roll|brownie/.test(n))a.add('gluten');
 return [...a];
}
const rad=x=>x*Math.PI/180;
export function eta(d,p){
 const r=restaurantById.get(d.restaurant_id); const a=rad(p.lat),b=rad(r.lat),dl=rad(r.lng-p.lng);
 const h=Math.sin((b-a)/2)**2+Math.cos(a)*Math.cos(b)*Math.sin(dl/2)**2;
 const distance=6371*2*Math.asin(Math.sqrt(Math.min(1,h)));
 return {distance_km:Math.round(distance*10)/10,delivery_eta:d.prep_minutes+Math.ceil(distance*1.2/24*60)};
}
export function dietOK(d,diet){
 const nonveg=/chicken|mutton|prawn|crab|fish|rogan josh/.test(d.name.toLowerCase());
 const egg=/\begg\b/i.test(d.name)||d.veg_type==='egg';
 if(diet==='nonveg')return true;
 if(diet==='eggetarian')return !nonveg&&['veg','egg'].includes(d.veg_type);
 return !nonveg&&!egg&&d.veg_type==='veg'&&(diet!=='jain'||d.jain_friendly);
}
export function safeDish(d,p,extra=[]){
 return dietOK(d,p.diet)&&![...p.allergens,...extra.map(normalizeAllergen)].some(a=>dishAllergens(d).includes(a));
}
export function detail(d,p){return {...d,allergens:dishAllergens(d),...eta(d,p),restaurant_name:restaurantById.get(d.restaurant_id).name};}
const hash=s=>createHash('sha256').update(s).digest('hex');
const secret=()=>randomBytes(32).toString('base64url');
const statuses=['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED'];
export class Commerce {
 constructor(path=process.env.DB_PATH||'./data/runtime/twiggy.sqlite'){
  if(path!==':memory:')mkdirSync(dirname(path),{recursive:true});
  this.db=new DatabaseSync(path);
  this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
   CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,password TEXT NOT NULL,profile TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS carts(user_id TEXT PRIMARY KEY REFERENCES users(id),items TEXT NOT NULL,revision INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS previews(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),revision INTEGER NOT NULL,expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0,high_checked INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),data TEXT NOT NULL,created INTEGER NOT NULL,cancelled INTEGER NOT NULL DEFAULT 0);`);
 }
 user(id){const r=this.db.prepare('SELECT * FROM users WHERE id=?').get(id);if(!r)throw new Fault('User not found',401);return {id:r.id,email:r.email,profile:JSON.parse(r.profile)};}
 token(id){const t=secret();this.db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash(t),id,Date.now()+7*86400000);return t;}
 create(email,password,profile){
  const p=normalizeProfile(profile),id=randomUUID(),salt=secret();
  const pass=salt+':'+scryptSync(password,salt,64).toString('hex');
  try{this.db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(id,email.toLowerCase(),pass,JSON.stringify(p));}catch(e){if(String(e).includes('UNIQUE'))throw new Fault('Email already registered',409);throw e;}
  return {token:this.token(id),user:this.user(id)};
 }
 evalUser(profile){return this.create('eval-'+randomUUID()+'@twiggy.invalid',secret(),profile);}
 login(email,password){
  const r=this.db.prepare('SELECT * FROM users WHERE email=?').get(email.toLowerCase());
  if(!r)throw new Fault('Invalid email or password',401);
  const [salt,expected]=r.password.split(':');
  if(!timingSafeEqual(Buffer.from(expected,'hex'),scryptSync(password,salt,64)))throw new Fault('Invalid email or password',401);
  return {token:this.token(r.id),user:this.user(r.id)};
 }
 auth(token){if(!token)throw new Fault('Bearer token required',401);
  const s=this.db.prepare('SELECT * FROM sessions WHERE token_hash=? AND expires>?').get(hash(token),Date.now());
  if(!s)throw new Fault('Invalid or expired token',401);return this.user(s.user_id);}
 logout(token){this.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash(token));}
 profile(id,input){const p=normalizeProfile(input);this.db.prepare('UPDATE users SET profile=? WHERE id=?').run(JSON.stringify(p),id);this.writeCart(id,[]);return this.user(id);}
 rawCart(id){const r=this.db.prepare('SELECT * FROM carts WHERE user_id=?').get(id);return r?{items:JSON.parse(r.items),revision:r.revision}:{items:[],revision:0};}
 writeCart(id,items){this.db.prepare('INSERT INTO carts VALUES(?,?,1) ON CONFLICT(user_id) DO UPDATE SET items=excluded.items,revision=carts.revision+1').run(id,JSON.stringify(items));}
 search(id,f={}){
  const p=this.user(id).profile;
  const price=f.max_price??f.price??f.budget??Infinity, maxEta=f.max_eta??f.max_delivery_eta??f.delivery_eta??Infinity;
  const city=f.city||p.city; if(city!==p.city)throw new Fault('Search must match delivery city. Change profile first.');
  const query=(f.query||f.dish_name||'').toLowerCase(), rest=(f.restaurant_name||'').toLowerCase();
  const extra=f.allergens||f.exclude_allergens||[];
  const matches=[];
  for(const d of dishes){
   const r=restaurantById.get(d.restaurant_id);
   if(r.city!==city||!r.is_open||(f.restaurant_id&&r.id!==f.restaurant_id)||(rest&&!r.name.toLowerCase().includes(rest))||(f.cuisine&&r.cuisine.toLowerCase()!==f.cuisine.toLowerCase())||(query&&!d.name.toLowerCase().includes(query)&&!r.name.toLowerCase().includes(query)))continue;
   if(!safeDish(d,p,extra)||(f.diet&&!dietOK(d,f.diet))||((f.veg===true||f.veg_only===true)&&!dietOK(d,'veg'))||d.price>price||r.rating<(f.min_rating??f.rating??0)||d.spice_level<(f.min_spice??1)||d.spice_level>(f.max_spice??5)||eta(d,p).delivery_eta>maxEta)continue;
   matches.push(detail(d,p));
  }
  matches.sort((a,b)=>b.rating-a.rating||a.delivery_eta-b.delivery_eta||a.price-b.price||a.id.localeCompare(b.id));
  const grouped=new Map();
  for(const d of matches){let g=grouped.get(d.restaurant_id);if(!g){g={...safeRestaurant(restaurantById.get(d.restaurant_id)),matching_dishes:[],min_eta:d.delivery_eta,min_price:d.price};grouped.set(d.restaurant_id,g);}
   if(g.matching_dishes.length<6)g.matching_dishes.push(d);g.min_eta=Math.min(g.min_eta,d.delivery_eta);g.min_price=Math.min(g.min_price,d.price);}
  return {restaurants:[...grouped.values()].slice(0,f.limit??20),dishes:matches.slice(0,f.dish_limit??60),total_matches:matches.length};
 }
 menu(id,rid){const p=this.user(id).profile,r=restaurantById.get(rid);if(!r)throw new Fault('Restaurant not found',404);
  return {restaurant:safeRestaurant(r),dishes:dishes.filter(d=>d.restaurant_id===rid).map(d=>({...detail(d,p),eligible:r.is_open&&r.city===p.city&&safeDish(d,p)}))};}
 validateDish(id,d,extra=[]){const p=this.user(id).profile,r=restaurantById.get(d.restaurant_id);if(!r.is_open)throw new Fault('Restaurant is closed');if(r.city!==p.city)throw new Fault('Restaurant is outside your delivery city');
  if(!safeDish(d,p,extra))throw new Fault('Dish conflicts with dietary or allergen restrictions');return p;}
 cart(id){const p=this.user(id).profile,raw=this.rawCart(id);const items=raw.items.map(i=>({...detail(dishById.get(i.dish_id),p),dish_id:i.dish_id,quantity:i.quantity,subtotal:dishById.get(i.dish_id).price*i.quantity}));const total=items.reduce((s,i)=>s+i.subtotal,0);
  return {items,total,currency:'INR',revision:raw.revision,default_budget:p.budget,over_default_budget:total>p.budget,delivery_eta:Math.max(0,...items.map(i=>i.delivery_eta))};}
 add(id,{dish_id,quantity=1,mode='add',max_total,exclude_allergens=[]}){
  const d=dishById.get(dish_id);if(!d)throw new Fault('Unknown dish',404);
  if(!Number.isInteger(quantity)||quantity<0||quantity>50)throw new Fault('Quantity must be an integer from 0 to 50');
  if(mode!=='remove'&&quantity>0)this.validateDish(id,d,exclude_allergens);
  const {items}=this.rawCart(id);const next=mode==='replace'?[]:items.map(i=>({...i}));
  let row=next.find(i=>i.dish_id===dish_id);const n=mode==='remove'?0:mode==='set'||mode==='replace'?quantity:(row?.quantity||0)+quantity;
  if(n>50)throw new Fault('Maximum quantity is 50');
  if(row)row.quantity=n;else if(n>0)next.push({dish_id,quantity:n});
  const clean=next.filter(x=>x.quantity>0);
  for(const i of clean)this.validateDish(id,dishById.get(i.dish_id),exclude_allergens);
  const total=clean.reduce((s,i)=>s+dishById.get(i.dish_id).price*i.quantity,0);
  if(max_total!==undefined&&total>max_total)throw new Fault('Cart would exceed requested budget');
  this.writeCart(id,clean);return this.cart(id);
 }
 preview(id){const c=this.cart(id);if(!c.items.length)throw new Fault('Cart is empty');for(const i of c.items)this.validateDish(id,dishById.get(i.dish_id));
  const confirmation_id=secret(),expires=Date.now()+5*60000;
  this.db.prepare('INSERT INTO previews(id,user_id,revision,expires) VALUES(?,?,?,?)').run(confirmation_id,id,c.revision,expires);
  return {...c,confirmation_id,expires_at:new Date(expires).toISOString(),requires_extra_confirmation:c.total>2000};}
 place(id,{confirmation_id,confirm_high_total=false}){
  const c=this.cart(id);const pr=this.db.prepare('SELECT * FROM previews WHERE id=? AND user_id=?').get(confirmation_id,id);
  if(!pr||pr.used||pr.expires<=Date.now()||pr.revision!==c.revision||!c.items.length)throw new Fault('Invalid, expired or stale confirmation. Preview again.',409);
  for(const i of c.items)this.validateDish(id,dishById.get(i.dish_id));
  if(c.total>2000&&(!pr.high_checked||!confirm_high_total)){
   this.db.prepare('UPDATE previews SET high_checked=1 WHERE id=?').run(confirmation_id);
   throw new Fault('Order exceeds ₹2,000. Ask the user again, then call with confirm_high_total=true.',409);
  }
  const order={id:'ORD-'+randomUUID().slice(0,8),items:c.items,total:c.total,currency:'INR',address:this.user(id).profile.address,delivery_eta:c.delivery_eta};
  this.db.exec('BEGIN IMMEDIATE');
  try{this.db.prepare('UPDATE previews SET used=1 WHERE id=?').run(confirmation_id);
   this.db.prepare('INSERT INTO orders(id,user_id,data,created) VALUES(?,?,?,?)').run(order.id,id,JSON.stringify(order),Date.now());this.writeCart(id,[]);this.db.exec('COMMIT');
  }catch(e){this.db.exec('ROLLBACK');throw e;}
  return this.track(id,order.id);
 }
 track(id,oid){const r=this.db.prepare('SELECT * FROM orders WHERE id=? AND user_id=?').get(oid,id);if(!r)throw new Fault('Order not found',404);
  const step=Math.min(4,Math.floor(Math.max(0,Date.now()-r.created)/10000));return {...JSON.parse(r.data),order_id:r.id,status:r.cancelled?'CANCELLED':statuses[step],created_at:new Date(r.created).toISOString(),timeline:statuses.slice(0,step+1)};}
 listOrders(id){return this.db.prepare('SELECT id FROM orders WHERE user_id=? ORDER BY created DESC').all(id).map(r=>this.track(id,r.id));}
 cancel(id,oid){const o=this.track(id,oid);if(!['PLACED','ACCEPTED','PREPARING'].includes(o.status))throw new Fault('Order cannot be cancelled at this stage',409);this.db.prepare('UPDATE orders SET cancelled=1 WHERE id=? AND user_id=?').run(oid,id);return this.track(id,oid);}
}
