/** MimaTAVERN v1.3.7 built-in theme engine. */
(() => {
  'use strict';
  const root=typeof window!=='undefined'?window:globalThis;
  const BUILTINS=Object.freeze([
    {id:'default',name:'Mima Default',description:'咪嘛馆原始浅色玻璃主题'},
    {id:'midnight',name:'Midnight',description:'炭黑低眩光深色模式'},
    {id:'eink',name:'E-Ink',description:'灰纸深灰字、近零特效的电子墨水阅读模式'},
    {id:'paper',name:'Paper',description:'暖纸色长篇阅读主题'},
    {id:'seoul-mist',name:'Seoul Mist · 韩系灰白',description:'低饱和灰白、清爽极简与柔和线条'},
    {id:'sakura-milk',name:'Sakura Milk · 樱花粉',description:'淡樱花粉、奶油白与温柔莓果色'},
    {id:'lilac-cloud',name:'Lilac Cloud · 云朵淡紫',description:'奶白薰衣草紫、轻盈梦幻的柔雾主题'},
    {id:'aqua-sky',name:'Aqua Sky · 蓝白水色',description:'清透湖水蓝、白云与玻璃质感'},
    {id:'material-snow',name:'Material Snow · 谷歌系',description:'Material 风格的柔白卡片与四色点缀'},
    {id:'fluent-blue',name:'Fluent Blue · 微软系',description:'清澈蓝灰、柔光亚克力与 Fluent 风格层次'}
  ]);
  const IDS=new Set(BUILTINS.map(x=>x.id));
  const COLOR_MODES=new Set(['system','day','night']);
  const systemDark=typeof root.matchMedia==='function'?root.matchMedia('(prefers-color-scheme: dark)'):null;
  let appliedSettings=null,chromeColor='';
  function normalizeSettings(input={}){const requested=String(input?.theme||input?.themeId||'default').trim().toLowerCase();const mode=String(input?.colorMode||(requested==='midnight'?'night':'system')).toLowerCase();return{theme:IDS.has(requested)?requested:'default',colorMode:COLOR_MODES.has(mode)?mode:'system',globalCssPresetId:typeof input?.globalCssPresetId==='string'?input.globalCssPresetId:null,globalCssEnabled:input?.globalCssEnabled!==false,updatedAt:input?.updatedAt||''};}

  // Each authored rule stays in its own stylesheet. Replacing the preference
  // atom in the native media list keeps the entire branch together, including
  // definitions, layers, CSS nesting, and import qualifiers.
  const authorPlans=new WeakMap(), watchedImports=new WeakSet();
  let authorMode='system';
  const colorMediaText=/prefers-color-scheme|\\[\da-z-]/i;
  let mediaTokens;
  function colorMediaLeaves(query){
   const {cssName,unescapeCss}=root.MimaStoryDisplay;
   mediaTokens??=new RegExp(String.raw`/\*[\s\S]*?\*/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[\t\n\f\r ]+|${cssName}|[\s\S]`,'gi');
   const tokens=[...query.matchAll(mediaTokens)].filter(token=>!/^\s|^\/\*/.test(token[0]));
   const word=at=>unescapeCss(tokens[at]?.[0]||'').toLowerCase();
   const groups=[],leaves=[];
   for(let i=0;i<tokens.length;i++){
    const [token]=tokens[i];
    if(token===')'){groups.pop();continue;}
    if(token!=='(')continue;
    const prev=tokens[i-1];
    const functionCall=prev&&prev.index+prev[0].length===tokens[i].index&&/^[\w\\-]/.test(prev[0]);
    const condition=(!groups.length||groups.at(-1))&&!functionCall;
    const next=word(i+1);
    groups.push(condition&&(next==='('||next==='not'));
    if(!condition||next!=='prefers-color-scheme')continue;
    const value=word(i+3),specified=tokens[i+2]?.[0]===':'&&['dark','light'].includes(value)&&tokens[i+4]?.[0]===')';
    if(!specified&&tokens[i+2]?.[0]!==')')continue;
    const last=i+(specified?4:2),close=tokens[last];
    leaves.push({start:tokens[i].index,end:close.index+1,mode:specified?(value==='dark'?'night':'day'):null});
   }
   return leaves;
  }
  function mediaForColorMode(query,leaves,mode){
   let out='',cursor=0;
   for(const leaf of leaves){
    // Color capability is a nonnegative bit count even on monochrome output.
    // Substitute only the preference atom with a true/false media condition.
    // The browser still evaluates the original not/and/or, types and lists.
    out+=query.slice(cursor,leaf.start)+(!leaf.mode||leaf.mode===mode?'(min-color: 0)':'(color: -1)');
    cursor=leaf.end;
   }
   return out+query.slice(cursor);
  }
  function legacyMediaThemeMode(query,leaves){
   if(leaves.length!==1||!leaves[0].mode)return null;
   const leaf=leaves[0];
   const before=query.slice(0,leaf.start).replace(/\/\*[\s\S]*?\*\//g,' ').trim().toLowerCase();
   const after=query.slice(leaf.end).replace(/\/\*[\s\S]*?\*\//g,' ').trim().toLowerCase();
   if(before==='not'&&!after)return leaf.mode==='night'?'day':'night';
   // An unrelated OR/list branch must keep its authored theme selectors.
   if(/\bor\b|\bnot\b|,/.test(before+' '+after))return null;
   return leaf.mode;
  }

  function projectRootThemeSelector(selector,mode){
   if(!mode)return selector;
   const root=selector.match(/^(?:html|:root)(?=[.#[:\s>+~]|$)/i);
   if(!root)return selector;
   const incompatible=mode==='night'?'default':'midnight';
   const attr=/^\[\s*data-mima-selected-theme\s*=\s*(?:"(default|midnight)"|'(default|midnight)'|(default|midnight))\s*\]$/i;
   const start=root[0].length;
   let out=selector.slice(0,start),cursor=start,quote='',round=0;
   for(let i=start;i<selector.length;i++){
    const ch=selector[i];
    if(ch==='\\'){i++;continue;}
    if(quote){if(ch===quote)quote='';continue;}
    if(ch==='"'||ch==="'"){quote=ch;continue;}
    if(ch==='(')round++;
    if(ch===')')round--;
    if(round)continue;
    if(/[\s>+~]/.test(ch))break;
    if(ch!=='[')continue;
    const end=/^\[(?:[^\]"'\\]|\\[\s\S]|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*')*\]/.exec(selector.slice(i));
    if(!end)break;
    const match=attr.exec(end[0]);
    if(match&&(match[1]||match[2]||match[3])===incompatible){
     // Keep the fallback specificity of the old default/midnight alias. A
     // matching authored root identity still takes precedence over this alias.
     out+=selector.slice(cursor,i)+':where([data-mima-effective-mode="'+mode+'"])';
     cursor=i+end[0].length;
    }
    i+=end[0].length-1;
   }
   return out+selector.slice(cursor);
  }
  function planAuthorMedia(sheet,scanNew=false,inheritedMode=null){
   if(!sheet)return null;
   const cached=authorPlans.get(sheet);
   if(cached&&!scanNew&&cached.inheritedMode===inheritedMode)return cached;
   let rules;
   try{rules=sheet.cssRules;}catch(error){if(error.name==='SecurityError')return null;throw error;}
   if(!rules.length){authorPlans.delete(sheet);return null;}
   const plan=cached||{media:new WeakMap(),selectors:new WeakMap()};
   // Only a real CSSOM change rebuilds this directory. Weak records retain the
   // author's source separately from our last write; deleted rules have no live
   // plan entries and can be collected with their stylesheet.
   plan.inheritedMode=inheritedMode;
   plan.conditions=[];plan.imports=[];plan.aliases=[];
   function walk(rules,legacyMode=null,inStyle=false){
    for(const rule of rules){
     let alias=legacyMode;
     if(rule.type===3||rule.type===4){
      const query=rule.media.mediaText;
      let state=plan.media.get(rule);
      if(!state||state.output!==query){
       const leaves=colorMediaText.test(query)?colorMediaLeaves(query):[];
       state={rule,media:rule.media,system:query,output:query,hasColor:!!leaves.length,
        alias:legacyMediaThemeMode(query,leaves)};
       if(state.hasColor){
        state.day=mediaForColorMode(query,leaves,'day');
        state.night=mediaForColorMode(query,leaves,'night');
       }
       plan.media.set(rule,state);
      }
      if(state.hasColor)plan.conditions.push(state);
      alias=state.alias||legacyMode;
     }
     if(rule.type===3)plan.imports.push({rule,alias});
     if(!inStyle&&rule.type===1){
      const current=rule.selectorText;
      let state=plan.selectors.get(rule);
      if(!state||state.output!==current){state={source:current,output:current};plan.selectors.set(rule,state);}
      const selector=alias&&/data-mima-selected-theme/i.test(state.source)
       ?root.MimaStoryDisplay.selectors(state.source).map(value=>projectRootThemeSelector(value,alias)).join(', ')
       :state.source;
      if(selector!==current)plan.aliases.push({rule,selector,state});
     }
     if(rule.cssRules&&rule.type!==7)walk(rule.cssRules,alias,inStyle||rule.type===1);
    }
   }
   walk(rules,inheritedMode);
   authorPlans.set(sheet,plan);
   return plan;
  }
  function projectAuthorMedia(sheet,mode,scanNew=false,inheritedMode=null,readyPlan=null){
   const plan=readyPlan||planAuthorMedia(sheet,scanNew,inheritedMode);
   if(!plan)return {changed:false,selectorsChanged:false};
   let changed=false,selectorsChanged=false;
   for(const {rule,selector,state} of plan.aliases){
    rule.selectorText=selector;
    state.output=rule.selectorText;
    root.MimaUiDensity?.acceptAuthorMedia?.(rule);
    changed=true;selectorsChanged=true;
   }
   plan.aliases.length=0;
   for(const condition of plan.conditions){
    if(condition.mode===mode)continue;
    condition.mode=mode;
    const before=condition.media.mediaText;
    if(before!==condition[mode])condition.media.mediaText=condition[mode];
    changed ||= before!==condition.media.mediaText;
    condition.output=condition.media.mediaText;
    root.MimaUiDensity?.acceptAuthorMedia?.(condition.rule);
   }
   for(const {rule,alias} of plan.imports){
    const result=projectAuthorMedia(rule.styleSheet,mode,scanNew,alias);
    changed ||= result.changed;selectorsChanged ||= result.selectorsChanged;
   }
   return {changed,selectorsChanged};
  }
  function projectAuthorStyle(tag,{scanNew=false}={}){
   if(root.MimaStyleSheetOwnership?.isBrowserOwned(tag))return;
   const sheet=tag.sheet;
   const local=tag.ownerDocument===root.document;
   const plan=planAuthorMedia(sheet,scanNew);
   if(!plan)return;
   const requested=local?authorMode:(tag.ownerDocument.documentElement.dataset.mimaEffectiveMode||'system');
   // Leave the native query in place whenever it already gives the chosen
   // result. Width, input, print, and other conditions remain browser-owned.
   const nativeMode=systemDark?.matches?'night':'day';
   const mode=requested===nativeMode?'system':requested;
   if(local&&plan.imports.length&&!watchedImports.has(tag)){
    watchedImports.add(tag);
    tag.addEventListener('load',()=>{
     if(!tag.isConnected||!tag.sheet)return;
     root.MimaUiDensity?.projectTag(tag);
     // An @import can finish after the original canvas collected its rules.
     root.MimaThemeCanvas?.authorSheetChanged(tag.sheet);
    });
   }
   const result=projectAuthorMedia(sheet,mode,scanNew,null,plan);
   if(result.changed&&local&&!tag.hasAttribute('data-mima-display-sheet')){
    if(result.selectorsChanged)root.MimaThemeCanvas?.authorSheetChanged(sheet);
    else root.MimaThemeCanvas?.authorMediaChanged?.(sheet);
   }
  }
  function apply(input={}){
    const settings=normalizeSettings(input);
    const prior=appliedSettings;
    let effectiveChanged=false;
    appliedSettings=settings;
    if(typeof document!=='undefined'&&document.documentElement){
      const bypass=new URLSearchParams(typeof location==='undefined'?'':location.search).get('noCss')==='1'||root.MimaCssRecoveryBypass===true;
      const custom=!bypass&&settings.globalCssEnabled!==false&&!!settings.globalCssPresetId;
      // Reapplying a theme after CSS/Atelier notifications must not needlessly
      // invalidate the entire DOM's styles when the effective theme is unchanged.
      const element=document.documentElement;
      const effective=settings.colorMode==='system'?(systemDark?.matches?'night':'day'):settings.colorMode;
      effectiveChanged=element.getAttribute('data-mima-effective-mode')!==effective;
      if(effectiveChanged)element.setAttribute('data-mima-effective-mode',effective);
      // The original default theme has no separate dark preset. In automatic
      // mode, use the existing Midnight skin when the system is dark; for
      // custom CSS, retain its own art and switch only its day/night selectors.
      // Explicitly chosen built-in skins keep their original identities.
      const themeIdentity=custom||settings.theme==='default'
        ?(effective==='night'?'midnight':'default'):settings.theme;
      if(element.getAttribute('data-mima-selected-theme')!==themeIdentity)element.setAttribute('data-mima-selected-theme',themeIdentity);
      const nextTheme=custom?null:(settings.theme==='default'&&effective==='night'?'midnight':settings.theme==='default'?null:settings.theme);
      if(element.getAttribute('data-mima-theme')!==nextTheme){
        if(nextTheme===null)element.removeAttribute('data-mima-theme');
        else element.setAttribute('data-mima-theme',nextTheme);
      }
      // Native form controls and iOS browser chrome must reflect the same
      // effective mode as authored CSS. A chosen built-in skin remains intact.
      const fixedDay=settings.colorMode==='day';
      const scheme=fixedDay?'light only':effective==='night'?'dark':'light';
      const priority=fixedDay?'important':'';
      // A fixed daytime palette opts out of browser auto-dark painting even
      // when the stylesheet's desktop/system scheme can still be dark.
      if(element.style.getPropertyValue('color-scheme')!==scheme||element.style.getPropertyPriority('color-scheme')!==priority)
        element.style.setProperty('color-scheme',scheme,priority);
      const meta=document.querySelector?.('meta[name="theme-color"]');if(meta){
        const dayColors={default:'#dfe1e4',midnight:'#e4e8ed',eink:'#c8c9c2',paper:'#e8dfcf','seoul-mist':'#f1f2f4','sakura-milk':'#fff0f5','lilac-cloud':'#f3effb','aqua-sky':'#eaf8fd','material-snow':'#f6f8fc','fluent-blue':'#eef5fe'};
        const nightColors={default:'#111216',midnight:'#111216',eink:'#1a1e1a',paper:'#201c19','seoul-mist':'#151a20','sakura-milk':'#20171d','lilac-cloud':'#191721','aqua-sky':'#121e25','material-snow':'#171b22','fluent-blue':'#151c26'};
        const chromeTheme=custom||settings.theme==='default'?themeIdentity:settings.theme;
        const nextColor=(effective==='night'?nightColors:dayColors)[chromeTheme]||(effective==='night'?nightColors.default:dayColors.default);
        if(chromeColor!==nextColor){
          chromeColor=nextColor;
          if(meta.getAttribute('content')!==nextColor)meta.setAttribute('content',nextColor);
        }
      }
    }
    if(authorMode!==settings.colorMode){
      authorMode=settings.colorMode;
      root.MimaUiDensity?.projectAuthorMedia();
    }
    if(effectiveChanged||!prior||prior.theme!==settings.theme||prior.globalCssPresetId!==settings.globalCssPresetId||
     prior.globalCssEnabled!==settings.globalCssEnabled||prior.colorMode!==settings.colorMode)
      root.MimaUiIcons?.appearanceChanged();
    if(effectiveChanged){root.closeSessionActionMenu?.();root.MimaReadingPaper?.modeChanged();root.MimaNativePolish?.appearance();}
    const canvas=root.MimaThemeCanvas;
    if(canvas?.requestSync)canvas.requestSync();
    else canvas?.sync?.();
    return settings;
  }
  function applyColorMode(colorMode,baseline){
    // The mounted appearance can belong to an in-flight stylesheet commit.
    // A colour preference changes only its day/night condition.
    return apply({...baseline,...appliedSettings,colorMode});
  }
  function getBuiltins(){return BUILTINS.map(x=>({...x}));}
  // Native system changes only affect automatic mode. The explicit preference stays untouched.
  const systemChanged=()=>{
   if(appliedSettings?.colorMode==='system')apply(appliedSettings);
   else if(appliedSettings)root.MimaUiDensity?.projectAuthorMedia();
  };
  if(systemDark?.addEventListener)systemDark.addEventListener('change',systemChanged);
  else if(systemDark?.addListener)systemDark.addListener(systemChanged);
  root.MimaThemeEngine={normalizeSettings,apply,applyColorMode,getBuiltins,projectAuthorStyle};
})();
