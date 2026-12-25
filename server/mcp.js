import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';
import { diets, cities } from './commerce.js';

const diet=z.enum(diets), text=z.string().max(200), money=z.number().nonnegative(), integer=z.number().int().nonnegative();
const Dish=z.object({id:z.string(),restaurant_id:z.string(),name:z.string(),veg_type:z.string(),jain_friendly:z.boolean(),spice_level:z.number(),allergens:z.array(z.string()),price:z.number(),prep_minutes:z.number(),rating:z.number(),delivery_eta:z.number(),distance_km:z.number(),restaurant_name:z.string()});
const Restaurant=z.object({id:z.string(),name:z.string(),city:z.string(),cuisine:z.string(),lat:z.number(),lng:z.number(),rating:z.number(),open_hours:z.string(),is_open:z.boolean(),price_band:z.number()});
const CartItem=Dish.extend({dish_id:z.string(),quantity:z.number(),subtotal:z.number()});
const Cart=z.object({items:z.array(CartItem),total:z.number(),currency:z.literal('INR'),revision:z.number(),default_budget:z.number(),over_default_budget:z.boolean(),delivery_eta:z.number()});
const Order=z.object({id:z.string(),order_id:z.string(),items:z.array(CartItem),total:z.number(),currency:z.literal('INR'),address:z.string(),delivery_eta:z.number(),status:z.enum(['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED']),created_at:z.string(),timeline:z.array(z.string())});
export const tools = {
 search_restaurants:{
  description:'Find open restaurants and eligible dishes in the authenticated user’s city. Results exclude unsafe diet/allergen options. Filter by cuisine, dish query, price per item, rating, spice, or total delivery ETA in minutes.',
  input:z.object({query:text.optional(),dish_name:text.optional(),restaurant_id:text.optional(),restaurant_name:text.optional(),city:z.enum(cities).optional(),cuisine:text.optional(),diet:diet.optional(),veg:z.boolean().optional(),veg_only:z.boolean().optional(),max_price:money.optional(),price:money.optional(),budget:money.optional(),min_rating:z.number().min(0).max(5).optional(),rating:z.number().min(0).max(5).optional(),max_eta:integer.optional(),max_delivery_eta:integer.optional(),delivery_eta:integer.optional(),min_spice:z.number().int().min(1).max(5).optional(),max_spice:z.number().int().min(1).max(5).optional(),exclude_allergens:z.array(text).optional(),allergens:z.array(text).optional(),limit:z.number().int().min(1).max(120).optional(),dish_limit:z.number().int().min(1).max(200).optional()}),
  output:z.object({restaurants:z.array(Restaurant.extend({matching_dishes:z.array(Dish),min_eta:z.number(),min_price:z.number()})),dishes:z.array(Dish),total_matches:z.number()}),
  run:(c,u,a)=>c.search(u,a)
 },
 get_menu:{
  description:'Get the restaurant menu. The eligible flag marks whether a dish is safe and available for this user.',
  input:z.object({restaurant_id:text}),output:z.object({restaurant:Restaurant,dishes:z.array(Dish.extend({eligible:z.boolean()}))}),
  run:(c,u,a)=>c.menu(u,a.restaurant_id)
 },
 add_to_cart:{
  description:'Add a dish by exact dish ID, or set its quantity, remove it, or replace the cart with it. Never bypasses diet, allergen, city or restaurant checks. max_total is an optional hard spending limit.',
  input:z.object({dish_id:text,quantity:z.number().int().min(0).max(50).default(1),mode:z.enum(['add','set','remove','replace']).default('add'),max_total:money.optional(),exclude_allergens:z.array(text).optional()}),
  output:Cart,run:(c,u,a)=>c.add(u,a)
 },
 view_cart:{description:'View this user’s cart, total, and estimated delivery time.',input:z.object({}),output:Cart,run:(c,u)=>c.cart(u)},
 preview_order:{description:'Preview the current cart and receive a single-use five-minute confirmation ID. Show the cart to the human and obtain explicit approval before placing the order. Ask again for totals above INR 2000.',input:z.object({}),output:Cart.extend({confirmation_id:z.string(),expires_at:z.string(),requires_extra_confirmation:z.boolean()}),run:(c,u)=>c.preview(u)},
 place_order:{description:'Place only after the human explicitly confirms the latest preview. Confirmation ID is bound to the user and exact cart revision and is single-use. Above INR 2000 a second explicit confirmation is required.',input:z.object({confirmation_id:text,confirm_high_total:z.boolean().default(false)}),output:Order,run:(c,u,a)=>c.place(u,a)},
 track_order:{description:'Track an order belonging to the authenticated user.',input:z.object({order_id:text}),output:Order,run:(c,u,a)=>c.track(u,a.order_id)},
 cancel_order:{description:'Cancel the user’s order before it is out for delivery.',input:z.object({order_id:text}),output:Order,run:(c,u,a)=>c.cancel(u,a.order_id)}
};
export function invoke(commerce,userId,name,args={}){
 const t=tools[name];if(!t)throw new Error('Unknown tool '+name);
 return t.output.parse(t.run(commerce,userId,t.input.parse(args)));
}
export function makeMcp(commerce,userId){
 const server=new McpServer({name:'twiggy-genie',version:'1.0.0'});
 for(const [name,t] of Object.entries(tools))server.registerTool(name,{description:t.description,inputSchema:t.input,outputSchema:t.output},async args=>{
  try{const out=invoke(commerce,userId,name,args);return {content:[{type:'text',text:JSON.stringify(out)}],structuredContent:out};}
  catch(e){return {isError:true,content:[{type:'text',text:e.message}]};}
 });
 return server;
}
export async function handleMcp(req,res,commerce,userId){
 const server=makeMcp(commerce,userId);
 const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
 res.on('close',()=>{transport.close().catch(()=>{});server.close().catch(()=>{});});
 await server.connect(transport);await transport.handleRequest(req,res,req.body);
}
export async function mcpClient(url,token){
 const client=new Client({name:'genie-web',version:'1.0.0'});
 const transport=new StreamableHTTPClientTransport(new URL(url),{requestInit:{headers:{Authorization:'Bearer '+token}}});
 await client.connect(transport);
 return {call:async(name,args={})=>{const result=await client.callTool({name,arguments:args});if(result.isError)throw new Error(result.content?.[0]?.text||'Tool failed');return result.structuredContent??JSON.parse(result.content[0].text);},client,close:()=>client.close()};
}
