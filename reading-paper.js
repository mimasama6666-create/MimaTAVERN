/* Opt-in theme decoration. The Safe HTML compiler and stored text own the content. */
(() => {
 'use strict';
 const marker='data-mima-reading-paper',name='mima-reading-paper';
 const hostSelector=':scope > .assistant-msg > .msg-content.safe-html-content';
 const excluded='aside,details,summary,figure,figcaption,table,pre,header,footer,nav,form,button,input,select,textarea,meter,progress,audio,video,canvas,svg,img,rt,rp,[role="status"],[role="alert"],[role="log"],[role="note"],[data-reading-paper="off"]';
 const phrasing=new Set('A ABBR B BDI BDO BR CITE CODE DEL DFN EM I INS KBD MARK Q RUBY S SAMP SMALL SPAN STRONG SUB SUP TIME U VAR WBR'.split(' '));
 const prose=new Set(['P','DIV','SECTION','BLOCKQUOTE','LI']);
 const textBlocks=new Set(['P','DIV','SECTION','BLOCKQUOTE','LI','UL','OL']);
 const regions=new Map(),pending=new Set(),joining=new Map();
 // This WebKit quirk affects direct text split by an in-flow block sibling.
 // Blink and Gecko use their native text ranges, including in a mixed block.
 const webKitAnonymousText=navigator.vendor==='Apple Computer, Inc.'&&/\bAppleWebKit\//.test(navigator.userAgent);
 let appearance=null,box=null,observer=null,widthObserver=null,events=null,highlight=null,lineStyle=null,lineId=0,frame=0,rescan=false;

 function declaration(source){
  // The contract lives only in leading comments, even when the rest is MB of art.
  const header=String(source||'').slice(0,4096).match(/^\s*(?:\/\*[\s\S]*?\*\/\s*)+/)?.[0]||'';
  const mode=header.match(/\bmima-presentation:[ \t]*reading-paper-v1(?:[ \t]*=[ \t]*(off|on))?(?=\s|\*|$)/i);
  if(!mode)return null;
  if(mode[1]?.toLowerCase()==='off')return false;
  const selector=header.match(/\bmima-reading-paper-exclude:[ \t]*([^*\r\n]+)/)?.[1].trim().replace(/;$/,'')||'';
  if(selector){try{document.documentElement.matches(selector);}catch(_){return null;}}
  return Object.freeze({exclude:selector});
 }
 function visibleColor(value){
  if(!value||value==='transparent')return false;
  const alpha=value.match(/\/\s*([\d.]+)%?\s*\)$/)||value.match(/^rgba\([^,]*,[^,]*,[^,]*,\s*([\d.]+)%?\s*\)$/);
  return !alpha||Number(alpha[1])>0;
 }
 function classify(root,within,extra,styles,canHighlight){
  const blocks=[],texts=[],anonymous=new Map();
  const computed=node=>{
   if(!styles.has(node))styles.set(node,getComputedStyle(node));
   return styles.get(node);
  };
  const protect=node=>{
   if(node.matches(excluded)||(extra&&node.matches(extra)))return true;
   const style=computed(node);
   return style.display==='none'||style.visibility==='hidden'||Number(style.opacity)===0||
    visibleColor(style.backgroundColor)||!/^none(?:\s*,\s*none)*$/.test(style.backgroundImage);
  };
  const inside=node=>!within||within.isPointInRange(node,0)&&within.isPointInRange(node,node.nodeType===3?node.length:node.childNodes.length);
  const hasBlockChild=node=>Array.from(node.children).some(child=>{
   const style=computed(child);
   return /^(block|flow-root|list-item|flex|grid|table)( |$)/.test(style.display)&&
    !['absolute','fixed'].includes(style.position)&&style.cssFloat==='none';
  });
  function canCover(node,extended){
   for(const child of node.children){
    // Ruby's pronunciation is inline annotation, not an independent card.
    if((child.tagName==='RT'||child.tagName==='RP')&&node.tagName==='RUBY')continue;
    if(!(phrasing.has(child.tagName)||extended&&textBlocks.has(child.tagName))||!inside(child)||protect(child)||!canCover(child,extended))return false;
   }
   return true;
  }
  function visit(node,inText=false,anonymousOwner=null){
   if(node.nodeType===3){
    if(!inText||!canHighlight||!inside(node)||!node.data.trim())return;
    if(anonymousOwner){
     if(!anonymous.has(anonymousOwner))anonymous.set(anonymousOwner,[]);
     anonymous.get(anonymousOwner).push(node);
    }else texts.push(node);
    return;
   }
   if(node.nodeType!==1||within&&!within.intersectsNode(node)||protect(node))return;
   const candidate=prose.has(node.tagName)||node.matches('.story-prose,.story-paragraph');
   const ordinaryFlow=/^(?:block|list-item|flow-root)$/.test(computed(node).display);
   const extended=node.tagName==='LI'||node.tagName==='BLOCKQUOTE'||!canHighlight;
   const blocksThemeBackground=node.style.getPropertyPriority('background-image')==='important';
   if(candidate&&ordinaryFlow&&!blocksThemeBackground&&inside(node)&&node.textContent.trim()&&canCover(node,extended)){
    blocks.push(node);return;
   }
   // A mixed flow block can own its text, while the image, status and other
   // independently styled children retain their own surfaces.
   const direct=candidate&&ordinaryFlow||inText&&phrasing.has(node.tagName);
   const owner=webKitAnonymousText&&direct&&ordinaryFlow&&hasBlockChild(node)?node:null;
   for(const child of node.childNodes)visit(child,direct,owner);
  }
  visit(root);
  return {blocks,texts,anonymous};
 }
 function linePaint(owner,nodes){
  if(!('adoptedStyleSheets' in document))return null;
  const css=getComputedStyle(owner);
  const color=css.getPropertyValue('--mima-reading-paper-inline').trim();
  if(!CSS.supports('color',color))return null;
  const bounds=owner.getBoundingClientRect(),lines=[];
  if(!bounds.width||!bounds.height)return null;
  for(const node of nodes){
   const range=document.createRange();range.selectNodeContents(node);
   for(const rect of range.getClientRects()){
    const x=Math.max(bounds.left,rect.left),y=Math.max(bounds.top,rect.top);
    const width=Math.min(bounds.right,rect.right)-x,height=Math.min(bounds.bottom,rect.bottom)-y;
    if(width<1||height<1)continue;
    lines.push([x-bounds.left,y-bounds.top,width,height]);
   }
  }
  if(!lines.length)return null;
  // A filled border image with zero slice and width paints only these shapes.
  // It leaves background declarations, the content tree and the box unchanged.
  const authorBorder=css.borderImageSource!=='none'||['top','right','bottom','left'].some(side=>
   parseFloat(css.getPropertyValue('border-'+side+'-width'))>0&&visibleColor(css.getPropertyValue('border-'+side+'-color')));
  if(!authorBorder&&owner.style.getPropertyPriority('border-image-source')!=='important'){
   const path=lines.map(line=>{
    const [x,y,w,h]=line.map(n=>n.toFixed(3));return `M${x} ${y}h${w}v${h}h-${w}z`;
   }).join('');
   const tint=(color.toLowerCase()==='currentcolor'?css.color:color).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
   const image=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${bounds.width} ${bounds.height}" preserveAspectRatio="none"><path fill="${tint}" d="${path}"/></svg>`;
   return {owner,css:`border-image:url("data:image/svg+xml,${encodeURIComponent(image)}") 0 fill / 0`};
  }
  // Keep the established background path for an authored border whose image
  // paint must remain intact, when the author leaves the background available.
  if(owner.style.getPropertyPriority('background-image')==='important')return null;
  const percent=(part,whole)=>`${whole?(100*part/whole).toFixed(3):0}%`;
  const tint='var(--mima-reading-paper-inline,transparent)';
  const layers=lines.map(([x,y,w,h])=>`linear-gradient(${tint},${tint}) ${percent(x,bounds.width-w)} ${percent(y,bounds.height-h)}/${percent(w,bounds.width)} ${percent(h,bounds.height)} no-repeat border-box`);
  return {owner,css:`background:${layers.join(',')} !important`};
 }
 function paintLines(line){
  if(!lineStyle){
   // A local presentation sheet has no stylesheet node for the wallpaper
   // observer to process when reading reaches a newly mounted message.
   lineStyle=new CSSStyleSheet();document.adoptedStyleSheets=[...document.adoptedStyleSheets,lineStyle];
  }
  const sheet=lineStyle,key=`lines-${++lineId}`,at=sheet.cssRules.length;
  sheet.insertRule(`#story-chat-box .msg-content.safe-html-content [${marker}="${key}"]{${line.css}}`,at);
  line.owner.setAttribute(marker,key);
  return {owner:line.owner,rule:sheet.cssRules[at]};
 }
 function clearParts(entry,roots){
  if(!entry)return;
  for(const [root,part] of entry.parts){
   if(roots&&!roots.has(root))continue;
   for(const block of part.blocks)block.removeAttribute(marker);
   for(const range of part.ranges)highlight?.delete(range);
   if(part.lines.length){
    const sheet=lineStyle;
    for(const {owner,rule} of part.lines){
     owner.removeAttribute(marker);
     const index=Array.prototype.indexOf.call(sheet.cssRules,rule);
     if(index>=0)sheet.deleteRule(index);
    }
   }
   entry.parts.delete(root);
  }
 }
 function release(hostOrRow){
  if(!observer)return;
  const host=hostOrRow?.matches?.('.msg-content')?hostOrRow:hostOrRow?.querySelector?.(':scope > .msg-content');
  if(!host)return;
  joining.delete(host);
  const entry=regions.get(host);
  if(!entry)return;
  clearParts(entry);observer.unobserve(host);pending.delete(entry);regions.delete(host);
 }
 function prepare(host,roots=null){clearParts(regions.get(host),roots);}
 function tail(host,index){
  if(!observer)return null;
  const roots=new Set();
  for(let node=host.childNodes[index];node;node=node.nextSibling)roots.add(node);
  return roots;
 }
 function valid(host){return host.isConnected&&host.matches('.msg-content.safe-html-content')&&host.parentElement?.matches('.assistant-msg')&&host.parentElement.parentElement===box;}
 function schedule(){if(observer&&!frame&&!document.hidden)frame=requestAnimationFrame(flush);}
 function watch(host,update){
  if(!valid(host))return;
  let entry=regions.get(host);
  if(!entry){entry={host,owner:update?.owner||host.parentElement.dataset.msgId,token:update?.token,session:appearance.session,generation:appearance.generation,visible:false,dirty:null,parts:new Map()};regions.set(host,entry);observer.observe(host);return;}
  if(!update)return;
  if(entry.owner!==update.owner||entry.token!==update.token){entry.dirty=null;entry.owner=update.owner;entry.token=update.token;}
  else if(update.roots&&entry.dirty)for(const root of update.roots)entry.dirty.add(root);
  else if(!update.roots)entry.dirty=null;
  if(entry.visible)pending.add(entry);
 }
 function commit(host,session,owner,token,roots=null){
  if(!observer||appearance.session!==session)return;
  if(valid(host))watch(host,{owner,token,roots});
  else joining.set(host,{owner,token,roots}); // Attachment is checked at paint time.
  schedule();
 }
 function flush(){
  frame=0;
  if(!observer||document.hidden||!box?.isConnected)return;
  if(rescan){rescan=false;for(const host of box.querySelectorAll(hostSelector))watch(host);}
  for(const [host,form] of joining)watch(host,form);
  joining.clear();
  const batch=[...pending].slice(0,6),prepared=[],styles=new Map();
  const perf=window.MimaPerfDiagnostics,start=perf?.isRunning()?performance.now():null;
  // Remove our own paint for the entire batch before reading any author style.
  for(const entry of batch){
   pending.delete(entry);
   if(!valid(entry.host)||entry.session!==appearance.session||entry.generation!==appearance.generation){release(entry.host);continue;}
   if(!entry.visible)continue;
   const roots=entry.dirty||new Set(entry.host.childNodes);
   clearParts(entry,entry.dirty);
   entry.dirty=new Set();
   prepared.push({entry,roots});
  }
  const decisions=[];
  for(const {entry,roots} of prepared){
   const within=window.MimaHtmlStructure?.readingRegion(entry.host);
   for(const root of roots){
    if(root.parentNode!==entry.host||root.nodeType!==1)continue;
    const paint=classify(root,within,appearance.paper.exclude,styles,!!highlight);
    const lines=[];
    for(const [owner,nodes] of paint.anonymous){
     const line=linePaint(owner,nodes);
     if(line)lines.push(line);else paint.texts.push(...nodes);
    }
    if(paint.blocks.length||paint.texts.length||lines.length)decisions.push({entry,root,paint,lines});
   }
  }
  for(const {entry,root,paint,lines} of decisions){
   const ranges=[];
   for(const block of paint.blocks)block.setAttribute(marker,'');
   for(const node of paint.texts){const range=document.createRange();range.selectNodeContents(node);highlight.add(range);ranges.push(range);}
   entry.parts.set(root,{blocks:paint.blocks,ranges,lines:lines.map(paintLines)});
  }
  if(start!==null&&prepared.length)perf.detail('reading_paper',performance.now()-start,{hosts:prepared.length,styles:styles.size,roots:decisions.length});
  if(pending.size)schedule();
 }
 function markDirty(entry){
  entry.dirty=null;
  if(entry.visible)pending.add(entry);
 }
 function invalidate(){
  for(const entry of regions.values())markDirty(entry);
  if(pending.size)schedule();
 }
 function layoutChanged(){
  if(!observer||!webKitAnonymousText)return;
  for(const entry of regions.values()){
   if([...entry.parts.values()].some(part=>part.lines.length))markDirty(entry);
  }
  if(pending.size)schedule();
 }
 function scopedChange(event){
  const entry=regions.get(event.target.closest?.('.msg-content'));
  if(entry){markDirty(entry);if(entry.visible)schedule();}
 }
 function stop(){
  observer?.disconnect();observer=null;widthObserver?.disconnect();widthObserver=null;events?.abort();events=null;
  if(frame)cancelAnimationFrame(frame);frame=0;
  for(const entry of regions.values())clearParts(entry);
  if(highlight&&CSS.highlights.get(name)===highlight)CSS.highlights.delete(name);
  if(lineStyle)document.adoptedStyleSheets=document.adoptedStyleSheets.filter(sheet=>sheet!==lineStyle);
  lineStyle=null;highlight=null;box=null;regions.clear();pending.clear();joining.clear();rescan=false;
 }
 function modeChanged(){
  const active=appearance?.paper&&appearance.session&&!document.hidden&&document.documentElement.dataset.mimaEffectiveMode==='night';
  if(!active){if(observer)stop();return;}
  if(observer)return;
  box=document.getElementById('story-chat-box');if(!box)return;
  if(typeof Highlight==='function'&&CSS.highlights){highlight=new Highlight();highlight.priority=-1;CSS.highlights.set(name,highlight);}
  observer=new IntersectionObserver(entries=>{
   for(const item of entries){
    const entry=regions.get(item.target);if(!entry)continue;
    entry.visible=item.isIntersecting;
    if(entry.visible&&(!entry.dirty||entry.dirty.size))pending.add(entry);
   }
   if(pending.size)schedule();
  },{root:box,rootMargin:'144px 0px'});
  events=new AbortController();const {signal}=events;
  box.addEventListener('toggle',scopedChange,{capture:true,signal});
  box.addEventListener('load',scopedChange,{capture:true,signal});
  document.fonts?.addEventListener('loadingdone',layoutChanged,{signal});
  window.addEventListener('mima-font-selection-change',layoutChanged,{signal});
  document.addEventListener('mima-density-change',invalidate,{signal});
  window.addEventListener('resize',invalidate,{passive:true,signal});
  if(webKitAnonymousText&&typeof ResizeObserver==='function'){
   let priorWidth;
   widthObserver=new ResizeObserver(([entry])=>{
    const width=entry.contentRect.width;
    if(priorWidth!==undefined&&width!==priorWidth)layoutChanged();
    priorWidth=width;
   });
   widthObserver.observe(box);
  }
  rescan=true;schedule();
 }
 function setAppearance(session,generation,paper){
  if(appearance?.session===session&&appearance.generation===generation&&appearance.paper===paper)return;
  if(observer)stop();
  appearance={session,generation,paper};modeChanged();
 }
 function suspend(){appearance=null;if(observer)stop();}
 document.addEventListener('visibilitychange',modeChanged);
 window.addEventListener('pagehide',stop);
 window.addEventListener('pageshow',modeChanged);
 window.MimaReadingPaper=Object.freeze({declaration,setAppearance,suspend,modeChanged,active:()=>!!observer,layoutChanged,prepare,tail,commit,release});
})();
