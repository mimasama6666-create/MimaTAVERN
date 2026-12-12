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
 let controller=null,geometry=null,frame=0,selectionPort=null;

 function request(node,layout=false){
  if(!controller||document.hidden||!ports.has(node))return;
  window.MimaPerfDiagnostics?.edgeUpdate?.({requests:1});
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
  const perf=window.MimaPerfDiagnostics,started=perf?.isRunning()?performance.now():null;
  const updates=[];let writes=0;
  for(const node of pending){
   const info=ports.get(node);
   if(info.directionDirty){
    const overlay=info.overlay,rect=node.getBoundingClientRect(),parent=overlay.offsetParent;
    if(parent){
     const base=parent.getBoundingClientRect(),scale=base.width/parent.offsetWidth||1;
     const geometry=[(rect.left-base.left)/scale+parent.scrollLeft-parent.clientLeft,(rect.top-base.top)/scale+parent.scrollTop-parent.clientTop,rect.width/scale,rect.height/scale];
     const key=geometry.join('|');
     if(key!==info.geometry){
      ['left','top','width','height'].forEach((field,i)=>{overlay.style[field]=geometry[i]+'px';writes++;});info.geometry=key;
     }
     const background=getComputedStyle(node).backgroundColor;
     const color=background==='transparent'||/rgba\([^)]*,\s*0\)$/.test(background)?'var(--panel,Canvas)':background;
     if(info.color!==color){overlay.style.setProperty('--mima-edge-color',color);info.color=color;writes++;}
    }
   }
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
   const edge=!viewport||max<=2||selectionPort===node||node.hasAttribute('data-mima-no-scroll-edge')?''
    :start&&end?'both':start?'start':end?'end':'';
   info.directionDirty=false;
   if((node.getAttribute(edgeAttribute)||'')!==edge)updates.push([node,edge,info.overlay]);
  }
  pending.clear();
  for(const [node,edge,overlay] of updates){
   if(edge)node.setAttribute(edgeAttribute,edge);
   else node.removeAttribute(edgeAttribute);
   overlay.dataset.edge=edge;writes++;
  }
  if(started!==null)perf.edgeUpdate?.({changes:updates.length,writes,duration:performance.now()-started});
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
  for(const [node,info] of ports){node.removeAttribute(edgeAttribute);info.overlay?.remove();info.overlay=null;info.geometry=null;info.color=null;}
 }
 function start(){
  if(controller)return;
  controller=new AbortController();
  const {signal}=controller;
  if(window.ResizeObserver)geometry=new ResizeObserver(records=>{for(const {target}of records)request(target,true);});
  for(const port of ports.keys()){
   const info=ports.get(port),overlay=document.createElement('div');overlay.className='mima-scroll-edge-overlay';
   overlay.setAttribute('aria-hidden','true');overlay.dataset.edgePort=port.id||port.classList[0];overlay.dataset.axis=info.horizontal?'horizontal':'vertical';
   overlay.append(document.createElement('i'),document.createElement('i'));
   port.after(overlay);info.overlay=overlay;
   port.addEventListener('scroll',()=>request(port),{passive:true,signal});
   // Details and images can change scrollHeight without resizing the viewport.
   for(const event of ['toggle','load','error'])port.addEventListener(event,()=>request(port,true),{capture:true,signal});
   geometry?.observe(port);
  }
  document.addEventListener('selectionchange',trackSelection,{signal});
  document.addEventListener('mima-density-change',()=>refresh(),{signal});
  window.addEventListener('resize',()=>refresh(),{passive:true,signal});
  window.addEventListener('mima-font-selection-change',()=>refresh(),{signal});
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
  if(scrollEdgeEnabled){start();refresh();}
  else if(controller)stop();
 }
 window.MimaNativePolish=Object.freeze({applyPreferences,refresh});
})();
