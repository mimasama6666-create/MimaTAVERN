/* Presentation only. Each scrollport owns its edge state and has a sibling
   overlay outside its scrollable content. */
(() => {
 'use strict';
 const root=document.documentElement,scroll=window.MimaScrollState;
 const definitions=[
  ['#story-chat-box',false],['#session-list',false,'#session-drawer'],
  ['#settings-content',false,'#settings-modal'],['#editor-body',false,'#editor-modal'],
  ['.quick-actions-scroll',true],['.settings-tabs',true,'#settings-modal']
 ];
 const portSelector=definitions.map(([selector])=>selector).join(',');
 const ports=new Map();
 for(const [selector,horizontal,panelSelector] of definitions){
  const port=document.querySelector(selector);
  if(port)ports.set(port,{name:selector.slice(1),horizontal,panel:panelSelector?document.querySelector(panelSelector):null});
 }
 const position=1,extent=2,geometry=4,appearance=8,visibility=16;
 const layout=extent|geometry|visibility,all=position|layout|appearance;
 const edgeAttribute='data-mima-scroll-edge';
 const pending=new Set();
 let controller=null,sizes=null,lifecycle=null,contents=null,frame=0,selectionPort=null;
 const contentChildren=new Map();

 function inactive(node,info){
  return document.hidden||!node.isConnected||!!node.closest('[hidden],.hidden')||
   (info.name==='session-list'&&!info.panel?.classList.contains('open'))||
   info.panel?.dataset.mimaEditorObscured==='1';
 }

 function request(node,dirty,source,sample=null){
  const info=ports.get(node);
  if(!controller||!info)return;
  if(dirty&extent){if(!sample)scroll.invalidate(node);info.sample=sample;}
  info.dirty|=dirty;
  const perf=window.MimaPerfDiagnostics,trace=perf?.isTracing();
  if(trace)perf.trace('edges.request.'+source+'.'+info.name);
  if(inactive(node,info)||(!info.visible&&!(dirty&visibility))){
   if(trace)perf.trace('edges.deferred.'+info.name);
   return;
  }
  perf?.edgeUpdate({requests:1});
  pending.add(node);
  if(!frame)frame=requestAnimationFrame(flush);
 }
 function invalidate(node,dirty,source){
  if(!controller)return;
  if(node)request(ports.has(node)?node:node.closest?.(portSelector),dirty,source);
  else for(const port of ports.keys())request(port,dirty,source);
 }
 // The no-argument compatibility entry still invalidates presentation.
 // App renderers use content() after DOM commits that can change scroll size.
 function refresh(node){invalidate(node,all,'refresh');}
 function content(node){if(node)invalidate(node,extent,'content');}
 function layoutChanged(node){invalidate(node,layout,'layout');}
 function appearanceChanged(){invalidate(null,all,'appearance');}

 function flush(){
  frame=0;
  const perf=window.MimaPerfDiagnostics,started=perf?.isRunning()?performance.now():null;
  const tracing=perf?.isTracing(),updates=[];
  let changes=0,writes=0;
  for(const node of pending){
   const info=ports.get(node);
   const at=tracing?performance.now():0;
   if(inactive(node,info))continue;
   const dirty=info.dirty;
   if(!dirty)continue;
   let measured=0,colorReads=0;
   const {overlay}=info;
   if(dirty&visibility){
    const visible=node.getClientRects().length>0;
    measured++;
    if(visible!==info.visible&&tracing)perf.trace('edges.visibility.'+info.name);
    info.visible=visible;
    if(!visible){
     updates.push({info,node,edge:''});
     // Preserve color/geometry dirtiness when CSS makes the port invisible.
     continue;
    }
   }
   let nextBox=null,nextColor=null;
   if(dirty&appearance){
    const style=getComputedStyle(node);
    info.rtl=info.horizontal&&style.direction==='rtl';
    const background=style.backgroundColor;
    const color=background==='transparent'||/rgba\([^)]*,\s*0\)$/.test(background)?'var(--panel,Canvas)':background;
    if(info.color!==color)nextColor=color;
    colorReads++;
   }
   if(dirty&geometry){
    const parent=overlay.offsetParent;
    measured++;
    if(parent){
     const rect=node.getBoundingClientRect(),base=parent.getBoundingClientRect();
     const scale=base.width/parent.offsetWidth||1;
     nextBox=[(rect.left-base.left)/scale+parent.scrollLeft-parent.clientLeft,
      (rect.top-base.top)/scale+parent.scrollTop-parent.clientTop,rect.width/scale,rect.height/scale];
     measured+=8;
    }
   }
   let sample=info.sample;info.sample=null;
   if(dirty&extent){
    // Real movement still samples the range, even for author CSS that can
    // change scrollHeight without a ResizeObserver notification. Other scroll
    // consumers reuse this observation; duplicate events never reach here.
    const reading=scroll.measure(node,info.horizontal,sample);
    info.viewport=reading.viewport;info.max=reading.max;sample=reading.sample;
   }
   const {max,viewport}=info;
   const raw=info.horizontal?(sample?sample.left:node.scrollLeft):(sample?sample.top:node.scrollTop);
   const offset=info.horizontal&&info.rtl?max+raw:raw;
   const current=Math.max(0,Math.min(max,offset));
   const atStart=current<=2,atEnd=max-current<=2;
   const edge=!viewport||max<=2||selectionPort===node||node.hasAttribute('data-mima-no-scroll-edge')?''
    :atStart?'end':atEnd?'start':'both';
   info.dirty=dirty&geometry&&!nextBox?geometry:0;
   updates.push({info,node,edge,nextBox,nextColor});
   if(tracing){
    perf.trace('edges.read.'+info.name,performance.now()-at);
    perf.trace('edges.layoutReads.'+info.name,0,measured+(!sample?1:0));
    if(colorReads)perf.trace('edges.colorReads.'+info.name);
   }
  }
  pending.clear();
  // Nothing in the write pass reads layout. Preserve subpixel positions while
  // skipping rounding noise and writes of unchanged individual properties.
  const fields=['left','top','width','height'];
  for(const {node,info,edge,nextBox,nextColor} of updates){
   const {overlay}=info;
   const before=writes;
   if(nextBox){
    for(let i=0;i<fields.length;i++){
     if(Math.abs(nextBox[i]-info.box[i])<=.05)continue;
     overlay.style[fields[i]]=nextBox[i]+'px';info.box[i]=nextBox[i];writes++;
    }
   }
   if(nextColor!==null&&nextColor!==undefined){
    overlay.style.setProperty('--mima-edge-color',nextColor);info.color=nextColor;writes++;
   }
   if(info.edge!==edge){
    if(edge)node.setAttribute(edgeAttribute,edge);
    else node.removeAttribute(edgeAttribute);
    overlay.dataset.edge=edge;info.edge=edge;writes++;changes++;
    if(tracing)perf.trace('edges.stateChanges.'+info.name);
   }
   if(tracing&&writes>before)perf.trace('edges.overlayWrites.'+info.name,0,writes-before);
  }
  if(started!==null)perf.edgeUpdate({changes,writes,duration:performance.now()-started});
 }
 function trackSelection(){
  const selected=document.getSelection(),node=!selected?.isCollapsed&&selected?.anchorNode;
  const next=node?[...ports.keys()].find(port=>port.contains(node))||null:null;
  if(next===selectionPort)return;
  const previous=selectionPort;selectionPort=next;
  request(previous,position,'selection');request(next,position,'selection');
 }
 function settleVisibility(node,info,source){
  const visible=!inactive(node,info);
  if(visible===info.mounted)return;
  info.mounted=visible;info.overlay.toggleAttribute('data-edge-inactive',!visible);
  const perf=window.MimaPerfDiagnostics;
  if(perf?.isTracing())perf.trace('edges.visibility.'+info.name);
  if(visible)request(node,all,source);
  else{
   info.dirty|=all;info.visible=false;pending.delete(node);
   if(!pending.size&&frame){cancelAnimationFrame(frame);frame=0;}
  }
 }
 function stop(){
  controller?.abort();controller=null;
  sizes?.disconnect();lifecycle?.disconnect();contents?.disconnect();sizes=null;lifecycle=null;contents=null;contentChildren.clear();
  if(frame)cancelAnimationFrame(frame);
  frame=0;pending.clear();selectionPort=null;
  for(const [node,info] of ports){node.removeAttribute(edgeAttribute);info.overlay?.remove();info.overlay=null;}
 }
 function start(){
  controller=new AbortController();
  const {signal}=controller;
  if(window.ResizeObserver)sizes=new ResizeObserver(records=>{
   const perf=window.MimaPerfDiagnostics;
   if(perf?.isTracing())perf.trace('observer.edgeResize',0,records.length);
   for(const record of records){
    const {target,contentRect:{width,height}}=record;
    const child=contentChildren.get(target);
    if(child){
     const box=record.borderBoxSize?.[0];
     const w=box?.inlineSize??width,h=box?.blockSize??height;
     if(Math.abs(w-child.width)<.05&&Math.abs(h-child.height)<.05)continue;
     child.width=w;child.height=h;request(child.port,extent,child.horizontal?'horizontalChildResize':'panelContentResize');continue;
    }
    const info=ports.get(target);
    if(!info||Math.abs(width-info.width)<.05&&Math.abs(height-info.height)<.05)continue;
    info.width=width;info.height=height;
    request(target,layout,'resizeObserver');
   }
  });
  // Observe only the fixed settings/editor content's immediate layout boxes,
  // not every descendant. Async nested commits that grow a section now invalidate
  // the owning scrollport, even if its own clientHeight never changes.
  function tracksContent(info){return info.horizontal||info.name==='settings-content'||info.name==='editor-body';}
  function trackContent(port){
   const info=ports.get(port);
   for(const [child,entry] of contentChildren)if(entry.port===port&&child.parentElement!==port){sizes?.unobserve(child);contentChildren.delete(child);}
   for(const child of port.children)if(!contentChildren.has(child)){
    contentChildren.set(child,{port,horizontal:info.horizontal,width:NaN,height:NaN});
    sizes?.observe(child,{box:'border-box'});
   }
  }
  contents=new MutationObserver(records=>{
   const changed=new Set(records.map(r=>r.target));
   for(const port of changed){if(tracksContent(ports.get(port)))trackContent(port);request(port,extent,'directContent');}
  });
  // Visibility observes only the six owners and their panels; edge output is excluded.
  lifecycle=new MutationObserver(records=>{
   const perf=window.MimaPerfDiagnostics;
   if(perf?.isTracing())perf.trace('observer.edgeVisibility',0,records.length);
   for(const [node,info] of ports)settleVisibility(node,info,'visibility');
   for(const {target,attributeName} of records)if(attributeName==='data-mima-no-scroll-edge')request(target,position,'edgePreference');
  });
  for(const [node,info] of ports){
   const overlay=document.createElement('div');overlay.className='mima-scroll-edge-overlay';
   overlay.setAttribute('aria-hidden','true');overlay.dataset.edgePort=info.name;
   overlay.dataset.axis=info.horizontal?'horizontal':'vertical';
   overlay.append(document.createElement('i'),document.createElement('i'));
   node.after(overlay);
   Object.assign(info,{overlay,dirty:all,visible:false,mounted:false,width:NaN,height:NaN,box:[NaN,NaN,NaN,NaN],
    edge:'',color:null,rtl:false,viewport:0,max:0,sample:null});
   scroll.subscribe(node,sample=>request(node,position|extent,'scroll',sample),{signal});
   node.addEventListener('toggle',event=>{
    if(event.target.localName==='details')request(node,extent,'toggle');
   },{capture:true,signal});
   for(const event of ['load','error'])node.addEventListener(event,e=>{
    if(['img','image','iframe','video','object'].includes(e.target.localName))request(node,extent,event);
   },{capture:true,signal});
   lifecycle.observe(node,{attributes:true,attributeFilter:['hidden','class','data-mima-no-scroll-edge']});
   if(info.panel)lifecycle.observe(info.panel,{attributes:true,attributeFilter:['class','hidden','data-mima-editor-obscured']});
   sizes?.observe(node);
   if(info.name!=='story-chat-box')contents.observe(node,{childList:true});
   if(tracksContent(info))trackContent(node);
   settleVisibility(node,info,'start');
  }
  document.addEventListener('selectionchange',trackSelection,{signal});
  document.addEventListener('mima-density-change',()=>invalidate(null,layout,'density'),{signal});
  window.addEventListener('resize',()=>invalidate(null,layout,'windowResize'),{passive:true,signal});
  window.addEventListener('mima-font-selection-change',()=>invalidate(null,layout,'font'),{signal});
  document.fonts?.addEventListener?.('loadingdone',()=>invalidate(null,extent,'fontLoaded'),{signal});
  document.fonts?.addEventListener?.('loadingerror',()=>invalidate(null,extent,'fontError'),{signal});
  document.addEventListener('visibilitychange',()=>{
   for(const [node,info] of ports)settleVisibility(node,info,'pageVisibility');
  },{signal});
  trackSelection();
 }
 function applyPreferences({inputAccentMode,inputAccentColor,scrollEdgeEnabled}){
  const accent='--mima-input-accent',color=inputAccentMode==='custom'?inputAccentColor:'';
  const modeChanged=root.dataset.mimaInputAccent!==inputAccentMode;
  const colorChanged=root.style.getPropertyValue(accent)!==color;
  if(modeChanged)root.dataset.mimaInputAccent=inputAccentMode;
  if(colorChanged){
   if(color)root.style.setProperty(accent,color);
   else root.style.removeProperty(accent);
  }
  if(scrollEdgeEnabled){
   if(!controller)start();
   else if(modeChanged||colorChanged)invalidate(null,appearance,'accent');
   else window.MimaPerfDiagnostics?.trace?.('edges.preferencesUnchanged');
  }else if(controller)stop();
 }
 window.MimaNativePolish=Object.freeze({applyPreferences,refresh,content,layout:layoutChanged,appearance:appearanceChanged});
})();
