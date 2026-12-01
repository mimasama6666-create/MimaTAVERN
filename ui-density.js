/* R51-R7: physical viewport coordinates never depend on intended density.
   Project CSS declarations once at their own mount boundary; density changes
   update inherited variables, not DOM history or stored author CSS. */
(() => {
 'use strict';
 const doc=document,root=doc.documentElement;
 let density=100,lastApplied='',textFactor=1,remCorrection=1;
 const projected=new WeakMap(),inlineFonts=new WeakMap();
 const themeTags='#mima-global-css-style,#mima-custom-css-style,#assistant-custom-css,#novel-project-custom-css,#mima-atelier-runtime-style,style[data-mima-display-sheet]';
 const textProperties=/^(?:font-size|font|line-height|letter-spacing|word-spacing|text-indent|text-decoration-thickness|text-underline-offset)$/;
 const geometryProperties=/^(?:width|height|min-width|min-height|max-width|max-height|(?:min-|max-)?(?:inline|block)-size|(?:margin|padding|border|outline|inset|scroll-padding|scroll-margin|gap|row-gap|column-gap)(?:-[a-z-]+)?|(?:top|left|right|bottom)$|(?:flex-basis|box-shadow|text-shadow|background(?:-size|-position(?:-[xy])?)?|filter|backdrop-filter|-webkit-backdrop-filter|transform|transform-origin|translate|perspective|perspective-origin|grid-template-(?:columns|rows)|grid-auto-(?:columns|rows)|column-width|stroke-width|border-spacing|clip-path|object-position|offset-distance))$/;
 const reserved=name=>/^--(?:mima-|story-|font-|phone-visible-|novel-reader-)/.test(name);
 const alreadyScaled=value=>/var\(\s*--mima-(?:component-unit|legacy-coordinate-scale|ui-scale|density-factor|effective-story-font-size|browser-text-factor|rem-text-correction|projected-font-)/.test(value);
 const fontAlias=name=>'--mima-projected-font-'+name.slice(2);
 // Token-aware dimension projection of individual CSSOM declaration values.
 // Never touch strings, URLs, colors, custom identifiers, time, angle, em or
 // percentage sizes. The CSS parser retains selector/layer/priority semantics.
 function mapValue(value,{text=false,scale=true,aliases=false}={}){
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
    if(!relative&&(!viewport||text)&&number!==0){if(scale)factors.push('var(--mima-component-unit,1)');if(text)factors.push(unit==='rem'?'var(--mima-rem-text-correction,1)':'var(--mima-browser-text-factor,1)');}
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
      else if(m[1]==='--story-font-size'&&text)out+='calc(var(--story-font-size) * var(--mima-component-unit,1) * var(--mima-browser-text-factor,1))';
      else {const fallback=m[2]===undefined?'':','+mapValue(m[2],{text,scale,aliases});const original='var('+m[1]+fallback+')';out+=aliases&&text&&!reserved(m[1])?'var('+fontAlias(m[1])+','+original+')':original;}
     }else out+=name+'('+mapValue(inside,{text,scale,aliases})+')';
     i=end+1;continue;
    }out+=name;i=j;continue;
   }
   out+=c;i++;
  }return out;
 }
 function dimensions(value){return mapValue(value,{scale:!alreadyScaled(value)});}
 function projectStyle(style,kind='author',rootRule=false){
  const author=kind==='author',allLengths=author||kind==='atelier';
  const values=[...style].map(name=>[name,style.getPropertyValue(name),style.getPropertyPriority(name)]);
  // CSSOM exposes unresolved variable shorthands as empty longhands. Recover
  // the actual font shorthand only if it is present; leave all other empty
  // longhands alone (their authored shorthand still owns the cascade).
  if(!style.getPropertyValue('font-size')&&style.getPropertyValue('font'))values.push(['font',style.getPropertyValue('font'),style.getPropertyPriority('font')]);
  for(const [name,value,priority] of values){
   if(!value.trim()||name.startsWith('--mima-projected-font-'))continue;
   if(author&&name.startsWith('--')&&!reserved(name)){
    if(/(?:url|image-set)\s*\(/i.test(value)&&value.length>2048)continue;
    const plain=mapValue(value,{scale:!alreadyScaled(value)}),font=mapValue(value,{text:true,scale:!alreadyScaled(value),aliases:true});
    if(plain!==value)style.setProperty(name,plain,priority);
    if(font!==plain||/var\(|(?:[0-9.]+)(?:em|rem|px|%|vw|vh|ch|ex)\b/.test(value))style.setProperty(fontAlias(name),font,priority);
    continue;
   }
   if(name==='text-size-adjust'||name==='-webkit-text-size-adjust'){
    // Root is the preference sensor. Nested author resets become inheritance
    // in the runtime projection only, so text is never adjusted a second time.
    if(author&&!rootRule)style.setProperty(name,'inherit',priority);continue;
   }
   if(rootRule&&(textProperties.test(name)||name==='font-size-adjust'))continue;
   const text=textProperties.test(name),geometry=allLengths&&geometryProperties.test(name);
   if(!text&&!geometry)continue;
   if(/var\(\s*--mima-(?:effective-story-font-size|browser-text-factor|rem-text-correction|projected-font-)/.test(value))continue;
   const next=mapValue(value,{text,scale:!alreadyScaled(value),aliases:author});
   if(next!==value)style.setProperty(name,next,priority);
  }
 }
 function projectSheet(sheet,kind='author'){
  if(!sheet||projected.has(sheet))return false;
  let rules;try{rules=sheet.cssRules;}catch(error){if(error.name==='SecurityError')return false;throw error;}
  projected.set(sheet,kind);
  function walk(list){for(const rule of list){
   // Font-face descriptors are font metadata, not visual geometry.
   if(rule.type===3){if(rule.styleSheet)projectSheet(rule.styleSheet,kind);continue;}
   if(rule.style&&(rule.type===1||rule.type===8||rule.constructor?.name==='CSSNestedDeclarations')){
    let rootRule=false;if(rule.selectorText)try{rootRule=root.matches(rule.selectorText);}catch(_){}
    projectStyle(rule.style,kind,rootRule);
   }
   if(rule.cssRules)walk(rule.cssRules);
  }}walk(rules);return true;
 }
 function projectTag(tag){if(!tag?.sheet)return false;return projectSheet(tag.sheet,tag.matches(themeTags)?'author':'program');}
 function install(){for(const node of doc.head.querySelectorAll('link[rel="stylesheet"],'+themeTags))projectTag(node);}
 // A neutral rem probe measures the actual root length before inherited
 // text-size-adjust. The root's percentage and the rem contribution are
 // independent; an already-adjusted rem is not multiplied a second time.
 const probe=doc.createElement('div');probe.setAttribute('aria-hidden','true');probe.style.cssText='position:fixed!important;left:0!important;top:0!important;visibility:hidden!important;pointer-events:none!important;z-index:-1!important;width:0!important;height:0!important;overflow:hidden!important;contain:strict!important';
 const rem=doc.createElement('span'),medium=doc.createElement('span');
 for(const [el,size]of [[rem,'1rem'],[medium,'medium']]){el.style.cssText='display:block!important;box-sizing:content-box!important;font-family:sans-serif!important;font-size:'+size+'!important;text-size-adjust:100%!important;-webkit-text-size-adjust:100%!important;line-height:1!important;width:1em!important;height:1em!important;padding:0!important;border:0!important;margin:0!important;zoom:1!important';probe.append(el);}
 doc.body.append(probe);
 function readText(){
  const style=getComputedStyle(root),adjust=style.getPropertyValue('text-size-adjust')||style.getPropertyValue('-webkit-text-size-adjust');
  const pct=/^\s*(\d+(?:\.\d+)?)%\s*$/.exec(adjust),neutralRem=parseFloat(getComputedStyle(rem).fontSize),neutralMedium=parseFloat(getComputedStyle(medium).fontSize);
  const native=pct&&Number(pct[1])>0?Number(pct[1])/100:1,base=neutralMedium>0?neutralMedium:16;
  textFactor=native*(base/16);
  // In the observed Alook environment the neutral rem may already be reduced;
  // in Chromium it is not. The measured length distinguishes those paths.
  remCorrection=native!==1&&Math.abs(neutralRem-base*native)<.35?1:native;
  return {adjust,rootFont:style.fontSize,neutralRem,neutralMedium,textFactor,remCorrection};
 }
 function setVar(name,value){value=String(value);if(root.style.getPropertyValue(name)!==value)root.style.setProperty(name,value);}
 let lastText=null;
 function apply(){
  lastText=readText();const scale=density/125;
  root.dataset.mimaDensityCoordinates='components';
  root.dataset.mimaAuthorThemeActive=[...doc.querySelectorAll('#mima-global-css-style,#mima-custom-css-style,#mima-atelier-runtime-style')].some(tag=>tag.textContent.trim()&&!tag.disabled&&!tag.sheet?.disabled&&(!tag.media||matchMedia(tag.media).matches))?'1':'0';
  // Legacy read-only variable describes the actual program zoom (always 1).
  // The persisted percentage is unchanged; all logical lengths use scale.
  setVar('--mima-ui-scale',1);setVar('--mima-density-factor',scale);setVar('--mima-component-unit',scale);setVar('--mima-legacy-coordinate-scale',scale);setVar('--mima-browser-text-factor',textFactor);setVar('--mima-rem-text-correction',remCorrection);
  const key=JSON.stringify([density,textFactor,remCorrection]);if(key!==lastApplied){lastApplied=key;requestAnimationFrame(()=>window.autoResizeInput?.());doc.dispatchEvent(new CustomEvent('mima-density-change'));}
 }
 let scheduled=false;function schedule(){if(scheduled)return;scheduled=true;queueMicrotask(()=>{scheduled=false;apply();});}
 function inlineFont(el){if(el.nodeType!==1||el.closest('.tavern-story-content,[data-mima-display-boundary],.novel-reading-body,.novel-prose-view,.novel-draft-prose'))return;const value=el.style.fontSize;if(!value||inlineFonts.get(el)===value)return;const next=mapValue(value,{text:true,scale:!alreadyScaled(value)});if(next!==value)el.style.setProperty('font-size',next,el.style.getPropertyPriority('font-size'));inlineFonts.set(el,el.style.fontSize);}
 function adapt(node){if(!node)return;inlineFont(node);for(const el of node.querySelectorAll('[style*="font-size"]'))inlineFont(el);}
 const panels=['settings-content','assistant-studio-root','novel-studio-root','compat-lab'];
 for(const id of panels){const panel=doc.getElementById(id);if(!panel)continue;adapt(panel);new MutationObserver(records=>{for(const record of records){if(record.type==='attributes')inlineFont(record.target);else for(const node of record.addedNodes)if(node.nodeType===1&&!node.matches('.tavern-story-content,[data-mima-display-boundary]')&&!node.closest('.tavern-story-content,[data-mima-display-boundary]'))adapt(node);}}).observe(panel,{childList:true,subtree:true,attributes:true,attributeFilter:['style']});}
 function rebaseUrls(css,base){return css.replace(/url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^)]*))\s*\)/gi,(whole,a,b,c)=>{const raw=(a??b??c??'').trim();if(/^(?:data:|blob:|#)/i.test(raw))return whole;try{const plain=raw.replace(/\\([\da-f]{1,6})\s?|\\(.)/gi,(_,hex,literal)=>hex?String.fromCodePoint(parseInt(hex,16)):literal);return 'url("'+new URL(plain,base).href.replace(/"/g,'%22')+'")';}catch(_){return whole;}});}
 function sheetText(sheet,base){return [...sheet.cssRules].map(rule=>{if(rule.type===3&&rule.styleSheet){let css=sheetText(rule.styleSheet,rule.href);if(rule.media?.mediaText)css='@media '+rule.media.mediaText+'{'+css+'}';if(rule.supportsText)css='@supports ('+rule.supportsText+'){'+css+'}';if(rule.layerName!==undefined&&rule.layerName!==null)css='@layer '+rule.layerName+'{'+css+'}';return css;}return rebaseUrls(window.MimaThemeCanvas?.serializeRule?.(rule)||rule.cssText,base);}).join('\n');}
 function snapshotHead(head){
  for(const node of document.head.querySelectorAll('link[rel="stylesheet"],style:not([data-mima-display-sheet]):not([data-mima-display-guard])')){
   if(node.disabled||node.sheet?.disabled)continue;
   if(node.sheet)try{const tag=head.ownerDocument.createElement('style');tag.dataset.mimaStyleSnapshot=node.getAttribute('href')||node.id||'inline';if(node.media)tag.media=node.media;tag.textContent=sheetText(node.sheet,node.sheet.href||document.baseURI);head.append(tag);continue;}catch(error){if(error.name!=='SecurityError')throw error;}
   head.append(head.ownerDocument.importNode(node,true));
  }
 }
 function effectiveZoom(el){if(Number(el?.currentCSSZoom)>0)return Number(el.currentCSSZoom);let zoom=1;for(let node=el;node;node=node.parentElement)zoom*=parseFloat(getComputedStyle(node).zoom)||1;return zoom;}
 window.MimaUiDensity={adapt,set(value){density=value;apply();},install,dimensions,snapshotHead,effectiveZoom,projectStyle,projectSheet,projectTag,diagnostics:()=>({...lastText,density,scale:density/125})};
 install();
 if(doc.head)new MutationObserver(records=>{let changed=false;const tags=new Set();for(const record of records){const target=record.target.nodeType===1?record.target:record.target.parentElement;if(target?.matches(themeTags)){tags.add(target);changed=true;}for(const node of [...record.addedNodes||[],...record.removedNodes||[]])if(node.nodeType===1){if(node.matches(themeTags)){if(node.isConnected)tags.add(node);changed=true;}else if(node.matches('link[rel=stylesheet]')&&node.isConnected){projectTag(node);node.addEventListener('load',()=>{projectTag(node);schedule();},{once:true});}else if(node.matches('style'))changed=true;}}for(const tag of tags)projectTag(tag);if(changed)schedule();}).observe(doc.head,{childList:true,characterData:true,attributes:true,attributeFilter:['disabled','media'],subtree:true});
 new MutationObserver(schedule).observe(root,{attributes:true,attributeFilter:['style','class','data-theme','data-mima-theme','data-mima-effective-mode']});
 if(window.ResizeObserver){const observer=new ResizeObserver(schedule);observer.observe(rem);observer.observe(medium);}
 window.addEventListener('resize',schedule,{passive:true});window.addEventListener('pageshow',schedule);doc.addEventListener('visibilitychange',()=>{if(!doc.hidden)schedule();});
 apply();
})();
