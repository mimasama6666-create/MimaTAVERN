/* Native History is canonical data. Only disposable rendered descendants are
 * windowed: every original article/anchor stays in the transcript. */
(() => {
 'use strict';
 const recordsByNode=new WeakMap();
 const savedViews=new Map(),viewCacheBudget=8*1024*1024;
 let savedViewBytes=0;
 let active=null;
 const motionAttribute='data-mima-motion-paused';
 const motionSheetId='mima-history-motion-lifecycle';
 function motionStyles(){
  if(document.getElementById(motionSheetId))return;
  const style=document.createElement('style');style.id=motionSheetId;
  const root='#story-chat-box ['+motionAttribute+']';
  // The existing first presentation layer keeps the visibility gate out of
  // the author's inline styles and out of subtree style-mutation feedback.
  style.textContent='@layer mima_display_boundaries{'+[root,root+'::before',root+'::after'].join(',')+'{animation-play-state:paused!important}}';
  document.head.appendChild(style);
 }
 function syncMotion(motion,focused=document.activeElement){
  const paused=document.hidden||!motion.visible&&!motion.el.contains(focused)&&!motion.fixedPseudo;
  motion.el.toggleAttribute(motionAttribute,paused);
 }
 function collectMotions(record,found){
  if(!record.live||!record.el.isConnected)return;
  for(const animation of record.el.getAnimations?.({subtree:true})||[]){
   if(typeof animation.animationName!=='string')continue;
   const effect=animation.effect,target=effect?.target;
   const el=target?.nodeType===1?target:target?.element;
   if(!el?.style||found.get(el)===true)continue;
   const pseudo=effect.pseudoElement||target.type;
   found.set(el,!!(pseudo&&getComputedStyle(el,pseudo).position==='fixed'));
  }
 }
 function forgetMotion(state,el){
  state.motionIntersection.unobserve(el);
  el.removeAttribute(motionAttribute);
  state.motions.delete(el);
 }
 function cleanMotions(state){for(const el of state.motions.keys())if(!state.box.contains(el))forgetMotion(state,el);}
 function scheduleMotions(state,records){
  if(!state.motionIntersection)return;
  for(const record of records)if(record)state.motionRecords.add(record);
  if(state.motionFrame)return;
  state.motionFrame=requestAnimationFrame(function updateHistoryMotions(){
   state.motionFrame=0;if(active!==state)return;
   const batch=[...state.motionRecords];state.motionRecords.clear();
   const found=new Map(),previous=new Set();
   // Read every affected article before changing a play state. Browser
   // animation enumeration can flush layout after a style/attribute write.
   for(const record of batch){
    for(const el of record.motionTargets||[])previous.add(el);
    const targets=new Map();collectMotions(record,targets);
    record.motionTargets=new Set(targets.keys());
    for(const entry of targets)found.set(...entry);
   }
   for(const el of previous)if(!found.has(el))forgetMotion(state,el);
   cleanMotions(state);
   for(const [el,fixedPseudo] of found){
    if(!state.box.contains(el))continue;
    let motion=state.motions.get(el);
    if(!motion){
     motion={el,visible:true,fixedPseudo};state.motions.set(el,motion);
     // Observe the animated element: a fixed pseudo can be on screen while
     // the article containing it is outside the scrollport.
     state.motionIntersection.observe(el);
    }
    motion.fixedPseudo=fixedPseudo;
    syncMotion(motion);
   }
  });
 }
 const animationSource=node=>node?.matches?.('style,link[rel="stylesheet"]')&&
  !node.matches('[data-mima-display-guard],[data-mima-display-boundary-layer],#mima-theme-canvas-source,#'+motionSheetId);
 const controlSelector='details,input,textarea,select,[contenteditable]:not([contenteditable="false"])';
 function captureControls(el){return [...el.querySelectorAll(controlSelector)].map(node=>{
  const value={tag:node.localName,top:node.scrollTop,left:node.scrollLeft};
  if(node.localName==='details')value.open=node.open;
  else if(node.localName==='select')value.selected=[...node.options].map(option=>option.selected);
  else if(node.isContentEditable)value.html=node.innerHTML;
  else{value.value=node.value;value.checked=node.checked;try{value.start=node.selectionStart;value.end=node.selectionEnd;value.direction=node.selectionDirection;}catch(_){}}
  return value;
 });}
 function restoreControls(el,values){const nodes=el.querySelectorAll(controlSelector);for(let i=0;i<values.length;i++){
  const node=nodes[i],value=values[i];if(!node||node.localName!==value.tag)continue;
  if('open'in value)node.open=value.open;
  if(value.selected)[...node.options].forEach((option,index)=>{option.selected=!!value.selected[index];});
  if('html'in value)node.innerHTML=value.html;
  if('value'in value&&node.type!=='file')node.value=value.value;
  if('checked'in value)node.checked=value.checked;
  if(value.start!==null&&value.start!==undefined)try{node.setSelectionRange(value.start,value.end,value.direction);}catch(_){}
  node.scrollTop=value.top;node.scrollLeft=value.left;
 }}
 function saveStyles(el){return ['height','minHeight','overflow','boxSizing'].map(key=>[key,el.style[key]]);}
 function unlock(record){for(const [key,value]of record.styles||[])record.el.style[key]=value;record.styles=null;}
 function placeholder(record,height){
  const el=record.el;record.styles=record.styles||saveStyles(el);
  el.style.boxSizing='border-box';el.style.height=Math.max(40,height)+'px';el.style.minHeight='0';el.style.overflow='hidden';
  const button=document.createElement('button');button.type='button';button.className='mima-native-history-placeholder';
  button.textContent='展开此条历史消息';button.setAttribute('aria-label','加载并展开此条历史消息');
  button.style.cssText='font:inherit;color:inherit;background:transparent;border:0;padding:8px;cursor:pointer;max-width:100%';
  button.addEventListener('click',()=>{if(ensure(el.dataset.msgId)){const target=el.querySelector('.msg-content');if(target){target.tabIndex=-1;target.focus({preventScroll:true});}}});
  el.replaceChildren(button);el.dataset.mimaNativeWindow='suspended';record.live=false;
 }
 function presentation(messages,{allowHtml=false,anchorId=null,fromStart=false}={}){
  const weights=messages.map(msg=>{
   const source=typeof msg.content==='string'?msg.content:'';
   const html=allowHtml&&msg.role==='assistant'&&(source.length>6000||/<[a-z][^>]*>/i.test(source.slice(0,2048)));
   return 1+source.length/(html?1100:4800)+(html?6:0);
  });
  const preferred=anchorId?messages.findIndex(msg=>msg.id===anchorId):-1;
  const primary=preferred>=0?preferred:fromStart?0:messages.length-1;
  const eager=new Set([primary]);let work=weights[primary]||0;
  for(const at of [primary-1,primary+1,primary-2,primary+2]){
   if(weights[at]&&work+weights[at]<=10){eager.add(at);work+=weights[at];}
  }
  const windowed=weights.reduce((sum,value)=>sum+value,0)>65||weights.some(value=>value>24);
  // An imported message can deliberately paint a fixed/sticky decoration
  // outside its article. Keep such transcripts fully materialized.
  const retain=windowed&&allowHtml&&messages.some(msg=>msg.role==='assistant'&&/\bposition\s*:\s*(?:fixed|sticky)\b/i.test(msg.content||''));
  return {windowed,eager,retain};
 }
 function sameMessage(a,b){
  return a?.content===b?.content&&a?.role===b?.role&&a?.isEdited===b?.isEdited&&
   a?.metadata?.replyProtocolRef===b?.metadata?.replyProtocolRef&&a?.metadata?.displayResourceProtocolRef===b?.metadata?.displayResourceProtocolRef&&
   JSON.stringify(a?.metadata?.displayAppliedPackIds||[])===JSON.stringify(b?.metadata?.displayAppliedPackIds||[]);
 }
 function storeView(state){
  if(!state.sessionId)return;
  const rows=savedViews.get(state.sessionId)||new Map();
  savedViews.delete(state.sessionId);savedViews.set(state.sessionId,rows);
  for(const record of state.entries){
   const id=record.msg?.id;if(!id)continue;
   const controls=record.live&&record.el.dataset.mimaDisplayRegex!=='pending'
    ?captureControls(record.el):record.controls;
   const height=record.live&&record.el.isConnected?record.el.offsetHeight:record.measuredHeight||0;
   if(!controls.length&&!height)continue;
   const bytes=(record.msg.content?.length||0)*2+controls.reduce((n,c)=>n+128+2*(c.html?.length||0)+2*(typeof c.value==='string'?c.value.length:0),192);
   if(bytes>viewCacheBudget)continue;
   const previous=rows.get(id);if(previous)savedViewBytes-=previous.bytes;
   const {content,role,isEdited,metadata}=record.msg;
   rows.set(id,{msg:{content,role,isEdited,metadata:{replyProtocolRef:metadata?.replyProtocolRef,
    displayResourceProtocolRef:metadata?.displayResourceProtocolRef,displayAppliedPackIds:metadata?.displayAppliedPackIds}},
    controls,height,renderKey:state.renderKey,geometryKey:state.geometryKey,bytes});
   savedViewBytes+=bytes;
  }
  while(savedViewBytes>viewCacheBudget&&savedViews.size){
   const [session,old]=savedViews.entries().next().value;
   const [id,row]=old.entries().next().value||[];
   if(row){old.delete(id);savedViewBytes-=row.bytes;}
   if(!old.size)savedViews.delete(session);
  }
 }
 function createShell(msg,{sessionId,renderKey,geometryKey}={}){
  const el=document.createElement('article');el.className='message '+(msg?.role||'system')+'-msg';el.dataset.msgId=msg?.id||'';
  const saved=savedViews.get(sessionId)?.get(msg.id),valid=!!saved&&saved.renderKey===renderKey&&sameMessage(saved.msg,msg);
  const measuredHeight=valid&&saved.geometryKey===geometryKey?saved.height:0;
  const record={el,msg,live:false,controls:valid?saved.controls:[],text:null,height:measuredHeight||180,measuredHeight,pins:0};
  recordsByNode.set(el,record);placeholder(record,record.height);return el;
 }
 function reset(){if(!active)return;storeView(active);active.controller.abort();active.intersection?.disconnect();active.motionIntersection?.disconnect();active.motionMutation?.disconnect();active.motionStylesMutation?.disconnect();for(const el of active.motions.keys())el.removeAttribute(motionAttribute);active.resize?.disconnect();if(active.raf)cancelAnimationFrame(active.raf);if(active.motionFrame)cancelAnimationFrame(active.motionFrame);active=null;}
 function schedule(){const state=active;if(!state||!state.positioned||state.raf)return;state.raf=requestAnimationFrame(()=>{state.raf=0;if(active===state)update(state);});}
 function positioned(box,sessionId){
  if(active?.box!==box||active.sessionId!==sessionId)return;
  active.positioned=true;schedule();
 }
 function prime(box,sessionId,indices){
  if(active?.box!==box||active.sessionId!==sessionId)return;
  const state=active;
  for(const index of indices){const record=state.entries[index];if(record)hydrate(record,state);}
 }
 function textOf(record){const content=record.el.querySelector(':scope > .msg-content');if(!content||record.el.dataset.mimaDisplayRegex==='pending')return null;return content.innerText;}
 function hydrate(record,state){
  if(record.live||!record.el.isConnected||active!==state)return record.live;
  unlock(record);
  try{state.hydrate(record.el,record.msg,()=>{if(active===state&&record.live&&record.el.isConnected)restoreControls(record.el,record.controls);});}catch(error){placeholder(record,record.height);console.warn('[Native History] Could not render message',error);return false;}
  record.live=true;record.el.dataset.mimaNativeWindow='live';
  if(record.controls.length)restoreControls(record.el,record.controls);
  state.live.add(record);window.MimaPerfDiagnostics?.mark('history_hydrate');return true;
 }
 function suspend(record,state){
  if(!record.live||record.pins||record.el.contains(document.activeElement))return;
  if(record.el.dataset.mimaDisplayRegex!=='pending')record.controls=captureControls(record.el);const text=textOf(record);if(text!==null)record.text=text;
  // offsetHeight is unscaled layout geometry. getBoundingClientRect is reserved
  // for viewport comparisons, so CSS zoom never doubles the retained height.
  record.height=record.measuredHeight=Math.max(40,record.el.offsetHeight);placeholder(record,record.height);state.live.delete(record);window.MimaPerfDiagnostics?.mark('history_suspend');
 }
 function update(state){
  if(active!==state||!state.box.isConnected||!state.positioned)return;
  if(!state.enabled&&state.live.size===state.entries.length)return;
  const perfStart=window.MimaPerfDiagnostics?.isRunning()?performance.now():0;
  const view=state.box.getBoundingClientRect();
  if(!view.height)return;
  const enterMargin=Math.max(600,view.height*1.5);
  // Keep already-rendered messages a little longer than newly-entering ones.
  // This avoids suspending/re-rendering a message at every scroll boundary.
  const exitMargin=enterMargin+Math.max(400,view.height);
  const entries=state.entries,now=performance.now(),geometry=new Map();
  const locate=record=>{
   let info=geometry.get(record);
   if(!info){
    const rect=record.el.getBoundingClientRect();
    info={rect,distance:rect.bottom<view.top?view.top-rect.bottom:rect.top>view.bottom?rect.top-view.bottom:0};
    geometry.set(record,info);
   }
   return info;
  };
  // The original article shells keep document order, even when their content
  // is unloaded. Find the beginning of the extended viewport logarithmically.
  let low=0,high=entries.length;
  while(low<high){const mid=(low+high)>>>1;if(locate(entries[mid]).rect.bottom<view.top-exitMargin)low=mid+1;else high=mid;}
  const candidates=new Set();
  for(let i=low;i<entries.length;i++){
   const record=entries[i],info=locate(record);
   if(info.rect.top>view.bottom+exitMargin)break;
   if(info.distance<=enterMargin||(record.live&&info.distance<=exitMargin))candidates.add(record);
  }
  for(const record of state.live){
   if(record.pins||record.el.contains(document.activeElement)||record.forceUntil>now)candidates.add(record);
  }
  for(const record of state.intersecting){
   if(record.el.isConnected&&locate(record).distance<=enterMargin)candidates.add(record);
  }
  // Compute all geometry and priority once, rather than reading layout on
  // every Array.sort comparator invocation (previously O(n log n) reads).
  const ranked=[...candidates].map(record=>({record,
   priority:record.pins||record.el.contains(document.activeElement)?0:record.forceUntil>now?1:2,
   distance:locate(record).distance
  })).sort((a,b)=>a.priority-b.priority||a.distance-b.distance);
  const keep=new Set(ranked.slice(0,state.maxLive).map(item=>item.record));
  for(const {record,distance} of ranked)if(distance===0)keep.add(record);
  // Never unmount a control being edited or a message pinned for search.
  for(const record of state.live)if(record.pins||record.el.contains(document.activeElement))keep.add(record);
  const anchor=ranked.find(item=>item.distance===0&&item.record.live)?.record||ranked.find(item=>item.distance===0)?.record;
  const oldOffset=anchor?locate(anchor).rect.top-view.top:0;
  const atTail=state.box.scrollHeight-state.box.clientHeight-state.box.scrollTop<3;
  const start=performance.now(),budget=8;let changed=false,remaining=false;
  const limit=()=>changed&&performance.now()-start>=budget;
  for(const record of keep){
   if(record.live)continue;
   if(limit()){remaining=true;break;}
   changed=hydrate(record,state)||changed;
  }
  if(!state.enabled||state.retainAll||state.retainFromMessages){
   for(const record of entries){
    if(record.live)continue;
    if(limit()){remaining=true;break;}
    changed=hydrate(record,state)||changed;
   }
  }else{
   for(const record of [...state.live]){
    if(keep.has(record)||record.el.contains(document.activeElement)||record.pins)continue;
    if(limit()){remaining=true;break;}
    suspend(record,state);changed=true;
   }
  }
  if(changed){
   if(atTail)state.box.scrollTop=state.box.scrollHeight;
   else if(anchor?.el.isConnected){
    window.MimaHistoryNavigator?.scrollByVisual(state.box,anchor.el.getBoundingClientRect().top-state.box.getBoundingClientRect().top-oldOffset);
   }
  }
  if(remaining)schedule();
  if(perfStart)window.MimaPerfDiagnostics?.mark('history_update',performance.now()-perfStart);
 }
 function sync(box,messages,options={}){
  const list=Array.isArray(messages)?messages:[];
  if(!box||!list.length){reset();return;}
  const sessionChanged=active&&options.sessionId!==undefined&&active.sessionId!==options.sessionId;
  if(active&&(active.box!==box||sessionChanged))reset();
  if(!active){const controller=new AbortController();active={box,controller,sessionId:options.sessionId,entries:[],byId:new Map(),live:new Set(),intersecting:new Set(),observed:new Set(),raf:0,maxLive:80};
   const state=active;box.addEventListener('scroll',schedule,{passive:true,signal:controller.signal});
   box.addEventListener('focusout',schedule,{signal:controller.signal});window.addEventListener('resize',schedule,{passive:true,signal:controller.signal});
   motionStyles();state.motions=new Map();state.motionRecords=new Set();state.motionFrame=0;
   if(typeof IntersectionObserver!=='undefined')state.motionIntersection=new IntersectionObserver(items=>{
    if(active!==state)return;
    for(const item of items){const motion=state.motions.get(item.target);if(!motion)continue;motion.visible=item.isIntersecting;syncMotion(motion);}
   },{root:null,rootMargin:'100px 0px'});
   if(state.motionIntersection&&typeof MutationObserver!=='undefined'){
    state.motionMutation=new MutationObserver(changes=>{
     if(active!==state)return;
     const records=new Set();
     for(const {target} of changes){
      const article=target.closest?.('article.message'),record=article&&recordsByNode.get(article);
      if(record)records.add(record);
     }
     scheduleMotions(state,records);
    });state.motionMutation.observe(box,{childList:true,subtree:true,attributes:true,attributeFilter:['class','style','open']});
    state.motionStylesMutation=new MutationObserver(changes=>{
     if(active!==state)return;
     const records=new Set();
     for(const change of changes){
      if(change.target===document.documentElement){
       if(change.oldValue!==change.target.getAttribute(change.attributeName)){scheduleMotions(state,state.live);return;}
       continue;
      }
      const target=change.target.nodeType===1?change.target:change.target.parentElement;
      const nodes=target===document.head?[...change.addedNodes,...change.removedNodes]:[target];
      for(const node of nodes)if(animationSource(node)){
       const scope=node.dataset.mimaDisplaySheet;
       if(!scope){scheduleMotions(state,state.live);return;}
       for(const host of box.querySelectorAll('[data-mima-display-style="'+CSS.escape(scope)+'"]')){
        const record=recordsByNode.get(host.closest('article.message'));if(record)records.add(record);
       }
      }
     }
     if(records.size)scheduleMotions(state,records);
    });
    state.motionStylesMutation.observe(document.head,{childList:true,subtree:true,attributes:true,attributeFilter:['href','media','disabled']});
    state.motionStylesMutation.observe(document.documentElement,{attributes:true,attributeOldValue:true,attributeFilter:['data-mima-theme','data-mima-selected-theme','data-mima-effective-mode']});
    box.addEventListener('animationstart',event=>{
     const record=recordsByNode.get(event.target.closest?.('article.message'));
     if(record)scheduleMotions(state,[record]);
    },{signal:controller.signal});
   }
   document.addEventListener('visibilitychange',()=>{if(active===state)for(const motion of state.motions.values())syncMotion(motion);},{signal:controller.signal});
   for(const event of ['focusin','focusout'])box.addEventListener(event,e=>{for(const motion of state.motions.values())if(motion.el.contains(e.target))syncMotion(motion,event==='focusout'?e.relatedTarget:document.activeElement);},{signal:controller.signal});
   if(typeof IntersectionObserver!=='undefined')state.intersection=new IntersectionObserver(items=>{if(active!==state)return;for(const item of items){const record=recordsByNode.get(item.target);if(!record)continue;if(item.isIntersecting)state.intersecting.add(record);else state.intersecting.delete(record);}schedule();},{root:box,rootMargin:'1200px 0px'});
   if(typeof ResizeObserver!=='undefined'){state.resize=new ResizeObserver(schedule);state.resize.observe(box);}
  }
  const state=active;state.hydrate=options.hydrate||state.hydrate;if(typeof state.hydrate!=='function'){reset();return;}
  state.maxLive=Math.max(8,Math.floor(Number(options.maxLive)||30));state.sessionId=options.sessionId;
  state.enabled=!!options.presentation?.windowed;state.retainFromMessages=!!options.presentation?.retain;
  state.renderKey=options.renderKey;state.geometryKey=options.geometryKey;state.positioned=false;
  const messagesById=new Map(list.map(msg=>[String(msg.id||''),msg])),entries=[];
  for(const el of box.children){const msg=messagesById.get(el.dataset.msgId);if(!msg||!el.matches('article.message'))continue;
   let record=recordsByNode.get(el);if(!record){record={el,msg,live:true,controls:[],text:null,height:180,pins:0};recordsByNode.set(el,record);}record.msg=msg;entries.push(record);
  }
  state.entries=entries;state.byId=new Map(entries.map(record=>[record.el.dataset.msgId,record]));state.live=new Set(entries.filter(record=>record.live));
  // Appending a turn must not disconnect/reobserve the entire history.
  // Only attach new articles and detach articles no longer in this transcript.
  const observedNow=new Set(entries.map(record=>record.el));
  for(const node of state.observed)if(!observedNow.has(node)){
   state.intersection?.unobserve(node);
   const previous=recordsByNode.get(node);if(previous)state.intersecting.delete(previous);
  }
  for(const node of observedNow)if(!state.observed.has(node)){
   state.intersection?.observe(node);scheduleMotions(state,[recordsByNode.get(node)]);
  }
  state.observed=observedNow;cleanMotions(state);
 }
 function ensure(id){const state=active,record=state?.byId.get(String(id));if(!record)return false;record.forceUntil=performance.now()+250;const ok=hydrate(record,state);schedule();setTimeout(()=>{if(active===state)schedule();},260);return ok;}
 function visibleText(id){const record=active?.byId.get(String(id));if(!record)return null;return record.live?textOf(record):record.text;}
 async function readVisibleText(id,{settle}={}){
  const state=active,record=state?.byId.get(String(id));if(!record)return '';
  // One offscreen search projection at a time. No source/HTML approximation is
  // substituted for the display renderer, including asynchronous display regex.
  const transient=!record.live;
  record.pins++;try{
   if(!hydrate(record,state))return '';
   if(settle)await settle();
   if(active!==state||state.byId.get(String(id))!==record)return '';
   const text=textOf(record);if(text!==null)record.text=text;return text||'';
  }finally{
   record.pins--;
   if(active===state&&transient&&state.enabled&&!state.retainAll&&!state.retainFromMessages){
    const row=record.el.getBoundingClientRect(),view=state.box.getBoundingClientRect();
    if(row.bottom<view.top||row.top>view.bottom)suspend(record,state);
   }
  }
 }
 function retainAll(box,sessionId,value){
  if(active?.box!==box||active.sessionId!==sessionId||active.retainAll===value)return;
  active.retainAll=value;schedule();
 }
 window.MimaNativeHistoryWindow=Object.freeze({presentation,createShell,sync,prime,positioned,retainAll,ensure,visibleText,readVisibleText,reset});
})();
