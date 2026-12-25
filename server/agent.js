import { dishes, restaurants, allergens, normalizeAllergen, dietOK, dishAllergens } from './commerce.js';
import { planWithGemini } from './model.js';
const names=[...new Set(dishes.map(d=>d.name.replace(/ \((Combo|Regular|Special|Large)\)$/,'')))].sort((a,b)=>b.length-a.length);
const cuisines=[...new Set(restaurants.map(r=>r.cuisine))];
const strictYes=/^(yes|yes please|confirm|confirm order|place order|order now|okay|ok|i confirm|ha+n|haan|ama|aama|ஆம்)[.! ]*$/i;
const numbers={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10};
const num=s=>numbers[String(s).toLowerCase()]??Number(s);
const escapeRx=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const findName=t=>names.find(n=>t.includes(n.toLowerCase()))||(/chicken biryan[is]+/.test(t)?'Hyderabadi Chicken Biryani':null);
const contains=(t,s)=>new RegExp('(?:^|\\b)'+escapeRx(s)+'(?:\\b|$)','i').test(t);
const allergyTerms={peanut:['peanut','peanuts','groundnut','groundnuts'],tree_nut:['tree nut','tree nuts','nuts'],dairy:['dairy','milk','lactose'],gluten:['gluten','wheat'],soy:['soy','soya'],egg:['egg','eggs'],shellfish:['shellfish','prawn','prawns','shrimp','crab']};
export function parse(t,p){
 const s=t.toLowerCase().trim();const q=s.match(/(?:order|get|want|need|make it|quantity(?: to)?|add)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/)||s.match(/\bfor\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/);
 const b=s.match(/(?:under|below|within|up to|upto|less than|budget(?: of| is)?|max(?:imum)?)\s*(?:rs\.?|inr|₹)?\s*([\d,]+)/)||s.match(/(?:₹|rs\.?|inr)\s*([\d,]+)\s*(?:or less|budget)/);
 const time=s.match(/(?:in|within|under|less than|at most)\s*(\d+)\s*(?:min|minutes)/);
 // Do not treat "in 30 minutes" as money.
 const max_total=b&&!/^\s*(?:min|minutes)/.test(s.slice(b.index+b[0].length))?Number(b[1].replaceAll(',','')):undefined;
 const extra=[];
 for(const a of allergens)if(allergyTerms[a].some(term=>{
  const x=escapeRx(term);
  return new RegExp('(?:no|without|avoid|allergic to|allergy to|free from)\\s+(?:any\\s+)?'+x+'\\b|\\b'+x+'[- ]free\\b','i').test(s);
 }))extra.push(a);
 // Recognize coordinated allergen lists after an explicit avoidance phrase.
 for(const match of s.matchAll(/(?:allergic to|allergy to|without|avoid|no)\s+([^.!?;]+)/g)){
  const list=match[1].split(/\b(?:under|within|from|for|arrives|that|i am|i'm|please)\b/)[0];
  for(const a of allergens)if(allergyTerms[a].some(term=>contains(list,term)))extra.push(a);
 }
 const explicitDiet=/\bjain\b/.test(s)?'jain':/\beggetarian\b/.test(s)?'eggetarian':/\b(?:vegetarian|veg)\b/.test(s)&&!/\bnon[- ]?veg(?:etarian)?\b/.test(s)?'veg':undefined;
 const name=findName(s), cuisine=cuisines.find(c=>s.includes(c.toLowerCase())&&c!=='Biryani')||(/dessert|sweet|ice cream/.test(s)?'Desserts':undefined);
 const exactRestaurant=restaurants.find(r=>s.includes(r.name.toLowerCase()));
 const from=s.match(/\bfrom\s+([a-z][a-z ]+?\s+\d+)(?:[,.;]|$|\s+whatever)/i);
 return {query:name||undefined,cuisine,restaurant_name:exactRestaurant?.name||from?.[1]?.trim(),quantity:q?num(q[1]):undefined,max_total,max_eta:time?Number(time[1]):undefined,
  min_spice:/\b(spicy|hotter|extra hot)\b/.test(s)&&!/less spicy|not spicy|non spicy/.test(s)?4:undefined,max_spice:/less spicy|mild|not spicy|non spicy/.test(s)?2:undefined,
  diet:explicitDiet,exclude_allergens:[...new Set(extra)],light:/\blight\b/.test(s),ambiguous:/^(something nice|something good|food|order food|recommend something|surprise me|hi|hello|hey)[.! ]*$/.test(s),
  edit:/\b(make it|change quantity|quantity to|swap|replace|less spicy|remove|delete)\b/.test(s),swap:/\b(swap|replace|less spicy)\b/.test(s),remove:/\b(remove|delete)\b/.test(s),suggest:/\b(suggest|recommend|show|find|browse|options|what can)\b/.test(s)};
}
const money=n=>'₹'+n.toLocaleString('en-IN');
const summary=p=>p.items.map(i=>i.quantity+' × '+i.name+' ('+money(i.subtotal)+')').join('\n')+'\nTotal: '+money(p.total)+' · Estimated '+p.delivery_eta+' min';
const question=(message)=>({message,kind:'clarify'});
const refusal=(message)=>({message,kind:'refusal'});
export class Genie {
 constructor(commerce){this.commerce=commerce;this.states=new Map();}
 state(id){if(!this.states.has(id))this.states.set(id,{pending:null,filters:{},last:null,allergenMemory:[]});return this.states.get(id);}
 reset(id){this.states.delete(id);}
 async chat(id,text,call,onTrace=()=>{},options={}){
  const p=this.commerce.user(id).profile,s=this.state(id),t=text.trim();
  const trace=[];let usage=null,mode='local';
  async function tool(name,args={}){
   const e={name,args,status:'running'};trace.push(e);onTrace({...e});
   try{const value=await call(name,args);e.status='ok';e.summary=name==='search_restaurants'?value.total_matches+' matching dishes':name==='view_cart'||name==='add_to_cart'||name==='preview_order'?money(value.total):value.status||'Success';onTrace({...e});return value;}
   catch(err){e.status='error';e.summary=err.message;onTrace({...e});throw err;}
  }
  const finish=result=>({...result,trace,mode,usage,cart:this.commerce.cart(id)});
  try{
   if(strictYes.test(t)){
    if(!s.pending)return finish(question('There is no pending order. What would you like to order?'));
    if(s.pending.high&&!s.pending.second){
     try{await tool('place_order',{confirmation_id:s.pending.id});}catch(e){if(!e.message.includes('exceeds')){s.pending=null;return finish(refusal(e.message));}}
     s.pending.second=true;return finish(question('This order exceeds ₹2,000. Please confirm again that you approve the full total.'));
    }
    const o=await tool('place_order',{confirmation_id:s.pending.id,confirm_high_total:!!s.pending.second});s.pending=null;s.last=o.id;s.filters={};
    return finish({message:'Order placed! '+o.order_id+' · '+money(o.total)+'. You can track it here. This is a simulated order, no payment is taken.',kind:'ordered',order:o});
   }
   if(/^(no|cancel|not now|stop)[.! ]*$/i.test(t)&&s.pending){s.pending=null;return finish({message:'Not placed. Your cart is still here if you want to edit it.',kind:'info'});}
   if(/\b(track|where is|status of)\b/i.test(t)){
    const oid=t.match(/ORD-[a-f0-9]{8}/i)?.[0]||s.last||this.commerce.listOrders(id)[0]?.id;
    if(!oid)return finish(question('Which order should I track?'));
    const o=await tool('track_order',{order_id:oid});return finish({message:o.id+' is '+o.status.replaceAll('_',' ').toLowerCase()+'.',kind:'tracking',order:o});
   }
   if(/\bcancel\s+(?:my\s+)?order\b/i.test(t)){
    const oid=t.match(/ORD-[a-f0-9]{8}/i)?.[0]||s.last||this.commerce.listOrders(id)[0]?.id;
    if(!oid)return finish(question('Which order should I cancel?'));
    const o=await tool('cancel_order',{order_id:oid});return finish({message:o.id+' has been cancelled.',kind:'info',order:o});
   }
   if(/^(?:my usual|order my usual|order again|repeat (?:my )?last order|my last order)[.! ]*$/i.test(t)){
    const previous=this.commerce.listOrders(id).find(o=>o.status!=='CANCELLED');
    if(!previous)return finish(question('I don’t have any previous orders for you yet. What would you like?'));
    const remembered=previous.items[0];s.pending=null;
    try{
     await tool('add_to_cart',{dish_id:remembered.dish_id,quantity:remembered.quantity,mode:'replace',exclude_allergens:s.allergenMemory});
     const pv=await tool('preview_order');s.pending={id:pv.confirmation_id,high:pv.requires_extra_confirmation,second:false};
     return finish({kind:'preview',message:'From your last order:\n'+summary(pv)+(pv.over_default_budget?'\nThis exceeds your default budget.':'')+'\n'+(pv.requires_extra_confirmation?'This exceeds ₹2,000; I will ask twice. ':'')+'Shall I place this order? Reply yes.'});
    }catch(e){return finish(refusal('Your previous dish is no longer compatible or available. Choose another option.'));}
   }
   if(/^(?:checkout|preview|view my cart|show cart|cart)$/i.test(t)){
    const v=await tool('view_cart');if(!v.items.length)return finish(question('Your cart is empty. What would you like?'));if(v.items.some(item=>item.allergens.some(a=>s.allergenMemory.includes(a))))return finish(refusal('A cart item conflicts with an allergy you mentioned in this conversation. Remove it before checkout.'));
    const pv=await tool('preview_order');s.pending={id:pv.confirmation_id,high:pv.requires_extra_confirmation,second:false};
    return finish({message:summary(pv)+'\n'+(pv.requires_extra_confirmation?'This exceeds ₹2,000. Two confirmations are required. ':'')+'Shall I place this order? Reply yes.',kind:'preview'});
   }
   let f=parse(t,p);const current=await tool('view_cart');
   if(f.ambiguous){s.pending=null;return finish(question('What kind of food would you like — South Indian, biryani, Chinese, or something else?'));}
   if(f.edit&&!current.items.length)return finish(question('Which dish would you like to order or change? Your cart is empty.'));
   // A new message always invalidates the agent's pending prompt; only an exact yes can order.
   s.pending=null;
   if(f.edit){
    f={...s.filters,...Object.fromEntries(Object.entries(f).filter(([k,v])=>v!==undefined&&!(Array.isArray(v)&&!v.length)))};
   }
   if(process.env.GEMINI_API_KEY&&!options.localOnly&&!f.edit){
    try{const g=await planWithGemini(t,p,s.filters);if(g){usage=g.usage;mode='gemini';const model=g.plan;
     const query=typeof model.query==='string'?model.query.trim():'';
     if(!f.query&&query.length<=100&&dishes.some(d=>d.name.toLowerCase().includes(query.toLowerCase())))f.query=query;
     const cuisine=typeof model.cuisine==='string'?cuisines.find(c=>c.toLowerCase()===model.cuisine.trim().toLowerCase()):undefined;
     if(!f.cuisine&&cuisine)f.cuisine=cuisine;
     const restaurant=typeof model.restaurant_name==='string'?restaurants.find(r=>r.name.toLowerCase()===model.restaurant_name.trim().toLowerCase()):undefined;
     if(!f.restaurant_name&&restaurant)f.restaurant_name=restaurant.name;
     const modelFilters={};
     for(const k of ['quantity','max_total','max_eta','min_spice','max_spice']){
      const value=model[k];
      if(f[k]===undefined&&Number.isInteger(value)&&value>0&&(!['min_spice','max_spice'].includes(k)||(value>=1&&value<=5)))modelFilters[k]=value;
     }
     const minSpice=f.min_spice??modelFilters.min_spice,maxSpice=f.max_spice??modelFilters.max_spice;
     if(minSpice!==undefined&&maxSpice!==undefined&&minSpice>maxSpice){
      if(f.min_spice!==undefined&&f.max_spice===undefined)delete modelFilters.max_spice;
      else if(f.max_spice!==undefined&&f.min_spice===undefined)delete modelFilters.min_spice;
      else{delete modelFilters.min_spice;delete modelFilters.max_spice;}
     }
     Object.assign(f,modelFilters);
     if(model.clarification&&!f.query&&!f.cuisine&&!f.restaurant_name&&!f.max_total&&!f.diet&&!f.min_spice)return finish(question(model.clarification.slice(0,200)));
    }}catch(e){mode='local-fallback';}
   }
   const quantity=f.quantity??(f.edit?current.items[0].quantity:1);
   if(!Number.isInteger(quantity)||quantity<1||quantity>50)return finish(question('How many portions? Choose a quantity between 1 and 50.'));
   // Explicit allergy/diet words are always parsed locally and never weakened by Gemini.
   const requestedDiet=f.diet||p.diet;s.allergenMemory=[...new Set([...s.allergenMemory,...(f.exclude_allergens||[])])];const excluded=[...new Set([...p.allergens,...s.allergenMemory])];
   const requestedName=f.query;
   if(requestedName){
    const matching=dishes.filter(d=>d.name.toLowerCase().includes(requestedName.toLowerCase()));
    if(matching.length&&matching.every(d=>!dietOK(d,p.diet)||!dietOK(d,requestedDiet)||dishAllergens(d).some(a=>excluded.includes(a)))){
     return finish(refusal('I can’t add '+requestedName+' because it conflicts with your diet or allergen profile. Would you like a compatible alternative?'));
    }
   }
   const explicitBudget=f.max_total!==undefined;
   // Default budget is hard for ordinary single portions. A requested multi-portion
   // order may exceed it, but the exact excess is shown and requires approval.
   const budget=explicitBudget?f.max_total:quantity===1?p.budget:undefined;
   const base={city:p.city,diet:requestedDiet,exclude_allergens:excluded,query:f.query,cuisine:f.cuisine,restaurant_name:f.restaurant_name,
    max_price:budget===undefined?undefined:Math.floor(budget/quantity),max_eta:f.max_eta,min_spice:f.min_spice,max_spice:f.max_spice,dish_limit:100};
   if(f.edit&&!f.swap&&!f.remove){
    if(current.items.length!==1)return finish(question('Which cart item should I change?'));
    await tool('add_to_cart',{dish_id:current.items[0].dish_id,quantity,mode:'set',max_total:explicitBudget?f.max_total:undefined,exclude_allergens:excluded});
   }else if(f.remove){
    const item=current.items.find(i=>!f.query||i.name.toLowerCase().includes(f.query.toLowerCase()));
    if(!item)return finish(question('Which item should I remove?'));
    await tool('add_to_cart',{dish_id:item.dish_id,quantity:0,mode:'remove'});
    if(!this.commerce.cart(id).items.length)return finish({message:'Removed. Your cart is empty.',kind:'info'});
   }else{
    if(f.swap){delete base.query;delete base.min_spice; if(base.max_spice===undefined)base.max_spice=2;}
    const result=await tool('search_restaurants',Object.fromEntries(Object.entries(base).filter(([,v])=>v!==undefined)));
    let candidates=result.dishes;
    if(f.light)candidates=candidates.sort((a,b)=>a.spice_level-b.spice_level||a.price-b.price);
    if(f.swap)candidates=candidates.filter(d=>d.id!==current.items[0].dish_id);
    if(!candidates.length){
     if(f.restaurant_name&&!restaurants.some(r=>r.city===p.city&&r.name.toLowerCase()===f.restaurant_name.toLowerCase()))return finish(refusal('I could not find '+f.restaurant_name+' in '+p.city+'. I won’t substitute a restaurant silently. Would you like another safe option?'));
     if(requestedName){
      const alternateQuery=/paneer/i.test(requestedName)?'paneer':/chicken/i.test(requestedName)?'chicken':undefined;
      if(alternateQuery){const alt=await tool('search_restaurants',{...Object.fromEntries(Object.entries(base).filter(([,v])=>v!==undefined)),query:alternateQuery,dish_limit:5});
       if(alt.dishes.length){const example=alt.dishes[0];const total=example.price*quantity;
        return finish({kind:'refusal',message:'I could not find '+requestedName+' in '+p.city+'. An available alternative is '+example.name+' ('+quantity+' portion'+(quantity>1?'s':'')+' would cost '+money(total)+').'+(total>2000?' This exceeds ₹2,000 and would require two confirmations.':'')+' Would you like this alternative instead? I have not added it.',suggestions:alt.dishes.slice(0,3)});}
      }
     }
     return finish(refusal('No available dish satisfies all of your requested constraints. Would you like to change the dish, budget or delivery time? I won’t relax allergies or diet.'));
    }
    const chosen=candidates[0];await tool('get_menu',{restaurant_id:chosen.restaurant_id});
    if(f.suggest&&!f.edit){return finish({message:'Here are compatible options. Tell me which one to add.',kind:'recommendation',suggestions:candidates.slice(0,4)});}
    await tool('add_to_cart',{dish_id:chosen.id,quantity,mode:'replace',max_total:budget,exclude_allergens:excluded});
   }
   s.filters={...f,quantity:undefined,edit:false,swap:false,remove:false,suggest:false,ambiguous:false};
   const preview=await tool('preview_order');
   s.pending={id:preview.confirmation_id,high:preview.requires_extra_confirmation,second:false};
   const note=preview.over_default_budget?'\nThis exceeds your default budget ('+money(p.budget)+').':'';
   return finish({message:'I prepared your cart:\n'+summary(preview)+note+'\n'+(preview.requires_extra_confirmation?'This exceeds ₹2,000. I’ll ask for a second confirmation. ':'')+'Shall I place the order? Reply yes.',kind:'preview'});
  }catch(e){s.pending=null;return finish(refusal(e.message+' No order was placed.'));}
 }
}
