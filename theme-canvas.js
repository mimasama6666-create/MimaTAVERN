/* The effective appearance owns the root canvas. Keyboard geometry has no lease. */
(() => {'use strict';
 const root=document.documentElement,body=document.body,shell=body.querySelector(':scope > .app-shell');
 const themeIds=new Set(['mima-global-css-style','mima-atelier-runtime-style']);
 const fields=['image','color','size','position','repeat','attachment','origin','clip','blend-mode'];
 const stats={syncs:0,styleReads:0,catalogBuilds:0,animationBuilds:0,geometryUpdates:0};let dirty=true,stylesDirty=true,frame=0,geometryFrame=0,backing=null,surface=null,grouped=false,lastPaint='';
 const dependencies={root:new Set(),body:new Set(),shell:new Set()},attributeDependencies=new Set(),variableDependencies=new Set();let broadClassDependency=false,paintSelectors=[],lastMatches='',colorDependency=false,probeHost=null,probeSelectors=[];
 const probeObserver=new ResizeObserver(()=>{if(matchesKey()!==lastMatches){dirty=true;schedule();}});
 const geometryOf=new WeakMap(),sheetCache=new WeakMap(),invalidSheets=new WeakSet();let cachedCss='';
 let restingBodyPaintFrame=null,shellViewportActive=root.clientWidth<900;
 const proxies=new Map();
 const ignoredClass=/^mima-(?:keyboard-|composer-keyboard$|viewport-zoomed$|settings-paint-guard$|editor-open$|atl-editing$)/;
 const styleOf=(el,pseudo)=>{stats.styleReads++;return getComputedStyle(el,pseudo);};
 function layers(value,delimiter=','){const out=[];let at=0,depth=0,quote='';for(let i=0;i<value.length;i++){const c=value[i];if(c==='\\'){i++;continue;}if(quote){if(c===quote)quote='';}else if(c==='"'||c==="'")quote=c;else if('([{'.includes(c))depth++;else if(')]}'.includes(c))depth--;else if(c===delimiter&&!depth){out.push(value.slice(at,i).trim());at=i+1;}}out.push(value.slice(at).trim());return out;}
 function authoredBackground(target){
  if([...target.style].some(n=>/^background(?:-|$)/.test(n)))return true;
  function walk(rules){for(const rule of rules){if(rule.type===4&&!matchMedia(rule.conditionText).matches)continue;if(rule.type===12&&!CSS.supports(rule.conditionText))continue;if(rule.style&&[...rule.style].some(n=>/^background(?:-|$)/.test(n)))try{if(target.matches(rule.selectorText))return true;}catch(_){}if(rule.cssRules&&walk(rule.cssRules))return true;}return false;}
  for(const id of themeIds){const tag=document.getElementById(id);if(!tag?.sheet||tag.sheet.disabled||tag.media&&!matchMedia(tag.media).matches)continue;try{if(walk(tag.sheet.cssRules))return true;}catch(_){} }return false;
 }
 // CSSOM serialization can erase a var() shorthand when another longhand
 // overrides part of it. Recover only these incomplete rules from mounted text,
 // then overlay nonempty live CSSOM edits (including explicit removals).
 const rawCache=new WeakMap();
 const normalHeader=value=>value.replace(/\/\*[\s\S]*?\*\//g,'').replace(/\s+/g,' ').replace(/\s*([:,>+~=])\s*/g,'$1').trim();
 function rawCatalog(node){const text=node.textContent,cached=rawCache.get(node);if(cached?.text===text)return cached.map;const map=new Map();
  function scan(src,parents=[]){let start=0,quote='',comment=false,round=0,square=0;for(let i=0;i<src.length;i++){const c=src[i],n=src[i+1];if(comment){if(c==='*'&&n==='/'){comment=false;i++;}continue;}if(quote){if(c==='\\'){i++;continue;}if(c===quote)quote='';continue;}if(c==='/'&&n==='*'){comment=true;i++;continue;}if(c==='"'||c==="'"){quote=c;continue;}if(c==='(')round++;else if(c===')')round--;else if(c==='[')square++;else if(c===']')square--;if(round||square)continue;if(c===';'){start=i+1;continue;}if(c!=='{')continue;
    const end=findMatchingBrace(src,i);if(end<0)break;const header=normalHeader(src.slice(start,i)),body=src.slice(i+1,end),path=[...parents,header];map.set(path.join('\n'),body);if(!/^--/.test(header))scan(body,path);i=end;start=end+1;
  }}scan(text);rawCache.set(node,{text,map});return map;
 }
 function restoredStyle(rule){const style=rule.style,current=style?.cssText||'';if(!/(?:^|;)\s*[\w-]+\s*:\s*(?:!important\s*)?(?:;|$)/.test(current))return current;
  const node=rule.parentStyleSheet?.ownerNode;if(!node||node.tagName!=='STYLE')return current;const path=[];for(let row=rule;row;row=row.parentRule){const header=row.selectorText||row.keyText||row.cssText.slice(0,row.cssText.indexOf('{'));path.unshift(normalHeader(header));}
  const raw=rawCatalog(node).get(path.join('\n'));if(raw===undefined)return current;
  const probe=document.createElement('div').style;probe.cssText=raw;const keys=new Set([...style]),removed=[...probe].filter(n=>!keys.has(n)).map(n=>n+':initial;').join('');
  const live=layers(current,';').filter(part=>{const values=layers(part,':');return values.length>1&&values.slice(1).join(':').trim()!=='';}).join(';');return raw+';'+live+';'+removed;
 }
 function serializeRule(rule){if(rule.style){const text=restoredStyle(rule);if(rule.selectorText&&rule.cssRules?.length)return rule.selectorText+'{'+text+';'+[...rule.cssRules].map(serializeRule).join('\n')+'}';if(text!==rule.style.cssText){const header=rule.selectorText||rule.keyText||rule.cssText.slice(0,rule.cssText.indexOf('{'));return header+'{'+text+'}';}return rule.cssText;}if(rule.cssRules)return rule.cssText.slice(0,rule.cssText.indexOf('{'))+'{'+[...rule.cssRules].map(serializeRule).join('\n')+'}';return rule.cssText;}
 const sourceTag=document.createElement('style');sourceTag.id='mima-theme-canvas-source';document.head.append(sourceTag);
 const mediaQueries=new Map();let backgroundAnimations=[];
 let inlineBackground='',probeCss='',catalogSelectors=[],catalogVariables=new Set(),catalogColor=false,dependenciesDirty=false,nativeStructure=false;
 // CSSOM expands a variable shorthand into longhands whose individual values
 // can be empty. Keep the actual shorthand and authored background declarations.
 const backgroundText=text=>layers(text||'',';').filter(part=>/^background(?:-|\s*:)/i.test(layers(part,':')[0].trim()+':')).join(';');
 const inlinePaint=el=>backgroundText(el.getAttribute('style')||el.style.cssText);
 const refs=value=>[...String(value).matchAll(/var\(\s*(--[\w-]+)/g)].map(m=>m[1]);
 function sourceRules(){
  if(!stylesDirty){if(dependenciesDirty)refreshDependencies();updateInline();return;}stylesDirty=false;stats.catalogBuilds++;
  dependencies.root.clear();dependencies.body.clear();dependencies.shell.clear();attributeDependencies.clear();variableDependencies.clear();broadClassDependency=false;colorDependency=false;
  const usedMedia=new Set();let entry;
  const declarations=(style,pseudo=false,rule=null)=>{const selected=layers(rule?restoredStyle(rule):style.cssText,';').filter(part=>{const n=layers(part,':')[0].trim().toLowerCase();return /^background(?:-|$)/.test(n)||pseudo&&n.startsWith('--')||pseudo&&/^(?:color$|font(?:-|$)|animation(?:-|$)|transition(?:-|$)|opacity$|filter$|transform(?:-|$)|translate$|rotate$|scale$|perspective(?:-|$)|offset(?:-|$)|mix-blend-mode$|isolation$|contain$|zoom$|z-index$|will-change$|position$|inset(?:-|$)|top$|bottom$|left$|right$|width$|height$|min-|max-|margin(?:-|$)|padding(?:-|$)|box-sizing$)/.test(n);});return selected.length?selected.join(';')+';':'';};
  function capture(selector,text,pseudoText,pseudo,style){
   const names=[...style],context=names.some(name=>/^(?:animation(?:-[\w-]+)?|opacity|isolation|filter|backdrop-filter|transform|translate|rotate|scale|perspective|contain|position|z-index|zoom|will-change)$/.test(name));
   const values=layers(style.cssText,';').map(part=>{const colon=part.indexOf(':');return [part.slice(0,colon).trim(),part.slice(colon+1)];}).filter(([name])=>name==='color'||name.startsWith('--'));
   entry.selectors.push({selector,background:!!text,pseudo:!!pseudo,context,contract:names.some(name=>name.startsWith('--mima-keyboard-root-')),values,color:names.includes('color')});
   if(/\bcurrentColor\b/i.test(text+(pseudo?pseudoText:'')))entry.currentColor=true;
   const bodyAt=selector.lastIndexOf('body'),rootAt=Math.max(selector.lastIndexOf('html'),selector.lastIndexOf(':root'));
   const add=(target,text)=>{for(const m of text.matchAll(/\.([\w-]+)/g))entry[target].add(m[1]);};
   const shellAt=selector.lastIndexOf('.app-shell');if(shellAt>=0)add('shell',selector.slice(shellAt));
   if(bodyAt>=0){add('root',selector.slice(0,bodyAt));add('body',selector.slice(bodyAt));}
   else if(rootAt>=0)add('root',selector);else{add('root',selector);add('body',selector);}
   for(const m of selector.matchAll(/\[([\w-]+)/g))entry.attributes.add(m[1]);
   if(/\[class(?:[~|^$*]?=|\])|:has\(/.test(selector))entry.broad=true;
  }
  function possible(selector){
   let last='',depth=0,square=0,quote='',compounds=0;
   for(let i=0;i<selector.length;i++){const c=selector[i];if(quote){last+=c;if(c==='\\')last+=selector[++i]||'';else if(c===quote)quote='';continue;}if(c==='"'||c==="'")quote=c;if(c==='(')depth++;else if(c===')')depth--;else if(c==='[')square++;else if(c===']')square--;
    if(!depth&&!square&&/[>+~\s]/.test(c)){if(last.trim()){compounds++;last='';}}else last+=c;
   }
   return /^(?:body|html)(?=[.#[:]|$)|^:root|^\.app-shell(?=[.#[:]|$)|^:(?:is|where)\([^)]*(?:body|html|:root|\.app-shell)/.test(last)||!compounds&&!/^[a-z][\w-]*/i.test(last);
  }


  function potential(selector){let out='';for(let i=0;i<selector.length;i++){if(selector[i]!==':'){out+=selector[i];continue;}const m=/^:([\w-]+)/.exec(selector.slice(i));if(!m){out+=selector[i];continue;}if(['root','scope'].includes(m[1])){out+=m[0];i+=m[0].length-1;continue;}i+=m[0].length-1;if(selector[i+1]==='('){let depth=1,quote='';i+=2;for(;i<selector.length&&depth;i++){const c=selector[i];if(c==='\\'){i++;continue;}if(quote){if(c===quote)quote='';}else if(c==='"'||c==="'")quote=c;else if(c==='(')depth++;else if(c===')')depth--;}i--;}}return out.trim()||'*';}
  function walk(rules,parent=''){let out='';for(const rule of rules){
   if(rule.type===3&&rule.styleSheet){try{let inner=walk(rule.styleSheet.cssRules,parent);if(rule.media?.mediaText)inner='@media '+rule.media.mediaText+'{'+inner+'}';if(rule.layerName!==undefined&&rule.layerName!==null)inner='@layer '+rule.layerName+'{'+inner+'}';out+=inner;}catch(_){}continue;}
   if(rule.cssRules&&!rule.style){if(rule.name==='mima-theme-canvas')continue;const inner=walk(rule.cssRules,parent);if(inner){const prefix=rule.cssText.slice(0,rule.cssText.indexOf('{'));out+=prefix+'{'+inner+'}';if(rule.type===4){usedMedia.add(rule.conditionText);entry.media.add(rule.conditionText);if(!mediaQueries.has(rule.conditionText)){const q=matchMedia(rule.conditionText),fn=()=>{dirty=true;schedule();};q.addEventListener?.('change',fn);mediaQueries.set(rule.conditionText,{q,fn});}}}continue;}
   if(!rule.style||!rule.selectorText)continue;const selectors=layers(rule.selectorText).map(x=>parent?x.includes('&')?x.replaceAll('&',':is('+parent+')'):':is('+parent+') '+x:x),text=declarations(rule.style,false,rule),pseudoText=declarations(rule.style,true,rule);
   if(text||pseudoText||/::?(?:before|after)/.test(rule.selectorText)&&[...rule.style].some(name=>['display','visibility','content'].includes(name)))for(const selector of selectors){const pseudo=/::?(before|after)\s*$/.exec(selector),base=pseudo?selector.slice(0,pseudo.index):selector;try{if(!possible(base)&&!body.matches(base)&&!body.matches(potential(base)))continue;}catch(_){continue;}
    capture(base,text,pseudoText,pseudo,rule.style);for(const m of (text+(pseudo||[...rule.style].some(name=>/^(?:animation(?:-[\w-]+)?|opacity|isolation|filter|transform|translate|rotate|scale|perspective|contain|position|zoom)$/.test(name))?pseudoText:'')).matchAll(/var\(\s*(--[\w-]+)/g))entry.variables.add(m[1]);
    const suffix=pseudo?'>:where(#mima-keyboard-theme-underlay)>:where(.mima-theme-canvas-pseudo-plane)>div:where([data-mima-canvas-pseudo="'+pseudo[1]+'"])':'>:where(#mima-keyboard-theme-underlay) > :where(.mima-theme-canvas-surface:not([data-mima-canvas-shell]))';
    if(pseudo?pseudoText:text)out+=':is('+base+')'+suffix+'{'+(pseudo?pseudoText:text)+'}';
   }
   if(rule.cssRules?.length)out+=walk(rule.cssRules,selectors.join(','));
  }return out;}
  const selected=[];let css='';for(const sheet of document.styleSheets){if(sheet.disabled||sheet.ownerNode===sourceTag||sheet.ownerNode?.matches?.('[data-mima-display-sheet],[data-mima-display-guard],[data-mima-display-boundary-layer]')||themeIds.has(sheet.ownerNode?.id)&&sheet.media?.mediaText&&!matchMedia(sheet.media.mediaText).matches)continue;
   entry=sheetCache.get(sheet);
   if(!entry||invalidSheets.has(sheet)){entry={root:new Set(),body:new Set(),shell:new Set(),attributes:new Set(),variables:new Set(),media:new Set(),broad:false,currentColor:false,text:'',selectors:[]};try{entry.text=walk(sheet.cssRules);}catch(error){if(error.name!=='SecurityError')throw error;}sheetCache.set(sheet,entry);invalidSheets.delete(sheet);}
   selected.push(...entry.selectors);for(const name of entry.root)dependencies.root.add(name);for(const name of entry.body)dependencies.body.add(name);for(const name of entry.shell)dependencies.shell.add(name);for(const name of entry.attributes)attributeDependencies.add(name);for(const name of entry.variables)variableDependencies.add(name);broadClassDependency ||= entry.broad;colorDependency ||= entry.currentColor;
   for(const condition of entry.media){usedMedia.add(condition);if(!mediaQueries.has(condition)){const q=matchMedia(condition),fn=()=>{dirty=true;schedule();};q.addEventListener?.('change',fn);mediaQueries.set(condition,{q,fn});}}
   css+=sheet.media?.mediaText?'@media '+sheet.media.mediaText+'{'+entry.text+'}':entry.text;
  }
  // Follow only the references reachable from actual paint declarations. CSS
  // still resolves values, fallbacks, importance and inheritance itself.
  catalogSelectors=selected;catalogVariables=new Set(variableDependencies);catalogColor=colorDependency;
  refreshDependencies();
  cachedCss=css;updateInline();
  for(const [key,{q,fn}]of mediaQueries)if(!usedMedia.has(key)){q.removeEventListener?.('change',fn);mediaQueries.delete(key);}
 }
 function refreshDependencies(){
  dependenciesDirty=false;
  variableDependencies.clear();for(const name of catalogVariables)variableDependencies.add(name);colorDependency=catalogColor;
  const inline=[root,body,shell].filter(Boolean).flatMap(el=>[...el.style].map(name=>[name,el.style.getPropertyValue(name)]));
  const values=[...catalogSelectors.flatMap(row=>row.values),...inline.filter(([name])=>name==='color'||name.startsWith('--'))];
  function add(value){for(const name of refs(value))variableDependencies.add(name);if(/\bcurrentColor\b/i.test(value))colorDependency=true;}
  for(const [name,value]of inline)if(/^background(?:-|$)|^--mima-keyboard-root-/.test(name))add(value);
  for(const el of [root,body,shell].filter(Boolean)){add(el.style.getPropertyValue('background'));add(inlinePaint(el));}
  for(const row of catalogSelectors)for(const [name,value]of row.values)if(name.startsWith('--mima-keyboard-root-'))add(value);
  let previous;do{previous=variableDependencies.size+Number(colorDependency);for(const [name,value]of values)if(variableDependencies.has(name)||colorDependency&&name==='color')add(value);}while(previous!==variableDependencies.size+Number(colorDependency));
  paintSelectors=catalogSelectors.filter(row=>row.background||row.pseudo||row.contract||row.context||colorDependency&&row.color||row.values.some(([name])=>variableDependencies.has(name)));
  // An injected body child cannot preserve structural selector truth. In
  // that narrow case let the native document keep painting, as for native
  // composited decorations; neither a probe nor a backing changes its tree.
  nativeStructure=paintSelectors.some(row=>/:(?:first|last|only|nth|nth-last)-(?:child|of-type)\b|:empty\b|:has\([^)]*[+~]/i.test(row.selector));
  lastMatches=matchesKey();
  updateProbes();
 }
 // Native selector invalidation, including descendant changes, drives tiny
 // layout probes. No observer or scan of the story subtree is installed.
 function updateProbes(){
  const selectors=nativeStructure?[]:[...new Set(paintSelectors.map(row=>row.selector).filter(selector=>/:has\(/i.test(selector)))];
  if(selectors.length===probeSelectors.length&&selectors.every((v,i)=>v===probeSelectors[i]))return;
  probeSelectors=selectors;probeObserver.disconnect();probeHost?.remove();probeHost=null;probeCss='';
  if(!selectors.length)return;
  probeHost=document.createElement('mima-canvas-dependency-probes');probeHost.setAttribute('aria-hidden','true');
  probeHost.style.cssText='all:initial!important;display:block!important;position:fixed!important;inset:0 auto auto 0!important;width:0!important;height:0!important;contain:strict!important;overflow:hidden!important;visibility:hidden!important;pointer-events:none!important';
  // Keep observation inside the existing canvas backing. Shadow children
  // cannot become additional matches of the author's document selectors.
  const shadow=probeHost.attachShadow({mode:'closed'});
  selectors.forEach((selector,i)=>{
   const probe=document.createElement('mima-canvas-dependency-probe');probe.dataset.mimaCanvasProbe=String(i);
   probe.style.cssText='all:initial!important;display:block!important;position:absolute!important;box-sizing:content-box!important;width:var(--mima-canvas-probe-w-'+i+',1px)!important;height:var(--mima-canvas-probe-h-'+i+',1px)!important';
   shadow.append(probe);
   const tail='>:where(#mima-keyboard-theme-underlay)>:where(mima-canvas-dependency-probes)';
   probeCss+=':is('+selector+')'+tail+'{--mima-canvas-probe-w-'+i+':2px!important}'+':is('+selector+')>body'+tail+'{--mima-canvas-probe-h-'+i+':2px!important}';
   probeObserver.observe(probe);
  });
  ensureBacking().append(probeHost);
 }
 function updateInline(){
  inlineBackground=inlinePaint(body);
  const css=cachedCss+probeCss+(inlineBackground?'body > :where(#mima-keyboard-theme-underlay) > .mima-theme-canvas-surface:not([data-mima-canvas-shell]){'+inlineBackground+';}':'');
  if(sourceTag.textContent!==css){rawCache.delete(sourceTag);sourceTag.textContent=css;}
 }
 function syncBackgroundAnimations(){
  const next=[];
  const paintOwner=surface?.hasAttribute('data-mima-canvas-shell')?shell:body;
  if(surface)for(const original of paintOwner.getAnimations()){if(original.effect?.target!==paintOwner||original.effect?.pseudoElement)continue;const frames=original.effect.getKeyframes();if(!frames.some(f=>Object.keys(f).some(k=>/^background/.test(k))))continue;
   const selected=frames.map(f=>Object.fromEntries(Object.entries(f).filter(([key])=>/^background/.test(key)||['offset','easing','composite'].includes(key)).map(([key,value])=>[key,paintOwner===shell&&/^background(?:Size|Position)/.test(key)&&typeof value==='string'?value.replace(/(-?(?:\d*\.)?\d+)px\b/g,(_,n)=>(Number(n)*zoomOf(shell))+'px'):value])));
   const key=JSON.stringify([selected,original.effect.getTiming()]);let row=backgroundAnimations.find(item=>item.original===original&&item.key===key&&item.target===surface);
   if(!row){const animation=surface.animate(selected,original.effect.getTiming());animation.playbackRate=original.playbackRate;animation.currentTime=original.currentTime;if(original.playState==='paused')animation.pause();row={original,animation,key,target:surface};stats.animationBuilds++;}next.push(row);
  }
  for(const row of backgroundAnimations)if(!next.includes(row))row.animation.cancel();backgroundAnimations=next;
 }
 function reconcileBackground(target,native){
  const actual=styleOf(target);for(const name of fields){const property='background-'+name,expected=native.getPropertyValue(property);if(actual.getPropertyValue(property)!==expected)target.style.setProperty(property,expected);}
 }
 function syncMotion(){body.getAnimations();for(const {original,animation}of backgroundAnimations){if(original.playState==='paused'&&animation.playState!=='paused')animation.pause();else if(original.playState==='running'&&animation.playState==='paused')animation.play();if(original.currentTime!==null)animation.currentTime=original.currentTime;}}
 function ensureBacking(){if(backing?.isConnected)return backing;backing=document.createElement('div');backing.id='mima-keyboard-theme-underlay';backing.setAttribute('aria-hidden','true');body.prepend(backing);return backing;}
 // Computed colors can be rgb(), color(), lab(), etc. Their alpha is either
 // the final legacy comma component or the top-level slash component.
 function colorAlpha(color){
  if(color==='transparent')return 0;const start=color.indexOf('(');if(start<0)return 1;
  const args=color.slice(start+1,-1),slash=layers(args,'/'),comma=layers(args);
  const alpha=slash.length>1?slash.at(-1):comma.length===4?comma[3]:null;
  if(alpha===null)return 1;const value=alpha.trim();return value.endsWith('%')?Number(value.slice(0,-1))/100:Number(value);
 }
 const transparent=color=>colorAlpha(color)===0;
 function decorationKind(css,side){
  if(css.display==='none'||css.visibility!=='visible'||Number(css.opacity)===0||!['""',"''"].includes(css.content)||css.backgroundImage==='none'&&transparent(css.backgroundColor)||!['fixed','absolute'].includes(css.position))return null;
  const z=css.zIndex==='auto'?0:Number(css.zIndex);
  // Positive foregrounds and ::after overlays retain their authored stacking.
  if(z>0||side==='after'&&z===0||css.mixBlendMode!=='normal'||css.backdropFilter&&css.backdropFilter!=='none'||css.webkitBackdropFilter&&css.webkitBackdropFilter!=='none'||css.boxShadow!=='none'||[css.borderTopWidth,css.borderBottomWidth,css.borderLeftWidth,css.borderRightWidth].some(v=>parseFloat(v)!==0))return null;
  const w=parseFloat(css.width),h=parseFloat(css.height);
  return css.top==='0px'&&css.left==='0px'&&w>=root.clientWidth-1&&h>=Math.max(root.clientHeight,innerHeight)-1?'wallpaper':'decoration';
 }
 function syncPseudos(project=true){
  const native=[];
  for(const side of ['before','after']){
   const css=styleOf(body,'::'+side),eligible=project&&styleOf(body).transform==='none'?decorationKind(css,side):null;
   if(!eligible){proxies.get(side)?.parentElement?.remove();proxies.delete(side);root.removeAttribute('data-mima-canvas-'+side);continue;}
   // Leave composited/blended foreground decorations in their authored place.
   // Only the wallpaper paint moves; borders/content and local ornaments stay.
   let proxy=proxies.get(side);if(!proxy){proxy=document.createElement('div');proxy.className='mima-keyboard-theme-overlay';proxy.dataset.mimaCanvasPseudo=side;const plane=document.createElement('div');plane.className='mima-theme-canvas-pseudo-plane';plane.append(proxy);ensureBacking().append(plane);proxies.set(side,proxy);}
   for(const n of [...proxy.style])if(/^background(?:-|$)/.test(n))proxy.style.removeProperty(n);
   native.push({side,proxy,css,animations:body.getAnimations().filter(a=>a.effect?.pseudoElement==='::'+side||a.effect?.target?.type==='::'+side)});
   geometryOf.set(proxy,{css:plainStyle(css),position:css.position});proxy.style.setProperty('position','absolute','important');
   proxy.dataset.mimaCanvasKind=eligible;proxy.dataset.mimaCanvasZ=css.zIndex==='auto'?'0':css.zIndex;root.setAttribute('data-mima-canvas-'+side,'');
  }
  if(!proxies.size&&!grouped&&!probeHost){backing?.remove();backing=null;surface=null;root.removeAttribute('data-mima-canvas-overlay');}else root.setAttribute('data-mima-canvas-overlay','');
  // Align existing CSS animation timelines once at an appearance commit.
  for(const row of native){for(const a of row.proxy.getAnimations()){const old=row.animations.find(x=>x.animationName===a.animationName);if(old&&old.currentTime!==null)a.currentTime=old.currentTime;}reconcileBackground(row.proxy,row.css);}
 }
 const ignoredSheet=node=>node===sourceTag||node?.matches?.('[data-mima-display-sheet],[data-mima-display-guard],[data-mima-display-boundary-layer]');
 const styleNode=node=>node?.nodeType===1&&node.matches?.('style,link[rel="stylesheet"]')&&!ignoredSheet(node);
 const dependencyTarget=node=>node===root?'root':node===shell?'shell':'body';
 function changedClasses(oldValue,node){const old=new Set(String(oldValue||'').split(/\s+/)),now=new Set(node.classList);return [...new Set([...old,...now])].filter(name=>name&&old.has(name)!==now.has(name)&&(!ignoredClass.test(name)||broadClassDependency||dependencies[dependencyTarget(node)].has(name)));}
 function styleChanged(record){const before=document.createElement('span').style;before.cssText=record.oldValue||'';const now=record.target.style;
  if(before.getPropertyValue('background')!==now.getPropertyValue('background')||before.getPropertyPriority('background')!==now.getPropertyPriority('background')||backgroundText(record.oldValue)!==inlinePaint(record.target))return true;
  return [...new Set([...before,...now])].some(name=>!name.startsWith('--mima-root-paint-')&&(/^background(?:-|$)|^--mima-keyboard-root-/.test(name)||record.target===body&&/^(?:opacity|isolation|filter|backdrop-filter|transform|perspective|contain|position|z-index|zoom)$/.test(name)||variableDependencies.has(name)||colorDependency&&name==='color')&&(before.getPropertyValue(name)!==now.getPropertyValue(name)||before.getPropertyPriority(name)!==now.getPropertyPriority(name)));}
 function matchesKey(){return paintSelectors.map(row=>{try{return (root.matches(row.selector)?'r':'')+(body.matches(row.selector)?'b':'')+(shell?.matches(row.selector)?'s':'');}catch(_){return '';}}).join('|');}
 function relevant(record){
  if(record.type==='attributes'){
   if(record.target===root&&record.attributeName==='data-mima-root-paint-frame')return false;
   if(record.target===root||record.target===body||record.target===shell){if(record.attributeName==='class'){const names=changedClasses(record.oldValue,record.target);return names.length&&(broadClassDependency||names.some(name=>dependencies[dependencyTarget(record.target)].has(name)))&&matchesKey()!==lastMatches;}if(record.attributeName==='style')return styleChanged(record);return record.oldValue!==record.target.getAttribute(record.attributeName);}
   return styleNode(record.target);
  }
  const tag=record.target.nodeType===1?record.target:record.target.parentElement;
  return styleNode(tag)||[...record.addedNodes,...record.removedNodes].some(styleNode);
 }
 function consume(records){
  let appearance=false;
  for(const r of records){const node=r.target.nodeType===1?r.target:r.target.parentElement;
   if((r.target===root||r.target===body||r.target===shell)&&r.type==='attributes'){
    if(r.attributeName==='class'&&r.target===root&&String(r.oldValue||'').split(/\s+/).includes('mima-settings-paint-guard')!==root.classList.contains('mima-settings-paint-guard'))syncMotion();
    if(relevant(r)){appearance=true;if(r.attributeName==='style')dependenciesDirty=true;}else if(r.attributeName==='style'){const old=document.createElement('span').style;old.cssText=r.oldValue||'';if(['zoom','transform','translate','rotate','scale','position','width','height','padding','border-width'].some(name=>old.getPropertyValue(name)!==r.target.style.getPropertyValue(name)))scheduleGeometry();}
   }else if(relevant(r)){if(node?.tagName==='STYLE')rawCache.delete(node);if(node?.sheet)invalidSheets.add(node.sheet);for(const added of r.addedNodes||[])if(styleNode(added)){if(added.sheet)invalidSheets.add(added.sheet);if(added.tagName==='LINK')added.addEventListener('load',()=>{if(added.sheet)invalidSheets.add(added.sheet);stylesDirty=true;dirty=true;schedule();},{once:true});}stylesDirty=true;appearance=true;}
  }
  if(appearance)dirty=true;
 }
 const observer=new MutationObserver(records=>{consume(records);if(dirty)schedule();});
 observer.observe(document.head,{subtree:true,childList:true,characterData:true,attributes:true,attributeOldValue:true,attributeFilter:['media','disabled']});
 function observeAppearance(){observer.observe(root,{attributes:true,attributeOldValue:true,attributeFilter:[...new Set(['data-mima-theme','data-mima-selected-theme','data-mima-effective-mode','class','style',...attributeDependencies])]});for(const el of [body,shell].filter(Boolean))observer.observe(el,{attributes:true,attributeOldValue:true,attributeFilter:[...new Set(['class','style',...attributeDependencies])]});}
 observeAppearance();
 function plainStyle(css){const values={};for(const name of ['position','transform','transformOrigin','translate','rotate','scale','perspective','filter','contain','willChange','boxSizing','width','height','zoom',...['Top','Right','Bottom','Left'].flatMap(side=>['padding'+side,'border'+side+'Width'])])values[name]=css[name];return values;}
 function boxSize(css,node){const number=name=>parseFloat(css[name])||0;let width=parseFloat(css.width),height=parseFloat(css.height);if(css.boxSizing!=='border-box'){width+=number('paddingLeft')+number('paddingRight')+number('borderLeftWidth')+number('borderRightWidth');height+=number('paddingTop')+number('paddingBottom')+number('borderTopWidth')+number('borderBottomWidth');}return {width:Number.isFinite(width)?width:node.offsetWidth,height:Number.isFinite(height)?height:node.offsetHeight};}
 function zoomOf(node){if(Number(node.currentCSSZoom)>0)return Number(node.currentCSSZoom);let zoom=1;for(let p=node;p;p=p.parentElement)zoom*=parseFloat(getComputedStyle(p).zoom)||1;return zoom;}
 function frameFor(rect,size,linear){const corners=[[0,0],[size.width,0],[size.width,size.height],[0,size.height]].map(([x,y])=>new DOMPoint(x,y).matrixTransform(linear)),left=Math.min(...corners.map(p=>p.x)),top=Math.min(...corners.map(p=>p.y));return new DOMMatrix([linear.a,linear.b,linear.c,linear.d,rect.left-left,rect.top-top]);}
 // Map a native root background from its layout positioning area to the
 // visible shell frame. Keep the paint extending to the layout viewport's
 // lower edge (including the area underneath the native keyboard accessory).
 // Do not resize the document, remount the theme or change its authored CSS.
 let rootPaintKey='';
 const paintFrameVars=['--mima-root-paint-size','--mima-root-paint-x','--mima-root-paint-y'];
 function clearRootFrame(){rootPaintKey='';root.removeAttribute('data-mima-root-paint-frame');for(const n of paintFrameVars)root.style.removeProperty(n);}
 function percentInFrame(value,delta){
  if(!delta)return value;
  return value.replace(/(-?(?:\d*\.)?\d+)%/g,(_,number)=>`calc(${number}% + ${Number(number)*delta/100}px)`);
 }
 function positionInFrame(value,delta,origin){
  value=value.trim();const edge=/^(left|right|top|bottom|center)(?:\s+(.*))?$/.exec(value);
  if(edge){const [,side,distance]=edge;value=side==='center'?'50%':side==='right'||side==='bottom'?distance?`calc(100% - ${distance})`:'100%':distance||'0%';}
  const mapped=percentInFrame(value,delta);return origin?`calc(${mapped} + ${origin}px)`:mapped;
 }
 function sizeInFrame(value,dx,dy){return layers(value).map(part=>{
  const axes=layers(part.trim(),' ').map(s=>s.trim()).filter(Boolean);
  if(axes.length===0||axes[0]==='cover'||axes[0]==='contain')return part.trim();
  return [percentInFrame(axes[0],dx),percentInFrame(axes[1]||'auto',dy)].join(' ');
 }).join(', ');}
 function updateRootFrame(){
  const source=root.getAttribute('data-mima-canvas-source'),v=window.visualViewport;
  if(!root.hasAttribute('data-mima-canvas-ready')||!root.hasAttribute('data-mima-shell-wallpaper')&&!['contract','body-root','shell-root'].includes(source)||!v||Math.abs((v.scale||1)-1)>.001||root.clientWidth>=900){if(rootPaintKey)clearRootFrame();return;}
  const width=root.clientWidth,height=root.clientHeight,left=Number(v.offsetLeft)||0,top=Number(v.offsetTop)||0;
  const viewWidth=Math.min(width,Number(v.width)||width),viewHeight=Number(v.height)||height;
  if(!(width>0&&height>0&&viewWidth>0&&viewHeight>0))return;
  // Native layout can retain the full height or shrink on IME. Honor both:
  // no stored resting height and no guessed keyboard/accessory pixel count.
  const dx=viewWidth-width,dy=Math.max(viewHeight,height-top)-height;
  if(Math.abs(dx)<.5&&Math.abs(dy)<.5&&Math.abs(left)<.5&&Math.abs(top)<.5){if(rootPaintKey)clearRootFrame();return;}
  const key=[source,width,height,viewWidth,viewHeight,left,top].join(':');if(key===rootPaintKey)return;
  root.removeAttribute('data-mima-root-paint-frame');
  const css=getComputedStyle(root),values=[sizeInFrame(css.backgroundSize,dx,dy),layers(css.backgroundPositionX).map(p=>positionInFrame(p,dx,left)).join(', '),layers(css.backgroundPositionY).map(p=>positionInFrame(p,dy,top)).join(', ')];
  if(!CSS.supports('background-size',values[0])||!CSS.supports('background-position-x',values[1])||!CSS.supports('background-position-y',values[2])){clearRootFrame();return;}
  for(let i=0;i<paintFrameVars.length;i++)root.style.setProperty(paintFrameVars[i],values[i]);
  root.setAttribute('data-mima-root-paint-frame','');rootPaintKey=key;
 }
 function updateGeometry(){
  geometryFrame=0;const mobile=root.clientWidth<900;if(mobile!==shellViewportActive){shellViewportActive=mobile;dirty=true;schedule();}if(root.hasAttribute('data-mima-shell-wallpaper')){copyShellPaint(getComputedStyle(shell));syncBackgroundAnimations();}updateRootFrame();if(!backing)return;stats.geometryUpdates++;
  const bs=getComputedStyle(body),size=boxSize(bs,body),z=zoomOf(body);let linear=new DOMMatrix(bs.transform==='none'?undefined:bs.transform);
  // The artwork is measured in the stable physical screen frame, not the
  // temporary keyboard/accessory viewport height. Some iOS WebViews report a
  // narrower visible width even at scale 1; match the story shell in that case.
  const v=window.visualViewport,scale=Number(v?.scale)>0?Number(v.scale):1;
  const visibleWidth=Number(v?.width)>0?Number(v.width):innerWidth;
  const canvasWidth=Math.abs(scale-1)>.001?innerWidth:Math.min(innerWidth,visibleWidth);
  const viewportLeft=Number(v?.offsetLeft)||0,viewportTop=Number(v?.offsetTop)||0;
  if(!linear.is2D)return;linear=new DOMMatrix().scale(z).multiply(linear);
  const bodyFrame=frameFor(body.getBoundingClientRect(),size,linear),fixedBlock=bs.transform!=='none'||bs.filter!=='none'||bs.perspective!=='none'||/layout|paint|strict|content/.test(bs.contain)||/(?:transform|filter|perspective)/.test(bs.willChange);
  backing.style.transform='none';backing.style.width=canvasWidth+'px';
  const br=backing.getBoundingClientRect(),backSize=boxSize(getComputedStyle(backing),backing),basis=fixedBlock?linear:new DOMMatrix().scale(z),backFrame=frameFor(br,backSize,basis);
  const composerFocused=!!document.activeElement?.matches?.('#story-input,#director-note,#mima-compose-expanded-input');
  const accessoryActive=root.classList.contains('mima-composer-keyboard')||composerFocused||(Math.abs(scale-1)<.001&&Number(v?.height)>0&&innerHeight-Number(v.height)>70);
  // Remember the authored body's resting dimensions. A custom deliberately
  // short body must not be stretched to full-screen simply by this fix.
  if(!restingBodyPaintFrame||Math.abs(restingBodyPaintFrame.layoutWidth-innerWidth)>2){
   restingBodyPaintFrame={layoutWidth:innerWidth,height:accessoryActive?Math.max(size.height,backSize.height/z):size.height};
  }else if(!accessoryActive){restingBodyPaintFrame.height=size.height;}
  // A visual viewport can pan without pinch zoom (iOS caret and accessory bar).
  // Compensate its origin while preserving artwork dimensions; never rebuild
  // the image or use the keyboard-obscured visualViewport.height as its height.
  const view=new DOMMatrix([1/scale,0,0,1/scale,viewportLeft,viewportTop]);
  const intoCanvas=view.inverse();
  const inverse=backFrame.inverse().multiply(view);
  backing.style.transformOrigin='0 0';backing.style.transform=[inverse.a,inverse.b,inverse.c,inverse.d,inverse.e,inverse.f].every(Number.isFinite)&&!inverse.isIdentity?inverse.toString():'none';
  const plane=(node,frame,width,height)=>{node.style.left='0px';node.style.top='0px';node.style.right='auto';node.style.bottom='auto';node.style.width=Math.max(0,width)+'px';node.style.height=Math.max(0,height)+'px';node.style.transformOrigin='0 0';if(frame.a===1&&frame.b===0&&frame.c===0&&frame.d===1){node.style.left=frame.e+'px';node.style.top=frame.f+'px';node.style.transform='none';}else node.style.transform=frame.toString();};
  if(surface){
   const contract=surface.hasAttribute('data-mima-canvas-contract'),shellPaint=surface.hasAttribute('data-mima-canvas-shell'),viewportPaint=contract||shellPaint;
   surface.style.fontSize=viewportPaint?'1rem':'inherit';if(viewportPaint){surface.style.padding='0';surface.style.borderWidth='0';}
   const surfaceWidth=viewportPaint?canvasWidth:size.width;
   const surfaceHeight=viewportPaint?backSize.height:(accessoryActive?Math.max(size.height,restingBodyPaintFrame.height):size.height||backSize.height/z);
   plane(surface,viewportPaint?new DOMMatrix():intoCanvas.multiply(bodyFrame),surfaceWidth,surfaceHeight);
   if(!viewportPaint){surface.style.boxSizing='border-box';for(const side of ['Top','Right','Bottom','Left']){surface.style['padding'+side]=bs['padding'+side];surface.style['border'+side+'Width']=bs['border'+side+'Width'];surface.style['border'+side+'Style']='solid';surface.style['border'+side+'Color']='transparent';}}
  }
  for(const proxy of proxies.values()){
   const info=geometryOf.get(proxy);if(!info)continue;
   const local=info.position!=='fixed'&&(bs.position!=='static'||fixedBlock),frame=local?bodyFrame.translate(body.clientLeft,body.clientTop):new DOMMatrix().translate(info.position==='fixed'?0:-scrollX,info.position==='fixed'?0:-scrollY).scale(z);
   plane(proxy.parentElement,intoCanvas.multiply(frame),local?body.clientWidth:canvasWidth/z,local?Math.max(body.clientHeight,backSize.height/z):backSize.height/z);
   proxy.style.zIndex='auto';
  }
 }
 function scheduleGeometry(){if(!geometryFrame)geometryFrame=requestAnimationFrame(updateGeometry);}
 const sizeObserver=new ResizeObserver(scheduleGeometry);sizeObserver.observe(body);if(shell)sizeObserver.observe(shell);window.addEventListener('resize',scheduleGeometry,{passive:true});window.addEventListener('scroll',scheduleGeometry,{passive:true});
 // All visible geometry changes can move a backing without reselecting CSS.
 // The root contract uses native background positioning/fill, not a frozen plane.
 function visualGeometryKey(){const v=window.visualViewport;return [v?.scale||1,v?.width||innerWidth,v?.height||innerHeight,v?.offsetLeft||0,v?.offsetTop||0].join(':');}
 let lastVisualGeometry=visualGeometryKey();
 function visualGeometryChanged(){const key=visualGeometryKey();if(key!==lastVisualGeometry){lastVisualGeometry=key;scheduleGeometry();}}
 window.visualViewport?.addEventListener('resize',visualGeometryChanged,{passive:true});
 window.visualViewport?.addEventListener('scroll',visualGeometryChanged,{passive:true});
 // Some global themes put the actual wallpaper on the story shell; the
 // document behind it contains only a tint. Give native keyboard chrome the
 // same image without extending, moving or repainting the interactive shell.
 function copyShellPaint(css){
  const zoom=zoomOf(shell);let changed=false;
  for(const name of fields){
   let value=css.getPropertyValue('background-'+name);
   if(name==='size'||name==='position')value=value.replace(/(-?(?:\d*\.)?\d+)px\b/g,(_,n)=>(Number(n)*zoom)+'px');
   const property='--mima-kb-canvas-'+name;if(root.style.getPropertyValue(property)!==value){root.style.setProperty(property,value);changed=true;}
  }
  if(changed&&rootPaintKey)clearRootFrame();
 }
 function selectShellWallpaper(html,bs,css){
  // Artwork ownership is independent of the body's decoration/compositing path.
  // An explicit root/body image or root contract still owns its original paint.
  const selected=!!(shellViewportActive&&html.getPropertyValue('--mima-keyboard-root-contract').trim()!=='1'&&css&&colorAlpha(css.backgroundColor)===1&&/url\(|image-set\(/i.test(css.backgroundImage)&&css.display!=='none'&&authoredBackground(shell)&&!/url\(|image-set\(/i.test(html.backgroundImage+bs.backgroundImage));
  root.toggleAttribute('data-mima-shell-wallpaper',selected);if(selected)copyShellPaint(css);return selected;
 }
 function sync(){
  consume(observer.takeRecords());if(!dirty)return;dirty=false;if(frame){cancelAnimationFrame(frame);frame=0;}
  sourceRules();observeAppearance();
  if(rootPaintKey)clearRootFrame();
  root.removeAttribute('data-mima-canvas-ready');root.removeAttribute('data-mima-canvas-before');root.removeAttribute('data-mima-canvas-after');
  // Sample authored sources with our own paint substitution inactive. This is
  // one synchronous appearance transaction, never a viewport/animation read.
  if(nativeStructure){
   // Restore the real document before any selector or paint sampling. Native
   // CSS then handles descendant and positional state changes without polling.
   for(const row of backgroundAnimations)row.animation.cancel();backgroundAnimations=[];
   backing?.remove();backing=null;surface=null;proxies.clear();grouped=false;lastPaint='';
   root.removeAttribute('data-mima-canvas-overlay');
   const html=styleOf(root),contract=html.getPropertyValue('--mima-keyboard-root-contract').trim()==='1';
   // Keep structural selector truth without a new body child, while retaining
   // the selected wallpaper on the real document root.
   if(!selectShellWallpaper(html,styleOf(body),shell?styleOf(shell):null))for(const name of fields)root.style.removeProperty('--mima-kb-canvas-'+name);
   root.setAttribute('data-mima-canvas-source',contract?'contract':'body-native');
   root.setAttribute('data-mima-canvas-ready','');lastMatches=matchesKey();stats.syncs++;updateRootFrame();scheduleGeometry();return;
  }
  const html=styleOf(root),contract=html.getPropertyValue('--mima-keyboard-root-contract').trim()==='1';
  const bs=styleOf(body),shellCss=shell?styleOf(shell):null;
  const paint=JSON.stringify([stylesDirty,shellViewportActive,sourceTag.textContent,root.getAttribute('data-mima-effective-mode'),...fields.map(name=>html.getPropertyValue('background-'+name)),...['contract',...fields].map(name=>html.getPropertyValue('--mima-keyboard-root-'+name)),...fields.map(name=>bs.getPropertyValue('background-'+name)),...fields.map(name=>shellCss?.getPropertyValue('background-'+name)),...['isolation','opacity','transform','perspective','filter','position','zIndex','contain','zoom'].map(name=>bs[name]),...['before','after'].map(side=>{const css=styleOf(body,'::'+side);return ['display','visibility','content','backgroundImage','backgroundColor','opacity','position','zIndex','width','height','top','right','bottom','left','transform','animationName','boxShadow','borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth','mixBlendMode','backdropFilter','webkitBackdropFilter'].map(name=>css[name]);})]);
  lastMatches=matchesKey();
  if(paint===lastPaint){root.setAttribute('data-mima-canvas-ready','');if(proxies.has('before'))root.setAttribute('data-mima-canvas-before','');if(proxies.has('after'))root.setAttribute('data-mima-canvas-after','');updateRootFrame();scheduleGeometry();return;}lastPaint=paint;stats.syncs++;
  const bodyPainted=bs.backgroundImage!=='none'||!transparent(bs.backgroundColor);
  let source=contract?'contract':authoredBackground(root)&&(!authoredBackground(body)||!bodyPainted)?'root':'body';
  const bodyContext=bs.isolation==='isolate'||Number(bs.opacity)<1||bs.transform!=='none'||bs.filter!=='none'||bs.position!=='static'&&bs.zIndex!=='auto'||/layout|paint|strict|content/.test(bs.contain);
  // Complex native decorations can share the body's own paint order (including
  // blending/backdrop/text). Keep that native paint rather than flattening it
  // into a new stacking context or covering it with a copied background.
  const nativePaint=['before','after'].some(side=>{const css=styleOf(body,'::'+side),z=css.zIndex==='auto'?0:Number(css.zIndex);if(css.display==='none'||css.visibility!=='visible'||Number(css.opacity)===0||['none','normal'].includes(css.content))return false;const painted=css.backgroundImage!=='none'||!transparent(css.backgroundColor)||css.boxShadow!=='none'||!['""',"''"].includes(css.content)||[css.borderTopWidth,css.borderRightWidth,css.borderBottomWidth,css.borderLeftWidth].some(n=>parseFloat(n)>0);return painted&&(bodyContext&&z<0||!bodyContext&&side==='before'&&z===0)&&(bs.transform!=='none'||!decorationKind(css,side));});
  if(nativePaint&&source==='body')source='body-native';
  // Simple viewport-sized legacy body backgrounds can also use native root
  // paint. Preserve authored root images, nontrivial stacking, borders, body
  // animations and partial-body paint in their existing rendering path.
  const rect=body.getBoundingClientRect(),z=zoomOf(body);
  const fullBody=Math.abs(rect.left)<2&&Math.abs(rect.top)<2&&Math.abs(rect.width-innerWidth)<2&&Math.abs(rect.height-root.clientHeight)<2&&Math.abs(z-1)<.001;
  const opaqueColor=colorAlpha(bs.backgroundColor)===1;
  const transparentBody=transparent(bs.backgroundColor);
  const plainBox=['Top','Right','Bottom','Left'].every(side=>!parseFloat(bs['padding'+side])&&!parseFloat(bs['border'+side+'Width']));
  const animatedBody=body.getAnimations().some(a=>a.effect?.target===body&&a.effect.getKeyframes().some(f=>Object.keys(f).some(k=>/^background/.test(k))));
  if(source==='body'&&!bodyContext&&!nativePaint&&fullBody&&plainBox&&!animatedBody&&html.backgroundImage==='none'&&(opaqueColor||transparentBody)){
   source='body-root';
   for(const name of fields){
    const value=name==='color'&&transparentBody?html.backgroundColor:bs.getPropertyValue('background-'+name);
    if(root.style.getPropertyValue('--mima-kb-canvas-'+name)!==value)root.style.setProperty('--mima-kb-canvas-'+name,value);
   }
  }
  const shellPaint=selectShellWallpaper(html,bs,shellCss);
  // Preserve the body's native paint decision; it no longer revokes wallpaper.
  if(shellPaint&&!nativePaint&&!bodyContext)source='shell-root';
  syncPseudos(!nativePaint);
  // A negative pseudo outside a body stacking context paints BEFORE the body's
  // background. Keep that compositing order instead of moving it above the art.
  for(const [rank,proxy]of [...proxies.values()].sort((a,b)=>Number(a.dataset.mimaCanvasZ)-Number(b.dataset.mimaCanvasZ)).entries()){proxy.parentElement.style.zIndex=String(!bodyContext&&Number(proxy.dataset.mimaCanvasZ)<0?-10+rank:2+rank);proxy.style.zIndex='auto';}
  // Explicit root contracts must be painted by the real document root. A
  // fixed descendant is not the root canvas sampled by native iOS chrome.
  // Keep pseudo decorations independent; never duplicate the contract image.
  // Root canvas paint alone does not provide a content layer behind native
  // keyboard chrome. Keep the opaque shell wallpaper on the existing large
  // viewport backing as well. Its lifetime follows the theme, never focus.
  let backingZ=bodyContext?'-2':'0';
  if(shellPaint&&nativePaint)backingZ=bodyContext?String(Math.min(-2,...['before','after'].map(side=>{const z=Number(styleOf(body,'::'+side).zIndex);return Number.isFinite(z)&&z<0?z-1:-2;}))):'-1';
  grouped=shellPaint||!nativePaint&&source==='body';
  if(grouped){
   if(!surface){surface=document.createElement('div');surface.className='mima-theme-canvas-surface';ensureBacking().append(surface);}
   surface.style.font='inherit';
   for(const n of [...surface.style])if(/^background(?:-|$)/.test(n))surface.style.removeProperty(n);
   if(!shellPaint&&!contract&&inlineBackground)surface.style.cssText+=inlineBackground;
   ensureBacking().style.zIndex=backingZ;
   // This is the bottom wallpaper, below even negative body decorations.
   surface.style.zIndex=shellPaint?'-20':bodyContext?'-1':'1';
   surface.toggleAttribute('data-mima-canvas-contract',contract);
   surface.toggleAttribute('data-mima-canvas-shell',shellPaint);
   if(source==='body')source+='-layered';root.setAttribute('data-mima-canvas-overlay','');
  }else{surface?.remove();surface=null;if(backing)backing.style.zIndex=backingZ;if(!proxies.size&&!probeHost){backing?.remove();backing=null;root.removeAttribute('data-mima-canvas-overlay');}}
  if(!shellPaint&&!['body-root','shell-root'].includes(source))for(const name of fields)root.style.removeProperty('--mima-kb-canvas-'+name);
  // Commit the selected paint owner before geometry can copy its values.
  root.setAttribute('data-mima-canvas-source',source);updateGeometry();if(!shellPaint)syncBackgroundAnimations();if(surface&&!contract&&!shellPaint)reconcileBackground(surface,bs);root.setAttribute('data-mima-canvas-ready','');updateRootFrame();scheduleGeometry();
 }
 function schedule(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;sync();});}
 window.MimaThemeCanvas={sync,serializeRule,invalidate(){for(const sheet of document.styleSheets)invalidSheets.add(sheet);stylesDirty=true;dirty=true;sync();},getStats:()=>({...stats,source:root.getAttribute('data-mima-canvas-source'),backings:backing?.isConnected?1:0,overlays:proxies.size})};
 window.addEventListener('pageshow',()=>{dirty=true;sync();scheduleGeometry();});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){consume(observer.takeRecords());if(dirty)sync();}});
 window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener?.('change',()=>{dirty=true;schedule();});
 sync();
})();
