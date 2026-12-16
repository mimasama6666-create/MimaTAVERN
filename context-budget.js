/* Context admission: one offline token counting and budget authority. */
(function(root){
'use strict';
const estimate=t=>Math.ceil(String(t??'').length/2.5);
const integer=(v,min,max,name)=>{const n=Number(v);if(!Number.isSafeInteger(n)||n<min||n>max)throw new Error('E_CONTEXT_BUDGET_CONFIG: '+name);return n;};
function profile(raw={}){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('E_CONTEXT_BUDGET_CONFIG: 无效预算配置');
 return {strategy:raw.strategy==='shared'?'shared':'legacy',inputLimit:integer(raw.inputLimit??0,0,100000000,'单次输入上限'),
 memoryInputLimit:integer(raw.memoryInputLimit??0,0,100000000,'记忆输入上限'),reservePercent:integer(raw.reservePercent??15,0,99,'总窗安全余量'),defaultOutput:integer(raw.defaultOutput??4096,1,100000000,'默认输出预留')};
}
function profiles(raw={}){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('E_CONTEXT_BUDGET_CONFIG: 模型预算表无效');
 return Object.fromEntries(Object.entries(raw).map(([k,v])=>[k,profile(v)]));
}
function countRequest(body,{legacyStory=false}={}){
 if(!Array.isArray(body?.messages))return null;
 let sys=0;const messageTokens=body.messages.map(m=>{
  let content=m?.content;const n=Array.isArray(content)?content.reduce((sum,p)=>sum+(p?.type==='image_url'?2500:estimate(p?.text??JSON.stringify(p??null))),0):estimate(typeof content==='string'?content:JSON.stringify(content??''));
  if(m.role==='system')sys+=String(content??'').length;
  // Include non-text message fields (prefix, tool calls etc.) without parsing or stripping text.
  const extras=Object.fromEntries(Object.entries(m).filter(([k])=>!['role','content'].includes(k)));
  return n+8+(Object.keys(extras).length?estimate(JSON.stringify(extras)):0);
 });
 const overhead=legacyStory?Math.max(160,Math.ceil(sys*.08)):0;
 return {version:2,method:'characters_2_5_message_8_estimate',inputTokens:messageTokens.reduce((a,b)=>a+b,overhead),messageCount:messageTokens.length,messageTokens,overhead};
}
function resolveBudget(cfg={},operation='other',body=null){
 const p=profile(cfg.contextBudgetProfile),w=Number(cfg.contextWindowTokens),windowTokens=Number.isSafeInteger(w)&&w>=4096?w:null;
 const legacy=p.strategy==='legacy'||!['story','memory'].includes(operation);
 const inputLimit=operation==='story'?p.inputLimit:operation==='memory'?p.memoryInputLimit:0;
 const actualOutput=body?Number(body.max_tokens||0):Number(cfg.maxTokens||0);
 const reserve=actualOutput>0?(legacy?Math.max(1024,actualOutput):actualOutput):legacy?(windowTokens?Math.max(1024,Math.min(4096,Math.floor(windowTokens*.5))):4096):p.defaultOutput;
 const safety=windowTokens?(legacy?windowTokens-Math.floor(windowTokens*.85):Math.ceil(windowTokens*p.reservePercent/100)):0;
 const available=windowTokens?windowTokens-reserve-safety:Infinity;
 const usable=Math.min(available,inputLimit||Infinity);
 if(usable<=0)throw new Error('E_CONTEXT_BUDGET_CONFIG: 输出与安全预留已占满总窗口');
 return {windowTokens,reserve,safety,inputLimit,usable:Number.isFinite(usable)?usable:null,verified:Number.isFinite(usable),strategy:legacy?'legacy':'shared',method:'estimate'};
}
root.MimaContextBudget={profile,profiles,countRequest,resolveBudget,estimate};
})(globalThis);
