/* Application controls only. Authored story/HTML and imported content are never decorated. */
(()=>{'use strict';
 const W=window,art={story:'theater',library:'archive',tools:'settings',novel:'compose',article:'compose',chat:'chat',appearance:'appearance',connection:'connection',api:'connection',roles:'heart',context:'memory',memory:'memory',prompt:'preset',worldbook:'worldbook',presets:'preset',regex:'regex',templates:'template',data:'backup',sessions:'archive',history:'archive',task:'template',instructions:'preset',parameters:'settings',chapters:'compose',archive:'archive',guide:'guide'};
 const paths={plus:'M12 5v14M5 12h14',send:'m5 12 7-7 7 7M12 5v14',stop:'M6 6h12v12H6z',edit:'m14 5 5 5M4 20l4-1L20 7a2.1 2.1 0 0 0-3-3L5 16z',delete:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',copy:'M8 8h12v13H8zM16 8V3H3v13h5',download:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',upload:'M12 16V4m-5 5 5-5 5 5M4 16v5h16v-5',preview:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6',search:'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14m5 12 6 6',back:'m14 5-7 7 7 7',close:'m6 6 12 12M6 18 18 6',retry:'M20 8V3l-4 4a8 8 0 1 0 3 10M20 8h-5',save:'M4 3h13l4 4v14H3V3zM7 3v6h10V3M7 21v-7h10v7',check:'m4 12 5 5L20 6',up:'m5 15 7-7 7 7',down:'m5 9 7 7 7-7',pin:'m9 3 6 0 0 6 3 3-12 0 3-3zM12 12v9',settings:'M4 7h16M4 17h16M8 4v6M16 14v6',info:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 11v6M12 7h.01',bolt:'m13 2-9 12h7l-1 8 10-12h-7z'};
 const roots='#settings-modal,#editor-modal,#new-session-modal,#novel-modal,#assistant-modal,#session-drawer,#compat-sheet,#compat-tools-stack,#mima-play-tools,#mima-settings-json-ready,#mima-export-task,.drawer-footer,.topbar,#mima-feature-menu,.quick-actions,.nav-bar,.main-nav,.workspace-dialog';
 const ignore='.tavern-story-content,[data-mima-display-boundary],.assistant-chat-text,.novel-prose-view,.novel-draft-prose,.plain-chat-message pre,.article-version pre,.workspace-rescue pre,pre,code,textarea,[contenteditable],.novel-chapter-item,.novel-project-item';
 function make(name){
  name=({diagnostics:'info',performance:'bolt',updates:'info',css:'appearance',preset:'presets'})[name]||name;
  let el;if(art[name]){el=document.createElement('img');el.src='./assets/mima-gothic-'+art[name]+'.png';el.alt='';el.draggable=false;el.className='mima-ui-icon mima-gothic-ui-icon';el.decoding='async';el.width=24;el.height=24;}
  else if(paths[name]){el=document.createElementNS('http://www.w3.org/2000/svg','svg');el.setAttribute('viewBox','0 0 24 24');el.setAttribute('fill','none');el.setAttribute('stroke','currentColor');el.setAttribute('stroke-width','1.7');el.setAttribute('stroke-linecap','round');el.setAttribute('stroke-linejoin','round');const p=document.createElementNS(el.namespaceURI,'path');p.setAttribute('d',paths[name]);el.append(p);el.setAttribute('class','mima-ui-icon mima-ui-action-icon');el.setAttribute('focusable','false');}
  else return null;el.setAttribute('aria-hidden','true');el.dataset.mimaIcon=name;return el;
 }
 function key(el){
  const d=el.dataset;if(d.mimaIcon)return d.mimaIcon;if(d.group)return d.group;if(d.tab&&art[d.tab])return d.tab;if(d.writingMode)return d.writingMode;if(d.appearanceTarget)return ({theme:'appearance','font-settings':'edit','local-fonts':'archive','remote-fonts':'connection','css-presets':'appearance',display:'preview',motion:'bolt',sound:'info'})[d.appearanceTarget];if(d.compatPane)return {character:'roles',effects:'appearance',settings:'tools',archive:'archive'}[d.compatPane];
  const a=d.wAction||d.messageAction||d.versionAction||d.assistantSessionAction||d.novelAction||'';
  const actions={create:'plus',select:'archive',rename:'edit',delete:'delete',archive:'archive',recover:'retry',generate:el.textContent.includes('发送')?'send':'article',stop:'stop',preview:'preview',models:'connection','remove-preset':'delete','preset-up':'up','preset-down':'down','import-source':'upload',sources:'novel','source-project':'novel','take-chapter':'download',export:'download','save-source':'save','article-source':'article','article-result':'presets','close-page':'back','retry-record':'retry','conflict-local':'save','conflict-canonical':'check','rescue-export':'download','rescue-copy':'copy','rescue-dismiss':'close','edit-export':'download','edit-copy':'copy','edit-retry':'retry',regenerate:'retry',request:'preview',source:'article',replace:'check',saveSegment:'save',selectChapter:'novel',selectProject:'novel',previewDraft:'preview',continueDraft:'article',editDraft:'edit',regenerateDraft:'retry',rejectDraft:'delete',acceptDraft:'check'};
  if(actions[a])return actions[a];if(art[a])return a;if(d.assistantSession)return 'archive';
  const code=el.getAttribute('onclick')||'';const section=code.match(/(?:showDrawer|settingsTab|setTab|openSettings|switchSettingsTab)\(['"]([^'"]+)/)?.[1];if(section&&art[section])return section;
  if(/(?:export|download)/i.test(code))return 'download';if(/(?:import|chooseTxt)/i.test(code))return 'upload';
  if(/(?:delete|remove|clearAll)/i.test(code))return 'delete';if(/(?:refresh|reload|reset|recover|recheck|retry)/i.test(code))return 'retry';
  if(/(?:save|apply|mount)/i.test(code))return 'save';if(/(?:preview|inspect|review)/i.test(code))return 'preview';
  if(/(?:Editor|rename|editDraft)/.test(code))return 'edit';if(/(?:create|add[A-Z]|newSession)/.test(code))return 'plus';
  if(/(?:openMimaGuide)/.test(code))return 'guide';if(/(?:License|ReleaseNotice)/.test(code))return 'info';
  const text=el.textContent.replace(/^[＋+↻↺⇧↓↑✓✒☷⚡]\s*/,'').trim();
  if(/^(AI 工具)/.test(text))return 'regex';if(/^(功能)$/.test(text))return 'tools';if(/^小说$/.test(text))return 'novel';if(/^剧情$/.test(text))return 'archive';
  if(/^(返回|取消|关闭|完成\s*\/\s*收起|完成整理)$/.test(text))return 'back';
  if(/^(设置|生成设置|连接与模型|生成参数|当前参数|外观设置|参数)$/.test(text))return 'tools';
  if(/^(会话|历史|会话与历史|项目与章节|章节目录|全部历史)/.test(text))return 'archive';
  if(/^(任务资料|任务资料与|保留资料|设置模板)/.test(text))return 'task';
  if(/^(新建|新增|添加|空白项目)/.test(text))return 'plus';if(/^开始.*剧情/.test(text))return 'story';
  if(/^(复制|拷贝)/.test(text))return 'copy';if(/^(导出|下载|浏览器下载)/.test(text))return 'download';if(/^(导入|上传|选择文件)/.test(text))return 'upload';
  if(/^(预览|查看.*请求|.*请求预览|本章请求|新章请求|实际请求)/.test(text))return 'preview';
  if(/^(删除|移除|清空|批量删除)/.test(text))return 'delete';if(/^(保存|另存|应用|使用此版本)/.test(text))return 'save';
  if(/^(编辑|改名|重命名)/.test(text))return 'edit';if(/^(重说|重写|重新|刷新|重试|恢复)/.test(text))return 'retry';
  if(/^(发送)$/.test(text))return 'send';if(/^(停止)/.test(text))return 'stop';if(/^(生成|续写|优化|新篇章续写)/.test(text))return 'article';
  if(/^(分析|记忆|档案)/.test(text))return 'memory';if(/^(模型|连接)/.test(text))return 'connection';if(/^(外观|CSS 美化)/.test(text))return 'appearance';
  if(/^(固定侧栏)/.test(text))return 'pin';if(/^(上移)/.test(text))return 'up';if(/^(下移)/.test(text))return 'down';return null;
 }
 // Only nodes and class changes installed by this service are reversible.
 const owned=new WeakMap(),known=new Set(),pending=new Set();
 const candidates='button,summary';
 const sheets='#mima-global-css-style,#mima-custom-css-style,#mima-atelier-runtime-style,#assistant-custom-css,#novel-project-custom-css';
 const marks='img,svg,.mima-oss-icon,.mima-gothic-inline-icon,.mima-ui-icon,[data-mima-author-icon]';
 let queued=false,all=false,authorPaint=false,controlObserver;
 const visible=style=>style.display!=='none'&&style.visibility==='visible'&&Number(style.opacity)!==0;
 const image=value=>/\b(?:url|image-set|-webkit-image-set|image|cross-fade|element)\(/i.test(value||'');
 const layers=value=>W.MimaStoryDisplay?.selectors(value||'')||[value||''];
 function smallImage(value,repeat,size,mask=false){
  const sizes=layers(size),repeats=layers(repeat);
  return layers(value).some((part,index)=>{
   const dimensions=(sizes[index%sizes.length]||'').trim().split(/\s+/);
   const noRepeat=repeats[index%repeats.length]==='no-repeat';
   return (mask?part!=='none':image(part))&&noRepeat&&dimensions.some(v=>parseFloat(v)>0&&parseFloat(v)<=48&&v.endsWith('px'))&&
    dimensions.every(v=>v==='auto'||v.endsWith('px')&&parseFloat(v)>0&&parseFloat(v)<=48);
  });
 }
 function pseudoIcon(el,part){
  const style=getComputedStyle(el,part),content=style.content;
  if(!visible(style)||content==='none'||content==='normal')return false;
  if(image(content)||Number.parseFloat(style.fontSize)>0&&!/^(['"])\s*\1$/.test(content))return true;
  const mask=style.maskImage||style.webkitMaskImage;
  if(!image(style.backgroundImage)&&(!mask||mask==='none'))return false;
  const width=parseFloat(style.width),height=parseFloat(style.height);
  return width>0&&height>0&&width<=48&&height<=48;
 }
 function authoredIcon(el,icon){
  for(const node of el.querySelectorAll(marks))if(node!==icon&&(!authorPaint||visible(getComputedStyle(node))))return true;
  if(!authorPaint)return false;
  const style=getComputedStyle(el);
  if(!visible(style))return false;
  return pseudoIcon(el,'::before')||pseudoIcon(el,'::after')||
   smallImage(style.backgroundImage,style.backgroundRepeat,style.backgroundSize)||
   smallImage(style.maskImage||style.webkitMaskImage,style.maskRepeat||style.webkitMaskRepeat,style.maskSize||style.webkitMaskSize,true);
 }
 function eligible(el){return el.isConnected&&el.closest(roots)&&!el.closest(ignore)&&!el.classList.contains('icon-btn');}
 function defaultFor(el){
  const row=owned.get(el);
  if(row&&(row.attached?row.icon.parentNode===el:!row.icon.parentNode))return row;
  if(row)owned.delete(el);
  const icon=el.querySelector(':scope > [data-mima-icon-fallback]');
  if(!icon)return null;
  const fallback={icon,attached:true,fromMarkup:true,next:icon.nextSibling};
  owned.set(el,fallback);
  return fallback;
 }
 function removeDefault(el,row){
  if(!row||row.icon.parentNode!==el)return;
  row.next=row.icon.nextSibling;
  row.icon.remove();
  row.attached=false;
  if(row.classAdded)el.classList.remove('mima-icon-control');
  if(row.text?.parentNode===el&&row.text.data===row.short)row.text.data=row.original;
 }
 function showDefault(el,row){
  if(row.icon.parentNode===el)return;
  el.insertBefore(row.icon,row.next?.parentNode===el?row.next:null);
  row.attached=true;
  if(row.classAdded)el.classList.add('mima-icon-control');
  if(row.text?.parentNode===el&&row.text.data===row.original)row.text.data=row.short;
 }
 function installIcon(el,name){
  const icon=make(name);
  if(!icon)return;
  const text=[...el.childNodes].find(node=>node.nodeType===Node.TEXT_NODE);
  const original=text?.data,short=original?.replace(/^(\s*)[＋+↻↺⇧↓↑✓✒☷⚡]\s*/,'$1');
  const row={name,icon,text,original,short,classAdded:!el.classList.contains('mima-icon-control'),next:el.firstChild};
  showDefault(el,row);
  owned.set(el,row);
 }
 function reconcile(){
  collectMutations(controlObserver?.takeRecords()||[]);
  if(all){
   authorPaint=[...document.head.querySelectorAll(sheets)].some(tag=>tag.sheet&&!tag.disabled&&!tag.sheet.disabled&&(!tag.media||matchMedia(tag.media).matches)&&tag.sheet.cssRules.length);
   for(const el of known)pending.add(el);
   all=false;
  }
  const targets=[];
  for(const el of pending){
   if(!eligible(el)){
    known.delete(el);
    const row=owned.get(el);
    if(!row?.fromMarkup){removeDefault(el,row);owned.delete(el);}
   }else if((!authorPaint||!el.closest('.hidden,[hidden]'))&&(defaultFor(el)||key(el)))targets.push(el);
  }
  pending.clear();
  const removed=[],decisions=new Map();
  try{
   if(targets.length&&authorPaint){
    // Test the actual document without our defaults. A sibling, an ancestor
    // :has(), or a positional selector can depend on more than one control.
    for(const el of known){
     const row=defaultFor(el);
     if(row?.attached){removeDefault(el,row);removed.push([el,row]);}
    }
   }
   for(const el of targets){
    const row=defaultFor(el);
    const label=el.textContent.trim();
    const name=label&&!/^[‹›×✕↑↓＋+⚡★☆☷]+$/.test(label)&&!/^[\p{Extended_Pictographic}©☀☾]/u.test(label)?key(el):null;
    const wants=(row?.fromMarkup||name)&&!authoredIcon(el,row?.icon);
    decisions.set(el,{row,wants,name});
   }
  }catch(error){
   for(const [el,row] of removed)showDefault(el,row);
   throw error;
  }finally{
   // Our own mutations never become a new reason to sample the cascade.
   controlObserver?.takeRecords();
  }
  for(const [el,row] of removed)if(!decisions.has(el))showDefault(el,row);
  for(const [el,{row,wants,name}] of decisions){
   if(row?.fromMarkup){
    if(wants)showDefault(el,row);
    else removeDefault(el,row);
   }else if(wants&&row?.name===name)showDefault(el,row);
   else if(row||wants){
    removeDefault(el,row);owned.delete(el);
    if(wants)installIcon(el,name);
   }
  }
  controlObserver?.takeRecords();
 }
 function flush(){
  queued=false;
  if(W.MimaThemeCanvas?.requestSync){W.MimaThemeCanvas.requestSync();return;}
  reconcile();
 }
 function schedule(){
  // Panel construction and enhancement may enqueue the same controls in
  // separate microtasks. Reconcile the final DOM once before it is painted.
  if(W.MimaThemeCanvas?.requestSync){W.MimaThemeCanvas.requestSync();return;}
  if(!queued){queued=true;queueMicrotask(flush);}
 }
 function collect(root){
  for(const el of root.matches?.(candidates)?[root]:root.querySelectorAll?.(candidates)||[]){
   if(eligible(el)){known.add(el);pending.add(el);}
  }
 }
 function decorate(root){collect(root);schedule();}
 function appearanceChanged(){all=true;schedule();}
 function collectMutations(records){
  let removed=false;
  for(const record of records){
   const target=record.target.nodeType===1?record.target:record.target.parentElement;
   if(!target||target.closest(ignore))continue;
   const control=target.closest(candidates);
   if(control&&eligible(control)){known.add(control);pending.add(control);}
   if(record.type==='attributes'){
    if(target.matches(roots)||record.attributeName==='hidden'||record.attributeName==='open'||
     record.attributeName==='class'&&String(record.oldValue||'').split(/\s+/).includes('hidden')!==target.classList.contains('hidden'))collect(target);
    continue;
   }
   if(record.type!=='childList')continue;
   for(const node of record.addedNodes)if(node.nodeType===1)collect(node);
   removed ||= record.removedNodes.length>0;
  }
  if(removed)for(const el of known)if(!el.isConnected)known.delete(el);
 }
 function start(){
  controlObserver=new MutationObserver(records=>{
   collectMutations(records);
   if(pending.size)schedule();
  });
  const watch=root=>{
   decorate(root);
   controlObserver.observe(root,{childList:true,characterData:true,subtree:true,attributes:true,attributeOldValue:true,attributeFilter:['class','id','hidden','open','style','disabled','aria-expanded','aria-pressed','data-tab','data-mima-icon']});
  };
  for(const el of document.querySelectorAll(roots))if(!el.parentElement?.closest(roots))watch(el);
  new MutationObserver(records=>{
   for(const record of records)for(const el of record.addedNodes)if(el.nodeType===1&&el.matches(roots))watch(el);
   for(const el of known)if(!el.isConnected)known.delete(el);
  }).observe(document.body,{childList:true});
  new MutationObserver(records=>{
   const isAuthor=node=>node?.nodeType===1&&node.matches(sheets);
   if(records.some(record=>isAuthor(record.target.nodeType===1?record.target:record.target.parentElement)||
    [...record.addedNodes,...record.removedNodes].some(isAuthor)))appearanceChanged();
  }).observe(document.head,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['media','disabled']});
  const stateChanged=event=>{
   if(!authorPaint)return;
   const el=event.target?.closest?.(candidates);
   if(el&&known.has(el)&&!el.contains(event.relatedTarget)){pending.add(el);schedule();}
  };
  for(const event of ['focusin','focusout','pointerover','pointerout'])document.addEventListener(event,stateChanged,{passive:true});
  window.addEventListener('resize',appearanceChanged,{passive:true});
  appearanceChanged();
 }
 W.MimaUiIcons={make,decorate,appearanceChanged,hasAppearanceWork:()=>all||pending.size>0,syncAppearance(){if(all||pending.size)reconcile();}};
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
