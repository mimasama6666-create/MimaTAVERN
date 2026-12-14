/* The effective appearance owns the root canvas. Keyboard geometry has no lease. */
(() => {'use strict';
 const root=document.documentElement,body=document.body,shell=body.querySelector(':scope > .app-shell');
 const programStyle=document.getElementById('mima-program-style');
 const themeIds=new Set(['mima-global-css-style','mima-atelier-runtime-style']);
 const fields=['image','color','size','position','repeat','attachment','origin','clip','blend-mode'];
 const stats={syncs:0,styleReads:0,catalogBuilds:0,animationBuilds:0,geometryUpdates:0,rootCommits:0,retainedRootSamples:0,nativeRootSamples:0,prepaintHits:0,prepaintCorrections:0,ignoredBrowserSheets:0,sheetChecks:0,unchangedSheetChecks:0,sheetAppearanceChanges:0,opaqueSheetInvalidations:0};let dirty=true,stylesDirty=true,frame=0,geometryFrame=0,backing=null,surface=null,grouped=false,lastPaint=null;
 let appliedGeometry='',geometryBacking=null,geometrySurface=null,geometryProxies=[];
 let rootAppearance=null,authoredRootPaint=null,rootPaintOwner='',rootPaintValues={};
 let diagnosticTrace=null;
 function traceEvent(kind,node){
  if(!diagnosticTrace)return;
  const label=node?.id?'#'+String(node.id).slice(0,80):node?.localName||'stylesheet';
  let key=kind+':'+label;if(!diagnosticTrace.events[key]&&Object.keys(diagnosticTrace.events).length>=80)key='other';
  diagnosticTrace.events[key]=(diagnosticTrace.events[key]||0)+1;
 }
 function traceTime(name,run){
  if(!diagnosticTrace)return run();const trace=diagnosticTrace,start=performance.now();
  try{return run();}finally{const elapsed=performance.now()-start,row=trace.times[name]??={count:0,totalMs:0,maxMs:0};row.count++;row.totalMs+=elapsed;row.maxMs=Math.max(row.maxMs,elapsed);}
 }
 const traceSnapshot=()=>diagnosticTrace?{events:{...diagnosticTrace.events},times:Object.fromEntries(Object.entries(diagnosticTrace.times).map(([k,v])=>[k,{...v}]))}:null;
 function traceStart(){diagnosticTrace={events:Object.create(null),times:Object.create(null)};}
 function traceEnd(){const value=traceSnapshot();diagnosticTrace=null;return value;}
 const sameValues=(previous,next)=>previous?.length===next.length&&previous.every((value,i)=>value===next[i]);
 const dependencies={root:new Set(),body:new Set(),shell:new Set()},attributeDependencies=new Set(),variableDependencies=new Set();let broadClassDependency=false,paintSelectors=[],lastMatches='',colorDependency=false,probeHost=null,probeSelectors=[];
 const probeObserver=new ResizeObserver(()=>{if(matchesKey()!==lastMatches){dirty=true;schedule();}});
 const geometryOf=new WeakMap(),sheetCache=new WeakMap(),invalidSheets=new WeakSet();let cachedCss='';
 const ignoredSheets=new WeakSet(),watchedLinks=new WeakSet(),subjectRules=new WeakSet();let sheetAppearance=null,sheetDefinitions=null,dependencyMedia=new Set();
 let shellViewportActive=root.clientWidth<=1024;
 const proxies=new Map();
 const ignoredClass=/^mima-(?:keyboard-|composer-keyboard$|viewport-zoomed$|settings-paint-guard$|editor-open$|atl-editing$)/;
 const styleOf=(el,pseudo)=>{stats.styleReads++;return getComputedStyle(el,pseudo);};
 function layers(value,delimiter=','){const out=[];let at=0,depth=0,quote='';for(let i=0;i<value.length;i++){const c=value[i];if(c==='\\'){i++;continue;}if(quote){if(c===quote)quote='';}else if(c==='"'||c==="'")quote=c;else if('([{'.includes(c))depth++;else if(')]}'.includes(c))depth--;else if(c===delimiter&&!depth){out.push(value.slice(at,i).trim());at=i+1;}}out.push(value.slice(at).trim());return out;}
 let backgroundRules=[];
 function authoredBackground(target){
  if([...target.style].some(name=>/^background(?:-|$)/.test(name)))return true;
  return backgroundRules.some(({selector,conditions,media})=>{
   if(media?.mediaText&&!matchMedia(media.mediaText).matches||conditions.some(test=>!test()))return false;
   try{return target.matches(selector);}catch(_){return false;}
  });
 }
 // Snapshot the live CSSOM, recovering pending paint from the exact source
 // rule instead of looking up a selector that another rule can also use.
 const restoredStyle=(rule,recordRemoval)=>window.MimaStoryDisplay?.mountedPaintText(rule,recordRemoval)??rule.style.cssText;
 function serializeRule(rule,recordRemoval){
  const children=()=>[...rule.cssRules].map(child=>serializeRule(child,recordRemoval)).join('\n');
  if(rule.style){
   const text=restoredStyle(rule,recordRemoval);
   if(rule.constructor.name==='CSSNestedDeclarations')return text;
   const selector=rule.selectorText;
   if(selector&&rule.cssRules?.length)return selector+'{'+text+';'+children()+'}';
   if(text===rule.style.cssText)return rule.cssText;
   return (selector||rule.keyText||rule.cssText.slice(0,rule.cssText.indexOf('{')))+'{'+text+'}';
  }
  if(rule.cssRules)return rule.cssText.slice(0,rule.cssText.indexOf('{'))+'{'+children()+'}';
  return rule.cssText;
 }
 const sourceTag=document.createElement('style');sourceTag.id='mima-theme-canvas-source';document.head.append(sourceTag);
 const mediaMarker='__mima_canvas_media_'+Math.random().toString(36).slice(2)+'_';
 const mediaQueries=new Map();let backgroundAnimations=[];
 // Each copied media branch points at the source MediaList. A mode switch
 // changes conditions in the existing sheet, without reparsing its paint.
 const derivedMediaPrefix=mediaMarker.replaceAll('_','-');
 let mediaSources=[],mediaTargets=[],mediaDirty=false,paintSourceRevision=0;
 let inlineBackground='',probeCss='',catalogSelectors=[],catalogVariables=new Set(),catalogColor=false,dependenciesDirty=false,nativeStructure=false;
 // CSSOM expands a variable shorthand into longhands whose individual values
 // can be empty. Keep the actual shorthand and authored background declarations.
 const backgroundText=text=>layers(text||'',';').filter(part=>/^background(?:-|\s*:)/i.test(layers(part,':')[0].trim()+':')).join(';');
 const inlinePaint=el=>backgroundText(el.getAttribute('style')||el.style.cssText);
 const refs=value=>[...String(value).matchAll(/var\(\s*(--[\w-]+)/g)].map(m=>m[1]);
 // Browser filtering remains fully native. This one identified browser-owned
 // sheet has no lease on the application's background sampler.
 function ignoredSheet(node){
  if(window.MimaStyleSheetOwnership?.isBrowserOwned(node))return true;
  const ignored=node===sourceTag||node?.matches?.('[data-mima-display-sheet],[data-mima-display-guard],[data-mima-display-boundary-layer]');
  if(ignored&&node?.sheet)ignoredSheets.add(node.sheet);
  return !!ignored;
 }
 const ignoredSource=sheet=>ignoredSheets.has(sheet)||window.MimaStyleSheetOwnership?.isBrowserOwned(sheet)||ignoredSheet(sheet?.ownerNode);
 const samplingProperty=/^(?:all$|display$|visibility$|content-visibility$|clip(?:-|$)|(?:-webkit-)?mask(?:-|$)|(?:-webkit-)?backdrop-filter$|overflow(?:-|$)|box-shadow$|border-image(?:-|$)|float$|clear$|aspect-ratio$|container(?:-|$)|font(?:-|$)|animation(?:-|$)|transition(?:-|$)|opacity$|filter$|backdrop-filter$|-webkit-backdrop-filter$|transform(?:-|$)|translate$|rotate$|scale$|perspective(?:-|$)|offset(?:-|$)|mix-blend-mode$|isolation$|contain$|zoom$|z-index$|will-change$|position$|inset(?:-|$)|top$|bottom$|left$|right$|width$|height$|min-|max-|margin(?:-|$)|padding(?:-|$)|border(?:-|$)|box-sizing$)/;
 // This is the single dependency vocabulary for subject paint and geometry.
 // A match is an invalidation, not permission to move a drawing. Permission
 // comes from the computed neutral/composition and geometry proof below.
 const paintDependency=name=>/^background(?:-|$)|^--mima-keyboard-root-/.test(name)||samplingProperty.test(name);
 const animationProperty=name=>!['offset','easing','composite','computedOffset'].includes(name)&&(paintDependency(name.replace(/[A-Z]/g,c=>'-'+c.toLowerCase()).replace(/^(webkit|moz|ms|o)-/,'-$1-'))||name==='color'&&colorDependency||name.startsWith('--')&&variableDependencies.has(name));
 const ownPaintVariable=name=>/^--mima-(?:root-(?:paint|canvas)-|kb-canvas-)/.test(name);
 const ownedOutputAttribute=name=>/^data-mima-(?:canvas(?:-|$)|root-canvas$|root-paint-|body-paint-sample$|body-fallback$|shell-(?:wallpaper|crop-paint)$)/.test(name);
 const subjects=[root,body,shell].filter(Boolean);
 const neutralComposition={opacity:'1',transform:'none',translate:'none',rotate:'none',scale:'none',filter:'none','backdrop-filter':'none','-webkit-backdrop-filter':'none',perspective:'none','offset-path':'none','clip-path':'none',clip:'auto','mask-image':'none','-webkit-mask-image':'none','mask-border-source':'none','-webkit-mask-box-image-source':'none','mix-blend-mode':'normal',contain:'none','content-visibility':'visible','will-change':'auto'};
 function neutralPaint(css){
  if(!css||css.display==='none'||css.visibility!=='visible')return false;
  // An unavailable longhand is harmless only where the engine does not
  // implement it. Every supported composition value must be neutral.
  for(const [name,expected]of Object.entries(neutralComposition)){
   const actual=css.getPropertyValue(name);if(actual&&actual!==expected)return false;
  }
  return ['top','right','bottom','left'].every(side=>!parseFloat(css.getPropertyValue('border-'+side+'-width'))&&!parseFloat(css.getPropertyValue('padding-'+side)))&&
   ['top-left','top-right','bottom-left','bottom-right'].every(corner=>css.getPropertyValue('border-'+corner+'-radius').split(/\s+/).every(v=>parseFloat(v)===0))&&
   ['border-image-source','box-shadow'].every(name=>{const value=css.getPropertyValue(name);return !value||value==='none';});
 }
 function wallpaperUsesColor(boxes){
  if(!colorDependency)return false;
  const uses=(text,css,seen=new Set())=>/\bcurrentColor\b/i.test(text)||refs(text).some(name=>{if(seen.has(name))return false;seen.add(name);return uses(css.getPropertyValue(name),css,seen);});
  return subjects.some((node,i)=>uses(inlinePaint(node),boxes[i])||paintSelectors.some(row=>row.background&&!row.pseudo&&(!row.media?.mediaText||matchMedia(row.media.mediaText).matches)&&row.conditions.every(test=>test())&&node.matches(row.selector)&&uses(row.paint,boxes[i])));
 }
 function neutralTracks(node,css,tracks,colorRelevant){
  const relevant=name=>name==='color'?colorRelevant:animationProperty(name);
  if(!node.getAnimations)return css.animationName==='none';
  const times=layers(css.transitionDuration||'0s'),properties=layers(css.transitionProperty||'none');
  if(properties.some((name,i)=>parseFloat(times[i%times.length])>0&&(name==='all'||relevant(name))))return false;
  return !tracks.some(track=>{
   const effect=track.effect;if(effect?.target!==node||effect.pseudoElement||track.playState==='idle'||track.playState==='finished')return false;
   if(!effect.getKeyframes)return true;
   return effect.getKeyframes().some(frame=>Object.keys(frame).some(relevant));
  });
 }
 function shellFrameFits(){
  if(!shell||!shellViewportActive)return false;
  const rect=shell.getBoundingClientRect(),width=root.clientWidth||innerWidth,height=root.clientHeight||innerHeight;
  const occluded=root.hasAttribute('data-mima-keyboard-paint-occluded'),composer=root.classList.contains('mima-composer-keyboard');
  const near=(a,b)=>Math.abs(a-b)<1.5;
  // Geometry eligibility must use the same committed viewport transaction as
  // the shell CSS. A newer visualViewport event can arrive before ui-layout
  // applies its dimensions; mixing those two generations revokes a valid
  // lease and repaints the root twice during rapid IME transitions.
  const applied=(name,fallback)=>{const value=parseFloat(root.style.getPropertyValue('--mima-viewport-'+name));return Number.isFinite(value)?value:fallback;};
  const top=occluded&&composer?applied('top',0):0;
  const extent=occluded?applied('height',height):height;
  return near(rect.left,0)&&near(rect.top,top)&&near(rect.width,width)&&rect.height>0&&(near(rect.height,height)||occluded&&near(rect.height,extent));
 }
 function shellPaintContract(html,bs,rootCss,bodyCss,shellCss,shellStyle,tracks){
  const candidate=selectShellWallpaper(html,bs,shellStyle);
  if(!candidate)return {candidate:false,projection:false,crop:false,native:false};
  const boxes=[rootCss,bodyCss,shellCss],colorRelevant=wallpaperUsesColor(boxes);
  const valid=colorAlpha(shellCss.backgroundColor)===1&&layers(shellCss.backgroundImage).every(value=>/^(?:none$|url\(|(?:-webkit-)?image-set\(|(?:repeating-)?(?:linear|radial|conic)-gradient\()/i.test(value))&&boxes.every(neutralPaint)&&subjects.every((node,i)=>neutralTracks(node,boxes[i],tracks[i],colorRelevant))&&
   boxes.every(css=>['auto','isolate'].includes(css.isolation))&&rootCss.isolation!=='isolate'&&bodyCss.isolation!=='isolate'&&[rootCss,bodyCss].every(css=>css.zIndex==='auto'&&!['fixed','sticky'].includes(css.position))&&
   Number(shellStyle.zoom)===1&&Number(zoomOf(body))===1&&Number(zoomOf(root))===1&&
   layers(shellCss.backgroundOrigin).every(value=>['padding-box','border-box','content-box'].includes(value))&&
   layers(shellCss.backgroundClip).every(value=>['padding-box','border-box','content-box'].includes(value))&&
   layers(shellCss.backgroundAttachment).every(value=>value==='scroll')&&
   layers(shellCss.backgroundBlendMode).every(value=>value==='normal');
  const fits=shellFrameFits();
  // A root projection is an extension of one opaque full-viewport paint,
  // not a second copy beneath a translated, clipped or composited author.
  // The stricter suppression lease also needs the compositor's committed
  // surface and root owner; those are checked atomically in commit().
  const projection=valid&&fits&&!nativeStructure;
  return {candidate,projection,crop:projection&&html.backgroundImage==='none',native:!projection,fits};
 }
 let lastShellFrame=null;
 function checkShellFrame(){
  if(lastShellFrame===null)return;
  const fits=shellFrameFits();if(fits!==lastShellFrame){lastShellFrame=fits;dirty=true;schedule();}
 }
 function appearanceSignature(entries,active=true){
  const values=active?[nativeStructure,authoredBackground(root),authoredBackground(body),shell&&authoredBackground(shell)]:[nativeStructure],names=new Set();let variableAnimation=false;
  for(const row of paintSelectors){
   if(active&&(row.media?.mediaText&&!matchMedia(row.media.mediaText).matches||row.conditions.some(test=>!test())))continue;
   let matches=active?'':'definition';if(active)try{matches=(root.matches(row.selector)?'r':'')+(body.matches(row.selector)?'b':'')+(shell?.matches(row.selector)?'s':'');}catch(_){}
   if(!matches)continue;
   values.push(row.selector,matches,row.pseudo,row.background,row.context,row.contract,row.paint,row.sampling);
   for(const [name,value]of row.values)if(variableDependencies.has(name)||/^--mima-keyboard-root-/.test(name)||colorDependency&&name==='color')values.push(name,value);
   for(const name of row.animations)if(name&&name!=='none')names.add(name);
   variableAnimation ||= row.variableAnimation;
  }
  for(const entry of entries){
   // An unreadable cross-origin author sheet is not an empty stylesheet.
   // Preserve its native paint on real load/CSSOM changes, never cache by URL.
   if(entry.opaqueRevision)values.push('opaque-author',entry.opaqueRevision);
   values.push(...entry.cascade);
   for(const row of entry.keyframes)if((variableAnimation||names.has(row.name))&&(!active||!row.conditions.some(test=>!test())))values.push(row.name,row.text);
   for(const row of entry.properties)if(variableDependencies.has(row.name))values.push(row.name,row.text);
  }
  return values;
 }
 function sourceRules(){return traceTime('sourceRules',compileSourceRules);}
 function compileSourceRules(){
  if(!stylesDirty){if(dependenciesDirty)refreshDependencies();updateInline();return false;}stylesDirty=false;stats.sheetChecks++;
  // The derived sheet projects only paint. Let author styles establish named
  // layer order before this partial copy introduces any of those names.
  if(sourceTag!==document.head.lastElementChild)document.head.append(sourceTag);
  dependencies.root.clear();dependencies.body.clear();dependencies.shell.clear();attributeDependencies.clear();variableDependencies.clear();broadClassDependency=false;colorDependency=false;
  const nextMedia=[];let entry;
  const pseudoPaint=/^(?:color$|font(?:-|$)|animation(?:-|$)|transition(?:-|$)|opacity$|filter$|transform(?:-|$)|translate$|rotate$|scale$|perspective(?:-|$)|offset(?:-|$)|mix-blend-mode$|isolation$|contain$|zoom$|z-index$|will-change$|position$|inset(?:-|$)|top$|bottom$|left$|right$|width$|height$|min-|max-|margin(?:-|$)|padding(?:-|$)|box-sizing$)/;
  function declarations(rule){
   let text='',pseudoText='';
   for(const part of layers(restoredStyle(rule),';')){
    const name=part.slice(0,part.indexOf(':')).trim().toLowerCase();
    if(/^background(?:-|$)/.test(name)){text+=part+';';pseudoText+=part+';';}
    else if(name.startsWith('--')||pseudoPaint.test(name))pseudoText+=part+';';
   }
   return {text,pseudoText};
  }
  function capture(selector,text,pseudoText,pseudo,style,conditions){
   if(text&&!pseudo)entry.backgrounds.push({selector,conditions});
   const names=[...style],context=names.some(paintDependency);
   const values=layers(style.cssText,';').map(part=>{const colon=part.indexOf(':');return [part.slice(0,colon).trim(),part.slice(colon+1)];}).filter(([name])=>name==='color'||name.startsWith('--'));
   const sampling=layers(style.cssText,';').filter(part=>samplingProperty.test(part.slice(0,part.indexOf(':')).trim())).join(';');
   for(const name of refs(text+(pseudo?pseudoText:context?sampling:'')))entry.variables.add(name);
   entry.selectors.push({selector,background:!!text,pseudo:pseudo?.[1]||false,context,contract:names.some(name=>name.startsWith('--mima-keyboard-root-')),values,color:names.includes('color'),conditions,
    paint:pseudo?pseudoText:text,sampling,animations:layers(style.getPropertyValue('animation-name')),variableAnimation:/animation[^;]*:\s*[^;]*var\(/.test(sampling)});
   if(/\bcurrentColor\b/i.test(text+(pseudo?pseudoText:'')))entry.currentColor=true;
   const bodyAt=selector.lastIndexOf('body'),rootAt=Math.max(selector.lastIndexOf('html'),selector.lastIndexOf(':root'));
   const add=(target,text)=>{for(const m of text.matchAll(/\.([\w-]+)/g))entry[target].add(m[1]);};
   // A class on any of the three owners can affect a selector through :is,
   // :not, ancestor predicates or a future subject class.
   add('shell',selector);add('body',selector);add('root',selector);
   const shellAt=selector.lastIndexOf('.app-shell');if(shellAt>=0)add('shell',selector.slice(shellAt));
   if(bodyAt>=0){add('root',selector.slice(0,bodyAt));add('body',selector.slice(bodyAt));}
   else if(rootAt>=0)add('root',selector);else{add('root',selector);add('body',selector);}
   for(const m of selector.matchAll(/\[([\w-]+)/g))entry.attributes.add(m[1]);
   if(selector.includes('#'))entry.attributes.add('id');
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
  function trackMedia(media){const marker=mediaMarker+entry.mediaBindings.length+'__';entry.mediaBindings.push({marker,media});return marker;}
  function walk(rules,parent='',conditions=[]){let out='';for(const rule of rules){
   // Existing managed CSSOM writes notify this catalog. A grouping rule can
   // add/remove a relevant selector, and a keyframe can change a live track.
   if(rule.cssRules&&!rule.style||rule.type===7){window.MimaStoryDisplay?.trackCanvasRule?.(rule);}

   if(rule.type===7){entry.keyframes.push({name:rule.name,text:rule.cssText,conditions});for(const frame of rule.cssRules||[])window.MimaStoryDisplay?.trackCanvasRule?.(frame);continue;}
   if(rule.constructor.name==='CSSPropertyRule'){entry.properties.push({name:rule.name,text:rule.cssText});continue;}
   if(rule.constructor.name==='CSSLayerStatementRule'){entry.cascade.push(rule.cssText);continue;}
   if(rule.type===3&&rule.styleSheet){
    try{
     const test=()=>!rule.media?.mediaText||matchMedia(rule.media.mediaText).matches;
     let inner=walk(rule.styleSheet.cssRules,parent,[
      ...conditions,test,...(rule.supportsText?[()=>CSS.supports('('+rule.supportsText+')')]:[])
     ]);
     const query=rule.media?.mediaText;
     if(query&&inner){entry.media.add(query);inner='@media '+trackMedia(rule.media)+'{'+inner+'}';}
     if(rule.supportsText)inner='@supports ('+rule.supportsText+'){'+inner+'}';
     if(rule.layerName!==undefined&&rule.layerName!==null)inner='@layer '+rule.layerName+'{'+inner+'}';
     out+=inner;
    }catch(error){if(error.name!=='SecurityError')throw error;entry.opaque=true;}
    continue;
   }
   if(rule.cssRules&&!rule.style){
    if(rule.name==='mima-theme-canvas')continue;
    if(rule.type===4)entry.media.add(rule.media.mediaText);
    const guard=rule.type===4?()=>matchMedia(rule.media.mediaText).matches:rule.type===12?()=>CSS.supports(rule.conditionText):null;
    const inner=walk(rule.cssRules,parent,guard?[...conditions,guard]:conditions);
    if(inner){const prefix=rule.type===4?'@media '+trackMedia(rule.media):rule.cssText.slice(0,rule.cssText.indexOf('{'));out+=prefix+'{'+inner+'}';}
    continue;
   }
   if(!rule.style||!rule.selectorText)continue;
   window.MimaStoryDisplay?.trackCanvasSelector?.(rule);
   const settingsPause=programStyle&&rule.parentStyleSheet===programStyle.sheet&&
    rule.parentRule?.name==='mima_display_boundaries'&&rule.style.length===1&&
    rule.style.getPropertyValue('animation-play-state')==='paused';
   const selectors=layers(rule.selectorText).map(x=>parent?x.includes('&')?x.replaceAll('&',':is('+parent+')'):':is('+parent+') '+x:x);
   let paint;
   for(const selector of selectors){
    const pseudo=/::?(before|after)\s*$/.exec(selector),base=pseudo?selector.slice(0,pseudo.index):selector;
    try{if(!possible(base)&&!subjects.some(node=>node.matches(base)||node.matches(potential(base))))continue;}catch(_){continue;}
    // A rule outside the paint subjects does not need its large declarations
    // serialized. Keep the same selector test for active and future states.
    subjectRules.add(rule);window.MimaStoryDisplay?.trackCanvasRule?.(rule);
    const {text,pseudoText}=paint??=declarations(rule);
    if(!text&&!pseudoText&&![...rule.style].some(paintDependency)&&!(pseudo&&[...rule.style].some(name=>['display','visibility','content'].includes(name))))continue;
    // The program guard only pauses live tracks; syncMotion() mirrors their
    // phase. Keep its CSS projection, without treating pause as a new paint
    // source. Author rules on the same class still enter the paint catalog.
    if(!settingsPause)capture(base,text,pseudoText,pseudo,rule.style,conditions);
    const suffix=pseudo?'>:where(#mima-keyboard-theme-underlay)>:where(.mima-theme-canvas-pseudo-plane)>div:where([data-mima-canvas-pseudo="'+pseudo[1]+'"])':'>:where(#mima-keyboard-theme-underlay) > :where(.mima-theme-canvas-surface:not([data-mima-canvas-shell]))';
    if(pseudo?pseudoText:text)out+=':is('+base+')'+suffix+'{'+(pseudo?pseudoText:text)+'}';
   }
   if(rule.cssRules?.length)out+=walk(rule.cssRules,selectors.join(','),conditions);
  }return out;}
  const derived=media=>{const index=nextMedia.length;nextMedia.push(media);return '('+derivedMediaPrefix+index+')';};
  const selected=[],entries=[];let css='';backgroundRules=[];dependencyMedia=new Set();for(const sheet of [...document.styleSheets,...(document.adoptedStyleSheets||[])]){if(ignoredSource(sheet))continue;window.MimaStoryDisplay?.trackCanvasSheet?.(sheet);if(sheet.media?.mediaText)dependencyMedia.add(sheet.media.mediaText);if(sheet.disabled)continue;
   entry=sheetCache.get(sheet);
   if(!entry||invalidSheets.has(sheet)){traceEvent(entry?'catalog-invalidated':'catalog-new',sheet.ownerNode);stats.catalogBuilds++;entry={root:new Set(),body:new Set(),shell:new Set(),attributes:new Set(),variables:new Set(),media:new Set(),mediaBindings:[],backgrounds:[],broad:false,currentColor:false,text:'',selectors:[],keyframes:[],properties:[],cascade:[]};try{entry.text=walk(sheet.cssRules);}catch(error){if(error.name!=='SecurityError')throw error;entry.opaque=true;}if(entry.opaque){entry.opaqueRevision=++stats.opaqueSheetInvalidations;traceEvent('opaque-author',sheet.ownerNode);}sheetCache.set(sheet,entry);invalidSheets.delete(sheet);}
   if(themeIds.has(sheet.ownerNode?.id))for(const row of entry.backgrounds)backgroundRules.push({...row,media:sheet.media});
   if(sheet.media?.mediaText)dependencyMedia.add(sheet.media.mediaText);
   entries.push(entry);for(const query of entry.media)dependencyMedia.add(query);
   selected.push(...entry.selectors.map(row=>({...row,media:sheet.media})));for(const name of entry.root)dependencies.root.add(name);for(const name of entry.body)dependencies.body.add(name);for(const name of entry.shell)dependencies.shell.add(name);for(const name of entry.attributes)attributeDependencies.add(name);for(const name of entry.variables)variableDependencies.add(name);broadClassDependency ||= entry.broad;colorDependency ||= entry.currentColor;
   const paint=entry.mediaBindings.length?entry.text.replace(new RegExp(mediaMarker+'(\\d+)__','g'),(_,index)=>derived(entry.mediaBindings[Number(index)].media)):entry.text;
   css+=sheet.media?.mediaText?'@media '+derived(sheet.media)+'{'+paint+'}':paint;
  }
  // Follow only the references reachable from actual paint declarations. CSS
  // still resolves values, fallbacks, importance and inheritance itself.
  catalogSelectors=selected;catalogVariables=new Set(variableDependencies);catalogColor=colorDependency;
  refreshDependencies();
  mediaSources=nextMedia;mediaDirty=true;cachedCss=css;updateInline();
  const signature=appearanceSignature(entries),changed=!sameValues(sheetAppearance,signature);sheetAppearance=signature;
  // Warm snapshots follow authored declarations, not node identities or a
  // mode's current media match. Their native values are still revalidated.
  const definitions=appearanceSignature(entries,false);
  if(!sameValues(sheetDefinitions,definitions))shellPaintSnapshots.clear();sheetDefinitions=definitions;
  if(changed)stats.sheetAppearanceChanges++;else stats.unchangedSheetChecks++;
  return changed;
 }
 function refreshDependencies(){
  dependenciesDirty=false;
  variableDependencies.clear();for(const name of catalogVariables)variableDependencies.add(name);colorDependency=catalogColor;
  const inline=[root,body,shell].filter(Boolean).flatMap(el=>[...el.style].map(name=>[name,el.style.getPropertyValue(name)]));
  const values=[...catalogSelectors.flatMap(row=>row.values),...inline.filter(([name])=>name==='color'||name.startsWith('--'))];
  function add(value){for(const name of refs(value))variableDependencies.add(name);if(/\bcurrentColor\b/i.test(value))colorDependency=true;}
  for(const [name,value]of inline)if(paintDependency(name)&&!ownPaintVariable(name))add(value);
  for(const el of [root,body,shell].filter(Boolean)){add(el.style.getPropertyValue('background'));add(inlinePaint(el));}
  for(const row of catalogSelectors)for(const [name,value]of row.values)if(name.startsWith('--mima-keyboard-root-'))add(value);
  let previous;do{previous=variableDependencies.size+Number(colorDependency);for(const [name,value]of values)if(variableDependencies.has(name)||colorDependency&&name==='color')add(value);}while(previous!==variableDependencies.size+Number(colorDependency));
  paintSelectors=catalogSelectors.filter(row=>row.background||row.pseudo||row.contract||row.context||colorDependency&&row.color||row.values.some(([name])=>variableDependencies.has(name)));
  // An injected body child cannot preserve structural selector truth. In
  // that narrow case let the native document keep painting, as for native
  // composited decorations; neither a probe nor a backing changes its tree.
  nativeStructure=structuralPaint();
  lastMatches=matchesKey();
  updateProbes();
 }
 // Native selector invalidation, including descendant changes, drives tiny
 // layout probes. No observer or scan of the story subtree is installed.
 function structuralPaint(){return paintSelectors.some(row=>/:(?:first|last|only|nth|nth-last)-(?:child|of-type)\b|:empty\b|:has\([^)]*[+~]/i.test(row.selector)&&subjects.some(node=>{try{return node.matches(row.selector)||possibleSubject(row.selector,node);}catch(_){return false;}}));}
 function possibleSubject(selector,node){const relaxed=potentialSubject(selector);return relaxed&&node.matches(relaxed);}
 // Preserve actual subject compounds when removing state/structure pseudo
 // classes; do not turn a descendant :is(.unrelated) into a universal owner.
 function potentialSubject(selector){return selector.replace(/:(?:first|last|only|nth|nth-last)-(?:child|of-type)(?:\([^)]*\))?|:empty\b|:has\([^)]*\)|:hover\b|:focus(?:-within|-visible)?\b|:active\b/g,'');}
 function updateProbes(){
  const selectors=nativeStructure?[]:[...new Set(paintSelectors.map(row=>row.selector).filter(selector=>/:(?:has\(|hover\b|focus(?:-within|-visible)?\b|active\b|target\b)/i.test(selector)))];
  if(selectors.length===probeSelectors.length&&selectors.every((v,i)=>v===probeSelectors[i]))return;
  probeSelectors=selectors;probeObserver.disconnect();probeHost?.remove();probeHost=null;probeCss='';
  if(!selectors.length)return;
  probeHost=document.createElement('mima-canvas-dependency-probes');probeHost.setAttribute('aria-hidden','true');
  probeHost.style.cssText='all:initial!important;display:block!important;position:fixed!important;inset:0 auto auto 0!important;width:0!important;height:0!important;contain:strict!important;overflow:hidden!important;visibility:hidden!important;pointer-events:none!important';
  // Reuse the existing density measurement host, already a hidden body
  // sibling after the shell. A general sibling selector can mirror a shell
  // :has() directly (nesting :has inside another :has is invalid CSS).
  // Do not insert a new body/shell child or observe the story subtree.
  const measurementHost=window.MimaUiDensity?.paintProbeHost?.();
  const shadow=probeHost.attachShadow({mode:'closed'});
  selectors.forEach((selector,i)=>{
   const probe=document.createElement('mima-canvas-dependency-probe');probe.dataset.mimaCanvasProbe=String(i);
   probe.style.cssText='all:initial!important;display:block!important;position:absolute!important;box-sizing:content-box!important;width:calc(var(--mima-canvas-probe-w-'+i+',1px) + var(--mima-canvas-probe-s-'+i+',0px))!important;height:var(--mima-canvas-probe-h-'+i+',1px)!important';
   shadow.append(probe);
   const host=measurementHost?':where([data-mima-density-probe])':':where(#mima-keyboard-theme-underlay)';
   const tail='>'+host+'>:where(mima-canvas-dependency-probes)';
   probeCss+=':is('+selector+')'+tail+'{--mima-canvas-probe-w-'+i+':2px!important}'+':is('+selector+')>body'+tail+'{--mima-canvas-probe-h-'+i+':2px!important}';
   if(measurementHost)probeCss+=':is('+selector+')~'+host+'>:where(mima-canvas-dependency-probes){--mima-canvas-probe-s-'+i+':2px!important}';
   probeObserver.observe(probe);
  });
  (measurementHost||ensureBacking()).append(probeHost);
 }
 let installedPaintTemplate='';
 function updatePaintMedia(){
  if(!mediaDirty)return;
  mediaDirty=false;
  const queries=mediaSources.map(source=>source.mediaText||'all');
  const used=new Set([...queries,...dependencyMedia]);
  for(const [query,{q,fn}] of mediaQueries)if(!used.has(query)){q.removeEventListener?.('change',fn);mediaQueries.delete(query);}
  for(const query of used)if(!mediaQueries.has(query)){
   const q=matchMedia(query),fn=()=>{dirty=true;schedule();};
   q.addEventListener?.('change',fn);mediaQueries.set(query,{q,fn});
  }
  if(mediaTargets.filter(Boolean).length!==mediaSources.length){
   // Some engines normalize unknown media features. Reconstruct only on
   // those engines, preserving the source conditions and native CSS cascade.
   const rendered=installedPaintTemplate.replace(new RegExp('\\('+derivedMediaPrefix+'(\\d+)\\)','g'),(_,i)=>queries[Number(i)]);
   if(sourceTag.textContent!==rendered){sourceTag.textContent=rendered;paintSourceRevision++;}
   return;
  }
  for(let i=0;i<queries.length;i++)if(mediaTargets[i].mediaText!==queries[i]){
   mediaTargets[i].mediaText=queries[i];paintSourceRevision++;
  }
 }
 function updateInline(){
  inlineBackground=inlinePaint(body);
  const css=cachedCss+probeCss+(inlineBackground?'body > :where(#mima-keyboard-theme-underlay) > .mima-theme-canvas-surface:not([data-mima-canvas-shell]){'+inlineBackground+';}':'');
  if(installedPaintTemplate!==css){
   installedPaintTemplate=css;sourceTag.textContent=css;paintSourceRevision++;mediaDirty=true;
   mediaTargets=[];
   const marker=new RegExp('^\\('+derivedMediaPrefix+'(\\d+)\\)$');
   const bind=rules=>{for(const rule of rules){
    const match=rule.type===4&&marker.exec(rule.conditionText);
    if(match)mediaTargets[Number(match[1])]=rule.media;
    if(rule.cssRules)bind(rule.cssRules);
   }};
   if(sourceTag.sheet)bind(sourceTag.sheet.cssRules);
  }
  updatePaintMedia();
 }
 function syncBackgroundAnimations(animations){
  const next=[];
  const paintOwner=surface?.hasAttribute('data-mima-canvas-shell')?shell:body;
  if(surface)for(const original of animations){if(original.effect?.target!==paintOwner||original.effect?.pseudoElement)continue;const frames=original.effect.getKeyframes();if(!frames.some(f=>Object.keys(f).some(k=>/^background/.test(k))))continue;
   const selected=frames.map(f=>Object.fromEntries(Object.entries(f).filter(([key])=>/^background/.test(key)||['offset','easing','composite'].includes(key)).map(([key,value])=>[key,paintOwner===shell&&/^background(?:Size|Position)/.test(key)&&typeof value==='string'?value.replace(/(-?(?:\d*\.)?\d+)px\b/g,(_,n)=>(Number(n)*zoomOf(shell))+'px'):value])));
   const key=JSON.stringify([selected,original.effect.getTiming()]);let row=backgroundAnimations.find(item=>item.original===original&&item.key===key&&item.target===surface);
   if(!row){const animation=surface.animate(selected,original.effect.getTiming());animation.playbackRate=original.playbackRate;animation.currentTime=original.currentTime;if(original.playState==='paused')animation.pause();row={original,animation,key,target:surface};stats.animationBuilds++;}next.push(row);
  }
  for(const row of backgroundAnimations)if(!next.includes(row))row.animation.cancel();backgroundAnimations=next;
 }
 function backgroundDifferences(target,native){
  const actual=styleOf(target),changes=[];
  for(const name of fields){const property='background-'+name,expected=native.getPropertyValue(property);if(actual.getPropertyValue(property)!==expected)changes.push([property,expected]);}
  return changes;
 }
 function syncMotion(){if(!backgroundAnimations.length)return;body.getAnimations();for(const {original,animation}of backgroundAnimations){if(original.playState==='paused'&&animation.playState!=='paused')animation.pause();else if(original.playState==='running'&&animation.playState==='paused')animation.play();if(original.currentTime!==null)animation.currentTime=original.currentTime;}}
 function ensureBacking(){if(backing?.isConnected)return backing;backing=document.createElement('div');backing.id='mima-keyboard-theme-underlay';backing.setAttribute('aria-hidden','true');if(!Element.prototype.getAnimations&&root.classList.contains('mima-settings-paint-guard'))backing.setAttribute('data-mima-settings-motion-fallback','');body.prepend(backing);return backing;}
 // Computed colors can be rgb(), color(), lab(), etc. Their alpha is either
 // the final legacy comma component or the top-level slash component.
 function colorAlpha(color){
  if(color==='transparent')return 0;const start=color.indexOf('(');if(start<0)return 1;
  const args=color.slice(start+1,-1),slash=layers(args,'/'),comma=layers(args);
  const alpha=slash.length>1?slash.at(-1):comma.length===4?comma[3]:null;
  if(alpha===null)return 1;const value=alpha.trim();return value.endsWith('%')?Number(value.slice(0,-1))/100:Number(value);
 }
 const transparent=color=>colorAlpha(color)===0;
 // Native browser chrome reads the document root, not the DOM underlay.
 // Retain that paint while the internal compositor samples/reconciles layers.
 // Only an authored appearance change releases the cached root declaration.
 function rootAppearanceValues(css){
  const classes=node=>[...node.classList].filter(name=>!ignoredClass.test(name)).sort().join(' ');
  const attributes=[...attributeDependencies].filter(name=>!ownedOutputAttribute(name)&&!['class','style'].includes(name));
  const variables=[...variableDependencies].filter(name=>!ownPaintVariable(name)&&!/^--mima-viewport-/.test(name));
  return [paintSourceRevision,mediaQueries.size,...[...mediaQueries.values()].map(({q})=>q.matches),attributes.length,...[root,body,shell].filter(Boolean).flatMap(node=>[classes(node),inlinePaint(node),...attributes.map(name=>node.getAttribute(name))]),
   ...['data-mima-theme','data-mima-selected-theme','data-mima-effective-mode'].map(name=>root.getAttribute(name)),css.fontSize,
   ...variables.map(name=>css.getPropertyValue(name)),...['contract',...fields].map(name=>css.getPropertyValue('--mima-keyboard-root-'+name)),matchesKey()];
 }
 function paintRoot(owner,values={}){
  const active=owner==='root'?!root.hasAttribute('data-mima-root-canvas'):root.getAttribute('data-mima-root-canvas')===owner;
  if(active&&owner===rootPaintOwner&&fields.every(name=>values[name]===rootPaintValues[name]))return;
  for(const name of fields){const property='--mima-root-canvas-'+name;if(values[name]===undefined)root.style.removeProperty(property);else if(root.style.getPropertyValue(property)!==values[name])root.style.setProperty(property,values[name]);}
  if(owner==='root')root.removeAttribute('data-mima-root-canvas');else root.setAttribute('data-mima-root-canvas',owner);
  rootPaintOwner=owner;rootPaintValues={...values};stats.rootCommits++;
 }
 const contractPaint=()=>Object.fromEntries(fields.map(name=>[name,'var(--mima-keyboard-root-'+name+','+({image:'none',color:'var(--bg-deep)',size:'cover',position:'center',repeat:'no-repeat',attachment:'scroll',origin:'padding-box',clip:'border-box','blend-mode':'normal'}[name])+')']));
 const backgroundValues=css=>Object.fromEntries(fields.map(name=>[name,css.getPropertyValue('background-'+name)]));
 const backgroundStyle=(values,rest={})=>({...rest,backgroundImage:values.image,backgroundColor:values.color,getPropertyValue:name=>values[name.slice(11)]});
 function commitRootCanvas(html,bs,source,shellPaint,contract,sameAppearance,nativeShell=false){
  if(contract)paintRoot('contract',contractPaint());
  // Actual root images remain authoritative. A plain root tint must not
  // override the selected opaque shell wallpaper (including explicit colors).
  else if(nativeShell||html.backgroundImage!=='none'||source==='root'&&!shellPaint)paintRoot('root');
  else if(shellPaint)paintRoot('shell',Object.fromEntries(fields.map(name=>[name,root.style.getPropertyValue('--mima-kb-canvas-'+name)])));
  else if(source==='body-root')paintRoot('body',Object.fromEntries(fields.map(name=>[name,name==='color'&&transparent(bs.backgroundColor)?html.backgroundColor:bs.getPropertyValue('background-'+name)])));
  else if(!(sameAppearance&&rootPaintOwner==='body')){
   const color=colorAlpha(bs.backgroundColor)===1?bs.backgroundColor:transparent(html.backgroundColor)?'var(--bg-deep)':html.backgroundColor;
   paintRoot('fallback',{...authoredRootPaint,color});
  }
 }
 function syncThemeColor(color=styleOf(root).backgroundColor){
  const meta=document.querySelector('meta[name="theme-color"]');
  if(meta&&colorAlpha(color)===1&&meta.getAttribute('content')!==color)meta.setAttribute('content',color);
 }
 function decorationKind(css,side,width,height){
  if(css.display==='none'||css.visibility!=='visible'||Number(css.opacity)===0||!['""',"''"].includes(css.content)||css.backgroundImage==='none'&&transparent(css.backgroundColor)||!['fixed','absolute'].includes(css.position))return null;
  const z=css.zIndex==='auto'?0:Number(css.zIndex);
  // Positive foregrounds and ::after overlays retain their authored stacking.
  if(z>0||side==='after'&&z===0||css.mixBlendMode!=='normal'||css.backdropFilter&&css.backdropFilter!=='none'||css.webkitBackdropFilter&&css.webkitBackdropFilter!=='none'||css.boxShadow!=='none'||[css.borderTopWidth,css.borderBottomWidth,css.borderLeftWidth,css.borderRightWidth].some(v=>parseFloat(v)!==0))return null;
  const w=parseFloat(css.width),h=parseFloat(css.height);
  return css.top==='0px'&&css.left==='0px'&&w>=width-1&&h>=height-1?'wallpaper':'decoration';
 }
 function syncPseudos(samples,animations){
  const native=[];
  for(const {side,eligible,z,position,paint}of samples){
   if(!eligible){proxies.get(side)?.parentElement?.remove();proxies.delete(side);root.removeAttribute('data-mima-canvas-'+side);continue;}
   // Leave composited/blended foreground decorations in their authored place.
   let proxy=proxies.get(side);if(!proxy){proxy=document.createElement('div');proxy.className='mima-keyboard-theme-overlay';proxy.dataset.mimaCanvasPseudo=side;const plane=document.createElement('div');plane.className='mima-theme-canvas-pseudo-plane';plane.append(proxy);ensureBacking().append(plane);proxies.set(side,proxy);}
   native.push({proxy,css:paint,animations:animations.filter(a=>a.effect?.pseudoElement==='::'+side||a.effect?.target?.type==='::'+side)});
   geometryOf.set(proxy,position);proxy.style.setProperty('position','absolute','important');
   proxy.dataset.mimaCanvasKind=eligible;proxy.dataset.mimaCanvasZ=z;root.setAttribute('data-mima-canvas-'+side,'');
  }
  if(!proxies.size&&!grouped&&probeHost?.parentElement!==backing){backing?.remove();backing=null;surface=null;root.removeAttribute('data-mima-canvas-overlay');}else root.setAttribute('data-mima-canvas-overlay','');
  return native;
 }
 const reconciledPaint=new WeakMap();
 function clearReconciledPaint(node){
  for(const [name,value]of reconciledPaint.get(node)||[])if(node.style.getPropertyValue(name)===value)node.style.removeProperty(name);
  reconciledPaint.delete(node);
 }
 function derivedPaint(target,css,animations=[]){
  return {target,changes:backgroundDifferences(target,css),timelines:animations.length?target.getAnimations().flatMap(animation=>{
   const original=animations.find(old=>old.animationName===animation.animationName);
   return original?.currentTime!=null?[[animation,original.currentTime]]:[];
  }):[]};
 }
 function reconcilePaint(pseudos,bodyPaint,sampled){
  // Existing paint nodes were measured with the authored cascade, while it
  // was already current for this frame. New nodes need one native read.
  const rows=pseudos.map(({proxy,css,animations})=>sampled.get(proxy)||derivedPaint(proxy,css,animations));
  if(bodyPaint&&surface)rows.push(sampled.get(surface)||derivedPaint(surface,bodyPaint));
  for(const {target,changes,timelines}of rows){
   const written=new Map(reconciledPaint.get(target));
   for(const [property,value]of changes)if(target.style.getPropertyValue(property)!==value){
    target.style.setProperty(property,value);written.set(property,target.style.getPropertyValue(property));
   }
   reconciledPaint.set(target,written);
   for(const [animation,time]of timelines)if(animation.currentTime!==time)animation.currentTime=time;
  }
 }
 function committedThemeColor(sample){
  const value=rootPaintOwner==='contract'?sample.rootColor:rootPaintOwner==='root'?sample.html.backgroundColor:rootPaintValues.color;
  if(value?.startsWith('var(')){syncThemeColor();return;}
  if(value)syncThemeColor(value);
 }
 const styleNode=node=>node?.nodeType===1&&node.matches?.('style,link[rel~="stylesheet" i]')&&!ignoredSheet(node);
 const dependencyTarget=node=>node===root?'root':node===shell?'shell':'body';
 function changedClasses(oldValue,node){const old=new Set(String(oldValue||'').split(/\s+/)),now=new Set(node.classList);return [...new Set([...old,...now])].filter(name=>name&&old.has(name)!==now.has(name)&&(!ignoredClass.test(name)||broadClassDependency||dependencies[dependencyTarget(node)].has(name)));}
 function styleChanged(record){const before=document.createElement('span').style;before.cssText=record.oldValue||'';const now=record.target.style;
  if(before.getPropertyValue('background')!==now.getPropertyValue('background')||before.getPropertyPriority('background')!==now.getPropertyPriority('background')||backgroundText(record.oldValue)!==inlinePaint(record.target))return true;
  return [...new Set([...before,...now])].some(name=>!ownPaintVariable(name)&&!/^--mima-viewport-/.test(name)&&(paintDependency(name)||variableDependencies.has(name)||colorDependency&&name==='color')&&(before.getPropertyValue(name)!==now.getPropertyValue(name)||before.getPropertyPriority(name)!==now.getPropertyPriority(name)));}
 function matchesKey(){return paintSelectors.map(row=>{try{return (root.matches(row.selector)?'r':'')+(body.matches(row.selector)?'b':'')+(shell?.matches(row.selector)?'s':'');}catch(_){return '';}}).join('|');}
 function relevant(record){
  if(record.type==='attributes'){
   if(record.target===root&&(record.attributeName==='data-mima-root-paint-frame'||ownedOutputAttribute(record.attributeName)))return false;
   if(record.target===root||record.target===body||record.target===shell){if(record.attributeName==='class'){const names=changedClasses(record.oldValue,record.target);return names.length&&(broadClassDependency||names.some(name=>dependencies[dependencyTarget(record.target)].has(name)))&&matchesKey()!==lastMatches;}if(record.attributeName==='style')return styleChanged(record);return record.oldValue!==record.target.getAttribute(record.attributeName);}
   return styleNode(record.target)||record.target.localName==='link'&&record.attributeName==='rel'&&/\bstylesheet\b/i.test(record.oldValue||'')&&!ignoredSheet(record.target);
  }
  const tag=record.target.nodeType===1?record.target:record.target.parentElement;
  return styleNode(tag)||[...record.addedNodes,...record.removedNodes].some(styleNode);
 }
 function consume(records){
  let appearance=false;
  const attributes=new Map();
  for(const r of records){const node=r.target.nodeType===1?r.target:r.target.parentElement;
   if((r.target===root||r.target===body||r.target===shell)&&r.type==='attributes'){
    // Every record in this batch has the same final DOM as its comparison
    // target. Parse the pre-batch value once, even for many setProperty calls.
    if(!attributes.has(r.target))attributes.set(r.target,new Set());
    const seen=attributes.get(r.target);
    if(seen.has(r.attributeName))continue;
    seen.add(r.attributeName);
    if(r.attributeName==='class'&&r.target===root&&String(r.oldValue||'').split(/\s+/).includes('mima-settings-paint-guard')!==root.classList.contains('mima-settings-paint-guard'))syncMotion();
    if(relevant(r)){appearance=true;if(r.attributeName==='style')dependenciesDirty=true;}else if(r.attributeName==='style'){const old=document.createElement('span').style;old.cssText=r.oldValue||'';if(['zoom','transform','translate','rotate','scale','position','width','height','padding','border-width'].some(name=>old.getPropertyValue(name)!==r.target.style.getPropertyValue(name)))scheduleGeometry();}
   }else if(relevant(r)){traceEvent('author-mutation',node);if(node?.sheet)invalidSheets.add(node.sheet);watchStyleLink(node);for(const added of r.addedNodes||[])if(styleNode(added)){traceEvent('author-added',added);if(added.sheet)invalidSheets.add(added.sheet);watchStyleLink(added);}stylesDirty=true;}
   else if(ignoredSheet(node)||[...r.addedNodes||[],...r.removedNodes||[]].some(ignoredSheet)){stats.ignoredBrowserSheets++;traceEvent('ignored-mutation',ignoredSheet(node)?node:[...r.addedNodes||[],...r.removedNodes||[]].find(ignoredSheet));}
  }
  if(appearance)dirty=true;
 }
 function watchStyleLink(node){
  if(node?.localName!=='link'||watchedLinks.has(node)||ignoredSheet(node))return;
  watchedLinks.add(node);node.addEventListener('load',()=>{if(ignoredSheet(node))return;if(node.sheet)invalidSheets.add(node.sheet);stylesDirty=true;schedule();});
 }
 const observer=new MutationObserver(records=>{consume(records);if(dirty||stylesDirty)schedule();});
 observer.observe(document.head,{subtree:true,childList:true,characterData:true,attributes:true,attributeOldValue:true,attributeFilter:['media','disabled','href','rel']});
 function observeAppearance(){observer.observe(root,{attributes:true,attributeOldValue:true,attributeFilter:[...new Set(['data-mima-theme','data-mima-selected-theme','data-mima-effective-mode','class','style',...attributeDependencies].filter(name=>!ownedOutputAttribute(name)))]});for(const el of [body,shell].filter(Boolean))observer.observe(el,{attributes:true,attributeOldValue:true,attributeFilter:[...new Set(['class','style',...attributeDependencies].filter(name=>!ownedOutputAttribute(name)))]});}
 observeAppearance();
 // CSS motion can change computed values without a new declaration or class
 // mutation. Only listen on the paint subjects, never on the story subtree.
 for(const subject of subjects)for(const type of ['animationstart','animationend','animationcancel','transitionrun','transitionend','transitioncancel'])subject.addEventListener(type,event=>{
  if(event.target!==subject||event.pseudoElement||event.propertyName&&!animationProperty(event.propertyName))return;
  dirty=true;schedule();
 });
 // WAAPI calls on these three subjects do not emit CSS animationstart.
 // Their own animation handles notify the same bounded transaction; no
 // polling or animation hooks on chat messages, proxies or other elements.
 const observedTracks=new WeakSet();
 function trackMotion(animation){
  if(!animation||observedTracks.has(animation))return animation;
  observedTracks.add(animation);
  const changed=()=>{dirty=true;schedule();};
  for(const event of ['finish','cancel','remove'])animation.addEventListener?.(event,changed);
  for(const name of ['play','reverse','cancel','finish','pause','updatePlaybackRate']){
   const native=animation[name];if(typeof native!=='function')continue;
   Object.defineProperty(animation,name,{configurable:true,writable:true,value:function(...args){const result=native.apply(this,args);if(this===animation)changed();return result;}});
  }
  const effect=animation.effect;
  if(effect?.setKeyframes){const native=effect.setKeyframes;Object.defineProperty(effect,'setKeyframes',{configurable:true,writable:true,value:function(...args){const result=native.apply(this,args);if(this===effect)changed();return result;}});}
  return animation;
 }
 for(const subject of subjects)if(typeof subject.animate==='function'){
  const animate=subject.animate;
  Object.defineProperty(subject,'animate',{configurable:true,writable:true,value:function(...args){const animation=animate.apply(this,args);if(this===subject){trackMotion(animation);dirty=true;schedule();}return animation;}});
 }
 function boxSize(css,node){const number=name=>parseFloat(css[name])||0;let width=parseFloat(css.width),height=parseFloat(css.height);if(css.boxSizing!=='border-box'){width+=number('paddingLeft')+number('paddingRight')+number('borderLeftWidth')+number('borderRightWidth');height+=number('paddingTop')+number('paddingBottom')+number('borderTopWidth')+number('borderBottomWidth');}return {width:Number.isFinite(width)?width:node.offsetWidth,height:Number.isFinite(height)?height:node.offsetHeight};}
 function zoomOf(node){if(Number(node.currentCSSZoom)>0)return Number(node.currentCSSZoom);let zoom=1;for(let p=node;p;p=p.parentElement)zoom*=parseFloat(getComputedStyle(p).zoom)||1;return zoom;}
 function frameFor(rect,size,linear){const corners=[[0,0],[size.width,0],[size.width,size.height],[0,size.height]].map(([x,y])=>new DOMPoint(x,y).matrixTransform(linear)),left=Math.min(...corners.map(p=>p.x)),top=Math.min(...corners.map(p=>p.y));return new DOMMatrix([linear.a,linear.b,linear.c,linear.d,rect.left-left,rect.top-top]);}
 function updateGeometry(){
  geometryFrame=0;const mobile=root.clientWidth<=1024;if(mobile!==shellViewportActive){shellViewportActive=mobile;dirty=true;schedule();}if(!backing)return;stats.geometryUpdates++;
  const bs=getComputedStyle(body),size=boxSize(bs,body),z=zoomOf(body);let linear=new DOMMatrix(bs.transform==='none'?undefined:bs.transform);
  // The theme owns one stable layout-viewport canvas. The keyboard only crops
  // the separate app host; it never changes wallpaper dimensions or origin.
  const canvasWidth=root.clientWidth||innerWidth;
  if(!linear.is2D)return;linear=new DOMMatrix().scale(z).multiply(linear);
  const bodyFrame=frameFor(body.getBoundingClientRect(),size,linear),fixedBlock=bs.transform!=='none'||bs.filter!=='none'||bs.perspective!=='none'||/layout|paint|strict|content/.test(bs.contain)||/(?:transform|filter|perspective)/.test(bs.willChange);
  backing.style.transform='none';backing.style.width=canvasWidth+'px';
  const br=backing.getBoundingClientRect(),backSize=boxSize(getComputedStyle(backing),backing),basis=fixedBlock?linear:new DOMMatrix().scale(z),backFrame=frameFor(br,backSize,basis);
  const intoCanvas=new DOMMatrix();
  const proxyFrames=[];
  // Read all local boxes before the source and overlay positions are written.
  // A body.clientWidth read between proxy writes can lay out the page again.
  let localBox;
  for(const proxy of proxies.values()){
   const position=geometryOf.get(proxy);if(!position)continue;
   const local=position!=='fixed'&&(bs.position!=='static'||fixedBlock);
   if(local&&!localBox)localBox={left:body.clientLeft,top:body.clientTop,width:body.clientWidth,height:body.clientHeight};
   const frame=local?bodyFrame.translate(localBox.left,localBox.top):new DOMMatrix().translate(position==='fixed'?0:-scrollX,position==='fixed'?0:-scrollY).scale(z);
   proxyFrames.push({proxy,frame:intoCanvas.multiply(frame),width:local?localBox.width:canvasWidth/z,height:local?Math.max(localBox.height,backSize.height/z):backSize.height/z});
  }
  const inverse=backFrame.inverse();
  backing.style.transformOrigin='0 0';backing.style.transform=[inverse.a,inverse.b,inverse.c,inverse.d,inverse.e,inverse.f].every(Number.isFinite)&&!inverse.isIdentity?inverse.toString():'none';
  const plane=(node,frame,width,height)=>{
   const translated=frame.a===1&&frame.b===0&&frame.c===0&&frame.d===1;
   node.style.left=(translated?frame.e:0)+'px';node.style.top=(translated?frame.f:0)+'px';
   node.style.right='auto';node.style.bottom='auto';
   node.style.width=Math.max(0,width)+'px';node.style.height=Math.max(0,height)+'px';
   node.style.transformOrigin='0 0';node.style.transform=translated?'none':frame.toString();
  };
  if(surface){
   const contract=surface.hasAttribute('data-mima-canvas-contract'),shellPaint=surface.hasAttribute('data-mima-canvas-shell'),viewportPaint=contract||shellPaint;
   surface.style.fontSize=viewportPaint?'1rem':'inherit';if(viewportPaint){surface.style.padding='0';surface.style.borderWidth='0';}
   const surfaceWidth=viewportPaint?canvasWidth:size.width;
   const surfaceHeight=viewportPaint?backSize.height:(size.height||backSize.height/z);
   plane(surface,viewportPaint?new DOMMatrix():intoCanvas.multiply(bodyFrame),surfaceWidth,surfaceHeight);
   if(!viewportPaint){surface.style.boxSizing='border-box';for(const side of ['Top','Right','Bottom','Left']){surface.style['padding'+side]=bs['padding'+side];surface.style['border'+side+'Width']=bs['border'+side+'Width'];surface.style['border'+side+'Style']='solid';surface.style['border'+side+'Color']='transparent';}}
  }
  for(const {proxy,frame,width,height}of proxyFrames){
   plane(proxy.parentElement,frame,width,height);
   proxy.style.zIndex='auto';
  }
 }
 function scheduleGeometry(){if(!geometryFrame)geometryFrame=requestAnimationFrame(updateGeometry);}
 const sizeObserver=new ResizeObserver(entries=>{
  window.MimaPerfDiagnostics?.trace('observer.canvasResize',0,entries.length);
  checkShellFrame();scheduleGeometry();
 });sizeObserver.observe(root);sizeObserver.observe(body);if(shell)sizeObserver.observe(shell);window.addEventListener('resize',()=>{checkShellFrame();if([surface,...proxies.values()].some(node=>reconciledPaint.get(node)?.size)){dirty=true;schedule();}scheduleGeometry();},{passive:true});window.addEventListener('scroll',scheduleGeometry,{passive:true});
 // Layout/orientation changes can move a backing without reselecting CSS.
 // visualViewport changes only crop the independent app host and are ignored.
 // Some global themes put the actual wallpaper on the story shell; the
 // document behind it contains only a tint. Give native keyboard chrome the
 // same image without extending, moving or repainting the interactive shell.
 function copyShellPaint(css){
  const zoom=css.zoom,values=fields.map(name=>{
   let value=css.getPropertyValue('background-'+name);
   if(name==='size'||name==='position')value=value.replace(/(-?(?:\d*\.)?\d+)px\b/g,(_,n)=>(Number(n)*zoom)+'px');
   return [name,value];
  });
  for(const [name,value]of values){const property='--mima-kb-canvas-'+name;if(root.style.getPropertyValue(property)!==value)root.style.setProperty(property,value);}
 }
 function selectShellWallpaper(html,bs,css){
  // Artwork ownership is independent of the body's decoration/compositing path.
  // An explicit root/body image or root contract still owns its original paint.
  return !!(shellViewportActive&&!html.contract&&css&&/url\(|image-set\(/i.test(css.backgroundImage)&&css.display!=='none'&&authoredBackground(shell)&&!/url\(|image-set\(/i.test(html.backgroundImage+bs.backgroundImage));
 }
 // A simple native base colour can be sampled without revoking a leased
 // wallpaper. Only prove the narrow exact subset; all other CSS remains native.
 const plainRootDefaults={image:'none',size:'auto',position:'0% 0%',repeat:'repeat',attachment:'scroll',origin:'padding-box',clip:'border-box','blend-mode':'normal'};
 const plainLonghands={'background-image':'none','background-size':'auto','background-position-x':'0%','background-position-y':'0%','background-repeat':'repeat','background-attachment':'scroll','background-origin':'padding-box','background-clip':'border-box','background-blend-mode':'normal'};
 // Previously measured shell paint is only an early write, never the
 // authority. Native shell/body values are checked again in this transaction.
 const shellPaintSnapshots=new Map();
 function shellPaintKey(){return JSON.stringify([root.dataset.mimaTheme,root.dataset.mimaSelectedTheme,root.dataset.mimaEffectiveMode,root.dataset.mimaDisplayDensity,shellViewportActive]);}
 function shellValues(css){return Object.fromEntries(fields.map(name=>{let v=css.getPropertyValue('background-'+name);if(name==='size'||name==='position')v=v.replace(/(-?(?:\d*\.)?\d+)px\b/g,(_,n)=>(Number(n)*css.zoom)+'px');return [name,v];}));}
 function writeShellValues(values){for(const name of fields){const property='--mima-kb-canvas-'+name;if(root.style.getPropertyValue(property)!==values[name])root.style.setProperty(property,values[name]);}}
 function rememberShellPaint(sample){
  if(!sample.ownership.projection||!sample.shellPaint||rootPaintOwner!=='shell'||sample.contract||Object.entries(plainRootDefaults).some(([k,v])=>sample.html.getPropertyValue('background-'+k)!==v)||sample.ownerAnimations.some(a=>a.effect?.getKeyframes().some(f=>Object.keys(f).some(k=>/^background/.test(k)))))return;
  const key=shellPaintKey(),values=shellValues(sample.shellStyle);
  shellPaintSnapshots.delete(key);shellPaintSnapshots.set(key,{values,base:Object.fromEntries(fields.map(n=>[n,sample.html.getPropertyValue('background-'+n)]))});if(shellPaintSnapshots.size>8)shellPaintSnapshots.delete(shellPaintSnapshots.keys().next().value);
 }
 const plainColourProbe=document.createElement('span').style,plainSheetCache=new WeakMap();
 function planPlainRootPaint(){
  if(!authoredRootPaint||!['shell','body','fallback'].includes(rootPaintOwner)||!root.hasAttribute('data-mima-root-canvas')||Object.entries(plainRootDefaults).some(([key,value])=>authoredRootPaint[key]!==value)||matchMedia('(forced-colors: active)').matches)return null;
  if([root,body,shell].filter(Boolean).some(el=>/var\(\s*--mima-(?:root|kb)-canvas-/.test(el.style.cssText)))return null;
  let winner={value:'transparent',priority:-1,specificity:-1},valid=true;
  const inheritedVars=new Set();
  function inspect(style,score,layered,subject){
   const names=[...style];
   if(subject===root){
    if(names.some(n=>n==='all'||n!=='animation-play-state'&&/^animation(?:-|$)|^transition(?:-|$)/.test(n))) {valid=false;return;}
    if(!names.some(n=>/^background(?:-|$)/.test(n)))return;
    if(layered===true||score<0){valid=false;return;}
    for(const n of names){
     if(!/^background(?:-|$)/.test(n)||n==='background-color')continue;
     if(!Object.hasOwn(plainLonghands,n)||!['initial',plainLonghands[n]].includes(style.getPropertyValue(n).trim())){valid=false;return;}
    }
    const value=style.getPropertyValue('background-color').trim();
    if(!value){valid=false;return;}
    const important=style.getPropertyPriority('background-color')==='important';
    if(important&&layered){valid=false;return;}
    const priority=important?2:layered==='builtins'?0:1;
    if(priority>winner.priority||priority===winner.priority&&score>=winner.specificity)winner={value,priority,specificity:score};
   }else{
    for(const n of names){
     if(n==='all'){valid=false;return;}
     if(!/^background(?:-|$)/.test(n))continue;
     const v=style.getPropertyValue(n)||style.getPropertyValue('background');
     if(/\binherit\b/i.test(v)){valid=false;return;}
     for(const name of refs(v))inheritedVars.add(name);
    }
   }
  }
  function catalog(sheet){
   const cached=plainSheetCache.get(sheet),revision=sheetCache.get(sheet);
   if(cached&&cached.revision===revision&&cached.count===sheet.cssRules.length&&!invalidSheets.has(sheet))return cached.rows;
   const rows=[];
   function walk(rules,layered=false,guards=[]){
    for(const rule of rules){
     if(rule.type===3||rule.type===10){rows.push({unsupported:true,guards});continue;}
     if(rule.type===4||rule.type===12){walk(rule.cssRules,layered,[...guards,()=>rule.type===4?matchMedia(rule.conditionText).matches:CSS.supports(rule.conditionText)]);continue;}
     if(rule.constructor.name==='CSSLayerBlockRule'&&rule.name==='mima-theme-canvas'&&rule.parentStyleSheet===programStyle?.sheet)continue;
     if(rule.style&&rule.selectorText){
      if(/data-mima-(?:root-paint-retained|body-paint-sample)/.test(rule.selectorText)||sheet!==programStyle?.sheet&&(/data-mima-(?:root-canvas|canvas-sample)|(?:html|:root)\s*\[style\b/.test(rule.selectorText)||/--mima-(?:root|kb)-canvas-/.test(rule.style.cssText))){rows.push({unsupported:true,guards});continue;}
      if(rule.cssRules?.length){rows.push({unsupported:true,guards});continue;}
      if(![...rule.style].some(n=>n==='all'||/^background(?:-|$)|^animation(?:-|$)|^transition(?:-|$)/.test(n)))continue;
      rows.push({rule,selectorText:rule.selectorText,selectors:layers(rule.selectorText),layered,guards});
     }else if(rule.cssRules&&rule.type!==7){
      if(rule.constructor.name!=='CSSLayerBlockRule'){rows.push({unsupported:true,guards});continue;}
      walk(rule.cssRules,rule.name==='mima-builtins'&&rule.parentStyleSheet===programStyle?.sheet&&!layered?'builtins':true,guards);
     }else if(rule.type===7&&/\b(?:inherit|revert(?:-layer)?)\b/.test(rule.cssText)&&/background(?:-|:)/.test(rule.cssText))rows.push({unsupported:true,guards});
    }
   }
   walk(sheet.cssRules);
   // Known source sheets have the same invalidation authority as the canvas
   // catalog. Untracked sheets must be read live, never cached by filename.
   if(revision)plainSheetCache.set(sheet,{revision,count:sheet.cssRules.length,rows});
   return rows;
  }
  function scan(sheet){
   for(const row of catalog(sheet)){
    if(!valid)return;
    if(row.guards.some(test=>!test()))continue;
    if(row.unsupported){valid=false;return;}
    const {rule,selectors,layered,selectorText}=row;
    if(root.matches(selectorText))for(const selector of selectors){
     if(root.matches(selector)){
      const score=selector==='html'?1:selector===':root'?10:selector==='*'?0:/^html\[data-mima-theme="[\w-]+"\]$/.test(selector)?11:-1;
      inspect(rule.style,score,layered,root);
     }
    }
    if(body.matches(selectorText)||shell?.matches(selectorText))inspect(rule.style,0,layered,body);
   }
  }
  try{
   for(const sheet of [...document.styleSheets,...(document.adoptedStyleSheets||[])]){
    if(ignoredSource(sheet)||sheet.disabled||sheet.media?.mediaText&&!matchMedia(sheet.media.mediaText).matches)continue;
    scan(sheet);if(!valid)return null;
   }
   inspect(root.style,1000,false,root);inspect(body.style,0,false,body);if(shell)inspect(shell.style,0,false,body);
  }catch(_){return null;}
  return valid?{value:winner.value,inheritedVars}:null;
 }
 function resolvePlainRootPaint(plan,css,bodyCss,shellCss){
  if(!plan||css.animationName!=='none'||css.transitionDuration.split(',').some(v=>parseFloat(v)>0)||root.getAnimations().length)return null;
  for(const name of plan.inheritedVars)for(const target of [bodyCss,shellCss])if(target&&/\binherit\b/i.test(target.getPropertyValue(name)))return null;
  const match=/^var\(\s*(--[\w-]+)\s*\)$/.exec(plan.value);
  const value=(match?css.getPropertyValue(match[1]):plan.value).trim();
  if(!/^(?:transparent|#[\da-f]{3,8}|rgba?\(\s*[\d.,%\s]+\))$/i.test(value))return null;
  plainColourProbe.backgroundColor='';plainColourProbe.backgroundColor=value;
  const color=plainColourProbe.backgroundColor;
  if(!color)return null;
  return {...plainRootDefaults,color:color==='transparent'?'rgba(0, 0, 0, 0)':color};
 }
 function sampleAppearance(reads,fits){
  const retainedContract=rootPaintOwner==='contract';
  root.setAttribute('data-mima-canvas-sample',retainedContract?'contract':'');
  // Body paint suppression is a local subject selector, not a root
  // descendant invalidation. Keep the public root sample marker for the
  // native root paint contract and authored selectors.
  body.setAttribute('data-mima-body-paint-sample','');
  let retained=false,predicted=null;
  const oldRootPaint={...rootPaintValues},oldShellPaint=Object.fromEntries(fields.map(n=>[n,root.style.getPropertyValue('--mima-kb-canvas-'+n)]));
  function undoPrediction(){if(!predicted)return;writeShellValues(oldShellPaint);paintRoot('shell',oldRootPaint);predicted=null;stats.prepaintCorrections++;}
  try{
   const hit=!retainedContract&&rootPaintOwner==='shell'&&!nativeStructure?shellPaintSnapshots.get(shellPaintKey()):null;
   const plan=hit&&planPlainRootPaint();
   if(plan&&![...variableDependencies].some(n=>/^--mima-(?:kb|root)-canvas-/.test(n))){
    root.setAttribute('data-mima-root-paint-retained','');retained=true;
    predicted=hit.values;writeShellValues(predicted);paintRoot('shell',predicted);stats.prepaintHits++;
   }
   // Install the temporary paint state before the existing control reads,
   // avoiding a second full style invalidation between control and paint.
   finishControls(fits);
   window.MimaUiDensity?.syncRootText?.();
   // All authored style/geometry reads see the same cascade. Capture the
   // values, since CSSStyleDeclaration remains live after subsequent writes.
   let rootCss=styleOf(root);
   const contract=rootCss.getPropertyValue('--mima-keyboard-root-contract').trim()==='1';
   if(contract&&!retainedContract){
    undoPrediction();root.removeAttribute('data-mima-root-paint-retained');retained=false;
    // Contract paint is the native browser chrome's live source even during
    // sampling. Switch that owner only if this appearance declares it.
    root.setAttribute('data-mima-canvas-sample','contract');
    paintRoot('contract',contractPaint());
   }else if(!contract&&retainedContract)root.setAttribute('data-mima-canvas-sample','');
   let sampled=null,retainedBodyAnimations=null,retainedShellAnimations=null;
   if(retained&&!contract){
    retainedBodyAnimations=body.getAnimations();retainedShellAnimations=shell?.getAnimations()||[];
    const paintTrack=(node,tracks)=>tracks.some(a=>a.effect?.target===node&&a.effect.getKeyframes().some(f=>Object.keys(f).some(k=>/^background/.test(k))));
    if(!paintTrack(body,retainedBodyAnimations)&&!paintTrack(shell,retainedShellAnimations))sampled=resolvePlainRootPaint(planPlainRootPaint(),rootCss,styleOf(body),shell&&styleOf(shell));
    if(sampled&&fields.some(n=>sampled[n]!==hit.base[n]))sampled=null;
   }
   if(retained&&!sampled){undoPrediction();root.removeAttribute('data-mima-root-paint-retained');retained=false;rootCss=styleOf(root);retainedBodyAnimations=null;retainedShellAnimations=null;}
   if(sampled)stats.retainedRootSamples++;else stats.nativeRootSamples++;
   // Keep the native values. Serializing a key repeatedly copies large
   // data-URL wallpapers (including aliases pointing at the same image).
   const values=rootAppearanceValues(rootCss),sameAppearance=sameValues(rootAppearance,values);
   const appearance=sameAppearance?rootAppearance:values;
   authoredRootPaint=sampled||backgroundValues(rootCss);
   const html=backgroundStyle(authoredRootPaint,{contract}),bodyCss=styleOf(body),shellCss=shell&&styleOf(shell);
   const contextKeys=['isolation','opacity','transform','perspective','filter','position','zIndex','contain','zoom'];
   const sides=['Top','Right','Bottom','Left'],boxKeys=sides.flatMap(side=>['padding'+side,'border'+side+'Width']);
   const bs=backgroundStyle(backgroundValues(bodyCss),Object.fromEntries([...contextKeys,...boxKeys].map(name=>[name,bodyCss[name]])));
   const shellStyle=shellCss&&backgroundStyle(backgroundValues(shellCss),{display:shellCss.display,zoom:zoomOf(shell)});
   const animations=retainedBodyAnimations||body.getAnimations(),shellAnimations=retainedShellAnimations||shell?.getAnimations()||[];
   const ownership=shellPaintContract(html,bs,rootCss,bodyCss,shellCss,shellStyle,[root.getAnimations(),animations,shellAnimations]);
   const shellPaint=ownership.projection,shellCropEligible=ownership.crop;
   lastShellFrame=ownership.candidate?ownership.fits:null;
   if(predicted){const actual=shellPaint&&shellValues(shellStyle);if(!actual||fields.some(n=>actual[n]!==predicted[n]))undoPrediction();}
   const rootColor=sampled?sampled.color:rootCss.backgroundColor;
   const ownerAnimations=shellPaint?shellAnimations:animations;
   const rect=body.getBoundingClientRect(),z=zoomOf(body),width=root.clientWidth,height=root.clientHeight;
   const bodyContext=bs.isolation==='isolate'||Number(bs.opacity)<1||bs.transform!=='none'||bs.filter!=='none'||bs.position!=='static'&&bs.zIndex!=='auto'||/layout|paint|strict|content/.test(bs.contain);
   let nativePaint=false;
   const pseudos=['before','after'].map(side=>{
    const css=styleOf(body,'::'+side),z=css.zIndex==='auto'?0:Number(css.zIndex);
    const eligible=bs.transform==='none'?decorationKind(css,side,width,Math.max(height,innerHeight)):null;
    const shown=css.display!=='none'&&css.visibility==='visible'&&Number(css.opacity)!==0&&!['none','normal'].includes(css.content);
    const painted=shown&&(css.backgroundImage!=='none'||!transparent(css.backgroundColor)||css.boxShadow!=='none'||!['""',"''"].includes(css.content)||sides.some(side=>parseFloat(css['border'+side+'Width'])>0));
    if(painted&&(bodyContext&&z<0||!bodyContext&&side==='before'&&z===0)&&!eligible)nativePaint=true;
    const signature=['display','visibility','content','backgroundImage','backgroundColor','opacity','position','zIndex','width','height','top','right','bottom','left','transform','animationName','boxShadow','borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth','mixBlendMode','backdropFilter','webkitBackdropFilter'].map(name=>css[name]);
    return {side,z,eligible,position:css.position,paint:backgroundStyle(backgroundValues(css)),signature};
   });
   const fullBody=sameAppearance&&rootPaintOwner==='body'||Math.abs(rect.left)<2&&Math.abs(rect.top)<2&&Math.abs(rect.width-innerWidth)<2&&Math.abs(rect.height-height)<2&&Math.abs(z-1)<.001;
   const plainBox=boxKeys.every(name=>!parseFloat(bs[name]));
   const animatedBody=animations.some(a=>a.effect?.target===body&&a.effect.getKeyframes().some(f=>Object.keys(f).some(k=>/^background/.test(k))));
   const contractBacking=contract&&colorAlpha(rootColor)===1&&Number(bs.opacity)===1&&bs.filter==='none'&&bs.transform==='none'&&Math.abs(z-1)<.001;
   const source=contract?'contract':authoredBackground(root)&&(!authoredBackground(body)||bs.backgroundImage==='none'&&transparent(bs.backgroundColor))?'root':'body';
   const paint=[appearance,nativeStructure,shellViewportActive,ownership.candidate,ownership.native,shellPaint,shellCropEligible,contractBacking,fullBody,plainBox,animatedBody,source,
    ...[html,bs,shellStyle].flatMap(css=>fields.map(name=>css?.getPropertyValue('background-'+name))),
    ...contextKeys.map(name=>bs[name]),...pseudos.flatMap(row=>row.signature)];
   const samePaint=sameValues(lastPaint,paint);
   const derived=new Map();
   if(!samePaint&&!nativeStructure){
    for(const row of pseudos){
     const proxy=proxies.get(row.side);
     if(proxy&&row.eligible&&!nativePaint)derived.set(proxy,derivedPaint(proxy,row.paint,animations.filter(a=>a.effect?.pseudoElement==='::'+row.side||a.effect?.target?.type==='::'+row.side)));
    }
    if(surface&&!contract&&!shellPaint&&!surface.hasAttribute('data-mima-canvas-contract')&&!surface.hasAttribute('data-mima-canvas-shell'))
     derived.set(surface,derivedPaint(surface,bs));
   }
   const geometry=JSON.stringify([width,height,innerHeight,rect.left,rect.top,rect.width,rect.height,z,
    ...[...contextKeys,...boxKeys].map(name=>bs[name]),...['translate','scale','rotate','willChange','boxSizing'].map(name=>bodyCss[name]),
    ...pseudos.map(row=>row.position),contract,shellPaint,backing?.getBoundingClientRect().toJSON()]);
   for(const read of reads)read();
   return {appearance,sameAppearance,paint,samePaint,rootColor,html,bs,shellStyle,ownership,shellPaint,shellCropEligible,retained:!!sampled,animations,ownerAnimations,nativePaint,source,bodyContext,pseudos,fullBody,plainBox,animatedBody,contract,contractBacking,derived,geometry};
  }catch(error){undoPrediction();throw error;}finally{body.removeAttribute('data-mima-body-paint-sample');root.removeAttribute('data-mima-canvas-sample');root.removeAttribute('data-mima-root-paint-retained');}
 }
 function finishControls(fits){
  window.MimaSettingsMotion?.sync?.();
  const icons=window.MimaUiIcons?.hasAppearanceWork?.();
  window.MimaUiDensity?.syncRootText?.({resizeComposer:!fits.length});
  if(icons)window.MimaUiIcons.syncAppearance();
  // Icon reconciliation can change the authored cascade and the input's
  // available width. Measure the real composer after it restores that DOM.
  for(const fit of fits)fit();
 }
 function commit(reads,fits){
  consume(observer.takeRecords());
  const catalogDirty=stylesDirty;
  if((dirty||stylesDirty||dependenciesDirty)&&sourceRules())dirty=true;
  if(catalogDirty||dirty)observeAppearance();
  if(!dirty){finishControls(fits);for(const read of reads)read();return;}
  dirty=false;
  const structure=structuralPaint();if(structure!==nativeStructure){nativeStructure=structure;updateProbes();updateInline();}
  if(nativeStructure){
   // Structural selectors must see the real body children during sampling.
   for(const row of backgroundAnimations)row.animation.cancel();backgroundAnimations=[];
   backing?.remove();backing=null;surface=null;proxies.clear();grouped=false;
   root.removeAttribute('data-mima-canvas-overlay');
  }
  const sample=traceTime('sampleAppearance',()=>sampleAppearance(reads,fits));
  const {appearance,sameAppearance,paint,samePaint,html,bs,shellStyle,ownership,shellPaint,shellCropEligible,animations,ownerAnimations,nativePaint,bodyContext,pseudos,fullBody,plainBox,animatedBody,contract,contractBacking,derived,geometry}=sample;
  rootAppearance=appearance;lastMatches=matchesKey();
  if(samePaint){window.MimaPerfDiagnostics?.trace('canvas.unchangedPaint');rememberShellPaint(sample);if(geometry!==appliedGeometry)scheduleGeometry();return;}
  lastPaint=paint;stats.syncs++;window.MimaPerfDiagnostics?.trace('canvas.commitChangedPaint');
  root.toggleAttribute('data-mima-shell-wallpaper',shellPaint);
  root.removeAttribute('data-mima-shell-crop-paint');
  if(shellPaint)copyShellPaint(shellStyle);
  if(nativeStructure){
   if(!shellPaint)for(const name of fields)root.style.removeProperty('--mima-kb-canvas-'+name);
   commitRootCanvas(html,bs,'body-native',shellPaint,contract,sameAppearance,ownership.native);
   for(const name of ['data-mima-body-fallback','data-mima-canvas-before','data-mima-canvas-after'])root.removeAttribute(name);
   root.setAttribute('data-mima-canvas-source',contract?'contract':'body-native');
   root.setAttribute('data-mima-canvas-ready','');committedThemeColor(sample);scheduleGeometry();return;
  }
  if(ownership.native){
   // Revoke the projection and the suppression lease together. Restore the
   // exact author cascade, including root/body gradients and pseudo-elements.
   commitRootCanvas(html,bs,'body-native',false,contract,sameAppearance,true);
   for(const row of backgroundAnimations)row.animation.cancel();backgroundAnimations=[];
   grouped=false;surface?.remove();surface=null;syncPseudos(pseudos.map(row=>({...row,eligible:null})),animations);
   for(const name of fields)root.style.removeProperty('--mima-kb-canvas-'+name);
   root.removeAttribute('data-mima-body-fallback');root.setAttribute('data-mima-canvas-source','body-native');
   root.setAttribute('data-mima-canvas-ready','');committedThemeColor(sample);scheduleGeometry();return;
  }
  let {source}=sample;
  if(nativePaint&&source==='body')source='body-native';
  // Shell artwork owns the shared paint values; body promotion may not overwrite them.
  if(!shellPaint&&source==='body'&&!bodyContext&&!nativePaint&&fullBody&&plainBox&&!animatedBody&&html.backgroundImage==='none'&&(colorAlpha(bs.backgroundColor)===1||transparent(bs.backgroundColor))){
   source='body-root';
   for(const name of fields){
    const value=name==='color'&&transparent(bs.backgroundColor)?html.backgroundColor:bs.getPropertyValue('background-'+name);
    if(root.style.getPropertyValue('--mima-kb-canvas-'+name)!==value)root.style.setProperty('--mima-kb-canvas-'+name,value);
   }
  }
  commitRootCanvas(html,bs,source,shellPaint,contract,sameAppearance);
  if(shellPaint&&!nativePaint&&!bodyContext)source='shell-root';
  const native=syncPseudos(nativePaint?pseudos.map(row=>({...row,eligible:null})):pseudos,animations);
  // Keep negative decorations below the author's body paint.
  for(const [rank,proxy]of [...proxies.values()].sort((a,b)=>Number(a.dataset.mimaCanvasZ)-Number(b.dataset.mimaCanvasZ)).entries()){
   proxy.parentElement.style.zIndex=String(!bodyContext&&Number(proxy.dataset.mimaCanvasZ)<0?-10+rank:2+rank);
   proxy.style.zIndex='auto';
  }
  root.toggleAttribute('data-mima-body-fallback',contractBacking);
  let backingZ=bodyContext?'-2':'0';
  if(shellPaint&&nativePaint)backingZ=bodyContext?String(Math.min(-2,...pseudos.map(({z})=>Number.isFinite(z)&&z<0?z-1:-2))):'-1';
  grouped=contractBacking||shellPaint||!nativePaint&&source==='body';
  if(grouped){
   if(!surface){surface=document.createElement('div');surface.className='mima-theme-canvas-surface';ensureBacking().append(surface);}
   if(!derived.has(surface))clearReconciledPaint(surface);
   surface.style.font='inherit';
   ensureBacking().style.zIndex=backingZ;
   surface.style.zIndex=shellPaint?'-20':bodyContext?'-1':'1';
   surface.toggleAttribute('data-mima-canvas-contract',contract);
   surface.toggleAttribute('data-mima-canvas-shell',shellPaint);
   if(source==='body')source+='-layered';root.setAttribute('data-mima-canvas-overlay','');
  }else{surface?.remove();surface=null;if(backing)backing.style.zIndex=backingZ;if(!proxies.size&&probeHost?.parentElement!==backing){backing?.remove();backing=null;root.removeAttribute('data-mima-canvas-overlay');}}
  if(!shellPaint&&!['body-root','shell-root'].includes(source))for(const name of fields)root.style.removeProperty('--mima-kb-canvas-'+name);
  root.setAttribute('data-mima-canvas-source',source);
  root.setAttribute('data-mima-canvas-ready','');
  // Only hand off an opaque, static, mobile shell whose full-size wallpaper
  // has already been committed to the root and backing. Leave complex native
  // compositing and animated wallpaper untouched; sampling always sees author CSS.
  root.toggleAttribute('data-mima-shell-crop-paint',rootPaintOwner==='shell'&&source==='shell-root'&&!!surface&&shellCropEligible);
  syncBackgroundAnimations(ownerAnimations);
  reconcilePaint(native,surface&&!contract&&!shellPaint?bs:null,derived);
  committedThemeColor(sample);rememberShellPaint(sample);
  const nextProxies=[...proxies.values()];
  if(geometry!==appliedGeometry||backing!==geometryBacking||surface!==geometrySurface||
     nextProxies.length!==geometryProxies.length||nextProxies.some((node,i)=>node!==geometryProxies[i])){
   appliedGeometry=geometry;geometryBacking=backing;geometrySurface=surface;geometryProxies=nextProxies;
   if(geometryFrame){cancelAnimationFrame(geometryFrame);geometryFrame=0;}
   updateGeometry();
  }
 }
 const presentation=new Map();
 let pendingPaint=null,syncing=false,paintReceiptFrame=0;
 // CSS selection is entitled to the first successful commit of its own
 // stylesheet, not to global appearance quiescence. Use the same commit
 // scheduler, but a separate generation-owned completion for that paint.
 // Later unrelated geometry/animation/typography work must not move it.
 const cssPaintWaiters=new Set(),cssPresentedWaiters=new Set();
 let cssPresentedFrame=0;
 function finishCssPaintWaiters(){
  if(document.hidden){
   if(cssPresentedFrame){cancelAnimationFrame(cssPresentedFrame);cssPresentedFrame=0;}
   for(const receipt of [...cssPresentedWaiters])receipt.finish();
  }else if(cssPresentedWaiters.size&&!cssPresentedFrame){
   const batch=[...cssPresentedWaiters];
   cssPresentedFrame=requestAnimationFrame(()=>{
    cssPresentedFrame=0;
    for(const receipt of batch)if(cssPresentedWaiters.has(receipt))receipt.finish();
    finishCssPaintWaiters();
   });
  }
 }
 function settleCssPaint(signal){
  if(signal?.aborted)return Promise.reject(new DOMException('CSS paint superseded','AbortError'));
  return new Promise((resolve,reject)=>{
   const perf=window.MimaPerfDiagnostics,started=perf?.isTracing()?performance.now():null;
   const receipt={didCommit(){
    if(started===null)return;
    this.committedAt=performance.now();perf.trace('canvas.cssWaitToCommit',this.committedAt-started);
   },finish(error){
    if(this.committedAt!==undefined)perf.trace('canvas.cssWaitToPresent',performance.now()-this.committedAt);
    cssPaintWaiters.delete(receipt);cssPresentedWaiters.delete(receipt);
    signal?.removeEventListener('abort',abort);
    error?reject(error):resolve();
   }};
   const abort=()=>receipt.finish(new DOMException('CSS paint superseded','AbortError'));
   cssPaintWaiters.add(receipt);signal?.addEventListener('abort',abort,{once:true});
   if(document.hidden&&!syncing)sync();else schedule();
  });
 }
 // A committed DOM is not yet a presented frame. Resolve paint receipts at
 // the following rendering opportunity, after the UA can paint this commit.
 // Keep the same receipt if another presentation arrives in the meantime.
 // Hidden documents have no frame to present: commit and settle directly.
 function finishPaintReceipt(receipt){
  if(pendingPaint!==receipt||needsPaint())return;
  if(document.hidden){pendingPaint=null;receipt.resolve();return;}
  if(paintReceiptFrame)return;
  paintReceiptFrame=requestAnimationFrame(()=>{
   paintReceiptFrame=0;
   if(pendingPaint!==receipt)return;
   consume(observer.takeRecords());
   if(needsPaint()){schedule();return;}
   pendingPaint=null;receipt.resolve();
  });
 }
 function sync(){return traceTime('sync',syncNow);}
 function syncNow(){
  const receipt=pendingPaint;
  const cssBatch=[...cssPaintWaiters];
  if(paintReceiptFrame){cancelAnimationFrame(paintReceiptFrame);paintReceiptFrame=0;}
  if(frame){cancelAnimationFrame(frame);frame=0;}
  syncing=true;
  try{
   const work=[...presentation.values()];presentation.clear();
   // Apply geometry before mode so an intermediate root font never forces
   // layout before both user preferences are ready to paint.
   for(const {write,read}of work)if(read)write();
   for(const {write,read}of work)if(!read)write();
   // Apply input preparation and the author media writes before any live
   // measurement. Finish controls before the temporary wallpaper sample.
   const fits=work.map(({fit})=>fit?.()).filter(Boolean);
   commit(work.flatMap(({read})=>read?[read]:[]),fits);consume(observer.takeRecords());
   for(const waiter of cssBatch)if(cssPaintWaiters.delete(waiter)){waiter.didCommit();cssPresentedWaiters.add(waiter);}
   finishCssPaintWaiters();
   if(receipt)finishPaintReceipt(receipt);
  }
  catch(error){
   for(const waiter of cssBatch)if(cssPaintWaiters.has(waiter))waiter.finish(error);
   if(receipt){if(pendingPaint===receipt)pendingPaint=null;receipt.reject(error);}
   else if(!cssBatch.length)throw error;
  }
  finally{
   syncing=false;
   if(needsPaint()||cssPaintWaiters.size){
    if(document.hidden&&(pendingPaint||cssPaintWaiters.size))queueMicrotask(sync);
    else schedule();
   }
  }
 }
 const needsPaint=()=>dirty||stylesDirty||presentation.size>0||window.MimaUiIcons?.hasAppearanceWork?.()||window.MimaUiDensity?.hasRootTextWork?.()||window.MimaSettingsMotion?.pending?.();
 function schedule(){
  if(frame||syncing){window.MimaPerfDiagnostics?.trace('canvas.invalidationCoalesced');return;}
  window.MimaPerfDiagnostics?.trace('raf.canvas');
  frame=requestAnimationFrame(sync);
 }
 function queuePresentation(key,write,read,fit){if(key==='density')presentation.delete('density-core');presentation.set(key,{write,read,fit});schedule();}
 // An immediate density application can arrive while a committed colour
 // choice is waiting for its paint. Join that very presentation instead of
 // making the browser lay out the old palette at the new density first.
 // Explicit slider work owns its reading anchor and must not be replaced.
 function joinPendingColorDensity(write,fit,changed){
  if(syncing||!presentation.has('color-mode')||presentation.has('density')||(!changed&&!presentation.has('density-core')))return false;
  queuePresentation('density-core',write,()=>{},fit);return true;
 }
 function settle(){
  consume(observer.takeRecords());
  if(!needsPaint()&&!pendingPaint)return Promise.resolve();
  if(!pendingPaint){
   let resolve,reject;
   const promise=new Promise((ok,fail)=>{resolve=ok;reject=fail;});
   pendingPaint={promise,resolve,reject};
  }
  const {promise}=pendingPaint;
  if(document.hidden&&!syncing)sync();else if(needsPaint()||!paintReceiptFrame)schedule();
  return promise;
 }
 // The viewport callback has committed all geometry and keyboard flags.
 // Consume that final cascade in the same rendering opportunity, before
 // root observers force a separate typography sample or the browser lays
 // out the unsampled shell. Preserve pending presentation/receipt ordering.
 function settleViewportCommit(){
  if(syncing)return;
  consume(observer.takeRecords());
  window.MimaUiDensity?.collectRootTextWork?.();
  if(needsPaint())sync();
 }
 function settleIfDirty(){
  consume(observer.takeRecords());
  return needsPaint()||pendingPaint?settle():undefined;
 }
 function authorSheetChanged(sheet){
  if(!sheet||ignoredSource(sheet)){stats.ignoredBrowserSheets++;traceEvent('ignored-cssom',sheet?.ownerNode);return;}
  traceEvent('author-cssom',sheet.ownerNode);
  plainSheetCache.delete(sheet);invalidSheets.add(sheet);stylesDirty=true;schedule();
 }
 function authorCssomChanged(owner,name){
  if(!owner)return;
  let sheet=owner.parentStyleSheet||owner;
  while(sheet.ownerRule?.parentStyleSheet)sheet=sheet.ownerRule.parentStyleSheet;
  if(ignoredSource(sheet)||invalidSheets.has(sheet)||!sheet.ownerNode?.isConnected&&!(document.adoptedStyleSheets||[]).includes(sheet))return;
  if(name!==null){
   if(!paintDependency(name)&&name!=='color'&&!name.startsWith('--'))return;
   if(!subjectRules.has(owner)&&owner.parentRule?.type!==7)return;
  }
  authorSheetChanged(sheet);
 }
 function authorMediaChanged(sheet){if(sheet&&ignoredSource(sheet)){stats.ignoredBrowserSheets++;traceEvent('ignored-media',sheet.ownerNode);return;}mediaDirty=true;if(sheet){plainSheetCache.delete(sheet);invalidSheets.add(sheet);stylesDirty=true;}else dirty=true;schedule();}
 window.MimaThemeCanvas={diagnosticTraceStart:traceStart,diagnosticTraceSnapshot:traceSnapshot,diagnosticTraceEnd:traceEnd,sync,requestSync:schedule,queuePresentation,joinPendingColorDensity,settle,settleIfDirty,settleViewportCommit,settleCssPaint,serializeRule,authorSheetChanged,authorMediaChanged,authorCssomChanged,invalidate(){for(const sheet of [...document.styleSheets,...(document.adoptedStyleSheets||[])])if(!ignoredSource(sheet))invalidSheets.add(sheet);stylesDirty=true;dirty=true;sync();},getStats:()=>({...stats,paintSourceRevision,liveMediaBindings:mediaTargets.filter(Boolean).length,rootOwner:rootPaintOwner,source:root.getAttribute('data-mima-canvas-source'),backings:backing?.isConnected?1:0,overlays:proxies.size}),getPaintState:()=>({owner:rootPaintOwner,background:Object.fromEntries(fields.map(name=>[name,styleOf(root).getPropertyValue('background-'+name)])),bodyColor:styleOf(body).backgroundColor,themeColor:document.querySelector('meta[name="theme-color"]')?.getAttribute('content')||'',rootCommits:stats.rootCommits})};
 window.addEventListener('pageshow',()=>{dirty=true;sync();scheduleGeometry();});
 document.addEventListener('visibilitychange',()=>{if(pendingPaint||cssPaintWaiters.size||cssPresentedWaiters.size||!document.hidden)sync();});
 window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener?.('change',()=>{dirty=true;schedule();});
 sync();
})();
