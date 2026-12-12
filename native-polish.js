/* Presentation only. The scrollports, reader anchors and themed canvas keep
   their existing owners. Edge state never changes a scroll position. */
(() => {
 'use strict';
 const root=document.documentElement;
 const definitions=[
  ['#story-chat-box',false],['#session-list',false],['#settings-content',false],
  ['#editor-body',false],['.quick-actions-scroll',true],['.settings-tabs',true]
 ];
 const portSelector=definitions.map(([selector])=>selector).join(',');
 const ports=new Map(definitions.map(([selector,horizontal])=>[document.querySelector(selector),{horizontal,rtl:false}]).filter(([node])=>node));
 const edgeAttribute='data-mima-scroll-edge';
 const pending=new Set();
 const supportsMask=CSS.supports('mask-image','linear-gradient(black, transparent)');
 let controller=null,geometry=null,frame=0,selectionPort=null;

 function request(node,layout=false){
  if(!controller||document.hidden||!ports.has(node))return;
  if(layout)ports.get(node).directionDirty=true;
  pending.add(node);
  if(!frame)frame=requestAnimationFrame(flush);
 }
 // Renderers notify after committing content that can change the extent.
 // Nested renderers pass their actual mount node; no observer owns their DOM.
 function refresh(node){
  if(!controller)return;
  if(node)request(ports.has(node)?node:node.closest?.(portSelector),true);
  else for(const port of ports.keys())request(port,true);
 }
 function flush(){
  frame=0;
  const updates=[];
  for(const node of pending){
   const info=ports.get(node);
   if(info.horizontal&&info.directionDirty&&node.clientWidth){
    const rtl=getComputedStyle(node).direction==='rtl';
    info.rtl=rtl;info.directionDirty=false;
   }
   const viewport=info.horizontal?node.clientWidth:node.clientHeight;
   const extent=info.horizontal?node.scrollWidth:node.scrollHeight;
   const max=extent-viewport;
   const offset=info.horizontal
    ?(info.rtl?max+node.scrollLeft:node.scrollLeft)
    :node.scrollTop;
   const position=Math.max(0,Math.min(max,offset));
   const start=position>2,end=max-position>2;
   const edge=!viewport||max<=2||selectionPort===node?''
    :start&&end?'both':start?'start':end?'end':'';
   if((node.getAttribute(edgeAttribute)||'')!==edge)updates.push([node,edge]);
  }
  pending.clear();
  for(const [node,edge] of updates){
   if(edge)node.setAttribute(edgeAttribute,edge);
   else node.removeAttribute(edgeAttribute);
  }
 }
 function trackSelection(){
  const selected=document.getSelection();
  const node=!selected?.isCollapsed&&selected?.anchorNode;
  const next=node?[...ports.keys()].find(port=>port.contains(node))||null:null;
  if(next===selectionPort)return;
  const previous=selectionPort;selectionPort=next;
  request(previous);request(next);
 }
 function stop(){
  controller?.abort();controller=null;
  geometry?.disconnect();geometry=null;
  if(frame)cancelAnimationFrame(frame);
  frame=0;pending.clear();selectionPort=null;
  for(const node of ports.keys())node.removeAttribute(edgeAttribute);
 }
 function start(){
  if(controller||!supportsMask)return;
  controller=new AbortController();
  const {signal}=controller;
  if(window.ResizeObserver)geometry=new ResizeObserver(records=>{for(const {target}of records)request(target,true);});
  for(const port of ports.keys()){
   port.addEventListener('scroll',()=>request(port),{passive:true,signal});
   // Details and images can change scrollHeight without resizing the viewport.
   for(const event of ['toggle','load','error'])port.addEventListener(event,()=>request(port,true),{capture:true,signal});
   geometry?.observe(port);
  }
  document.addEventListener('selectionchange',trackSelection,{signal});
  document.addEventListener('mima-density-change',()=>refresh(),{signal});
  window.addEventListener('resize',()=>refresh(),{passive:true,signal});
  document.addEventListener('visibilitychange',()=>{
   if(document.hidden){if(frame)cancelAnimationFrame(frame);frame=0;pending.clear();}
   else refresh();
  },{signal});
  trackSelection();refresh();
 }
 function applyPreferences({inputAccentMode,inputAccentColor,scrollEdgeEnabled}){
  if(root.dataset.mimaInputAccent!==inputAccentMode)root.dataset.mimaInputAccent=inputAccentMode;
  const accent='--mima-input-accent';
  if(inputAccentMode==='custom'){
   if(root.style.getPropertyValue(accent)!==inputAccentColor)root.style.setProperty(accent,inputAccentColor);
  }else if(root.style.getPropertyValue(accent))root.style.removeProperty(accent);
  if(scrollEdgeEnabled)start();
  else if(controller)stop();
 }
 window.MimaNativePolish=Object.freeze({applyPreferences,refresh});
})();
