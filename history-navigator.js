/* R19 History navigator: read-only view of canonical session messages; no API and no Store mutations. */
(()=>{'use strict';
const scroll=window.MimaScrollState;let pendingScroll=null;
let host=null,box=null,session=null,messages=[],origin=null,raf=0,searchHits=[],searchPage=0,searchTerm="",searchMode="visible",messageNodes=new Map(),expanded=false;
let locateCue=null,locateTimer=0,locateScrollTop=0,locateTarget=null,locateEpoch=0,pendingLocate=null,locateUserScroll=false,jumpIntent=0;
const locateObserver=new MutationObserver(()=>clearHistoryLocateCue('render'));
function clearHistoryLocateCue(){
 locateEpoch++;pendingLocate=null;
 if(locateTimer)clearTimeout(locateTimer);locateTimer=0;
 locateObserver.disconnect();locateCue?.remove();locateCue=null;locateTarget=null;locateUserScroll=false;
}
function requestHistoryLocateCue(message){
 clearHistoryLocateCue();const epoch=locateEpoch,owner=session;
 pendingLocate=message;
 // ensure() may hydrate a historical shell asynchronously. Show the cue only
 // after that real display work, and let every cancellation retire its lease.
 Promise.resolve(window.MimaHistoryDisplaySettled?.(message.dataset.msgId)).then(()=>{
  if(epoch!==locateEpoch||owner!==session||!message.isConnected)return;
  flashHistoryLocateCue(message);
 }).catch(error=>{if(epoch===locateEpoch){clearHistoryLocateCue();console.warn('[HistoryNavigator] locate display did not settle',error);}});
}
function positionHistoryLocateCue(message,cue){
 const viewport=document.querySelector('body > .app-shell');if(!viewport||!message?.isConnected)return false;
 const view=box.getBoundingClientRect(),frame=viewport.getBoundingClientRect();
 const visible=node=>{if(!node)return false;const s=getComputedStyle(node),r=node.getBoundingClientRect();return s.visibility==='visible'&&s.display!=='none'&&r.width>0&&r.height>0&&r.bottom>view.top&&r.top<view.bottom;};
 const header=message.querySelector(':scope > .msg-header'),content=message.querySelector(':scope > .msg-content');
 const anchor=visible(header)?header:visible(content)?content:visible(message)?message:null;if(!anchor)return false;
 const rect=anchor.getBoundingClientRect(),zoom=window.MimaUiDensity?.effectiveZoom?.(message)||1;
 const left=Math.max(frame.left,view.left,rect.left),top=Math.max(frame.top,view.top,rect.top);
 const width=Math.min(144*zoom,rect.right-left,view.right-left,frame.right-left),height=Math.min(24*zoom,rect.bottom-top,view.bottom-top,frame.bottom-top);
 if(width<=0||height<=0)return false;
 const style=getComputedStyle(anchor),accent=style.getPropertyValue('--accent').trim()||style.color;
 cue.style.left=left+'px';cue.style.top=top+'px';cue.style.width=width+'px';cue.style.height=height+'px';
 cue.style.setProperty('--mima-locate-accent',accent);
 return true;
}
function flashHistoryLocateCue(message){
 clearHistoryLocateCue();
 const cue=document.createElement('span');cue.className='mima-history-locate-cue';cue.setAttribute('aria-hidden','true');
 if(!positionHistoryLocateCue(message,cue))return;
 locateScrollTop=box.scrollTop;document.body.append(cue);locateCue=cue;locateTarget=message;
 // Observe only the active message and its direct carrier for this short cue.
 // Streaming/rerender cannot leave an orphan marker on a different message.
 locateObserver.observe(box,{childList:true});locateObserver.observe(message,{childList:true,subtree:true,characterData:true});
 locateTimer=setTimeout(()=>{if(locateCue===cue)clearHistoryLocateCue('expired');},1200);
}
function beginHistoryUserScroll(){
 if(pendingLocate)clearHistoryLocateCue('user-scroll');
 else if(locateCue&&!locateUserScroll){locateUserScroll=true;locateScrollTop=box.scrollTop;}
}
function $(selector){return host?.querySelector(selector)}
function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
function setup(){if(host||!(box=document.getElementById('story-chat-box')))return;
 host=el('aside','mima-history-nav');host.setAttribute('aria-label','剧情历史导航');
 host.innerHTML=`<button type="button" class="mima-history-handle" aria-label="展开历史导航" aria-expanded="false"><span class="mima-history-track"><i></i></span></button><section class="mima-history-panel" hidden><div class="mima-history-heading"><strong>📖 历史导航</strong><button type="button" data-go="close" aria-label="收起历史导航">×</button></div><p class="mima-history-info">当前没有消息</p><div class="mima-history-actions"><label>消息序号<input type="number" min="1" inputmode="numeric" data-index="message" placeholder="第几条"><button type="button" data-go="message">定位</button></label><label>完整对话轮数<input type="number" min="1" inputmode="numeric" data-index="turn" placeholder="第几轮"><button type="button" data-go="turn">定位</button></label></div><div class="mima-history-search"><label>离线关键词 / 短语<input type="search" data-search placeholder="搜中文、日文、English…"></label><button type="button" data-go="search">查找</button></div><label class="mima-history-raw"><input type="checkbox" data-raw-search> 同时搜索原始 HTML / 隐藏状态（需手动开启）</label><div class="mima-history-results" role="status"></div><div class="mima-history-pages" hidden><button type="button" data-go="prev-page">上一页</button><span data-page-info></span><button type="button" data-go="next-page">下一页</button></div><div class="mima-history-buttons"><button type="button" data-go="return">返回跳转前</button><button type="button" data-go="latest">最新消息 ↓</button></div><p class="mima-history-note">消息序号包含全部角色；对话轮数按玩家发言计数，不会改写剧情。</p></section>`;
 box.parentNode.insertBefore(host,box.nextSibling);
 host.querySelector('.mima-history-handle').addEventListener('click',()=>toggle(!expanded));
 host.addEventListener('click',event=>{const t=event.target.closest('[data-go],[data-hit]');if(!t)return;
  if(t.dataset.hit!==undefined){const hit=searchHits.find(h=>h.msg.id===t.dataset.hit);if(!hit)return report('搜索结果已失效，请重新搜索。');void jumpId(t.dataset.hit,{term:searchMode==='visible'?searchTerm:''});return;}
  if(t.dataset.go==='close')return toggle(false);
  if(t.dataset.go==='return')return returnToOrigin();
  if(t.dataset.go==='latest')return jumpLast();
  if(t.dataset.go==='search')return search();
  if(t.dataset.go==='prev-page')return showSearchPage(searchPage-1);
  if(t.dataset.go==='next-page')return showSearchPage(searchPage+1);
  if(t.dataset.go==='message'||t.dataset.go==='turn')return jumpNumber(t.dataset.go,Number($(`[data-index="${t.dataset.go}"]`).value));
 });
 host.addEventListener('keydown',event=>{const type=event.target.dataset.index;if(type&&event.key==='Enter'){event.preventDefault();jumpNumber(type,Number(event.target.value));}if(event.target.dataset.search!==undefined&&event.key==='Enter'){event.preventDefault();search();}});
 scroll.subscribe(box,sample=>{pendingScroll=sample;if(!raf)raf=requestAnimationFrame(updateScrollFeedback);});
 document.addEventListener('pointerdown',event=>{if((locateCue||pendingLocate)&&!(locateTarget||pendingLocate)?.contains(event.target))clearHistoryLocateCue('pointer');},true);
 document.addEventListener('touchstart',event=>{if((locateCue||pendingLocate)&&!(locateTarget||pendingLocate)?.contains(event.target))clearHistoryLocateCue('touch');},{capture:true,passive:true});
 box.addEventListener('wheel',beginHistoryUserScroll,{passive:true});
 box.addEventListener('touchmove',beginHistoryUserScroll,{passive:true});
 document.addEventListener('keydown',event=>{
  if(event.key==='Escape')clearHistoryLocateCue('escape');
  else if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key)&&!event.target.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])'))beginHistoryUserScroll();
 },true);
 window.addEventListener('pagehide',clearHistoryLocateCue);window.addEventListener('resize',clearHistoryLocateCue,{passive:true});
 document.addEventListener('mima-density-change',clearHistoryLocateCue);
}
function toggle(state){setup();if(!state)clearHistoryLocateCue('close');expanded=state;host.classList.toggle('expanded',state);$('.mima-history-panel').hidden=!state;const btn=$('.mima-history-handle');btn.setAttribute('aria-expanded',String(state));btn.setAttribute('aria-label',state?'收起历史导航':'展开历史导航');refreshProgress();}
// Snapshot only fields affecting canonical search and its DOM projection.
// Comparing values, not array identity, handles same-session rehydration.
let messageRevision=[],searchEpoch=0;
// Search projects only the currently visible text. Archived versions are read
// by their own action, so their full bodies do not belong in this revision.
function revisionOf(m){return [m?.id||'',m?.role||'',m?.content||'',!!m?.isEdited];}
function unchangedRevision(next){return next.length===messageRevision.length&&next.every((r,i)=>
 r.every((part,k)=>part===messageRevision[i][k]));}
