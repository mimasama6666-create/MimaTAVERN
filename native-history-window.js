/* Native History is canonical data. Only disposable rendered descendants are
 * windowed: every original article/anchor stays in the transcript. */
(() => {
 'use strict';
 const scroll=window.MimaScrollState;
 const recordsByNode=new WeakMap();
 const savedViews=new Map(),viewCacheBudget=8*1024*1024;
 // Interaction state is owned by the message, not by the evictable height LRU.
 const savedInteractions=new Map();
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
 function motionTarget(animation){
  const target=animation.effect?.target;
  return typeof animation.animationName==='string'?(target?.nodeType===1?target:target?.element):null;
 }
 function collectMotion(animation,el,found){
  if(!el?.style||found.get(el)===true)return;
  const pseudo=animation.effect.pseudoElement||animation.effect.target.type;
  found.set(el,!!(pseudo&&getComputedStyle(el,pseudo).position==='fixed'));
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
   const found=new Map(),previous=new Set(),targetsByRecord=new Map();
   // Read every affected article before changing a play state. Browser
   // animation enumeration can flush layout after a style/attribute write.
   for(const record of batch){
    for(const el of record.motionTargets||[])previous.add(el);
    if(record.live&&record.el.isConnected)targetsByRecord.set(record,new Map());
    else record.motionTargets=new Set();
   }
   if(targetsByRecord.size>1&&targetsByRecord.size*2>=state.live.size){
    for(const animation of state.box.getAnimations?.({subtree:true})||[]){
     const el=motionTarget(animation),targets=targetsByRecord.get(recordsByNode.get(el?.closest('article.message')));
     if(targets)collectMotion(animation,el,targets);
    }
   }else for(const [record,targets]of targetsByRecord){
    for(const animation of record.el.getAnimations?.({subtree:true})||[])collectMotion(animation,motionTarget(animation),targets);
   }
   for(const [record,targets]of targetsByRecord){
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
 const animationSource=node=>node?.matches?.('style,link[rel="stylesheet"]')&&!window.MimaStyleSheetOwnership?.isBrowserOwned(node)&&
  !node.matches('[data-mima-display-guard],[data-mima-display-boundary-layer],#mima-theme-canvas-source,#'+motionSheetId);
 const controlSelector='details,input,textarea,select,[contenteditable]:not([contenteditable="false"])';
 function controlSignature(node){return [node.localName,node.id,node.getAttribute('name'),node.getAttribute('type'),node.getAttribute('placeholder'),node.getAttribute('data-mima-control-id')].join('|');}
 function captureControls(el){const nodes=[...el.querySelectorAll(controlSelector)],structure=nodes.map(controlSignature).join('\n');return nodes.map(node=>{
  const value={tag:node.localName,signature:controlSignature(node),structure,top:node.scrollTop,left:node.scrollLeft};
  if(node.localName==='details')value.open=node.open;
  else if(node.localName==='select')value.selected=[...node.options].map(option=>option.selected);
  else if(node.isContentEditable)value.html=node.innerHTML;
  else{value.value=node.value;value.checked=node.checked;try{value.start=node.selectionStart;value.end=node.selectionEnd;value.direction=node.selectionDirection;}catch(_){}}
  return value;
 });}
 function restoreControls(el,values,scrollWrites){const nodes=[...el.querySelectorAll(controlSelector)];
  // Index positions alone are not identities. A changed control structure
  // must never replay an earlier input into an unrelated field.
  if(values.length&&nodes.map(controlSignature).join('\n')!==values[0].structure)return;
  for(let i=0;i<values.length;i++){
  const node=nodes[i],value=values[i];if(!node||controlSignature(node)!==value.signature)continue;
  if('open'in value)node.open=value.open;
  if(value.selected)[...node.options].forEach((option,index)=>{option.selected=!!value.selected[index];});
  if('html'in value)node.innerHTML=value.html;
  if('value'in value&&node.type!=='file')node.value=value.value;
  if('checked'in value)node.checked=value.checked;
  if(value.start!==null&&value.start!==undefined)try{node.setSelectionRange(value.start,value.end,value.direction);}catch(_){}
  if(scrollWrites)scrollWrites.push([node,value.top,value.left]);
  else{scroll.writeTop(node,value.top,'historyControl');node.scrollLeft=value.left;}
 }}
 function saveStyles(el){return ['height','minHeight','overflow','boxSizing'].map(key=>[key,el.style[key]]);}
 function unlock(record){for(const [key,value]of record.styles||[])record.el.style[key]=value;record.styles=null;}
 function placeholder(record,height){
  const el=record.el;record.styles=record.styles||saveStyles(el);
  // Preserve the authored article box, pseudo elements and overflow. Only its
  // disposable contents are replaced with a height hint.
  const shell=document.createElement('div');shell.className='mima-native-history-placeholder-shell';
  shell.style.minHeight=Math.max(40,height)+'px';
  // The disposable placeholder has no authored message content. Let the
  // browser skip its offscreen child layout, retaining the measured height,
  // article selector identity, native focus and on-screen restore control.
  // A visible or focused placeholder is automatically laid out by the UA.
  shell.style.contentVisibility='auto';
  const button=document.createElement('button');button.type='button';button.className='mima-native-history-placeholder';
  button.textContent=record.error?'显示失败，点击重试这条消息':'展开此条历史消息';button.setAttribute('aria-label',button.textContent);
  button.style.cssText='font:inherit;color:inherit;background:transparent;border:0;padding:8px;cursor:pointer;max-width:100%';
  button.addEventListener('click',()=>{if(ensure(el.dataset.msgId)){const target=el.querySelector('.msg-content');if(target){target.tabIndex=-1;target.focus({preventScroll:true});}}});
  window.MimaReadingPaper?.release(el);
  shell.appendChild(button);el.replaceChildren(shell);el.dataset.mimaNativeWindow='suspended';record.live=false;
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
  // A long message is still one reading surface. Keep normal conversations
  // mounted so their geometry, open details and forms survive scrolling.
  const windowed=messages.length>120;
  // An imported message can deliberately paint a fixed/sticky decoration
  // outside its article. Keep such transcripts fully materialized.
  // Source text is not CSS. Rendered/scoped sheets are examined by the app.
  const retain=false;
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
  const liveGeometryKey=currentGeometryKey(state);
  for(const record of state.entries){
   const id=record.msg?.id;if(!id)continue;
   const controls=record.live&&record.el.dataset.mimaDisplayRegex!=='pending'
    ?captureControls(record.el):record.controls;
   if(controls.length)interactionRows(state.sessionId).set(id,{msg:record.msg,controls});
   const exactLive=record.live&&record.el.isConnected&&record.el.dataset.mimaDisplayRegex!=='pending';
   const geometryKey=exactLive?liveGeometryKey:record.measuredGeometryKey;
   const height=exactLive?record.el.offsetHeight:record.height||0;
   if(!controls.length&&!height)continue;
   const bytes=(record.msg.content?.length||0)*2+controls.reduce((n,c)=>n+128+2*(c.html?.length||0)+2*(typeof c.value==='string'?c.value.length:0),192);
   if(bytes>viewCacheBudget)continue;
   const previous=rows.get(id);if(previous)savedViewBytes-=previous.bytes;
   const {content,role,isEdited,metadata}=record.msg;
   rows.set(id,{msg:{content,role,isEdited,metadata:{replyProtocolRef:metadata?.replyProtocolRef,
    displayResourceProtocolRef:metadata?.displayResourceProtocolRef,displayAppliedPackIds:metadata?.displayAppliedPackIds}},
    controls:[],height,renderKey:state.renderKey,geometryKey,bytes});
   savedViewBytes+=bytes;
  }
  while(savedViewBytes>viewCacheBudget&&savedViews.size){
   const [session,old]=savedViews.entries().next().value;
   const [id,row]=old.entries().next().value||[];
   if(row){old.delete(id);savedViewBytes-=row.bytes;}
   if(!old.size)savedViews.delete(session);
  }
 }
 function interactionRows(sessionId){let rows=savedInteractions.get(sessionId);if(!rows){rows=new Map();savedInteractions.set(sessionId,rows);}return rows;}
 function geometryKeyFor(box,base,revision=active?.geometryRevision||0){
  // A first article can alternate between a live body and a placeholder as
  // the reader scrolls. Its clientWidth is not a viewport identity.
  return JSON.stringify([base,box.clientWidth,
   getComputedStyle(box).fontSize,document.fonts?.status||'loaded',revision]);
 }
 function currentGeometryKey(state){return geometryKeyFor(state.box,state.geometryBase,state.geometryRevision||0);}
 function createShell(msg,{sessionId,renderKey,geometryKey}={}){
  const el=document.createElement('article');el.className='message '+(msg?.role||'system')+'-msg';el.dataset.msgId=msg?.id||'';
  const saved=savedViews.get(sessionId)?.get(msg.id),valid=!!saved&&saved.renderKey===renderKey&&sameMessage(saved.msg,msg);
  const savedControls=savedInteractions.get(sessionId)?.get(msg.id);
  const measuredHeight=valid&&saved.geometryKey===geometryKey?saved.height:0;
  // A stale geometry measurement is not a current measurement, but is
  // still a better provisional height for the same content than 180px.
  const estimatedHeight=valid&&saved.height>0?saved.height:180;
  const record={el,msg,live:false,controls:savedControls&&sameMessage(savedControls.msg,msg)?savedControls.controls:[],text:null,height:measuredHeight||estimatedHeight,measuredHeight,measuredGeometryKey:measuredHeight?geometryKey:null,pins:0};
  recordsByNode.set(el,record);placeholder(record,record.height);return el;
 }
 function reset(){if(!active)return;storeView(active);active.controller.abort();active.intersection?.disconnect();active.motionIntersection?.disconnect();active.motionMutation?.disconnect();active.motionStylesMutation?.disconnect();for(const el of active.motions.keys())el.removeAttribute(motionAttribute);active.resize?.disconnect();if(active.raf)cancelAnimationFrame(active.raf);if(active.motionFrame)cancelAnimationFrame(active.motionFrame);active=null;}
 function needsWindowWork(state){
  return state.live.size<state.entries.length||state.enabled&&!state.retainAll&&!state.retainFromMessages&&state.live.size>state.maxLive;
 }
 function schedule(){const state=active;if(!state?.positioned||state.raf||!needsWindowWork(state))return;state.raf=requestAnimationFrame(()=>{state.raf=0;if(active===state)update(state);});}
 // A large native scroll jump can land on an unmeasured shell before the
 // next animation frame. Restore only the ACTUALLY visible article in the
 // scroll event, not all history. Normal small scrolls retain the frame-batched
 // path. This is a presentation fix, not a shorter history window.
 function hydrateJumpTarget(state){
  if(active!==state||!state.positioned||!state.enabled||!state.box.isConnected)return;
  const view=state.box.getBoundingClientRect();if(!view.height)return;
  const entries=state.entries;let first=0;
  if(state.monotone){
   let low=0,high=entries.length;
   while(low<high){const mid=(low+high)>>>1;if(entries[mid].el.getBoundingClientRect().bottom<=view.top)low=mid+1;else high=mid;}
   first=low;
  }
  let count=0;
  for(let i=first;i<entries.length;i++){
   const record=entries[i],rect=record.el.getBoundingClientRect();
   if(state.monotone&&rect.top>=view.bottom)break;
   if(rect.bottom<=view.top||rect.top>=view.bottom||record.live||record.retryAfter===Infinity)continue;
   hydrate(record,state);
   if(++count>=4)break;
  }
  if(count)window.MimaNativePolish?.content(state.box);
 }
 function onHistoryScroll(state,sample){
  if(!state.enabled||!needsWindowWork(state))return;
  const top=sample.top,previous=state.lastScrollTop??top;
  state.lastScrollTop=top;
  if(Math.abs(top-previous)>=Math.max(250,scroll.measure(state.box,false,sample).viewport*.75))hydrateJumpTarget(state);
  schedule();
 }
 function positioned(box,sessionId){
  if(active?.box!==box||active.sessionId!==sessionId)return;
  active.positioned=true;schedule();
  return !!active.raf;
 }
 function prime(box,sessionId,indices){
  if(active?.box!==box||active.sessionId!==sessionId)return;
  const state=active;
  for(const index of indices){const record=state.entries[index];if(record)hydrate(record,state);}
 }
 function textOf(record){const content=record.el.querySelector(':scope > .msg-content');if(!content||record.el.dataset.mimaDisplayRegex==='pending')return null;return content.innerText;}
 function hydrate(record,state,scrollWrites){
  if(record.live||!record.el.isConnected||active!==state)return record.live;
  unlock(record);
  try{state.hydrate(record.el,record.msg,()=>{if(active===state&&record.live&&record.el.isConnected)restoreControls(record.el,record.controls);});}catch(error){record.error=error;record.retryAfter=Infinity;placeholder(record,record.height);console.warn('[Native History] Could not render message',error);return false;}
  record.error=null;record.retryAfter=0;
  record.live=true;record.el.dataset.mimaNativeWindow='live';
  if(record.controls.length)restoreControls(record.el,record.controls,scrollWrites);
  state.live.add(record);window.MimaPerfDiagnostics?.mark('history_hydrate');return true;
 }
 function measureSuspension(record,geometryKey){
  if(record.el.dataset.mimaDisplayRegex==='pending')return null;
  // offsetHeight is unscaled layout geometry. getBoundingClientRect is reserved
  // for viewport comparisons, so CSS zoom never doubles the retained height.
  return {controls:captureControls(record.el),text:textOf(record),height:Math.max(40,record.el.offsetHeight),geometryKey};
 }
 function suspend(record,state,measured){
  if(!record.live||record.pins||record.el.contains(document.activeElement))return;
  const saved=measured===undefined?measureSuspension(record,currentGeometryKey(state)):measured;
  if(saved){
   record.controls=saved.controls;
   if(saved.text!==null)record.text=saved.text;
   record.height=record.measuredHeight=saved.height;
   record.measuredGeometryKey=saved.geometryKey;
  }
  placeholder(record,record.height);state.live.delete(record);window.MimaPerfDiagnostics?.mark('history_suspend');
 }
 function update(state){
  if(active!==state||!state.box.isConnected||!state.positioned)return;
  const retainAll=!state.enabled||state.retainAll||state.retainFromMessages;
  if(retainAll&&state.live.size===state.entries.length){
   // The full-DOM reader can resolve its anchor from native hit testing.
   // There is no visibility or hydration work left for the history window.
   state.monotone=false;
   state.onGeometryCommit?.(false);
   return;
  }
  const perfStart=window.MimaPerfDiagnostics?.isRunning()?performance.now():0;
  const view=state.box.getBoundingClientRect();
  if(!view.height){state.onGeometryCommit?.(false);return;}
  const geometryKey=currentGeometryKey(state);
  if(geometryKey!==state.observedGeometryKey){
   state.observedGeometryKey=geometryKey;
   const boxStyle=getComputedStyle(state.box);
   state.monotone=!/(flex|grid|columns)/.test(boxStyle.display)&&boxStyle.columnCount==='auto'&&
    state.entries.every(record=>{
     const style=getComputedStyle(record.el);
     return style.order==='0'&&style.transform==='none'&&style.position!=='fixed'&&style.position!=='sticky'&&style.position!=='absolute'&&
      (style.top==='auto'||(parseFloat(style.top)||0)===0)&&
      (parseFloat(style.marginTop)||0)>=0&&(parseFloat(style.marginBottom)||0)>=0;
    });
   for(const record of state.entries)if(!record.live&&record.measuredGeometryKey!==geometryKey){
    // Mark the measurement stale without collapsing every offscreen
    // article. Its provisional height is corrected when its original
    // content is next rendered and measured under this geometry.
    record.measuredHeight=0;record.measuredGeometryKey=null;
   }
  }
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
  if(state.monotone)while(low<high){const mid=(low+high)>>>1;if(locate(entries[mid]).rect.bottom<view.top-exitMargin)low=mid+1;else high=mid;}
  const candidates=new Set();
  for(let i=low;i<entries.length;i++){
   const record=entries[i],info=locate(record);
   if(state.monotone&&info.rect.top>view.bottom+exitMargin)break;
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
  const start=performance.now(),budget=8,scrollWrites=[];let changed=false,remaining=false;
  const limit=()=>performance.now()-start>=budget;
  // A visible placeholder must never wait behind a pinned or speculative
  // offscreen render. Hydrate visible rows in visual order first; keep the
  // existing frame budget for all further rows, even on very long HTML.
  const visible=ranked.filter(item=>item.distance===0).sort((a,b)=>locate(a.record).rect.top-locate(b.record).rect.top).map(item=>item.record);
  const hydrateOrder=new Set([...visible,...keep]);let visibleStarted=false;
  for(const record of hydrateOrder){
   if(record.live||record.retryAfter===Infinity)continue;
   const onScreen=locate(record).distance===0;
   if(limit()&&(!onScreen||visibleStarted)){remaining=true;break;}
   if(onScreen)visibleStarted=true;
   changed=hydrate(record,state,scrollWrites)||changed;
  }
  if(retainAll){
   for(const record of entries){
    if(record.live||record.retryAfter===Infinity)continue;
    if(limit()){remaining=true;break;}
    changed=hydrate(record,state,scrollWrites)||changed;
   }
  }
  // Restoring scroll offsets runs the browser's layout steps. Apply them once
  // after the batch so that every rehydrated control sees the same layout.
  for(const [node,top,left]of scrollWrites){scroll.writeTop(node,top,'historyControl');node.scrollLeft=left;}
  // A viewport boundary is a prefetch boundary. Reclaim bodies only when the
  // large-transcript working set actually needs room. Keep nearby rendered
  // bodies so a short scroll back does not rebuild HTML or rerun its regex.
  if(!retainAll&&state.live.size>state.maxLive){
   const measurements=[];
   let suspensionKey;
   let excess=state.live.size-state.maxLive;
   for(const record of [...state.live]){
    if(!excess)break;
    if(keep.has(record)||locate(record).distance<=exitMargin||record.el.contains(document.activeElement)||record.pins)continue;
    if(limit()){remaining=true;break;}
    suspensionKey??=currentGeometryKey(state);
    measurements.push([record,measureSuspension(record,suspensionKey)]);
    excess--;
   }
   // Reading text and height after each replacement forces another layout.
   // Measure all rows against the live batch before installing placeholders.
   for(const [record,measurement]of measurements){suspend(record,state,measurement);changed=true;}
  }
  if(changed){
   window.MimaNativePolish?.content(state.box);
   if(atTail)scroll.bottom(state.box,'historyHydrate');
   else if(anchor?.el.isConnected){
    window.MimaHistoryNavigator?.scrollByVisual(state.box,anchor.el.getBoundingClientRect().top-state.box.getBoundingClientRect().top-oldOffset);
   }
  }
  if(remaining)schedule();
  state.onGeometryCommit?.(remaining);
  if(perfStart)window.MimaPerfDiagnostics?.mark('history_update',performance.now()-perfStart);
 }
 function sync(box,messages,options={}){
  const list=Array.isArray(messages)?messages:[];
  if(!box||!list.length){reset();return;}
  const sessionChanged=active&&options.sessionId!==undefined&&active.sessionId!==options.sessionId;
  if(active&&(active.box!==box||sessionChanged))reset();
  if(!active){const controller=new AbortController();active={box,controller,sessionId:options.sessionId,entries:[],byId:new Map(),live:new Set(),intersecting:new Set(),observed:new Set(),raf:0,maxLive:80,lastScrollTop:box.scrollTop};
   const state=active;scroll.subscribe(box,sample=>onHistoryScroll(state,sample),{signal:controller.signal});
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
     for(const {target,attributeName,oldValue} of changes){
      const article=target.closest?.('article.message'),record=article&&recordsByNode.get(article);
      if(record)records.add(record);
      if(article===target&&(attributeName==='class'||attributeName==='style')&&oldValue!==target.getAttribute(attributeName))state.observedGeometryKey=null;
     }
     if(records.size){scheduleMotions(state,records);schedule();}
    });state.motionMutation.observe(box,{childList:true,subtree:true,attributes:true,attributeOldValue:true,attributeFilter:['class','style','open']});
    state.motionStylesMutation=new MutationObserver(changes=>{
     if(active!==state)return;
     const records=new Set();
     for(const change of changes){
      if(change.target===document.documentElement){
       if(change.oldValue!==change.target.getAttribute(change.attributeName)){
        // A new CSS animation is reported by animationstart. Refresh the
        // already tracked animations for fixed/visibility changes here.
        for(const el of state.motions.keys()){
         const record=recordsByNode.get(el.closest('article.message'));
         if(record)records.add(record);
        }
       }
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
   document.fonts?.addEventListener?.('loadingdone',()=>{if(active===state)geometryChanged();},{signal:controller.signal});
  }
  const state=active;state.hydrate=options.hydrate||state.hydrate;if(typeof state.hydrate!=='function'){reset();return;}
  state.onGeometryCommit=options.onGeometryCommit;
  state.maxLive=Math.max(8,Math.floor(Number(options.maxLive)||48));state.sessionId=options.sessionId;
  state.enabled=!!options.presentation?.windowed;state.retainFromMessages=!!options.presentation?.retain;
  state.renderKey=options.renderKey;state.geometryBase=options.geometryBase??options.geometryKey;state.positioned=false;
  const messagesById=new Map(list.map(msg=>[String(msg.id||''),msg])),entries=[];
  for(const el of box.children){const msg=messagesById.get(el.dataset.msgId);if(!msg||!el.matches('article.message'))continue;
   let record=recordsByNode.get(el);if(!record){record={el,msg,live:true,controls:[],text:null,height:180,pins:0};recordsByNode.set(el,record);}record.msg=msg;entries.push(record);
  }
  state.entries=entries;state.byId=new Map(entries.map(record=>[record.el.dataset.msgId,record]));state.live=new Set(entries.filter(record=>record.live));
  // Appending a turn must not disconnect/reobserve the entire history.
  // Only attach new articles and detach articles no longer in this transcript.
  const observedNow=new Set(state.enabled?entries.map(record=>record.el):[]);
  for(const node of state.observed)if(!observedNow.has(node)){
   state.intersection?.unobserve(node);
   const previous=recordsByNode.get(node);if(previous)state.intersecting.delete(previous);
  }
  for(const node of observedNow)if(!state.observed.has(node)){
   state.intersection?.observe(node);
  }
  state.observed=observedNow;
  // Motion tracking has a different lifetime from placeholder observation.
  // Scan a newly mounted live body once, irrespective of windowing policy.
  const newMotionRows=entries.filter(record=>record.live&&!record.motionRegistered);
  for(const record of newMotionRows)record.motionRegistered=true;
  if(newMotionRows.length)scheduleMotions(state,newMotionRows);
  cleanMotions(state);
 }
 function ensure(id){const state=active,record=state?.byId.get(String(id));if(!record)return false;record.retryAfter=0;const ok=hydrate(record,state);schedule();return ok;}
 function pinReadingAnchor(box,sessionId,id){
  const state=active;
  if(state?.box!==box||state.sessionId!==sessionId)return null;
  const record=state.byId.get(String(id));if(!record)return null;
  record.pins++;
  return ()=>{record.pins--;if(active===state)schedule();};
 }
 function visibleText(id){const record=active?.byId.get(String(id));if(!record)return null;return record.live?textOf(record):record.text;}
 async function withVisibleRecord(id,settle,read){
  const state=active,record=state?.byId.get(String(id));if(!record)throw Error('目标消息不在当前剧情中');
  // One offscreen search projection at a time. No source/HTML approximation is
  // substituted for the display renderer, including asynchronous display regex.
  const transient=!record.live;
  record.pins++;try{
   if(!hydrate(record,state))throw Error('目标消息渲染失败，请重新展开后再搜索');
   if(settle)await settle(id);
   if(active!==state||state.byId.get(String(id))!==record)throw Error('剧情已切换，搜索已取消');
   if(record.el.dataset.mimaDisplayRegex==='error')throw Error('目标消息的显示正则失败，请先重试该消息');
   if(!record.el.querySelector(':scope > .msg-content')||record.el.dataset.mimaDisplayRegex==='pending')
    throw Error('目标消息尚未完成显示正则，请稍后重试');
   return read?.(record);
  }finally{
   record.pins--;
   if(active===state&&transient&&state.enabled&&!state.retainAll&&!state.retainFromMessages){
    const row=record.el.getBoundingClientRect(),view=state.box.getBoundingClientRect();
    if(row.bottom<view.top||row.top>view.bottom)suspend(record,state);
   }
  }
 }
 function waitForVisibleMessage(id,{settle}={}){return withVisibleRecord(id,settle);}
 function readVisibleText(id,{settle}={}){
  return withVisibleRecord(id,settle,record=>{record.text=textOf(record);return record.text;});
 }
 function retainAll(box,sessionId,value){
  if(active?.box!==box||active.sessionId!==sessionId||active.retainAll===value)return;
  active.retainAll=value;schedule();
 }
 function geometryChanged(){if(!active)return;active.geometryRevision=(active.geometryRevision||0)+1;active.observedGeometryKey=null;schedule();}
 function updateGeometryBase(box,value){
  if(active?.box!==box||active.geometryBase===value)return;
  active.geometryBase=value;geometryChanged();
 }
 window.addEventListener('mima-font-selection-change',geometryChanged);
 document.addEventListener('mima-density-change',geometryChanged);
 window.MimaNativeHistoryWindow=Object.freeze({presentation,createShell,sync,prime,positioned,pinReadingAnchor,retainAll,monotoneFor:box=>active?.box===box&&active.monotone===true,geometryKey:geometryKeyFor,geometryChanged,updateGeometryBase,ensure,visibleText,readVisibleText,waitForVisibleMessage,reset});
})();
