/* Text preferences and legacy compact typography are independent of the physical viewport. */
(() => {
 'use strict';
 const doc=document,root=doc.documentElement;
 // V5.94 default UI density was 80%, migrated to display 100% in app.js.
 const LEGACY_DEFAULT_UI_DENSITY=80,DISPLAY_DEFAULT_DENSITY=100;
 const compactBaseline=LEGACY_DEFAULT_UI_DENSITY/DISPLAY_DEFAULT_DENSITY;
 let density=DISPLAY_DEFAULT_DENSITY,lastApplied='',textFactor=1,remCorrection=1;
 const projected=new WeakMap(),inlineFonts=new WeakMap();
 const themeTags='#mima-global-css-style,#mima-custom-css-style,#assistant-custom-css,#novel-project-custom-css,#mima-atelier-runtime-style,style[data-mima-display-sheet]';
 const textProperties=/^(?:font-size|font|line-height|letter-spacing|word-spacing|text-indent|text-decoration-thickness|text-underline-offset)$/;
 const geometryProperties=/^(?:width|height|min-width|min-height|max-width|max-height|(?:min-|max-)?(?:inline|block)-size|(?:margin|padding|border|outline|inset|scroll-padding|scroll-margin|gap|row-gap|column-gap)(?:-[a-z-]+)?|(?:top|left|right|bottom)$|(?:flex-basis|box-shadow|text-shadow|background(?:-size|-position(?:-[xy])?)?|filter|backdrop-filter|-webkit-backdrop-filter|transform|transform-origin|translate|perspective|perspective-origin|grid-template-(?:columns|rows)|grid-auto-(?:columns|rows)|column-width|stroke-width|border-spacing|clip-path|object-position|offset-distance))$/;
 const alreadyScaled=value=>/var\(\s*--mima-(?:component-unit|legacy-coordinate-scale|ui-scale|density-factor|effective-story-font-size|browser-text-factor|rem-text-correction|projected-font-)/.test(value);
 let nativeTextSizing=false;
 const htmlFontVariable=name=>'--mima-html-font-value-'+name.slice(2);
 const htmlTextScale='var(--mima-html-font-unit,1)';
 const htmlBrowserScale='var(--mima-html-browser-text-factor,1)';
 // Token-aware dimension projection of individual CSSOM declaration values.
 // Never touch strings, URLs, colors, custom identifiers, time, angle, em or
 // percentage sizes. The CSS parser retains selector/layer/priority semantics.
 function mapValue(value,{text=false,scale=true,author=false,html=false}={}){
  let out='';
  for(let i=0;i<value.length;){
   const c=value[i];
   if(c==='"'||c==="'"){let j=i+1;while(j<value.length){if(value[j]==='\\'){j+=2;continue;}if(value[j++]===c)break;}out+=value.slice(i,j);i=j;continue;}
   if(c==='/'&&value[i+1]==='*'){const e=value.indexOf('*/',i+2),j=e<0?value.length:e+2;out+=value.slice(i,j);i=j;continue;}
   if(c==='#'){const m=/^#[\w-]+/.exec(value.slice(i));if(m){out+=m[0];i+=m[0].length;continue;}}
   const dim=/^[+-]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][+-]?\d+)?(px|rem|pt|pc|in|cm|mm|q|(?:s|l|d)?v(?:w|h|min|max)|ch|ex|cap|ic)\b/i.exec(value.slice(i));
   if(dim&&!/[\w.-]/.test(value[i+dim[0].length]||'')){
    const raw=dim[0],unit=dim[1].toLowerCase(),number=parseFloat(raw);let factors=[];
    const relative=/^(?:ch|ex|cap|ic)$/.test(unit),viewport=/v(?:w|h|min|max)$/.test(unit);
    if(!relative&&(!viewport||text)&&number!==0){
     if(scale){
      const multiplier=html?htmlTextScale:author?'var(--mima-author-font-unit,1)':'var(--mima-font-unit,1)';
      factors.push(text?multiplier:'var(--mima-component-unit,1)');
     }
     if(text){
      const rem=html?'var(--mima-html-rem-text-correction,1)':'var(--mima-rem-text-correction,1)';
      factors.push(unit==='rem'?rem:html?htmlBrowserScale:'var(--mima-browser-text-factor,1)');
     }
    }
    out+=factors.length?'calc('+raw+' * '+factors.join(' * ')+')':raw;i+=raw.length;continue;
   }
   const id=/^(?:--)?[-_a-zA-Z\u0080-\uffff][-_a-zA-Z0-9\u0080-\uffff]*/.exec(value.slice(i));
   if(id){const name=id[0];let j=i+name.length;
    if(value[j]==='('){let end=j+1,depth=1,quote='';for(;end<value.length;end++){const ch=value[end];if(ch==='\\'){end++;continue;}if(quote){if(ch===quote)quote='';continue;}if(ch==='"'||ch==="'"){quote=ch;continue;}if(ch==='(')depth++;else if(ch===')'&&!--depth)break;}
     if(depth){out+=value.slice(i);break;}
     const inside=value.slice(j+1,end),lower=name.toLowerCase();
     if(lower==='url'||lower==='attr'||lower==='env'||lower==='src'||lower==='image-set'||lower==='-webkit-image-set'){out+=value.slice(i,end+1);}
     else if(lower==='var'){
      const m=/^\s*(--[-\w\u0080-\uffff]+)\s*(?:,([\s\S]*))?$/.exec(inside);
      if(!m)out+=value.slice(i,end+1);
      else if(html){
       const fallback=m[2]===undefined?'':','+mapValue(m[2],{text,scale,author,html});
       const original='var('+m[1]+fallback+')';
       out+=m[1]==='--story-font-size'?'calc('+original+' * '+htmlTextScale+' * '+htmlBrowserScale+')':'var('+htmlFontVariable(m[1])+','+original+')';
      }
      else if(m[1]==='--story-font-size'&&text)out+='var(--mima-effective-story-font-size)';
      else out+=value.slice(i,end+1); // Native var() resolution, including fallback and CSS-wide resets.
     }else out+=name+'('+mapValue(inside,{text,scale,author,html})+')';
     i=end+1;continue;
    }out+=name;i=j;continue;
   }
   out+=c;i++;
  }return out;
 }
 function dimensions(value){return mapValue(value,{scale:!alreadyScaled(value)});}
 function projectHtmlFontVariables(style,values){
  // A non-native engine can't scale the resolved font. Carry a second value
  // through the same CSS cascade for text, leaving the original variable for
  // artwork, layout and the program. URLs and non-text values need no copy.
  for(const [name,value,priority] of values){
   if(!name.startsWith('--')||name.startsWith('--mima-html-font-')||!value.trim())continue;
   if(!/^(?:[-.\d+]|(?:calc|min|max|clamp|var|env)\(|(?:inherit|initial|unset|revert|revert-layer|smaller|larger|(?:xx?-|xxx-)?(?:small|large)|medium|normal)\s*$)/i.test(value.trim()))continue;
   const projected=alreadyScaled(value)?value:mapValue(value,{text:true,author:true,html:true});
   style.setProperty(htmlFontVariable(name),projected,priority);
  }
 }
 function projectStyle(style,kind='author'){
  const author=kind==='author',allLengths=author||kind==='atelier';
  const values=[...style].map(name=>[name,style.getPropertyValue(name),style.getPropertyPriority(name)]);
  if(author&&!nativeTextSizing)projectHtmlFontVariables(style,values);
  if(!style.getPropertyValue('font-size')&&style.getPropertyValue('font'))values.push(['font',style.getPropertyValue('font'),style.getPropertyPriority('font')]);
  for(const [name,value,priority] of values){
   if(!value.trim()||name.startsWith('--'))continue; // Never mutate the author variable cascade.
   if(name==='text-size-adjust'||name==='-webkit-text-size-adjust'){
    if(author&&!value.includes('--mima-normalized-text-adjust')){
     // The program keeps its own adjustment. HTML composes an author's local
     // percentage with the user setting, including an explicit authored 100%.
     const authored=value.trim();
     let adjust=authored;
     if(/^(?:[\d.]+%|(?:calc|min|max|clamp|var|env)\()/i.test(authored))adjust='calc('+authored+' * var(--mima-html-native-text-factor,1))';
     else if(/^(?:none|auto|initial)$/i.test(authored))adjust='var(--mima-html-text-adjust,'+authored+')';
     style.setProperty(name,'var(--mima-normalized-text-adjust,'+adjust+')',priority);
    }
    continue;
   }
   const text=textProperties.test(name),geometry=allLengths&&geometryProperties.test(name);
   if(!text&&!geometry)continue;
   if(/var\(\s*--mima-(?:effective-story-font-size|browser-text-factor|rem-text-correction|font-unit|author-font-unit|density-text-unit|input-unit|use-program-author-text)/.test(value))continue;
   let next=value;
   if(text){
    // Restore compact program text. Author sizes are not chrome coordinates.
    // Relative em/% continue to inherit once; preserve the native variable cascade.
    if(!author)next=next.replace(/var\(\s*--mima-component-unit(?:\s*,[^)]*)?\)/g,'var(--mima-font-unit,1)');
    if(!nativeTextSizing||!author)next=mapValue(next,{text:true,author,scale:!alreadyScaled(next)&&!next.includes('--mima-font-unit')});
    if(author&&!nativeTextSizing&&!alreadyScaled(value)){
     const html=mapValue(value,{text:true,author:true,html:true});
     if(html!==next)next='var(--mima-use-program-author-text,'+next+') var(--mima-use-html-author-text,'+html+')';
    }
   }else next=mapValue(value,{scale:!alreadyScaled(value)});
   if(next!==value)style.setProperty(name,next,priority);
  }
 }
 function projectSheet(sheet,kind='author'){
  if(!sheet||projected.has(sheet))return false;
  let rules;try{rules=sheet.cssRules;}catch(error){if(error.name==='SecurityError')return false;throw error;}
  projected.set(sheet,kind);
  function walk(list){for(const rule of list){
   if(rule.type===3){if(rule.styleSheet)projectSheet(rule.styleSheet,kind);continue;}
   if(rule.style&&(rule.type===1||rule.type===8||rule.constructor?.name==='CSSNestedDeclarations'))projectStyle(rule.style,kind);
   if(rule.cssRules)walk(rule.cssRules);
  }}walk(rules);return true;
 }
 function projectTag(tag){
  const sheet=tag?.sheet;if(!sheet)return false;
  const author=tag.matches(themeTags);
  if(author){
   if(!tag.hasAttribute('data-mima-display-sheet'))window.MimaStoryDisplay?.indexPaintSheet(sheet);
   window.MimaThemeEngine?.projectAuthorStyle(tag);
  }
  return projectSheet(sheet,author?'author':'program');
 }
 function projectAuthorMedia(){
  for(const tag of doc.head.querySelectorAll(themeTags))projectTag(tag);
 }
 function install(){for(const node of doc.head.querySelectorAll('link[rel="stylesheet"],'+themeTags))projectTag(node);}
 // A neutral rem probe measures the actual root length before inherited
 // text-size-adjust. The root's percentage and the rem contribution are
 // independent; an already-adjusted rem is not multiplied a second time.
 const probe=doc.createElement('div');probe.setAttribute('aria-hidden','true');probe.style.cssText='position:fixed!important;left:0!important;top:0!important;visibility:hidden!important;pointer-events:none!important;z-index:-1!important;width:0!important;height:0!important;overflow:hidden!important;contain:strict!important';
 const rem=doc.createElement('span'),medium=doc.createElement('span'),nativeSample=doc.createElement('span');
 for(const [el,size]of [[rem,'1rem'],[medium,'medium'],[nativeSample,'16px']]){el.style.cssText='display:block!important;box-sizing:content-box!important;font-family:sans-serif!important;font-size:'+size+'!important;text-size-adjust:100%!important;-webkit-text-size-adjust:100%!important;line-height:1!important;width:1em!important;height:1em!important;padding:0!important;border:0!important;margin:0!important;zoom:1!important';probe.append(el);}
 nativeSample.style.setProperty('text-size-adjust','125%','important');nativeSample.style.setProperty('-webkit-text-size-adjust','125%','important');
 // Some engines parse the property but do not actually resize rendered text.
 // Measure capability rather than infer it from UA or CSS.supports().
 doc.body.append(probe);
 nativeTextSizing=Math.abs(parseFloat(getComputedStyle(nativeSample).fontSize)-20)<.35;
 function readText(){
  const style=getComputedStyle(root),adjust=style.getPropertyValue('text-size-adjust')||style.getPropertyValue('-webkit-text-size-adjust');
  const pct=/^\s*(\d+(?:\.\d+)?)%\s*$/.exec(adjust),neutralRem=parseFloat(getComputedStyle(rem).fontSize),neutralMedium=parseFloat(getComputedStyle(medium).fontSize);
  const native=pct&&Number(pct[1])>0?Number(pct[1])/100:1,base=neutralMedium>0?neutralMedium:16;
  textFactor=native!==1?native:base/16;
  // In the observed Alook environment the neutral rem may already be reduced;
  // in Chromium it is not. The measured length distinguishes those paths.
  remCorrection=native!==1&&(Math.abs(neutralRem-base*native)<.35||Math.abs(neutralRem-16*native)<.35)?1:(native===1?1:native);
  return {adjust,rootFont:style.fontSize,neutralRem,neutralMedium,textFactor,remCorrection,nativeTextSizing};
 }
 function setVar(name,value,node=root){value=String(value);if(node.style.getPropertyValue(name)!==value)node.style.setProperty(name,value);}
 let lastText=null,rootFontOverride=null,rootObserver=null;
 function restoreRawRoot(){
  if(!rootFontOverride)return;
  const current=root.style.getPropertyValue('font-size'),priority=root.style.getPropertyPriority('font-size');
  if(current===rootFontOverride.applied&&priority==='important'){
   if(rootFontOverride.value)root.style.setProperty('font-size',rootFontOverride.value,rootFontOverride.priority);
   else root.style.removeProperty('font-size');
  }
  rootFontOverride=null;
 }
 function hasAuthoredRootSize(){
  // Only user theme sheets are relevant: the application never owns root
  // typography. Evaluate active rules anew, never classify an inactive rule
  // permanently. If a theme authors its own root size, preserve that baseline.
  function walk(rules){for(const rule of rules){
   if(rule.type===4&&!matchMedia(rule.conditionText).matches)continue;
   if(rule.type===12&&!CSS.supports(rule.conditionText))continue;
   if(rule.selectorText&&rule.style?.getPropertyValue('font-size')){try{if(root.matches(rule.selectorText))return true;}catch(_){return true;}}
   if(rule.type===3){try{if(rule.styleSheet&&walk(rule.styleSheet.cssRules))return true;}catch(_){return true;}}
   if(rule.cssRules&&walk(rule.cssRules))return true;
  }return false;}
  for(const tag of doc.querySelectorAll(themeTags)){if(tag.disabled||tag.sheet?.disabled||tag.media&&!matchMedia(tag.media).matches)continue;try{if(tag.sheet&&walk(tag.sheet.cssRules))return true;}catch(_){return true;}}
  return false;
 }
 function normalizeNativeRem(raw){
  if(!nativeTextSizing||Math.abs(raw.textFactor-1)<.001||!(raw.neutralRem>0))return false;
  const value=root.style.getPropertyValue('font-size'),priority=root.style.getPropertyPriority('font-size');
  let base=0;
  if(value){
   // The app has no inline root font-size setting. Compare a browser-provided
   // inline change against the live authored cascade with the inline removed.
   // The temporary removal is synchronous, before paint, and restored exactly.
   root.style.removeProperty('font-size');base=parseFloat(getComputedStyle(rem).fontSize);root.style.setProperty('font-size',value,priority);
  }else if(!hasAuthoredRootSize()){
   // If the browser also changed its default medium size, use the CSS initial
   // design reference only when the measured root follows that browser value.
   base=16;
  }
  if(!(base>0)||Math.abs(raw.neutralRem-base*raw.textFactor)>.35)return false;
  const next=String(base)+'px';root.style.setProperty('font-size',next,'important');
  rootFontOverride={value,priority,applied:root.style.getPropertyValue('font-size')};return true;
 }
 function apply(){
  restoreRawRoot();lastText=readText();const typography=density/DISPLAY_DEFAULT_DENSITY,scale=compactBaseline*typography;
  const normalized=normalizeNativeRem(lastText);
  // Root normalization is browser-only, never dependent on the app slider.
  // The independent neutral probe always reads the original cascade above.
  lastText.normalizedRem=parseFloat(getComputedStyle(rem).fontSize);
  lastText.rootRemNormalized=normalized;
  const nativeFactor=nativeTextSizing?typography*textFactor:1;
  lastText.nativeFactor=nativeFactor;
  root.dataset.mimaDensityCoordinates='components';
  root.dataset.mimaAuthorThemeActive=[...doc.querySelectorAll('#mima-global-css-style,#mima-custom-css-style,#mima-atelier-runtime-style')].some(tag=>tag.textContent.trim()&&!tag.disabled&&!tag.sheet?.disabled&&(!tag.media||matchMedia(tag.media).matches))?'1':'0';
  setVar('--mima-ui-scale',1);setVar('--mima-density-factor',scale);setVar('--mima-component-unit',scale);setVar('--mima-legacy-coordinate-scale',scale);
  setVar('--mima-density-text-unit',compactBaseline*(nativeTextSizing?1:typography));setVar('--mima-browser-text-global',nativeTextSizing?1:textFactor);
  setVar('--mima-font-unit',1);setVar('--mima-browser-text-factor',1);setVar('--mima-rem-text-correction',1);
  setVar('--mima-font-unit',compactBaseline*(nativeTextSizing?1:typography),doc.body);
  setVar('--mima-app-author-font-unit',nativeTextSizing?1:typography,doc.body);
  setVar('--mima-author-font-unit','var(--mima-app-author-font-unit)',doc.body);
  setVar('--mima-browser-text-factor',nativeTextSizing?1:textFactor,doc.body);
  setVar('--mima-rem-text-correction',nativeTextSizing?1:remCorrection,doc.body);
  setVar('--mima-input-unit',nativeTextSizing?scale/typography:scale*remCorrection,doc.body);
  setVar('--mima-app-text-adjust',(nativeFactor*100)+'%',doc.body);
  // Native sizing scales the resolved glyph sizes once, including author CSS
  // variables. On other engines the author length projection carries density.
  setVar('--mima-html-native-text-factor',nativeFactor,doc.body);
  setVar('--mima-html-text-adjust',(nativeFactor*100)+'%',doc.body);
  setVar('--mima-html-font-unit',nativeTextSizing?1:typography);
  setVar('--mima-html-browser-text-factor',nativeTextSizing?1:textFactor);
  setVar('--mima-html-rem-text-correction',nativeTextSizing?1:remCorrection);
  setVar('--mima-normalized-text-adjust','var(--mima-app-text-adjust)',doc.body);
  // This is the global text policy, not a geometry scale. Descendant rules
  // continue to resolve their own font and variable cascade natively.
  for(const prop of ['text-size-adjust','-webkit-text-size-adjust'])if(doc.body.style.getPropertyValue(prop)!=='var(--mima-normalized-text-adjust,100%)')doc.body.style.setProperty(prop,'var(--mima-normalized-text-adjust,100%)','important');
  // Discard only this synchronous commit's own root style mutations. Otherwise
  // a reversible root probe could schedule itself indefinitely.
  rootObserver?.takeRecords();
  const key=JSON.stringify([density,textFactor,remCorrection,normalized,lastText.normalizedRem]);if(key!==lastApplied){lastApplied=key;requestAnimationFrame(()=>window.autoResizeInput?.());doc.dispatchEvent(new CustomEvent('mima-density-change'));}
 }
 let scheduled=false;function schedule(){if(scheduled)return;scheduled=true;queueMicrotask(()=>{scheduled=false;apply();});}
 function inlineFont(el){if(el.nodeType!==1||el.closest('.tavern-story-content,[data-mima-display-boundary],.novel-reading-body,.novel-prose-view,.novel-draft-prose'))return;const value=el.style.fontSize;if(!value||inlineFonts.get(el)===value)return;const next=mapValue(value,{text:true,scale:!alreadyScaled(value)&&!value.includes('--mima-font-unit')});if(next!==value)el.style.setProperty('font-size',next,el.style.getPropertyPriority('font-size'));inlineFonts.set(el,el.style.fontSize);}
 function adapt(node){if(!node)return;inlineFont(node);for(const el of node.querySelectorAll('[style*="font-size"]'))inlineFont(el);}
 const panels=['settings-content','assistant-studio-root','novel-studio-root','compat-lab'];
 for(const id of panels){const panel=doc.getElementById(id);if(!panel)continue;adapt(panel);new MutationObserver(records=>{for(const record of records){if(record.type==='attributes')inlineFont(record.target);else for(const node of record.addedNodes)if(node.nodeType===1&&!node.matches('.tavern-story-content,[data-mima-display-boundary]')&&!node.closest('.tavern-story-content,[data-mima-display-boundary]'))adapt(node);}}).observe(panel,{childList:true,subtree:true,attributes:true,attributeFilter:['style']});}
 function rebaseUrls(css,base){return css.replace(/url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^)]*))\s*\)/gi,(whole,a,b,c)=>{const raw=(a??b??c??'').trim();if(/^(?:data:|blob:|#)/i.test(raw))return whole;try{const plain=raw.replace(/\\([\da-f]{1,6})\s?|\\(.)/gi,(_,hex,literal)=>hex?String.fromCodePoint(parseInt(hex,16)):literal);return 'url("'+new URL(plain,base).href.replace(/"/g,'%22')+'")';}catch(_){return whole;}});}
 function sheetText(sheet,base,recordRemoval,topLevel=true){
  const parts=[];
  for(const rule of sheet.cssRules){
   if(rule.type!==3){
    parts.push(rebaseUrls(window.MimaThemeCanvas?.serializeRule?.(rule,recordRemoval)||rule.cssText,base));
    continue;
   }
   let css=null;
   try{if(rule.styleSheet)css=sheetText(rule.styleSheet,rule.href,recordRemoval,false);}
   catch(error){if(error.name!=='SecurityError')throw error;}
   if(css===null){
    // Keep an unreadable import native. Its parent still has live CSSOM
    // conditions and edits. Imports cannot be inlined inside a group.
    if(!topLevel)return null;
    parts.push(rebaseUrls(rule.cssText,base));continue;
   }
   if(rule.media?.mediaText)css='@media '+rule.media.mediaText+'{'+css+'}';
   if(rule.supportsText)css='@supports ('+rule.supportsText+'){'+css+'}';
   if(rule.layerName!==undefined&&rule.layerName!==null)css='@layer '+rule.layerName+'{'+css+'}';
   parts.push(css);
  }
  return parts.join('\n');
 }
 function appendStyleSnapshot(head,node){
  const tag=head.ownerDocument.createElement('style'),removed=[];let marker;
  tag.dataset.mimaStyleSnapshot=node.getAttribute('href')||node.id||'inline';if(node.media)tag.media=node.media;
  const recordRemoval=head.isConnected?names=>{
   marker??='--mima-snapshot-'+(crypto.randomUUID?.()||Math.random().toString(36).slice(2));
   return marker+':'+(removed.push(names)-1)+';';
  }:null;
  tag.textContent=sheetText(node.sheet,node.sheet.href||document.baseURI,recordRemoval);head.append(tag);
  if(!marker)return;
  // Reapply native declaration removals after parsing the recovered shorthand.
  // A later declaration with an initial value cannot expose the older cascade.
  function replay(rules){for(const rule of rules){
   const edit=rule.style?.getPropertyValue(marker).trim();
   if(edit){for(const name of removed[Number(edit)])rule.style.removeProperty(name);rule.style.removeProperty(marker);}
   if(rule.cssRules)replay(rule.cssRules);
  }}
  replay(tag.sheet.cssRules);
 }
 function snapshotHead(head){
  for(const node of document.head.querySelectorAll('link[rel="stylesheet"],style:not([data-mima-display-sheet]):not([data-mima-display-guard])')){
   if(node.disabled||node.sheet?.disabled)continue;
   if(node.sheet)try{appendStyleSnapshot(head,node);continue;}catch(error){if(error.name!=='SecurityError')throw error;}
   head.append(head.ownerDocument.importNode(node,true));
  }
 }
 function effectiveZoom(el){if(Number(el?.currentCSSZoom)>0)return Number(el.currentCSSZoom);let zoom=1;for(let node=el;node;node=node.parentElement)zoom*=parseFloat(getComputedStyle(node).zoom)||1;return zoom;}
 window.MimaUiDensity={adapt,set(value){density=value;apply();},install,dimensions,snapshotHead,effectiveZoom,projectStyle,projectSheet,projectTag,projectAuthorMedia,diagnostics:()=>({...lastText,density,scale:compactBaseline*density/DISPLAY_DEFAULT_DENSITY,typography:density/DISPLAY_DEFAULT_DENSITY,compactBaseline})};
 // The application owns these physical anchors, not the author's density.
 // Inline importance also protects against a legacy unlayered !important rule.
 const physicalSelector='html,body,body>.app-shell,body>.modal,body>#compat-lab,body>.session-drawer,body>#drawer-scrim';
 const anchorObserver=new MutationObserver(records=>{for(const {target} of records)if(target.matches(physicalSelector))protectAnchor(target);});
 const watchedAnchors=new WeakSet();
 function protectAnchor(el){if(el.style.getPropertyValue('zoom')!=='1'||el.style.getPropertyPriority('zoom')!=='important')el.style.setProperty('zoom','1','important');if(!watchedAnchors.has(el)){watchedAnchors.add(el);anchorObserver.observe(el,{attributes:true,attributeFilter:['style']});}}
 function protectPhysical(){for(const el of doc.querySelectorAll(physicalSelector))protectAnchor(el);}
 protectPhysical();
 new MutationObserver(protectPhysical).observe(doc.body,{childList:true});
 install();
 if(doc.head)new MutationObserver(records=>{let changed=false;const tags=new Set();for(const record of records){const target=record.target.nodeType===1?record.target:record.target.parentElement;if(target?.matches(themeTags)){tags.add(target);if(!target.matches('style[data-mima-display-sheet]'))changed=true;}for(const node of [...record.addedNodes||[],...record.removedNodes||[]])if(node.nodeType===1){if(node.matches(themeTags)){if(node.isConnected)tags.add(node);if(!node.matches('style[data-mima-display-sheet]'))changed=true;}else if(node.matches('link[rel=stylesheet]')&&node.isConnected){projectTag(node);node.addEventListener('load',()=>{projectTag(node);schedule();},{once:true});}else if(node.matches('style:not([data-mima-display-guard])'))changed=true;}}for(const tag of tags)projectTag(tag);if(changed)schedule();}).observe(doc.head,{childList:true,characterData:true,attributes:true,attributeFilter:['disabled','media'],subtree:true});
 // A keyboard/viewport commit changes root geometry variables repeatedly.
 // Do not remove/reapply the root font or remeasure on those unrelated writes.
 function rootTextSignature(css){const scratch=doc.createElement('i').style;scratch.cssText=css||'';return [...scratch].filter(name=>name==='font-size'||name==='font'||name==='text-size-adjust'||name==='-webkit-text-size-adjust'||name.startsWith('--')&&!/^--(?:mima-|phone-visible-)/.test(name)).sort().map(name=>name+':'+scratch.getPropertyValue(name)+':'+scratch.getPropertyPriority(name)).join(';');}
 rootObserver=new MutationObserver(records=>{if(records.some(r=>r.attributeName!=='style'||rootTextSignature(r.oldValue)!==rootTextSignature(root.getAttribute('style'))))schedule();});rootObserver.observe(root,{attributes:true,attributeOldValue:true,attributeFilter:['style','class','data-theme','data-mima-theme','data-mima-effective-mode']});
 if(window.ResizeObserver){const observer=new ResizeObserver(schedule);observer.observe(rem);observer.observe(medium);}
 window.addEventListener('resize',schedule,{passive:true});window.addEventListener('pageshow',schedule);doc.addEventListener('visibilitychange',()=>{if(!doc.hidden)schedule();});
 apply();
})();