function sync(id,list){
 setup();if(!host)return;
 clearHistoryLocateCue('sync');
 const next=Array.isArray(list)?list:[],sameSession=id===session;
 const revisions=next.map(revisionOf),unchanged=sameSession&&unchangedRevision(revisions);if(!unchanged)searchEpoch++;
 if(!sameSession){origin=null;searchHits=[];searchPage=0;searchTerm='';
  $('[data-search]').value='';$('.mima-history-results').replaceChildren();$('.mima-history-pages').hidden=true;
  window.CSS?.highlights?.delete('mima-history-match');}
 session=id;messages=next;messageRevision=revisions;
 const n=messages.length,turns=messages.filter(m=>m.role==='user').length;
 $('.mima-history-info').textContent=`共 ${n} 条消息 · ${turns} 轮玩家对话`;
 $('.mima-history-handle').disabled=n===0;
 // The caller has finished refreshing DOM; invalidate detached node references.
 messageNodes.clear();
 if(sameSession&&!unchanged&&searchTerm){
  const previousPage=searchPage;
  void rebuildSearch(previousPage).catch(error=>report('搜索未完成：'+error.message));
  if(origin?.anchor?.id&&!messages.some(m=>m.id===origin.anchor.id))origin.anchor.id=null;
  report('剧情内容已更新，搜索结果重新核对（'+searchHits.length+' 条）。');
 }
 refreshProgress();
}
function updateScrollFeedback(){
 raf=0;
 // Sample the position and progress together before writing the cue or handle.
 // A sequence of native scroll events only needs one update for this frame.
 const reading=scroll.measure(box,false,pendingScroll);pendingScroll=null;
 const top=reading.top,progress=reading.max?Math.max(0,Math.min(1,top/reading.max)):1;
 if(locateCue&&top!==locateScrollTop){
  if(locateUserScroll){
   if(Math.abs(top-locateScrollTop)*(window.MimaUiDensity?.effectiveZoom?.(box)||1)>4)clearHistoryLocateCue('user-scroll');
  }else{
   // Hydration may correct the scroll offset without a new user gesture.
   locateScrollTop=top;
   if(!positionHistoryLocateCue(locateTarget,locateCue))clearHistoryLocateCue('out-of-view');
  }
 }
 refreshProgress(progress);
}
function readingProgress(top=box?.scrollTop){
 if(!box)return 1;
 const range=Math.max(0,box.scrollHeight-box.clientHeight);
 return range?Math.max(0,Math.min(1,top/range)):1;
}
function refreshProgress(frac=readingProgress()){
 if(!host)return;
 const bar=$('.mima-history-track i'),top=`${(frac*94).toFixed(2)}%`;
 if(bar&&bar.style.top!==top)bar.style.top=top;
 const handle=$('.mima-history-handle'),title=`阅读进度 ${Math.round(frac*100)}% · ${messages.length} 条消息`;
 if(handle.title!==title)handle.title=title;
}
function visibleMessageAt(view,viewport){
 // Non-monotone CSS (flex order, reverse, grid) cannot use binary geometry search.
 // Hit-test a bounded number of viewport points; this does not scan all History.
 const l=Math.max(viewport.left+4,0),r=Math.min(viewport.right-4,innerWidth-1);
 const ys=[viewport.top+12,viewport.top+34,viewport.top+Math.min(72,viewport.height*.35),viewport.top+viewport.height*.5];
 for(const y of ys){if(y>=viewport.bottom||y<0||y>=innerHeight)continue;
  for(const x of [l+(r-l)*.25,l+(r-l)*.5,l+(r-l)*.75]){
   if(x<0||x>=innerWidth)continue;
   const layers=document.elementsFromPoint?.(x,y)||[];
   for(const layer of layers){const node=layer.closest?.('article.message');
    if(node?.parentElement===view){const bounds=node.getBoundingClientRect();if(bounds.bottom>viewport.top&&bounds.top<viewport.bottom)return node;}}
  }
 }
 // A narrow or offset article may miss every test point. Read its actual
 // intersection only as a fallback, keeping reordered themes searchable.
 let first=null,firstTop=Infinity;
 for(const child of view.children){
  if(!child.matches('article.message[data-msg-id]'))continue;
  const rect=child.getBoundingClientRect(),top=Math.max(rect.top,viewport.top,0);
  if(top>=firstTop||rect.bottom<=top||top>=Math.min(viewport.bottom,innerHeight)||
     Math.max(rect.left,viewport.left,0)>=Math.min(rect.right,viewport.right,innerWidth))continue;
  if(getComputedStyle(child).visibility!=='visible')continue;
  first=child;firstTop=top;
 }
 return first;
}
function currentAnchor(view=box){
 if(!view)return null;
 const children=view.children,viewport=view.getBoundingClientRect();let candidate=null;
 const mode=getComputedStyle(view),dis=mode.display||'';
 const reordered=dis.includes('flex')||dis.includes('grid')||window.MimaNativeHistoryWindow?.monotoneFor(view)!==true;
 if(reordered)candidate=visibleMessageAt(view,viewport);
 else{
  let lo=0,hi=children.length;
  while(lo<hi){const mid=(lo+hi)>>>1;
   if(children[mid].getBoundingClientRect().bottom>viewport.top)hi=mid;else lo=mid+1;
  }
  for(let i=lo;i<children.length&&i<lo+8;i++){
   const node=children[i],rect=node.getBoundingClientRect();
   if(node.classList.contains('message')&&rect.bottom>viewport.top&&rect.top<viewport.bottom){candidate=node;break;}
  }
  if(!candidate)candidate=visibleMessageAt(view,viewport);
 }
 return candidate?{id:candidate.dataset.msgId,offset:candidate.getBoundingClientRect().top-viewport.top,scrollTop:view.scrollTop}:{id:null,offset:0,scrollTop:view.scrollTop};
}
// Geometry is in visual pixels; scrollTop is in unscaled layout pixels.
// Respect the existing UI density and custom scale without changing viewport.
function scrollByVisual(view,delta){
 if(!view||!Number.isFinite(delta))return;
 const rect=view.getBoundingClientRect(),css=getComputedStyle(view);
 let logical=parseFloat(css.height);
 if(css.boxSizing!=='border-box')for(const key of ['paddingTop','paddingBottom','borderTopWidth','borderBottomWidth'])logical+=parseFloat(css[key])||0;
 if(!(logical>0))logical=view.offsetHeight;
 const scale=logical>0&&rect.height>0?rect.height/logical:1;
 scroll.writeTop(view,view.scrollTop+delta/scale,'visualAnchor');
}
async function jumpId(id,options={}){clearHistoryLocateCue('jump');const idx=messages.findIndex(m=>m.id===id);if(idx<0)return report('这条消息已被修改或删除，未调整原有历史。');
 const intent=++jumpIntent,owner=session;
 if(!origin)origin={session,anchor:currentAnchor()};
 if(!window.MimaNativeHistoryWindow?.ensure(id))return report('目标消息尚未显示，请重试定位。');
 try{await window.MimaNativeHistoryWindow?.waitForVisibleMessage(id,{settle:key=>window.MimaHistoryDisplaySettled?.(key)});}catch(error){if(intent===jumpIntent)report('目标消息显示未完成：'+error.message);return;}
 if(intent!==jumpIntent||owner!==session)return;
 const node=findMessageNode(id);
 if(!node)return report('目标尚未显示；不会误跳到其他剧情。');
 scrollByVisual(box,node.getBoundingClientRect().top-box.getBoundingClientRect().top-14);
 if(options.term){
  if(options.cue!==false)requestHistoryLocateCue(node);
  focusMatch(id,options.term);
  refreshProgress();
 }else{
  // The target's display already settled above. Read scroll progress and
  // position its cue before writing the progress indicator or live region.
  const progress=readingProgress();
  if(options.cue!==false)flashHistoryLocateCue(node);
  refreshProgress(progress);
 }
 const role=messages[idx].role==='user'?'玩家':messages[idx].role==='assistant'?'角色':'系统';report(`已定位第 ${idx+1} 条 · ${role}`);}
