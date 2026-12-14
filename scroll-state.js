/* A single observed scroll position per native notification. Range is read on
 * demand and shared by consumers of that notification, never cached across
 * unrelated layout commits. No polling, throttling or scroll interception. */
(()=>{'use strict';
 const doc=document, states=new WeakMap(), all=new Set();
 let recentViewport=0;
 function noteViewport(){if(window.MimaPerfDiagnostics?.isTracing())recentViewport=performance.now();}
 const key=node=>node===doc||node===window?doc.scrollingElement:node;
 const trace=(name,count=1)=>{const p=window.MimaPerfDiagnostics;if(p?.isTracing())p.trace('scroll.'+name,0,count);};
 const label=node=>node===doc.scrollingElement?'document':node.id==='story-chat-box'?'story':node.id==='editor-body'?'editor':node.id==='settings-content'?'settings':'other';
 function state(node){let s=states.get(node);if(!s){s={listeners:new Set(),epoch:0,last:null,write:null,gesture:null};states.set(node,s);}return s;}
 function position(node){return {top:node.scrollTop,left:node.scrollLeft};}
 function invalidate(node){node=key(node);if(node)state(node).epoch++;}
 function snapshot(node){node=key(node);const s=state(node);trace('positionReads.'+label(node),2);return {node,...position(node),epoch:s.epoch,ranges:{}};}
 function measure(node,horizontal=false,sample=null){
  node=key(node);const s=state(node);let p=sample;
  if(!p||p.node!==node||p.epoch!==s.epoch)p=snapshot(node);
  const axis=horizontal?'x':'y';
  if(!p.ranges[axis]){
   const viewport=horizontal?node.clientWidth:node.clientHeight;
   const extent=horizontal?node.scrollWidth:node.scrollHeight;
   p.ranges[axis]={viewport,extent,max:Math.max(0,extent-viewport)};
   trace('rangeReads.'+label(node),2);
  }
  return {top:p.top,left:p.left,...p.ranges[axis],sample:p};
 }
 function subscribe(node,fn,{signal}={}){
  node=key(node);if(!node||signal?.aborted)return ()=>{};
  const s=state(node);if(!s.last)s.last=position(node);
  s.listeners.add(fn);const off=()=>s.listeners.delete(fn);signal?.addEventListener('abort',off,{once:true});return off;
 }
 function subscribeAll(fn){all.add(fn);return ()=>all.delete(fn);}
 // Program writes preserve existing scroll semantics, including reverse flow,
 // overscroll, fractional offsets and native scroll anchoring. The browser,
 // not a cached range, clamps the requested offset.
 function writeTop(node,value,source='app'){
  if(!node)return;
  const s=state(node);const tracing=window.MimaPerfDiagnostics?.isTracing();
  const before=tracing?node.scrollTop:null;
  if(tracing&&before===value)trace('writeUnchanged.'+source);
  // Invalidate snapshots even if a browser clamps a requested position.
  s.epoch++;
  if(tracing)trace('write.'+source);
  node.scrollTop=value;
  if(tracing){const after=node.scrollTop;s.write={top:after,source,at:performance.now()};if(after===before)trace('writeClamped.'+source);}
 }
 function bottom(node,source){if(node)writeTop(node,node.scrollHeight,source);}
 function onScroll(event){
  const node=key(event.target);if(!node||node.nodeType!==1)return;
  const s=state(node);if(!s.listeners.size&&!all.size)return;
  const p=snapshot(node),last=s.last;
  const name=label(node),tracing=window.MimaPerfDiagnostics?.isTracing();
  if(last&&p.top===last.top&&p.left===last.left){if(tracing){trace('duplicate.'+name);trace('duplicateOrigin.'+(event.isTrusted?'native':'synthetic')+'.'+name);}return;}
  s.last={top:p.top,left:p.left};
  if(tracing){
   trace('changed.'+name);
   const now=performance.now();
   if(!event.isTrusted)trace('source.synthetic.'+name);
   else if(s.write&&now-s.write.at<1000&&s.write.top===p.top){trace('source.app.'+s.write.source);s.write=null;}
   else if(s.gesture&&now-s.gesture.at<3500)trace('source.recentGesture.'+s.gesture.kind+'.'+name);
   else if(recentViewport&&now-recentViewport<500)trace('source.recentViewport.'+name);
   else trace('source.nativeUnattributed.'+name);
  }
  // All consumers see the same observed position, even if a consumer causes
  // a synchronous hydration. Such commits invalidate the lazy range snapshot.
  const invoke=(fn,...args)=>{try{fn(...args);}catch(error){if(window.reportError)window.reportError(error);else queueMicrotask(()=>{throw error;});}};
  for(const fn of all)invoke(fn,node,p,event);
  for(const fn of s.listeners)invoke(fn,p,event);
 }
 doc.addEventListener('scroll',onScroll,{capture:true,passive:true});
 // Record only source classes, while explicitly tracing. A recent gesture is
 // correlation, NOT proof of inertia; native anchoring remains unattributed.
 function gesture(event){if(!window.MimaPerfDiagnostics?.isTracing()||!event.isTrusted)return;let n=event.target?.nodeType===1?event.target:null;
  if(event.type==='keydown'&&(!['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key)||n?.closest('input,textarea,select,[contenteditable]')))return;
  const kind=event.type==='wheel'?'wheel':event.type==='keydown'?'key':'touch';
  while(n){const s=states.get(n);if(s?.listeners.size)s.gesture={kind,at:performance.now()};n=n.parentElement;}
 }
 for(const type of ['wheel','touchmove','keydown'])doc.addEventListener(type,gesture,{capture:true,passive:true});
 window.MimaScrollState=Object.freeze({subscribe,subscribeAll,measure,invalidate,writeTop,bottom,noteViewport});
})();
