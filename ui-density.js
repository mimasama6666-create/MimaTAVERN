/* Text preferences and legacy compact typography are independent of the physical viewport. */
(() => {
 'use strict';
 const doc=document,root=doc.documentElement;
 // V5.94 default UI density was 80%, migrated to display 100% in app.js.
 const LEGACY_DEFAULT_UI_DENSITY=80,DISPLAY_DEFAULT_DENSITY=100;
 const compactBaseline=LEGACY_DEFAULT_UI_DENSITY/DISPLAY_DEFAULT_DENSITY;
 let density=DISPLAY_DEFAULT_DENSITY,lastApplied='',textFactor=1,remCorrection=1;
 const projected=new WeakMap(),projectedDeclarations=new WeakMap(),inlineFonts=new WeakMap();
 const themeTags='#mima-global-css-style,#mima-custom-css-style,#assistant-custom-css,#novel-project-custom-css,#mima-atelier-runtime-style,style[data-mima-display-sheet]';
 const isBrowserOwned=window.MimaStyleSheetOwnership?.isBrowserOwned;
 const physicalExtent=/^(?:(?:min-|max-)?(?:width|height|inline-size|block-size)|inset(?:-[a-z-]+)?|top|left|right|bottom|background(?:-size|-position(?:-[xy])?)?)$/;
 const textProperties=/^(?:font-size|font|line-height|letter-spacing|word-spacing|text-indent|text-decoration-thickness|text-underline-offset)$/;
 const geometryProperties=/^(?:width|height|min-width|min-height|max-width|max-height|(?:min-|max-)?(?:inline|block)-size|(?:margin|padding|border|outline|inset|scroll-padding|scroll-margin|gap|row-gap|column-gap)(?:-[a-z-]+)?|(?:top|left|right|bottom)$|(?:flex-basis|box-shadow|text-shadow|background(?:-size|-position(?:-[xy])?)?|filter|backdrop-filter|-webkit-backdrop-filter|transform|transform-origin|translate|perspective|perspective-origin|grid-template-(?:columns|rows)|grid-auto-(?:columns|rows)|column-width|stroke-width|border-spacing|clip-path|object-position|offset-distance))$/;
 const geometryVarsUsed=new Set(),fontVarsUsed=new Set(),inlineVars=new WeakMap(),inlineMethods=new WeakSet();
 const geometryShadow=name=>'--mima-geometry-'+name.slice(2);
 const fontShadowName=/^--mima-(?:html|chrome)-font-value-/;
 const generatedVariable=name=>name.startsWith('--mima-geometry-')||fontShadowName.test(name);
 const fontVariable=name=>name!=='--story-font-size'&&!generatedVariable(name)&&!/^--mima-(?:html-font-|effective-story-|font-unit|app-story-|component-unit|use-)/.test(name);
 const geometryVariable=name=>!generatedVariable(name)&&!/^--mima-(?:component-unit|legacy-coordinate-scale|ui-scale|density-factor|author-(?:legacy-geometry|physical-geometry|extent-unit)|viewport-|kb-canvas-|keyboard-root-|root-canvas-)/.test(name);
 const usedVar=name=>geometryVarsUsed.has(name)||fontVarsUsed.has(name);
 const variableReferences=value=>[...value.matchAll(/var\(\s*(--[-\w\u0080-\uffff]+)/gi)].map(match=>match[1]);
 let inlineSeedPending=false;
 const inlineSignatures=new WeakMap();
 function inlineSignature(style,owned){
  const names=[...style].filter(name=>usedVar(name)||owned.has(name)).sort();
  return names.map(name=>[name,style.getPropertyValue(name),style.getPropertyPriority(name),geometryVarsUsed.has(name),fontVarsUsed.has(name)]);
 }
 function sameInlineSignature(a,b){return a?.length===b.length&&b.every((row,i)=>row.every((v,j)=>v===a[i][j]));}
 function seedInlineVariables(){
  if(inlineSeedPending)return;
  inlineSeedPending=true;
  queueMicrotask(()=>{
   inlineSeedPending=false;
   for(const node of doc.querySelectorAll('[style*="--"]'))syncInlineVariables(node);
  });
 }
 function syncInlineVariables(node){
  if(!node?.style)return;
  // Preserve an inline override immediately when the caller edits the CSSOM
  // and measures in the same turn. Attribute replacements use the observer.
  const style=node.style,previous=inlineVars.get(node)||new Set(),next=new Set();
  const dependencyCount=geometryVarsUsed.size+fontVarsUsed.size;
  const signature=inlineSignature(style,previous),prior=inlineSignatures.get(node);
  if(prior?.version===dependencyCount&&sameInlineSignature(prior.rows,signature))return false;
  if(!signature.length&&!previous.size){inlineSignatures.set(node,{version:dependencyCount,rows:signature});return false;}
  const includeReferences=(name,value,used,accept)=>{
   if(!used.has(name))return;
   for(const ref of variableReferences(value))if(accept(ref))used.add(ref);
  };
  const names=[...style].filter(name=>name.startsWith('--')&&!generatedVariable(name));
  let count;
  do {
   count=geometryVarsUsed.size+fontVarsUsed.size;
   for(const name of names){
    if(!usedVar(name))continue;
    const value=style.getPropertyValue(name);
    includeReferences(name,value,geometryVarsUsed,geometryVariable);
    includeReferences(name,value,fontVarsUsed,fontVariable);
   }
  }while(count!==geometryVarsUsed.size+fontVarsUsed.size);
  for(const name of names){
   if(!usedVar(name))continue;
   const value=style.getPropertyValue(name),priority=style.getPropertyPriority(name);
   if(geometryVarsUsed.has(name)){
    const shadow=geometryShadow(name);next.add(shadow);
    writeShadow(style,shadow,geometryVariableValue(name,value,geometryVarsUsed),priority);
   }
   if(fontVarsUsed.has(name)){
    next.add(chromeFontVariable(name));next.add(htmlFontVariable(name));
    writeFontVariables(style,name,value,priority);
   }
  }
  for(const shadow of previous)if(!next.has(shadow))style.removeProperty(shadow);
  if(next.size&&!inlineMethods.has(style)&&!Object.prototype.hasOwnProperty.call(style,'setProperty')&&!Object.prototype.hasOwnProperty.call(style,'removeProperty')){
   const set=style.setProperty,remove=style.removeProperty;
   try{
    Object.defineProperties(style,{
     setProperty:{configurable:true,writable:true,value:function(name,...args){const result=set.call(this,name,...args);if(this===style&&usedVar(name))syncInlineVariables(node);return result;}},
     removeProperty:{configurable:true,writable:true,value:function(name){const result=remove.call(this,name);if(this===style&&usedVar(name))syncInlineVariables(node);return result;}}
    });
    inlineMethods.add(style);
   }catch(_){ // The attribute observer also handles sealed CSSOM objects.
    if(Object.prototype.hasOwnProperty.call(style,'setProperty'))delete style.setProperty;
    if(Object.prototype.hasOwnProperty.call(style,'removeProperty'))delete style.removeProperty;
   }
  }
  if(next.size)inlineVars.set(node,next);else inlineVars.delete(node);
  inlineSignatures.set(node,{version:geometryVarsUsed.size+fontVarsUsed.size,rows:inlineSignature(style,next)});
  if(dependencyCount!==geometryVarsUsed.size+fontVarsUsed.size)seedInlineVariables();
  if(window.MimaPerfDiagnostics?.isTracing())window.MimaPerfDiagnostics.trace('density.inlineProjection');
  return true;
 }
 const alreadyScaled=value=>/var\(\s*--mima-(?:component-unit|legacy-coordinate-scale|ui-scale|density-factor|effective-story-font-size|browser-text-factor|rem-text-correction|author-(?:legacy-geometry|extent-unit|absolute-text-scale|root-text-scale)|use-program-author-text|use-html-author-text|use-native-author-text|chrome-font-value-|html-font-value-|projected-font-)/.test(value);
 let nativeTextSizing=false;
 const chromeFontVariable=name=>'--mima-chrome-font-value-'+name.slice(2);
 const htmlFontVariable=name=>'--mima-html-font-value-'+name.slice(2);
 const htmlTextScale='var(--mima-html-font-unit,1)';
 const htmlBrowserScale='var(--mima-html-browser-text-factor,1)';
 // Token-aware dimension projection of individual CSSOM declaration values.
 // Never touch strings, URLs, colors, custom identifiers, time, angle, em or
 // percentage sizes. The CSS parser retains selector/layer/priority semantics.
 function mapValue(value,options={}){
  const {text=false,scale=true,chrome=false,html=false,authorText=false,viewportLengths=false,geometryVars=null,extent=false}=options;
  let out='';
  for(let i=0;i<value.length;){
   const c=value[i];
   if(c==='"'||c==="'"){let j=i+1;while(j<value.length){if(value[j]==='\\'){j+=2;continue;}if(value[j++]===c)break;}out+=value.slice(i,j);i=j;continue;}
   if(c==='/'&&value[i+1]==='*'){const e=value.indexOf('*/',i+2),j=e<0?value.length:e+2;out+=value.slice(i,j);i=j;continue;}
   if(c==='#'){const m=/^#[\w-]+/.exec(value.slice(i));if(m){out+=m[0];i+=m[0].length;continue;}}
   const dim=/^[+-]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][+-]?\d+)?(px|rem|pt|pc|in|cm|mm|q|(?:s|l|d)?v(?:w|h|i|b|min|max)|r(?:ch|ex|cap|ic|lh)|ch|ex|cap|ic)\b/i.exec(value.slice(i));
   if(dim&&!/[\w.-]/.test(value[i+dim[0].length]||'')){
    const raw=dim[0],unit=dim[1].toLowerCase(),number=parseFloat(raw);let factors=[];
    const relative=/^(?:ch|ex|cap|ic)$/.test(unit),viewport=/v(?:w|h|i|b|min|max)$/.test(unit);
    const rootUnit=/^(?:rem|rch|rex|rcap|ric|rlh)$/.test(unit);
    if(authorText&&!relative&&number!==0){
     factors.push(rootUnit?'var(--mima-author-root-text-scale,1)':'var(--mima-author-absolute-text-scale,1)');
    }else if(!relative&&(!viewport||text||viewportLengths)&&number!==0){
     if(scale){
      const multiplier=html?htmlTextScale:chrome?'var(--mima-app-author-font-unit,1)':'var(--mima-font-unit,1)';
      factors.push(text?multiplier:extent?'var(--mima-author-extent-unit,var(--mima-component-unit,1))':'var(--mima-component-unit,1)');
     }
     if(text){
      const rem=html?'var(--mima-html-rem-text-correction,1)':chrome?'var(--mima-author-rem-text-correction,1)':'var(--mima-rem-text-correction,1)';
      const browser=html?htmlBrowserScale:chrome?'var(--mima-author-browser-text-factor,1)':'var(--mima-browser-text-factor,1)';
      factors.push(rootUnit?rem:browser);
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
      else if(m[1]==='--story-font-size'&&text)out+=html?'calc(var(--story-font-size) * '+htmlTextScale+' * '+htmlBrowserScale+')':'var(--mima-effective-story-font-size)';
      else if((chrome||html)&&fontVariable(m[1])){
       const fallback=m[2]===undefined?'':','+mapValue(m[2],options);
       const shadow=(html?htmlFontVariable:chromeFontVariable)(m[1]);
       out+='var('+shadow+',var('+m[1]+fallback+'))';
      }
      else if(!text&&geometryVars?.has(m[1])){
       const fallback=m[2]===undefined?'':','+mapValue(m[2],options);
       const geometry='var('+geometryShadow(m[1])+',var('+m[1]+fallback+'))';
       if(extent){
        const native='var('+m[1]+(m[2]===undefined?'':','+m[2])+')';
        out+='var(--mima-author-legacy-geometry,'+geometry+') var(--mima-author-physical-geometry,'+native+')';
       }else out+=geometry;
      }
      else out+=value.slice(i,end+1); // Native var() resolution, including fallback and CSS-wide resets.
     }else out+=name+'('+mapValue(inside,options)+')';
     i=end+1;continue;
    }out+=name;i=j;continue;
   }
   out+=c;i++;
  }return out;
 }
 function dimensions(value){return mapValue(value,{scale:!alreadyScaled(value)});}
 function geometryVariableValue(name,value,geometryVars){
  // A shadow is the same inherited property in projected coordinates. CSS-wide
  // declarations must participate in the same cascade, including layer rollback;
  // var(--source) here would instead select an unprojected computed value.
  if(cssWideVariable(value))return value;
  const mapped=mapValue(value,{geometryVars,viewportLengths:true,scale:!alreadyScaled(value)});
  return mapped===value?'var('+name+')':mapped;
 }
 function projectGeometryValue(name,value,geometryVars,author){
  // Percent/container/element font units already use the target layout as
  // their reference. All absolute lengths (including vw/vh) in a legacy
  // expression share one scale. The physical domain selects its unit and
  // native variable at each length reference. Images and other tokens stay
  // shared, especially when an authored declaration embeds a large asset.
  if(value.includes('--mima-author-legacy-geometry')||value.includes('--mima-author-extent-unit'))return value;
  return mapValue(value,{scale:!alreadyScaled(value),viewportLengths:author,geometryVars,extent:author&&physicalExtent.test(name)});
 }
 function declarationValues(style){
  const values=[...style].map(name=>[name,style.getPropertyValue(name),style.getPropertyPriority(name)]);
  // A var() shorthand is pending substitution: native CSSOM enumerates its
  // longhands with empty values, while getPropertyValue('padding') still owns
  // the authored token stream. Query that native shorthand before projection.
  if(values.some(([,value])=>!value.trim())){
   const present=new Set(values.map(([name])=>name));
   for(const match of style.cssText.matchAll(/(?:^|;)\s*([-a-z]+)\s*:/gi)){
    const name=match[1].toLowerCase();
    if(present.has(name)||!geometryProperties.test(name)&&!textProperties.test(name))continue;
    const value=style.getPropertyValue(name);
    if(value.trim()){values.push([name,value,style.getPropertyPriority(name)]);present.add(name);}
   }
  }
  for(const row of window.MimaStoryDisplay?.pendingDeclarations?.(style)||[]){
   if(geometryProperties.test(row.name)&&!values.some(([name,value])=>name===row.name&&value.trim()))values.push([row.name,row.value,row.priority]);
  }
  return values;
 }
 function projectPendingGeometry(style,geometryVars,author){
  const pending=(window.MimaStoryDisplay?.pendingDeclarations?.(style)||[]).filter(row=>geometryProperties.test(row.name));
  const edits=pending.map(row=>({...row,output:projectGeometryValue(row.name,row.value,geometryVars,author)})).filter(row=>row.output!==row.value);
  if(!edits.length)return false;
  const before=new Map([...style].map(name=>[name,{value:style.getPropertyValue(name),priority:style.getPropertyPriority(name)}])),touched=new Set();
  for(const row of edits){style.setProperty(row.name,row.output,row.priority);for(const name of row.properties)touched.add(name);}
  // Native serialization hides pending shorthand tokens after one longhand is
  // overridden. Restore those tokens, then replay only the live native edits;
  // absent longhands stay absent and can expose an earlier authored rule.
  for(const name of touched){const saved=before.get(name);
   if(!saved)style.removeProperty(name);
   else if(saved.value)style.setProperty(name,saved.value,saved.priority);
  }
  return true;
 }
 function cssWideVariable(value){
  const keyword=value.replace(/\/\*[\s\S]*?\*\//g,'').trim();
  return /^(?:inherit|initial|unset|revert|revert-layer)$/i.test(window.MimaStoryDisplay?.unescapeCss?.(keyword)||keyword);
 }
 function writeShadow(style,name,value,priority){
  if(style.getPropertyValue(name)===value&&style.getPropertyPriority(name)===priority)return false;
  style.setProperty(name,value,priority);return true;
 }
 function writeFontVariables(style,name,value,priority){
  const keep=cssWideVariable(value)||alreadyScaled(value),original='var('+name+')';
  let changed=false;
  for(const html of [false,true]){
   const shadow=(html?htmlFontVariable:chromeFontVariable)(name);
   const projectedValue=keep?value:mapValue(value,{text:true,chrome:!html,html});
   // Non-length local definitions must participate in the same cascade as
   // inherited lengths, including invalid values and CSS-wide resets.
   changed=writeShadow(style,shadow,!keep&&projectedValue===value?original:projectedValue,priority)||changed;
  }
  return changed;
 }
 function authorTextValue(value){
  // Literal lengths share an inherited scale at their point of use. Only a
  // variable reference needs the context-specific shadow values, since CSS
  // resolves each custom property in the scope where it is defined.
  if(!/\bvar\(/i.test(value))return mapValue(value,{text:true,authorText:true});
  const chrome=mapValue(value,{text:true,chrome:true});
  const html=nativeTextSizing?value:mapValue(value,{text:true,html:true});
  if(chrome===value&&html===value)return value;
  return 'var(--mima-use-program-author-text,'+chrome+') var(--mima-use-html-author-text,'+html+') var(--mima-use-native-author-text,'+value+')';
 }
 function projectStyle(style,kind='author',geometryVars=null,fontVars=fontVarsUsed){
  const perf=window.MimaPerfDiagnostics,tracing=perf?.isTracing();
  let split=tracing?performance.now():0;
  const author=kind==='author',allLengths=author||kind==='atelier';
  let previous=projectedDeclarations.get(style);
  if(!previous){previous=new Map();projectedDeclarations.set(style,previous);}
  let changed=allLengths&&projectPendingGeometry(style,geometryVars,author);
  if(tracing){perf.trace('density.pendingShorthands',performance.now()-split);split=performance.now();}
  const values=declarationValues(style).filter(([name])=>!generatedVariable(name));
  if(tracing)perf.trace('density.readDeclarationValues',performance.now()-split);
  const present=new Set(values.map(([name])=>name));
  for(const name of previous.keys())if(!present.has(name)){
   previous.delete(name);changed=true;
   if(geometryVars?.has(name))style.removeProperty(geometryShadow(name));
   if(author&&name.startsWith('--')){style.removeProperty(htmlFontVariable(name));style.removeProperty(chromeFontVariable(name));}
  }
  if(!style.getPropertyValue('font-size')&&style.getPropertyValue('font'))values.push(['font',style.getPropertyValue('font'),style.getPropertyPriority('font')]);
  split=tracing?performance.now():0;
  for(const [name,value,priority] of values){
   const earlier=previous.get(name);
   const geometryShadowMissing=geometryVars?.has(name)&&!style.getPropertyValue(geometryShadow(name));
   const fontShadowMissing=author&&fontVars.has(name)&&!style.getPropertyValue(chromeFontVariable(name));
   if(earlier?.output===value&&earlier.priority===priority&&!geometryShadowMissing&&!fontShadowMissing)continue;
   if(earlier&&earlier.output!==value){window.MimaStoryDisplay?.invalidatePaintRule?.(style);changed=true;}
   if(name.startsWith('--')){
    if(!earlier||earlier.output!==value||earlier.priority!==priority)changed=true;
    previous.set(name,{output:value,priority});
    if(author&&fontVars.has(name))changed=writeFontVariables(style,name,value,priority)||changed;
    if(geometryVars?.has(name)){
     // Values without a dimension can continue to follow native dynamic var()
     // resolution, avoiding a second copy of large image data declarations.
     changed=writeShadow(style,geometryShadow(name),geometryVariableValue(name,value,geometryVars),priority)||changed;
    }
    continue;
   }
   if(!value.trim())continue;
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
    if(author){if(!alreadyScaled(value))next=authorTextValue(value);}
    else{
     next=value.replace(/var\(\s*--mima-component-unit(?:\s*,[^)]*)?\)/g,'var(--mima-font-unit,1)');
     next=mapValue(next,{text:true,scale:!alreadyScaled(next)&&!next.includes('--mima-font-unit')});
    }
   }else next=projectGeometryValue(name,value,geometryVars,author);
   if(next!==value){
    const before=tracing?performance.now():0;
    style.setProperty(name,next,priority);
    if(tracing)perf.trace('density.nativeStyleWrite',performance.now()-before);
   }
   const serialized=style.getPropertyValue(name);
   // A partially overridden shorthand has no native serialized value. Its
   // validated pending source remains the declaration to compare next time;
   // comparing it with an empty string would invalidate an unchanged sheet.
   const pending=!serialized&&window.MimaStoryDisplay?.pendingDeclarations?.(style).find(row=>row.name===name);
   previous.set(name,{output:pending?pending.value:serialized,priority:pending?pending.priority:style.getPropertyPriority(name)});
   changed ||= next!==value;
  }
  if(tracing)perf.trace('density.projectRule',performance.now()-split);
  return changed;
 }
 // CSSOM insert/delete never mutates the <style> text. A compact tree of
 // rule identities also detects replacements that preserve every list length.
 // Media values are projected by ThemeEngine on each day/night switch; only
 // actual structure and selector changes require the declaration walk here.
 function childRules(rule){
  try{return rule.type===3?rule.styleSheet?.cssRules||null:rule.cssRules||null;}
  catch(error){if(error.name==='SecurityError')return null;throw error;}
 }
 const ruleHeader=rule=>rule.selectorText??rule.media?.mediaText??rule.conditionText??rule.keyText??'';
 function ruleTree(rules,nodes){return [...rules].map(rule=>{const children=childRules(rule);
  const entry={rule,header:ruleHeader(rule),style:rule.style?.cssText??null,pendingRevision:rule.style?window.MimaStoryDisplay?.pendingRevision?.(rule.style)||0:0,children:children?ruleTree(children,nodes):null};
  nodes.set(rule,entry);return entry;});}
 const DECLARATIONS_CHANGED=1, RULES_CHANGED=2;
 function ruleChanges(rules,tree){
  if(!tree||rules.length!==tree.length)return RULES_CHANGED;
  let changes=0;
  for(let i=0;i<rules.length;i++){
   const rule=rules[i],entry=tree[i];
   if(rule!==entry.rule||ruleHeader(rule)!==entry.header)return RULES_CHANGED;
   if(!changes&&((rule.style?.cssText??null)!==entry.style||
      rule.style&&(window.MimaStoryDisplay?.pendingRevision?.(rule.style)||0)!==entry.pendingRevision))changes=DECLARATIONS_CHANGED;
   const children=childRules(rule);
   if(Boolean(children)!==Boolean(entry.children))return RULES_CHANGED;
   if(children){
    changes=Math.max(changes,ruleChanges(children,entry.children));
    if(changes===RULES_CHANGED)return changes;
   }
  }
  return changes;
 }
 function projectSheet(sheet,kind='author',inheritedVars=null,forceChanged=false,inheritedFontVars=null,knownChanges=null,detached=false){
  if(!sheet||isBrowserOwned?.(sheet))return false;
  let rules;try{rules=sheet.cssRules;}catch(error){if(error.name==='SecurityError')return false;throw error;}
  let state=projected.get(sheet);
  if(!state){state={kind,seen:new WeakSet(),headers:new WeakMap(),revision:0,tree:null};projected.set(sheet,state);}
  let changed=forceChanged||!!(knownChanges??ruleChanges(rules,state.tree));
  if(!changed&&state.kind===kind&&[...(inheritedVars||[])].every(name=>state.variables.has(name))&&
     [...(inheritedFontVars||[])].every(name=>state.fontVariables.has(name)))return false;
  state.kind=kind;
  const perf=window.MimaPerfDiagnostics,tracing=perf?.isTracing();
  let at=tracing?performance.now():0;
  const geometryVars=new Set(inheritedVars||[]),fontVars=new Set(inheritedFontVars||[]),definitions=new Map();
  function collect(list){for(const rule of list){
   if(rule.style){for(const [name,value] of declarationValues(rule.style)){
    if(!/var\(/i.test(value))continue;
    if(name.startsWith('--')&&!generatedVariable(name)){
     if(!definitions.has(name))definitions.set(name,new Set());
     for(const ref of variableReferences(value))definitions.get(name).add(ref);
    }else if(geometryProperties.test(name)){
     for(const ref of variableReferences(value))if(geometryVariable(ref))geometryVars.add(ref);
    }else if(kind==='author'&&textProperties.test(name)){
     for(const ref of variableReferences(value))if(fontVariable(ref))fontVars.add(ref);
    }
   }}
   if(rule.type===3&&rule.styleSheet)try{collect(rule.styleSheet.cssRules);}catch(error){if(error.name!=='SecurityError')throw error;}
   if(rule.cssRules)collect(rule.cssRules);
  }}collect(rules);
  for(const name of geometryVars)for(const ref of definitions.get(name)||[])if(geometryVariable(ref))geometryVars.add(ref);
  for(const name of fontVars)for(const ref of definitions.get(name)||[])if(fontVariable(ref))fontVars.add(ref);
  state.variables=geometryVars;state.fontVariables=fontVars;
  if(kind==='author'&&!detached){
   const count=geometryVarsUsed.size+fontVarsUsed.size;
   for(const name of geometryVars)geometryVarsUsed.add(name);
   for(const name of fontVars)fontVarsUsed.add(name);
   if(geometryVarsUsed.size+fontVarsUsed.size!==count)seedInlineVariables();
  }
  if(tracing){perf.trace('density.collectReferences',performance.now()-at);at=performance.now();}
  function walk(list){for(const rule of list){
   if(rule.type===3){if(rule.styleSheet)changed=projectSheet(rule.styleSheet,kind,geometryVars,false,fontVars)||changed;continue;}
   if(!state.seen.has(rule)){state.seen.add(rule);changed=true;}
   const header=ruleHeader(rule);
   if(state.headers.get(rule)!==header){state.headers.set(rule,header);changed=true;}
   if(rule.style&&(rule.type===1||rule.type===8||rule.constructor?.name==='CSSNestedDeclarations'))changed=projectStyle(rule.style,kind,kind==='author'?geometryVars:null,fontVars)||changed;
   if(rule.cssRules)walk(rule.cssRules);
  }}walk(rules);
  if(tracing){perf.trace('density.walk',performance.now()-at);at=performance.now();}
  state.nodes=new WeakMap();state.tree=ruleTree(rules,state.nodes);
  if(tracing)perf.trace('density.ruleTreeSnapshot',performance.now()-at);
  if(changed)state.revision++;
  if(changed&&!detached){window.MimaThemeCanvas?.authorSheetChanged?.(sheet);window.MimaHistoryStyleChanged?.(sheet);for(const el of [root,doc.body,doc.querySelector('.app-shell')])syncInlineVariables(el);}
  return changed;
 }
 // Build a new authored palette without projecting each length through the
 // document's live cascade. A native round trip checks selectors, rule order,
 // declarations and source shorthands before using the staged bytes.
 function prepareAuthorCss(text){
  if(!text||/@import\b/i.test(text)||typeof CSSStyleSheet==='undefined'||typeof CSSStyleSheet.prototype.replaceSync!=='function')return null;
  const perf=window.MimaPerfDiagnostics,tracing=perf?.isTracing(),at=tracing?performance.now():0;
  const detached=new CSSStyleSheet();
  detached.replaceSync(text);
  const display=window.MimaStoryDisplay;
  display.indexPaintSources(text,detached.cssRules);
  display.trackProjectionRules(detached.cssRules);
  projectSheet(detached,'author',geometryVarsUsed,false,fontVarsUsed,null,true);
  function serialize(rule){
   const children=rule.cssRules;
   if(rule.style){
    const declared=display.projectedDeclarationText(rule.style);
    if(rule.constructor?.name==='CSSNestedDeclarations')return declared;
    if(rule.selectorText!==undefined||rule.type===8)
     return (rule.selectorText??rule.keyText)+'{'+declared+(children?[...children].map(serialize).join('\n'):'')+'}';
   }
   if(children){
    const unit=display.cssUnits(rule.cssText)[0];
    return unit.header+'{'+[...children].map(serialize).join('\n')+'}';
   }
   return rule.cssText;
  }
  const projectedText=[...detached.cssRules].map(serialize).join('\n'),check=new CSSStyleSheet();
  check.replaceSync(projectedText);
  display.indexPaintSources(projectedText,check.cssRules);
  function sameRules(before,after){
   if(before.length!==after.length)return false;
   for(let i=0;i<before.length;i++){
    const a=before[i],b=after[i];
    if(a.type!==b.type||ruleHeader(a)!==ruleHeader(b))return false;
    if(a.style){
     if(!b.style||a.style.length!==b.style.length)return false;
     const afterNames=new Set(b.style);
     for(let j=0;j<a.style.length;j++){
      const name=a.style[j];
      if(!afterNames.has(name)||a.style.getPropertyValue(name)!==b.style.getPropertyValue(name)||
       a.style.getPropertyPriority(name)!==b.style.getPropertyPriority(name))return false;
     }
     // Independent physical longhands may be coalesced into shorthands
     // by native serialization. Preserve the order wherever writing mode
     // can make a logical and a physical declaration target the same value.
     const names=[...a.style];
     const conflicts=[
      [/^margin-(?:inline|block)/,/^margin-(?:top|right|bottom|left)$/],
      [/^padding-(?:inline|block)/,/^padding-(?:top|right|bottom|left)$/],
      [/^border-(?:inline|block|start|end)/,/^border-(?:top|right|bottom|left)/],
      [/^inset-(?:inline|block)/,/^(?:top|right|bottom|left)$/],
      [/(?:inline|block)-size$/,/^(?:min-|max-)?(?:width|height)$/],
      [/^overflow-(?:inline|block)/,/^overflow-[xy]$/]
     ];
     for(const [logical,physical] of conflicts)if(names.some(n=>logical.test(n))&&names.some(n=>physical.test(n))){
      const ordered=style=>[...style].filter(n=>logical.test(n)||physical.test(n)).join(',');
      if(ordered(a.style)!==ordered(b.style))return false;
     }
     if(names.includes('all')&&names.filter(n=>!n.startsWith('--')).join(',')!==
       [...b.style].filter(n=>!n.startsWith('--')).join(','))return false;
     const pending=style=>JSON.stringify(display.pendingDeclarations(style).map(({name,value,priority,properties})=>
       [name,value,priority,[...properties].sort()]).sort((a,b)=>a[0].localeCompare(b[0])));
     if(pending(a.style)!==pending(b.style))return false;
    }
    if(a.cssRules){if(!b.cssRules||!sameRules(a.cssRules,b.cssRules))return false;}
    else if(!a.style&&a.cssText!==b.cssText)return false;
   }
   return true;
  }
  const verified=sameRules(detached.cssRules,check.cssRules);
  if(tracing)perf.trace(verified?'density.prepareAuthorCss':'density.authorCssRoundtripUnavailable',performance.now()-at);
  return verified?{text:projectedText,detached}:null;
 }
 function mountAuthorCss(tag,text){
  const perf=window.MimaPerfDiagnostics;
  function publish(css){
   const start=perf?.isRunning()?performance.now():null;
   tag.textContent=css;
   if(start!==null)perf.detail('css_tag_write',performance.now()-start);
  }
  const staged=prepareAuthorCss(text);
  if(!staged){publish(text);return projectTag(tag);}
  publish(staged.text);
  const sheet=tag.sheet;
  if(!sheet){publish(text);return projectTag(tag);}
  const display=window.MimaStoryDisplay;
  display.indexPaintSheet(sheet);
  const stage=projected.get(staged.detached);
  const live={kind:'author',seen:new WeakSet(),headers:new WeakMap(),revision:1,nodes:new WeakMap(),
   variables:stage.variables,fontVariables:stage.fontVariables};
  function bind(before,after){
   if(before.length!==after.length)return false;
   for(let i=0;i<after.length;i++){
    const a=before[i],b=after[i];
    if(a.type!==b.type||!!a.style!==!!b.style)return false;
    live.seen.add(b);live.headers.set(b,ruleHeader(b));
    const saved=a.style&&projectedDeclarations.get(a.style);
    if(saved)projectedDeclarations.set(b.style,new Map(saved));
    if(b.cssRules&&(!a.cssRules||!bind(a.cssRules,b.cssRules)))return false;
   }
   return true;
  }
  if(!bind(staged.detached.cssRules,sheet.cssRules)){publish(text);return projectTag(tag);}
  live.tree=ruleTree(sheet.cssRules,live.nodes);
  projected.set(sheet,live);
  window.MimaThemeEngine?.projectAuthorStyle(tag,{scanNew:true});
  const count=geometryVarsUsed.size+fontVarsUsed.size;
  for(const name of live.variables)geometryVarsUsed.add(name);
  for(const name of live.fontVariables)fontVarsUsed.add(name);
  if(geometryVarsUsed.size+fontVarsUsed.size!==count){
   seedInlineVariables();
   for(const other of doc.head.querySelectorAll(themeTags))if(other!==tag&&other.sheet)
    projectSheet(other.sheet,'author',geometryVarsUsed,false,fontVarsUsed);
  }
  for(const el of [root,doc.body,doc.querySelector('.app-shell')])syncInlineVariables(el);
  window.MimaThemeCanvas?.authorSheetChanged(sheet);
  window.MimaHistoryStyleChanged?.(sheet);
  window.MimaUiIcons?.appearanceChanged();
  return true;
 }
 function projectTag(tag,{mediaOnly=false}={}){
  if(isBrowserOwned?.(tag))return false;
  const sheet=tag?.sheet;if(!sheet)return false;
  const author=tag.matches(themeTags);
  const state=projected.get(sheet),changes=state?ruleChanges(sheet.cssRules,state.tree):RULES_CHANGED;
  const structureChanged=changes===RULES_CHANGED;
  const perf=window.MimaPerfDiagnostics,tracing=perf?.isTracing();
  let at=tracing?performance.now():0;
  if(author){
   if(structureChanged&&!tag.hasAttribute('data-mima-display-sheet'))window.MimaStoryDisplay?.indexPaintSheet(sheet);
   if(tracing){perf.trace('density.indexPaint',performance.now()-at);at=performance.now();}
   window.MimaThemeEngine?.projectAuthorStyle(tag,{scanNew:structureChanged});
   if(tracing){perf.trace('density.projectMedia',performance.now()-at);at=performance.now();}
  }
  if(mediaOnly&&!changes)return false;
  const previousVars=geometryVarsUsed.size+fontVarsUsed.size;
  const changed=projectSheet(sheet,author?'author':'program',author?geometryVarsUsed:null,false,author?fontVarsUsed:null,changes);
  if(tracing){perf.trace('density.projectDeclarations',performance.now()-at);at=performance.now();}
  if(changed&&author&&!tag.hasAttribute('data-mima-display-sheet'))window.MimaUiIcons?.appearanceChanged();
  if(author&&geometryVarsUsed.size+fontVarsUsed.size!==previousVars){
   // A story stylesheet can consume a variable defined by the global skin.
   // Project its definition at this source boundary, including the original
   // cascade and importance, instead of falling back to an unscaled value.
   for(const other of doc.head.querySelectorAll(themeTags))if(other!==tag&&other.sheet)projectSheet(other.sheet,'author',geometryVarsUsed,false,fontVarsUsed);
  }
  if(tracing)perf.trace('density.projectInheritedVariables',performance.now()-at);
  return changed;
 }
 function projectAuthorMedia(){
  for(const tag of doc.head.querySelectorAll(themeTags))projectTag(tag,{mediaOnly:true});
 }
 function acceptAuthorMedia(rule){
  // Imported rules are also represented in their owner's tree. A mode-only
  // projection must acknowledge that write in every live ancestor snapshot.
  for(let sheet=rule?.parentStyleSheet;sheet;sheet=sheet.ownerRule?.parentStyleSheet){
   const state=projected.get(sheet),entry=state?.nodes?.get(rule);
   if(entry){entry.header=ruleHeader(rule);state.headers.set(rule,entry.header);}
  }
 }
 function install(){for(const node of doc.head.querySelectorAll('link[rel="stylesheet"],'+themeTags))projectTag(node);}
 // A neutral rem probe measures the actual root length before inherited
 // text-size-adjust. The root's percentage and the rem contribution are
 // independent; an already-adjusted rem is not multiplied a second time.
 const probe=doc.createElement('div');probe.setAttribute('aria-hidden','true');probe.setAttribute('data-mima-density-probe','');probe.style.cssText='position:fixed!important;left:0!important;top:0!important;visibility:hidden!important;pointer-events:none!important;z-index:-1!important;width:0!important;height:0!important;overflow:hidden!important;contain:strict!important';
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
 let lastText=null,rootFontOverride=null,rootObserver=null,appliedRootText=[],presentationTextPending=false;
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
 function apply(sampleText=false,resizeComposer=true){
  const pendingRootEdits=rootObserver?.takeRecords();
  if(sampleText||presentationTextPending||!lastText||pendingRootEdits&&rootTextChanged(pendingRootEdits)){
   presentationTextPending=false;
   restoreRawRoot();
   lastText=readText();
   // Only changes to the browser or authored root font need a fresh probe.
   // Moving the app slider does not change the root's text reference.
   lastText.rootRemNormalized=normalizeNativeRem(lastText);
   lastText.normalizedRem=lastText.rootRemNormalized?parseFloat(getComputedStyle(rem).fontSize):lastText.neutralRem;
   appliedRootText=rootTextSignature();
  }
  const typography=density/DISPLAY_DEFAULT_DENSITY,scale=compactBaseline*typography;
  const nativeFactor=nativeTextSizing?typography*textFactor:1;
  lastText.nativeFactor=nativeFactor;
  if(root.dataset.mimaDisplayDensity!==String(density))root.dataset.mimaDisplayDensity=String(density);
  if(root.dataset.mimaDensityCoordinates!=='components')root.dataset.mimaDensityCoordinates='components';
  const authorActive=[...doc.head.querySelectorAll('#mima-global-css-style,#mima-custom-css-style,#mima-atelier-runtime-style')].some(tag=>
   !tag.disabled&&!tag.sheet?.disabled&&(!tag.media||matchMedia(tag.media).matches)&&(tag.sheet?tag.sheet.cssRules.length:tag.textContent.trim()))?'1':'0';
  if(root.dataset.mimaAuthorThemeActive!==authorActive)root.dataset.mimaAuthorThemeActive=authorActive;
  setVar('--mima-ui-scale',1);setVar('--mima-density-factor',scale);setVar('--mima-component-unit',scale);setVar('--mima-legacy-coordinate-scale',scale);
  setVar('--mima-density-text-unit',compactBaseline*(nativeTextSizing?1:typography));setVar('--mima-browser-text-global',nativeTextSizing?1:textFactor);
  setVar('--mima-font-unit',1);setVar('--mima-browser-text-factor',1);setVar('--mima-rem-text-correction',1);
  setVar('--mima-font-unit',compactBaseline*(nativeTextSizing?1:typography),doc.body);
  setVar('--mima-app-author-font-unit',compactBaseline*(nativeTextSizing?1:typography));
  setVar('--mima-author-browser-text-factor',nativeTextSizing?1:textFactor);
  setVar('--mima-author-rem-text-correction',nativeTextSizing?1:remCorrection);
  // Neutral root typography remains available to the browser text probe.
  setVar('--mima-use-program-author-text',' ');
  setVar('--mima-use-html-author-text',' ');
  setVar('--mima-use-native-author-text','initial');
  setVar('--mima-use-program-author-text','initial',doc.body);
  setVar('--mima-use-native-author-text',' ',doc.body);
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
  const key=JSON.stringify([density,textFactor,remCorrection,lastText.rootRemNormalized,lastText.normalizedRem]);
  if(key!==lastApplied){
   lastApplied=key;
   if(resizeComposer){
    if(window.scheduleComposerResize)window.scheduleComposerResize();
    else requestAnimationFrame(()=>window.autoResizeInput?.());
   }
   window.MimaPerfDiagnostics?.trace('notify.densityChanged');
   doc.dispatchEvent(new CustomEvent('mima-density-change'));
  }
 }
 let scheduled=false;
 function schedule(){
  if(scheduled)return;
  scheduled=true;
  queueMicrotask(()=>{
   scheduled=false;
   const perf=window.MimaPerfDiagnostics,at=perf?.isTracing()?performance.now():null;
   apply(true);
   if(at!==null)perf.trace('density.applyScheduled',performance.now()-at);
  });
 }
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
 window.MimaUiDensity={adapt,paintProbeHost:()=>probe,set(value,{resizeComposer=true}={}){
  // The app's explicit density presentation already owns the transaction
  // (resizeComposer:false). An ordinary set only joins a pending colour
  // commit, leaving startup, isolated density edits and the math unchanged.
  if(resizeComposer&&window.MimaThemeCanvas?.joinPendingColorDensity?.(
   ()=>{density=value;apply(false,false);},()=>window.prepareComposerResize?.(),value!==density))return;
  density=value;apply(false,resizeComposer);
 },install,dimensions,snapshotHead,effectiveZoom,projectStyle,projectSheet,projectTag,mountAuthorCss,projectAuthorMedia,acceptAuthorMedia,sheetRevision:sheet=>projected.get(sheet)?.revision||0,diagnostics:()=>({...lastText,density,scale:compactBaseline*density/DISPLAY_DEFAULT_DENSITY,typography:density/DISPLAY_DEFAULT_DENSITY,compactBaseline})};
 // The application owns these physical anchors, not the author's density.
 // Inline importance also protects against a legacy unlayered !important rule.
 const physicalSelector='html,body,body>.app-shell,body>.modal,body>#compat-lab,body>.session-drawer,body>#drawer-scrim';
 const anchorObserver=new MutationObserver(records=>{for(const {target} of records)if(target.matches(physicalSelector))protectAnchor(target);});
 const watchedAnchors=new WeakSet();
 function protectAnchor(el){if(el.style.getPropertyValue('zoom')!=='1'||el.style.getPropertyPriority('zoom')!=='important')el.style.setProperty('zoom','1','important');if(!watchedAnchors.has(el)){watchedAnchors.add(el);anchorObserver.observe(el,{attributes:true,attributeFilter:['style']});}}
 function protectPhysical(){for(const el of doc.querySelectorAll(physicalSelector))protectAnchor(el);}
 protectPhysical();
 new MutationObserver(protectPhysical).observe(doc.body,{childList:true});
 const inlineVariableObserver=new MutationObserver(records=>{
  window.MimaPerfDiagnostics?.trace('observer.densityInlineVariables',0,records.length);
  if(!geometryVarsUsed.size&&!fontVarsUsed.size)return;
  const visited=new Set();
  const consider=node=>{
   if(node?.nodeType!==1||visited.has(node))return;
   visited.add(node);
   const raw=node.getAttribute('style');
   // Ordinary top/left/transform/height writes and generated overlay state
   // must not enter variable projection. An existing owner can also remove
   // its last definition, so retain that cleanup path.
   if(inlineVars.has(node)||raw?.includes('--')){
    if(!syncInlineVariables(node)&&window.MimaPerfDiagnostics?.isTracing())window.MimaPerfDiagnostics.trace('density.inlineUnchanged');
   }else if(window.MimaPerfDiagnostics?.isTracing())window.MimaPerfDiagnostics.trace('density.inlineOrdinary');
  };
  const tracing=window.MimaPerfDiagnostics?.isTracing();
  for(const record of records){
   if(tracing){const n=record.target;const source=record.type!=='attributes'?'childList':n===root?'root':n===doc.body?'body':n.matches?.('.mima-history-track i')?'historyProgress':n.matches?.('.mima-scroll-edge-overlay,.mima-scroll-edge-overlay *')?'edgeOverlay':n.matches?.('.app-shell,#mima-app-viewport')?'viewportHost':n.closest?.('#story-chat-box')?'story':'other';window.MimaPerfDiagnostics.trace('density.records.'+source);}
   if(record.type==='attributes')consider(record.target);
   else for(const node of record.addedNodes){
    consider(node);
    for(const child of node.querySelectorAll?.('[style*="--"]')||[])consider(child);
   }
  }
 });
 inlineVariableObserver.observe(root,{attributes:true,attributeFilter:['style']});
 if(doc.body)inlineVariableObserver.observe(doc.body,{attributes:true,childList:true,subtree:true,attributeFilter:['style']});
 install();
 if(doc.head)new MutationObserver(records=>{
  window.MimaPerfDiagnostics?.trace('observer.densityStylesheets',0,records.length);
  let changed=false;
  const tags=new Set();
  for(const record of records){
   const target=record.target.nodeType===1?record.target:record.target.parentElement;
   if(isBrowserOwned?.(target))continue;
   if(target?.matches(themeTags)){
    tags.add(target);
    if(!target.matches('style[data-mima-display-sheet]'))changed=true;
   }
   for(const node of [...record.addedNodes,...record.removedNodes]){
    if(node.nodeType!==1||isBrowserOwned?.(node))continue;
    if(node.matches(themeTags)){
     if(node.isConnected)tags.add(node);
     if(!node.matches('style[data-mima-display-sheet]'))changed=true;
    }else if(node.matches('link[rel=stylesheet]')&&node.isConnected){
     projectTag(node);
     node.addEventListener('load',()=>{projectTag(node);schedule();},{once:true});
    }else if(node.matches('style:not(#mima-theme-canvas-source,[data-mima-display-guard])'))changed=true;
   }
  }
  for(const tag of tags)projectTag(tag);
  if(changed)schedule();
 }).observe(doc.head,{childList:true,characterData:true,attributes:true,attributeFilter:['disabled','media'],subtree:true});
 // A keyboard/viewport commit changes root geometry variables repeatedly.
 // Do not remove/reapply the root font or remeasure on those unrelated writes.
 function rootTextSignature(){
  const style=root.style;
  return [...style].filter(name=>name==='font-size'||name==='font'||name==='text-size-adjust'||name==='-webkit-text-size-adjust'||
    name.startsWith('--')&&!/^--(?:mima-|phone-visible-)/.test(name)).sort()
    .flatMap(name=>[name,style.getPropertyValue(name),style.getPropertyPriority(name)]);
 }
 function rootTextChanged(records){
  if(records.some(r=>r.attributeName!=='style'))return true;
  if(!records.length)return false;
  const next=rootTextSignature();
  return next.length!==appliedRootText.length||next.some((value,index)=>value!==appliedRootText[index]);
 }
 // A queued appearance can change both density and the root's authored
 // font. Let the paint transaction sample that final cascade once.
 function syncRootText({resizeComposer=true}={}){
  const records=rootObserver?.takeRecords();
  if(presentationTextPending||records?.length&&rootTextChanged(records))apply(true,resizeComposer);
 }
 window.MimaUiDensity.syncRootText=syncRootText;
 window.MimaUiDensity.hasRootTextWork=()=>presentationTextPending;
 // Transfer the observer's pending records to the existing presentation
 // lease. Do not read computed styles or change font state here: the canvas
 // transaction samples the completed cascade via syncRootText exactly as
 // for a combined palette/density commit. Unrelated records use the same
 // dependency predicate as the normal observer.
 window.MimaUiDensity.collectRootTextWork=()=>{
  const records=rootObserver?.takeRecords()||[];
  if(rootTextChanged(records))presentationTextPending=true;
  return presentationTextPending;
 };
 function settingsGuardOnly(records){
  const changes=records.filter(r=>r.attributeName!=='style');
  if(!changes.length||changes.some(r=>r.attributeName!=='class'))return false;
  const before=new Set(String(changes[0].oldValue||'').split(/\s+/).filter(Boolean));
  const after=new Set(root.classList);
  const changed=[...new Set([...before,...after])].filter(name=>before.has(name)!==after.has(name));
  if(changed.some(name=>name!=='mima-settings-paint-guard'))return false;
  const next=rootTextSignature();
  return next.length===appliedRootText.length&&next.every((value,i)=>value===appliedRootText[i]);
 }
 rootObserver=new MutationObserver(records=>{
  if(!rootTextChanged(records))return;
  // The guard changes while a settings modal is being assembled. Sample the
  // completed cascade in the existing paint transaction, not in the middle
  // of the panel's DOM mutations. No typography dependency is skipped.
  if(settingsGuardOnly(records)&&window.MimaThemeCanvas?.requestSync){
   presentationTextPending=true;window.MimaThemeCanvas.requestSync();
  }else schedule();
 });
 rootObserver.observe(root,{attributes:true,attributeOldValue:true,attributeFilter:['style','class','data-theme','data-mima-theme','data-mima-effective-mode']});
 if(window.ResizeObserver){const observer=new ResizeObserver(schedule);observer.observe(rem);observer.observe(medium);}
 window.addEventListener('resize',schedule,{passive:true});window.addEventListener('pageshow',schedule);doc.addEventListener('visibilitychange',()=>{if(!doc.hidden)schedule();});
 apply();
})();
