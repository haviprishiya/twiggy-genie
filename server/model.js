// Optional native Gemini function calling. The model proposes a search intent only.
// The server, not the model, controls every cart mutation and checkout.
export async function planWithGemini(text,profile,context){
 const key=process.env.GEMINI_API_KEY;
 if(!key)return null;
 const model=process.env.GEMINI_MODEL||'gemini-3.5-flash-lite';
 const url='https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent';
 const request={
  method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':key},
  body:JSON.stringify({
   systemInstruction:{parts:[{text:'Extract a FOOD SEARCH intent using the plan_food_search function. Do not invent prices, dish IDs or restaurants. User profile is authoritative; allergies cannot be removed. Never approve, place or cancel orders. Return an empty query when a generic suggestion is requested. Use canonical English cuisine/dish terms.'}]},
   contents:[{role:'user',parts:[{text:JSON.stringify({request:text,profile:{diet:profile.diet,allergens:profile.allergens,city:profile.city,budget:profile.budget},context})}]}],
   tools:[{functionDeclarations:[{name:'plan_food_search',description:'Extract optional search constraints and a clarification question',parameters:{type:'OBJECT',properties:{
    query:{type:'STRING'},cuisine:{type:'STRING'},restaurant_name:{type:'STRING'},quantity:{type:'INTEGER'},max_total:{type:'INTEGER'},max_eta:{type:'INTEGER'},min_spice:{type:'INTEGER'},max_spice:{type:'INTEGER'},clarification:{type:'STRING'}
   }}}]}],toolConfig:{functionCallingConfig:{mode:'ANY',allowedFunctionNames:['plan_food_search']}}
  })
 };
 let response;
 for(let attempt=0;attempt<2;attempt++){
  response=await fetch(url,{...request,signal:AbortSignal.timeout(12000)});
  if(response.status!==503||attempt===1)break;
  await response.body?.cancel();
  await new Promise(resolve=>setTimeout(resolve,500));
 }
 if(!response.ok)throw new Error('Gemini HTTP '+response.status);
 const data=await response.json();
 return {plan:data.candidates?.[0]?.content?.parts?.find(p=>p.functionCall)?.functionCall?.args||{},usage:data.usageMetadata||{}};
}