function jumpNumber(kind,n){if(!Number.isSafeInteger(n)||n<1)return report('请输入正整数。');if(kind==='message'){const msg=messages[n-1];if(!msg)return report('消息序号超出当前历史范围。');return jumpId(msg.id);}
 let count=0;const msg=messages.find(m=>{if(m.role==='user')count++;return m.role==='user'&&count===n;});if(!msg)return report('当前剧情没有这一轮玩家发言。');jumpId(msg.id);}
async function returnToOrigin(){const intent=++jumpIntent,owner=session;clearHistoryLocateCue('return');if(!origin)return report('尚无需要返回的位置。');if(origin.session!==session){origin=null;return report('会话已经切换，已取消旧定位。');}
 const ref=origin.anchor;
 if(ref?.id)try{
  window.MimaNativeHistoryWindow?.ensure(ref.id);
  await window.MimaNativeHistoryWindow?.waitForVisibleMessage(ref.id,{settle:id=>window.MimaHistoryDisplaySettled?.(id)});
 }catch(error){if(intent===jumpIntent)report('原位置尚未显示完成：'+error.message);return;}
 if(intent!==jumpIntent||owner!==session)return;
 window.MimaNativeHistoryWindow?.ensure(ref?.id);origin=null;window.CSS?.highlights?.delete('mima-history-match');const node=findMessageNode(ref?.id);
 if(node)scrollByVisual(box,node.getBoundingClientRect().top-box.getBoundingClientRect().top-ref.offset);else scroll.writeTop(box,ref?.scrollTop||0,'historyReturn');
 refreshProgress();report('已返回跳转前的阅读位置。');}
function jumpLast(){clearHistoryLocateCue('latest');if(!messages.length)return;const last=messages[messages.length-1];if(!last.id)return;return jumpId(last.id,{cue:false});}
function plain(value){return String(value||'').replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi,' ').replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi,' ').replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|amp|lt|gt|quot);/g,' ');}
function makeMessageIndex(){
 // Rebuilt once per explicit operation; this is a DOM projection, not a History replacement.
 messageNodes=new Map();
 for(const el of box.querySelectorAll(':scope > article.message[data-msg-id]'))if(el.dataset.msgId)messageNodes.set(el.dataset.msgId,el);
 return messageNodes;
}
function findMessageNode(id){if(!id)return null;const node=messageNodes.get(id);
 if(node?.isConnected&&node.parentElement===box)return node;
 return makeMessageIndex().get(id)||null;
}
function visibleText(msg,nodes){
 const content=nodes.get(msg.id)?.querySelector(':scope > .msg-content');
 // innerText excludes display:none, inert templates, style and scripts, matching visible text.
 return content?.innerText||'';
}
function rawText(msg){return String(msg.content||'');}
function focusMatch(id,term){
 if(!term)return;
 window.MimaNativeHistoryWindow?.ensure(id);const content=findMessageNode(id)?.querySelector(':scope > .msg-content');if(!content)return;
 const walker=document.createTreeWalker(content,NodeFilter.SHOW_TEXT);const spans=[];let joined='',part;
 while((part=walker.nextNode())){
  if(!part.nodeValue)continue;
  let parent=part.parentElement,visible=true;
  while(parent&&parent!==content){const css=getComputedStyle(parent);if(css.display==='none'||css.visibility==='hidden'||css.visibility==='collapse'){visible=false;break;}parent=parent.parentElement;}
  if(!visible)continue;
  spans.push({node:part,start:joined.length,end:joined.length+part.nodeValue.length});joined+=part.nodeValue;
 }
 const pos=joined.toLocaleLowerCase().indexOf(term.toLocaleLowerCase());if(pos<0)return;
 const start=spans.find(item=>item.end>pos),end=spans.find(item=>item.end>=pos+term.length);if(!start||!end)return;
 const range=document.createRange();range.setStart(start.node,pos-start.start);range.setEnd(end.node,pos+term.length-end.start);
 const r=range.getBoundingClientRect();if(!r.height)return;
 const boxRect=box.getBoundingClientRect();scrollByVisual(box,r.top-boxRect.top-Math.min(120,boxRect.height*.3));
 if(typeof Highlight!=='undefined'&&window.CSS?.highlights)CSS.highlights.set('mima-history-match',new Highlight(range));
 if((locateTarget||pendingLocate)?.dataset.msgId===id)requestHistoryLocateCue(locateTarget||pendingLocate);
}
function search(){
 const term=$('[data-search]').value.trim();if(!term){searchTerm='';searchHits=[];++searchEpoch;$('.mima-history-results').replaceChildren();$('.mima-history-pages').hidden=true;return report('输入需要查找的文字或短语。');}
 searchTerm=term;searchMode=$('[data-raw-search]').checked?'raw':'visible';return rebuildSearch(0).catch(error=>report('搜索未完成：'+error.message));
}
async function rebuildSearch(page){
 if(!searchTerm)return;const epoch=++searchEpoch,list=messages.slice(),term=searchTerm,raw=searchMode==='raw',needle=term.toLocaleLowerCase(),hits=[];
 const nodes=raw?null:makeMessageIndex();report('正在核对完整历史中的可见文字…');
 let slice=performance.now();
 for(let i=0;i<list.length;i++){
  if(epoch!==searchEpoch)return;const msg=list[i];if(!msg?.id)continue;
  const source=raw?rawText(msg):window.MimaNativeHistoryWindow?await MimaNativeHistoryWindow.readVisibleText(msg.id,{settle:id=>window.MimaHistoryDisplaySettled?.(id)}):visibleText(msg,nodes);
  if(epoch!==searchEpoch)return;const pos=source.toLocaleLowerCase().indexOf(needle);
  if(pos>=0)hits.push({msg,i,snippet:source.slice(Math.max(0,pos-22),Math.min(source.length,pos+term.length+36))});
  // A single old status panel may be more expensive than dozens of text
  // messages. Yield by actual work so scrolling and cancellation stay live.
  if(performance.now()-slice>=8){
   await new Promise(resolve=>setTimeout(resolve,0));
   slice=performance.now();
  }
 }
 if(epoch!==searchEpoch)return;searchHits=hits;showSearchPage(Math.min(page,Math.max(0,Math.ceil(searchHits.length/100)-1)));report('找到 '+hits.length+' 条消息。');
}

function showSearchPage(page){
 const size=100,pages=Math.ceil(searchHits.length/size);if(!Number.isInteger(page)||page<0||page>=Math.max(1,pages))return;
 searchPage=page;const results=$('.mima-history-results');results.replaceChildren();
 results.appendChild(el('p','',`找到 ${searchHits.length} 条消息 · ${searchMode==='raw'?'原始内容（含隐藏 HTML）':'可见剧情文字'} · 无网络请求`));
 for(const hit of searchHits.slice(page*size,(page+1)*size)){
  const button=el('button','mima-history-hit',`#${hit.i+1} · ${hit.msg.role==='user'?'玩家':'角色'}：${hit.snippet}`);
  button.type='button';button.dataset.hit=hit.msg.id;results.appendChild(button);
 }
 const pager=$('.mima-history-pages');pager.hidden=pages<=1;
 $('[data-page-info]').textContent=`${page+1} / ${Math.max(1,pages)} 页`;
 $('[data-go="prev-page"]').disabled=page===0;$('[data-go="next-page"]').disabled=page>=pages-1;
 results.scrollTop=0;
}
function report(message){if(host)$('.mima-history-info').textContent=message;}
window.MimaHistoryNavigator={sync,refreshProgress,jumpId,jumpNumber,search,returnToOrigin,captureAnchor:currentAnchor,scrollByVisual,clearLocateCue:clearHistoryLocateCue};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',setup,{once:true});else setup();
})();
