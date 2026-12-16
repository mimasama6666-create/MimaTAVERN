// Preserve crash evidence across reloads: an interrupted candidate stays
// isolated, while unrelated previously working CSS is allowed to render.
const CSS_PAINT_RECEIPT_KEY='mima-css-paint-receipt-v2';
const cssRecoveryState=(()=>{
 const value={version:2,blocked:[],pending:null,legacyUnknown:false,disables:[],restoreAttempts:[],verified:[]};
 try{
  const saved=JSON.parse(sessionStorage.getItem(CSS_PAINT_RECEIPT_KEY)||'null');
  if(saved?.version===2){value.blocked=Array.isArray(saved.blocked)?saved.blocked.filter(x=>x&&['global','story'].includes(x.surface)&&typeof x.candidate?.id==='string'):[];value.pending=saved.pending||null;value.unsettled=Array.isArray(saved.unsettled)?saved.unsettled:[];value.legacyUnknown=saved.legacyUnknown===true;}
  if(Array.isArray(saved?.restoreAttempts))value.restoreAttempts=saved.restoreAttempts.filter(x=>typeof x==='string');
  if(Array.isArray(saved?.verified))value.verified=saved.verified.filter(x=>typeof x==='string');
  if(Array.isArray(saved?.disables))value.disables=saved.disables.filter(x=>x&&typeof x.key==='string'&&['global','story'].includes(x.surface)&&Array.isArray(x.targets)&&(x.surface==='global'||typeof x.sessionId==='string'));
  const interrupted=[...(value.unsettled||[]),...(value.pending?[value.pending]:[])];value.unsettled=[];
  const ordinaryReload=performance.getEntriesByType?.('navigation')?.[0]?.type==='reload';
  for(const tx of interrupted){
   if(!tx||tx.phase==='committed')continue;
   // Asset preparation or an already presented passive repaint is not a
   // failed render. A normal browser reload may also omit pagehide on iOS;
   // that omission alone is not proof that a previously verified CSS crashed.
   if(!tx.commitIntent&&['preparing','visual_ready'].includes(tx.phase))continue;
   tx.key=tx.key||'legacy:'+String(tx.generation)+':'+String(tx.sessionId);
   if(value.unsettled.some(x=>x.key===tx.key))continue;
   const suspectSurfaces=[];
   for(const surface of ['global','story']){
    const candidate=tx.candidates?.[surface],stable=tx.stable?.[surface];
    if(!candidate?.id||surface!==tx.commitIntent&&candidate.id===stable?.id&&candidate.identity===stable.identity)continue;
    const owner=surface==='story'?tx.sessionId:null;
    const verifiedKey=JSON.stringify([surface,owner,candidate.identity]);
    if(!tx.commitIntent&&ordinaryReload&&value.verified.includes(verifiedKey))continue;
    suspectSurfaces.push({surface,candidate,stable:stable||null,owner});
   }
   if(!suspectSurfaces.length)continue;
   value.unsettled.push(tx);
   for(const {surface,candidate,stable,owner} of suspectSurfaces){
    const item={surface,sessionId:owner,candidate,stable,status:'needs_reconciliation',receiptKey:tx.key};
    const found=value.blocked.find(x=>x.surface===item.surface&&x.sessionId===item.sessionId&&x.candidate?.id===candidate.id&&x.candidate?.identity===candidate.identity);
    if(found){found.status=item.status;found.receiptKey=tx.key;}else value.blocked.push(item);
   }
  }
  value.pending=null;
  const legacy=sessionStorage.getItem('mima-css-paint-pending-v1');
  if(legacy){
   let old=null;try{old=JSON.parse(legacy);}catch(_){}
   if(typeof old?.id==='string'&&old.id){
    if(!value.blocked.some(x=>x.surface==='global'&&x.candidate?.id===old.id))value.blocked.push({surface:'global',sessionId:null,candidate:{id:old.id,identity:null},stable:null,legacy:true});
   }else value.legacyUnknown=true; // v1 could not identify its failed story CSS.
   sessionStorage.removeItem('mima-css-paint-pending-v1');
  }
  sessionStorage.setItem(CSS_PAINT_RECEIPT_KEY,JSON.stringify(value));
 }catch(error){console.warn('[CSS recovery] persistent receipt unavailable',error);}
 value.unsettled=value.unsettled||[];return value;
})();
window.MimaCssRecoveryBypass=cssRecoveryState.legacyUnknown;
// Repeated checks during a single CSS selection reuse the same strong digest.
// A changed string/scope/metadata always invalidates the memo without hashing
// all saved CSS items during settings render.
const cssIdentityMemo=new WeakMap();
function cssIdentityCached(p){
 if(!p)return null;
 const old=cssIdentityMemo.get(p);
 if(old&&old.css===p.css&&old.scope===p.scope&&old.surface===p.surface&&old.release===p.atelierReleaseKey&&old.updatedAt===p.updatedAt&&old.id===p.id&&old.contentHash===p.contentHash&&old.contentRevision===p.contentRevision)return old.identity;
 const identity=MimaStandalone.cssSelectionIdentity(p);
 cssIdentityMemo.set(p,{css:p.css,scope:p.scope,surface:p.surface,release:p.atelierReleaseKey,updatedAt:p.updatedAt,id:p.id,contentHash:p.contentHash,contentRevision:p.contentRevision,identity});
 return identity;
}
function rememberVerifiedCssIdentity(p){
 if(typeof p.css!=='string'||!/^[a-f0-9]{64}$/.test(p.contentHash||''))return;
 const meta={...p,css:undefined};cssIdentityCached(meta);
 cssIdentityMemo.set(p,{...cssIdentityMemo.get(meta),css:p.css});
}
function cssRecoverySave(){try{sessionStorage.setItem(CSS_PAINT_RECEIPT_KEY,JSON.stringify(cssRecoveryState));}catch(error){console.warn('[CSS recovery] receipt persistence failed',error);}}
const cssDisableLocal=new Set(),cssDisableChecked=new Set();let cssDisableReconcileTask=null;
function clearCssDisableIntent(surface,sessionId=null){
 const removed=cssRecoveryState.disables.filter(x=>x.surface===surface&&(surface==='global'||x.sessionId===sessionId));
 for(const x of removed){cssDisableLocal.delete(x.key);cssDisableChecked.delete(x.key);}
 cssRecoveryState.disables=cssRecoveryState.disables.filter(x=>!removed.includes(x));cssRecoverySave();
}
function cssRecoveryCandidate(p){return p?{id:p.id,identity:cssIdentityCached(p)}:null;}
function cssRecoveryIdentityKey(surface,candidate,sessionId){return JSON.stringify([surface,surface==='story'?sessionId:null,candidate?.identity]);}
function cssRecoveryVerified(surface,candidate,sessionId){
 if(!candidate?.identity)return;
 const key=cssRecoveryIdentityKey(surface,candidate,sessionId);
 if(!cssRecoveryState.verified.includes(key))cssRecoveryState.verified.push(key);
 cssRecoveryState.restoreAttempts=cssRecoveryState.restoreAttempts.filter(x=>x!==key);
}

const cssReceiptPage=globalThis.crypto?.randomUUID?.()||String(Date.now())+':'+Math.random();
const cssActiveCommits=new Set();let cssRecoveryReadTask=null;
function cssRecoveryMatches(item,surface,candidate,sessionId){return !!candidate&&item.surface===surface&&(surface==='global'||item.sessionId===sessionId)&&item.candidate?.id===candidate.id&&(item.legacy||item.candidate.identity===candidate.identity);}
function cssRecoveryResolve(surface,p,sessionId,retry=null){
 const closing=cssRecoveryState.disables.find(x=>x.surface===surface&&(surface==='global'||x.sessionId===sessionId));
 if(closing&&p&&closing.targets.some(x=>x.id===p.id&&(!x.hash||!p.contentHash||x.hash===p.contentHash)))return null;
 const seen=new Set();
 while(p){
  const candidate=cssRecoveryCandidate(p);
  if(retry?.surface===surface&&retry.sessionId===(surface==='story'?sessionId:null)&&retry.candidate.id===candidate.id&&retry.candidate.identity===candidate.identity)return p;
  if(seen.has(candidate.identity))return null;seen.add(candidate.identity);
  const block=cssRecoveryState.blocked.find(x=>cssRecoveryMatches(x,surface,candidate,sessionId));
  if(!block)return p;
  const old=block.stable;p=old?.id&&(surface==='global'||old.sessionId===sessionId)?cssPresets.find(x=>x.id===old.id&&cssIdentityCached(x)===old.identity&&((surface==='global')===(x.scope==='app')))||null:null;
 }
 return null;
}
function cssRecoveryBlock(tx,status){
 if(!tx)return;
 for(const surface of ['global','story']){
  const candidate=tx.candidates?.[surface],stable=tx.stable?.[surface];
  if(!candidate?.id||surface!==tx.commitIntent&&candidate.id===stable?.id&&candidate.identity===stable.identity)continue;
  const found=cssRecoveryState.blocked.find(x=>cssRecoveryMatches(x,surface,candidate,tx.sessionId));
  if(found){found.status=status;found.receiptKey=tx.key;}
  else cssRecoveryState.blocked.push({surface,sessionId:surface==='story'?tx.sessionId:null,candidate,stable:stable||null,status,receiptKey:tx.key});
 }
}
function cssRecoveryBegin(generation,plan,old,sessionId,options={}){
 cssRecoveryState.pending={key:cssReceiptPage+':'+generation,generation,phase:'preparing',sessionId,commitIntent:options.commitIntent||null,expected:options.expected||null,
  candidates:{global:cssRecoveryCandidate(plan[0]?.p),story:cssRecoveryCandidate(plan[1]?.p)},
  stable:{global:cssRecoveryCandidate(old[0]?.mounted?.p),story:old[1]?.mounted?.p?{...cssRecoveryCandidate(old[1].mounted.p),sessionId:old[1].mounted.sessionId}:null}};
 cssRecoverySave();
}
function cssRecoveryPhase(generation,phase){
 const tx=cssRecoveryState.pending;if(tx?.generation!==generation)return;
 tx.phase=phase;
 if(phase==='commit_unknown'){
  cssRecoveryState.unsettled.push(tx);cssActiveCommits.add(tx.key);cssRecoveryState.pending=null;
 }
 cssRecoverySave();
}
function cssRecoveryClearPending(generation){if(cssRecoveryState.pending?.generation===generation){cssRecoveryState.pending=null;cssRecoverySave();}}
window.addEventListener('pagehide',event=>{
 const pending=cssRecoveryState.pending;
 // A browser navigation is an orderly interruption of a passive repaint.
 // Retain crash receipts when the page cannot run this handler, and preserve
 // explicit selection/disable transactions and any already recorded error.
 if(pending&&!pending.commitIntent)cssRecoveryClearPending(pending.generation);
});
function cssRecoveryCommitResult(generation,confirmed){
 const key=cssReceiptPage+':'+generation,tx=cssRecoveryState.unsettled.find(x=>x.key===key);
 cssActiveCommits.delete(key);if(!tx)return;
 if(confirmed){
  const surface=tx.commitIntent,candidate=tx.candidates?.[surface];
  cssRecoveryVerified(surface,candidate,tx.sessionId);
  cssRecoveryState.blocked=cssRecoveryState.blocked.filter(x=>!cssRecoveryMatches(x,surface,candidate,tx.sessionId));
  cssRecoveryState.unsettled=cssRecoveryState.unsettled.filter(x=>x.key!==key);
 }else cssRecoveryBlock(tx,'needs_reconciliation');
 cssRecoverySave();
}
async function reconcileCssRecovery(){
 if(cssRecoveryReadTask)return cssRecoveryReadTask;
 const receipts=cssRecoveryState.unsettled.filter(x=>!cssActiveCommits.has(x.key));
 if(!receipts.length)return {status:'SETTLED'};
 const navigation=sessionNavigationEpoch,owner=currentSessionId;
 const task=(async()=>{
  const r=await fetchStory('/css-selection/canonical-view','POST',{sessionIds:[...new Set(receipts.map(x=>x.sessionId).concat(owner).filter(Boolean))]});
  if(!r?.success||!Array.isArray(r.data?.cssPresets)||!Array.isArray(r.data?.sessions)){
   for(const tx of receipts)cssRecoveryBlock(tx,'read_failed');cssRecoverySave();
   return {status:'READ_FAILED',error:r?.msg||'真实保存状态读取失败'};
  }
  const canonical=r.data;cssPresets=canonical.cssPresets;
  const session=canonical.sessions.find(x=>x.id===owner);
  if(session&&navigation===sessionNavigationEpoch&&currentSessionId===owner&&Number(session.recordRevision)>=Number(currentSessionData?.recordRevision||0))currentSessionData=session;
  const outcomes=[];
  for(const tx of receipts){
   for(const block of cssRecoveryState.blocked.filter(x=>x.receiptKey===tx.key)){
    const saved=block.surface==='global'?canonical.themeSettings:canonical.sessions.find(x=>x.id===block.sessionId);
    const id=block.surface==='global'?saved?.globalCssPresetId:saved?.customCssId;
    const enabled=saved&&(block.surface==='global'?saved.globalCssEnabled:saved.customCssEnabled)!==false;
    const candidate=canonical.cssPresets.find(x=>x.id===id);
    const same=enabled&&candidate&&cssRecoveryMatches(block,block.surface,cssRecoveryCandidate(candidate),block.sessionId);
    // Only a previously verified identical canonical selection can receive
    // one automatic recovery after an abnormal passive paint interruption.
    // Explicit/unknown commits and repeat failures retain quarantine.
    const restoreKey=cssRecoveryIdentityKey(block.surface,block.candidate,block.sessionId);
    if(same&&!tx.commitIntent&&tx.phase==='painting'&&block.status==='needs_reconciliation'&&
       cssRecoveryState.verified.includes(restoreKey)&&!cssRecoveryState.restoreAttempts.includes(restoreKey)){
      cssRecoveryState.restoreAttempts.push(restoreKey);
      cssRecoveryState.blocked=cssRecoveryState.blocked.filter(x=>x!==block);
      outcomes.push({receiptKey:tx.key,surface:block.surface,sessionId:block.sessionId,status:'verified_restore_once'});
      continue;
    }
    const expected=tx.expected;
    const changed=block.surface==='global'?(saved?.updatedAt||'')!==(expected?.updatedAt||''):Number(saved?.recordRevision)>Number(expected?.recordRevision);
    block.status=same&&(!expected||changed)?'committed_visual_uncertain':'not_committed';
    if(!same&&saved&&expected&&(block.surface==='global'?(id||null)!==(expected.globalCssPresetId||null):((id||null)!==(expected.customCssId||null)||saved.customCssEnabled!==expected.customCssEnabled)))block.status='superseded';
    block.canonical={id:id||null,enabled:!!enabled,revision:block.surface==='global'?saved?.updatedAt||'':saved?.recordRevision??null,identity:cssRecoveryCandidate(candidate)?.identity||null};
    outcomes.push({receiptKey:tx.key,surface:block.surface,sessionId:block.sessionId,status:block.status});
   }
   cssRecoveryState.unsettled=cssRecoveryState.unsettled.filter(x=>x.key!==tx.key);
  }
  cssRecoverySave();return {status:'RECONCILED',outcomes};
 })();cssRecoveryReadTask=task;
 try{return await task;}finally{if(cssRecoveryReadTask===task)cssRecoveryReadTask=null;}
}
function cssRecoveryMarkup(){
 const blocks=cssRecoveryState.blocked.filter(x=>x.surface==='global'||x.sessionId===currentSessionId),safe=cssRecoveryState.legacyUnknown||emergencyCssVisualBypass||window.MimaCssRecoveryBypass||new URLSearchParams(location.search).get('noCss')==='1';
 const closing=cssRecoveryState.disables.filter(x=>x.surface==='global'||x.sessionId===currentSessionId);
 if(!blocks.length&&!safe&&!cssRecoveryState.unsettled.length&&!closing.length)return '';
 const labels={committed_visual_uncertain:'已保存，显示安全待确认；当前保留安全外观',not_committed:'上次应用中断，未确认保存该候选；保留原样式',superseded:'保存状态已有新变化，旧候选保持隔离',read_failed:'保存状态读取失败，尚未确认结果；保留恢复记录',needs_reconciliation:'正在核对上次中断的保存状态',safety_hold:'已临时停用，等待主动应用',visual_failed:'显示检查未通过，保留原外观'};
 return `<div class="mima-category-empty" role="status">${safe?'<p class="row-sub">CSS 安全模式已开启。退出后仍保留已知故障样式的隔离。</p><button class="ghost-btn" onclick="exitCssSafetyMode()">退出 CSS 安全模式</button>':''}${blocks.map(x=>`<div class="row-sub"><p>${x.surface==='global'?'全局':'当前剧情'} · ${escapeHtml(cssPresets.find(p=>p.id===x.candidate.id)?.name||'原样式')}：${labels[x.status]||'上次显示中断；可在下方主动重试'}</p><button type="button" class="ghost-btn" onclick="retryBlockedCss('${encodeURIComponent(JSON.stringify([x.surface,x.sessionId,x.candidate.id,x.candidate.identity])).replace(/'/g,'%27')}')">主动重新应用此 CSS</button></div>`).join('')}${closing.map(x=>`<p class="row-sub">${x.surface==='global'?'全局':'当前剧情'} CSS 关闭尚待核对；已保留关闭请求${x.error?'：'+escapeHtml(x.error):'。'}</p>`).join('')}${(cssRecoveryState.unsettled.length||closing.length)?'<button class="ghost-btn" onclick="recheckCssRecovery()">重新核对保存状态</button>':''}</div>`;
}
// A quarantined CSS must have a real, directly reachable recovery action.
// Bind it to the original content identity, not just a reusable preset id:
// a newer edit or a later selection must never be revived by an old button.
async function retryBlockedCss(encoded){
 let surface,sessionId,id,identity;
 try{[surface,sessionId,id,identity]=JSON.parse(decodeURIComponent(encoded));}catch(_){return {status:'STALE'};}
 if(!['global','story'].includes(surface)||typeof id!=='string')return {status:'STALE'};
 const block=cssRecoveryState.blocked.find(x=>x.surface===surface&&x.sessionId===(surface==='global'?null:sessionId)&&x.candidate?.id===id&&x.candidate.identity===identity);
 const preset=cssPresets.find(x=>x.id===id);
 if(!block||!preset||cssIdentityCached(preset)!==identity){toast('原 CSS 已更新或隔离记录已变化，请刷新管理列表');return {status:'STALE'};}
 if(surface==='story'){
  if(currentSessionId!==sessionId||!isStoryCss(preset)){toast('这条剧情已切换或样式作用域已变化，不能恢复旧选择');return {status:'STALE'};}
  return applyCssPreset(id);
 }
 if(preset.scope!=='app'){toast('原 CSS 的作用域已变化，不能恢复旧选择');return {status:'STALE'};}
 return applyGlobalCssPreset(id);
}
async function recheckCssRecovery(){return queueCssSelection(async()=>{await reconcileCssDisableIntents(true);const result=await reconcileCssRecovery();await applyCustomCss({authoritativeRepaint:true});refreshCssLibraryView();toast(result.status==='READ_FAILED'?'保存状态仍未读到，恢复记录已保留':'已核对保存状态；待确认的样式可在下方主动重试');return result;});}
async function exitCssSafetyMode(){return queueCssSelection(async()=>{cssRecoveryState.legacyUnknown=false;emergencyCssVisualBypass=false;window.MimaCssRecoveryBypass=false;clearCssSafetyUrl();cssRecoverySave();const result=await applyCustomCss({authoritativeRepaint:true});refreshCssLibraryView();return result;});}

/**
 * 咪嘛馆 · MimaTAVERN UI
 * 独立宇宙优先 · 手机优先 · Persona / Worldbook / Prompt Inspector / Local Font Library
 */
let currentSessionId = null;
let currentSessionData = null;
let sessions = [];
let sessionOrganization=null;
let sessionListMode='active';
let sessionSearchTerm='';
const sessionOpenGroups=new Set(['ungrouped']);
let sessionOrganizationBusy=false;
let sessionBulkMode=false;
const sessionBulkSelected=new Set();
let sessionCreationBusy=false;
let masks = [];
let presets = [];
let worldbooks = [];
let cssPresets = [];
let regexPacks = [];
let activeRequest = null;
let isGenerating = false;
let settingsTab = 'roles';
let settingsRenderEpoch = 0;
let nativePlayEpoch=0;
let sessionNavigationEpoch = 0; // Only the most recent user-selected session may own the visible UI.
const sessionDeletionEpochs=new Map(); // Invalidates only late reads for sessions confirmed deleted.
let settingsNavigationTouched = false;
let editorState = null;
let pendingPersonaType = 'character';
let pngResourceInspection = null;
let pngResourceBusy = false;
let fontRecords = [];
let memoryGenerating = false;
let factMergePlanning = false;
let memoryTask = null; // UI-independent, single owner for story-memory requests.
let memoryMergeDraft = null; // durable candidate mirrored for current UI; canonical facts unchanged until approval
let memoryMergeSaveTimer=null, memoryMergeWrite=Promise.resolve();
let memoryFactEditId = null;
let liveStreamState = null;
let deferredGenerationProgress = null;
let generationPanelMinimized = false;
let contextRecoveryReceipt = null;
let lastGenerationFailure = null;
let currentGenerationAction = null;
let appearancePreviewSurface = 'chat';
let appearancePreviewCollapsed = (()=>{try{const remembered=sessionStorage.getItem('mima-appearance-preview-collapsed-v2');if(remembered==='true'||remembered==='false')return remembered==='true';}catch(_){}return window.matchMedia?.('(max-width:620px), (max-height:480px)')?.matches||false;})();
// A generation owns exactly one original session; a selected tab is merely a view.
const generationOwners = new Map();
const generationFailures = new Map();
// Canonical Session verification is distinct from the generation/UI owner.
const generationReconcileStates = new Map();
const sessionComposerDrafts = new Map();
const r19ActiveProbes=new Map();
const r19GenerationChannel=typeof BroadcastChannel==='function'?new BroadcastChannel('mima-r19-generation-presence'):null;
if(r19GenerationChannel)r19GenerationChannel.onmessage=event=>{
 const data=event.data||{};
 if(data.type==='presence_probe'){
  const owner=generationOwners.get(data.sessionId);
  if(owner?.generationId===data.generationId&&owner?.generationAttempt===data.attempt&&owner.traceId){
   r19GenerationChannel.postMessage({type:'presence_ack',nonce:data.nonce,sessionId:data.sessionId,
    generationId:data.generationId,attempt:data.attempt,ownerId:owner.traceId});
  }
 }else if(data.type==='presence_ack'){
  const probe=r19ActiveProbes.get(data.nonce);
  if(probe&&data.sessionId===probe.sessionId&&data.generationId===probe.generationId&&data.attempt===probe.attempt){
   probe.responses.push(data.ownerId);
  }
 }
};
async function r19ProbeOtherWindow(identity,ownerId){
 if(!r19GenerationChannel||!ownerId)return false;
 const nonce=newGenerationTraceId(),probe={...identity,responses:[]};r19ActiveProbes.set(nonce,probe);
 try{r19GenerationChannel.postMessage({type:'presence_probe',nonce,...identity});
  // Lack of an ACK never proves an upstream request is dead; we only display verified positive evidence.
  await new Promise(resolve=>setTimeout(resolve,350));
  return probe.responses.includes(ownerId);
 }finally{r19ActiveProbes.delete(nonce);}
}
const R19_LAST_SESSION='mima-r19-last-session-v1',R19_DRAFT_PREFIX='mima-r19-unsent-v1:',R19_POSITION_PREFIX='mima-r19-reader-v1:';
let r19DraftTimer=null,r19ScrollTimer=null;
let r19ReadingRestore=null;
const r19DraftReadBlocked=new Set();
let r19LastUnknown=null;
const r19DraftStatus=(message,state='',sessionId=currentSessionId)=>{
 const el=qs('r19-draft-status');if(!el||sessionId!==currentSessionId)return;
 if(el.textContent!==message)el.textContent=message;
 if(state){if(el.dataset.saveState!==state)el.dataset.saveState=state;}
 else if(el.dataset.saveState)delete el.dataset.saveState;
};
let requestTokenTimer=null,requestTokenEpoch=0,requestTokenController=null,requestTokenKey=null,requestTokenReadyKey=null;
function scheduleRequestTokenEstimate(){
 const el=qs('r33-token-estimate');
 if(!el)return;
 const key=JSON.stringify([currentSessionId,sessionNavigationEpoch,qs('story-input')?.value||'',qs('director-note')?.value||'',MimaStandalone.getPromptInputRevision(currentSessionId),MimaStandalone.getApiConfig()]);
 if(!document.hidden&&!currentGenerationOwner()&&key===requestTokenKey&&(requestTokenTimer||requestTokenController||requestTokenReadyKey===key))return;
 const epoch=++requestTokenEpoch;requestTokenKey=key;requestTokenReadyKey=null;
 clearTimeout(requestTokenTimer);requestTokenTimer=null;
 requestTokenController?.abort();requestTokenController=null;
 delete el.dataset.tokens;
 if(!currentSessionId||!currentSessionData){el.textContent='';return;}
 if(document.hidden||currentGenerationOwner()){el.textContent='输入估算待更新';return;}
 el.textContent='正在估算输入…';
 // Coalesce typing and settings updates; the preview owns a separate abort
 // signal and never takes the generation lock or calls a model.
 requestTokenTimer=setTimeout(async()=>{
   requestTokenTimer=null;const id=currentSessionId,draft=qs('story-input')?.value||'',directorNote=qs('director-note')?.value||'';
   const controller=new AbortController();requestTokenController=controller;
   const fresh=()=>epoch===requestTokenEpoch&&key===requestTokenKey&&id===currentSessionId&&!document.hidden&&!currentGenerationOwner()&&el===qs('r33-token-estimate')&&draft===(qs('story-input')?.value||'')&&directorNote===(qs('director-note')?.value||'');
   try{
     const res=await fetchStory(`/sessions/${encodeURIComponent(id)}/token-estimate`,'POST',{draft,directorNote},false,null,controller.signal);
     if(!fresh()||controller.signal.aborted)return;
     const count=res.data?.inputTokens;
     if(res.success&&Number.isSafeInteger(count)&&count>=0){requestTokenReadyKey=key;const p=res.data.contextPlan;el.textContent=p?`输入约 ${count.toLocaleString()} / ${p.budget.usable?.toLocaleString()||'未知'} tokens${p.blockedReason?' · 无法整理':p.segments.length?' · 待整理':p.estimatedInputTokens<count?' · 已有摘要可用':''}`:`本次输入约 ${count.toLocaleString()} tokens`;el.dataset.tokens=String(count);el.title='普通新发送的完整输入估算，包含预设、Persona、世界书、已启用记忆、历史和草稿。按字符数 ÷ 2.5 加每条消息 8 tokens 粗估；不含尚未生成的输出，实际分词与计费以服务商为准。';}
     else{el.textContent='输入暂无法估算';el.title=res.msg||'完整请求预览未完成，未发送模型请求。';}
   }catch(error){if(fresh()&&!controller.signal.aborted){el.textContent='输入暂无法估算';el.title=error.message;}}
   finally{if(requestTokenController===controller)requestTokenController=null;}
 },400);
}
function r19PersistDraft(id,immediate=true){
 if(!id||r19DraftReadBlocked.has(id))return;
 if(r19DraftTimer){clearTimeout(r19DraftTimer);r19DraftTimer=null;}
 const draft=sessionComposerDrafts.get(id);
 if(!draft)return;
 if(!immediate){r19DraftStatus('草稿待保存','pending',id);r19DraftTimer=setTimeout(()=>r19PersistDraft(id,true),120);return;}
 try{localStorage.setItem(R19_DRAFT_PREFIX+id,JSON.stringify({version:1,text:draft.text,director:draft.director,updatedAt:Date.now()}));r19DraftStatus('草稿已保存','saved',id);}
 catch(err){r19DraftStatus('草稿保存失败','error',id);console.error('草稿持久化失败；没有更改剧情',{sessionId:id,stage:'draft_save',error:err});}
 if(id===currentSessionId)scheduleRequestTokenEstimate();
}
function r19ComposerInput(){if(!currentSessionId||r19DraftReadBlocked.has(currentSessionId))return;const text=qs('story-input')?.value||'',director=qs('director-note')?.value||'';
 sessionComposerDrafts.set(currentSessionId,{text,director});r19PersistDraft(currentSessionId,false);scheduleRequestTokenEstimate();}
function r19SavedDraft(id){
 if(sessionComposerDrafts.has(id)&&!r19DraftReadBlocked.has(id))return sessionComposerDrafts.get(id);
 try{const raw=localStorage.getItem(R19_DRAFT_PREFIX+id);if(!raw){r19DraftReadBlocked.delete(id);return {text:'',director:''};}
  const parsed=JSON.parse(raw);if(parsed?.version!==1||typeof parsed.text!=='string'||typeof parsed.director!=='string')throw new Error('E_UI_DRAFT_INVALID');
  r19DraftReadBlocked.delete(id);return {text:parsed.text,director:parsed.director};
 }catch(e){r19DraftReadBlocked.add(id);r19DraftStatus('草稿读取失败','error',id);console.error('草稿读取失败；保留已有剧情，不写空草稿',{sessionId:id,error:e});return null;}
}
function r19PersistReading(id=currentSessionId){
 if(!id||id!==currentSessionId)return;
 const restore=r19ReadingRestore;
 if(restore?.id===id&&(restore.node||restore.intent===r19StoryUserInteractionEpoch))return;
 // Reading is blocked by the editor overlay. During an iOS app switch, do
 // not force layout/hit-testing of the entire themed chat behind that editor.
 // The last committed reading anchor remains intact until normal reading resumes.
 if(qs('editor-modal')?.classList.contains('hidden')===false)return;
 const box=qs('story-chat-box'),anchor=r19CaptureReadingAnchor(box);
 if(!anchor||!anchor.id||!arr(currentSessionData?.messages).some(m=>m.id===anchor.id))return;
 if(restore?.id===id){
  const row=r19ReaderMessage(box,anchor.id);
  if(row?.dataset.mimaDisplayRegex==='pending'||!row?.querySelector(':scope > .msg-content'))return;
 }
 try{localStorage.setItem(R19_POSITION_PREFIX+id,JSON.stringify({version:1,messageId:anchor.id,offset:anchor.offset,scrollTop:anchor.scrollTop,updatedAt:Date.now()}));}
 catch(e){console.error('阅读锚点偏好写入失败；不会修改剧情',{sessionId:id,error:e});}
 if(restore?.id===id)r19ReadingRestore=null;
}
function r19SavedReading(id,data){
 try{const raw=localStorage.getItem(R19_POSITION_PREFIX+id);if(!raw)return null;
  const value=JSON.parse(raw);return value.version===1&&typeof value.messageId==='string'&&arr(data?.messages).some(m=>m.id===value.messageId)&&Number.isFinite(value.offset)?value:null;
 }catch(e){console.error('阅读锚点读取失败',{sessionId:id,error:e});return null;}
}
function r19Lifecycle(kind,extra={}){
 try{const entry={kind,at:Date.now(),build:'r19-20261028-b8-css-memory-repair',sessionId:currentSessionId,
  generationId:generationOwners.get(currentSessionId)?.generationId||currentSessionData?.pendingGeneration?.id||null,
  attempt:generationOwners.get(currentSessionId)?.generationAttempt||currentSessionData?.pendingGeneration?.attempt||null,
  persistedStage:currentSessionData?.pendingGeneration?.status||null,
  wasDiscarded:typeof document.wasDiscarded==='boolean'?document.wasDiscarded:null,
  navigationType:performance.getEntriesByType?.('navigation')?.[0]?.type||null,...extra};
  const key='mima-r19-lifecycle-v1',saved=JSON.parse(localStorage.getItem(key)||'[]');
  localStorage.setItem(key,JSON.stringify([...(Array.isArray(saved)?saved:[]).slice(-23),entry]));
 }catch(e){console.error('页面生命周期诊断写入失败；不影响剧情',{stage:kind,error:e});}
}
window.addEventListener('pagehide',event=>{preserveComposerDraft();r19PersistReading();r19Lifecycle('pagehide',{persisted:!!event.persisted});});
window.addEventListener('pageshow',event=>{r19Lifecycle('pageshow',{persisted:!!event.persisted});if(event.persisted&&currentSessionId){void reconcileCanonicalGenerationSession(currentSessionId).then(updateGenerationTaskViewerShortcut);}});
document.addEventListener('visibilitychange',()=>{qs('generation-panel')?.toggleAttribute('data-mima-receiving',!document.hidden&&generationReceivingPhases.has(currentGenerationOwner()?.lastProgress?.phase));if(document.hidden){preserveComposerDraft();r19PersistReading();}r19Lifecycle('visibilitychange',{hidden:document.hidden});scheduleRequestTokenEstimate();if(!document.hidden)queueMicrotask(maybeShowMimaReleaseNotice);});
window.addEventListener('mima:prompt-inputs-changed',()=>scheduleRequestTokenEstimate());
window.addEventListener('focus',()=>{requestTokenReadyKey=null;scheduleRequestTokenEstimate();});

let generationSerial = 0;


const TEMP_KEY = 'MIMAMAO_TAVERN_TEMP';
const LEGACY_FONT_URL_KEY = 'storyFontUrl';
const LEGACY_FONT_FAMILY_KEY = 'storyFontFamily';
const STORY_TYPO_KEY = 'MIMAMAO_TAVERN_STORY_TYPO_V1';
const MIMA_UI_DENSITY_KEY = 'MIMATAVERN_UI_DENSITY_V1';
const MIMA_DISPLAY_DENSITY_KEY='MIMATAVERN_DISPLAY_DENSITY_V2';
const MIMA_DENSITY_MIN=70,MIMA_DENSITY_MAX=150,MIMA_DENSITY_DEFAULT=100;
let mimaDensityOverride=null,mimaDensityPreview=null;
let r19ComposerResizeFrame=0;
const isMimaDisplayDensity=n=>Number.isFinite(n)&&n>=MIMA_DENSITY_MIN&&n<=MIMA_DENSITY_MAX;
function getMimaDisplayDensity(){
 if(mimaDensityPreview)return mimaDensityPreview.value;
 if(mimaDensityOverride!==null)return mimaDensityOverride;
 try{const v=localStorage.getItem(MIMA_DISPLAY_DENSITY_KEY),n=Number(v);if(v!==null&&isMimaDisplayDensity(n))return n;
  const old=localStorage.getItem(MIMA_UI_DENSITY_KEY),legacy=old===null?80:Number(old);return [70,80,90,100,110].includes(legacy)?legacy/0.8:MIMA_DENSITY_DEFAULT;
 }catch(_){return MIMA_DENSITY_DEFAULT;}
}
// Legacy persisted percentages keep their original physical size. Component
// density itself now uses a 100% scale; theme coordinates are adapted separately.
function getMimaUiDensity(){return getMimaDisplayDensity()*0.8;}
function mimaDensityText(n){return `${Number(n.toFixed(2))}%`;}
function syncMimaDensityControl(n){
 const picker=qs('mima-ui-density');if(!picker)return;
 const step=Number.isInteger(n)?'1':'any';
 if(picker.step!==step)picker.step=step;
 if(picker.value!==String(n))picker.value=String(n);const valueText=mimaDensityText(n);if(picker.getAttribute('aria-valuetext')!==valueText)picker.setAttribute('aria-valuetext',valueText);
 const output=qs('mima-ui-density-value');if(output.value!==valueText)output.value=valueText;
 for(const button of picker.closest('.mima-density-settings').querySelectorAll('[data-density-preset]')){
  const pressed=String(n===Number(button.dataset.densityPreset));if(button.getAttribute('aria-pressed')!==pressed)button.setAttribute('aria-pressed',pressed);}
}
function applyMimaUiDensity({reload=false,resizeComposer=true}={}){
 if(reload){stopMimaDensityPreview();mimaDensityOverride=null;}
 const n=getMimaDisplayDensity();MimaUiDensity.set(n,{resizeComposer});
 syncMimaDensityControl(n);
}
function mimaDensityReadingPosition(){
 const box=qs('story-chat-box');if(!currentSessionId||!box?.clientHeight)return null;
 const atEnd=box.scrollHeight-box.clientHeight-box.scrollTop<=2;
 return {box,sessionId:currentSessionId,navEpoch:sessionNavigationEpoch,userIntent:r19StoryUserInteractionEpoch,atEnd,anchor:atEnd?null:r19CaptureImmersiveAnchor(box)};
}
function paintMimaDensity(position){
 const value=getMimaDisplayDensity();let changed=false;
 const apply=()=>{
  if(getMimaDisplayDensity()!==value)return;
  if(document.documentElement.dataset.mimaDisplayDensity===String(value)){syncMimaDensityControl(value);return;}
  applyMimaUiDensity({resizeComposer:false});changed=true;
 };
 const restore=()=>{
  if(!changed||!position||position.sessionId!==currentSessionId||position.navEpoch!==sessionNavigationEpoch||position.userIntent!==r19StoryUserInteractionEpoch)return;
  if(position.atEnd)window.MimaScrollState.bottom(position.box,'densityRestore');
  else if(position.anchor)r19RestoreImmersiveAnchor(position.box,position.anchor);
 };
 const fitComposer=()=>changed?prepareComposerResize():null;
 if(window.MimaThemeCanvas?.queuePresentation)MimaThemeCanvas.queuePresentation('density',apply,restore,fitComposer);
 else{apply();fitComposer()?.();restore();}
}
function previewMimaDisplayDensity(raw){
 const input=Number(raw);if(!isMimaDisplayDensity(input)||input===getMimaDisplayDensity())return;
 // Legacy half steps stay exact until the first user adjustment.
 const value=Math.round(input);
 if(!mimaDensityPreview)mimaDensityPreview={value,position:mimaDensityReadingPosition()};
 mimaDensityPreview.value=value;
 syncMimaDensityControl(value);
 paintMimaDensity(mimaDensityPreview.position);
}
function stopMimaDensityPreview(){
 const previous=mimaDensityPreview;
 mimaDensityPreview=null;
 return previous;
}
function cancelMimaDensityPreview(){
 const previous=stopMimaDensityPreview();
 if(previous)paintMimaDensity(previous.position);
}
function changeMimaDisplayDensity(raw){
 const n=Number(raw);if(!isMimaDisplayDensity(n))return;
 const preview=stopMimaDensityPreview();
 const position=preview?preview.position:document.documentElement.dataset.mimaDisplayDensity===String(n)?null:mimaDensityReadingPosition();
 mimaDensityOverride=n;
 try{localStorage.setItem(MIMA_DISPLAY_DENSITY_KEY,String(n));}catch(error){toast('显示比例本次已生效，保存失败：'+error.message);}
 paintMimaDensity(position);
}
function changeMimaUiDensity(raw){const n=Number(raw);if([70,80,90,100,110].includes(n))changeMimaDisplayDensity(n/0.8);}
function mimaDensityControlMarkup(){
 const value=getMimaDisplayDensity();
 const presets=[80,100,120,125].map(n=>`<button class="ghost-btn" type="button" data-density-preset="${n}" aria-pressed="${value===n}"${n===125?' title="旧版原尺寸"':''} onclick="changeMimaDisplayDensity(${n})">${n}%</button>`).join('');
 return `<section class="settings-section mima-appearance-display mima-density-settings">
  <div class="mima-density-heading"><h3><label for="mima-ui-density">界面显示大小</label></h3><output id="mima-ui-density-value" class="value-pill" for="mima-ui-density" aria-live="off">${mimaDensityText(value)}</output></div>
  <input id="mima-ui-density" class="mima-density-slider" type="range" min="${MIMA_DENSITY_MIN}" max="${MIMA_DENSITY_MAX}" step="${Number.isInteger(value)?'1':'any'}" value="${value}" aria-valuetext="${mimaDensityText(value)}" oninput="previewMimaDisplayDensity(this.value)" onchange="changeMimaDisplayDensity(this.value)" onpointercancel="cancelMimaDensityPreview()" onblur="cancelMimaDensityPreview()">
  <div class="mima-density-endpoints" aria-hidden="true"><span>${MIMA_DENSITY_MIN}%</span><span>${MIMA_DENSITY_MAX}%</span></div>
  <div class="mima-density-actions">${presets}<button class="ghost-btn" type="button" onclick="changeMimaDisplayDensity(${MIMA_DENSITY_DEFAULT})">恢复默认</button></div>
 </section>`;
}
applyMimaUiDensity();

const DEFAULT_STORY_TYPO = Object.freeze({ fontSize:16, lineHeight:1.78, paragraphGap:1.05, letterSpacing:0, firstLineIndent:0 });

function clampNumber(value,min,max,fallback){const n=Number(value);return Number.isFinite(n)?Math.max(min,Math.min(max,n)):fallback}
function getStoryTypography(){
    try{
        const raw=JSON.parse(localStorage.getItem(STORY_TYPO_KEY)||'{}');
        return {
            fontSize:clampNumber(raw.fontSize,12,26,DEFAULT_STORY_TYPO.fontSize),
            lineHeight:clampNumber(raw.lineHeight,1.2,2.6,DEFAULT_STORY_TYPO.lineHeight),
            paragraphGap:clampNumber(raw.paragraphGap,0,3,DEFAULT_STORY_TYPO.paragraphGap),
            letterSpacing:clampNumber(raw.letterSpacing,-0.04,0.18,DEFAULT_STORY_TYPO.letterSpacing),
            firstLineIndent:clampNumber(raw.firstLineIndent,0,4,DEFAULT_STORY_TYPO.firstLineIndent)
        };
    }catch(_){return {...DEFAULT_STORY_TYPO}}
}
function applyStoryTypography(cfg=getStoryTypography()){
    const root=document.documentElement;
    root.style.setProperty('--story-font-size',`${cfg.fontSize}px`);
    root.style.setProperty('--story-line-height',String(cfg.lineHeight));
    root.style.setProperty('--story-paragraph-gap',`${cfg.paragraphGap}em`);
    root.style.setProperty('--story-letter-spacing',`${cfg.letterSpacing}em`);
    root.style.setProperty('--story-first-line-indent',`${cfg.firstLineIndent}em`);
    window.MimaReadingPaper?.layoutChanged();
}
function storyTypoDisplay(key,value){const n=Number(value);if(key==='fontSize')return `${n.toFixed(n%1?1:0)}px`;if(key==='lineHeight')return n.toFixed(2);return `${n.toFixed(key==='letterSpacing'?3:2)}em`}
function syncStoryTypographyControls(cfg=getStoryTypography()){
    for(const key of Object.keys(DEFAULT_STORY_TYPO)){
        const range=qs(`typo-${key}-range`),num=qs(`typo-${key}-number`),pill=qs(`typo-${key}-value`);
        if(range)range.value=cfg[key];if(num)num.value=cfg[key];if(pill)pill.textContent=storyTypoDisplay(key,cfg[key]);
    }
}
function updateStoryTypography(key,value){
    if(!Object.prototype.hasOwnProperty.call(DEFAULT_STORY_TYPO,key))return;
    const cfg=getStoryTypography(),limits={fontSize:[12,26],lineHeight:[1.2,2.6],paragraphGap:[0,3],letterSpacing:[-.04,.18],firstLineIndent:[0,4]};
    cfg[key]=clampNumber(value,limits[key][0],limits[key][1],DEFAULT_STORY_TYPO[key]);
    localStorage.setItem(STORY_TYPO_KEY,JSON.stringify(cfg));applyStoryTypography(cfg);syncStoryTypographyControls(cfg);
}
function resetStoryTypography(){localStorage.removeItem(STORY_TYPO_KEY);applyStoryTypography(DEFAULT_STORY_TYPO);syncStoryTypographyControls(DEFAULT_STORY_TYPO);toast('剧情正文排版已恢复默认')}

function qs(id) { return document.getElementById(id); }
function qsa(sel, root=document) { return [...root.querySelectorAll(sel)]; }
function escapeHtml(s) { return String(s ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[ch])); }
function arr(v) { return Array.isArray(v) ? v : []; }
function lines(text) { return String(text || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean); }
function csv(text) { return String(text || '').split(/[,，\n]/).map(x => x.trim()).filter(Boolean); }
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function cleanCorruptText(text) {
    let out = String(text ?? '');
    try { out = out.normalize('NFC'); } catch (_) {}
    return out.replace(/\uFFFD+/g,'').replace(/(?:ï¿½)+/g,'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,'').trim();
}
function goPhone() { if(!window.MimaPhoneShell)return toast('小手机模块未加载，无法进入。'); void window.MimaPhoneShell.open().catch(e=>{console.error('小手机进入失败',e);toast('手机存储或资源不可用：'+e.message);}); }

async function fetchStory(endpoint, method='GET', body=null, useAbort=false, progress=null, signalOverride=null) {
    // Chat and background memory summaries have distinct cancellation ownership.
    const controller = useAbort ? new AbortController() : null;
    if (controller) {
        if (activeRequest) activeRequest.abort();
        activeRequest = controller;
    }
    try {
        return await MimaStandalone.handle(endpoint, method, body, controller?.signal || signalOverride, progress);
    } catch (err) {
        if (err?.name === 'AbortError') return { success:false, aborted:true, code:'E_ABORTED', msg:'操作已停止' };
        const info=describeApiError(err);
        return { success:false, msg:info.message, code:info.code, status:info.status, hint:info.hint, details:info.details };
    } finally {
        if(controller && activeRequest===controller) activeRequest=null;
    }
}

function currentGenerationOwner(){return generationOwners.get(currentSessionId)||null;}
function ownsVisibleGeneration(owner){return !!owner && generationOwners.get(owner.sessionId)===owner && currentSessionId===owner.sessionId;}
function preserveComposerDraft(id=currentSessionId){
    if(!id)return;
    const input=qs('story-input'),director=qs('director-note');
    sessionComposerDrafts.set(id,{text:input?.value||'',director:director?.value||''});r19PersistDraft(id,true);
}
function restoreComposerDraft(id){
    // A session change cannot leave a second editor bound to the old draft.
    if(mimaExpandedComposerSessionId!==null&&mimaExpandedComposerSessionId!==id)mimaCloseExpandedComposer(false);
    if(id==null){
        if(qs('story-input'))qs('story-input').value='';
        if(qs('director-note'))qs('director-note').value='';
        autoResizeInput();toggleUIState(false);return;
    }
    const draft=r19SavedDraft(id);if(!draft){
        // Never carry prior session's text into an unverified draft slot.
        if(qs('story-input'))qs('story-input').value='';if(qs('director-note'))qs('director-note').value='';
        toggleUIState(false);return;
    }
    sessionComposerDrafts.set(id,draft);
    if(qs('story-input'))qs('story-input').value=draft.text;
    if(qs('director-note'))qs('director-note').value=draft.director;
    autoResizeInput();
}
function clearSubmittedDraft(owner){
    if(owner.action!=='send'||owner.inputCleared||owner.preserveComposer)return;
    owner.inputCleared=true;
    const saved=sessionComposerDrafts.get(owner.sessionId);
    if(saved?.text===owner.text){sessionComposerDrafts.set(owner.sessionId,{...saved,text:''});r19PersistDraft(owner.sessionId,true);}
    if(currentSessionId===owner.sessionId){
        const el=qs('story-input');
        if(el?.value===owner.text){el.value='';autoResizeInput();}
    }
}
function restoreGenerationView(){cancelGenerationHudPaint();dismissGenerationPanel();
    const owner=currentGenerationOwner();
    clearLiveStream();
    // A previously displayed error belongs only to the original session.
    lastGenerationFailure=generationFailures.get(currentSessionId)||null;
    r19LastUnknown=null;toggleUnknownGenerationActions(false);qs('generation-recovery-draft')?.classList.add('hidden');qs('generation-copy-draft')?.classList.add('hidden');
    hideFailedStreamControls();
    const durablePending=currentSessionData?.pendingGeneration;
    // Past failures belong in the task viewer, not a blocking error HUD
    // recreated every time a story is opened after refresh.
    updateGenerationTaskViewerShortcut();
    currentGenerationAction=owner?.action||null;
    deferredGenerationProgress=null;
    if(owner){
        beginGenerationProgress(owner.action);
        if(owner.lastProgress)setGenerationProgress(owner.lastProgress);
        if(owner.action==='send'&&!owner.userSaved&&!arr(currentSessionData?.messages).some(m=>m.content===owner.text&&m.role==='user'))renderPendingUserMessage(owner.text);
        if(owner.streamText||owner.thinkingProgress){const st=ensureLiveStreamBubble(owner);if(st){
          if(owner.thinkingProgress&&MimaStandalone.getApiConfig()?.showThinking!==false){
            st.thinkingNode=document.createElement('details');st.thinkingNode.className='mima-thinking-panel';
            const head=document.createElement('summary');head.textContent='🧠 模型 Thinking（接收中）';
            const body=document.createElement('div');body.className='mima-thinking-body';body.textContent=owner.thinkingProgress;
            st.thinkingNode.append(head,body);st.node.insertBefore(st.thinkingNode,st.contentNode);
          }
          if(owner.streamText){st.targetText=liveProtocolSource(owner);st.displayText=st.targetText;renderLiveStreamText();}
        }}
    }else if(lastGenerationFailure && generationFailures.has(currentSessionId)){showGenerationError(lastGenerationFailure,lastGenerationFailure.action,true);}
    const degraded=generationReconcileStates.get(currentSessionId);
    if(degraded?.status==='degraded'){
        const panel=qs('generation-panel'),label=qs('generation-label'),detail=qs('generation-detail');
        panel?.classList.remove('hidden');panel?.classList.add('error');
        if(label)label.textContent='剧情版本尚未核对 · 已暂停重说';
        if(detail)detail.textContent=`${degraded.message||'原剧情读取失败'}\n点击「重新核对剧情」即可重试读取，不会自动花费模型额度。`;
    }
    toggleUIState(generationOwners.size>0);
}
function openDrawer(){
    syncDrawerColorMode();
    const drawer=qs('session-drawer');
    if(!drawer.classList.contains('open'))drawer.scrollTop=0;
    drawer.classList.add('open');
    qs('drawer-scrim').classList.remove('hidden');
    refreshSessionOrganization().catch(e=>toast('归档目录刷新失败：'+e.message));
}
function closeDrawer(){closeSessionActionMenu();qs('session-drawer').classList.remove('open');qs('drawer-scrim').classList.add('hidden')}
function isSettingsOpen(){const modal=qs('settings-modal');return !!modal&&!modal.classList.contains('hidden')}
const settingsMotionTargets=new Set();
let settingsMotionPending=false;
function markSettingsMotion(node){
 if(!node?.matches?.('.app-shell *,#mima-keyboard-theme-underlay *')||settingsMotionTargets.has(node))return;
 node.setAttribute('data-mima-settings-motion','');settingsMotionTargets.add(node);
}
function syncSettingsMotion(){
 if(!settingsMotionPending)return;
 settingsMotionPending=false;
 if(!document.documentElement.classList.contains('mima-settings-paint-guard'))return;
 // Query the final covered DOM, in the same presentation as the settings
 // controls. Querying before opening the panel forces an extra layout of
 // the previous palette; delayed and paused CSS animations are still found.
 const animations=document.getAnimations?.()||
  [...document.querySelectorAll('body>.app-shell,#mima-keyboard-theme-underlay')].flatMap(node=>node.getAnimations({subtree:true}));
 for(const animation of animations){
  if(typeof animation.animationName!=='string')continue;
  const target=animation.effect?.target;
  markSettingsMotion(target?.nodeType===1?target:target?.element);
 }
}
window.MimaSettingsMotion={pending:()=>settingsMotionPending,sync:syncSettingsMotion};
function setSettingsPaintGuard(open){
 const root=document.documentElement,guard='mima-settings-paint-guard';
 if(open===root.classList.contains(guard))return;
 if(!Element.prototype.getAnimations){
  for(const node of document.querySelectorAll('body>.app-shell,#mima-keyboard-theme-underlay'))
   node.toggleAttribute('data-mima-settings-motion-fallback',open);
 }
 root.classList.toggle(guard,open);
 if(open&&Element.prototype.getAnimations){
  settingsMotionPending=true;
  if(window.MimaThemeCanvas?.requestSync)window.MimaThemeCanvas.requestSync();else syncSettingsMotion();
 }else if(!open){
  settingsMotionPending=false;
  for(const target of settingsMotionTargets)target.removeAttribute('data-mima-settings-motion');
  settingsMotionTargets.clear();
 }
}
document.addEventListener('animationstart',event=>{
 if(document.documentElement.classList.contains('mima-settings-paint-guard'))markSettingsMotion(event.target);
});
function openSettings(tab='roles'){
 captureSettingsDraft(true);
 // Opening a second settings entry point must not discard a draft already
 // being edited in the template pane (including direct navigation links).
 if(isSettingsOpen()&&settingsTab==='templates'&&tab!=='templates'){
   if(templateSaveBusy||templateMutationBusy){toast('模板正在提交，避免产生重复保存，请查看保存回执');return false;}
   if(templateEditorDirty&&!confirm('模板有尚未保存的修改，确定离开并放弃吗？'))return false;
 }
 r19Lifecycle('settings_open',{tab,visibility:document.visibilityState});
 // Install the guard and overlay together; the shared paint transaction
 // enumerates covered animations after the panel DOM has been assembled.
 setSettingsPaintGuard(true);
 if(qs('session-drawer')?.classList.contains('open'))closeDrawer();
 else closeSessionActionMenu();
 window.MimaR6Nav?.close?.();
 settingsNavigationTouched=true;settingsTab=tab;
 qs('settings-modal').classList.remove('hidden');
 try{return Promise.resolve(renderSettings()).then(ok=>{if(ok!==false)r19Lifecycle('settings_rendered',{tab});return ok;});}
 catch(error){r19Lifecycle('settings_render_error',{tab,name:error?.name||'Error',message:String(error?.message||error).slice(0,250)});console.error('设置面板渲染失败，保留当前页面和剧情',error);toast('设置显示失败：'+(error?.message||String(error)));}
}
function closeSettings(){captureSettingsDraft(true);mimaSettingsDraftView=null;if(settingsTab==='templates'&&(templateSaveBusy||templateMutationBusy))return toast('模板正在提交，请查看保存回执');if(settingsTab==='templates'&&templateEditorDirty&&!confirm('设置模板有尚未保存的修改，确定关闭并放弃吗？'))return;stopUrlFontPreview();stopVisibleFontPreviews();window.MimaFontBackup?.releaseInactive?.();templateEditorDirty=false;settingsNavigationTouched=true;++settingsRenderEpoch;qs('diag-list')?.replaceChildren();qs('prompt-inspector')?.replaceChildren();qs('settings-modal').classList.add('hidden');setSettingsPaintGuard(false);++fontPreviewEpoch;MimaFontManager.cancelPreview?.();if(deferredGenerationProgress){if(ownsVisibleGeneration(deferredGenerationProgress.owner))setGenerationProgress(deferredGenerationProgress.payload);deferredGenerationProgress=null}if(liveStreamState){liveStreamState.visualPaused=false;pumpLiveStream();}queueMicrotask(maybeShowMimaReleaseNotice);}
function switchSettingsTab(tab){
 captureSettingsDraft(true);
 if(settingsTab==='templates'&&(templateSaveBusy||templateMutationBusy))return toast('模板正在提交，请查看保存回执');
 // Clicking the active tab is not permission to destroy its unsaved form.
 if(tab===settingsTab&&settingsTab==='templates'&&templateEditorDirty)return;
 if(tab!==settingsTab&&settingsTab==='templates'&&templateEditorDirty&&!confirm('模板修改尚未保存，确定离开并放弃吗？'))return;
 if(tab!=='appearance'){stopUrlFontPreview();stopVisibleFontPreviews();++fontPreviewEpoch;MimaFontManager.cancelPreview?.();window.MimaFontBackup?.releaseInactive?.();}templateEditorDirty=false;settingsNavigationTouched=true;settingsTab=tab;renderSettings()}
function maybeOpenInitialApiSettings(){
    // This delayed first-run invitation must never override a user's tab selection.
    if(settingsNavigationTouched||isSettingsOpen()||!currentSessionData||MimaStandalone.getApiConfig().apiBase)return false;
    openSettings('api');return true;
}
function settingsRenderIsCurrent(tab,epoch,box){return settingsTab===tab&&epoch===settingsRenderEpoch&&isSettingsOpen()&&box===qs('settings-content')}

function syncAppearancePreviewMode(on){
    const panel=qs('settings-modal')?.querySelector('.settings-panel');
    if(!panel)return;
    let stage=qs('appearance-preview-stage');
    if(on){
        panel.classList.add('appearance-preview-mode');
        if(!stage){
            stage=document.createElement('section');
            stage.id='appearance-preview-stage';
            stage.className='appearance-preview-stage'+(appearancePreviewCollapsed?' is-collapsed':'');
            panel.insertBefore(stage,qs('settings-content'));
        }
        renderAppearancePreview();
    }else{
        panel.classList.remove('appearance-preview-mode');
        if(stage){stage.remove();++fontPreviewEpoch;MimaFontManager.cancelPreview?.();}
    }
}
function rootHeightForPreview(){return window.visualViewport?.height||window.innerHeight}
function toggleAppearancePreview(){appearancePreviewCollapsed=!appearancePreviewCollapsed;try{sessionStorage.setItem('mima-appearance-preview-collapsed-v2',String(appearancePreviewCollapsed))}catch(_){}const stage=qs('appearance-preview-stage');if(stage){stage.classList.toggle('is-collapsed',appearancePreviewCollapsed);renderAppearancePreview();}}
function mimaExpandAppearancePreview(){
    if(appearancePreviewCollapsed)toggleAppearancePreview();
    const stage=qs('appearance-preview-stage');if(stage)stage.scrollIntoView({block:'nearest',behavior:window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches?'instant':'smooth'});
}
function setAppearancePreviewSurface(surface){appearancePreviewSurface=['chat','novel','assistant'].includes(surface)?surface:'chat';renderAppearancePreview()}
function renderAppearancePreview(){
    const stage=qs('appearance-preview-stage');if(!stage)return;
    stage.dataset.surface=appearancePreviewSurface;
    const safeOn=currentSessionData?.renderMode==='safe_html';
    const toggle=`<button class="appearance-preview-toggle" type="button" onclick="toggleAppearancePreview()" aria-controls="appearance-preview-tabs" aria-expanded="${!appearancePreviewCollapsed}"><span class="appearance-preview-toggle-heading">◉ 实时排版预览</span><span class="appearance-preview-toggle-action">${appearancePreviewCollapsed?'展开 ▼':'收起 ▲'}</span></button>`;
    if(appearancePreviewCollapsed){stage.innerHTML=toggle;return;}
    const tabs=`<div id="appearance-preview-tabs" class="appearance-preview-tabs"><button class="${appearancePreviewSurface==='chat'?'active':''}" onclick="setAppearancePreviewSurface('chat')">聊天</button><button class="${appearancePreviewSurface==='novel'?'active':''}" onclick="setAppearancePreviewSurface('novel')">小说</button><button class="${appearancePreviewSurface==='assistant'?'active':''}" onclick="setAppearancePreviewSurface('assistant')">助手</button></div>`;
    if(appearancePreviewSurface==='novel'){stage.innerHTML=toggle+tabs+`<div class="appearance-preview-novel"><div class="eyebrow">NOVEL STUDIO PREVIEW</div><h2>第十二章　午夜钟声</h2><p>雨声落在窗沿上，纸页在灯下泛着柔和的灰。她没有立刻拆开那封信，只把它压在掌心。</p><p>第二段用来确认段距、行高和首行缩进。长篇阅读的舒适度比炫目的特效更重要。</p><div class="novel-memory-card"><h4>剧情档案</h4><p>红色信封的来源仍未揭示；钟楼线正在推进。</p></div><div class="novel-director-box"><label>续写要求</label><div class="field">暂时不要揭露寄信人身份。</div></div><section class="novel-draft"><strong>AI CONTINUATION · Draft</strong><p>新的正文草稿会显示在这里。</p></section><span class="preview-demo-only" aria-label="示范按钮，不可操作">✒ 续写 · 预览示范</span></div>`;return}
    if(appearancePreviewSurface==='assistant'){stage.innerHTML=toggle+tabs+`<div class="appearance-preview-assistant"><div class="eyebrow">ASSISTANT STUDIO PREVIEW</div><div class="assistant-chat-text">你：帮我做一个水墨屏风格的 Novel CSS。</div><div class="assistant-chat-text">CSS 美化助手：会使用稳定的 Novel selector 与 reader token。</div></div>`;return}
    stage.innerHTML=toggle+tabs+`<div class="appearance-preview-head"><div><span class="eyebrow">LIVE PREVIEW（实时预览）</span><strong>正文排版实验室</strong></div><div class="appearance-preview-badges"><span class="tag">不会写入剧情</span><span class="tag ${safeOn?'preview-safe-on':'preview-safe-off'}">Safe HTML ${safeOn?'ON':'OFF'}</span></div></div>
    <div class="appearance-preview-scroll"><div class="typography-preview-page">
      <article class="message assistant-msg typography-preview-message"><div class="msg-header">Character（示范角色） · 默认示范文本</div><div class="msg-content tavern-story-content${safeOn?' safe-html-content':''}">
        <div class="story-prose story-paragraph">雨声落在窗沿上，像有人用指尖轻轻敲着玻璃。她把书页压住，抬眼望向你："还没有睡吗？"</div>
        <div class="story-prose story-paragraph">这是第二段示范文字。请拖动下面的字号、行间距、段间距、字间距与首行缩进；这里会立刻跟着改变，用来观察长篇小说阅读时最真实的密度和呼吸感。</div>
        <div class="story-prose story-paragraph">第三段故意写得稍长一些：当屏幕宽度变窄时，你可以更直观地判断字距是否太松、行距是否拥挤，以及二 em 首行缩进是不是正好符合你习惯的中文小说版式。</div>
      </div></article>
      <article class="message user-msg typography-preview-user"><div class="msg-header">你 · 玩家消息预览</div><div class="msg-content tavern-story-content"><div class="story-prose story-paragraph">这是玩家自己的对话框。字号、行高、字间距、段间距、首行缩进和剧情正文字体都会与正文设置同步。</div><div class="story-prose story-paragraph">第二段用于确认多段玩家消息的排版也能实时变化。</div></div></article>
      ${safeOn?`<article class="message assistant-msg typography-preview-safe-demo"><div class="msg-header">Safe HTML（兼容测试）</div><div class="msg-content tavern-story-content safe-html-content"><p class="story-prose story-paragraph typography-preview-html-prose">这是第一段 Safe HTML 正文。它显式挂载正文排版类，因此字号、行高、字间距、段间距与首行缩进都会实时变化。</p><p class="story-prose story-paragraph typography-preview-html-prose">这是第二段 Safe HTML 正文，用来直观看出段间距和首行缩进；下面的状态栏仍保持自己的 CSS，不会被正文排版强行挤坏。</p><system class="typography-preview-statusbar"><strong>STATUS BAR</strong><span>自带 CSS 的状态栏仍保持自己的字号与布局，不会被首行缩进或段间距挤坏。</span><div class="typography-preview-status-row"><span>心情　平静</span><span>时间　23:48</span></div></system></div></article>`:`<div class="typography-preview-safe-placeholder">开启下方「允许 Safe HTML 状态栏渲染」后，这里会出现 HTML 正文 + 状态栏兼容性示范。</div>`}
    </div></div>`;
}
let editorInitialForm=null,editorInitialDraft=null,editorDraftStructureChanged=false;
function editorFormSnapshot(){
 const body=qs('editor-body');if(!body)return [];
 // Keep the original string values without JSON-escaping entire multi-MB fields.
 return [...body.querySelectorAll('input,textarea,select')].map(el=>[
  el.id||el.name||'',el.type==='checkbox'||el.type==='radio'?el.checked:el.value
 ]);
}
function editorHasUnsavedChanges(){
 if(!editorState||editorInitialForm===null)return false;
 if(editorState.type==='regex-pack')return MimaRegexEditor.hasChanges(editorState);
 if(editorState.type==='native-protocol'&&editorState.hasChanges)return editorState.hasChanges();
 const body=qs('editor-body'),controls=body?.querySelectorAll('input,textarea,select');
 if(!controls||controls.length!==editorInitialForm.length)return true;
 for(let i=0;i<controls.length;i++){
  const el=controls[i],old=editorInitialForm[i];
  if((el.id||el.name||'')!==old[0]||(el.type==='checkbox'||el.type==='radio'?el.checked:el.value)!==old[1])return true;
 }
 return editorDraftStructureChanged && editorInitialDraft!==JSON.stringify(editorState.draft??null);
}
function showEditorModal(){
 const settings=qs('settings-modal');
 if(settings&&!settings.classList.contains('hidden')){
  // The settings glass remains mounted for return, but never needs its own
  // full-screen compositing surface behind the active Persona editor.
  settings.dataset.mimaEditorObscured='1';settings.setAttribute('aria-hidden','true');
 }
 document.documentElement.classList.add('mima-editor-open');
 const modal=qs('editor-modal');modal.dataset.editorType=editorState?.type||'';modal.classList.remove('hidden');
 window.MimaNativePolish?.layout(qs('editor-body'));
}
function closeEditor(){
 const modal=qs('editor-modal');modal.querySelector('.editor-discard-confirm')?.remove();modal.classList.add('hidden');delete modal.dataset.editorType;
 document.documentElement.classList.remove('mima-editor-open');
 const settings=qs('settings-modal');
 if(settings?.dataset.mimaEditorObscured==='1'){
  delete settings.dataset.mimaEditorObscured;settings.removeAttribute('aria-hidden');
 }
 // An edited preset can contain megabytes of text. Release its hidden textarea
 // after closing instead of pinning an extra copy until the next editor opens.
 if(['preset','mask','worldbook','regex-pack','css-preset','short-protocol','custom-protocol','native-protocol'].includes(editorState?.type)){
  qs('editor-body')?.replaceChildren();
  // Release the Save button before clearing the editor owner: otherwise the
  // successful save's finally block cannot re-enable it on the next edit.
  const saveButton=qs('editor-save');if(saveButton){saveButton.disabled=false;saveButton.textContent='保存';}
 }
 if(editorState?.type==='regex-pack'){editorState.previewController?.abort();MimaRegexEditor.destroy(editorState);}
 if(['short-protocol','native-protocol'].includes(editorState?.type))editorState.previewController?.abort();
 const saveAction=qs('editor-save'),deleteAction=qs('editor-delete');if(saveAction)saveAction.onclick=null;if(deleteAction){deleteAction.onclick=null;deleteAction.textContent='删除';deleteAction.disabled=false;}
 editorState=null;editorInitialForm=null;editorInitialDraft=null;editorDraftStructureChanged=false;
}
function requestCloseEditor(reason='cancel'){
 if(editorState?.saving||editorState?.__editorSavePending||editorState?.__editorDeletePending){toast('编辑器操作还在提交，原内容仍在本页');return;}
 const modal=qs('editor-modal');if(modal.classList.contains('hidden'))return;
 if(!editorHasUnsavedChanges())return closeEditor();
 let confirmLayer=modal.querySelector('.editor-discard-confirm');
 if(confirmLayer){confirmLayer.hidden=false;return;}
 confirmLayer=document.createElement('div');confirmLayer.className='editor-discard-confirm';confirmLayer.setAttribute('role','alertdialog');confirmLayer.setAttribute('aria-label','未保存的编辑');
 confirmLayer.innerHTML='<div class="editor-discard-card"><strong>还有未保存的修改</strong><span>返回编辑可继续保留输入；放弃修改才会关闭。原角色卡或资源数据不会被覆盖。</span><div><button type="button" class="ghost-btn" data-editor-keep>继续编辑</button><button type="button" class="danger-btn" data-editor-discard>放弃修改</button></div></div>';
 confirmLayer.querySelector('[data-editor-keep]').onclick=()=>{confirmLayer.hidden=true;qs('editor-body').querySelector('input,textarea,select')?.focus({preventScroll:true});};
 confirmLayer.querySelector('[data-editor-discard]').onclick=()=>closeEditor();
 modal.querySelector('.modal-panel').style.position='relative';modal.querySelector('.modal-panel').appendChild(confirmLayer);
 confirmLayer.querySelector('[data-editor-keep]').focus({preventScroll:true});
}
window.requestCloseEditor=requestCloseEditor;
window.addEventListener('beforeunload',e=>{if(!qs('editor-modal')?.classList.contains('hidden')&&editorHasUnsavedChanges()){e.preventDefault();e.returnValue='';}});

const MIMA_DEFAULT_TITLE_KEY='mima-new-story-title-preference-v1';
function globalNewSessionTitle(){try{return String(localStorage.getItem(MIMA_DEFAULT_TITLE_KEY)||'').slice(0,120);}catch(_){return '';}}
function isValidTitlePattern(pattern){return !/[{}]/.test(String(pattern||'').replace(/\{(?:日期|时间|角色名|序号)\}/g,''));}
function saveGlobalNewSessionTitle(){
  const value=qs('new-session-global-title')?.value?.trim()||'';
  if(value.length>120)return toast('全局标题偏好最多 120 个字');
  if(!isValidTitlePattern(value))return toast('命名规则存在未知或未闭合的变量，请修改后再保存');
  try{if(value)localStorage.setItem(MIMA_DEFAULT_TITLE_KEY,value);else localStorage.removeItem(MIMA_DEFAULT_TITLE_KEY);}
  catch(e){return toast('无法保存本机标题偏好：'+e.message);}
  renderNewSessionTitleHint();toast(value?'默认标题规则已保存至本机':'已恢复旧版默认标题');
}
function localTitleFromPattern(config={},now=new Date(),sequence=1){
  const fixed=String(config.defaultSessionTitle||'').trim();
  const pattern=String(config.sessionTitlePattern||'').trim();if(!pattern)return fixed;
  const characterName='新宇宙';
  const values={'{日期}':`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`,
    '{时间}':`${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`,
    '{角色名}':characterName,'{序号}':String(sequence)};
  return pattern.replace(/\{(?:日期|时间|角色名|序号)\}/g,tag=>values[tag]).trim().slice(0,120)||fixed;
}
function suggestedAvailableTitle(config,now=new Date()){
  const pattern=String(config.sessionTitlePattern||''),used=new Set(sessions.map(s=>String(s.title||'')));
  const first=Math.max(1,sessions.length+1);
  for(let offset=0;offset<10000;offset++){
    const title=localTitleFromPattern(config,now,first+(pattern.includes('{序号}')?offset:0));
    if(!title)return '';
    if(!used.has(title))return title;
    if(!pattern.includes('{序号}')){
      const suffix=` · ${offset+2}`;
      const alternative=title.slice(0,120-suffix.length)+suffix;
      if(!used.has(alternative))return alternative;
    }
  }
  return '命名规则已占用：请手动填写标题';
}
function proposedNewSessionTitle(now=new Date()){
  const manual=qs('new-session-title')?.value?.trim()||'';
  if(manual)return {title:manual,source:'本次手动填写'};
  const template=settingTemplateCache.find(t=>t.id===qs('new-session-template')?.value);
  const fromTemplate=template?suggestedAvailableTitle(template.config||{},now):'';
  if(fromTemplate)return {title:fromTemplate,source:'当前模板命名'};
  const pattern=globalNewSessionTitle();
  if(pattern&&isValidTitlePattern(pattern)){
    const suggested=suggestedAvailableTitle({sessionTitlePattern:pattern},now);
    if(suggested)return {title:suggested,source:'本机默认命名'};
  }
  return {title:'未命名咪嘛宇宙',source:'旧版兜底'};
}
function renderNewSessionTitleHint(){const el=qs('new-session-title-hint');if(!el)return;const proposed=proposedNewSessionTitle();el.textContent=`预计标题：${proposed.title}（${proposed.source}；创建时确定日期和序号）`;}
function openNewSessionModal(){
    if(sessionCreationBusy){toast('正在创建剧情，请查看保存回执');return;}
    // A new visit begins with the configured default, but an explicit choice
    // of "不使用模板" must survive every later async library refresh.
    newSessionTemplateChoiceExplicit=false;
    newSessionTemplateMissingId='';
    newSessionTemplateChoiceVerified=false;
    qs('new-session-template').value='';
    qs('new-session-modal').classList.remove('hidden');
    qs('new-session-global-title').value=globalNewSessionTitle();
    void refreshSettingTemplateChoices();
    renderNewSessionTitleHint();
    setTimeout(()=>{if(!qs('new-session-modal').classList.contains('hidden'))qs('new-session-title').focus();},50);
}
let settingTemplateCache=[];
let newSessionTemplateChoiceExplicit=false;
let newSessionTemplateMissingId='';
let newSessionTemplateChoiceVerified=false;
function newSessionTemplateChoiceChanged(){
    newSessionTemplateChoiceExplicit=true;
    newSessionTemplateMissingId='';
    renderSettingTemplatePreview();
}
let selectedTemplateEditId=''; // independent editor, never tied to any session
let templateEditorDirty=false;
let templateSaveBusy=false;
let templateMutationBusy=false;
let templateRenderRequest=0;
let templatePreviewRequest=0;
let templateChoiceRequest=0;
let templateEditorOwner=null;
let templateReadPending=false;
let templateEditorInstance=0;
function activeTemplateEditor({allowPending=false}={}){
  const owner=templateEditorOwner;
  if(!owner||(!allowPending&&templateReadPending)||owner.root!==qs('settings-content')?.querySelector('.mima-template-editor')||!owner.root.isConnected||settingsTab!=='templates')return null;
  return owner;
}
function templateEditorRecord(){return activeTemplateEditor()?.record||null;}
function confirmDiscardTemplateDraft(){
  if(templateSaveBusy||templateMutationBusy||templateReadPending){toast('模板操作仍在进行，请查看回执');return false;}
  return !templateEditorDirty||confirm('当前模板有未保存的修改，继续会放弃这些修改。确定继续吗？');
}

async function refreshSettingTemplateChoices({afterCommittedMutation=false}={}){
    const select=qs('new-session-template');if(!select)return false;
    const request=++templateChoiceRequest;
    let res;
    try{res=await fetchStory('/setting-templates');}
    catch(error){
      if(request!==templateChoiceRequest)return false;
      newSessionTemplateChoiceVerified=false;select.disabled=true;
      toast('设置模板库读取失败，请重试打开新剧情：'+(error?.message||error));
      return false;
    }
    if(request!==templateChoiceRequest)return false;
    if(!res.success||!Array.isArray(res.data)){newSessionTemplateChoiceVerified=false;toast('设置模板库读取失败，无法确认可用模板');select.disabled=true;return false;}
    if(settingsTab==='templates'&&isSettingsOpen()&&(templateEditorDirty||templateSaveBusy||(templateMutationBusy&&!afterCommittedMutation)))return false;
    settingTemplateCache=res.data;newSessionTemplateChoiceVerified=true;select.disabled=false;
    const previous=select.value;
    select.replaceChildren(new Option('不使用模板',''));
    res.data.forEach(t=>select.add(new Option(`${t.isDefault?'★ ':''}${t.name}`,t.id)));
    if(previous&&res.data.some(x=>x.id===previous)){select.value=previous;newSessionTemplateMissingId='';}
    else if(previous&&!afterCommittedMutation){
        // A template disappearing during an async request is not permission
        // to silently create a universe with a different template or none.
        select.add(new Option('⚠ 原模板已不存在，请重新选择',previous));
        select.value=previous;
        newSessionTemplateMissingId=previous;
        newSessionTemplateChoiceExplicit=true;
    }else if(!newSessionTemplateChoiceExplicit){
        select.value=res.data.find(x=>x.isDefault)?.id||'';
        newSessionTemplateMissingId='';
    }else{
        select.value='';
        newSessionTemplateMissingId='';
    }
    renderSettingTemplatePreview();renderNewSessionTitleHint();
    return true;
}
function renderSettingTemplatePreview(){
    const tpl=settingTemplateCache.find(t=>t.id===qs('new-session-template')?.value),view=qs('new-session-template-preview');if(!view)return;
    if(!tpl){view.textContent=newSessionTemplateMissingId&&newSessionTemplateMissingId===qs('new-session-template')?.value?'所选模板已从资料库消失，请重新选择后再创建剧情。':'无模板：保留新剧情默认设置';renderNewSessionTitleHint();return;}
    const c=tpl.config||{};
    const theme=MimaStandalone.getThemeSettings?.()||{},globalId=theme.globalCssEnabled!==false?theme.globalCssPresetId:null;
    const name=id=>cssPresets.find(p=>p.id===id)?.name||`资源暂时缺失（${id}）`;
    const cssLayers=`全局皮肤：${globalId?name(globalId)+'（已启用）':'未启用'}；本剧情皮肤：${c.customCssId?name(c.customCssId)+(c.customCssEnabled===false?'（未启用）':'（已启用）'):'不挂载'}。`;
    view.textContent=`${tpl.name}：${(c.presetIds||[]).length} 个预设、${(c.worldbookIds||[]).length} 本世界书、${(c.regexPackIds||[]).length} 个正则包；${c.promptSettings&&c.contextSettingsEnabled!==false?'包含长剧情设置；':''}${c.promptSettings?.outputContract?'包含 HTML 输出合同；':''}${c.loadedUserMaskId?'包含用户面具；':''}${cssLayers}不复制角色卡、剧情消息、旧记忆或密钥；自动付费旧剧情整理不会继承授权，新剧情需单独确认开启。`;
    renderNewSessionTitleHint();
}
// Standalone template editor: a template is an independently editable resource.
// It never reads the active session and never grants paid auto-summary consent.
function mimaTemplateChecked(ids, list, group){
    const selected=new Set(Array.isArray(ids)?ids:[]);
    const available=new Set(list.map(item=>item.id));
    const missing=[...selected].filter(id=>!available.has(id));
    return `<div class="mima-template-choice-grid">${list.length?list.map(item=>`<label class="mima-template-choice"><input type="checkbox" data-template-group="${group}" value="${escapeHtml(item.id)}" ${selected.has(item.id)?'checked':''}><span>${escapeHtml(item.name||item.id)}</span></label>`).join(''):'<p class="helper">资源库暂无条目，可先在相应设置页创建。</p>'}${missing.map(id=>`<label class="mima-template-choice"><input type="checkbox" data-template-group="${group}" value="${escapeHtml(id)}" checked><span>⚠ 资源缺失：${escapeHtml(id)}（保留引用，取消勾选才移除）</span></label>`).join('')}</div>`;
}
function templateReferencedOptions(items,selected,placeholder){
    // An absent mounted resource is still meaningful saved data. Keep its ID
    // explicitly selected; only an intentional choice of "不挂载" may clear it.
    const base=optionList(items,selected,placeholder);
    return selected&&!items.some(item=>item.id===selected)
      ?base+`<option value="${escapeHtml(selected)}" selected>⚠ 资源暂时缺失：${escapeHtml(selected)}（保留引用）</option>`:base;
}
function selectedTemplateForEditor(){return templateEditorRecord();}
function templateEditorValue(value){return escapeHtml(value===undefined||value===null?'':String(value));}
async function renderSettingTemplatesTab(box,{allowDuringSave=false,commitAcknowledged=false,targetId=selectedTemplateEditId,discardConfirmed=false}={}){
    if(templateSaveBusy&&!allowDuringSave||(templateEditorDirty&&!discardConfirmed&&box.querySelector('.mima-template-editor')))return false;
    const epoch=settingsRenderEpoch,request=++templateRenderRequest;
    // Keep the current form intact until the read is verified. A failed GET
    // after a successful POST is not a failed save and must not erase its form.
    const originalEditor=box.querySelector('.mima-template-editor');
    const previousOwner=activeTemplateEditor({allowPending:true});
    const previousDirty=templateEditorDirty;
    templateReadPending=true;
    if(originalEditor)originalEditor.inert=true;
    if(!originalEditor)box.innerHTML='<p class="helper">正在读取独立模板库…</p>';
    let res,readError=null;
    try{res=await fetchStory('/setting-templates');}
    catch(error){readError=error;}
    if(request!==templateRenderRequest||settingsTab!=='templates'||epoch!==settingsRenderEpoch||!isSettingsOpen())return false;
    templateReadPending=false;
    if(readError||!res?.success||!Array.isArray(res.data)){
        const info=commitAcknowledged?'模板操作已成功提交，但列表刷新失败；不会重复提交。':'模板库读取失败，保留已经显示的表单。';
        if(commitAcknowledged||!originalEditor?.isConnected){
            // The selected ID may have changed after a committed copy/delete.
            // Never leave an unrelated old editor visible under that new ID.
            box.innerHTML=`<p role="alert">${info}</p><button type="button" class="ghost-btn" onclick="renderSettingTemplatesTab(qs('settings-content'))">重新读取模板列表</button>`;
        }else{
            const status=box.querySelector('#tpl-edit-status-message');if(status)status.textContent=info;
            originalEditor.inert=false;
            const choice=originalEditor.querySelector('#tpl-edit-choice');if(choice)choice.value=previousOwner?.templateId||'';
        }
        if(commitAcknowledged&&originalEditor?.isConnected)templateEditorOwner=null;
        else templateEditorOwner=previousOwner;
        templateEditorDirty=previousDirty;
        if(!commitAcknowledged)toast(info+(readError?'：'+String(readError?.message||readError):''));
        return false;
    }
    const loaded=res.data.find(t=>t.id===targetId)||null;
    if(targetId&&!loaded){
      if(originalEditor){originalEditor.inert=false;const choice=originalEditor.querySelector('#tpl-edit-choice');if(choice)choice.value=previousOwner?.templateId||'';}
      templateEditorOwner=previousOwner;templateEditorDirty=previousDirty;
      toast('所选模板已从资料库消失，请重新选择；原表单保留');
      return false;
    }
    settingTemplateCache=res.data;
    // A list refresh may update the directory, but it never upgrades the
    // revision belonging to a form which was loaded earlier.
    const tpl=previousOwner?.templateId===targetId&&previousOwner.root===originalEditor&&!commitAcknowledged
      ?previousOwner.record:loaded;
    const cfg=tpl?.config||{};
    const ps=cfg.promptSettings||{};
    const oc=ps.outputContract||{};
    const renderCheck=(id,label,checked)=>`<label class="mima-template-choice"><input id="${id}" type="checkbox" ${checked?'checked':''}>${label}</label>`;
    queueMicrotask(()=>{if(settingsTab==='templates')updateTemplateProtocolControls();});
    const templateSemantic=cfg.inputSemanticMode||(ps.inputSemanticExplicit===true?ps.inputSemanticMode:'')||'';
    const option=(key,label,value)=>`<option value="${key}" ${value===key?'selected':''}>${label}</option>`;
    const editorField=(id,label,value,max=4000)=>`<div><label class="form-label" for="${id}">${label}</label><input id="${id}" class="field" maxlength="${max}" value="${templateEditorValue(value)}"></div>`;
    const areaField=(id,label,value,max=4000)=>`<div class="form-full"><label class="form-label" for="${id}">${label}</label><textarea id="${id}" class="field textarea" maxlength="${max}" rows="2">${templateEditorValue(value)}</textarea></div>`;

    box.innerHTML=`<section class="settings-section mima-template-editor">
      <h3><img src="./assets/mima-gothic-template.png" class="mima-gothic-ui-icon" alt="" aria-hidden="true" draggable="false"> 剧情设置模板</h3>
      <p class="helper">在这里独立创建、编辑并保存模板。<strong>无需先打开其他剧情</strong>。之后在「新建剧情」或「PNG 角色卡开局」选择挂载；不会携带旧 History、旧记忆、密钥或后台任务。</p>
      <div class="mima-template-chooser"><label class="form-label" for="tpl-edit-choice">选择要编辑的模板</label>
        <select id="tpl-edit-choice" class="field" onchange="chooseIndependentTemplate(this.value)"><option value="">＋ 全新空白模板</option>${settingTemplateCache.map(t=>`<option value="${escapeHtml(t.id)}" ${tpl?.id===t.id?'selected':''}>${t.isDefault?'★ ':''}${escapeHtml(t.name)}</option>`).join('')}</select></div>
      <div class="mima-template-actions"><button class="ghost-btn" onclick="chooseIndependentTemplate('')">＋ 创建空白模板</button><button class="ghost-btn" onclick="importCurrentSessionAsSettingTemplate()">从当前剧情复制配置</button><button class="ghost-btn" onclick="exportSettingTemplate()">导出模板</button><button class="ghost-btn" onclick="document.getElementById('setting-template-file-input').click()">导入模板</button>${tpl?'<button class="ghost-btn" onclick="copyIndependentTemplate()">复制当前模板</button><button class="ghost-btn" onclick="setIndependentTemplateDefault()">设为默认 / 取消默认</button>':''}</div>
      <label class="form-label" for="tpl-edit-name">模板名称</label><input id="tpl-edit-name" class="field" maxlength="120" value="${templateEditorValue(tpl?.name||'')}" placeholder="例如：我的通用长剧情">
      <details class="mima-template-section" open><summary>剧情标题 · 命名偏好</summary>
        <p class="helper">这里填写的是新剧情的标题，不是上面的模板名称。规则优先于固定标题；都留空则沿用本机偏好。</p>
        <div class="form-grid">${editorField('tpl-edit-title','固定剧情标题',cfg.defaultSessionTitle||'',120)}${editorField('tpl-edit-title-pattern','自动命名规则',cfg.sessionTitlePattern||'',120)}</div>
        <p class="helper">可用变量：{日期}、{时间}、{角色名}、{序号}（只用于命名，不进入任何提示词）。</p>
        <p id="tpl-edit-title-preview" class="helper" role="status"></p>
        <label class="form-label">新剧情初始路线</label><select class="field" id="tpl-edit-canon"><option value="" ${!cfg.canonLevel?'selected':''}>使用新剧情默认</option>${option('alternate','平行路线',cfg.canonLevel)}${option('canon','原作路线',cfg.canonLevel)}</select>
      </details>
      <details class="mima-template-section" open><summary>玩家输入与 AIRP 语义</summary>
        <label class="form-label" for="tpl-edit-airp">玩家输入解释模式</label><select id="tpl-edit-airp" class="field">
          ${option('','使用新剧情默认（原样）',templateSemantic)}${option('raw','原样发送',templateSemantic)}${option('dialogue_first','对话优先',templateSemantic)}${option('quote_dialogue','引号台词',templateSemantic)}${option('auto','智能自动',templateSemantic)}
        </select><p class="helper">四种旧模式原样保留；非原样模式会把代码结构标签放进 user 消息，而不是另写一段行为提示词。私密想法只是标签分类。</p>
        <label class="form-label" for="tpl-edit-semantic-input">模拟一条玩家输入（只读，不发送）</label>
        <textarea class="field textarea" id="tpl-edit-semantic-input" rows="3">“你过来。”（心想：他不会拒绝吧）我拉住他的衣袖。</textarea>
        <p class="helper">点击预览查看：输入正则前后、提示词正则后、真正的 user 消息内容和标签字符数。不会向 Provider 请求。</p>
        <button class="ghost-btn" type="button" onclick="previewIndependentTemplateInput()">编译语义预览</button>
        <pre id="tpl-edit-semantic-result" class="mima-template-output" aria-live="polite">尚未编译</pre>
      </details>
      <details class="mima-template-section" open><summary><img src="./assets/mima-gothic-preset.png" class="mima-gothic-ui-icon" alt="" aria-hidden="true" draggable="false"> 预设 · 多选挂载</summary>${mimaTemplateChecked(cfg.presetIds,presets,'presetIds')}</details>
      <details class="mima-template-section" open><summary><img src="./assets/mima-gothic-worldbook.png" class="mima-gothic-ui-icon" alt="" aria-hidden="true" draggable="false"> 世界书 · 多选挂载</summary>${mimaTemplateChecked(cfg.worldbookIds,worldbooks,'worldbookIds')}</details>
      <details class="mima-template-section" open><summary><img src="./assets/mima-gothic-regex.png" class="mima-gothic-ui-icon" alt="" aria-hidden="true" draggable="false"> 正则包 · 多选挂载</summary>${mimaTemplateChecked(cfg.regexPackIds,regexPacks,'regexPackIds')}</details>
      <details class="mima-template-section" open data-default-open="true"><summary>自定义标签与结尾标签</summary>
       <label class="form-label" for="tpl-edit-protocol">输出标签格式</label><select id="tpl-edit-protocol" class="field" onchange="updateTemplateProtocolControls(true)">${templateReferencedOptions(regexPacks.filter(p=>!p.protocolResource?.schema.local&&(p.protocolResource||p.compactContract||MimaDisplayContract.isLegacyConverter(p)||p.id===ps.displayContract?.packId)),ps.displayContract?.packId,'不绑定标签格式')}</select>
       <label class="form-label" for="tpl-edit-protocol-preset">配套输出预设（可选）</label><select id="tpl-edit-protocol-preset" class="field">${templateReferencedOptions(presets,ps.displayContract?.presetId,'不绑定预设')}</select>
       <label class="form-label" for="tpl-edit-protocol-terminal">提前结束标记（可空）</label><input id="tpl-edit-protocol-terminal" class="field" value="${templateEditorValue(ps.protocolEnd)}" placeholder="留空：完整标签格式自动核对根级结尾">${renderCheck('tpl-edit-protocol-strict','严格检查标签完整性',ps.protocolStrict===true||(ps.protocolStrict==null&&ps.displayContract?.numbered===true))}
       ${renderCheck('tpl-edit-protocol-numbered','识别旧式编号格式',ps.displayContract?.numbered===true&&ps.displayContract?.version!==3)}
       <label class="form-label" for="tpl-edit-viewpoint">状态栏视角</label><input id="tpl-edit-viewpoint" class="field" value="${templateEditorValue(ps.protocolViewpoint)}" placeholder="默认当前角色">
       <label class="form-label" for="tpl-edit-worldbook-scope">世界书搜索范围</label><select id="tpl-edit-worldbook-scope" class="field">${templateProtocolScopeOptions(ps.displayContract?.packId,ps.worldbookProtocolRange)}</select>
       <p class="helper">标签格式可独立挂载；仅在你选择配套预设时才加入预设列表。普通正则直接勾选即可。</p></details>
      <details class="mima-template-section"><summary>小剧场 · 多选挂载</summary>${mimaTemplateChecked(cfg.theaterCardIds||[],MimaStandalone.getPlayTools()?.theaterCards||[],'theaterCardIds')}</details>
      <details class="mima-template-section" open><summary><span class="mima-gothic-inline-icon" aria-hidden="true"></span> 用户面具与可选皮肤</summary>
       <div class="form-grid"><div><label class="form-label">用户面具</label><select id="tpl-edit-mask" class="field">${templateReferencedOptions(masks.filter(x=>x.type==='user'),cfg.loadedUserMaskId,'不挂载')}</select></div>
       <div><label class="form-label">CSS 皮肤</label><select id="tpl-edit-css" class="field">${templateReferencedOptions(cssPresets,cfg.customCssId,'不挂载')}</select></div></div>
       ${renderCheck('tpl-edit-css-on','启用选中的 CSS 皮肤',cfg.customCssEnabled!==false)}
       <p class="helper">这里选择的是剧情皮肤；全局皮肤仍按外观设置独立生效。两层可同时使用，也可选择「不挂载」或取消启用。</p>
      </details>
      <details class="mima-template-section" open><summary><img src="./assets/mima-gothic-memory.png" class="mima-gothic-ui-icon" alt="" aria-hidden="true" draggable="false"> 长剧情 · 上下文设置</summary>
        ${renderCheck('tpl-edit-context-on','这个模板保存长剧情设置',cfg.contextSettingsEnabled===false?false:!!cfg.promptSettings)}
        <div class="form-grid">
         <div><label class="form-label">移出较早剧情每批轮数</label><input id="tpl-edit-trim-batch" class="field" type="number" min="1" max="100" value="${templateEditorValue(ps.contextTrimBatchRounds??10)}"></div>
         <div><label class="form-label">至少保留最近完整轮数</label><input id="tpl-edit-trim-keep" class="field" type="number" min="1" max="100000" value="${templateEditorValue(ps.contextMinRecentRounds??20)}"></div>
         <div><label class="form-label">最近 History 条数</label><input id="tpl-edit-recent" class="field" type="number" min="6" max="100000" step="1" value="${templateEditorValue(ps.recentMessageLimit??34)}"></div>
         <div><label class="form-label">世界书预算（字符）</label><input id="tpl-edit-worldbudget" class="field" type="number" min="1000" max="1000000" step="1" value="${templateEditorValue(ps.worldbookBudgetChars??16000)}"></div>
         <div><label class="form-label">自动整理触发阈值（条）</label><input id="tpl-edit-trigger" class="field" type="number" min="12" max="200" step="1" value="${templateEditorValue(ps.summaryTriggerMessages??28)}"></div>
         <div><label class="form-label">整理每次允许的最多请求数</label><input id="tpl-edit-maxrequests" class="field" type="number" min="1" max="20" step="1" value="${templateEditorValue(ps.autoRollingMaxRequests??1)}"></div>
        </div>
        <p class="helper">这里只保存阈值，不会替新剧情授权自动付费整理。下面的 HTML 格式设置与本开关相互独立。</p>
        ${renderCheck('tpl-edit-inject-rolling','注入已保存的滚动摘要',ps.injectSavedRolling!==false)}
        ${renderCheck('tpl-edit-pinned','注入固定事实',ps.pinnedFactsEnabled!==false)}
        <label class="form-label">旧剧情 HTML 处理（与玩家输入语义独立）</label><select id="tpl-edit-historyhtml" class="field"><option value="semantic" ${ps.historyHtmlMode!=='raw'?'selected':''}>语义内容（节省历史 HTML 代码）</option><option value="raw" ${ps.historyHtmlMode==='raw'?'selected':''}>原始 HTML（保留历史代码）</option></select>
        <label class="form-label">本轮回复显示模式</label><select id="tpl-edit-render" class="field"><option value="text" ${cfg.renderMode!=='safe_html'?'selected':''}>普通文本 / Markdown</option><option value="safe_html" ${cfg.renderMode==='safe_html'?'selected':''}>Safe HTML（受限结构）</option></select>
        ${renderCheck('tpl-edit-require-html','要求模型输出 HTML 状态栏合同',oc.requireHtml===true)}
        ${renderCheck('tpl-edit-complete-html','允许代码补全缺失 HTML 外壳',oc.completeHtml===true)}
        <div class="form-grid"><div><label class="form-label">正文槽选择器</label><input id="tpl-edit-body" class="field" value="${templateEditorValue(oc.bodySelector)}" placeholder=".story-body"></div>
        <div><label class="form-label">状态栏选择器</label><input id="tpl-edit-status" class="field" value="${templateEditorValue(oc.statusSelector)}" placeholder=".status"></div>
        <div class="form-full"><label class="form-label">必须存在的元素选择器</label><input id="tpl-edit-required" class="field" value="${templateEditorValue(oc.requiredSelectors)}" placeholder=".story-body, .status"></div></div>
        <label class="form-label">结构检查模式</label><select id="tpl-edit-structure" class="field">${option('legacy','既有 HTML 检查',oc.structureMode||'legacy')}${option('three_part_html_status','三段式 HTML 检查',oc.structureMode||'legacy')}</select>
        ${renderCheck('tpl-edit-strict-values','严格检查数值',oc.strictValues===true)}
        ${renderCheck('tpl-edit-strict-path','严格检查模板层次',oc.strictTemplatePath===true)}
        <div class="form-grid">
          ${areaField('tpl-edit-static','允许继承固定文字的静态容器',oc.staticSelectors||'',600)}
          ${areaField('tpl-edit-static-css','允许继承固定 CSS 的选择器',oc.staticCssSelectors||'',2000)}
          ${areaField('tpl-edit-static-classes','固定 class / 动画名白名单',oc.staticClassTokens||'',4000)}
          ${areaField('tpl-edit-static-comments','固定 HTML/CSS 注释白名单',oc.staticCommentTexts||'',4000)}
        </div>
        <p class="helper">跨剧情不会复制上一轮的 HTML 样本消息 ID。需要参考模板时，开局后再绑定本剧情自己的 HTML 格式样本。</p>
       </details>
      <details class="mima-template-section"><summary><img src="./assets/mima-gothic-memory.png" class="mima-gothic-ui-icon" alt="" aria-hidden="true" draggable="false"> 记忆注入开关（不含记忆数据）</summary>
        ${renderCheck('tpl-edit-memory-on','为新剧情带入记忆注入开关',!!cfg.memoryInject)}
        ${renderCheck('tpl-edit-memory-core','注入核心记忆',cfg.memoryInject?.injectCore!==false)}
        ${renderCheck('tpl-edit-memory-facts','注入事实记忆',cfg.memoryInject?.injectFacts!==false)}
      </details>
      <div class="mima-template-bottom"><button class="primary-btn" onclick="saveIndependentTemplate()">${tpl?'保存模板修改':'创建并保存模板'}</button>
      ${tpl?'<button class="danger-btn" onclick="deleteIndependentTemplate()">删除这份模板</button>':''}</div>
      <p id="tpl-edit-status-message" class="helper" role="status">${tpl?'正在编辑已保存模板（未点击保存不会改变原件）':'正在创建独立空白模板（尚未保存）'}</p>
     </section>`;
    templateEditorDirty=false;++templatePreviewRequest;renderTemplateTitlePreview();
    const activeEditor=box.querySelector('.mima-template-editor');
    selectedTemplateEditId=targetId;
    templateEditorOwner=Object.freeze({templateId:targetId,loadedRevision:tpl?.revision??null,baseConfig:clone(tpl?.config||{}),record:tpl?clone(tpl):null,root:activeEditor,instance:++templateEditorInstance});
    const editorOwner=templateEditorOwner;
    // Blurring an input during a confirmed save can fire a late change event
    // from the retired editor. That must not mark an already-saved form dirty.
    activeEditor?.addEventListener('input',e=>{
      if(templateSaveBusy||templateMutationBusy||activeTemplateEditor()!==editorOwner||!activeEditor.isConnected)return;
      ++templatePreviewRequest;const status=qs('tpl-edit-semantic-result');if(status)status.textContent='输入或配置已变化，请重新点击预览';
      if(e.target?.id!=='tpl-edit-semantic-input')templateEditorDirty=true;
      if(['tpl-edit-title','tpl-edit-title-pattern'].includes(e.target?.id))renderTemplateTitlePreview();
    });
    activeEditor?.addEventListener('change',event=>{
      if(templateSaveBusy||templateMutationBusy||activeTemplateEditor()!==editorOwner||!activeEditor.isConnected)return;
      ++templatePreviewRequest;const status=qs('tpl-edit-semantic-result');if(status)status.textContent='输入或配置已变化，请重新点击预览';
      if(!['tpl-edit-choice','tpl-edit-semantic-input'].includes(event.target?.id))templateEditorDirty=true;
      const target=event.target,field=qs('tpl-edit-protocol');
      if(target?.dataset.templateGroup==='regexPackIds'&&field){const pack=regexPacks.find(p=>p.id===target.value);if(pack?.protocolResource&&!pack.protocolResource.schema.local){if(target.checked){field.value=pack.id;updateTemplateProtocolControls(true);}else if(field.value===pack.id){field.value='';updateTemplateProtocolControls(true);}}}
      if(target?.id==='tpl-edit-protocol'&&field){for(const el of activeEditor.querySelectorAll('[data-template-group="regexPackIds"]'))if(el.value===field.value)el.checked=true;}
      if(target?.dataset.templateGroup==='presetIds'&&!target.checked&&qs('tpl-edit-protocol-preset')?.value===target.value)qs('tpl-edit-protocol-preset').value='';
    });
    return true;
}
function chooseIndependentTemplate(id){
  if(templateSaveBusy||templateMutationBusy){toast('模板正在提交，请查看回执');return;}
  const owner=activeTemplateEditor({allowPending:true});
  if(!owner)return;
  if(templateEditorDirty&&!templateReadPending&&!confirm('这个模板还没有保存，确定切换并放弃修改吗？')){owner.root.querySelector('#tpl-edit-choice').value=owner.templateId;return;}
  owner.root.querySelector('#tpl-edit-choice').value=owner.templateId;
  void renderSettingTemplatesTab(qs('settings-content'),{targetId:id||'',discardConfirmed:true});
}
function renderTemplateTitlePreview(){const el=qs('tpl-edit-title-preview');if(el)el.textContent='命名示例：'+(localTitleFromPattern({defaultSessionTitle:qs('tpl-edit-title')?.value||'',sessionTitlePattern:qs('tpl-edit-title-pattern')?.value||''})||'使用本机默认 / 未命名咪嘛宇宙');}
async function previewIndependentTemplateInput(){
  const display=qs('tpl-edit-semantic-result');if(!display)return;
  const request=++templatePreviewRequest,editor=display.closest('.mima-template-editor');
  const owner=activeTemplateEditor();if(!owner||owner.root!==editor)return;
  display.textContent='正在编译本地预览…';
  try{
    const config=getIndependentTemplateConfig(owner),input=editor.querySelector('#tpl-edit-semantic-input').value;
    const response=await fetchStory('/setting-templates/input-preview','POST',{config,input});
    if(!response.success)throw Error(response.msg||'语义预览失败');
    if(request!==templatePreviewRequest||activeTemplateEditor()!==owner||editor!==display.closest('.mima-template-editor')||!editor.isConnected)return;
    const v=response.data;
    display.textContent=`原文 (${v.raw.length} 字)：\n${v.raw}\n\n输入正则后 (${v.afterInputRegex.length} 字)：\n${v.afterInputRegex}\n\n提示词正则后 (${v.afterPromptRegex.length} 字)：\n${v.afterPromptRegex}\n\n实际 user 消息内容 · ${v.mode} · 标签结构增量 ${v.extraChars} 字${v.macroDeltaChars?' · 宏变量替换 '+v.macroDeltaChars+' 字':''}：\n${v.actualContent}`;
  }catch(e){if(request===templatePreviewRequest&&activeTemplateEditor()===owner)display.textContent='预览未完成：'+e.message;}
}
function templateEditorNumber(id,min,max,root){const field=root?.querySelector('#'+id)||qs(id),raw=field?.value.trim()||'';const n=Number(raw);if(raw===''||!Number.isSafeInteger(n)||n<min||n>max)throw Error(`设置值无效：${field?.previousElementSibling?.textContent||id}（${min}～${max}）`);return n;}
function templateProtocolScopeOptions(packId,selected='all'){
 const pack=regexPacks.find(p=>p.id===packId);let schema=pack?.protocolResource?.schema;try{if(!schema&&pack){const preset=presets.find(p=>p.id===qs('tpl-edit-protocol-preset')?.value);if(preset)schema=MimaShortProtocol.templateSchema(preset.content,{terminal:pack.compactContract?.terminal||''});}}catch(_){}const rows=[{id:'all',name:'全文（含状态栏）'},{id:'narrative',name:'玩家输入与角色正文'},...Object.values(schema?.pages||{}).filter(p=>p.records.length).map(p=>({id:'page:'+p.tag,name:p.label})),...(schema?.pageTags||[]).map(tag=>({id:'page:'+tag,name:tag}))];return templateReferencedOptions(rows,selected||'all','全文');
}
function updateTemplateProtocolControls(changed=false){const field=qs('tpl-edit-protocol');if(!field)return;const pack=regexPacks.find(p=>p.id===field.value),terminal=qs('tpl-edit-protocol-terminal'),numbered=qs('tpl-edit-protocol-numbered'),preset=qs('tpl-edit-protocol-preset'),scope=qs('tpl-edit-worldbook-scope');numbered.disabled=!!pack?.protocolResource||!pack;numbered.closest('label').hidden=!!pack?.protocolResource||!pack;
 if(changed){preset.value='';numbered.checked=false;scope.innerHTML=templateProtocolScopeOptions(field.value,'all');}
 else {scope.innerHTML=templateProtocolScopeOptions(field.value,scope.value||'all');}preset.onchange=()=>{scope.innerHTML=templateProtocolScopeOptions(field.value,scope.value||'all');};
}
function getIndependentTemplateConfig(owner=activeTemplateEditor()){
    if(!owner||activeTemplateEditor()!==owner)throw Error('模板编辑器正在切换，请等待表单读取完成');
    const root=owner.root,qs=id=>root.querySelector('#'+id);
    const keys=['presetIds','worldbookIds','regexPackIds','theaterCardIds'];
    const cfg=clone(owner.baseConfig);
    for(const key of keys)cfg[key]=Array.from(root.querySelectorAll(`[data-template-group="${key}"]:checked`),x=>x.value);
    cfg.loadedUserMaskId=qs('tpl-edit-mask').value||null;
    cfg.customCssId=qs('tpl-edit-css').value||null;
    cfg.customCssEnabled=qs('tpl-edit-css-on').checked;
    cfg.defaultSessionTitle=qs('tpl-edit-title').value.trim();
    cfg.sessionTitlePattern=qs('tpl-edit-title-pattern').value.trim();
    if(!isValidTitlePattern(cfg.sessionTitlePattern))throw Error('自动命名规则包含未知或未闭合的变量');
    if(qs('tpl-edit-canon').value)cfg.canonLevel=qs('tpl-edit-canon').value;else delete cfg.canonLevel;
    const chosenMode=qs('tpl-edit-airp').value;
    // This selection is independent of the long-context checkbox. Preserve
    // legacy explicit selections even when the user disables context inheritance.
    if(chosenMode)cfg.inputSemanticMode=chosenMode;
    else{
      delete cfg.inputSemanticMode;
      if(cfg.promptSettings?.inputSemanticExplicit===true){cfg.promptSettings={...cfg.promptSettings,inputSemanticMode:'raw',inputSemanticExplicit:false,legacyInputSemanticMode:null};}
    }
    const copyContext=qs('tpl-edit-context-on').checked;
    const ps=copyContext?{...(cfg.promptSettings||{})}:{};
    const previous=cfg.promptSettings?.displayContract;const packId=qs('tpl-edit-protocol').value,presetId=qs('tpl-edit-protocol-preset').value;
    ps.protocolStrict=qs('tpl-edit-protocol-strict').checked;ps.protocolEnd=qs('tpl-edit-protocol-terminal').value.trim();
    if(packId){const pack=regexPacks.find(p=>p.id===packId);if(!pack||pack.enabled===false)throw Error('请选择已启用的标签格式');ps.displayContract=makeDisplayBinding(pack,presetId,pack.compactContract?.terminal||(previous?.packId===packId?previous.terminal:''),qs('tpl-edit-protocol-numbered').checked,previous);cfg.regexPackIds=[...new Set([...cfg.regexPackIds,packId])];if(presetId)cfg.presetIds=[...new Set([...cfg.presetIds,presetId])];}else delete ps.displayContract;
    ps.protocolViewpoint=qs('tpl-edit-viewpoint').value.trim();ps.worldbookProtocolRange=qs('tpl-edit-worldbook-scope').value||'all';
    if(copyContext){
      ps.recentMessageLimit=templateEditorNumber('tpl-edit-recent',6,100000,root);
      ps.contextTrimBatchRounds=templateEditorNumber('tpl-edit-trim-batch',1,100,root);
      ps.contextMinRecentRounds=templateEditorNumber('tpl-edit-trim-keep',1,100000,root);
      ps.worldbookBudgetChars=templateEditorNumber('tpl-edit-worldbudget',1000,1000000,root);
      ps.summaryTriggerMessages=templateEditorNumber('tpl-edit-trigger',12,200,root);
      ps.autoRollingMaxRequests=templateEditorNumber('tpl-edit-maxrequests',1,20,root);
      ps.autoRollingEnabled=false;ps.summaryEnabled=false;
      ps.injectSavedRolling=qs('tpl-edit-inject-rolling').checked;
      ps.pinnedFactsEnabled=qs('tpl-edit-pinned').checked;
      ps.historyHtmlMode=qs('tpl-edit-historyhtml').value;
    }
    cfg.contextSettingsEnabled=copyContext;
    // The visible HTML/render controls are not subordinate to long-context
    // inheritance. Their settings are saved even for HTML-only templates.
    const renderMode=ps.displayContract?'safe_html':qs('tpl-edit-render').value;
    if(renderMode==='safe_html'||Object.prototype.hasOwnProperty.call(cfg,'renderMode'))cfg.renderMode=renderMode;
    else delete cfg.renderMode;
    const requireHtml=qs('tpl-edit-require-html').checked||qs('tpl-edit-structure').value==='three_part_html_status';
    const completeHtml=qs('tpl-edit-complete-html').checked;
    if(requireHtml||completeHtml)ps.outputContract={...(ps.outputContract||{}),requireHtml,completeHtml,templateMessageId:'',bodySelector:qs('tpl-edit-body').value.trim(),statusSelector:qs('tpl-edit-status').value.trim(),requiredSelectors:qs('tpl-edit-required').value.trim(),structureMode:qs('tpl-edit-structure').value,strictValues:qs('tpl-edit-strict-values').checked,strictTemplatePath:qs('tpl-edit-strict-path').checked,staticSelectors:qs('tpl-edit-static').value,staticCssSelectors:qs('tpl-edit-static-css').value,staticClassTokens:qs('tpl-edit-static-classes').value,staticCommentTexts:qs('tpl-edit-static-comments').value};
    else delete ps.outputContract;
    if(copyContext||ps.outputContract||ps.displayContract||ps.protocolStrict||ps.protocolEnd||ps.protocolViewpoint||ps.worldbookProtocolRange!=='all')cfg.promptSettings=ps;
    else delete cfg.promptSettings;
    if(qs('tpl-edit-memory-on').checked)cfg.memoryInject={injectCore:qs('tpl-edit-memory-core').checked,injectFacts:qs('tpl-edit-memory-facts').checked};
    else delete cfg.memoryInject;
    return cfg;
}
async function saveIndependentTemplate(){
    if(templateSaveBusy||templateMutationBusy||templateReadPending)return toast('模板操作进行中，未重复提交');
    const owner=activeTemplateEditor();if(!owner)return toast('请等待模板编辑器读取完成');
    const old=owner.record,editor=owner.root,name=editor.querySelector('#tpl-edit-name')?.value.trim();if(!name)return toast('请填写模板名称');
    let submitted=false;
    try{
      // Block edits only during the actual commit. Otherwise a late save
      // completion can re-render and erase text entered after clicking Save.
      const config=getIndependentTemplateConfig(owner);
      templateSaveBusy=true;
      if(editor)editor.inert=true;
      submitted=true;
      const res=await fetchStory(old?`/setting-templates/${encodeURIComponent(owner.templateId)}`:'/setting-templates',old?'PATCH':'POST',{name,config,...(old?{id:owner.templateId,expectedRevision:owner.loadedRevision}:{})});
      if(!res.success){submitted=false;throw Error(res.msg||'数据库明确拒绝保存');}
      if(!res.data?.id)throw Error(res.msg||'数据库未确认保存');
      if(old&&(res.data.id!==owner.templateId||res.data.revision!==owner.loadedRevision+1)){
        toast('模板提交回执与编辑对象不一致；保存状态待核对，请重新读取，勿重复提交');return;
      }
      selectedTemplateEditId=res.data.id;templateEditorDirty=false;
      const refreshed=activeTemplateEditor()===owner?await renderSettingTemplatesTab(qs('settings-content'),{allowDuringSave:true,commitAcknowledged:true}):false;
      toast(refreshed?'模板已独立保存；新剧情选择它后才会挂载':'模板已经保存到数据库，但列表刷新未完成，请点击重新读取；不要重复保存');
    }catch(e){toast((submitted?'模板保存状态未核实，请重新读取，勿重复提交：':'模板未保存：')+e.message);}
    finally{templateSaveBusy=false;if(editor)editor.inert=false;}
}
// Clear a discarded draft ONLY after the backend confirms the mutation.
// A failed request must leave the original editable form and its dirty flag intact.
function confirmTemplateMutationCommitted(){
  templateEditorDirty=false;
  ++templatePreviewRequest;
}
async function runIndependentTemplateMutation(work){
  if(templateSaveBusy||templateMutationBusy||templateReadPending)return toast('模板已有操作在进行，未重复执行');
  templateMutationBusy=true;
  const editor=qs('settings-content')?.querySelector('.mima-template-editor');
  if(editor)editor.inert=true;
  try{return await work();}
  catch(error){toast('模板操作未完成：'+(error?.message||error));return null;}
  finally{templateMutationBusy=false;if(editor)editor.inert=false;}
}
async function importCurrentSessionAsSettingTemplate(){
  if(!confirmDiscardTemplateDraft())return;
  if(!currentSessionId)return toast('当前没有可复制设置的剧情。可以直接编辑上面的空白模板。');
  const name=qs('tpl-edit-name')?.value.trim()||'当前剧情配置副本';
  if(!confirm('只把当前剧情的挂载配置复制为一份新模板，不复制 History、记忆内容、密钥或付费授权。继续吗？'))return;
  const sourceId=currentSessionId;
  return runIndependentTemplateMutation(async()=>{
    const include={presets:true,worldbooks:true,regex:true,context:true,userMask:true,css:true,memoryInject:true};
    const res=await fetchStory('/setting-templates','POST',{name,fromSessionId:sourceId,include});
    if(!res.success)throw Error(res.msg||'无法复制设置');
    confirmTemplateMutationCommitted();
    selectedTemplateEditId=res.data.id;const refreshed=await renderSettingTemplatesTab(qs('settings-content'),{commitAcknowledged:true});toast(refreshed?'已建立当前配置副本；可在这里单独修改并保存':'配置副本已提交，但列表刷新失败，请重新读取');
  });
}
async function copyIndependentTemplate(){
  if(!confirmDiscardTemplateDraft())return;
  const old=selectedTemplateForEditor();if(!old)return;
  return runIndependentTemplateMutation(async()=>{
    const res=await fetchStory('/setting-templates','POST',{name:old.name+'（副本）',config:old.config});
    if(!res.success)throw Error(res.msg||'复制失败');
    confirmTemplateMutationCommitted();
    selectedTemplateEditId=res.data.id;const refreshed=await renderSettingTemplatesTab(qs('settings-content'),{commitAcknowledged:true});toast(refreshed?'复制完成，原模板未修改':'复制已提交，但列表刷新失败，请重新读取');
  });
}
async function setIndependentTemplateDefault(){
  if(!confirmDiscardTemplateDraft())return;
  const old=selectedTemplateForEditor();if(!old)return;
  return runIndependentTemplateMutation(async()=>{
    const res=await fetchStory('/setting-templates/default','POST',{id:old.isDefault?'':old.id});
    if(!res.success)throw Error(res.msg||'更新默认模板失败');
    confirmTemplateMutationCommitted();
    const refreshed=await renderSettingTemplatesTab(qs('settings-content'),{commitAcknowledged:true});toast(refreshed?(old.isDefault?'已取消默认模板':'已设置为默认模板'):'默认模板已提交，但列表刷新失败，请重新读取');
  });
}
async function deleteIndependentTemplate(){
  if(!confirmDiscardTemplateDraft())return;
  const old=selectedTemplateForEditor();if(!old||!confirm(`删除设置模板「${old.name}」？已创建的剧情不受影响。`))return;
  return runIndependentTemplateMutation(async()=>{
    const res=await fetchStory(`/setting-templates/${encodeURIComponent(old.id)}`,'DELETE',{expectedRevision:old.revision});
    if(!confirmedSingleDelete(res,old.id))throw Error(res.msg||'模板删除未确认');
    confirmTemplateMutationCommitted();
    selectedTemplateEditId='';await renderSettingTemplatesTab(qs('settings-content'),{commitAcknowledged:true});
  });
}
function checkedTemplateScopes(){return {presets:qs('tpl-presets').checked,worldbooks:qs('tpl-worldbooks').checked,regex:qs('tpl-regex').checked,userMask:qs('tpl-user-mask').checked,context:qs('tpl-context').checked,memoryInject:qs('tpl-memory').checked,css:qs('tpl-css').checked};}
async function saveCurrentSettingTemplate(overwrite=false){
    // Legacy entry stays available but cannot race independent editor writes.
    if(!qs('tpl-name')&&!overwrite)return importCurrentSessionAsSettingTemplate();
    if(!confirmDiscardTemplateDraft())return;
    return runIndependentTemplateMutation(async()=>{
      if(!qs('tpl-name')){
        const old=selectedTemplateForEditor();if(!old||!currentSessionId)throw Error('请先选择已有模板和来源剧情');
        const include={presets:true,worldbooks:true,regex:true,context:true,userMask:true,css:true,memoryInject:true};
        const result=await fetchStory(`/setting-templates/${encodeURIComponent(old.id)}`,'PATCH',{id:old.id,name:old.name,expectedRevision:old.revision,fromSessionId:currentSessionId,include});
        if(!result.success)throw Error(result.msg||'更新失败');
        confirmTemplateMutationCommitted();
        const refreshed=await renderSettingTemplatesTab(qs('settings-content'),{commitAcknowledged:true});return toast(refreshed?'模板已用当前剧情设置更新':'模板更新已提交，但列表刷新失败，请重新读取');
      }
      if(!currentSessionId)throw Error('请先进入需要复制设置的剧情');
      const name=(qs('tpl-name')?.value||'').trim();if(!name)throw Error('请填写模板名称');
      const old=settingTemplateCache.find(t=>t.id===qs('new-session-template')?.value);
      if(overwrite&&!old)throw Error('请先选择要更新的模板');
      const body={name,fromSessionId:currentSessionId,include:checkedTemplateScopes(),...(overwrite?{id:old.id,expectedRevision:old.revision}:{})};
      const result=await fetchStory(overwrite?`/setting-templates/${encodeURIComponent(old.id)}`:'/setting-templates',overwrite?'PATCH':'POST',body);
      if(!result.success)throw Error(result.msg||'保存模板失败');
      confirmTemplateMutationCommitted();
      const refreshed=await refreshSettingTemplateChoices({afterCommittedMutation:true});
      if(refreshed){qs('new-session-template').value=result.data.id;renderSettingTemplatePreview();}
      toast(refreshed?'设置模板已保存，不包含旧剧情、摘要、附件或密钥':'模板已经保存，但模板列表读取失败；下次打开新建剧情时重新读取，切勿重复提交');
    });
}
async function duplicateSettingTemplate(){
    if(!confirmDiscardTemplateDraft())return;
    const src=settingTemplateCache.find(t=>t.id===qs('new-session-template')?.value);if(!src)return toast('请选择模板');
    return runIndependentTemplateMutation(async()=>{
      const res=await fetchStory('/setting-templates','POST',{name:src.name+' · 副本',config:src.config});
      if(!res.success)throw Error(res.msg||'复制失败');
      confirmTemplateMutationCommitted();
      const refreshed=await refreshSettingTemplateChoices({afterCommittedMutation:true});
      if(refreshed){qs('new-session-template').value=res.data.id;renderSettingTemplatePreview();}
      else toast('模板副本已创建，列表暂未刷新；请重新打开新建剧情界面');
    });
}
async function setDefaultSettingTemplate(){
    if(!confirmDiscardTemplateDraft())return;
    const id=qs('new-session-template')?.value||'';
    return runIndependentTemplateMutation(async()=>{
      const res=await fetchStory('/setting-templates/default','POST',{id});
      if(!res.success)throw Error(res.msg||'设置默认模板失败');
      confirmTemplateMutationCommitted();
      const refreshed=await refreshSettingTemplateChoices({afterCommittedMutation:true});
      toast(refreshed?(id?'已设置默认模板':'已关闭默认模板'):'默认模板已提交，但列表读取失败；请重新打开后核对');
    });
}
async function deleteSettingTemplate(){
    if(!confirmDiscardTemplateDraft())return;
    const old=settingTemplateCache.find(t=>t.id===qs('new-session-template')?.value);
    if(!old||!confirm('删除模板不会删除已创建的剧情。确定删除？'))return;
    return runIndependentTemplateMutation(async()=>{
      const res=await fetchStory(`/setting-templates/${encodeURIComponent(old.id)}`,'DELETE',{expectedRevision:old.revision});
      if(!confirmedSingleDelete(res,old.id))throw Error(res.msg||'模板删除未确认');
      confirmTemplateMutationCommitted();
      const refreshed=await refreshSettingTemplateChoices({afterCommittedMutation:true});
      if(!refreshed)toast('模板已删除，但模板列表暂未刷新；请重新打开后核对');
    });
}
function exportSettingTemplate(){
    if(settingsTab==='templates'&&templateReadPending)return toast('模板正在读取，请稍后导出');
    const old=settingsTab==='templates'?selectedTemplateForEditor():settingTemplateCache.find(t=>t.id===qs('new-session-template')?.value);if(!old)return toast('请先选模板');
    downloadJson(`咪嘛馆-剧情设置模板-${old.name}.json`,{format:'mima-session-settings-template',version:1,name:old.name,config:old.config});
}
async function importSettingTemplate(file){
  if(!file||!confirmDiscardTemplateDraft())return;
  return runIndependentTemplateMutation(async()=>{
    const raw=JSON.parse(await file.text());
    if(raw.format!=='mima-session-settings-template'||raw.version!==1||!raw.config||typeof raw.config!=='object')throw Error('不是合法的设置模板');
    const res=await fetchStory('/setting-templates','POST',{name:raw.name,config:raw.config});
    if(!res.success)throw Error(res.msg||'导入模板失败');
    confirmTemplateMutationCommitted();
    selectedTemplateEditId=res.data.id;
    if(settingsTab==='templates')await renderSettingTemplatesTab(qs('settings-content'),{commitAcknowledged:true});
    else{const refreshed=await refreshSettingTemplateChoices({afterCommittedMutation:true});
      if(refreshed){qs('new-session-template').value=res.data.id;renderSettingTemplatePreview();}
      else toast('模板导入已提交，列表暂未刷新；请重新打开后核对');}
    toast('设置模板已导入，资源在创建新剧情时再次校验');
  });
}
function closeNewSessionModal(afterConfirmedCreation=false){if(sessionCreationBusy&&!afterConfirmedCreation){toast('剧情提交中，请先确认保存结果，避免打开其他剧情后被旧请求覆盖');return false;}qs('new-session-modal').classList.add('hidden');return true;}
function toggleDirector(){qs('director-wrap').classList.toggle('collapsed')}

async function loadAll() {
    const selectedAtStart=currentSessionId, navigationAtStart=sessionNavigationEpoch,deletedAtStart=new Map(sessionDeletionEpochs);
    const results=await Promise.all([fetchStory('/sessions'),fetchStory('/masks'),fetchStory('/presets'),fetchStory('/worldbooks'),fetchStory('/css-presets/catalog'),fetchStory('/regex-packs'),fetchStory('/session-organization')]);
    const names=['sessions','masks','presets','worldbooks','css-presets','regex-packs'];
    // A failed read is NOT a verified empty collection. Keep the previous UI
    // references untouched; callers must see the failure, not an empty library.
    for(let i=0;i<names.length;i++){
        const result=results[i];
        if(!result?.success||!Array.isArray(result.data))
            throw new Error(`E_LIBRARY_READ_UNVERIFIED: ${names[i]} · ${result?.msg||'返回值无法验证'}`);
    }
    // The seventh response is a directory record, not a seventh resource array.
    // Reuse the store's strict validator so malformed groups/placements cannot
    // be accepted as an empty directory or silently replace the previous UI.
    if(!results[6]?.success)
        throw new Error('E_SESSION_ORGANIZATION_READ: '+(results[6]?.msg||'归档目录读取失败，本次没有覆盖旧数据'));
    if(!window.MimaLocalStore?.validateSessionOrganization)
        throw new Error('E_SESSION_ORGANIZATION_READ: 归档目录校验器不可用，本次没有覆盖旧数据');
    let validatedOrganization;
    try{validatedOrganization=window.MimaLocalStore.validateSessionOrganization(results[6].data);}
    catch(e){throw new Error('E_SESSION_ORGANIZATION_READ: '+(e?.message||'归档目录结构无法核实，本次没有覆盖旧数据'));}
    // Fetches are fully validated above. Semantic versions change only when regex
    // content changes; ordinary CSS/Persona writes rehydrate a new array identity.
    r19AcceptRegexLibrary(results[5].data);
    [sessions,masks,presets,worldbooks,cssPresets,regexPacks]=results.slice(0,6).map(result=>result.data);
    // Seven reads can predate a committed delete: never republish that stale row.
    sessions=sessions.filter(s=>(sessionDeletionEpochs.get(s.id)||0)===(deletedAtStart.get(s.id)||0));
    const deletedDuringLoad=[...sessionDeletionEpochs].some(([id,epoch])=>epoch!==(deletedAtStart.get(id)||0));
    if(!deletedDuringLoad||!sessionOrganization)sessionOrganization=validatedOrganization;
    renderSessions();
    // A deletion can change the visible owner without starting a new open.
    // Do not make an older library hydration navigate the user elsewhere.
    if(deletedDuringLoad&&currentSessionId!==selectedAtStart)return;
    // If the player switched sessions while these independent reads ran, no
    // stale loadAll continuation is allowed to navigate back to the old one.
    if(sessionNavigationEpoch!==navigationAtStart)return;
    if(selectedAtStart){
        if(sessions.some(x=>x.id===selectedAtStart)){
            const openingEpoch=sessionNavigationEpoch,opened=await openSession(selectedAtStart,false);
            // A failed GET is NOT a successfully loaded session. Only a newer
            // user navigation is allowed to supersede this particular read.
            if(!opened&&sessionNavigationEpoch===openingEpoch+1)
                throw new Error('E_LIBRARY_SELECTED_SESSION_UNVERIFIED: 当前剧情已列出，但读取详情失败；拒绝进入空白剧情界面');
        }else {currentSessionId=null;currentSessionData=null;sessionNavigationEpoch++;refreshHeader();refreshChatBox();}
    }
    if(!currentSessionId&&sessions.length){
        let preferred=null;
        try{const stored=localStorage.getItem(R19_LAST_SESSION);if(stored&&sessions.some(s=>s.id===stored))preferred=stored;}
        catch(e){console.error('最近剧情偏好读取失败；原剧情未改变',{error:e});}
        const openingEpoch=sessionNavigationEpoch,opened=await openSession(preferred||sessions[0].id,false);
        if(!opened&&sessionNavigationEpoch===openingEpoch+1)
            throw new Error('E_LIBRARY_DEFAULT_SESSION_UNVERIFIED: 剧情列表已读取，但首个剧情详情未确认；拒绝将空白视为成功');
    }
    if(!currentSessionId){await applyCustomCss();if(isSettingsOpen())await renderSettings();}
}

// Only the small directory is read for archive/category operations. This
// must not navigate, rerender chat, cancel generation or load fonts/CSS.
async function refreshSessionOrganization({render=true}={}){
    const result=await fetchStory('/session-organization');
    if(!result?.success||result.data?.version!==1||!Number.isInteger(result.data.revision))
      throw Error(result?.msg||'归档目录未通过校验');
    sessionOrganization=result.data;
    if(render)renderSessions();
    return result.data;
}
async function applySessionOrganizationAction(action){
    if(sessionOrganizationBusy)return;
    if(!sessionOrganization)throw Error('归档目录尚未加载，未保存');
    sessionOrganizationBusy=true;
    try{
      const result=await fetchStory('/session-organization/actions','POST',{...action,expectedRevision:sessionOrganization.revision});
      if(!result?.success||result.data?.version!==1)throw Error(result?.msg||'归档保存失败');
      sessionOrganization=result.data;
      return true;
    }catch(e){
      toast('归档操作未保存：'+e.message);
      try{await refreshSessionOrganization({render:false});}
      catch(readError){console.error('归档冲突后刷新失败',readError);toast('归档目录刷新失败：'+readError.message);}
      return false;
    }finally{
      // All UI controls must be painted after ownership is released, on both
      // success and conflict/failed-refresh paths (including single-item actions).
      sessionOrganizationBusy=false;
      renderSessions();
    }
}
async function applySessionBulkAction({archived,groupId=null}){
    if(sessionOrganizationBusy)return toast('上一项归档操作还在保存，请完成后再试');
    const ids=[...sessionBulkSelected];
    if(!ids.length)return toast('请先勾选需要整理的剧情');
    const modeIds=new Set(sessions.filter(s=>Boolean(sessionOrganization?.placements?.[s.id]?.archived)===(sessionListMode==='archived')).map(s=>s.id));
    const missing=ids.filter(id=>!modeIds.has(id));
    if(missing.length)return toast(`有 ${missing.length} 项剧情选择已失效，整批取消；请清空后重新勾选`);
    if(!confirm(`${archived?'归档／移动':'恢复'}选中的 ${ids.length} 段剧情？\n只更改收纳目录，不删除消息、Memory 或面具。`))return;
    const result=await applySessionOrganizationAction({type:'place-sessions',ids,archived,groupId:archived?groupId:null});
    if(result){sessionBulkSelected.clear();renderSessions();toast(`已${archived?'整理':'恢复'} ${ids.length} 段剧情`);}
}
function toggleSessionBulkMode(){
    if(sessionOrganizationBusy)return toast('归档正在保存，请完成后再切换批量模式');
    sessionBulkMode=!sessionBulkMode;sessionBulkSelected.clear();renderSessions();
}
function setSessionListMode(mode){
    if(mode!== 'active' && mode!=='archived')return;
    if(sessionOrganizationBusy)return toast('归档正在保存，请完成后再切换列表');
    if(sessionListMode!==mode){
        if(sessionBulkMode&&sessionBulkSelected.size)toast('已切换进行中／归档列表，原批量选择已清空，避免混合操作');
        sessionBulkSelected.clear();sessionListMode=mode;
    }
    renderSessions();
}
function sessionGroupNameRequest(old=''){
    const name=prompt(old?'重命名剧情分类':'新建剧情分类（不会改动剧情内容）',old);
    if(name===null)return null;
    const text=name.trim();if(!text||text.length>60){toast('分类名称为 1–60 个字');return null;}
    return text;
}
async function addSessionGroup(){const name=sessionGroupNameRequest();if(name===null)return;
    const id='sg_'+(globalThis.crypto?.randomUUID?.().replace(/-/g,'')||Date.now().toString(36)+Math.random().toString(36).slice(2));
    if(await applySessionOrganizationAction({type:'create-group',id,name}))sessionOpenGroups.add(id);
    renderSessions();
}
async function renameSessionGroup(group){const name=sessionGroupNameRequest(group.name);if(name!==null)await applySessionOrganizationAction({type:'rename-group',id:group.id,name});}
async function deleteSessionGroup(group){if(!confirm(`删除「${group.name}」分类？\n分类里的所有剧情仍保留为已归档，并转入「未分类」。`))return;
    await applySessionOrganizationAction({type:'delete-group',id:group.id});}
function sessionMaskTag(id,type){
    const prefix=type==='user'?'User':'Char';
    if(!id)return `${prefix}：未挂载`;
    const mask=masks.find(x=>x.id===id);
    if(!mask)return `${prefix}：面具已失效`;
    if(mask.type!==type)return `${prefix}：类型不匹配（${mask.name}）`;
    return `${prefix}：${mask.name}${mask.enabled===false?'（已停用）':''}`;
}
let sessionActionMenu=null;
function closeSessionActionMenu(restoreFocus=false){
    if(!sessionActionMenu)return;
    const {menu,trigger,row,events,topLayer}=sessionActionMenu;
    sessionActionMenu=null;
    events.abort();
    if(topLayer&&menu.matches(':popover-open'))menu.hidePopover();
    menu.classList.add('hidden');
    menu.removeAttribute('id');
    menu.removeAttribute('style');
    row.classList.remove('session-menu-open','session-menu-inline');
    trigger.setAttribute('aria-expanded','false');
    trigger.removeAttribute('aria-controls');
    if(restoreFocus&&trigger.isConnected&&!document.querySelector('dialog[open],.modal:not(.hidden):not([hidden])'))trigger.focus({preventScroll:true});
}
function openSessionActionMenu(menu,trigger,row,list){
    if(sessionActionMenu?.trigger===trigger){closeSessionActionMenu(true);return;}
    closeSessionActionMenu();
    const drawer=qs('session-drawer'),viewport=window.visualViewport;
    const events=new AbortController(),{signal}=events;
    const topLayer=typeof menu.showPopover==='function'&&typeof menu.hidePopover==='function'&&CSS.supports('selector(:popover-open)');
    sessionActionMenu={menu,trigger,row,events,topLayer};
    menu.id='session-action-menu';
    menu.toggleAttribute('popover',topLayer);
    if(topLayer)menu.setAttribute('popover','manual');
    row.classList.toggle('session-menu-inline',!topLayer);
    row.classList.add('session-menu-open');
    menu.classList.remove('hidden');
    trigger.setAttribute('aria-expanded','true');
    trigger.setAttribute('aria-controls',menu.id);
    if(topLayer){
        try{menu.showPopover();}catch(error){closeSessionActionMenu(true);toast('剧情菜单无法打开：'+error.message);return;}
        if(!menu.matches(':popover-open')){closeSessionActionMenu(true);return;}
        menu.addEventListener('toggle',()=>{if(!menu.matches(':popover-open'))closeSessionActionMenu();},{signal});
    }
    function position(){
        const panel=drawer.getBoundingClientRect(),port=list.getBoundingClientRect(),anchor=trigger.getBoundingClientRect();
        const x=viewport?.offsetLeft||0,y=viewport?.offsetTop||0;
        const left=Math.max(panel.left,x),right=Math.min(panel.right,x+(viewport?.width||innerWidth));
        const top=Math.max(panel.top,y),bottom=Math.min(panel.bottom,y+(viewport?.height||innerHeight));
        const anchorTop=Math.max(anchor.top,port.top,top),anchorBottom=Math.min(anchor.bottom,port.bottom,bottom);
        const anchorRight=Math.min(anchor.right,port.right,right);
        const gap=6;
        if(anchorBottom<=anchorTop||anchorRight<=Math.max(anchor.left,port.left,left)||bottom-top<=2*gap||right-left<=2*gap){
            closeSessionActionMenu();return false;
        }
        menu.style.setProperty('--mima-session-menu-width',`${right-left-2*gap}px`);
        menu.style.maxHeight=`${bottom-top-2*gap}px`;
        // The browser paints the original menu above both scrollports.
        const {height:h,width:w}=menu.getBoundingClientRect();
        const below=bottom-anchorBottom-gap,above=anchorTop-top-gap;
        const preferred=below>=h||below>=above?anchorBottom+gap:anchorTop-h-gap;
        menu.style.left=`${Math.max(left+gap,Math.min(anchorRight-w,right-gap-w))}px`;
        menu.style.top=`${Math.max(top+gap,Math.min(preferred,bottom-gap-h))}px`;
        return true;
    }
    if(topLayer&&!position())return;
    const firstAction=menu.querySelector('button');
    if(!topLayer)firstAction?.scrollIntoView({block:'nearest'});
    firstAction?.focus({preventScroll:true});
    const outside=event=>{if(!trigger.contains(event.target)&&!menu.contains(event.target))closeSessionActionMenu();};
    document.addEventListener('pointerdown',outside,{capture:true,signal});
    document.addEventListener('focusin',outside,{signal});
    const escape=event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeSessionActionMenu(true);}};
    menu.addEventListener('keydown',escape,{signal});
    trigger.addEventListener('keydown',escape,{signal});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)closeSessionActionMenu();},{signal});
    window.addEventListener('pagehide',()=>closeSessionActionMenu(),{signal});
    if(!topLayer)return;
    let frame=0;
    const positionAfterLayout=()=>{
        if(!frame)frame=requestAnimationFrame(()=>{frame=0;position();});
    };
    signal.addEventListener('abort',()=>cancelAnimationFrame(frame),{once:true});
    for(const scroller of [drawer,list])scroller.addEventListener('scroll',positionAfterLayout,{passive:true,signal});
    window.addEventListener('resize',positionAfterLayout,{signal});
    viewport?.addEventListener('resize',positionAfterLayout,{signal});
    viewport?.addEventListener('scroll',positionAfterLayout,{passive:true,signal});
}
function renderSessions(){
    const box=qs('session-list');if(!box)return;
    closeSessionActionMenu();
    box.replaceChildren();
    const org=sessionOrganization||{version:1,revision:0,groups:[],placements:{}};
    const archivedOf=s=>org.placements[s.id]?.archived===true;
    const countArchived=sessions.filter(archivedOf).length;
    const modeActive=qs('session-tab-active'),modeArchive=qs('session-tab-archived');
    if(modeActive){modeActive.textContent=`进行中 ${sessions.length-countArchived}`;modeActive.setAttribute('aria-pressed',String(sessionListMode==='active'));}
    if(modeArchive){modeArchive.textContent=`已归档 ${countArchived}`;modeArchive.setAttribute('aria-pressed',String(sessionListMode==='archived'));}
    const query=sessionSearchTerm.trim().toLocaleLowerCase();
    const visible=sessions.filter(s=>(archivedOf(s)===(sessionListMode==='archived'))&&
        (!query||[s.title,sessionMaskTag(s.loadedUserMaskId,'user'),sessionMaskTag(s.loadedCharMaskId,'character')].join(' ').toLocaleLowerCase().includes(query)));
    // A background refresh must never rewrite a selection the owner already made.
    // Explicit active/archived mode switches clear the set in setSessionListMode().
    const modeIds=new Set(sessions.filter(s=>archivedOf(s)===(sessionListMode==='archived')).map(s=>s.id));
    const updateSelectionUI=()=>{
      const current=visible.filter(s=>sessionBulkSelected.has(s.id)).length;
      const missing=[...sessionBulkSelected].filter(id=>!modeIds.has(id)).length;
      const hidden=sessionBulkSelected.size-current-missing;
      const count=qs('session-bulk-count');if(count)count.textContent=`已选 ${sessionBulkSelected.size} 段 · 当前筛选 ${current}/${visible.length} 段 · 隐藏选择 ${hidden} 段${missing?` · ⚠ ${missing} 项选择已失效，请清空后重选`:''}`;
      for(const row of box.querySelectorAll('.session-item[data-session-id]')){
        const selected=sessionBulkSelected.has(row.dataset.sessionId);
        row.classList.toggle('is-selected',selected);
        const cb=row.querySelector('.session-bulk-checkbox');if(cb)cb.checked=selected;
        const choose=row.querySelector('.session-open');if(choose&&sessionBulkMode){choose.setAttribute('aria-pressed',String(selected));choose.setAttribute('aria-label',`${selected?'取消选择':'选择'}剧情：${row.dataset.sessionTitle}`);}
      }
      const all=qs('session-bulk-all'),inverse=qs('session-bulk-invert'),clear=qs('session-bulk-clear'),apply=qs('session-bulk-apply'),restore=qs('session-bulk-restore');
      const remove=qs('session-bulk-delete');if(remove)remove.disabled=!sessionBulkSelected.size||sessionOrganizationBusy;
      if(all)all.disabled=!visible.length||sessionOrganizationBusy;
      if(inverse)inverse.disabled=!visible.length||sessionOrganizationBusy;
      if(clear)clear.disabled=!sessionBulkSelected.size||sessionOrganizationBusy;
      if(apply)apply.disabled=!sessionBulkSelected.size||sessionOrganizationBusy;
      if(restore)restore.disabled=!sessionBulkSelected.size||sessionOrganizationBusy;
      for(const groupButton of box.querySelectorAll('[data-bulk-group-select]'))groupButton.disabled=sessionOrganizationBusy;
    };
    const bulkToggle=qs('session-bulk-toggle'),bulkActions=qs('session-bulk-actions');
    qs('session-bulk-selection')?.classList.toggle('hidden',!sessionBulkMode);
    qs('session-drawer')?.classList.toggle('bulk-active',sessionBulkMode);
    if(bulkToggle){bulkToggle.setAttribute('aria-pressed',String(sessionBulkMode));bulkToggle.textContent=sessionBulkMode?'✓ 退出批量':'☑ 批量';bulkToggle.onclick=toggleSessionBulkMode;}
    if(bulkActions){
      bulkActions.classList.toggle('hidden',!sessionBulkMode);
      const all=qs('session-bulk-all'),inverse=qs('session-bulk-invert'),clear=qs('session-bulk-clear'),group=qs('session-bulk-group'),apply=qs('session-bulk-apply'),restore=qs('session-bulk-restore');
      if(all)all.onclick=()=>{if(sessionOrganizationBusy)return;for(const s of visible)sessionBulkSelected.add(s.id);updateSelectionUI();};
      if(inverse)inverse.onclick=()=>{if(sessionOrganizationBusy)return;for(const s of visible){if(sessionBulkSelected.has(s.id))sessionBulkSelected.delete(s.id);else sessionBulkSelected.add(s.id);}updateSelectionUI();};
      if(clear)clear.onclick=()=>{if(sessionOrganizationBusy)return;sessionBulkSelected.clear();updateSelectionUI();};
      if(group){const old=group.value;group.replaceChildren(new Option('未分类',''),...org.groups.map(g=>new Option(g.name,g.id)));if(org.groups.some(g=>g.id===old))group.value=old;group.disabled=sessionOrganizationBusy;group.title=sessionListMode==='active'?'批量归档到分类':'把已归档剧情移动到分类';}
      if(apply){apply.textContent=sessionListMode==='active'?'归档选中剧情':'移动选中剧情';apply.disabled=!sessionBulkSelected.size||sessionOrganizationBusy;apply.onclick=()=>applySessionBulkAction({archived:true,groupId:group?.value||null});}
      if(restore){restore.classList.toggle('hidden',sessionListMode!=='archived');restore.disabled=!sessionBulkSelected.size||sessionOrganizationBusy;restore.onclick=()=>applySessionBulkAction({archived:false});}
      const remove=qs('session-bulk-delete');if(remove){remove.disabled=!sessionBulkSelected.size||sessionOrganizationBusy;remove.onclick=mimaBulkDeleteSessions;}
    }
    function item(s){
        const archived=archivedOf(s),place=org.placements[s.id]||{},row=document.createElement('article');
        row.className='session-item'+(s.id===currentSessionId?' active':'')+(sessionBulkSelected.has(s.id)&&sessionBulkMode?' is-selected':'');
        row.dataset.sessionId=s.id;row.dataset.sessionTitle=s.title;
        const open=document.createElement('button');open.type='button';open.className='session-open';
        open.setAttribute('aria-label',`打开剧情：${s.title}`);
        const userTag=sessionMaskTag(s.loadedUserMaskId,'user'),charTag=sessionMaskTag(s.loadedCharMaskId,'character');
        open.innerHTML=`<span class="session-name">${escapeHtml(s.title)}</span><span class="session-mask-label" title="${escapeHtml(userTag)}">${escapeHtml(userTag)}</span><span class="session-mask-label" title="${escapeHtml(charTag)}">${escapeHtml(charTag)}</span><span class="session-meta">${escapeHtml(canonLabel(s.canonLevel||'alternate'))} · ${s.messageCount||0} 条 · 📚 ${(s.worldbookIds||[]).length}${archived?' · 已归档':''}</span>`;
        const choose=()=>{if(sessionOrganizationBusy)return;
          if(sessionBulkSelected.has(s.id))sessionBulkSelected.delete(s.id);else sessionBulkSelected.add(s.id);
          updateSelectionUI();
        };
        open.onclick=sessionBulkMode?choose:()=>openSession(s.id,true);
        if(sessionBulkMode){open.setAttribute('aria-pressed',String(sessionBulkSelected.has(s.id)));open.setAttribute('aria-label',`选择剧情：${s.title}`);}
        if(sessionBulkMode){
          const selectLabel=document.createElement('label');selectLabel.className='session-bulk-choice';
          const cb=document.createElement('input');cb.type='checkbox';cb.className='session-bulk-checkbox';cb.checked=sessionBulkSelected.has(s.id);cb.disabled=sessionOrganizationBusy;
          cb.setAttribute('aria-label',`选择剧情：${s.title}`);
          cb.onchange=()=>{if(sessionOrganizationBusy)return;if(cb.checked)sessionBulkSelected.add(s.id);else sessionBulkSelected.delete(s.id);updateSelectionUI();};
          selectLabel.appendChild(cb);row.appendChild(selectLabel);
        }
        const actions=document.createElement('div');actions.className='session-actions';
        const more=document.createElement('button');more.type='button';more.className='session-more';more.textContent='⋯';
        more.setAttribute('aria-label',`管理剧情：${s.title}`);more.setAttribute('aria-expanded','false');
        const menu=document.createElement('div');menu.className='session-action-menu hidden';
        menu.setAttribute('role','group');menu.setAttribute('aria-label',`管理剧情：${s.title}`);
        more.onclick=()=>openSessionActionMenu(menu,more,row,box);
        const command=(label,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=()=>{closeSessionActionMenu(true);fn();};menu.appendChild(b);};
        command('编辑标题',()=>openSessionHistoryEditor(s.id));
        command(archived?'取消归档':'归档剧情',()=>applySessionOrganizationAction({type:'place-session',id:s.id,archived:!archived,groupId:null}));
        if(archived){
          const label=document.createElement('label');label.className='session-group-select-label';label.textContent='移动到分类';
          const select=document.createElement('select');select.setAttribute('aria-label',`移动「${s.title}」到分类`);
          const groups=[{id:'',name:'未分类'},...org.groups];
          for(const g of groups){const opt=document.createElement('option');opt.value=g.id;opt.textContent=g.name;select.appendChild(opt);}
          select.value=place.groupId||'';
          select.onchange=async()=>{const groupId=select.value||null;closeSessionActionMenu(true);await applySessionOrganizationAction({type:'place-session',id:s.id,archived:true,groupId});};
          label.appendChild(select);menu.appendChild(label);
        }
        command('删除剧情…',()=>deleteSessionFromHistory(s.id));
        actions.append(more,menu);
        row.append(open);
        if(sessionBulkMode)command('打开剧情',()=>openSession(s.id,true));
        row.append(actions);
        row.addEventListener('click',e=>{if(sessionBulkMode&&e.target===row)choose();});
        return row;
    }
    if(sessionListMode==='active'){
      for(const s of visible)box.appendChild(item(s));
    }else{
      const groups=[...org.groups].sort((a,b)=>a.order-b.order).map(g=>({id:g.id,name:g.name,group:g}));
      groups.push({id:'ungrouped',name:'未分类',group:null});
      for(const group of groups){
        const members=visible.filter(s=>(org.placements[s.id]?.groupId||'ungrouped')===group.id);
        const allCount=sessions.filter(s=>archivedOf(s)&&(org.placements[s.id]?.groupId||'ungrouped')===group.id).length;
        if(query&&!members.length)continue;
        const section=document.createElement('section');section.className='session-folder';
        const header=document.createElement('div');header.className='session-folder-header';
        const toggle=document.createElement('button');toggle.type='button';toggle.className='session-folder-toggle';
        const expanded=sessionOpenGroups.has(group.id)||(query&&members.length>0);
        const arrow=document.createElement('span');arrow.className='session-folder-arrow';arrow.textContent='▸';arrow.setAttribute('aria-hidden','true');
        toggle.append(arrow,document.createTextNode(` ${group.name} (${allCount})`));
        toggle.setAttribute('aria-expanded',String(!!expanded));
        toggle.onclick=()=>{if(sessionOpenGroups.has(group.id))sessionOpenGroups.delete(group.id);else sessionOpenGroups.add(group.id);renderSessions();};
        header.appendChild(toggle);
        if(sessionBulkMode&&members.length){const selectGroup=document.createElement('button');selectGroup.type='button';selectGroup.className='session-folder-tool session-select-group';selectGroup.textContent='选本组';
          selectGroup.dataset.bulkGroupSelect=group.id;selectGroup.onclick=()=>{if(sessionOrganizationBusy)return;for(const s of members)sessionBulkSelected.add(s.id);updateSelectionUI();};header.appendChild(selectGroup);}
        if(group.group){const rename=document.createElement('button');rename.type='button';rename.className='session-folder-tool';rename.textContent='改名';rename.setAttribute('aria-label',`重命名分类${group.name}`);rename.onclick=()=>renameSessionGroup(group.group);
          const del=document.createElement('button');del.type='button';del.className='session-folder-tool';del.textContent='删除';del.setAttribute('aria-label',`删除分类${group.name}`);del.onclick=()=>deleteSessionGroup(group.group);header.append(rename,del);}
        section.appendChild(header);
        if(expanded){const contents=document.createElement('div');contents.className='session-folder-items';for(const s of members)contents.appendChild(item(s));
          if(!members.length){const empty=document.createElement('p');empty.className='session-empty';empty.textContent=query?'这个分类没有匹配的剧情':'这个分类还没有剧情';contents.appendChild(empty);}
          section.appendChild(contents);}
        box.appendChild(section);
      }
      const add=document.createElement('button');add.className='session-new-folder';add.type='button';add.textContent='＋ 新建归档分类';add.onclick=addSessionGroup;box.appendChild(add);
    }
    updateSelectionUI();
    if(!visible.length){const empty=document.createElement('p');empty.className='session-empty';empty.textContent=query?'没有匹配的剧情，可清除搜索重试':sessionListMode==='archived'?'还没有归档剧情。进行中列表里可将旧剧情归档。':'还没有进行中的剧情，可新建或到已归档查看。';box.prepend(empty);}
    window.MimaNativePolish?.content(box);
}
async function createSession(){
    if(sessionCreationBusy)return;
    const manualTitle=qs('new-session-title')?.value?.trim()||'';
    const mode=qs('new-session-mode').value||'tavern';
    if(!newSessionTemplateChoiceVerified){toast('设置模板库还未成功读取，请确认模板后再创建剧情');return;}
    const templateId=qs('new-session-template')?.value||'';
    if(templateId&&templateId===newSessionTemplateMissingId){toast('原模板已经不存在，请重新选择后创建；没有替你换成其他模板');return;}
    const selectedTemplate=templateId?settingTemplateCache.find(t=>t.id===templateId):null;
    if(templateId&&!selectedTemplate){toast('所选模板未核实，请刷新模板列表再创建剧情');return;}
    // Template title patterns are finalized inside the atomic creation transaction,
    // so another tab cannot make our displayed sequence number stale.
    const title=manualTitle;
    const sessionTitlePattern=globalNewSessionTitle();
    const button=qs('new-session-create');sessionCreationBusy=true;
    if(button){button.disabled=true;button.textContent='正在创建剧情…';}
    let createdId=null;
    try{
      const res=await fetchStory('/sessions','POST',{...(templateId?{settingTemplateId:templateId,expectedTemplateRevision:selectedTemplate.revision}:{}),title,sessionTitlePattern,mode,characterMode:mode,canonLevel:'alternate',enabledPersonaSources:{userPersona:false,longTermMemory:false},enabledContextSources:{storySummary:true,recentMessages:true,telegramContext:false,vectorMemory:false},promptSettings:{recentMessageLimit:34,worldbookBudgetChars:16000,summaryEnabled:true,pinnedFactsEnabled:true}});
      if(!res?.success||typeof res.data?.id!=='string'||!res.data.id)throw Error(res?.msg||'剧情创建未获得有效保存回执');
      createdId=res.data.id;
      // POST is the durable creation boundary. Never call the entire seven-library
      // loadAll() as a condition for navigating into an already-created session.
      closeNewSessionModal(true);qs('new-session-title').value='';renderNewSessionTitleHint();
      const opened=await openSession(createdId,true);
      if(!opened)throw Error('剧情已保存，但新会话详情暂时无法读取');
      try{await refreshSessionSummaryList();}catch(e){console.error('新剧情已打开，但列表刷新失败',e);toast('剧情已创建并打开；列表稍后可刷新');}
      if(!templateId)openSettings('roles');
      return createdId;
    }catch(e){
      console.error('新建剧情阶段失败',{createdId,error:e});
      toast(createdId?`剧情已创建（ID：${createdId}），但打开时出错：${e.message}。请从剧情列表重新进入，不要重复创建。`:'新建剧情未确认成功：'+e.message);
      if(createdId){try{await refreshSessionSummaryList();}catch(readError){console.error('已创建剧情的列表核对失败',readError);}}
      return createdId;
    }finally{sessionCreationBusy=false;if(button){button.disabled=false;button.textContent='创建并进入';}}
}
async function openSession(id, close=true){
    closeSessionActionMenu();
    const epoch=++sessionNavigationEpoch,deletedAtStart=sessionDeletionEpochs.get(id)||0;
    r19EndReadingRestore();
    const res=await fetchStory(`/sessions/${encodeURIComponent(id)}/canonical-view`);
    if(epoch!==sessionNavigationEpoch||deletedAtStart!==(sessionDeletionEpochs.get(id)||0))return null; // Newer navigation or confirmed deletion owns the page.
    if(!res.success||res.data?.id!==id){toast(res.msg||'打开剧情失败：返回了不同的会话');return null;}
    const switched=currentSessionId!==id;if(switched)nativePlayEpoch++;
    if(switched){preserveComposerDraft(currentSessionId);r19PersistReading(currentSessionId);window.MimaNativeHistoryWindow?.reset();window.MimaReadingPaper?.suspend();}
    if(switched)closeGenerationTaskViewer();
    currentSessionId=id;currentSessionData=res.data;
    if(switched)retireSessionCss(id);
    try{localStorage.setItem(R19_LAST_SESSION,id);}catch(e){console.error('最近剧情偏好保存失败',{sessionId:id,error:e});}
    window.MimaChatWallpaper?.onSession?.(id);
    if(close)closeDrawer();refreshHeader();
    const rememberedAnchor=r19SavedReading(id,res.data);
    const appearance=applyCustomCss();
    const view=refreshChatBox(rememberedAnchor?{readerAnchorLite:rememberedAnchor,readerAppearance:appearance,scrollToBottom:false}:{scrollToBottom:true});
    if(switched){restoreComposerDraft(id);}else{preserveComposerDraft(id);}
    restoreGenerationView();
    updateGenerationTaskViewerShortcut();
    // The renderer commits the transcript independently of late display jobs.
    await Promise.all([appearance,view]);
    if(epoch!==sessionNavigationEpoch||currentSessionId!==id||deletedAtStart!==(sessionDeletionEpochs.get(id)||0))return null;
    syncHistoryPresentationCompatibility();
    renderSessions();if(isSettingsOpen())await renderSettings();
    return res.data;
}
async function patchCurrent(patch, quiet=false,{paint=true}={}){
    const targetSessionId=currentSessionId;
    if(!targetSessionId)return null;
    const res=await fetchStory(`/sessions/${encodeURIComponent(targetSessionId)}`,'PATCH',patch);
    if(!res.success||res.data?.id!==targetSessionId){toast(res.msg||'保存失败：会话数据不一致');return null;}
    if(targetSessionId===currentSessionId){
        currentSessionData=res.data;
        try{await refreshSessionSummaryList()}
        catch(e){console.error('会话变更已保存，但列表读取失败',{targetSessionId,error:e});toast('设置已保存，但会话列表刷新失败；未覆盖存档');}
        if(targetSessionId===currentSessionId){refreshHeader();if(paint)await applyCustomCss();if(!quiet&&isSettingsOpen())await renderSettings();}
    }
    return res.data;
}
async function refreshSessionSummaryList(){
    const deletedAtStart=new Map(sessionDeletionEpochs),result=await fetchStory('/sessions');
    if(!result.success||!Array.isArray(result.data))throw new Error('E_SESSION_LIST_UNVERIFIED: '+(result.msg||'会话列表读取失败'));
    sessions=result.data.filter(s=>(sessionDeletionEpochs.get(s.id)||0)===(deletedAtStart.get(s.id)||0));renderSessions();
}
function confirmedSingleDelete(receipt,expectedId){
 const data=receipt?.data;
 return receipt?.success===true&&data?.deleted===true&&
   (data.id===undefined||data.id===expectedId);
}
// One post-commit settlement for both single-delete entry points. Never let a
// late canonical-view response publish a deleted owner or overwrite another tab.
function settleDeletedSessions(ids,verifiedOrganization=null){
 for(const id of ids)MimaUiDrafts.removeOwner(id);if(ids.includes(mimaSettingsDraftView?.owner))mimaSettingsDraftView=null;
    const deleted=new Set(ids);
    for(const id of deleted)sessionDeletionEpochs.set(id,(sessionDeletionEpochs.get(id)||0)+1);
    sessions=sessions.filter(s=>!deleted.has(s.id));
    if(verifiedOrganization?.version===1&&Number.isSafeInteger(verifiedOrganization.revision)&&verifiedOrganization.placements&&typeof verifiedOrganization.placements==='object')
        sessionOrganization=verifiedOrganization;
    for(const id of deleted)sessionBulkSelected.delete(id);
    try{const recent=localStorage.getItem(R19_LAST_SESSION);if(deleted.has(recent))localStorage.removeItem(R19_LAST_SESSION);}
    catch(e){console.error('已删除剧情的最近使用记录清理失败',{ids:[...deleted],error:e});}
    const visibleDeleted=deleted.has(currentSessionId);
    if(visibleDeleted){
        // The ID-scoped deletion epoch invalidates A. Do not invalidate an
        // unrelated B that the user has already opened and is still loading.
        currentSessionId=null;currentSessionData=null;
        window.MimaChatWallpaper?.onSession?.(null);
        closeGenerationTaskViewer();restoreGenerationView();
        refreshHeader();refreshChatBox();restoreComposerDraft(null);
    }
    renderSessions();
    if(visibleDeleted)void applyCustomCss().catch(e=>console.error('剧情已删除，但清理旧外观失败',e));
    return visibleDeleted;
}
async function deleteCurrentSession(){
    const targetSessionId=currentSessionId;
    if(!targetSessionId||!confirm('确定删除这个剧情 Session（剧情会话）？此操作不可撤销。'))return;
    const result=await fetchStory(`/sessions/${encodeURIComponent(targetSessionId)}`,'DELETE');
    if(!confirmedSingleDelete(result,targetSessionId))return toast(result.msg||'删除未确认，原剧情未从列表移除');
    const visibleDeleted=settleDeletedSessions([targetSessionId],result.data.organization);
    if(visibleDeleted)closeSettings();
    toast('剧情已删除 ✓');
}
function openSessionHistoryEditor(id){const old=sessions.find(x=>x.id===id);if(!old)return;editorState={type:'session-history',id,old};qs('editor-title').textContent='编辑历史剧情';qs('editor-eyebrow').textContent='STORY HISTORY（历史剧情）';qs('editor-body').innerHTML=`<label class="form-label">剧情标题</label><input id="session-history-title" class="field" value="${escapeHtml(old.title||'')}"><p class="helper">这里只修改剧情标题，不会改动剧情消息、角色、世界书、预设、正则或其他存档内容。</p>`;setupEditorButtons(()=>deleteSessionFromHistory(id),saveSessionHistoryEditor);showEditorModal()}
async function saveSessionHistoryEditor(){
 const id=editorState?.id;if(!id)return;const old=sessions.find(x=>x.id===id);
 const title=qs('session-history-title').value.trim()||old?.title||'未命名咪嘛宇宙';
 const res=await fetchStory(`/sessions/${encodeURIComponent(id)}`,'PATCH',{title});if(!res.success)return toast(res.msg||'剧情标题保存失败');
 if(old)old.title=res.data?.title||title;
 if(currentSessionId===id&&currentSessionData){currentSessionData.title=res.data?.title||title;refreshHeader();}
 closeEditor();renderSessions();toast('历史剧情标题已保存 ✓');
}
async function deleteSessionFromHistory(id){
 const old=sessions.find(x=>x.id===id);if(!old)return;
 if(!confirm(`确定删除「${old.title||'未命名咪嘛宇宙'}」？\n\n这会删除该剧情会话与其中的消息，操作不可撤销；角色卡、世界书、预设、正则和 CSS 库不会一起删除。`))return;
 const res=await fetchStory(`/sessions/${encodeURIComponent(id)}`,'DELETE');
 if(!confirmedSingleDelete(res,id))return toast(res.msg||'删除剧情未确认，请刷新列表');
 if(editorState?.type==='session-history'&&editorState.id===id)closeEditor();
 settleDeletedSessions([id],res.data.organization);toast('历史剧情已删除 ✓');
}
function exportCurrentSession(){if(currentSessionData)downloadJson(`${currentSessionData.title||'咪嘛馆剧情'}.mimatavern-story.json`,currentSessionData)}
function exportStoryTranscript(kind='txt'){
    try{
        if(!currentSessionData)throw new Error('尚未打开剧情');
        const transcript=window.MimaStoryTranscriptExport.build(currentSessionData,{narrativeOnly:kind==='narrative',resources:{regexPacks,presets}});
        if(!transcript.messages.length)throw new Error(transcript.warnings?.length?'正文范围无法确认，未导出档案内容；可另选完整剧情导出':'当前剧情没有可导出的对话正文');
        const filename=(currentSessionData.title||'咪嘛馆剧情');
        if(kind==='txt'||kind==='narrative')downloadText(`${filename}.${kind==='narrative'?'仅正文':'纯剧情'}.txt`, '\uFEFF'+window.MimaStoryTranscriptExport.toText(transcript),'text/plain;charset=utf-8');
        else if(kind==='json')downloadJson(`${filename}.纯剧情.json`,transcript);
        else throw new Error('不支持的剧情导出格式');
        if(transcript.warnings?.length)toast(kind==='narrative'?'有 '+transcript.warnings.length+' 条正文范围不完整，仅保留可确认正文，跳过说明已写入文件':'有 '+transcript.warnings.length+' 条栏位未解码，导出已保留原文并标注');
    }catch(e){console.error('[StoryTranscriptExport] failed',e);toast('纯剧情导出失败：'+(e?.message||e));}
}
function chooseSessionImport(){qs('session-file-input').value='';qs('session-file-input').click()}
async function importSessionFile(file){
 if(!file)return;let committed=null;
 try{
  const raw=JSON.parse(await file.text()),source=raw.data||raw;
  const res=await fetchStory('/sessions/import','POST',source);
  if(!res.success)throw new Error(res.msg||'导入失败');
  committed=res.data;
  try{await refreshSessionSummaryList();}catch(e){console.error('E_STORY_IMPORT_LIST_REFRESH',e);toast('剧情已导入，但历史列表刷新失败；存档仍保留');}
  const opened=await openSession(committed.id,true);
  if(!opened)toast('剧情已导入，暂未自动打开；可从历史剧情进入');
  else toast('已导入剧情 '+committed.title+([source.promptSettings?.storyMemoryPolicy?.mode,source.promptSettings?.storyMemoryPolicy?.mergeMode].includes('auto')?'，自动分段或归并已改为确认后执行。':' ✓'));
 }catch(e){toast(`${committed?'剧情已导入，但后续显示失败':'剧情导入失败'}：${e.message}`)}
}

function currentChar(){return masks.find(x=>x.id===currentSessionData?.loadedCharMaskId)||null}
function currentUser(){return masks.find(x=>x.id===currentSessionData?.loadedUserMaskId)||null}
function refreshHeader(){
    scheduleRequestTokenEstimate();
    const char=currentChar(); qs('current-character').textContent=char?.name||'未挂载角色';
    qs('current-title').textContent=currentSessionData?.title||'欢迎来到咪嘛馆';
    const av=qs('top-avatar'); av.replaceChildren(); const showGothicMark=()=>{const img=document.createElement('img');img.className='mima-gothic-mark';img.src='./assets/mima-gothic-heart.png';img.alt='';img.draggable=false;av.replaceChildren(img);};if(char?.avatar){const img=document.createElement('img');img.decoding='async';img.alt='';
      img.onerror=()=>{if(img.parentElement===av){img.remove();showGothicMark();}};
      img.src=char.avatar;av.appendChild(img);
    }else showGothicMark();
    const mountedBooks=(currentSessionData?.worldbookIds||[]).map(id=>worldbooks.find(w=>w.id===id)).filter(Boolean);
    const ribbon=qs('context-ribbon');
    if(currentSessionData&&(char||mountedBooks.length)){ribbon.classList.remove('hidden');ribbon.textContent=`独立宇宙 · ${char?char.name:'未挂角色'}${mountedBooks.length?` · 📚 ${mountedBooks.map(w=>w.name).join(' / ')}`:''}`;ribbon.classList.toggle('mima-ribbon-with-character',!!char)}
    else {ribbon.textContent='';ribbon.classList.add('hidden');}
    ribbon.setAttribute('role','button');ribbon.setAttribute('tabindex','0');
    ribbon.setAttribute('aria-label','点击收起或展开独立宇宙信息');ribbon.classList.toggle('mima-ribbon-collapsed',ribbon.dataset.collapsed==='true');
    ribbon.setAttribute('aria-expanded',String(ribbon.dataset.collapsed!=='true'));
    ribbon.onclick=e=>{if(e.target.closest('button'))return;toggleContextRibbon();};
    ribbon.onkeydown=e=>{if((e.key==='Enter'||e.key===' ')&&e.target===ribbon){e.preventDefault();toggleContextRibbon();}};
    // Durable memory jobs are separate from Direct Reply. Never block chat
    // while reading review debt, and never treat a failed IDB read as empty.
    refreshMemoryDebtRibbon(currentSessionId).catch(e=>console.warn('Memory debt UI failed',{sessionId:currentSessionId,error:e.message}));
}
let memoryRibbonGeneration=0;
async function refreshMemoryDebtRibbon(sessionId){
    const generation=++memoryRibbonGeneration;if(!sessionId)return;
    let pending=[],loadError=null;
    try{
        const jobs=await Promise.all(['rolling','facts','core'].map(k=>MimaLocalStore.getMemoryJob(sessionId,k)));
        pending=jobs.filter(job=>job&&['needs_review','interrupted','failed','aborted'].includes(job.status));
    }catch(e){loadError=e;}
    if(generation!==memoryRibbonGeneration||sessionId!==currentSessionId)return;
    if(!loadError&&!pending.length)return;
    const ribbon=qs('context-ribbon');if(!ribbon)return;
    ribbon.classList.remove('hidden');
    const status=document.createElement('span');
    status.textContent=loadError?' · 剧情记忆状态无法读取，请检查任务记录。':` · 剧情记忆有 ${pending.length} 项失败或待恢复任务，原始剧情已保留。`;
    ribbon.appendChild(status);
    const open=document.createElement('button');open.type='button';open.className='tool-mini';open.textContent='查看记忆';
    open.addEventListener('click',()=>openSettings('memory'));ribbon.appendChild(open);
}

function toggleContextRibbon(){const ribbon=qs('context-ribbon');if(!ribbon)return;const collapsed=!(ribbon.dataset.collapsed==='true');ribbon.dataset.collapsed=collapsed?'true':'';ribbon.classList.toggle('mima-ribbon-collapsed',collapsed);ribbon.setAttribute('aria-expanded',String(!collapsed));}
// R19 semantic reading position: scrollTop is only a last-resort fallback.
// Switching modes changes grid rows, padding and the visibility of message headers.
// One owner coordinates the layout change and invalidates stale scroll writes.
let readingMode=false,readingLastTap=0,readingTouchStart=null,readingLastTapPoint=null;
let readingLayoutEpoch=0,readingGestureSuppression=null,readingHintTimer=null;
function r19ReaderMessage(box,id){
    if(!id)return null;
    const fromRender=r19RenderState.nodes.get(id)?.el;
    if(fromRender?.parentElement===box)return fromRender;
    for(const child of box.children)if(child.matches?.('article.message')&&child.dataset.msgId===id)return child;
    return null;
}
function r19ReaderTextPath(node,article){
    const path=[];for(let p=node;p&&p!==article;p=p.parentNode){
        const parent=p.parentNode;if(!parent)return null;
        path.push(Array.prototype.indexOf.call(parent.childNodes,p));
    }
    return path.reverse();
}
function r19ReaderResolveText(article,path){
    if(!Array.isArray(path))return null;
    let node=article;for(const i of path){node=node?.childNodes?.[i];if(!node)return null;}
    return node?.nodeType===Node.TEXT_NODE?node:null;
}
function r19ReaderCharRect(node,offset,range){
    if(!node?.length)return null;
    const at=Math.min(node.length-1,Math.max(0,offset));
    range.setStart(node,at);range.setEnd(node,at+1);
    const rect=range.getBoundingClientRect();
    return rect.height>0&&Number.isFinite(rect.top)?rect:null;
}
function r19ReaderCharNearY(node,targetY,range){
    let lo=0,hi=node.length-1,found=hi;
    // A binary search over text positions is bounded even for long Safe HTML prose.
    while(lo<=hi){const mid=(lo+hi)>>>1,rect=r19ReaderCharRect(node,mid,range);
        if(!rect)return null;
        if(rect.bottom>=targetY){found=mid;hi=mid-1;}else lo=mid+1;
    }
    return found;
}
function r19CaptureImmersiveAnchor(box){
    const rect=box.getBoundingClientRect(),y=rect.top+Math.min(85,Math.max(24,rect.height*.15));
    const anchor={sessionId:currentSessionId,navEpoch:sessionNavigationEpoch,
        messageId:null,messageOffset:0,scrollTop:box.scrollTop,
        textPath:null,textOffset:null,textViewportY:null,textWitness:null};
    // Do not let the first *partly* visible message own an anchor located
    // inside the next message. A top-edge message estimate is only a fallback.
    let selected=null;
    const x=rect.left+rect.width*.52;
    for(const px of [.52,.28,.75]){
      const hitX=rect.left+rect.width*px;
      for(const hit of document.elementsFromPoint?.(hitX,y)||[]){
        const article=hit.closest?.('article.message');
        if(article?.parentElement===box&&article.dataset.msgId){selected=article;break;}
      }
      if(selected)break;
    }
    if(!selected&&window.MimaNativeHistoryWindow?.monotoneFor(box)){
      // Use binary geometry only when the history viewport has verified the
      // order. A theme can move block articles out of source order too.
      const children=box.children;let low=0,high=children.length;
      while(low<high){const mid=(low+high)>>>1;
        if(children[mid].getBoundingClientRect().bottom>y)high=mid;else low=mid+1;}
      const candidate=children[low];
      if(candidate?.matches?.('article.message')&&candidate.getBoundingClientRect().top<=y)selected=candidate;
    }
    if(selected){anchor.messageId=selected.dataset.msgId;
        anchor.messageOffset=selected.getBoundingClientRect().top-rect.top;}
    else{
        const base=r19CaptureReadingAnchor(box);
        anchor.messageId=base?.id||null;anchor.messageOffset=base?.offset||0;
    }
    const article=selected||r19ReaderMessage(box,anchor.messageId);if(!article)return anchor;
    const content=article.querySelector('.msg-content')||article;
    const caret=document.caretPositionFromPoint?.(x,y)||document.caretRangeFromPoint?.(x,y);
    const caretNode=caret?.offsetNode||caret?.startContainer;
    if(caretNode?.nodeType===Node.TEXT_NODE&&content.contains(caretNode)&&caretNode.length){
        const range=document.createRange(),offset=Math.min(caretNode.length-1,Math.max(0,caret.offset??caret.startOffset??0));
        const c=r19ReaderCharRect(caretNode,offset,range),path=r19ReaderTextPath(caretNode,article);
        if(c&&path&&c.bottom>=rect.top&&c.top<=rect.bottom){
            anchor.textPath=path;anchor.textOffset=offset;anchor.textViewportY=c.top-rect.top;
            anchor.textWitness=caretNode.textContent.slice(Math.max(0,offset-12),offset+16);
            anchor.textWitnessLead=Math.min(12,offset);
            return anchor;
        }
    }
    // A background, image, or author-defined overlay can hide the caret hit.
    // The fallback checks only the visible message, not all 600 history records.
    const walker=document.createTreeWalker(content,NodeFilter.SHOW_TEXT);
    const range=document.createRange();let best=null,bestDistance=Infinity,scanned=0;
    for(let node=walker.nextNode();node&&scanned<12000;node=walker.nextNode(),scanned++){
        if(!node.length||!node.textContent.trim()||node.parentElement?.closest('script,style,[hidden]'))continue;
        range.selectNodeContents(node);
        const r=range.getBoundingClientRect();
        if(!r.height||r.bottom<rect.top||r.top>rect.bottom)continue;
        const distance=r.top>y?r.top-y:r.bottom<y?y-r.bottom:0;
        if(distance<bestDistance){best=node;bestDistance=distance;if(!distance)break;}
    }
    if(best){const index=r19ReaderCharNearY(best,y,range);
        const c=index===null?null:r19ReaderCharRect(best,index,range);
        const path=r19ReaderTextPath(best,article);
        if(c&&path){anchor.textPath=path;anchor.textOffset=index;anchor.textViewportY=c.top-rect.top;
            anchor.textWitness=best.textContent.slice(Math.max(0,index-12),index+16);
            anchor.textWitnessLead=Math.min(12,index);
        }
    }
    return anchor;
}
function r19RestoreImmersiveAnchor(box,anchor){
    if(!anchor||anchor.sessionId!==currentSessionId||anchor.navEpoch!==sessionNavigationEpoch)return false;
    const article=r19ReaderMessage(box,anchor.messageId),rect=box.getBoundingClientRect();
    if(article&&anchor.textPath){
        const node=r19ReaderResolveText(article,anchor.textPath);
        if(node&&node.length){const range=document.createRange();let offset=anchor.textOffset;
            // A regenerated/edited paragraph must not silently turn a text offset
            // into an unrelated passage. Prefer a matching witness, else message fallback.
            if(anchor.textWitness){const lead=anchor.textWitnessLead||0;
                if(node.textContent.slice(Math.max(0,offset-lead),Math.max(0,offset-lead)+anchor.textWitness.length)!==anchor.textWitness){
                    const at=node.textContent.indexOf(anchor.textWitness);
                    if(at>=0)offset=at+lead;else offset=null;
                }
            }
            const c=offset===null?null:r19ReaderCharRect(node,offset,range);
            if(c){MimaHistoryNavigator.scrollByVisual(box,c.top-rect.top-anchor.textViewportY);return true;}
        }
    }
    // The renderer can wrap the same prose in new Safe HTML nodes. Resolve by
    // a short text witness before falling back to the top of a long message.
    if(article&&anchor.textWitness){
        const walker=document.createTreeWalker(article.querySelector('.msg-content')||article,NodeFilter.SHOW_TEXT);
        let visited=0;for(let node=walker.nextNode();node&&visited++<12000;node=walker.nextNode()){
            const at=node.textContent.indexOf(anchor.textWitness);
            if(at<0)continue;
            const range=document.createRange(),c=r19ReaderCharRect(node,at+(anchor.textWitnessLead||0),range);
            if(c){MimaHistoryNavigator.scrollByVisual(box,c.top-rect.top-anchor.textViewportY);return true;}
        }
    }
    if(article){MimaHistoryNavigator.scrollByVisual(box,article.getBoundingClientRect().top-rect.top-anchor.messageOffset);return true;}
    // No matching canonical message (e.g. deleted while transitioning).
    // Never read a stale previous-session offset as if it were a new message.
    if(!anchor.messageId){window.MimaScrollState.writeTop(box,anchor.scrollTop,'readingRestore');return true;}
    return false;
}
function setImmersiveReading(on){
    const box=qs('story-chat-box');if(!box||on===readingMode)return;
    if(on)closeSessionActionMenu();
    const anchor=r19CaptureImmersiveAnchor(box),owner=++readingLayoutEpoch;
    r19EndReadingRestore();
    readingLastTap=0;readingLastTapPoint=null;readingTouchStart=null;
    if(on&&document.activeElement?.closest?.('.composer-shell'))document.activeElement.blur();
    readingMode=!!on;document.body.classList.toggle('mima-reading-mode',readingMode);
    window.MimaReadingPaper?.layoutChanged();
    const hint=qs('mima-reading-hint');if(readingHintTimer)clearTimeout(readingHintTimer);
    if(hint){hint.hidden=!readingMode;if(readingMode){hint.textContent='沉浸阅读中 · 双击屏幕恢复界面';
        readingHintTimer=setTimeout(()=>{if(readingMode&&owner===readingLayoutEpoch)hint.hidden=true;},2200);}}
    // Force the actual CSS layout before restoring the *same passage*.
    // This is not a delayed scrollTop replay and runs at most once per mode change.
    r19RestoreImmersiveAnchor(box,anchor);
    const restoredTop=box.scrollTop,sessionId=currentSessionId,navEpoch=sessionNavigationEpoch;
    requestAnimationFrame(()=>{
        if(owner!==readingLayoutEpoch||sessionId!==currentSessionId||navEpoch!==sessionNavigationEpoch)return;
        // A user scroll, live update or navigation after the synchronous restore owns the view.
        if(Math.abs(box.scrollTop-restoredTop)>2)return;
        r19RestoreImmersiveAnchor(box,anchor);
        window.MimaHistoryNavigator?.refreshProgress?.();
    });
}
function r19ReaderInteractiveTarget(target){return target?.closest?.('a,button,input,textarea,select,[contenteditable],label,summary,[role="button"]');}
function setupImmersiveReading(){
    const root=qs('story-chat-box');if(!root)return;
    // Prevent the synthetic click/dblclick of a completed touch gesture from
    // landing on newly unhidden controls. Do not block unrelated later clicks.
    document.addEventListener('click',e=>{
        const guard=readingGestureSuppression;
        if(!guard||performance.now()>guard.until){readingGestureSuppression=null;return;}
        if(Math.abs(e.clientX-guard.x)<32&&Math.abs(e.clientY-guard.y)<32){
            e.preventDefault();e.stopImmediatePropagation();readingGestureSuppression=null;
        }
    },true);
    root.addEventListener('dblclick',e=>{
        // WebKit can select nearby text even when both clicks hit the empty
        // scrollport. Only a double-click on content belongs to selection.
        if(!readingMode||r19ReaderInteractiveTarget(e.target)||
            (e.target!==root&&window.getSelection()?.isCollapsed===false))return;
        e.preventDefault();e.stopPropagation();setImmersiveReading(false);
    });
    root.addEventListener('pointerdown',e=>{if(!readingMode||e.pointerType!=='touch')return;
        readingTouchStart={x:e.clientX,y:e.clientY,scrollTop:root.scrollTop,target:e.target};
    });
    root.addEventListener('pointercancel',()=>{readingTouchStart=null;readingLastTap=0;readingLastTapPoint=null;});
    root.addEventListener('pointerup',e=>{
        if(!readingMode||e.pointerType!=='touch')return;
        const start=readingTouchStart;readingTouchStart=null;
        if(!start||r19ReaderInteractiveTarget(e.target)||r19ReaderInteractiveTarget(start.target)||(window.getSelection()?.isCollapsed===false)||
            Math.abs(e.clientX-start.x)>12||Math.abs(e.clientY-start.y)>12||Math.abs(root.scrollTop-start.scrollTop)>5){
            readingLastTap=0;readingLastTapPoint=null;return;
        }
        const now=performance.now();
        if(now-readingLastTap<320&&readingLastTapPoint&&Math.abs(e.clientX-readingLastTapPoint.x)<28&&Math.abs(e.clientY-readingLastTapPoint.y)<28){
            e.preventDefault();e.stopPropagation();readingGestureSuppression={x:e.clientX,y:e.clientY,until:now+420};
            setImmersiveReading(false);
        }else{readingLastTap=now;readingLastTapPoint={x:e.clientX,y:e.clientY};}
    });
}
// User-facing release notes: once per distinct production release by default.
// Avoid touching Store/History or making automatic announcements mandatory.
const MIMA_RELEASE_VERSION=document.querySelector('meta[name="mima-release"]')?.content||'';
const MIMA_RELEASE_DATE=document.querySelector('meta[name="mima-release-date"]')?.content||'';
const MIMA_RELEASE_LABEL=[MIMA_RELEASE_VERSION||'未标记',MIMA_RELEASE_DATE].filter(Boolean).join(' · ');
const MIMA_RELEASE_NOTES_SEEN='mima-release-notes-seen:'+MIMA_RELEASE_VERSION;
const MIMA_RELEASE_NOTES_OPTOUT='mima-release-notes-disable-auto-v1';
let mimaReleaseNoticePreference=null;
function readMimaReleaseNoticePreference(){
 mimaReleaseNoticePreference=localStorage.getItem(MIMA_RELEASE_NOTES_OPTOUT)==='1';
 return mimaReleaseNoticePreference;
}
function syncMimaReleaseNoticeOptOut(readFailed=false){
 const unknown=mimaReleaseNoticePreference===null;
 for(const input of qsa('#mima-release-note-optout,#mima-updates-optout')){
   input.checked=mimaReleaseNoticePreference===true;
   input.indeterminate=unknown;
   input.disabled=unknown;
 }
 for(const note of qsa('[data-mima-release-pref-status]')){
   note.hidden=!readFailed;
   note.querySelector('span').textContent=readFailed?(unknown?'无法读取自动提醒设置。':'暂时无法读取自动提醒设置，仍显示上次确认值。'):'';
 }
}
function refreshMimaReleaseNoticePreference(){
 try{readMimaReleaseNoticePreference();}
 catch(e){syncMimaReleaseNoticeOptOut(true);return false;}
 syncMimaReleaseNoticeOptOut();return true;
}
function openMimaReleaseNotice(){
 const el=qs('mima-release-note-modal');if(!el)return;
 qs('mima-release-note-version').textContent=MIMA_RELEASE_LABEL;
 refreshMimaReleaseNoticePreference();
 el.classList.remove('hidden');
 try{localStorage.setItem(MIMA_RELEASE_NOTES_SEEN,'1')}catch(e){console.warn('更新公告已显示，但已读标记未能保存',e)}
}
function closeMimaReleaseNotice(){qs('mima-release-note-modal')?.classList.add('hidden')}
function setMimaReleaseNoticeOptOut(value){
 if(!refreshMimaReleaseNoticePreference()){toast('自动提醒设置未保存：无法读取原设置');return false;}
 try{
   localStorage.setItem(MIMA_RELEASE_NOTES_OPTOUT,value?'1':'0');
 }catch(e){toast('自动提醒设置未保存：'+e.message);return false;}
 mimaReleaseNoticePreference=!!value;
 syncMimaReleaseNoticeOptOut();return true;
}
function maybeShowMimaReleaseNotice(){
 if(!MIMA_RELEASE_VERSION||!mimaStartupReady||isSettingsOpen()||document.visibilityState==='hidden'||generationOwners.size)return;
 // A first-time user may have no API yet. Wait for the first-run sheet or
 // another modal to close without conditioning the notice on API settings.
 if(document.querySelector('.modal:not(.hidden)'))return;
 try{if(!refreshMimaReleaseNoticePreference()||mimaReleaseNoticePreference||localStorage.getItem(MIMA_RELEASE_NOTES_SEEN)==='1')return;
   openMimaReleaseNotice();
 }catch(e){console.warn('更新公告读取失败，未阻碍咪嘛馆启动',e)}
}
function renderMimaUpdatesTab(box){
 box.innerHTML=`<section class="settings-section"><h3>咪嘛馆更新说明</h3><p class="helper">当前版本 ${escapeHtml(MIMA_RELEASE_LABEL)}</p><button class="ghost-btn" onclick="openMimaReleaseNotice()">看看这次更新了什么</button><label class="check-row"><input id="mima-updates-optout" type="checkbox" aria-describedby="mima-updates-pref-status" onchange="setMimaReleaseNoticeOptOut(this.checked)">以后不再自动弹出更新公告</label><div class="helper" id="mima-updates-pref-status" data-mima-release-pref-status hidden><span role="status"></span> <button type="button" class="ghost-btn" onclick="refreshMimaReleaseNoticePreference()">重新读取</button></div></section>`;
 refreshMimaReleaseNoticePreference();
}
let mimaSettingsDraftView=null;
function settingsFieldValues(root){return [...root.querySelectorAll('input[id],textarea[id],select[id]')].filter(el=>el.type!=='file'&&!el.readOnly).map(el=>[el.id,el.type==='checkbox'||el.type==='radio'?el.checked:el.value]);}
function captureSettingsDraft(flush=false){
 const view=mimaSettingsDraftView;if(!view||!view.box.isConnected)return;
 const values=settingsFieldValues(view.box),base=new Map(view.base),changed=values.some(([id,value])=>base.get(id)!==value);
 if(changed)MimaUiDrafts.put(view.key,{base:view.base,values,scroll:view.box.scrollTop},{immediate:flush});else MimaUiDrafts.remove(view.key);
}
function bindSettingsDraft(tab,owner){
 if(!['api','context','memory','roles'].includes(tab)){mimaSettingsDraftView=null;return;}
 const box=qs('settings-content'),key='settings:'+(tab==='api'?'device':owner||'none')+':'+tab,base=settingsFieldValues(box),record=MimaUiDrafts.get(key);
 mimaSettingsDraftView={box,key,base,owner};
 if(record){const old=new Map(record.base),draft=new Map(record.values),now=new Map(base);let edits=0,conflicts=0;
  for(const [id,value]of draft){if(old.get(id)===value||now.get(id)===value)continue;const el=qs(id);if(!el||!box.contains(el))continue;if(now.get(id)!==old.get(id))conflicts++;if(el.type==='checkbox'||el.type==='radio')el.checked=!!value;else el.value=value;edits++;}
  if(edits){const note=document.createElement('div');note.className='mima-draft-note';note.setAttribute('role','status');note.textContent=conflicts?'已保存内容也有变化；已保留你的草稿，保存前请核对修改。':'已恢复尚未保存的修改。';const discard=document.createElement('button');discard.type='button';discard.className='tool-mini';discard.textContent='放弃草稿，读取已保存内容';discard.onclick=()=>{MimaUiDrafts.remove(key);mimaSettingsDraftView=null;renderSettings();};note.append(discard);box.prepend(note);box.scrollTop=record.scroll||0;}else MimaUiDrafts.remove(key);
 }
 if(!box.dataset.mimaDraftBound){box.dataset.mimaDraftBound='1';box.addEventListener('input',()=>captureSettingsDraft());box.addEventListener('change',()=>captureSettingsDraft());}
}
function renderSettings(){captureSettingsDraft();const tab=settingsTab,owner=currentSessionId,pending=renderSettingsContent(),epoch=settingsRenderEpoch;return pending.then(result=>{if(tab===settingsTab&&owner===currentSessionId&&epoch===settingsRenderEpoch&&isSettingsOpen()){MimaSettingsLayout.enhance(tab);bindSettingsDraft(tab,owner);scheduleSettingsChrome();window.MimaNativePolish?.layout(qs('settings-content'));window.MimaNativePolish?.layout(qs('settings-modal')?.querySelector('.settings-tabs'));}return result;}).catch(error=>{r19Lifecycle('settings_render_error',{tab:settingsTab,message:String(error?.message||error).slice(0,250)});console.error('设置渲染失败',error);toast('设置显示失败：'+error.message);return false;});}

let settingsChromeFrame=0;
function scheduleSettingsChrome(){
 if(settingsChromeFrame)return;
 window.MimaPerfDiagnostics?.trace('raf.settingsChrome');
 settingsChromeFrame=requestAnimationFrame(()=>{
  settingsChromeFrame=0;if(!isSettingsOpen())return;
  const strip=qs('settings-modal')?.querySelector('.settings-tabs');
  const active=strip?.querySelector('button.active');
  const groups=qs('mima-settings-directory');
  if(groups)window.MimaUiIcons?.decorate(groups);
  if(!active||strip.hidden)return;
  const outer=strip.getBoundingClientRect(),inner=active.getBoundingClientRect();
  const shift=inner.left-outer.left-(outer.width-inner.width)/2;
  if(Math.abs(shift)>.5)strip.scrollLeft+=shift;
 });
}
async function renderSettingsContent(){
    // Do not revoke the epoch of a genuine template-library response while its
    // committed save is re-rendering. A background settings refresh previously
    // incremented the epoch then skipped rendering, leaving only "正在读取…".
    const liveTemplateEditor=qs('settings-content')?.querySelector('.mima-template-editor');
    if(settingsTab==='templates'&&(templateSaveBusy||templateMutationBusy||(templateEditorDirty&&liveTemplateEditor)))return;
    MimaSettingsLayout.directory(settingsTab);
    const renderEpoch=++settingsRenderEpoch;
    qsa('.settings-tabs button').forEach(b=>b.classList.toggle('active',b.dataset.tab===settingsTab));
    syncAppearancePreviewMode(settingsTab==='appearance');
    const box=qs('settings-content');
    if(settingsTab==='png-resources'){Promise.resolve(renderPngResourcesTab(box)).finally(()=>window.MimaNativePolish?.content(box));return;}
    if(settingsTab==='templates'){
      // Session / background updates may call renderSettings while a template
      // is being edited. Preserve the live draft rather than reloading it.
      if((templateEditorDirty||templateSaveBusy||templateMutationBusy)&&box.querySelector('.mima-template-editor'))return;
      void renderSettingTemplatesTab(box).finally(()=>window.MimaNativePolish?.content(box));return;
    }
    if(!currentSessionData&&!['appearance','api','data','diagnostics','performance','templates','updates','regex'].includes(settingsTab)){box.innerHTML='<div class="empty-state"><p>选择一种方式开始。</p><div class="toolbar"><button class="primary-btn" onclick="openNewSessionModal()">开始新剧情</button><button class="ghost-btn" onclick="MimaCompatUI.open()">🎴 尝试解析 SillyTavern 角色卡</button></div></div>';return}
    if(settingsTab==='roles')renderRolesTab(box);
    else if(settingsTab==='worldbook')renderWorldbookTab(box);
    else if(settingsTab==='presets')renderPresetsTab(box);
    else if(settingsTab==='regex')renderRegexTab(box);
    else if(settingsTab==='context')renderContextTab(box);
    else if(settingsTab==='memory')renderMemoryTab(box);
    else if(settingsTab==='appearance')return renderAppearanceTab(box,renderEpoch);
    else if(settingsTab==='api')renderApiTab(box);
    else if(settingsTab==='prompt')renderPromptTab(box);
    else if(settingsTab==='diagnostics')renderDiagnosticsTab(box);
    else if(settingsTab==='performance')renderPerformanceTab(box);
    else if(settingsTab==='updates')renderMimaUpdatesTab(box);
    else if(settingsTab==='data')return renderDataTab(box,renderEpoch);
}

function optionList(items, selected, placeholder){return `<option value="">${escapeHtml(placeholder)}</option>`+items.map(x=>`<option value="${escapeHtml(x.id)}" ${x.id===selected?'selected':''}>${escapeHtml(x.name)}</option>`).join('')}
function canonLabel(v){return({temporary:'temporary（临时）',alternate:'alternate（平行）',soft:'soft（软设定）',core:'core（核心）'}[v]||`${v||'alternate'}（设定层级）`)}
function presetTypeLabel(v){return({style:'style（风格）',format:'format（格式）',behavior:'behavior（行为）',model:'model（模型）'}[v]||`${v||'style'}（类型）`)}
function positionLabel(v){return({front:'front（前）',middle:'middle（中）',back:'back（后）'}[v]||`${v||'middle'}（位置）`)}
// Local-only Persona library classification: this state never enters a model request.
const personaLibraryView={character:{search:'',remark:null},user:{search:'',remark:null}};
function renderPersonaLibraryFilter(root,items,type){
    const v=personaLibraryView[type],remarks=[...new Set(items.map(x=>String(x.remark||'').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh'));
    if(v.remark!==null&&!remarks.includes(v.remark))v.remark=null;
    root.innerHTML='';
    const bar=document.createElement('div');bar.className='persona-library-filter';
    const search=document.createElement('input');search.type='search';search.className='field';search.placeholder='搜索名称或备注';search.setAttribute('aria-label','搜索'+(type==='user'?'用户人设':'角色卡')+'名称或备注');search.value=v.search;
    const filter=document.createElement('select');filter.className='field';filter.setAttribute('aria-label','按备注筛选'+(type==='user'?'用户人设':'角色卡'));
    // The select uses an index domain independent of user-authored text.
    const all=document.createElement('option');all.value='';all.textContent='全部备注';filter.appendChild(all);
    for(const [index,remark] of remarks.entries()){const option=document.createElement('option');option.value=String(index+1);option.textContent=remark;filter.appendChild(option)}
    filter.value=v.remark===null?'':String(remarks.indexOf(v.remark)+1);
    search.addEventListener('input',()=>{v.search=search.value;renderPersonaLibraryCards(type)});
    filter.addEventListener('change',()=>{v.remark=filter.value===''?null:(remarks[Number(filter.value)-1]??null);renderPersonaLibraryCards(type)});
    bar.append(search,filter);root.appendChild(bar);
}
function renderPersonaLibraryCards(type){
    const items=masks.filter(x=>(x.type==='user'?'user':'character')===type),v=personaLibraryView[type];
    const text=v.search.trim().toLocaleLowerCase();
    const filtered=items.filter(x=>(v.remark===null||String(x.remark||'').trim()===v.remark)&&(!text||[x.name,x.remark].some(t=>String(t||'').toLocaleLowerCase().includes(text))));
    const root=qs(type==='user'?'user-card-grid':'char-card-grid');
    if(root){renderMaskCards(root,filtered,type,items.length>0);window.MimaNativePolish?.content(root);}
}
function renderRolesTab(box){
    const chars=masks.filter(m=>m.type!=='user'), users=masks.filter(m=>m.type==='user');
    box.innerHTML=`
      <section class="settings-section"><h3>当前挂载</h3><p class="helper">角色卡和 User Persona（用户人设）只作用于这个剧情 Session（剧情会话）；不同宇宙可以挂不同的人。</p>
      <div class="mount-row">
       <div class="mount-box"><label class="form-label"><span class="mima-gothic-inline-icon" aria-hidden="true"></span> Character（角色）</label><select id="mount-char" class="field">${optionList(chars,currentSessionData.loadedCharMaskId,'不挂载角色卡')}</select></div>
       <div class="mount-box"><label class="form-label">👤 User Persona（用户人设）</label><select id="mount-user" class="field">${optionList(users,currentSessionData.loadedUserMaskId,'不挂载 User Persona（用户人设）')}</select></div>
      </div><div class="toolbar"><button class="primary-btn" onclick="saveRoleMounts()">应用挂载</button>${currentChar()?.firstMessage&&!(currentSessionData.messages||[]).length?'<button class="ghost-btn" onclick="insertCharacterOpening()">✦ 插入角色开场白</button>':''}</div></section>
      <section class="settings-section"><h3>角色卡库</h3><div class="toolbar"><button class="ghost-btn" onclick="openMaskEditor('character')">＋ 新建角色卡</button><button class="ghost-btn" onclick="choosePersonaImport('character')">⇧ 导入 PNG（角色卡） / TXT / JSON</button></div><div id="char-persona-filter"></div><div id="char-card-grid" class="card-grid"></div></section>
      <section class="settings-section"><h3>User Persona（用户人设）库</h3><div class="toolbar"><button class="ghost-btn" onclick="openMaskEditor('user')">＋ 新建 User Persona（用户人设）</button><button class="ghost-btn" onclick="choosePersonaImport('user')">⇧ 导入 TXT（文本） / JSON（数据）</button></div><div id="user-persona-filter"></div><div id="user-card-grid" class="card-grid"></div></section>`;
    renderPersonaLibraryFilter(qs('char-persona-filter'),chars,'character');renderPersonaLibraryFilter(qs('user-persona-filter'),users,'user');
    renderPersonaLibraryCards('character');renderPersonaLibraryCards('user');
}
function renderMaskCards(root,items,type,hasOriginalItems=false){
    root.innerHTML='';
    if(!items.length){root.innerHTML='<div class="row-sub">'+(hasOriginalItems?'没有符合搜索或备注筛选的 Persona。':'这里还是空的。')+'</div>';return}
    items.forEach(m=>{
        const mounted=(type==='user'?currentSessionData?.loadedUserMaskId:currentSessionData?.loadedCharMaskId)===m.id;
        const div=document.createElement('div');div.className=`library-card ${mounted?'mounted':''}`;
        const remark=String(m.remark||'').trim();
        div.innerHTML=`<div class="card-title"><span>${escapeHtml(m.name)}</span>${mounted?'<span class="tag">已挂载</span>':''}</div>${remark?`<div class="persona-remark-line"><span class="tag">备注</span><span>${escapeHtml(remark)}</span></div>`:''}<div class="card-desc">${escapeHtml(String(m.description||m.content||'暂无简介').slice(0,180))}</div><div class="card-actions"><button class="ghost-btn" data-mima-action="mount">${mounted?'卸下':'挂载'}</button><button class="ghost-btn" data-mima-action="edit">编辑</button><button class="ghost-btn" data-mima-action="export">导出</button></div>`;
        mimaBindResourceActions(div,{mount:()=>mountMask(type,m.id),edit:()=>openMaskEditor(type,m.id),export:()=>exportMask(m.id)});root.appendChild(div);
    });
}
// Keep an unapplied mount choice and the current filters when one card changes.
// Rebuilding the whole Roles tab here would silently reset the user's selection
// and recreate every card even though only one Persona was committed.
function refreshPersonaLibraryAfterSave(type){
    if(settingsTab!=='roles'||!isSettingsOpen())return;
    for(const [kind,selectId] of [['character','mount-char'],['user','mount-user']]){
        const select=qs(selectId);if(!select)continue;
        const rows=masks.filter(row=>(row.type==='user'?'user':'character')===kind);
        const wanted=new Map(rows.map(row=>[row.id,row.name]));
        const existing=new Map(Array.from(select.options).filter(option=>option.value).map(option=>[option.value,option]));
        for(const [id,option] of existing){if(!wanted.has(id))option.remove();}
        for(const [id,name] of wanted){
            let option=existing.get(id);
            if(!option){option=document.createElement('option');option.value=id;select.appendChild(option);}
            if(option.textContent!==name)option.textContent=name;
        }
    }
    const rows=masks.filter(row=>(row.type==='user'?'user':'character')===type);
    const filter=qs(type==='user'?'user-persona-filter':'char-persona-filter');
    if(filter)renderPersonaLibraryFilter(filter,rows,type);
    renderPersonaLibraryCards(type);
}
async function saveRoleMounts(){await patchCurrent({loadedCharMaskId:qs('mount-char').value||null,loadedUserMaskId:qs('mount-user').value||null});refreshChatBox()}
async function mountMask(type,id){const key=type==='user'?'loadedUserMaskId':'loadedCharMaskId';const now=currentSessionData?.[key];await patchCurrent({[key]:now===id?null:id});refreshChatBox()}
async function insertCharacterOpening(){const c=currentChar(),sessionId=currentSessionId;if(!c?.firstMessage||!sessionId)return;const res=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/opening`,'POST',{content:c.firstMessage});if(res.success){if(currentSessionId===sessionId){currentSessionData=res.data;closeSettings();refreshChatBox();}else toast('开场白已保存到原剧情，当前剧情未改变');}else toast(res.msg||'插入失败')}

function openMaskEditor(type,id=null){
    const old=id?masks.find(x=>x.id===id):null;
    if(id&&!old){toast('人设已不存在，不能打开旧编辑');return;}
    const m=old||{name:'',description:'',content:'',scenario:'',firstMessage:'',exampleDialogue:'',creatorNotes:'',avatar:'',aliases:[],tags:[]};
    // Embedded PNG avatars can be multi-megabyte data: URLs. Keep those bytes
    // in the original record, never in an editable input attribute or HTML parser.
    const embeddedAvatar=typeof m.avatar==='string'&&/^data:image\//i.test(m.avatar);
    editorState={type:'mask',maskType:type,id,old,saving:false,embeddedAvatar,
      expectedMaskToken:id?window.MimaLocalStore.maskCasToken(old):null};
    qs('editor-title').textContent=id?`编辑 ${old?.name||'Persona（人设）'}`:(type==='user'?'新建 User Persona（用户人设）':'新建 Character Card（角色卡）');
    qs('editor-eyebrow').textContent=type==='user'?'USER PERSONA（用户人设）':'CHARACTER CARD（角色卡）';
    // Build only the small form skeleton. Filling textarea.value directly avoids
    // allocating an escaped copy + giant HTML string + parser DOM copy of every
    // long Persona field when opening the editor on memory-constrained devices.
    qs('editor-body').innerHTML=`<div class="form-grid">
      <div><label class="form-label">名称</label><input id="mask-name" class="field"></div>
      <div><label class="form-label">头像 URL（链接，可选）</label><input id="mask-avatar" class="field">${embeddedAvatar?'<div class="row-sub">当前已保存内嵌头像；留空会保留原图。填写新链接可替换。</div><label class="check-row"><input type="checkbox" id="mask-avatar-remove"> 移除当前内嵌头像</label>':''}</div>
      <div class="form-full"><label class="form-label">备注（仅用于库内分类，不发送给模型）</label><input id="mask-remark" class="field" placeholder="例如：校园线、待完善、常用设定"><div class="row-sub">备注会显示在卡片上，可搜索和筛选；不会进入任何提示词。下方「简介」仍属于原有的人设资料。</div></div>
      <div class="form-full"><label class="form-label">简介</label><textarea id="mask-description" class="field textarea"></textarea></div>
      <div class="form-full"><label class="form-label">Persona（核心设定）</label><textarea id="mask-content" class="field textarea tall"></textarea></div>
      ${type==='character'?`<div class="form-full"><label class="form-label">Scenario（场景设定）</label><textarea id="mask-scenario" class="field textarea"></textarea></div><div class="form-full"><label class="form-label">First Message（开场白）</label><textarea id="mask-first" class="field textarea"></textarea></div><div class="form-full"><label class="form-label">Example Dialogue（示例对话）</label><textarea id="mask-example" class="field textarea"></textarea></div><div class="form-full"><label class="form-label">Creator Notes（创作者备注）</label><textarea id="mask-notes" class="field textarea"></textarea></div>`:''}
      <div><label class="form-label">Aliases（别名，逗号分隔）</label><input id="mask-aliases" class="field"></div>
      <div><label class="form-label">Tags（标签，逗号分隔）</label><input id="mask-tags" class="field"></div></div>`;
    const values={'mask-name':m.name||'','mask-avatar':embeddedAvatar?'':m.avatar||'',
      'mask-remark':m.remark||'','mask-description':m.description||'',
      'mask-content':m.content||'','mask-aliases':arr(m.aliases).join(', '),
      'mask-tags':arr(m.tags).join(', '),
      ...(type==='character'?{'mask-scenario':m.scenario||'','mask-first':m.firstMessage||'',
        'mask-example':m.exampleDialogue||'','mask-notes':m.creatorNotes||''}:{})};
    for(const [key,value]of Object.entries(values))qs(key).value=value;
    setupEditorButtons(id?()=>deleteMask(id):null,saveMaskEditor);
    showEditorModal();
}
async function saveMaskEditor(){
 const edit=editorState;if(edit?.type!=='mask'||edit.saving||edit.__editorDeletePending)return;
 const type=edit.maskType;
 // Read all fields first. Blurring iOS's focused editor must never replace the submitted text.
 const avatarInput=qs('mask-avatar').value.trim();
 const keepEmbedded=!!(edit.id&&edit.embeddedAvatar&&!avatarInput&&!qs('mask-avatar-remove')?.checked);
 // PATCH merges unchanged fields from the stored card. Do not serialize a large
 // embedded avatar through the request merely to say "keep it".
 const body={type,name:qs('mask-name').value.trim()||'未命名 Persona',remark:qs('mask-remark').value,description:qs('mask-description').value,content:qs('mask-content').value,aliases:csv(qs('mask-aliases').value),tags:csv(qs('mask-tags').value)};
 if(!keepEmbedded)body.avatar=avatarInput;
 else body.compactUnchangedAvatarReceipt=true;
 if(edit.id)body.expectedMaskToken=edit.expectedMaskToken;
 if(type==='character')Object.assign(body,{scenario:qs('mask-scenario').value,firstMessage:qs('mask-first').value,exampleDialogue:qs('mask-example').value,creatorNotes:qs('mask-notes').value});
 edit.saving=true;const saveButton=qs('editor-save');if(saveButton){saveButton.disabled=true;saveButton.textContent='正在保存…';}
 editorSaveStatus('正在安全保存人设…','saving');releaseEditorKeyboardForSave();
 try{
  const path=edit.id?`/masks/${encodeURIComponent(edit.id)}`:'/masks',res=await fetchStory(path,edit.id?'PATCH':'POST',body);
  if(!res?.success){editorSaveStatus('未保存：'+(res?.msg||'存储未确认'),'error');return;}
  // The committed record is authoritative: never re-read seven unrelated large libraries.
  const receipt=res.data;
  // Only a verified compact receipt may inherit the editor's original avatar.
  // The ID and CAS have already been committed in the canonical transaction.
  if(receipt?.avatarUnchanged===true&&(!keepEmbedded||receipt.id!==edit.id||
      Object.prototype.hasOwnProperty.call(receipt,'avatar')||!edit.old?.avatar)){
    editorSaveStatus('提交回执与原头像不一致，请刷新核对，避免覆盖原数据','error');return;
  }
  const saved=receipt?.avatarUnchanged===true
    ?((({avatarUnchanged:_receiptFlag,...data})=>({...data,avatar:edit.old.avatar}))(receipt))
    :receipt;
  if(!saved?.id||(edit.id&&saved.id!==edit.id)||typeof saved.content!=='string'||typeof saved.avatar!=='string'){
    editorSaveStatus('提交返回值不完整，需刷新核对保存结果','error');return;
  }
  const index=masks.findIndex(item=>item.id===saved.id);if(index<0)masks.push(saved);else masks[index]=saved;
  if(editorState===edit){closeEditor();refreshPersonaLibraryAfterSave(type);}
  if(currentSessionData?.loadedCharMaskId===saved.id||currentSessionData?.loadedUserMaskId===saved.id)refreshHeader();
  editorSaveNotice('人设已保存 ✓');
 }catch(error){console.error('E_MASK_EDITOR_SAVE',error);editorSaveStatus('未确认保存：'+String(error?.message||error),'error');}
 finally{edit.saving=false;if(editorState===edit&&saveButton){saveButton.disabled=false;saveButton.textContent='保存';}}
}
async function deleteMask(id){
 if(editorState?.__editorSavePending||editorState?.saving)return toast('保存进行中，暂不能删除');
 if(!confirm('删除这张 Persona 卡？'))return;
 const result=await fetchStory(`/masks/${encodeURIComponent(id)}`,'DELETE');
 if(!confirmedSingleDelete(result,id))return toast('面具删除未确认：'+(result?.msg||'对象已不存在或数据发生变化，请刷新列表'));
 // Canonical delete unlinks mounted masks in the same transaction.
 if(currentSessionData?.loadedCharMaskId===id)currentSessionData.loadedCharMaskId=null;
 if(currentSessionData?.loadedUserMaskId===id)currentSessionData.loadedUserMaskId=null;
 closeEditor();mimaUpdateCommittedResource('mask',id,true);refreshHeader();toast('人设已删除 ✓');
}
function choosePersonaImport(type){pendingPersonaType=type;qs('persona-file-input').value='';qs('persona-file-input').click()}
async function importPersonaFile(file){
    if(!file)return;
    try{
        const extension=file.name.toLowerCase().split('.').pop();
        let data={}, warnings=[];
        if(extension==='png'){
            const card=await MimaPngCardImport.parse(file);
            let avatar='';
            try{avatar=await MimaPngCardImport.avatarDataUrl(card.imageBytes)}catch(e){warnings.push(`头像未保存：${e.message}`)}
            data=MimaPngCardImport.toMask(card,pendingPersonaType,file.name,avatar);
            if(card.extras.length)warnings.push(`此版本尚未自动导入这些扩展字段：${card.extras.join('、')}。原 PNG 请保留。`);
        }else if(extension==='json'){
            const raw=JSON.parse(await file.text()), d=raw.data||raw;
            const desc=d.description||'', personality=d.personality||d.persona||d.content||'';
            data={type:pendingPersonaType,name:d.name||file.name.replace(/\.json$/i,''),description:desc,content:personality,scenario:d.scenario||'',firstMessage:d.first_mes||d.firstMessage||'',exampleDialogue:d.mes_example||d.exampleDialogue||'',creatorNotes:d.creator_notes||d.creatorNotes||'',remark:typeof d.remark==='string'?d.remark:'',avatar:d.avatar||'',tags:d.tags||[],aliases:d.aliases||[],source:'import_json'};
            if(pendingPersonaType==='user')data.content=d.content||d.persona||data.content;
        }else if(extension==='txt'){
            data={type:pendingPersonaType,name:file.name.replace(/\.txt$/i,''),content:await file.text(),source:'import_txt'};
        }else throw new Error('不支持此文件格式。请选择 TXT、JSON 或 PNG 角色卡。');
        const res=await fetchStory('/masks','POST',data);
        if(!res.success)throw new Error(res.msg||'保存角色卡失败');
        mimaUpdateCommittedResource('mask',res.data);toast(`已导入 ${res.data.name} ✓`);
        if(warnings.length)alert(`角色卡「${res.data.name}」已导入，但请留意：\n${warnings.join('\n')}`);
    }catch(e){console.error('角色卡导入失败',e);toast(`角色卡导入失败：${e.message}`)}
}

// PNG Resource Inspector is a review-first import surface. A scan performs no writes.
// Unrecognized or semantically lossy metadata remains fully inspectable and exportable.
function playInspectedPngInCompat(){
    const file=pngResourceInspection?.file;
    if(!file)return toast('请先选择一张 PNG 角色卡。');
    if(typeof MimaCompatUI?.openWithFile!=='function')return toast('角色卡解析功能尚未准备好，请检查脚本是否加载。');
    closeSettings();MimaCompatUI.openWithFile(file).catch(e=>{console.error('Cross-entry handoff failed',e);toast('打开角色卡解析页失败：'+e.message)});
}
function choosePngResourceInspection(){const field=qs('png-inspector-input');if(!field)return;field.value='';field.click();}
async function inspectPngResources(file){
    if(!file)return;
    if(pngResourceBusy)return toast('正在保存上次选择，请完成后再解析文件。');
    pngResourceInspection=null;
    try{
        const parsed=await MimaPngCardImport.inspect(file);
        const resources=MimaPngResourceInspector.discover(parsed);
        pngResourceInspection={parsed,resources,file};
        if(settingsTab==='png-resources'&&isSettingsOpen())renderPngResourcesTab(qs('settings-content'));
        toast(`已扫描 PNG：识别 ${resources.length} 个资源/元数据项目；目前尚未写入存档。`);
    }catch(e){console.error('PNG 资源检查失败',e);toast('PNG 资源检查失败：'+e.message)}
}
function pngResourceCategory(kind){return({character:'角色卡',worldbook:'世界书',preset:'提示词预设',css:'CSS 美化',regex:'正则包',metadata:'PNG 原始文本',unknown:'待人工处理'}[kind]||'原始内容')}
function renderPngResourcesTab(box){
    const info=pngResourceInspection;
    box.innerHTML=`<section class="settings-section"><h3><img src="./assets/mima-gothic-archive.png" class="mima-gothic-ui-icon" alt="" aria-hidden="true" draggable="false"> PNG 资源检查器</h3><p class="helper">只读扫描 PNG 全部文本元数据。先查看资源，再选择保存到咪嘛馆资源库；“同时挂载到当前剧情”默认关闭。未知格式、特殊脚本和无法等价转换的世界书规则只开放查看/导出，不会自动执行或吞掉字段。</p><div class="toolbar"><button class="primary-btn" onclick="choosePngResourceInspection()" ${pngResourceBusy?'disabled':''}>⇧ 选择 PNG 角色卡</button></div>${info?`<p class="helper">文件：${escapeHtml(info.parsed.filename)} · ${info.parsed.metadata.length} 个文本元数据区块 · ${info.resources.length} 个可检查项目</p><button class="primary-btn" onclick="playInspectedPngInCompat()">🎴 用这张卡开始聊天（无需再上传）</button>`:'<p class="row-sub">请选择含角色卡数据的原始 PNG 文件。PNG 截图不会自动伪装成角色卡。</p><button class="ghost-btn" onclick="closeSettings();MimaCompatUI.open()">🎴 尝试解析 SillyTavern 角色卡（PNG / JSON / CHARX）</button>'}</section>`;
    if(!info)return;
    const section=document.createElement('section');section.className='settings-section';
    section.innerHTML='<h3>识别结果 · 逐项选择</h3><p class="helper">只有能够等价转换的项目才可勾选。默认不勾选；重复保存同一资源会产生副本，请先检查列表。</p>';
    const list=document.createElement('div');list.className='entry-list';
    info.resources.forEach((resource,index)=>{
        const item=document.createElement('details');item.className='entry-card png-resource-card';
        const summary=document.createElement('summary');
        const title=document.createElement('strong');title.textContent=`${pngResourceCategory(resource.kind)} · ${resource.name}`;
        const loc=document.createElement('div');loc.className='entry-meta';loc.textContent=`路径：${resource.path} · ${resource.canImport?'支持安全导入':'仅检查和导出'}`;
        summary.append(title,loc);item.appendChild(summary);
        const body=document.createElement('div');body.className='png-resource-body';
        if(resource.warnings.length){const warn=document.createElement('p');warn.className='helper';warn.textContent='⚠ '+resource.warnings.join('；');body.appendChild(warn);}
        const buttons=document.createElement('div');buttons.className='toolbar';
        if(resource.canImport){
            const label=document.createElement('label');label.className='check-row';
            const cb=document.createElement('input');cb.type='checkbox';cb.checked=resource.selected&&!resource.imported;cb.disabled=!!resource.imported||pngResourceBusy;
            cb.addEventListener('change',()=>{resource.selected=cb.checked});
            label.append(cb,document.createTextNode(resource.imported?'已保存到资源库':'勾选导入此资源'));
            buttons.appendChild(label);
        }
        const exportButton=document.createElement('button');exportButton.className='ghost-btn';exportButton.type='button';exportButton.textContent='导出当前项目 JSON';
        exportButton.addEventListener('click',()=>downloadJson(`${resource.kind}-${index+1}.json`,{path:resource.path,source:resource.source,converted:resource.payload,warnings:resource.warnings}));
        buttons.appendChild(exportButton);body.appendChild(buttons);
        const pre=document.createElement('pre');pre.className='prompt-pre png-resource-raw';
        pre.textContent=typeof resource.source==='string'?resource.source:JSON.stringify(resource.source,null,2);
        const raw=document.createElement('details');const rawTitle=document.createElement('summary');rawTitle.textContent='完整内容查看 · 原始字段（仅显示，不执行）';raw.append(rawTitle,pre);body.appendChild(raw);
        item.appendChild(body);list.appendChild(item);
    });
    if(!info.resources.length){const empty=document.createElement('p');empty.className='row-sub';empty.textContent='PNG 中没有找到可识别的文本资源。';list.appendChild(empty)}
    section.appendChild(list);box.appendChild(section);
    const all=document.createElement('section');all.className='settings-section';
    const allDetails=document.createElement('details');allDetails.className='entry-card';
    const allSummary=document.createElement('summary');allSummary.textContent='完整内容查看 · PNG 解码数据（包括全部未知字段）';
    const allPre=document.createElement('pre');allPre.className='prompt-pre png-resource-raw';
    allDetails.append(allSummary,allPre);
    allDetails.addEventListener('toggle',()=>{
        if(allDetails.open&&!allPre.textContent){
            allPre.textContent=JSON.stringify({metadata:info.parsed.metadata,card:info.parsed.card?.raw||info.parsed.rawCard||null,cardError:info.parsed.cardError},null,2);
        }
    });
    all.appendChild(allDetails);box.appendChild(all);
    const actions=document.createElement('section');actions.className='settings-section';
    actions.innerHTML=`<h3>保存与挂载</h3><p class="helper">保存角色、世界书、预设和 CSS 时只创建新记录，不覆盖现有记录。勾选挂载后才修改当前剧情的资源引用。CSS 只挂载聊天范围，不会改全局主题；外来正则不自动启用。</p><label class="check-row"><input id="png-mount-current" type="checkbox" ${info.mountCurrent?'checked':''} ${pngResourceBusy?'disabled':''}> 保存成功后同时挂载当前剧情</label><div class="toolbar"><button class="primary-btn" id="png-save-selected" ${pngResourceBusy?'disabled':''} onclick="savePngSelectedResources()">保存选中的资源</button><button class="ghost-btn" onclick="exportPngInspection()">导出完整解析报告 JSON</button></div>`;
    box.appendChild(actions);
    qs('png-mount-current')?.addEventListener('change',e=>{if(pngResourceInspection)pngResourceInspection.mountCurrent=e.target.checked});
}
function exportPngInspection(){
    const info=pngResourceInspection;if(!info)return toast('请先检查一个 PNG。');
    // Preserve unrecognized data. Explicit export, never automatic writes.
    downloadJson(`${info.parsed.filename.replace(/\.png$/i,'')}-完整解码报告.json`,{
        filename:info.parsed.filename,metadata:info.parsed.metadata,
        card:info.parsed.card?.raw||info.parsed.rawCard||null,cardError:info.parsed.cardError,
        resources:info.resources.map(r=>({kind:r.kind,name:r.name,path:r.path,source:r.source,converted:r.payload,warnings:r.warnings}))
    });
}
async function savePngSelectedResources(){
    const info=pngResourceInspection;
    if(!info||pngResourceBusy)return;
    const chosen=info.resources.filter(r=>r.selected&&r.canImport&&!r.imported);
    if(!chosen.length)return toast('请先勾选可导入的项目。');
    const targetSessionId=currentSessionId,targetNavigation=sessionNavigationEpoch;
    const mount=!!info.mountCurrent;
    if(mount&&['character','css'].some(kind=>chosen.filter(r=>r.kind===kind).length>1))return toast('同时挂载时只能选择一张角色卡和一份聊天 CSS；其他资源可单独保存。');
    if(mount&&!targetSessionId)return toast('没有打开的剧情，无法自动挂载；可以取消挂载仅保存资源。');
    if(mount&&!confirm('确定将选中的 PNG 资源保存并挂载到当前剧情？已有挂载不删除；CSS 将影响当前聊天显示。'))return;
    pngResourceBusy=true;renderPngResourcesTab(qs('settings-content'));
    const successes=[],failures=[],ids={worldbookIds:[],presetIds:[],regexPackIds:[]};
    let charId=null,cssId=null;
    for(const r of chosen){
        try{
            let endpoint='',payload=r.payload;
            if(r.kind==='character'){
                endpoint='/masks';let avatar='';
                try{avatar=await MimaPngCardImport.avatarDataUrl(r.payload.source.imageBytes)}catch(e){console.warn('PNG 头像缩略图失败',e)}
                payload=MimaPngCardImport.toMask(r.payload.source,'character',info.parsed.filename,avatar);
            }else if(r.kind==='worldbook')endpoint='/worldbooks';
            else if(r.kind==='preset')endpoint='/presets';
            else if(r.kind==='css')endpoint='/css-presets';
            else{failures.push(`${r.name}：没有安全适配器`);continue;}
            const result=await fetchStory(endpoint,'POST',payload);
            if(!result.success||!result.data?.id)throw new Error(result.msg||result.code||'资源保存失败');
            r.imported=true;r.selected=false;successes.push(r.name);
            if(r.kind==='character')charId=result.data.id;
            if(r.kind==='css')cssId=result.data.id;
            if(r.kind==='worldbook')ids.worldbookIds.push(result.data.id);
            if(r.kind==='preset')ids.presetIds.push(result.data.id);
        }catch(e){console.error('PNG 资源保存失败',{name:r.name,kind:r.kind,error:e});failures.push(`${r.name}：${e.message}`);break;}
    }
    if(mount&&successes.length){
        try{
            if(currentSessionId!==targetSessionId||sessionNavigationEpoch!==targetNavigation)throw new Error('当前剧情已切换；资源已保存在库中，但没有挂载。');
            const latest=await fetchStory(`/sessions/${encodeURIComponent(targetSessionId)}`);
            if(!latest.success)throw new Error(latest.msg||'读取最新剧情失败，资源保留在库中');
            const patch={};
            for(const key of ['worldbookIds','presetIds','regexPackIds'])if(ids[key].length)patch[key]=[...new Set([...(latest.data[key]||[]),...ids[key]])];
            if(charId)patch.loadedCharMaskId=charId;
            if(currentSessionId!==targetSessionId||sessionNavigationEpoch!==targetNavigation)throw new Error('当前剧情已切换，未挂载；已保存的资源仍在库中');
            if(Object.keys(patch).length){
                const saved=await fetchStory(`/sessions/${encodeURIComponent(targetSessionId)}`,'PATCH',patch);
                if(!saved.success)throw new Error(saved.msg||'挂载失败');
                if(currentSessionId===targetSessionId&&sessionNavigationEpoch===targetNavigation)currentSessionData=saved.data;
            }
            if(cssId){const applied=await applySavedCssResource(cssId,{id:targetSessionId,epoch:targetNavigation});if(applied?.status!=='APPLIED')throw new Error('CSS 已保存到库，尚未挂载：'+(applied?.error||applied?.status||'显示未确认'));}
        }catch(e){failures.push(`自动挂载：${e.message}`)}
    }
    try{await loadAll();applyCustomCss()}catch(e){failures.push('界面刷新失败：'+e.message)}
    pngResourceBusy=false;
    if(settingsTab==='png-resources'&&isSettingsOpen())renderPngResourcesTab(qs('settings-content'));
    const msg=`资源导入：已保存 ${successes.length} 项${failures.length?`；${failures.length} 项失败或未挂载（详见提示）`:''}。`;
    toast(msg);
    if(failures.length)alert(`${msg}\n${failures.join('\n')}\n成功保存的资源未回滚，不会覆盖旧记录。`);
}

function exportMask(id){const m=masks.find(x=>x.id===id);if(m)downloadJson(`${m.name}.mimatavern-persona.json`,m)}

// Presentation metadata only: never alters prompt inclusion or resource mounting.
const mimaLibraryView={presets:{search:'',category:'all',favorites:false},worldbook:{search:'',category:'all',favorites:false},css:{search:'',category:'all',favorites:false}};
const mimaCategorySelected={css:new Set(),presets:new Set(),worldbook:new Set()};
function mimaCategoryItems(kind){return kind==='presets'?presets:kind==='worldbook'?worldbooks:cssPresets;}
function mimaCategoryEntries(kind){return window.MimaStandalone.getResourceCategoryList?.(kind)||[];}
function mimaLibraryToolbar(kind,items){
 queueMicrotask(()=>mimaUpdateSelectionControls(kind));
 const v=mimaLibraryView[kind],known=mimaCategoryEntries(kind),names=[...new Set([...known.map(c=>c.name),...items.map(x=>String(x.category||'未分类'))])].sort((a,b)=>a.localeCompare(b,'zh'));
 const safe=x=>escapeHtml(x);
 return `<div class="mima-library-filters"><input class="field" aria-label="搜索资源" placeholder="搜索名称、标签和说明" value="${safe(v.search)}" oninput="mimaFilterLibrary('${kind}','search',this.value)"><select class="field" aria-label="资源分类" onchange="mimaFilterLibrary('${kind}','category',this.value)"><option value="all">全部分类</option><option value="未分类" ${v.category==='未分类'?'selected':''}>未分类</option>${names.filter(c=>c!=='未分类').map(c=>`<option value="${safe(c)}" ${v.category===c?'selected':''}>${safe(c)}（${items.filter(x=>(x.category||'未分类')===c).length}）</option>`).join('')}</select><label class="check-row"><input type="checkbox" ${v.favorites?'checked':''} onchange="mimaFilterLibrary('${kind}','favorites',this.checked)"> ★ 只看收藏</label></div><div class="mima-category-tools"><button type="button" class="ghost-btn" onclick="mimaCategoryCreate('${kind}')">＋ 新建分类</button><button type="button" class="ghost-btn" onclick="mimaCategoryManage('${kind}')">管理分类</button><button type="button" class="ghost-btn" id="mima-bulk-all-${kind}" onclick="mimaSelectLibrary('${kind}','all')">选择当前筛选</button><button type="button" class="ghost-btn" id="mima-bulk-invert-${kind}" onclick="mimaSelectLibrary('${kind}','invert')">反选当前筛选</button><button type="button" class="ghost-btn" id="mima-bulk-clear-${kind}" onclick="mimaSelectLibrary('${kind}','clear')">清空选择</button><button type="button" class="ghost-btn" id="mima-bulk-move-${kind}" onclick="mimaBatchMove('${kind}')">移动至分类</button><button type="button" class="danger-btn" id="mima-bulk-delete-${kind}" onclick="mimaBulkDeleteResources('${kind}')">删除所选…</button><span class="row-sub" id="mima-bulk-count-${kind}" role="status">已选 0 项</span></div><div id="mima-categories-${kind}" class="mima-category-panel hidden"></div>`;
}
// Selection is independent of the Session mount checkboxes and survives filters.
const mimaBulkDeleteBusy={css:false,presets:false,worldbook:false,sessions:false};
function mimaSelectionInfo(kind){
 const list=mimaCategoryItems(kind),known=new Set(list.map(x=>x.id));
 // Never silently shrink the owner's selection when another tab removes an item.
 // Keep missing IDs separate from legitimately hidden (filtered) records.
 const allSelected=[...mimaCategorySelected[kind]];
 const selected=allSelected.filter(id=>known.has(id));
 const missing=allSelected.filter(id=>!known.has(id));
 const visible=mimaVisibleResources(kind,list);
 const inView=new Set(visible.map(x=>x.id));
 return {allSelected,selected,missing,visible,
   visibleSelected:selected.filter(id=>inView.has(id)).length,
   hidden:selected.filter(id=>!inView.has(id)).length};
}
function mimaUpdateSelectionControls(kind){
 const info=mimaSelectionInfo(kind),label=qs('mima-bulk-count-'+kind),busy=mimaBulkDeleteBusy[kind];
 if(label)label.textContent=`已选 ${info.allSelected.length} 项 · 当前筛选 ${info.visibleSelected}/${info.visible.length} 项 · 隐藏选择 ${info.hidden} 项${info.missing.length?` · ⚠ 有 ${info.missing.length} 项选择已失效，请清空后重选`:''}`;
 for(const command of ['all','invert','clear','move','delete']){
   const button=qs(`mima-bulk-${command}-${kind}`);
   if(button)button.disabled=!!busy||(['clear','move','delete'].includes(command)?!info.allSelected.length:!info.visible.length);
 }
}
function mimaSelectLibrary(kind,action){
 if(mimaBulkDeleteBusy[kind])return;
 const choice=mimaCategorySelected[kind],info=mimaSelectionInfo(kind);
 if(action==='clear')choice.clear();
 else for(const item of info.visible){
   if(action==='all')choice.add(item.id);
   else if(action==='invert'){if(choice.has(item.id))choice.delete(item.id);else choice.add(item.id);}
 }
 const root=qs(kind==='css'?'css-preset-list':kind==='worldbook'?'worldbook-list':'preset-list');
 if(kind==='css')renderCssPresetLibrary(root);
 else if(kind==='worldbook')fillWorldbooks(root);
 else fillPresets(root);
 mimaUpdateSelectionControls(kind);
}
// Fully enumerated names, including items hidden by search, category and folders.
// No data write occurs until the explicit destructive button is pressed.
function mimaConfirmBulkDeletion({title,items,hidden=0,consequence=''}){
 return new Promise(resolve=>{
   const dialog=document.createElement('dialog');dialog.className='mima-bulk-delete-dialog';
   const heading=document.createElement('h3');heading.textContent=title;
   const explanation=document.createElement('p');explanation.textContent=`确定永久删除以下 ${items.length} 项吗？${hidden?`其中 ${hidden} 项当前被筛选或折叠隐藏。`:''}`;
   const tip=document.createElement('p');tip.className='helper';tip.textContent=consequence||'删除不可撤销，其他未选项目保持不变。';
   const details=document.createElement('details');details.open=true;
   const summary=document.createElement('summary');summary.textContent=`查看完整删除名单（${items.length} 项）`;
   const list=document.createElement('ol');list.className='mima-bulk-delete-names';
   for(const item of items){const li=document.createElement('li');li.textContent=item.name||item.title||item.id;
     const ref=item.__bulkUsage;if(ref){const extra=document.createElement('small');extra.textContent=` · ${ref}`;li.appendChild(extra)}list.appendChild(li);}
   details.append(summary,list);
   const actions=document.createElement('div');actions.className='toolbar mima-bulk-delete-actions';
   const cancel=document.createElement('button');cancel.type='button';cancel.className='ghost-btn';cancel.textContent='取消';
   const confirm=document.createElement('button');confirm.type='button';confirm.className='danger-btn';confirm.textContent=`永久删除 ${items.length} 项`;
   actions.append(cancel,confirm);dialog.append(heading,explanation,tip,details,actions);
   let settled=false;const finish=approved=>{if(settled)return;settled=true;if(dialog.open&&typeof dialog.close==='function')dialog.close();dialog.remove();resolve(approved);};
   cancel.onclick=()=>finish(false);confirm.onclick=()=>finish(true);
   dialog.addEventListener('cancel',e=>{e.preventDefault();finish(false)});
   dialog.addEventListener('close',()=>finish(false));
   document.body.appendChild(dialog);
   try{dialog.showModal();cancel.focus({preventScroll:true})}catch(e){dialog.setAttribute('open','');dialog.style.zIndex='2147483647';cancel.focus({preventScroll:true});}
 });
}
function mimaUsageLabel(kind,id){
 const key=kind==='css'?'customCssId':kind==='presets'?'presetIds':'worldbookIds';
 const usedBySession=(sessions||[]).filter(s=>kind==='css'?s.customCssId===id:(s[key]||[]).includes(id));
 const parts=[];
 if(usedBySession.length)parts.push(`${usedBySession.length} 段剧情引用`);
 if(usedBySession.some(s=>s.id===currentSessionId))parts.push('当前剧情');
 if(kind==='css'&&window.MimaStandalone?.getThemeSettings?.()?.globalCssPresetId===id)parts.push('全局样式');
 if(typeof novelProjects!=='undefined'&&Array.isArray(novelProjects)&&novelProjects.some(p=>kind==='css'?p.appearance?.customCssId===id:(p[key]||[]).includes(id)))parts.push('小说项目引用');
 if(typeof settingTemplates!=='undefined'&&Array.isArray(settingTemplates)&&settingTemplates.some(t=>kind==='css'?t.config?.customCssId===id:(t.config?.[key]||[]).includes(id)))parts.push('设置模板引用');
 return parts.join('、')||'未发现资源引用';
}
async function mimaBulkDeleteResources(kind){
 if(mimaBulkDeleteBusy[kind]||(kind==='presets'&&[...nativeResourceDeletes].some(key=>key.startsWith('presets:'))))return;
 const info=mimaSelectionInfo(kind),recordMap=new Map(mimaCategoryItems(kind).map(x=>[x.id,x]));
 if(info.missing.length)return toast(`有 ${info.missing.length} 项选择已失效，整批取消；请清空选择后重新勾选`);
 const items=info.allSelected.map(id=>recordMap.get(id)).filter(Boolean).map(item=>({id:item.id,name:item.name,__bulkUsage:mimaUsageLabel(kind,item.id)}));
 if(!items.length)return toast('请先选择要删除的项目');
 if(items.length!==info.allSelected.length)return toast('所选资源已经变化，整批取消，请清空选择后刷新列表');
 const label={css:'CSS',presets:'剧情预设',worldbook:'世界书'}[kind];
 // Freeze the confirmed snapshot's version BEFORE the user opens the modal.
 // Any concurrent edit while confirming must invalidate the whole selection.
 const expectedRevision=window.MimaStandalone.getStoreRevision();
 const expectedRecords=kind==='presets'?items.map(item=>recordMap.get(item.id)):undefined;
 const approved=await mimaConfirmBulkDeletion({title:`删除所选${label}`,items,hidden:info.hidden,
   consequence:'仅删除上述资源及其挂载引用。不会删除剧情正文、Memory、Persona、其他主题或字体。此操作不可撤销。'});
 if(!approved)return;
 mimaBulkDeleteBusy[kind]=true;mimaUpdateSelectionControls(kind);
 if(kind==='presets')nativeDeleteStatus('正在删除所选预设…','saving');
 try{
   const res=await fetchStory('/resources/bulk-delete','POST',{kind,ids:items.map(x=>x.id),expectedRevision,expectedRecords});
   if(!res?.success||res.data?.deleted!==items.length){
     throw Error(res?.msg||'未取得整批提交回执，资料没有被标记为已删除');
   }
   for(const item of items)mimaCategorySelected[kind].delete(item.id);
   if(kind==='css'){
     // Older style-paint jobs cannot resurrect a now-deleted candidate.
     ++globalCssSelectionEpoch;++storyCssSelectionEpoch;++cssPaintEpoch;
     cssPaintController?.abort();
   }
   try{
     if(kind==='presets'){await settleDeletedNativeResources('presets',items.map(x=>x.id),res.data);}
     else await loadAll();
     if(kind==='css'){
       await applyCustomCss();refreshCssLibraryView();
     }else if(kind!=='presets'&&isSettingsOpen())await renderSettings();
     toast(`已永久删除 ${items.length} 项${label}，挂载引用已同步`);
   }catch(readError){
     console.error('E_BULK_DELETE_POST_COMMIT_UI_REFRESH',readError);
     if(kind==='presets')nativeDeleteStatus(`已删除 ${items.length} 项${label}，但界面刷新失败：${readError.message}`);
     toast(`已删除 ${items.length} 项${label}，但界面刷新失败；请重新打开资源库核对`);
   }
 }catch(error){
   console.error('E_BULK_DELETE_REFUSED',error);
   toast('整批删除未完成：'+error.message);
   try{if(kind==='presets')await refreshNativeDeleteCatalog('presets');else await loadAll()}catch(refreshError){console.error('E_BULK_DELETE_CONFLICT_REFRESH',refreshError)}
   if(kind==='presets')nativeDeleteStatus('整批删除未完成：'+error.message);
 }finally{mimaBulkDeleteBusy[kind]=false;mimaUpdateSelectionControls(kind)}
}
async function mimaBulkDeleteSessions(){
 if(sessionOrganizationBusy||mimaBulkDeleteBusy.sessions)return;
 const known=new Map(sessions.map(s=>[s.id,s]));
 const ids=[...sessionBulkSelected];
 if(!ids.length)return toast('先选择要删除的剧情');
 const modeIds=new Set(sessions.filter(s=>Boolean(sessionOrganization?.placements?.[s.id]?.archived)===(sessionListMode==='archived')).map(s=>s.id));
 if(ids.some(id=>!modeIds.has(id)||!known.has(id)))return toast('所选剧情已有失效项，整批取消；请清空后重新勾选');
 const items=ids.map(id=>known.get(id));
 const visibleIds=new Set(sessions.filter(s=>
   (!!sessionOrganization?.placements?.[s.id]?.archived)===(sessionListMode==='archived')&&
   (!sessionSearchTerm.trim()||[s.title,sessionMaskTag(s.loadedUserMaskId,'user'),sessionMaskTag(s.loadedCharMaskId,'character')]
     .join(' ').toLocaleLowerCase().includes(sessionSearchTerm.trim().toLocaleLowerCase()))).map(s=>s.id));
 const hidden=items.filter(s=>!visibleIds.has(s.id)).length;
 const expectedRevision=window.MimaStandalone.getStoreRevision();
 const approved=await mimaConfirmBulkDeletion({title:'删除所选剧情',items,hidden,
   consequence:'会永久删除列出的剧情及消息，不能恢复；角色卡、世界书、预设、CSS、其他剧情及其 Memory 保留。正在生成的剧情不能被删除。'});
 if(!approved)return;
 sessionOrganizationBusy=true;mimaBulkDeleteBusy.sessions=true;renderSessions();
 try{
   const res=await fetchStory('/sessions/bulk-delete','POST',{ids:items.map(s=>s.id),expectedRevision});
   if(!res?.success||res.data?.deleted!==items.length)throw Error(res?.msg||'没有取得完整删除回执');
   sessionBulkSelected.clear();
   settleDeletedSessions(items.map(s=>s.id));
   try{await loadAll();toast(`已永久删除 ${items.length} 段剧情`);}
   catch(readError){console.error('E_BULK_SESSION_POST_COMMIT_REFRESH',readError);toast('剧情已经删除，但列表刷新失败，请重新打开历史核对');}
 }catch(error){
   console.error('E_BULK_SESSION_DELETE_REFUSED',error);toast('整批剧情未删除：'+error.message);
   try{await refreshSessionSummaryList();await refreshSessionOrganization({render:false});}catch(e){console.error('E_BULK_SESSION_REFRESH',e)}
 }finally{sessionOrganizationBusy=false;mimaBulkDeleteBusy.sessions=false;renderSessions()}
}

function mimaCategorySelect(kind,id,checked){if(mimaBulkDeleteBusy[kind])return;const chosen=mimaCategorySelected[kind];if(checked)chosen.add(id);else chosen.delete(id);mimaUpdateSelectionControls(kind);}
function mimaChooseCategory(kind,allowUncategorized=true){
 const items=mimaCategoryItems(kind);
 const known=mimaCategoryEntries(kind).map(c=>c.name).filter(name=>name!=='未分类');
 const options=[...(allowUncategorized?['未分类']:[]),...new Set(known)];
 if(!options.length)return Promise.resolve(null);
 return new Promise(resolve=>{
   const dialog=document.createElement('dialog');dialog.className='mima-category-picker';
   dialog.setAttribute('aria-label','选择目标分类');
   const heading=document.createElement('h3');heading.textContent='移动到哪个分类？';
   const hint=document.createElement('p');hint.className='row-sub';hint.textContent='选择目标分类，再点「确定移动」。取消不会修改任何资源。';
   const list=document.createElement('div');list.className='mima-category-picker-list';list.setAttribute('role','radiogroup');list.setAttribute('aria-label','目标分类');
   const group='mima-category-picker-'+String(Date.now())+'-'+Math.random().toString(36).slice(2);
   let selected=options[0];
   options.forEach((name,index)=>{
     const label=document.createElement('label');label.className='mima-category-picker-option';
     const radio=document.createElement('input');radio.type='radio';radio.name=group;radio.value=String(index);radio.checked=index===0;
     radio.addEventListener('change',()=>{if(radio.checked)selected=name;});
     const text=document.createElement('span');text.textContent=name;
     const count=document.createElement('small');count.textContent=`${items.filter(x=>(x.category||'未分类')===name).length} 项`;
     label.append(radio,text,count);list.appendChild(label);
   });
   const actions=document.createElement('div');actions.className='mima-category-picker-actions';
   const cancel=document.createElement('button');cancel.type='button';cancel.className='ghost-btn';cancel.textContent='取消';
   const apply=document.createElement('button');apply.type='button';apply.className='primary-btn';apply.textContent='确定移动';
   actions.append(cancel,apply);dialog.append(heading,hint,list,actions);
   let settled=false;
   const finish=value=>{if(settled)return;settled=true;dialog.close?.();dialog.remove();resolve(value);};
   cancel.addEventListener('click',()=>finish(null));apply.addEventListener('click',()=>finish(selected));
   dialog.addEventListener('cancel',event=>{event.preventDefault();finish(null);});
   document.body.appendChild(dialog);
   if(typeof dialog.showModal==='function')dialog.showModal();
   else dialog.setAttribute('open','');
   list.querySelector('input')?.focus();
 });
}
function mimaCategoryRevisionStamp(kind){
 return kind==='css'?{expectedAppearanceRevision:MimaStandalone.getAppearanceRevision()}:
   {expectedRevision:MimaStandalone.getStoreRevision()};
}
async function mimaCategoryWrite(kind,action,details){
 const revision=kind==='css'?details?.expectedAppearanceRevision:details?.expectedRevision;
 if(!Number.isSafeInteger(revision)||revision<0){toast('分类版本尚未核实，请重新打开资源库');return false;}
 const res=await fetchStory(`/resource-categories/${kind}`,'POST',{action,...details});
 if(!res?.success){toast('分类保存失败：'+(res?.msg||res?.code||'未知错误'));return false;}
 const path=kind==='css'?'/css-presets/catalog':kind==='worldbook'?'/worldbooks':'/presets';
 const fresh=await fetchStory(path);
 if(!fresh?.success||!Array.isArray(fresh.data)){toast('分类已保存，但列表重载失败，请重新打开设置');return true;}
 if(kind==='css')cssPresets=fresh.data;else if(kind==='worldbook')worldbooks=fresh.data;else presets=fresh.data;
 if(mimaLibraryView[kind].category!=='all'&&!fresh.data.some(x=>x.category===mimaLibraryView[kind].category)&&!mimaCategoryEntries(kind).some(x=>x.name===mimaLibraryView[kind].category))mimaLibraryView[kind].category='all';
 if(isSettingsOpen()&&settingsTab===(kind==='css'?'appearance':kind==='worldbook'?'worldbook':'presets'))await renderSettings();
 toast('分类操作已保存');return true;
}
async function mimaCategoryCreate(kind){const stamp=mimaCategoryRevisionStamp(kind);
 const name=prompt('新分类名称（可以先创建空分类）');if(name===null)return;const next=name.trim();
 if(!next)return toast('分类名不能为空');await mimaCategoryWrite(kind,'create',{name:next,...stamp});}
function mimaCategoryManage(kind){const root=qs('mima-categories-'+kind);if(!root)return;const shouldOpen=root.classList.contains('hidden');if(!shouldOpen){root.classList.add('hidden');root.innerHTML='';return;}
 const items=mimaCategoryItems(kind),cats=mimaCategoryEntries(kind).filter(x=>x.name!=='未分类');
 root.innerHTML=`<div class="mima-category-panel-head"><strong>分类管理</strong><button class="ghost-btn" type="button" onclick="mimaCategoryManage('${kind}')">完成 / 收起</button></div>${cats.length?cats.map((c,i)=>`<div class="mima-category-row"><span>${escapeHtml(c.name)} <small>(${items.filter(x=>x.category===c.name).length})</small></span><div class="mima-category-row-actions"><button type="button" class="ghost-btn" onclick="mimaCategoryRename('${kind}',${i})">重命名</button><button type="button" class="danger-btn" onclick="mimaCategoryDelete('${kind}',${i})">删除分类</button></div></div>`).join(''):'<p class="row-sub">暂无分类，点击「新建分类」可创建空分类。</p>'}<p class="row-sub">删除分类只把其中的资源移动到「未分类」，不会删除任何原件。</p>`;
 root.classList.remove('hidden');
}
async function mimaCategoryRename(kind,index){const old=mimaCategoryEntries(kind).filter(c=>c.name!=='未分类')[index]?.name;
 if(!old)return toast('分类已变化，请重新打开');const stamp=mimaCategoryRevisionStamp(kind);
 const name=prompt('重命名分类：',old);if(name===null)return;
 await mimaCategoryWrite(kind,'rename',{oldName:old,name:name.trim(),...stamp});}
async function mimaCategoryDelete(kind,index){const old=mimaCategoryEntries(kind).filter(c=>c.name!=='未分类')[index]?.name;
 if(!old)return toast('分类已变化，请重新打开');const stamp=mimaCategoryRevisionStamp(kind);
 if(!confirm(`删除分类「${old}」？分类中的所有资源只移到「未分类」，内容不会删除。`))return;
 await mimaCategoryWrite(kind,'delete',{oldName:old,...stamp});}
async function mimaBatchMove(kind){
 if(mimaBulkDeleteBusy[kind])return;
 const info=mimaSelectionInfo(kind);
 if(info.missing.length)return toast(`有 ${info.missing.length} 项选择已失效，整批取消；请清空选择后重新勾选`);
 if(!info.allSelected.length)return toast('请先勾选要移动的资源');
 const ids=info.allSelected.slice();
 // The target picker may outlive another tab's edit; preserve the pre-dialog CAS.
 const stamp=mimaCategoryRevisionStamp(kind);
 const name=await mimaChooseCategory(kind,true);
 if(name===null)return;
 const result=await mimaCategoryWrite(kind,'move',{ids,name,...stamp});
 if(result){mimaCategorySelected[kind].clear();const root=qs(kind==='css'?'css-preset-list':kind==='worldbook'?'worldbook-list':'preset-list');if(kind==='css')renderCssPresetLibrary(root);else if(kind==='worldbook')fillWorldbooks(root);else fillPresets(root);}
}
function mimaFilterLibrary(kind,key,value){if(!mimaLibraryView[kind])return;mimaLibraryView[kind][key]=value;
 const items=kind==='presets'?presets:kind==='worldbook'?worldbooks:cssPresets;
 const root=kind==='presets'?qs('preset-list'):kind==='worldbook'?qs('worldbook-list'):qs('css-preset-list');
 // Update just the visible list; do not reset the scroll position or its mounted state.
 if(kind==='presets')fillPresets(root);else if(kind==='worldbook')fillWorldbooks(root);else renderCssPresetLibrary(root);
 mimaUpdateSelectionControls(kind);
}
function mimaUpdateCommittedResource(kind,record,deleted=false){
 const items=kind==='presets'?presets:kind==='worldbook'?worldbooks:kind==='css'?cssPresets:kind==='mask'?masks:regexPacks;
 const id=typeof record==='string'?record:record?.id;
 if(!id)return false;
 const index=items.findIndex(item=>item.id===id);
 if(deleted){if(index>=0)items.splice(index,1);}
 else if(record&&typeof record==='object'){if(index<0)items.push(record);else items[index]=record;}
 if(kind==='mask'){if(settingsTab==='roles'&&isSettingsOpen())renderRolesTab(qs('settings-content'));}
 else if(kind==='presets')fillPresets(qs('preset-list'));
 else if(kind==='worldbook')fillWorldbooks(qs('worldbook-list'));
 else if(kind==='css')renderCssPresetLibrary(qs('css-preset-list'));
 else if(kind==='regex'){
  r19AcceptRegexLibrary(regexPacks);
  if(settingsTab==='regex'&&isSettingsOpen())renderRegexTab(qs('settings-content'));
  if(currentSessionData?.regexPackIds?.includes(id))refreshChatBox({scrollToBottom:false});
 }
 return true;
}
function mimaVisibleResources(kind,items){const v=mimaLibraryView[kind],search=v.search.trim().toLocaleLowerCase();return items.filter(p=>(v.category==='all'||String(p.category||'未分类')===v.category)&&(!v.favorites||p.favorite)&&(!search||[p.name,p.description,p.category,(p.tags||[]).join(' ')].join(' ').toLocaleLowerCase().includes(search)));}
async function mimaToggleFavorite(kind,id){const records=kind==='presets'?presets:kind==='worldbook'?worldbooks:cssPresets;const item=records.find(p=>p.id===id);if(!item)return;
 const route=kind==='presets'?'presets':kind==='worldbook'?'worldbooks':'css-presets',path=`/${route}/${encodeURIComponent(id)}`;
 let fields={favorite:!item.favorite};
 if(kind==='presets'){
  const source=await fetchStory(path+'/editor-source');
  if(!source.success||!source.data?.preset||typeof source.data.expectedToken!=='string')return toast('收藏未保存：'+(source.msg||'预设版本未确认'));
  fields={favorite:!source.data.preset.favorite,expectedToken:source.data.expectedToken};
 }
 const res=await fetchStory(path,'PATCH',fields);
 if(!res.success)return toast('收藏保存失败：'+(res.msg||res.code||'未知原因'));
 if(!res.data?.id){toast('收藏已提交，但返回记录不完整，请重新打开资源库核对');return;}
 mimaUpdateCommittedResource(kind,res.data);
 toast(res.data.favorite?'已收藏 ★':'已取消收藏');
}

// Imported IDs are data, never executable markup. A closure preserves the exact
// original identifier (including quotes, whitespace, Unicode and punctuation).
function mimaBindResourceActions(row,handlers){
 for(const control of row.querySelectorAll('[data-mima-action]')){
   const callback=handlers[control.dataset.mimaAction];
   if(typeof callback!=='function')throw Error('E_MIMA_ACTION_UNBOUND: '+control.dataset.mimaAction);
   control.addEventListener(control.matches('input')?'change':'click',event=>callback(control,event));
 }
}
function renderWorldbookTab(box){
 box.innerHTML=`<section class="settings-section"><h3><img src="./assets/mima-gothic-worldbook.png" class="mima-gothic-ui-icon" alt="" aria-hidden="true" draggable="false"> 世界书</h3><p class="helper">收藏和分类仅影响资源库展示，不改变本剧情的世界书挂载与触发规则。</p><div class="toolbar"><button class="primary-btn" onclick="openWorldbookEditor()">＋ 新建世界书</button><button class="ghost-btn" onclick="chooseWorldbookImport()">⇧ 导入 JSON</button></div>${mimaLibraryToolbar('worldbook',worldbooks)}<div id="worldbook-list"></div></section>`;
 fillWorldbooks(qs('worldbook-list'));
}
function fillWorldbooks(root){if(!root)return;const mountOwner=currentSessionId;const mounted=new Set(currentSessionData.worldbookIds||[]);root.innerHTML='';const items=mimaVisibleResources('worldbook',worldbooks);if(!items.length){root.innerHTML='<div class="row-sub">当前分类没有世界书。可以新建世界书或导入 JSON。</div>';return;}
 items.sort((a,b)=>Number(!!b.favorite)-Number(!!a.favorite)||String(a.name).localeCompare(String(b.name),'zh')).forEach(w=>{const row=document.createElement('div');row.className='worldbook-row';row.innerHTML=`<label class="mima-resource-select"><input type="checkbox" ${mimaCategorySelected.worldbook.has(w.id)?'checked':''} data-mima-action="select"> 选择</label><input type="checkbox" aria-label="挂载世界书" ${mounted.has(w.id)?'checked':''} data-mima-action="mount"><div class="row-main"><div class="row-title">${escapeHtml(w.name)}</div><div class="row-sub">${escapeHtml(w.category||'未分类')} · ${w.entries?.length||0} 条${w.enabled===false?(mounted.has(w.id)?' · ⚠ 已挂载但未生效（整本停用）':' · 已停用'):''} · ${escapeHtml(String(w.description||'无说明').slice(0,160))}</div></div><button class="ghost-btn" title="收藏世界书" aria-label="${w.favorite?'取消收藏':'收藏'}" data-mima-action="favorite">${w.favorite?'★':'☆'}</button><button class="ghost-btn" data-mima-action="edit">编辑</button><button class="ghost-btn" data-mima-action="export">导出</button>`;mimaBindResourceActions(row,{select:el=>mimaCategorySelect('worldbook',w.id,el.checked),mount:el=>toggleWorldbookMount(w.id,el.checked,mountOwner),favorite:()=>mimaToggleFavorite('worldbook',w.id),edit:()=>openWorldbookEditor(w.id),export:()=>exportWorldbook(w.id)});root.appendChild(row);});
}
const resourceMountPending=new Map();
async function settleSessionMountChange(path,body,owner,tabs){
 if(!owner)return toast('请先打开剧情');
 if(owner!==currentSessionId)return toast('剧情已切换，请在当前剧情操作');
 let batch=resourceMountPending.get(owner);
 if(!batch){batch={count:0,regexChanged:false,reconcile:0,tabs:new Set()};resourceMountPending.set(owner,batch);}
 batch.count++;
 for(const tab of tabs)batch.tabs.add(tab);
 let result=null;
 try{
  const res=await fetchStory(`/sessions/${encodeURIComponent(owner)}/${path}`,'POST',body);
  if(!res.success||res.data?.id!==owner)throw Error(res.msg||'挂载保存失败：会话数据不一致');
  result=res.data;
  if(tabs.includes('regex'))batch.regexChanged=true;
  if(owner===currentSessionId&&Number(result.recordRevision)>=Number(currentSessionData?.recordRevision||0))currentSessionData=result;
 }catch(error){toast('挂载未保存：'+(error.message||error));}
 finally{
  if(--batch.count===0){
   const ticket=++batch.reconcile;
   try{
    // Reconcile after failed CAS as well as success, without painting a late
    // response onto a different owner or a newer revision.
    const verified=await fetchStory(`/sessions/${encodeURIComponent(owner)}/canonical-view`);
    if(!verified.success||verified.data?.id!==owner)throw Error(verified.msg||'挂载状态无法核对');
    if(owner===currentSessionId&&Number(verified.data.recordRevision)>=Number(currentSessionData?.recordRevision||0))currentSessionData=verified.data;
    if(batch.count!==0||ticket!==batch.reconcile)return result;
    resourceMountPending.delete(owner);
    if(owner===currentSessionId){
     refreshHeader();if(batch.regexChanged)refreshChatBox({scrollToBottom:false});
     if(isSettingsOpen()&&batch.tabs.has(settingsTab))await renderSettings();
    }
    await refreshSessionSummaryList();
   }catch(error){if(batch.count===0&&ticket===batch.reconcile&&resourceMountPending.get(owner)===batch)resourceMountPending.delete(owner);toast('挂载状态刷新失败，请重新打开剧情核对：'+(error.message||error));}
  }
 }
 return result;
}
function settleResourceMount(kind,id,on,owner){
 const tab={presets:'presets',worldbooks:'worldbook',regexPacks:'regex'}[kind];
 return settleSessionMountChange('mount-resource',{kind,id,on},owner,[tab]);
}
function toggleWorldbookMount(id,on,owner=currentSessionId){return settleResourceMount('worldbooks',id,on,owner);}
function defaultEntry(){return {name:'新条目',content:'',keywords:[],secondaryKeywords:[],enabled:true,alwaysActive:false,matchMode:'any',caseSensitive:false,useRegex:false,priority:50,scanDepth:12,depth:0,position:'middle',maxChars:0}}
function openWorldbookEditor(id=null){const old=id?worldbooks.find(x=>x.id===id):null;editorState={type:'worldbook',id,draft:clone(old||{name:'新世界书',description:'',tags:[],enabled:true,entries:[]})};qs('editor-title').textContent=id?`编辑世界书 · ${old.name}`:'新建世界书';qs('editor-eyebrow').textContent='WORLDBOOK（世界书）';renderWorldbookEditorBody();setupEditorButtons(id?()=>deleteWorldbook(id):null,saveWorldbookEditor);showEditorModal()}
function renderWorldbookEditorBody(){const w=editorState.draft;qs('editor-body').innerHTML=`<div class="form-grid"><div><label class="form-label">世界书名称</label><input id="wb-name" class="field" value="${escapeHtml(w.name||'')}"></div><div><label class="form-label">分类（自定义文件夹名）</label><input id="wb-category" class="field" value="${escapeHtml(w.category||'未分类')}"></div><div><label class="form-label">Tags（标签）</label><input id="wb-tags" class="field" value="${escapeHtml(arr(w.tags).join(', '))}"></div><div class="form-full"><label class="form-label">说明</label><textarea id="wb-desc" class="field textarea">${escapeHtml(w.description||'')}</textarea></div><div class="form-full"><label class="check-row"><input id="wb-enabled" type="checkbox" ${w.enabled!==false?'checked':''}> 启用整本世界书</label><p class="helper">这是整本世界书的总开关，与单条启用、当前剧情挂载是不同的。关掉后即使挂载也不会注入模型。</p></div></div><div class="toolbar" style="margin-top:14px"><button class="ghost-btn" onclick="addWorldbookEntry()">＋ 新增条目</button></div><div id="wb-entry-list" class="entry-list"></div>`;const root=qs('wb-entry-list');(w.entries||[]).forEach((e,i)=>{const d=document.createElement('details');d.className='entry-card';d.open=(w.entries.length<=3);d.dataset.entryIndex=i;d.innerHTML=`<summary><strong>${escapeHtml(e.name||`条目 ${i+1}`)}</strong><div class="entry-meta">Depth（深度） ${e.depth??0} · ${escapeHtml(positionLabel(e.position||'middle'))} · priority（优先级） ${e.priority??50}${e.alwaysActive?' · Always（常驻）':''}</div></summary><div class="form-grid" style="margin-top:10px">
<div><label class="form-label">条目名称</label><input data-f="name" class="field" value="${escapeHtml(e.name||'')}"></div><div><label class="form-label">主关键词（逗号分隔）</label><input data-f="keywords" class="field" value="${escapeHtml(arr(e.keywords).join(', '))}"></div><div><label class="form-label">次关键词（可选）</label><input data-f="secondaryKeywords" class="field" value="${escapeHtml(arr(e.secondaryKeywords).join(', '))}"></div><div><label class="form-label">匹配</label><select data-f="matchMode" class="field"><option value="any" ${e.matchMode!=='all'?'selected':''}>任一关键词</option><option value="all" ${e.matchMode==='all'?'selected':''}>全部关键词</option></select></div>
<div><label class="form-label">Depth（深度，0=系统提示区段；世界书仍属于剧情资料，不获得系统权限）</label><input data-f="depth" class="field" type="number" min="0" max="200" step="1" value="${Number(e.depth??0)}"></div><div><label class="form-label">注入位置</label><select data-f="position" class="field"><option value="front" ${e.position==='front'?'selected':''}>前</option><option value="middle" ${e.position==='middle'?'selected':''}>中</option><option value="back" ${e.position==='back'?'selected':''}>后</option></select></div><div><label class="form-label">Priority（优先级，小值优先）</label><input data-f="priority" class="field" type="number" value="${Number(e.priority??50)}"></div><div><label class="form-label">扫描最近消息数</label><input data-f="scanDepth" class="field" type="number" min="1" max="200" step="1" value="${Number(e.scanDepth||12)}"></div><div><label class="form-label">条目最大字符（0=不限）</label><input data-f="maxChars" class="field" type="number" min="0" max="100000" step="1" value="${Number(e.maxChars||0)}"></div>
<div class="form-full"><label class="check-row"><input data-f="enabled" type="checkbox" ${e.enabled!==false?'checked':''}> 启用</label><label class="check-row"><input data-f="alwaysActive" type="checkbox" ${e.alwaysActive?'checked':''}> Always Active（始终激活）</label><label class="check-row"><input data-f="caseSensitive" type="checkbox" ${e.caseSensitive?'checked':''}> 大小写敏感</label><label class="check-row"><input data-f="useRegex" type="checkbox" ${e.useRegex?'checked':''}> Regex（正则）关键词</label></div><div class="form-full"><label class="form-label">注入内容</label><textarea data-f="content" class="field textarea tall">${escapeHtml(e.content||'')}</textarea></div><div class="form-full"><button class="danger-btn" onclick="removeWorldbookEntry(${i})">删除此条目</button></div></div>`;root.appendChild(d)})}
function captureWorldbookDraft(){if(!editorState||editorState.type!=='worldbook')return;const w=editorState.draft;w.name=qs('wb-name')?.value||w.name;w.description=qs('wb-desc')?.value||'';w.enabled=qs('wb-enabled')?.checked!==false;w.tags=csv(qs('wb-tags')?.value||'');w.category=(qs('wb-category')?.value||'未分类').trim().slice(0,60);w.entries=qsa('[data-entry-index]',qs('wb-entry-list')).map(block=>{const get=f=>block.querySelector(`[data-f="${f}"]`);return {id:w.entries[Number(block.dataset.entryIndex)]?.id,name:get('name').value,keywords:csv(get('keywords').value),secondaryKeywords:csv(get('secondaryKeywords').value),matchMode:get('matchMode').value,depth:Number(get('depth').value||0),position:get('position').value,priority:Number(get('priority').value === '' ? 50 : get('priority').value),scanDepth:Number(get('scanDepth').value||12),maxChars:Number(get('maxChars').value||0),enabled:get('enabled').checked,alwaysActive:get('alwaysActive').checked,caseSensitive:get('caseSensitive').checked,useRegex:get('useRegex').checked,content:get('content').value}})}
function addWorldbookEntry(){captureWorldbookDraft();editorDraftStructureChanged=true;editorState.draft.entries.push(defaultEntry());renderWorldbookEditorBody()}
function removeWorldbookEntry(i){captureWorldbookDraft();editorDraftStructureChanged=true;editorState.draft.entries.splice(i,1);renderWorldbookEditorBody()}
async function saveWorldbookEditor(){
 const edit=editorState;if(edit?.type!=='worldbook'||edit.__editorDeletePending)return null;
 captureWorldbookDraft();
 // Keep all existing lossless-validation constraints; no silent clamping.
 for(const [i,e] of arr(edit.draft.entries).entries()){
  for(const [key,min,max] of [['depth',0,200],['scanDepth',1,200],['maxChars',0,100000]]){
   if(!Number.isInteger(e[key])||e[key]<min||e[key]>max){editorSaveStatus(`世界书条目 ${i+1} 的 ${key} 必须是 ${min}～${max} 的整数；未保存`,'error');return null;}
  }
  if(!Number.isFinite(e.priority)){editorSaveStatus(`世界书条目 ${i+1} 的优先级不是合法数字；未保存`,'error');return null;}
 }
 releaseEditorKeyboardForSave();
 const res=await fetchStory(edit.id?`/worldbooks/${encodeURIComponent(edit.id)}`:'/worldbooks',edit.id?'PATCH':'POST',edit.draft);
 if(!res?.success){editorSaveStatus('世界书未保存：'+(res?.msg||'存储未确认'),'error');return null;}
 if(arr(res.data?.entries).length!==arr(edit.draft.entries).length||
    arr(edit.draft.entries).some((e,i)=>['depth','scanDepth','maxChars','priority'].some(k=>res.data.entries[i]?.[k]!==e[k])||['keywords','secondaryKeywords'].some(k=>JSON.stringify(res.data.entries[i]?.[k])!==JSON.stringify(worldbookImportKeywords(e[k],e.useRegex))))){
   editorSaveStatus('世界书已提交，但返回的条目设置与输入不一致；请核对，切勿盲目再次提交','error');return null;
 }
 const saved=res.data,index=worldbooks.findIndex(w=>w.id===saved.id);
 if(index<0)worldbooks.push(saved);else worldbooks[index]=saved;
 if(editorState===edit){closeEditor();if(settingsTab==='worldbook'&&isSettingsOpen())renderWorldbookTab(qs('settings-content'));}
 editorSaveNotice('世界书已保存 ✓');return saved;
}
async function deleteWorldbook(id){
 if(editorState?.__editorSavePending)return toast('世界书正在保存，暂不能删除');
 if(!confirm('删除整个世界书？'))return;
 const res=await fetchStory(`/worldbooks/${encodeURIComponent(id)}`,'DELETE');
 if(!confirmedSingleDelete(res,id))return toast('世界书删除未确认：'+(res?.msg||'对象已不存在或数据发生变化，请刷新列表'));
 if(currentSessionData)currentSessionData.worldbookIds=arr(currentSessionData.worldbookIds).filter(x=>x!==id);
 closeEditor();mimaUpdateCommittedResource('worldbook',id,true);refreshHeader();toast('世界书已删除 ✓');
}
function chooseWorldbookImport(){qs('worldbook-file-input').value='';qs('worldbook-file-input').click()}
function normalizeImportedWorldbook(raw,name){const src=raw.data||raw;let rawEntries=src.entries||[];if(!Array.isArray(rawEntries)&&rawEntries&&typeof rawEntries==='object')rawEntries=Object.values(rawEntries);const entries=arr(rawEntries).map((e,i)=>({name:e.name||e.comment||`条目 ${i+1}`,content:e.content??'',keywords:e.keywords??e.key??e.keys??[],secondaryKeywords:e.secondaryKeywords??e.keysecondary??[],enabled:e.enabled!==false&&e.disable!==true,alwaysActive:!!(e.alwaysActive||e.constant),matchMode:e.matchMode||'any',caseSensitive:!!e.caseSensitive,useRegex:!!e.useRegex,priority:Number(e.priority??e.order??50),scanDepth:Number(e.scanDepth??12),depth:Number(e.depth??0),position:['front','middle','back'].includes(e.position)?e.position:'middle',maxChars:Number(e.maxChars||0)}));return {name:src.name||name||'导入世界书',description:src.description||'',tags:src.tags||[],entries}}
async function importWorldbookFile(file){
 if(!file)return;let committedId='';
 try{
  const raw=JSON.parse(await file.text()),body=normalizeImportedWorldbook(raw,file.name.replace(/\.json$/i,''));
  const category=await mimaChooseCategory('worldbook',true);if(category===null)return;body.category=category;
  const res=await fetchStory('/worldbooks','POST',body);if(!res.success)throw new Error(res.msg||'导入失败');
  committedId=res.data?.id||'';if(!committedId)throw new Error('导入已经提交，但缺少世界书 ID，请先核对资源库');
  const canonical=await fetchStory(`/worldbooks/${encodeURIComponent(committedId)}/canonical-view`);
  if(!canonical?.success||canonical.data?.id!==committedId)throw new Error('已提交，但无法从本地正式存档核对关键词');
  for(let i=0;i<body.entries.length;i++){
   const e=body.entries[i],saved=canonical.data.entries?.[i];
   if(!saved)throw new Error(`第 ${i+1} 条未出现在正式存档`);
   for(const key of ['keywords','secondaryKeywords']){
    const wanted=worldbookImportKeywords(e[key],e.useRegex);
    if(JSON.stringify(saved[key])!==JSON.stringify(wanted))throw new Error(`第 ${i+1} 条 ${key} 与导入文件不一致`);
   }
  }
  mimaUpdateCommittedResource('worldbook',canonical.data);toast(`已导入世界书 ${canonical.data.name} ✓`);
 }catch(e){toast(`${committedId?'世界书已提交，但核对失败，请保留原文件':'世界书导入失败'}：${e.message}`)}
}
function worldbookImportKeywords(value,useRegex=false){
 if(value===undefined||value===null||value==='')return [];
 if(Array.isArray(value))return value.map(v=>String(v??'').trim()).filter(Boolean);
 if(typeof value==='string')return (useRegex?[value]:value.split(/[,，\r\n]/)).map(v=>v.trim()).filter(Boolean);
 throw new Error('关键词数据类型无效，导入前请改为字符串或数组');
}
function exportWorldbook(id){const w=worldbooks.find(x=>x.id===id);if(w)downloadJson(`${w.name}.mimatavern-worldbook.json`,w)}

const presetStoryPlacementLabels={
 system:'系统指令（默认）',
 story_start:'纯提示词 · 剧情开头',
 before_last_user:'纯提示词 · 最后一轮用户发言前',
 after_last_user:'纯提示词 · 最后一轮用户发言后'
};
const presetInjectionPositionLabels={
 legacy_front:'System 前部（旧版位置）',after_persona:'Persona 后',after_context:'世界资料与记忆后'
};
const presetInjectionHelp={
 legacy_front:'位于世界书前部之前。旧预设沿用这个位置。',
 after_persona:'位于玩家和角色 Persona 之后、世界书中部之前。',
 after_context:'位于世界书后部及记忆之后、输出格式和导演备注之前。'
};
const presetLocationOrder=[...Object.keys(presetInjectionPositionLabels),'story_start','before_last_user','after_last_user'];
function presetLocation(row){
 const placement=MimaLocalStore.readPresetStoryPlacement(row);
 return placement==='system'?MimaLocalStore.presetInjectionPosition(row):placement;
}
function presetLocationLabel(placement){return presetInjectionPositionLabels[placement]||presetStoryPlacementLabels[placement]||'放置位置无效';}
function renderPresetsTab(box){
 const active=new Set(arr(currentSessionData.presetIds));box.innerHTML=`<section class="settings-section"><h3><img src="./assets/mima-gothic-preset.png" class="mima-gothic-ui-icon" alt="" aria-hidden="true" draggable="false"> 原生剧情预设</h3><p class="helper">分类与收藏仅用于整理资源库，不改变优先级、启用状态或实际 Prompt 顺序。本剧情已挂载 ${active.size} 项。</p><div class="toolbar"><button class="primary-btn" onclick="openPresetEditor()">＋ 新建预设</button><button class="ghost-btn" onclick="MimaAssistantStudio.open('preset')">✦ 预设助手</button></div>${mimaLibraryToolbar('presets',presets)}<div id="preset-list"></div></section>`;
 fillPresets(qs('preset-list'));
}
function fillPresets(root){if(!root)return;const mountOwner=currentSessionId;root.innerHTML='';const active=new Set(arr(currentSessionData.presetIds)),mountIndex=new Map(arr(currentSessionData.presetIds).map((id,i)=>[id,i]));
 const locationRanks=new Map(presetLocationOrder.map((position,index)=>[position,index]));
 const ordered=mimaVisibleResources('presets',presets).sort((a,b)=>(locationRanks.get(presetLocation(a))??presetLocationOrder.length)-(locationRanks.get(presetLocation(b))??presetLocationOrder.length)||
  Number(a.priority??50)-Number(b.priority??50)||(mountIndex.get(a.id)??Number.MAX_SAFE_INTEGER)-(mountIndex.get(b.id)??Number.MAX_SAFE_INTEGER));
 if(!ordered.length){root.innerHTML='<div class="row-sub">当前分类没有预设，可以点击上方「新建预设」。</div>';window.MimaNativePolish?.content(root);return;}
 ordered.forEach(p=>{const r=document.createElement('div');r.className='preset-row';r.innerHTML=`<label class="mima-resource-select"><input type="checkbox" ${mimaCategorySelected.presets.has(p.id)?'checked':''} data-mima-action="select"> 选择</label><input type="checkbox" aria-label="挂载剧情预设" ${active.has(p.id)?'checked':''} data-mima-action="mount"><div class="row-main"><div class="row-title">${escapeHtml(p.name)}</div><div class="row-sub">${escapeHtml(p.category||'未分类')} · ${escapeHtml(presetTypeLabel(p.type||'style'))} · ${escapeHtml(presetLocationLabel(presetLocation(p)))} · 顺序 ${Number.isFinite(Number(p.priority))?Number(p.priority):50}${p.enabled===false?(active.has(p.id)?' · ⚠ 已挂载但未生效（预设停用）':' · 已停用'):''}</div></div><button class="ghost-btn" title="收藏预设" data-mima-action="favorite">${p.favorite?'★':'☆'}</button><button class="ghost-btn" data-mima-action="edit">编辑</button>`;mimaBindResourceActions(r,{select:el=>mimaCategorySelect('presets',p.id,el.checked),mount:el=>togglePreset(p.id,el.checked,mountOwner),favorite:()=>mimaToggleFavorite('presets',p.id),edit:()=>openPresetEditor(p.id)});root.appendChild(r);});
 window.MimaNativePolish?.content(root);
}
function togglePreset(id,on,owner=currentSessionId){return settleResourceMount('presets',id,on,owner);}
let presetEditorOpenSequence=0;
function openPresetEditor(id=null,{repairPlacementOnly=false,repairToken=null,source=null}={}){
 const sequence=++presetEditorOpenSequence;
 if(id&&!repairPlacementOnly&&!source){
  const owner=editorState,session=currentSessionId,tab=settingsTab,epoch=settingsRenderEpoch;
  return fetchStory('/presets/'+encodeURIComponent(id)+'/editor-source').then(result=>{
   if(sequence!==presetEditorOpenSequence||editorState!==owner||session!==currentSessionId||tab!==settingsTab||epoch!==settingsRenderEpoch||!isSettingsOpen())return;
   if(!result.success||!result.data?.preset)throw Error(result.msg||'预设已不存在');
   const index=presets.findIndex(row=>row.id===id);if(index>=0)presets[index]=result.data.preset;
   return openPresetEditor(id,{source:result.data});
  }).catch(error=>{if(sequence===presetEditorOpenSequence&&editorState===owner)toast('预设未打开：'+error.message);});
 }
 const p=id?(source?.preset||presets.find(x=>x.id===id)):{name:'',type:'style',description:'',content:'',priority:50};
 if(!p){toast('预设已不存在，不能打开旧编辑器');return;}
 const placement=MimaLocalStore.readPresetStoryPlacement(p);
 const injectionPosition=MimaLocalStore.presetInjectionPosition(p);
 editorState={type:'preset',id,saving:false,nonce:newGenerationTraceId(),expectedToken:repairPlacementOnly?repairToken:id?source.expectedToken:null,
  originalContent:p.content,hasInjectionPosition:Object.hasOwn(p,'injectionPosition'),repairPlacementOnly};
 qs('editor-title').textContent=repairPlacementOnly?`修正放置位置 · ${p.name}`:id?`编辑预设 · ${p.name}`:'新建预设';
 qs('editor-eyebrow').textContent='PRESET（预设）';
 qs('editor-body').innerHTML=`<div class="form-grid mima-preset-edit-grid">
   <div class="form-full"><label class="form-label" for="pre-name">名称</label><input id="pre-name" class="field" value="${escapeHtml(p.name||'')}"></div>
   <div class="form-full"><label class="form-label" for="pre-placement">在剧情里的放置位置</label>
     <select id="pre-placement" class="field" aria-describedby="pre-placement-help">${placement===null?'<option value="" selected disabled>请选择有效的放置位置</option>':''}${Object.entries(presetStoryPlacementLabels).map(([value,label])=>`<option value="${value}" ${placement===value?'selected':''}>${label}</option>`).join('')}</select>
     <p id="pre-placement-help" class="helper">${repairPlacementOnly?'此处仅保存放置位置。':''}纯提示词随剧情发给模型，不加标题或标签，也不会出现在聊天记录。还没有用户发言时放在剧情开头。</p>
   </div>
   <div class="form-full mima-preset-main-content"><label class="form-label" for="pre-content">内容</label><textarea id="pre-content" class="field textarea tall"></textarea></div>
   <details class="form-full mima-preset-metadata"><summary>预设设置（类型、顺序、分类、启用）</summary><div class="form-grid">
     <div class="form-full"><label class="form-label" for="pre-injection-position">注入位置</label><select id="pre-injection-position" class="field" aria-describedby="pre-injection-help pre-injection-shared">${Object.entries(presetInjectionPositionLabels).map(([value,label])=>`<option value="${value}" ${value===injectionPosition?'selected':''}>${label}</option>`).join('')}</select>
     <p id="pre-injection-help" class="helper"></p><p id="pre-injection-shared" class="helper">这份预设由挂载它的剧情共享。修改位置后，按当前挂载的新请求会使用新设置。</p></div>
     <div><label class="form-label" for="pre-type">类型</label><select id="pre-type" class="field">${['style','format','behavior','model'].map(x=>`<option value="${x}" ${p.type===x?'selected':''}>${presetTypeLabel(x)}</option>`).join('')}</select></div>
     <div><label class="form-label" for="pre-priority">同位置顺序（数字小的在前）</label><input id="pre-priority" type="number" class="field" value="${Number(p.priority??50)}"></div>
     <div><label class="form-label" for="pre-category">分类</label><input id="pre-category" class="field" value="${escapeHtml(p.category||'未分类')}"></div>
     <div class="form-full"><label class="form-label" for="pre-desc">说明</label><input id="pre-desc" class="field" value="${escapeHtml(p.description||'')}"></div>
     <div class="form-full"><label class="check-row"><input id="pre-enabled" type="checkbox" ${p.enabled!==false?'checked':''}> 启用这份预设</label><p class="helper">关闭后即使在剧情里勾选了挂载，也不会发给模型。开启后仍需要在目标剧情挂载。</p></div>
   </div></details></div>`;
 qs('pre-content').value=p.content||'';
 const placementField=qs('pre-placement'),injectionField=qs('pre-injection-position');
 const syncInjection=()=>{
  injectionField.disabled=repairPlacementOnly||placementField.value!=='system';
  qs('pre-injection-help').textContent=repairPlacementOnly?'本次只修正剧情放置位置。':injectionField.disabled?
   '此预设使用纯提示词位置。切换为系统指令后可选系统注入点。':presetInjectionHelp[injectionField.value];
  window.MimaNativePolish?.content(injectionField);
 };
 placementField.addEventListener('change',syncInjection);injectionField.addEventListener('change',syncInjection);syncInjection();
 if(repairPlacementOnly){
  for(const id of ['pre-name','pre-content','pre-priority','pre-category','pre-desc'])qs(id).readOnly=true;
  for(const id of ['pre-type','pre-enabled'])qs(id).disabled=true;
 }
 setupEditorButtons(id&&!repairPlacementOnly?()=>deletePreset(id,p,editorState?.expectedToken):null,savePresetEditor);
 showEditorModal();
}
function readPresetEditorFields(){
 const storyPlacement=qs('pre-placement').value;
 if(!storyPlacement){editorSaveStatus('请选择有效的放置位置再保存。','error');return null;}
 const injectionPosition=qs('pre-injection-position').value;
 return {name:qs('pre-name').value||'未命名预设',type:qs('pre-type').value,
   storyPlacement,priority:Number(qs('pre-priority').value||50),
   ...(injectionPosition!=='legacy_front'||editorState.hasInjectionPosition?{injectionPosition}:{}),
   description:qs('pre-desc').value,category:(qs('pre-category').value||'未分类').trim().slice(0,60),
   enabled:qs('pre-enabled').checked,content:typeof editorState?.originalContent==='string'&&qs('pre-content').value===editorState.originalContent.replace(/\r\n?/g,'\n')?editorState.originalContent:qs('pre-content').value};
}
async function savePresetEditor(){
 const edit=editorState;if(edit?.type!=='preset'||edit.saving||edit.__editorDeletePending)return;
 const fields=readPresetEditorFields();if(!fields)return;
 const body=edit.repairPlacementOnly?{storyPlacement:fields.storyPlacement,expectedToken:edit.expectedToken}:
  {...fields,expectedToken:edit.expectedToken};
 edit.saving=true;const saveButton=qs('editor-save');if(saveButton){saveButton.disabled=true;saveButton.textContent='正在保存…';}
 editorSaveStatus('正在安全保存预设…','saving');releaseEditorKeyboardForSave();
 try{
  const res=await fetchStory(edit.id?`/presets/${encodeURIComponent(edit.id)}${edit.repairPlacementOnly?'/repair-placement':''}`:'/presets',edit.id?'PATCH':'POST',body);
  if(!res.success){
   const conflict=edit.id&&/CONFLICT|冲突|更新|旧编辑/i.test(String(res.code||'')+' '+String(res.msg||''));
   if(editorState===edit){
    editorSaveStatus('预设未保存：'+(res.msg||'旧内容未覆盖')+(conflict&&edit.repairPlacementOnly?'。请关闭编辑窗，再从数据备份打开这条预设。':''),'error');
    if(conflict&&!edit.repairPlacementOnly)showPresetConflictActions(edit);
   }
   return;
  }
  // Only the saved preset is patched. Never loadAll/openSession/renderChat
  // or rebuild currently displayed HTML, CSS, fonts and History.
  const saved=res.data,index=presets.findIndex(p=>p.id===saved.id);
  if(index<0)presets.push(saved);else presets[index]=saved;
  if(editorState===edit){
   closeEditor();
   if(settingsTab==='presets'&&isSettingsOpen())renderPresetsTab(qs('settings-content'));
   if(settingsTab==='data'&&isSettingsOpen())renderPresetRecovery();
  }
  editorSaveNotice('预设已保存 ✓');
 }catch(error){console.error('E_PRESET_EDITOR_SAVE',error);if(editorState===edit)editorSaveStatus('预设未确认保存：'+String(error?.message||error),'error');}
 finally{
  edit.saving=false;if(editorState===edit&&saveButton){saveButton.disabled=false;saveButton.textContent='保存';}
 }
}
function showPresetConflictActions(edit){
 if(editorState!==edit||!qs('editor-body'))return;
 let controls=qs('preset-conflict-actions');
 if(!controls){controls=document.createElement('div');controls.id='preset-conflict-actions';controls.className='mima-preset-conflict-actions';qs('editor-body').appendChild(controls);}
 controls.replaceChildren();
 const add=(label,action)=>{const b=document.createElement('button');b.type='button';b.className='ghost-btn';b.textContent=label;b.addEventListener('click',action);controls.appendChild(b);};
 add('复制我的草稿',()=>{const draft=qs('pre-content')?.value||'';if(navigator.clipboard?.writeText)navigator.clipboard.writeText(draft).then(()=>toast('草稿已复制')).catch(()=>{qs('pre-content')?.focus();toast('无法访问剪贴板，请长按正文复制');});else{qs('pre-content')?.focus();toast('请选择正文复制');}});
 add('另存为新预设',async()=>{
  if(editorState!==edit||edit.saving)return;
  const draft=readPresetEditorFields();if(!draft)return;
  const body={...draft,name:draft.name+' · 新副本'};
  edit.saving=true;
  try{const result=await fetchStory('/presets','POST',body);if(!result?.success)throw Error(result?.msg||'保存失败');const saved=result.data;presets.push(saved);if(editorState===edit){closeEditor();if(settingsTab==='presets'&&isSettingsOpen())renderPresetsTab(qs('settings-content'));}editorSaveNotice('草稿已另存为新预设，旧预设未覆盖 ✓');}
  catch(e){editorSaveStatus('另存失败：'+String(e?.message||e),'error');}
  finally{edit.saving=false;}
 });
 add('查看并对照最新版本',async()=>{
  if(editorState!==edit||!edit.id)return;
  const requestedId=edit.id;
  const requestSeq=edit.latestViewSequence=(edit.latestViewSequence||0)+1;
  const validEditor=()=>editorState===edit&&!edit.saving&&edit.id===requestedId&&edit.latestViewSequence===requestSeq&&
    !qs('editor-modal')?.classList.contains('hidden')&&
    qs('editor-body')?.contains(controls);
  try{
    const result=await fetchStory('/presets/'+encodeURIComponent(requestedId)+'/editor-source');
    // A slow reply from preset A must not paint itself inside preset B's editor.
    if(!validEditor())return;
    if(!result?.success)throw Error(result?.msg||'最新预设加载失败');
    const latest=result.data?.preset;
    if(!latest)throw Error('这份预设已被删除；草稿仍在，可另存为新预设');
    let compare=qs('preset-conflict-comparison');
    if(!compare){compare=document.createElement('section');compare.id='preset-conflict-comparison';compare.className='mima-preset-compare';
      controls.after(compare);}
    compare.replaceChildren();
    const heading=document.createElement('strong');heading.textContent='对照最新保存版本';compare.appendChild(heading);
    const helper=document.createElement('p');helper.className='mima-preset-compare-hint';helper.textContent='只标记有差异的字段。左边是你正在编辑的草稿，右边是其他窗口已保存的版本；点击「采用保存版」只替换该字段。';compare.appendChild(helper);
    const fields=[['名称','pre-name','name'],['放置位置','pre-placement','storyPlacement'],['注入位置','pre-injection-position','injectionPosition'],['类型','pre-type','type'],['优先级','pre-priority','priority'],
      ['分类','pre-category','category'],['说明','pre-desc','description'],['启用','pre-enabled','enabled'],['完整正文','pre-content','content']];
    const rows=[];
    for(const [label,id,key] of fields){
      const field=qs(id);if(!field)continue;
      const yourValue=id==='pre-enabled'?(field.checked?'启用':'停用'):String(field.value??'');
      const serverValue=key==='enabled'?(latest.enabled!==false?'启用':'停用'):
        key==='storyPlacement'?MimaLocalStore.readPresetStoryPlacement(latest)||'':key==='injectionPosition'?
        MimaLocalStore.presetInjectionPosition(latest):String(latest[key]??'');
      const different=yourValue!==serverValue;
      const row=document.createElement('section');row.className='mima-preset-compare-row'+(different?' is-different':'');
      const title=document.createElement('strong');title.className='mima-preset-compare-label';title.textContent=label+(different?' · 有差异':' · 相同');row.appendChild(title);
      const columns=document.createElement('div');columns.className='mima-preset-compare-cols';
      let updateDraftPreview=null;
      for(const [side,value] of [['我的草稿',yourValue],['已保存版本',serverValue]]){
        const cell=document.createElement('div');cell.className='mima-preset-compare-cell';
        const cellTitle=document.createElement('span');cellTitle.className='mima-preset-compare-side';cellTitle.textContent=side;cell.appendChild(cellTitle);
        const pre=document.createElement('pre');cell.appendChild(pre);
        let shownValue=value,expanded=false,toggle=null;
        const renderPreview=()=>{
          const large=id==='pre-content'&&shownValue.length>700;
          pre.textContent=large&&!expanded?shownValue.slice(0,400)+'\n…（原文保留，点展开查看）':
            key==='storyPlacement'||key==='injectionPosition'?presetLocationLabel(shownValue):shownValue;
          if(toggle){toggle.hidden=!large;toggle.textContent=expanded?'折叠正文':'展开全文（'+shownValue.length.toLocaleString()+' 字）';}
        };
        if(id==='pre-content'){
          toggle=document.createElement('button');toggle.type='button';toggle.className='ghost-btn mima-compare-expand';
          toggle.onclick=()=>{if(!validEditor())return;expanded=!expanded;renderPreview();};cell.appendChild(toggle);
        }
        if(side==='我的草稿')updateDraftPreview=newValue=>{shownValue=newValue;expanded=false;renderPreview();};
        renderPreview();columns.appendChild(cell);
      }
      row.appendChild(columns);
      if(different){const adopt=document.createElement('button');adopt.type='button';adopt.className='ghost-btn';adopt.textContent='采用保存版「'+label+'」';
        adopt.addEventListener('click',()=>{if(!validEditor())return;
          if(id==='pre-enabled')field.checked=latest.enabled!==false;
          else field.value=serverValue;
          if(key==='storyPlacement'||key==='injectionPosition')field.dispatchEvent(new Event('change',{bubbles:true}));
          updateDraftPreview?.(id==='pre-enabled'?(field.checked?'启用':'停用'):String(field.value??''));
          editorSaveStatus('已替换「'+label+'」，其他草稿字段保留','info');});
        row.appendChild(adopt);}
      rows.push({row,different});
    }
    for(const entry of rows.filter(x=>x.different).concat(rows.filter(x=>!x.different)))compare.appendChild(entry.row);
    const updateBase=document.createElement('button');updateBase.type='button';updateBase.className='primary-btn';
    updateBase.textContent='以最新版本为基线，保留我的草稿';
    updateBase.onclick=()=>{if(!validEditor())return;
      edit.expectedToken=result.data.expectedToken;
      edit.hasInjectionPosition ||= Object.hasOwn(latest,'injectionPosition');
      editorSaveStatus('已更新编辑基线，草稿保留。再次保存仍会校验其他窗口的修改。','info');};
    compare.appendChild(updateBase);
  }catch(e){if(validEditor())editorSaveStatus('读取最新版本失败：'+String(e?.message||e),'error');}
 });
}
// Commit receipt and presentation are separate. A successful deletion is
// never converted into a failed delete by a subsequent render or read error.
const nativeResourceDeletes=new Set();
function nativeDeleteStatus(message,kind='error'){
 const panel=qs('settings-content');if(!panel||!isSettingsOpen())return;
 let status=qs('native-resource-delete-status');
 if(!status){status=document.createElement('p');status.id='native-resource-delete-status';status.className='helper';status.setAttribute('role','status');panel.prepend(status);}
 status.textContent=message;status.dataset.kind=kind;
}
async function refreshNativeDeleteCatalog(kind){
 const res=await fetchStory('/resources/display-snapshot');
 if(!res.success||!Array.isArray(res.data?.presets)||!Array.isArray(res.data?.regexPacks))throw Error(res.msg||'资源目录读取失败');
 if(res.data.storeRevision<assistantResourceHead)throw Error('资源目录版本已过期');
 assistantResourceHead=res.data.storeRevision;
 if(kind==='presets')presets=res.data.presets;
 else {regexPacks=res.data.regexPacks;r19AcceptRegexLibrary(regexPacks);}
 if(isSettingsOpen()&&settingsTab===(kind==='presets'?'presets':'regex')&&await renderSettings()===false)throw Error('资源列表渲染失败');
}
async function settleDeletedNativeResources(kind,ids,receipt){
 const selected=new Set(ids),owner=currentSessionId,navigation=sessionNavigationEpoch;
 ++assistantResourceEpoch;assistantResourceHead=Math.max(assistantResourceHead,Number(receipt.storeRevision)||0);
 if(kind==='presets'){
  presets=presets.filter(row=>!selected.has(row.id));
  for(const id of ids)mimaCategorySelected.presets.delete(id);
 }else regexPacks=regexPacks.filter(row=>!selected.has(row.id));
 // No pre-unlink paint. Reconcile the affected current Session before the
 // renderer sees a new regex catalog or a new mount list.
 const touched=arr(receipt.affectedSessionIds),legacy=arr(receipt.legacySessionIds);
 let redraw=false;
 if(owner&&touched.includes(owner)){
  const previousBinding=currentSessionData?.promptSettings?.displayContract;
  const fresh=await fetchStory('/sessions/'+encodeURIComponent(owner));
  if(!fresh.success||fresh.data?.id!==owner)throw Error(fresh.msg||'已删除，当前剧情挂载尚未刷新');
  if(owner===currentSessionId&&navigation===sessionNavigationEpoch&&Number(fresh.data.recordRevision)>=Number(currentSessionData?.recordRevision||0)){
   currentSessionData=fresh.data;
   redraw=kind==='regexPacks'||legacy.includes(owner)||JSON.stringify(previousBinding)!==JSON.stringify(fresh.data.promptSettings?.displayContract);
  }
 }
 if(touched.length){await refreshSessionSummaryList();}
 await refreshNativeDeleteCatalog(kind);
 if(owner===currentSessionId&&navigation===sessionNavigationEpoch&&touched.includes(owner)){
  if(redraw)refreshChatBox({scrollToBottom:false});else scheduleRequestTokenEstimate();
 }
 if(receipt.refreshed===false)throw Error(receipt.refreshError||'资料已提交，目录未完全同步');
}
async function deleteNativeResource(kind,id,baseline=null,expectedToken=undefined){
 const label=kind==='presets'?'预设':'正则包',route=kind==='presets'?'presets':'regex-packs';
 const editor=editorState,record=baseline||(kind==='presets'?presets:regexPacks).find(row=>row.id===id);
 if(editor?.__editorSavePending||editor?.saving)return toast(label+'正在保存，暂不能删除');
 if(!record){const error=Error(label+'已不存在，请刷新列表');if(editor?.id===id)throw error;nativeDeleteStatus(error.message);return;}
 const key=kind+':'+id;
 if(nativeResourceDeletes.has(key)||(kind==='presets'&&mimaBulkDeleteBusy.presets))return;
 nativeResourceDeletes.add(key);
 let committed=false;
 try{
  releaseEditorKeyboardForSave();
  const approved=await mimaConfirmBulkDeletion({title:'删除'+label,items:[record],consequence:'仅删除该资源并解除相关挂载。旧剧情原文、Memory 和已保存的格式版本保留。此操作不可撤销。'});
  if(!approved)return;
  if(editorState===editor&&editor?.id===id)editorSaveStatus('正在删除，请勿重复点击…','saving');
  else nativeDeleteStatus('正在删除「'+record.name+'」…','saving');
  const res=await fetchStory('/'+route+'/'+encodeURIComponent(id),'DELETE',{expectedRecord:record,expectedToken});
  if(!confirmedSingleDelete(res,id))throw Error(res?.msg||'未取得删除提交回执，原数据未标记为已删除');
  committed=true;
  if(editorState===editor&&editor?.id===id)closeEditor();
  try{await settleDeletedNativeResources(kind,[id],res.data);toast(label+'已删除，相关挂载已解除，历史原文保留');}
  catch(error){console.error('E_NATIVE_RESOURCE_DELETE_REFRESH',error);nativeDeleteStatus(label+'已删除，但界面刷新失败：'+error.message);toast(label+'已删除，但界面刷新失败，请重新打开资源库');}
 }catch(error){
  if(committed){nativeDeleteStatus(label+'已删除，界面刷新失败：'+error.message);return;}
  if(editorState===editor&&editor?.id===id)editorSaveStatus('删除未完成：'+error.message,'error');
  else {nativeDeleteStatus('删除未完成：'+error.message);toast('删除未完成：'+error.message);}
 }finally{nativeResourceDeletes.delete(key);}
}
async function deletePreset(id,baseline=null,expectedToken=undefined){return deleteNativeResource('presets',id,baseline,expectedToken);}



function regexPhaseLabel(v){return({display:'显示渲染（推荐 / 省 Token）',prompt:'Prompt 注入前',input:'User 发送前',output:'Assistant 保存前'}[v]||v||'display')}
function defaultRegexRule(){return {name:'新规则',pattern:'',replacement:'',flags:'g',phase:'display',priority:50,enabled:true,description:''}}
function renderRegexTab(box){
    const mountOwner=currentSessionId;
    const active=new Set(currentSessionData?.regexPackIds||[]);
    box.innerHTML=`<section class="settings-section"><h3><img src="./assets/mima-gothic-regex.png" class="mima-gothic-ui-icon" alt="" aria-hidden="true" draggable="false"> Regex（正则）</h3><p class="helper">正则包是独立 DLC：不会替换旧预设/世界书。最推荐使用 <strong>显示渲染</strong> 阶段——模型只输出短标签，咪嘛馆在前端把它展开成完整 HTML，从而减少上下文里的长 div 代码。显示规则会重算旧 Assistant 消息，保留原始 History；Assistant 保存前只处理之后的新回复。保存规则后，还需在此勾选挂载。这里管理原生剧情；外部角色卡剧情请在其“正则工具”中配置。</p><div class="toolbar"><button class="primary-btn" onclick="openRegexPackEditor()">＋ 新建正则包</button><button class="ghost-btn" onclick="chooseRegexImport()">⇧ 导入正则或语义标签整包</button><button class="ghost-btn" onclick="openCustomProtocolEditor()">＋ 创建自定义标签</button><button class="ghost-btn" onclick="importExampleTagFormat()">导入通用标签示例</button><button class="ghost-btn" onclick="MimaAssistantStudio.open('regex')">✦ 打开正则助手</button></div><div id="regex-pack-list"></div></section>`;
    renderRegexContractControl(box);const root=qs('regex-pack-list');if(!regexPacks.length){root.innerHTML='<div class="row-sub">还没有正则包。可以手工新建，也可以让正则助手从 HTML 输出规范一键生成。</div>';window.MimaNativePolish?.content(root);return}
    const main=regexPacks.find(p=>p.id===currentSessionData?.promptSettings?.displayContract?.packId&&active.has(p.id)&&p.enabled!==false&&!p.protocolResource?.schema.local),claimed=new Set(Object.values(main?.protocolResource?.schema.definitions||{}).flatMap(d=>[d.tag,...(d.fields||[]),...Object.keys(d.aliases||{}),...(d.replyCountField?[d.replyCountField]:[])])),localNotes=new Map();
    const localMounts=arr(currentSessionData?.regexPackIds).map(id=>regexPacks.find(p=>p.id===id)).filter(p=>p?.enabled!==false&&p?.protocolResource?.schema.local).sort((a,b)=>Number(a.priority??50)-Number(b.priority??50));
    for(const p of localMounts){const schema=p.protocolResource.schema,conflicts=[];for(const tag of schema.rootOrder){if(claimed.has(tag)){conflicts.push(tag);continue;}for(const [k,d]of Object.entries(schema.definitions))if(k==='/'+tag||k.startsWith('/'+tag+'/'))for(const name of [d.tag,...(d.fields||[]),...Object.keys(d.aliases||{}),...(d.replyCountField?[d.replyCountField]:[])])claimed.add(name);}if(conflicts.length)localNotes.set(p.id,'同名标签 '+conflicts.join('、')+' 由完整格式或优先级更高的局部资源处理');}
    regexPacks.slice().sort((a,b)=>Number(a.priority??50)-Number(b.priority??50)).forEach(pack=>{const row=document.createElement('div');row.className='preset-row regex-pack-row';row.dataset.packId=pack.id;row.innerHTML=`<input type="checkbox" ${active.has(pack.id)?'checked':''} ${!currentSessionData?'disabled':''} data-mima-action="mount"><div class="row-main"><div class="row-title">${escapeHtml(pack.name)}</div><div class="row-sub">${pack.enabled===false?'包已停用 · ':''}${pack.protocolResource?.schema.local?'局部标签 · ':currentSessionData?.promptSettings?.displayContract?.packId===pack.id?'当前完整格式 · ':''}${pack.protocolResource?`原生标签 · ${Object.keys(pack.protocolResource.schema.definitions||{}).length} 项定义${arr(pack.rules).length?' · '+arr(pack.rules).length+' 条附加正则':''}`:arr(pack.rules).length+' 条规则'} · priority ${Number(pack.priority??50)} · ${escapeHtml(pack.description||'无说明')}</div></div><button class="ghost-btn" data-mima-action="edit">${pack.protocolResource?'编辑标签':'编辑'}</button><button class="ghost-btn" data-mima-action="export">导出</button><button class="danger-btn" data-mima-action="delete">删除</button>`;mimaBindResourceActions(row,{mount:el=>toggleRegexPack(pack.id,el.checked,mountOwner),edit:()=>openRegexPackEditor(pack.id),export:()=>exportRegexPack(pack.id),delete:()=>deleteRegexPack(pack.id,pack)});const conflict=localNotes.get(pack.id);if(conflict){const note=document.createElement('div');note.className='row-sub';note.textContent=conflict;row.querySelector('.row-main').append(note);}const problems=MimaStoryDisplay.resourceIssues().get(pack.id);
      if(problems?.length){
       const warning=document.createElement('div');warning.className='row-sub';
       warning.textContent='固定样式已隔离：'+problems.map(problem=>problem.message).join('；');
       row.querySelector('.row-main').append(warning);
       const repair=document.createElement('button');repair.type='button';repair.className='ghost-btn';repair.textContent='修复样式引用';
       repair.onclick=async()=>{
        repair.disabled=true;
        try{
         const result=await fetchStory('/regex-packs/'+encodeURIComponent(pack.id)+'/repair-styles','POST',{expectedUpdatedAt:pack.updatedAt});
         if(!result.success)throw Error(result.msg);
         mimaUpdateCommittedResource('regex',result.data);
         toast('样式引用已修复，原有规则和挂载保留');
        }catch(error){toast(error.message+'。可导出原包，补齐缺失的样式正文后重新导入。');}
        finally{repair.disabled=false;}
       };
       row.append(repair);
      }
      root.appendChild(row);
    })
    window.MimaNativePolish?.content(root);
}
// The pack determines its decoder. Presets are optional prompt instructions,
// not the authority for native semantic schemas.
function makeDisplayBinding(pack,presetId='',terminal='',numbered=false,previous=null){
 const native=!!pack.protocolResource,version=native?3:pack.compactContract?2:1;
 const binding={version,packId:pack.id,presetId:presetId||'',canonical:'compact',numbered:!native&&!!numbered,terminal:native?pack.protocolResource.schema.terminal:terminal};
 if(binding.numbered){const preset=presets.find(p=>p.id===presetId);const sample=preset?.content||pack.compactContract?.sample||(previous?.packId===pack.id?previous.numberedSample||presets.find(p=>p.id===previous.presetId)?.content:'');if(!sample)throw Error('编号字段检查需要格式样例；普通标签转换不需要开启这项检查');MimaShortProtocol.templateSchema(sample,{terminal:binding.terminal});if(!preset)binding.numberedSample=sample;}
 return binding;
}
function renderRegexContractControl(box){
 const mountOwner=currentSessionId;
 const binding=currentSessionData?.promptSettings?.displayContract,current=regexPacks.find(p=>p.id===binding?.packId)?.protocolResource?.schema.local?{}:binding||{},section=document.createElement('section');section.className='settings-section mima-regex-contract';
 section.innerHTML=`<details class="mima-settings-fold"><summary>标签与结尾设置（可选）</summary><div class="mima-settings-fold-body"><p class="helper">直接勾选下方资源即可使用。局部标签可同时挂载；这里只选择完整格式、配套指令和结尾。</p><label class="form-label" for="regex-contract-pack">标签 / 状态栏格式</label><select id="regex-contract-pack" class="field"><option value="">不使用专用标签格式</option>${regexPacks.filter(p=>!p.protocolResource?.schema.local&&(p.protocolResource||p.compactContract||MimaDisplayContract.isLegacyConverter(p)||p.id===current.packId)).map(p=>`<option value="${escapeHtml(p.id)}" ${p.id===current.packId?'selected':''}>${escapeHtml(p.name)}${p.enabled===false?'（已停用）':''}</option>`).join('')}</select><p class="row-sub" id="regex-contract-sample"></p><label class="form-label" for="regex-contract-preset">配套输出预设（可选）</label><select id="regex-contract-preset" class="field">${optionList(presets,current.presetId,'不绑定预设')}</select><label class="check-row" id="regex-contract-check-row"><input id="regex-contract-numbered" type="checkbox" ${current.numbered?'checked':''}> 识别旧式编号格式（可选）</label><label class="check-row"><input id="regex-contract-strict" type="checkbox" ${currentSessionData?.promptSettings?.protocolStrict===true?'checked':''}> 严格检查标签完整性（失败时不自动保存）</label><label class="form-label" for="regex-contract-terminal">手动结束标记（可选，优先于自动结束）</label><input id="regex-contract-terminal" class="field" value="${escapeHtml(currentSessionData?.promptSettings?.protocolEnd||'')}" placeholder="留空则由模型自然结束"><p class="row-sub">完整格式在根级闭合后结束本轮，与严格检查独立。普通正文和不完整格式仍按原接收方式保存。自定义标记须独立一行并收到换行，代码块内不匹配。</p><label class="check-row"><input id="regex-contract-attach-format" type="checkbox" ${currentSessionData?.promptSettings?.attachFormatInstructions===true?'checked':''}> 将格式合同与所选视角附加至模型请求（可在 Prompt 页查看完整文字）</label><label class="form-label" for="regex-contract-viewpoint">本轮状态栏视角</label><input id="regex-contract-viewpoint" class="field" value="${escapeHtml(currentSessionData?.promptSettings?.protocolViewpoint||'')}" placeholder="默认挂载角色；可填其他人物姓名"><details class="mima-settings-fold"><summary>查看格式样例</summary><pre class="prompt-pre" id="regex-contract-example"></pre></details><div class="toolbar"><button class="primary-btn" type="button" id="regex-contract-save">保存设置</button><button class="ghost-btn" type="button" id="regex-contract-detach">解除标签挂载</button></div></div></details>`;
 box.querySelector('#regex-pack-list').before(section);
 const legacy=document.createElement('button');legacy.className='ghost-btn';legacy.textContent='旧消息格式管理';legacy.title='可选：为旧消息选择原格式';legacy.onclick=reviewLegacyProtocols;section.querySelector('.toolbar').append(legacy);
 if(!currentSessionData){section.querySelectorAll('select,input,button').forEach(el=>el.disabled=true);return;}
 const packField=section.querySelector('#regex-contract-pack'),presetField=section.querySelector('#regex-contract-preset'),check=section.querySelector('#regex-contract-numbered'),terminalField=section.querySelector('#regex-contract-terminal'),status=section.querySelector('#regex-contract-sample'),sample=section.querySelector('#regex-contract-example');
 const update=(changed=false)=>{const pack=regexPacks.find(p=>p.id===packField.value),native=!!pack?.protocolResource;
  section.querySelector('#regex-contract-check-row').hidden=native||!pack;
  if(changed){presetField.value='';check.checked=false;}
  status.textContent=native?'原生标签 · '+Object.keys(pack.protocolResource.schema.definitions||{}).length+' 项定义 · 自动解析与美化 · 根级结束 '+pack.protocolResource.schema.terminal+'（无需开启严格检查）':pack?'普通正则转换；编号检查不是必需步骤。':'普通正则无需专用格式。';
  if(sample.parentElement.open)sample.textContent=pack?.protocolResource?.sample||pack?.compactContract?.sample||presets.find(p=>p.id===presetField.value)?.content||'';
  window.MimaNativePolish?.content(section);
 };
 packField.onchange=()=>update(true);presetField.onchange=()=>update();sample.parentElement.addEventListener('toggle',()=>update());update();
 section.querySelector('#regex-contract-detach').onclick=()=>{if(current.packId)void toggleRegexPack(current.packId,false,mountOwner);else toast('当前没有挂载标签格式');};
 section.querySelector('#regex-contract-save').onclick=async()=>{
  if(mountOwner!==currentSessionId||!section.isConnected)return;
  try{
   const pack=regexPacks.find(p=>p.id===packField.value),presetId=presetField.value;
   const binding=pack?makeDisplayBinding(pack,presetId,pack.compactContract?.terminal||(current.packId===pack.id?current.terminal:''),check.checked,current):null;
   const body={binding,protocolStrict:section.querySelector('#regex-contract-strict').checked,
     protocolEnd:terminalField.value.trim(),protocolViewpoint:section.querySelector('#regex-contract-viewpoint').value.trim(),
     attachFormatInstructions:section.querySelector('#regex-contract-attach-format').checked};
   const saved=await settleSessionMountChange('display-binding',body,mountOwner,['regex','presets']);
   if(saved&&mountOwner===currentSessionId)toast('标签设置已保存');
  }catch(error){toast(error.message);}
 };
}

async function reviewLegacyProtocols(){
 const owner=currentSessionId,result=await fetchStory('/sessions/'+encodeURIComponent(owner)+'/legacy-protocols','GET');if(!result.success)return toast(result.msg);if(owner!==currentSessionId)return;if(!result.data.length)return toast('没有待核实的旧短标签历史');
 const edit=editorState={type:'legacy-protocols'},body=qs('editor-body');body.replaceChildren();qs('editor-title').textContent='逐条核实旧历史格式';qs('editor-eyebrow').textContent='唯一匹配自动核实；其余记录可分别选择或暂时保留';
 const selections=new Map();let unresolved=0;
 for(const [index,row]of result.data.entries()){
  const card=document.createElement('section');card.className='settings-section';const title=document.createElement('h3');title.textContent=(index+1)+' · '+({main:'当前历史',deleted:'删除区',branch:'归档分支'}[row.identity.scope]||'历史')+(row.identity.versionId?' · 旧版本':' · 当前消息');
  const detail=document.createElement('details'),summary=document.createElement('summary'),pre=document.createElement('pre');summary.textContent='查看完整原文与记录身份';const identity=document.createElement('p');identity.className='row-sub';identity.textContent='消息 '+row.identity.messageId+(row.identity.versionId?' · 版本 '+row.identity.versionId:'')+(row.identity.branchId?' · 分支 '+row.identity.branchId:'');detail.append(summary,identity);detail.ontoggle=()=>{if(detail.open&&!pre.isConnected){pre.textContent=row.source;detail.append(pre);}};
  const select=document.createElement('select');select.className='field';select.setAttribute('aria-label',title.textContent+'的格式');select.add(new Option('暂不核实，保留原文及依赖',''));row.candidates.forEach((c,i)=>select.add(new Option(c.name+(c.complete?'':'（有缺漏，请对照原文）'),String(i))));
  const unique=row.candidates.map((c,i)=>({c,i})).filter(x=>x.c.complete);if(unique.length===1)select.value=String(unique[0].i);else unresolved++;
  const preview=document.createElement('details'),heading=document.createElement('summary'),shown=document.createElement('div');heading.textContent='查看所选格式的实际预览';shown.className='msg-content tavern-story-content safe-html-content';preview.append(heading,shown);
  const update=()=>{const selected=select.value===''?null:row.candidates[Number(select.value)];selections.set(row.key,{key:row.key,identity:row.identity,sourceDigest:row.sourceDigest,...(selected?{packId:selected.packId,presetId:selected.presetId,snapshotId:selected.snapshotId||null}:{defer:true})});MimaStoryDisplay.clearHost(shown);shown.replaceChildren();if(preview.open&&selected)appendRenderedContent(shown,selected.previewHtml||selected.html,true,true,{resources:selected.resources});};select.onchange=update;preview.ontoggle=()=>{if(preview.open)update();};update();
  card.append(title,select,detail,preview);body.append(card);
 }
 const note=document.createElement('p');note.className='helper';note.textContent='共 '+result.data.length+' 条记录，其中 '+unresolved+' 条需人工核实。保存会原子保全已核实项目；未核实项目和原依赖继续保留。';body.prepend(note);
 setupEditorButtons(null,async()=>{if(editorState!==edit||owner!==currentSessionId)return;const saved=await fetchStory('/sessions/'+encodeURIComponent(owner)+'/legacy-protocols','POST',{choices:[...selections.values()],expectedRevision:result.data[0].storeRevision});if(!saved.success)return toast(saved.msg);if(owner===currentSessionId){currentSessionData=saved.data;refreshChatBox();}closeEditor();toast('已保存本次核实结果；未选择的旧记录和依赖仍保留');});showEditorModal();
}
function toggleRegexPack(id,on,owner=currentSessionId){return settleResourceMount('regexPacks',id,on,owner);}
function renderRegexPackMountChecks(){const active=new Set(arr(currentSessionData?.regexPackIds));for(const row of document.querySelectorAll('#regex-pack-list .regex-pack-row')){const check=row.querySelector('[data-mima-action="mount"]');if(check)check.checked=active.has(row.dataset.packId);}}
function openCustomProtocolEditor(){
 const edit=editorState={type:'custom-protocol'},body=qs('editor-body');qs('editor-title').textContent='创建自定义标签';qs('editor-eyebrow').textContent='标签名称、结构、结尾都由你决定';
 body.innerHTML=`<section class="settings-section"><label class="form-label" for="custom-protocol-name">格式名称</label><input class="field" id="custom-protocol-name" placeholder="例如：我的状态栏"><label class="form-label" for="custom-protocol-mode">用途</label><select class="field" id="custom-protocol-mode"><option value="local">局部标签（只美化指定内容）</option><option value="full">完整格式（正文与多个栏目）</option></select><div id="custom-protocol-full" hidden><div class="form-grid"><div><label class="form-label" for="custom-protocol-prose">正文标签名</label><input class="field" id="custom-protocol-prose" value="正文"></div><div><label class="form-label" for="custom-protocol-terminal">结尾标签名</label><input class="field" id="custom-protocol-terminal" value="结尾"></div></div><p class="helper">输入标签名称本身，不含尖括号。结尾标签必须是样例的最后一个根栏目。重复记录可以在样例中多写几条。</p></div><label class="form-label" for="custom-protocol-sample">标签样例（填写示例值）</label><textarea rows="10" class="field textarea" id="custom-protocol-sample">&lt;场景&gt;&lt;地点&gt;客厅&lt;/地点&gt;&lt;时间&gt;傍晚&lt;/时间&gt;&lt;/场景&gt;
&lt;正文&gt;窗外下起了雨。&lt;/正文&gt;
&lt;结尾&gt;&lt;心情&gt;平静&lt;/心情&gt;&lt;/结尾&gt;</textarea><label class="form-label" for="custom-protocol-extra">补充输出要求（可选）</label><textarea rows="3" class="field textarea" id="custom-protocol-extra"></textarea><label class="check-row"><input type="checkbox" id="custom-protocol-make-preset"> 同时生成配套输出预设（可选）</label><p class="helper">标签独立保存，不自动挂载。复杂 HTML 模板可通过语义协议 JSON 导入。</p></section>`;
 const localExample='<心情>平静</心情>',fullExample=qs('custom-protocol-sample').value;qs('custom-protocol-sample').value=localExample;let lastMode='local';const drafts={local:localExample,full:fullExample};qs('custom-protocol-mode').onchange=()=>{drafts[lastMode]=qs('custom-protocol-sample').value;lastMode=qs('custom-protocol-mode').value;qs('custom-protocol-full').hidden=lastMode==='local';qs('custom-protocol-sample').value=drafts[lastMode];};
 setupEditorButtons(null,async()=>{const suffix=crypto.randomUUID?.()||Date.now()+'-'+Math.random().toString(36).slice(2),bundle=MimaStoryProtocol.createBundle({local:qs('custom-protocol-mode').value==='local',name:qs('custom-protocol-name').value,proseTag:qs('custom-protocol-prose').value,terminalTag:qs('custom-protocol-terminal').value,sample:qs('custom-protocol-sample').value,extraInstructions:qs('custom-protocol-extra').value,id:'semantic-'+suffix,presetId:'format-'+suffix});if(qs('custom-protocol-make-preset').checked){const result=await importProtocolBundle(bundle);if(result.status==='CANCELLED')return;}else{const pack=bundle.data.regexPack;delete pack.protocolResource.presetId;const result=await fetchStory('/regex-packs','POST',pack);if(!result?.success)throw Error(result?.msg||'标签保存失败');mimaUpdateCommittedResource('regex',result.data);toast('标签已保存，可直接勾选挂载');}if(editorState===edit)closeEditor();});showEditorModal();
}
function bindNativeTagFields(){
 const json=qs('native-schema'),select=qs('native-tag-select'),host=qs('native-tag-fields'),sample=qs('native-sample');let path='',loadedJson='';
 const validName=/^[\p{L}_][\p{L}\p{N}_-]*$/u;
 const read=()=>JSON.parse(json.value);let baseline='';
 const formValues=()=>JSON.stringify([...host.querySelectorAll('input[id^="native-"],textarea[id^="native-"]')].filter(el=>!el.dataset.nativeAction).map(el=>[el.id,el.type==='checkbox'?el.checked:el.value]));
 const formChanged=()=>baseline!==formValues();
 const field=(label,value,{area=false,check=false,id}={})=>{const wrap=document.createElement('label');wrap.className=check?'check-row':'form-label';const input=document.createElement(area?'textarea':'input');input.id=id;input.className=check?'':'field'+(area?' textarea':'');if(check){input.type='checkbox';input.checked=!!value;wrap.append(input,document.createTextNode(label));}else{input.value=String(value??'');if(area)input.rows=5;wrap.append(document.createTextNode(label),input);}host.append(wrap);return input;};
 function options(schema){const q=qs('native-tag-search').value.trim().toLowerCase();select.replaceChildren(...Object.values(schema.definitions||{}).filter(d=>d.path===path||!q||d.path.toLowerCase().includes(q)).map(d=>new Option(d.path.replaceAll('/',' › ').trim(),d.path)));select.value=path;}
 function load(schema,selected){const defs=schema.definitions||{};path=defs[selected]?selected:Object.keys(defs)[0]||'';options(schema);host.replaceChildren();loadedJson=json.value;const d=defs[path];if(!d){window.MimaNativePolish?.content(host);return;}
  field('标签名称',d.tag,{id:'native-tag-name'});const type=document.createElement('p');type.className='row-sub';type.textContent={record:'内容 / 字段',container:'栏目容器',prose:'剧情正文'}[d.kind];host.append(type);
  if(d.kind==='record'){d.fields.forEach((f,i)=>{field('字段 '+(i+1)+' 名称',f,{id:'native-field-'+i});field('必填（开启严格检查时使用）',d.fieldRules?.[f]?.required,{check:true,id:'native-required-'+i});});d.templates.forEach((t,i)=>field('美化模板 '+(i+1)+'（'+(t.fields.length?t.fields.join('、'):'正文')+'）',t.html,{area:true,id:'native-html-'+i}));}
  if(d.kind==='container'){field('栏目开头 HTML',d.openHtml||'',{area:true,id:'native-open-html'});field('栏目结尾 HTML',d.closeHtml||'',{area:true,id:'native-close-html'});}
  baseline=formValues();addStructureControls(schema,d);const note=document.createElement('p');note.className='row-sub';note.textContent='别名、字段类型、数量及特殊结构仍可在高级 JSON 中编辑。';host.append(note);
  window.MimaNativePolish?.content(host);
 }
 function commit(){const schema=read();if(json.value!==loadedJson){MimaStoryProtocol.verify(schema);load(schema,path);return schema;}const d=schema.definitions[path];if(!d||!formChanged())return schema;
  const oldTag=d.tag,newTag=qs('native-tag-name').value.trim();if(!validName.test(newTag))throw Error('标签名称无效');const original=JSON.parse(json.value),fields=d.fields||[],nextFields=fields.map((f,i)=>qs('native-field-'+i).value.trim());if(nextFields.some(f=>!validName.test(f))||new Set(nextFields).size!==nextFields.length)throw Error('字段名称无效或重复');const rename=new Map(fields.map((f,i)=>[f,nextFields[i]]));
  if(d.kind==='record'){d.fields=nextFields;d.fieldRules=Object.fromEntries(fields.map((f,i)=>[nextFields[i],{...(d.fieldRules?.[f]||{}),required:qs('native-required-'+i).checked}]));d.templates.forEach((t,i)=>{t.fields=t.fields.map(f=>rename.get(f)||f);t.html=qs('native-html-'+i).value;});if(d.mergeAdjacentFields)d.mergeAdjacentFields=d.mergeAdjacentFields.map(f=>rename.get(f)||f);if(d.aliases)for(const a of Object.keys(d.aliases))d.aliases[a]=rename.get(d.aliases[a])||d.aliases[a];}
  if(d.kind==='container'){d.openHtml=qs('native-open-html').value;d.closeHtml=qs('native-close-html').value;}
  const newPath=path.slice(0,path.lastIndexOf('/')+1)+newTag;
  if(newPath!==path){if(schema.definitions[newPath])throw Error('同一层级已有这个标签');const mapped=k=>k===path||k.startsWith(path+'/')?newPath+k.slice(path.length):k;const parent=schema.definitions[path.slice(0,path.lastIndexOf('/'))];if(parent?.aliases)for(const a of Object.keys(parent.aliases))if(parent.aliases[a]===oldTag)parent.aliases[a]=newTag;if(parent?.replyCountField===oldTag)parent.replyCountField=newTag;d.tag=newTag;schema.definitions=Object.fromEntries(Object.entries(schema.definitions).map(([k,v])=>{v.path=mapped(k);if(v.children)v.children=v.children.map(c=>({...c,path:mapped(c.path)}));return [mapped(k),v];}));if(path.split('/').length===2){schema.rootOrder=schema.rootOrder.map(t=>t===oldTag?newTag:t);schema.pageTags=(schema.pageTags||[]).map(t=>t===oldTag?newTag:t);schema.terminal='</'+schema.rootOrder.at(-1)+'>';}}
  // Rename actual sample nodes by the old AST, not unrelated text/aliases.
  MimaStoryProtocol.verify(schema);
  if(newTag!==oldTag||fields.some((f,i)=>f!==nextFields[i])){const raw=sample.value,ast=MimaStoryProtocol.inspect(raw,original).ast,changes=[];const visit=n=>{const to=n.path===path?newTag:n.path?.startsWith(path+'/@')?rename.get(n.tag):null;if(to&&to!==n.tag){if(n.sourceTag===n.tag)changes.push([n.rawStart+1,n.rawStart+1+n.sourceTag.length,to]);if(n.complete){const m=raw.slice(n.innerEnd,n.rawEnd).match(/^<\/([^\s>]+)/);if(m&&m[1]===n.tag)changes.push([n.innerEnd+2,n.innerEnd+2+m[1].length,to]);}}for(const c of n.children||[])visit(c);};visit(ast.root);let updated=raw;for(const [a,b,v]of changes.sort((x,y)=>y[0]-x[0]))updated=updated.slice(0,a)+v+updated.slice(b);sample.value=updated;}const next=JSON.stringify(schema,null,2);if(next!==json.value){json.value=next;loadedJson=next;}path=newPath;return schema;
 }
 function sampleNodes(schema,predicate){const nodes=[];const visit=n=>{if(predicate(n))nodes.push(n);else for(const c of n.children||[])visit(c);};visit(MimaStoryProtocol.inspect(sample.value,schema).ast.root);return nodes;}
 function applySampleEdits(edits){let raw=sample.value;for(const [a,b,value]of edits.sort((x,y)=>y[0]-x[0]||y[1]-x[1]))raw=raw.slice(0,a)+value+raw.slice(b);return raw;}
 function writeStructure(schema,nextPath,nextSample){MimaStoryProtocol.verify(schema);json.value=JSON.stringify(schema,null,2);sample.value=nextSample;load(schema,nextPath);}
 function removeParentLink(schema,key){const d=schema.definitions[key],parent=schema.definitions[key.slice(0,key.lastIndexOf('/'))];if(parent){parent.children=parent.children.filter(c=>c.path!==key);if(parent.aliases)for(const a of Object.keys(parent.aliases))if(parent.aliases[a]===d.tag)delete parent.aliases[a];}else{schema.rootOrder=schema.rootOrder.filter(t=>t!==d.tag);schema.pageTags=(schema.pageTags||[]).filter(t=>t!==d.tag);}}
 function addParentLink(schema,key,parentPath){const d=schema.definitions[key];if(parentPath){const parent=schema.definitions[parentPath];parent.children.push({path:key,min:0,max:null});}else{const pos=schema.local?schema.rootOrder.length:Math.max(0,schema.rootOrder.length-1);schema.rootOrder.splice(pos,0,d.tag);if(d.kind!=='prose')(schema.pageTags||=[]).push(d.tag);}}
 function rootInsertAt(schema){if(schema.local)return sample.value.length;const endTag=schema.rootOrder.at(-1);return sampleNodes(schema,n=>n.path==='/'+endTag)[0]?.rawStart??sample.value.length;}
 function targetInsertAt(schema,parentPath){return parentPath?sampleNodes(schema,n=>n.path===parentPath&&n.complete)[0]?.innerEnd:rootInsertAt(schema);}
 function addStructureControls(schema,d){
  const actions=document.createElement('details');actions.className='mima-settings-fold';const heading=document.createElement('summary');heading.textContent='新增、删除或调整标签';actions.append(heading);const area=document.createElement('div');area.className='mima-settings-fold-body';actions.append(area);host.append(actions);
  const input=(label,placeholder='')=>{const wrap=document.createElement('label');wrap.className='form-label';wrap.textContent=label;const el=document.createElement('input');el.className='field';el.placeholder=placeholder;el.dataset.nativeAction='1';wrap.append(el);area.append(wrap);return el;};
  const picker=(label,items,selected='')=>{const wrap=document.createElement('label');wrap.className='form-label';wrap.textContent=label;const el=document.createElement('select');el.className='field';el.dataset.nativeAction='1';for(const [value,name]of items)el.add(new Option(name,value));el.value=selected;wrap.append(el);area.append(wrap);return el;};
  const button=(label,run,danger=false)=>{const el=document.createElement('button');el.type='button';el.className=danger?'danger-btn':'ghost-btn';el.textContent=label;el.onclick=()=>{try{run();}catch(error){toast(error.message);}};area.append(el);};
  const parents=[['','最外层'],...Object.values(schema.definitions).filter(x=>x.kind==='container').map(x=>[x.path,x.path.replaceAll('/',' › ')])];
  const tag=input('新标签名称','例如：天气'),kind=picker('标签类型',[['record','内容 / 字段'],['container','栏目容器'],['prose','正文']],'record'),parent=picker('放在哪个栏目',parents,d.kind==='container'?d.path:d.path.slice(0,d.path.lastIndexOf('/')));
  button('＋ 新增标签',()=>{const name=tag.value.trim(),type=kind.value,target=parent.value;if(!validName.test(name))throw Error('请输入有效标签名');const original=commit(),next=JSON.parse(JSON.stringify(original)),key=target+'/'+name;if(next.definitions[key])throw Error('这一层已有同名标签');if(target&&next.definitions[target]?.kind!=='container')throw Error('请选择栏目容器');const node={path:key,tag:name,kind:type};if(type==='record')Object.assign(node,{fields:[],fieldRules:{},templates:[{fields:[],html:'<div class="mima-custom-protocol-record">$1</div>'}]});if(type==='container')Object.assign(node,{children:[],openHtml:'<div class="mima-custom-protocol">',closeHtml:'</div>'});next.definitions[key]=node;addParentLink(next,key,target);next.terminal='</'+next.rootOrder.at(-1)+'>';const at=targetInsertAt(original,target),fragment='<'+name+'>'+(type==='container'?'':'示例内容')+'</'+name+'>';writeStructure(next,key,Number.isInteger(at)?applySampleEdits([[at,at,fragment]]):sample.value);});
  const move=picker('将当前标签移动到',parents.filter(([key])=>key!==d.path&&!key.startsWith(d.path+'/')),d.path.slice(0,d.path.lastIndexOf('/')));
  button('移动当前标签',()=>{const destination=move.value,original=commit(),key=path,node=original.definitions[key],oldParent=key.slice(0,key.lastIndexOf('/'));if(destination===oldParent)return;if(destination===key||destination.startsWith(key+'/'))throw Error('不能移动到自身的子栏目');const next=JSON.parse(JSON.stringify(original)),newKey=destination+'/'+node.tag;if(next.definitions[newKey])throw Error('目标栏目已有同名标签');const nodes=sampleNodes(original,n=>n.path===key);const at=targetInsertAt(original,destination);if(nodes.length&&!Number.isInteger(at))throw Error('样例中没有目标栏目，请先在样例补上该栏目');const raw=sample.value,edits=nodes.map(n=>[n.rawStart,n.rawEnd,'']);if(nodes.length)edits.push([at,at,nodes.map(n=>raw.slice(n.rawStart,n.rawEnd)).join('')]);removeParentLink(next,key);const mapped=k=>k===key||k.startsWith(key+'/')?newKey+k.slice(key.length):k;next.definitions=Object.fromEntries(Object.entries(next.definitions).map(([k,v])=>{v.path=mapped(k);if(v.children)v.children=v.children.map(c=>({...c,path:mapped(c.path)}));return [mapped(k),v];}));addParentLink(next,newKey,destination);next.terminal='</'+next.rootOrder.at(-1)+'>';writeStructure(next,newKey,applySampleEdits(edits));});
  button('删除当前标签及子项',()=>{if(!confirm('删除草稿中的这个标签及子项？旧剧情与旧格式版本不受影响。'))return;const original=commit(),next=JSON.parse(JSON.stringify(original)),key=path,nodes=sampleNodes(original,n=>n.path===key);removeParentLink(next,key);for(const k of Object.keys(next.definitions))if(k===key||k.startsWith(key+'/'))delete next.definitions[k];next.terminal='</'+next.rootOrder.at(-1)+'>';writeStructure(next,key.slice(0,key.lastIndexOf('/')),applySampleEdits(nodes.map(n=>[n.rawStart,n.rawEnd,''])));},true);
  if(d.kind==='record'){
   const fieldName=input('新增字段名称','例如：内容');
   button('＋ 新增字段',()=>{const name=fieldName.value.trim(),original=commit(),next=JSON.parse(JSON.stringify(original)),key=path,def=next.definitions[key];if(!validName.test(name)||def.fields.includes(name))throw Error('字段名称无效或重复');const wasEmpty=!def.fields.length;def.fields.push(name);(def.fieldRules||={})[name]={required:false};for(const t of def.templates){t.fields.push(name);if(!wasEmpty)t.html+='<div>'+name+'：$'+t.fields.length+'</div>';}
    const nodes=sampleNodes(original,n=>n.path===key&&n.complete),raw=sample.value,edits=nodes.map(n=>wasEmpty?[n.innerStart,n.innerEnd,'<'+name+'>'+raw.slice(n.innerStart,n.innerEnd)+'</'+name+'>']:[n.innerEnd,n.innerEnd,'<'+name+'>示例内容</'+name+'>']);writeStructure(next,key,applySampleEdits(edits));});
   if(d.fields.length){const drop=picker('要删除的字段',d.fields.map(f=>[f,f]),d.fields.at(-1));button('删除所选字段',()=>{const name=drop.value;if(!confirm('删除草稿中的字段 '+name+'？'))return;const original=commit(),next=JSON.parse(JSON.stringify(original)),key=path,def=next.definitions[key];if(!def.fields.includes(name))throw Error('字段已变化');def.fields=def.fields.filter(f=>f!==name);delete def.fieldRules?.[name];if(def.aliases)for(const a of Object.keys(def.aliases))if(def.aliases[a]===name)delete def.aliases[a];if(def.mergeAdjacentFields)def.mergeAdjacentFields=def.mergeAdjacentFields.filter(f=>f!==name);
    for(const t of def.templates){const old=t.fields.slice(),fields=old.filter(f=>f!==name);t.html=t.html.replace(/\$(\d+)/g,(_,i)=>{const f=old[Number(i)-1];return f===name?'':fields.includes(f)?'$'+(fields.indexOf(f)+1):'';});t.fields=fields;if(!def.fields.length&&!/\$1(?!\d)/.test(t.html))t.html+='<div>$1</div>';}
    const raw=sample.value,nodes=sampleNodes(original,n=>n.path===key+'/@'+name),edits=nodes.map(n=>[n.rawStart,n.rawEnd,def.fields.length?'':raw.slice(n.innerStart,n.innerEnd)]);writeStructure(next,key,applySampleEdits(edits));},true);}
  }
 }
 qs('native-tag-search').oninput=()=>{try{options(read());}catch(error){toast(error.message);}};
 select.onchange=()=>{const next=select.value;try{const schema=commit();load(schema,next===path?path:next);}catch(error){select.value=path;toast(error.message);}};
 qs('native-json-refresh').onclick=()=>{try{const schema=read();MimaStoryProtocol.verify(schema);load(schema,path);}catch(error){toast(error.message);}};
 const advanced=json.closest('details');advanced.addEventListener('toggle',()=>{if(advanced.open&&json.value===loadedJson)try{const schema=commit();load(schema,path);}catch(error){toast(error.message);}});
 load(read());return {hasChanges:()=>formChanged(),commit:()=>{const schema=commit();load(schema,path);return schema;}};
}
function openNativeProtocolEditor(pack){
 const edit=editorState={type:'native-protocol',id:pack.id,old:pack},body=qs('editor-body'),resource=pack.protocolResource;
 qs('editor-title').textContent='编辑标签 · '+pack.name;qs('editor-eyebrow').textContent='自定义标签 · 原生解析';
 body.innerHTML=`<label class="form-label" for="native-name">名称</label><input id="native-name" class="field"><p class="row-sub">${Object.keys(resource.schema.definitions).length} 项标签定义 · 结尾 ${escapeHtml(resource.schema.terminal)} · ${arr(pack.rules).length} 条附加正则</p><label class="check-row"><input type="checkbox" id="native-enabled"> 启用标签</label><label class="form-label" for="native-tag-select">选择要编辑的标签</label><input id="native-tag-search" class="field" type="search" placeholder="搜索标签名称或所属栏目" aria-label="搜索标签"><select id="native-tag-select" class="field"></select><div id="native-tag-fields" class="settings-section"></div><details class="mima-settings-fold"><summary>高级编辑（完整 JSON）</summary><textarea id="native-schema" class="field textarea tall" spellcheck="false"></textarea><button type="button" class="ghost-btn" id="native-json-refresh">应用 JSON 到表单</button></details><label class="form-label" for="native-sample">完整格式样例</label><textarea id="native-sample" class="field textarea tall" spellcheck="false"></textarea><details class="mima-settings-fold"><summary>其他设置</summary><label class="form-label" for="native-desc">说明</label><input id="native-desc" class="field"><label class="form-label" for="native-priority">优先级</label><input id="native-priority" class="field" type="number"><button type="button" class="ghost-btn" id="native-extra-rules">附加正则</button></details><p class="helper">原生定义负责直接解析和美化，不需要把它们重新转换为正则。高级结构可在完整 JSON 中编辑。</p><button type="button" class="ghost-btn" id="native-preview">预览当前草稿</button><p class="row-sub" id="native-preview-status" aria-live="polite"></p><iframe id="regex-test-preview" title="正式页面预览" hidden></iframe>`;
 qs('native-name').value=pack.name;qs('native-enabled').checked=pack.enabled!==false;qs('native-schema').value=JSON.stringify(resource.schema,null,2);qs('native-sample').value=resource.sample;qs('native-desc').value=pack.description||'';qs('native-priority').value=String(pack.priority??50);
 const form=bindNativeTagFields();const resourceValues=()=>JSON.stringify(['native-name','native-enabled','native-schema','native-sample','native-desc','native-priority'].map(id=>{const el=qs(id);return el.type==='checkbox'?el.checked:el.value;})),initialResource=resourceValues();edit.hasChanges=()=>form.hasChanges()||resourceValues()!==initialResource;
 qs('native-preview').onclick=async()=>{
  edit.previewController?.abort();const controller=new AbortController();edit.previewController=controller;
  const show=message=>{if(editorState===edit&&!controller.signal.aborted)commitRegexPreviewText(qs('native-preview-status'),message);};
  try{
   const schema=form.commit(),draft={...pack,protocolResource:{...resource,schema,sample:qs('native-sample').value}};
   MimaStoryProtocol.verifyTemplates(schema);const report=MimaStoryProtocol.inspect(draft.protocolResource.sample,schema);
   const mounted=arr(currentSessionData?.regexPackIds).map(id=>id===pack.id?draft:regexPacks.find(p=>p.id===id)).filter(Boolean);
   if(!mounted.some(p=>p.id===draft.id))mounted.push(draft);
   const value=await MimaStandalone.applyRegexForSessionAsync(currentSessionData||{},draft.protocolResource.sample,'display',null,{signal:controller.signal,packs:mounted,protocolPack:draft});
   const resources=new Map();for(const p of mounted)for(const [id,row]of MimaStoryDisplay.inspectPack(p).resources)resources.set(id,row);
   await regexPreview(value,resources,edit,controller.signal);
   show(report.ok?'当前草稿预览已更新，尚未保存':'当前草稿预览已更新；样例提示：'+(report.issues[0]?.description||'格式不完整'));
  }catch(error){show(error.message);}
 };
 qs('native-extra-rules').onclick=()=>{if(editorHasUnsavedChanges()&&!confirm('尚有未保存的标签修改，确定放弃并编辑附加正则？'))return;closeEditor();openRegexPackEditor(pack.id,true);};
 setupEditorButtons(()=>deleteRegexPack(pack.id,pack),async()=>{try{const schema=form.commit(),protocolResource={...resource,schema,sample:qs('native-sample').value};const patch={...pack,name:qs('native-name').value||pack.name,description:qs('native-desc').value,priority:Number(qs('native-priority').value||50),enabled:qs('native-enabled').checked,protocolResource};releaseEditorKeyboardForSave();const result=await fetchStory('/regex-packs/'+encodeURIComponent(pack.id),'PATCH',patch);if(!result?.success)throw Error(result?.msg||'标签未保存');mimaUpdateCommittedResource('regex',result.data);if(editorState===edit)closeEditor();editorSaveNotice('标签已保存');}catch(error){editorSaveStatus(error.message,'error');}});showEditorModal();
}
function openRegexPackEditor(id=null,extraRules=false){
 const old=id?regexPacks.find(x=>x.id===id):null;if(old?.protocolResource&&!extraRules)return openNativeProtocolEditor(old);if(id&&!old)return toast('正则包已不存在，请刷新列表');
 const draft=MimaRegexEngine.normalizePack(old||{name:'新正则包',description:'',priority:50,enabled:true,rules:[]});
 editorState={type:'regex-pack',id,draft:MimaRegexEditor.copyPack(draft)};
 qs('editor-title').textContent=id?`编辑正则 · ${old.name}`:'新建正则包';qs('editor-eyebrow').textContent='REGEX PACK（正则包）';
 renderRegexPackEditorBody();setupEditorButtons(id?()=>deleteRegexPack(id,old):null,saveRegexPackEditor);showEditorModal();
}
function renderRegexPackEditorBody(){MimaRegexEditor.mount(editorState,qs('editor-body'));restoreRegexTester();}
function captureRegexDraft(){if(editorState?.type==='regex-pack')captureRegexTester();}
function addRegexRule(){if(MimaRegexEditor.isLoading(editorState))return;captureRegexDraft();editorDraftStructureChanged=true;editorState.draft.rules.push(MimaRegexEngine.normalizeRule(defaultRegexRule()));MimaRegexEditor.added(editorState);}
function removeRegexRule(i){if(MimaRegexEditor.isLoading(editorState))return;captureRegexDraft();editorDraftStructureChanged=true;editorState.draft.rules.splice(i,1);MimaRegexEditor.removed(editorState,i);}
function captureRegexTester(){if(!editorState||editorState.type!=='regex-pack')return;editorState.tester={input:qs('regex-test-input')?.value||'',phase:qs('regex-test-phase')?.value||'display',mode:qs('regex-test-mode')?.value||'session',output:qs('regex-test-output')?.textContent||''};}
function restoreRegexTester(){const t=editorState?.tester;if(!t)return;qs('regex-test-input').value=t.input;qs('regex-test-phase').value=t.phase;qs('regex-test-mode').value=t.mode;commitRegexPreviewText(qs('regex-test-output'),t.output);}
function commitRegexPreviewText(node,text){node.textContent=text;window.MimaNativePolish?.content(node);}
async function regexPreview(value,resources,edit,signal){
 const previous=qs('regex-test-preview');if(!previous||signal.aborted)return null;
 const oldContainer=previous.closest('.mima-regex-preview-wrap')||previous;
 const wrap=document.createElement('div');wrap.className='mima-regex-preview-wrap';
 // The staging frame has its own full viewport and occupies no editor height.
 wrap.style.cssText='position:absolute;top:0;left:0;overflow:hidden;width:0;height:0;visibility:hidden';oldContainer.after(wrap);
 const frame=previous.cloneNode(false);frame.removeAttribute('id');frame.hidden=false;
 frame.style.cssText='position:absolute;left:0;top:0;max-width:none;margin:0;border:0;box-sizing:content-box;width:'+innerWidth+'px;height:'+innerHeight+'px';wrap.append(frame);
 const owns=()=>editorState===edit&&!signal.aborted&&frame.isConnected,abort=()=>wrap.remove();signal.addEventListener('abort',abort,{once:true});
 try{
  const html=document.documentElement.cloneNode(false);html.classList.remove('mima-settings-paint-guard','mima-editor-open','mima-composer-keyboard','mima-atl-editing');
  const head=document.createElement('head'),base=document.createElement('base');base.href=document.baseURI;head.append(base);
  const body=document.body.cloneNode(false);
  const realApp=document.querySelector('.app-shell'),realChat=qs('story-chat-box'),realArticle=realChat?.querySelector('.message.assistant-msg');
  const canvas=document.getElementById('mima-keyboard-theme-underlay');if(canvas)body.append(canvas.cloneNode(true));
  const app=realApp?.cloneNode(false)||document.createElement('div');app.className=realApp?.className||'app-shell';
  const chat=realChat?.cloneNode(false)||document.createElement('main');chat.id='story-chat-box';chat.className=realChat?.className||'chat-box tavern-story-scope';
  const article=realArticle?.cloneNode(false)||document.createElement('article');article.className=realArticle?.className||'message assistant-msg';
  const header=realArticle?.querySelector('.msg-header');if(header)article.append(header.cloneNode(true));
  const content=document.createElement('div');content.className='msg-content tavern-story-content safe-html-content';article.append(content);chat.append(article);app.append(chat);body.append(app);
  // Keep the formal coordinate system and media viewport. Only the preview
  // carrier scroll/height differs; the iframe uses the same physical coordinates as the formal page.
  const style=document.createElement('style');style.textContent='html,body{height:auto!important;min-height:100%;overflow:auto!important;margin:0}body{display:block}.app-shell{position:relative!important;left:0!important;top:0!important;width:100%!important;height:auto!important;max-height:none!important}#story-chat-box{height:auto!important;max-height:none!important;overflow:visible!important}';html.append(head,body);
  const doc=frame.contentDocument;doc.open();doc.write('<!doctype html>'+html.outerHTML);doc.close();
  MimaUiDensity.snapshotHead(doc.head);doc.head.append(doc.importNode(style,true));
  await Promise.all([...doc.querySelectorAll('link[rel="stylesheet"]')].map(link=>link.sheet?null:new Promise((resolve,reject)=>{link.addEventListener('load',resolve,{once:true});link.addEventListener('error',()=>reject(Error('预览样式载入失败')),{once:true});signal.addEventListener('abort',resolve,{once:true});})));
  if(!owns())return null;const sources=await MimaFontManager.frameFontSources();if(!owns())return null;
  await Promise.all(sources.map(source=>{const face=new frame.contentWindow.FontFace(source.family,source.source,source.descriptors);doc.fonts.add(face);return face.load();}));if(!owns())return null;
  const displayCompiler=MimaStoryDisplay.forWindow(frame.contentWindow),host=doc.querySelector('.tavern-story-content'),context=appendRenderedContent(host,value,true,true,{resources:resources instanceof Map?[...resources.values()]:resources,displayCompiler});
  // A staged offscreen iframe can suspend its own animation frames. The
  // visible editor owns the commit, and the geometry reads lay out the frame.
  await doc.fonts.ready;await new Promise(resolve=>requestAnimationFrame(resolve));if(!owns())return null;
  const border=getComputedStyle(frame);frame.style.width=innerWidth+(parseFloat(border.borderLeftWidth)||0)+(parseFloat(border.borderRightWidth)||0)+'px';frame.style.height=innerHeight+(parseFloat(border.borderTopWidth)||0)+(parseFloat(border.borderBottomWidth)||0)+'px';
  const carrier=doc.getElementById('story-chat-box').getBoundingClientRect();frame.style.transform='translate('+(-carrier.left)+'px,'+(-carrier.top)+'px)';
  const oldHost=previous.contentDocument?.querySelector('[data-mima-display-boundary]');
  if(oldHost)previous.contentWindow?.MimaStoryDisplay?.clearHost(oldHost);
  oldContainer.remove();frame.id='regex-test-preview';wrap.style.cssText='position:relative;overflow:auto;width:100%;height:360px;min-width:0';
  window.MimaNativePolish?.content(wrap);return context.diagnostics;
 }finally{signal.removeEventListener('abort',abort);if(frame.id!=='regex-test-preview')wrap.remove();}
}
async function testRegexDraft(){
 const edit=editorState;
 if(edit?.type!=='regex-pack'||MimaRegexEditor.isLoading(edit))return;
 edit.previewController?.abort();
 const controller=new AbortController();edit.previewController=controller;
 const signal=controller.signal,out=qs('regex-test-output'),warnings=qs('regex-test-warnings');
 const owns=()=>editorState===edit&&edit.previewController===controller&&!signal.aborted;
 const input=qs('regex-test-input').value,phase=qs('regex-test-phase').value,full=qs('regex-test-mode').value==='session';
 out.textContent='正在转换…';commitRegexPreviewText(warnings,'');
 try{
  const draft=MimaStoryDisplay.preparePack(MimaRegexEditor.snapshot(edit)),checked=MimaRegexEngine.validatePack(draft);
  if(!checked.ok)throw Error(checked.invalid.map(rule=>rule.name+'：'+rule.error).join('；'));
  const session=currentSessionData;
  let packs=[checked.pack];
  if(full&&session){
   const library=new Map(regexPacks.map(pack=>[pack.id,pack]));
   packs=arr(session.regexPackIds).map(id=>id===edit.id?checked.pack:library.get(id)).filter(Boolean);
   if(!arr(session.regexPackIds).includes(edit.id))packs.push(checked.pack);
  }
  let value=packs.some(pack=>pack.protocolResource)&&phase==='display'?await MimaStandalone.applyRegexForSessionAsync(session||{},input,phase,null,{signal,packs,protocolPack:full?MimaStandalone.activeDisplayContract(session)?.pack||null:checked.pack}):await MimaRegexEngine.applyAsync(input,packs,phase,null,{signal});
  if(full&&(phase==='display'||phase==='prompt'))value=MimaStandalone.resolveMacrosForSession(session,value);
  if(!owns())return;
  commitRegexPreviewText(out,value);
  const resources=new Map();
  for(const pack of packs)if(pack.enabled!==false)for(const [id,row] of MimaStoryDisplay.inspectPack(pack).resources)resources.set(id,row);
  const losses=await regexPreview(value,resources,edit,signal);
  if(owns()){
   commitRegexPreviewText(warnings,losses?.length?losses.map(item=>item.reason+(item.rule?' · '+item.rule:'')).join('；'):'');
   captureRegexTester();
  }
 }catch(error){if(owns())commitRegexPreviewText(warnings,'预览未完成：'+error.message);}
}
async function saveRegexPackEditor(){
 const edit=editorState;
 if(edit?.type!=='regex-pack'||edit.__editorDeletePending||MimaRegexEditor.isLoading(edit))return;
 const pack=MimaRegexEditor.snapshot(edit);
 releaseEditorKeyboardForSave();
 const res=await fetchStory(edit.id?`/regex-packs/${encodeURIComponent(edit.id)}`:'/regex-packs',edit.id?'PATCH':'POST',pack);
 if(!res?.success){if(editorState===edit)editorSaveStatus('正则包未保存：'+(res?.msg||'存储未确认'),'error');return;}
 if(!res.data?.id){if(editorState===edit)editorSaveStatus('正则包保存返回值不完整','error');return;}
 mimaUpdateCommittedResource('regex',res.data);
 if(editorState===edit)closeEditor();
 editorSaveNotice('正则包已保存 ✓');
}
async function deleteRegexPack(id,baseline=null){return deleteNativeResource('regexPacks',id,baseline);}
async function importExampleTagFormat(){try{const response=await fetch('./protocols/example-local.json');if(!response.ok)throw Error('示例读取失败');await importProtocolBundle(await response.json());}catch(error){toast(error.message);}}
function chooseRegexImport(){qs('regex-file-input').value='';qs('regex-file-input').click()}
function chooseProtocolBundleAction(existingPack,existingPreset){
 return new Promise(resolve=>{
  const dialog=document.createElement('dialog');dialog.className='mima-bulk-delete-dialog';dialog.setAttribute('aria-label','同名协议整包导入');
  const title=document.createElement('h3');title.textContent='已有这份协议整包';
  const text=document.createElement('p');text.textContent='已存在：'+[existingPack&&'正则「'+existingPack.name+'」',existingPreset&&'预设「'+existingPreset.name+'」'].filter(Boolean).join('、')+'。更新替换会覆盖这两份资源的现有内容；另存会保留原件并创建新的配套整包。';
  const actions=document.createElement('div');actions.className='toolbar';let settled=false;
  const finish=value=>{if(settled)return;settled=true;if(dialog.open&&dialog.close)dialog.close();dialog.remove();resolve(value);};
  for(const [value,label]of [['replace','更新替换'],['copy','另存为新整包'],['cancel','取消']]){const button=document.createElement('button');button.type='button';button.className=value==='replace'?'danger-btn':'ghost-btn';button.textContent=label;button.onclick=()=>finish(value);actions.append(button);}
  dialog.append(title,text,actions);dialog.addEventListener('cancel',event=>{event.preventDefault();finish('cancel');});dialog.addEventListener('close',()=>finish('cancel'));document.body.append(dialog);
  if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','');actions.lastElementChild.focus();
 });
}
let protocolImportPending=false;
async function importProtocolBundle(raw){
 if(protocolImportPending)throw Error('已有协议整包正在导入，请先完成该操作');
 protocolImportPending=true;try{
 if(raw?.format!=='mimamao-semantic-protocol-bundle'||raw.version!==1||!raw.data?.regexPack?.protocolResource||!raw.data?.preset)throw Error('语义标签整包不完整');
 await MimaStoryProtocol.preflight(raw.data.regexPack.protocolResource);
 const owner=currentSessionId,existingPack=regexPacks.find(pack=>pack.id===raw.data.regexPack.id),existingPreset=presets.find(preset=>preset.id===raw.data.preset.id);
 const action=existingPack||existingPreset?await chooseProtocolBundleAction(existingPack,existingPreset):'create';if(action==='cancel')return {status:'CANCELLED'};
 const data=JSON.parse(JSON.stringify(raw.data));
 data.regexPack.protocolIdentity=data.regexPack.protocolIdentity||data.regexPack.id;
 if(action==='copy'){
  const suffix=globalThis.crypto?.randomUUID?.()||Date.now()+'-'+Math.random().toString(36).slice(2);
  data.regexPack.id='regexp-'+suffix;data.preset.id='preset-'+suffix;
  data.regexPack.name=(data.regexPack.name||'协议')+'（副本）';data.preset.name=(data.preset.name||'配套预设')+'（副本）';
  data.regexPack.protocolResource.presetId=data.preset.id;
 }
 const result=await fetchStory('/assistant/regex-bundle','POST',{...data,sessionId:null,replaceBundle:action==='replace',expectedResources:{regexUpdatedAt:existingPack?.updatedAt??null,presetUpdatedAt:existingPreset?.updatedAt??null}});
 if(!result.success)throw Error(result.msg||'整包保存失败');
 await MimaTavernBridge.syncResources({sessionId:owner,storeRevision:result.data.storeRevision});
 if(currentSessionId===owner){renderSettings();refreshChatBox();}
 toast('标签和配套预设已保存。勾选标签即可使用，预设可独立挂载。');
 return {status:action==='copy'?'COPIED':action==='replace'?'REPLACED':'CREATED',data:result.data};
 }finally{protocolImportPending=false;}
}
async function importRegexFile(file){
 if(!file)return;
 try{
  const raw=JSON.parse(await file.text());
  if(raw.format==='mimamao-semantic-protocol-bundle')return await importProtocolBundle(raw);
  const src=raw.data||raw,checked=MimaRegexEngine.validatePack(src);
  if(!checked.ok)throw Error(checked.invalid.map(x=>x.name+': '+x.error).join('；'));
  const res=await fetchStory('/regex-packs','POST',{...checked.pack,id:undefined,name:checked.pack.name||file.name.replace(/\.json$/i,'')});
  if(!res.success)throw Error(res.msg||'导入失败');
  mimaUpdateCommittedResource('regex',res.data);toast('已导入 '+res.data.name+'，勾选即可挂载');
 }catch(error){toast('正则包导入失败：'+error.message);}
}
function exportRegexPack(id){
 const pack=regexPacks.find(row=>row.id===id);if(!pack)return;
 const binding=currentSessionData?.promptSettings?.displayContract;
 const preset=pack.protocolResource?presets.find(row=>row.id===(binding?.packId===id?binding.presetId:pack.protocolResource.presetId)):null;
 if(pack.protocolResource&&preset)return downloadJson(pack.name+'.mimatavern-protocol.json',{format:'mimamao-semantic-protocol-bundle',version:1,data:{regexPack:pack,preset}});
 downloadJson(pack.name+'.mimatavern-regex.json',{format:'mimamao-tavern-regex-pack',version:1,data:pack});
 if(pack.protocolResource)toast('已导出独立标签资源');
}

function regexWorldbookScopeOptions(settings){
 const pages=new Map();
 for(const {contract} of arr(currentSessionData?.displayProtocols)){
  for(const page of Object.values(contract?.schema?.pages||{}))if(page.records.length)pages.set('page:'+page.tag,page.label);
  for(const tag of contract?.schema?.pageTags||[])pages.set('page:'+tag,tag);
 }
 const active=MimaStandalone.activeDisplayContract(currentSessionData);
 if(active?.numbered||active?.pack?.protocolResource)try{
  const schema=active.pack.protocolResource?.schema||MimaShortProtocol.templateSchema(active.preset.content,{terminal:active.terminal});
  for(const page of Object.values(schema.pages||{}))if(page.records.length)pages.set('page:'+page.tag,page.label);
  for(const tag of schema.pageTags||[])pages.set('page:'+tag,tag);
 }catch(error){console.warn('无法显示未通过检查的短协议栏目',error);}
 const scope=settings.worldbookProtocolRange||'all';
 if(scope.startsWith('page:')&&!pages.has(scope))pages.set(scope,'已选择的栏目 '+scope.slice(5));
 return [['all','全文（含状态栏）'],['narrative','玩家输入与角色正文'],...pages].map(([key,label])=>
  `<option value="${escapeHtml(key)}" ${scope===key?'selected':''}>${escapeHtml(label)}</option>`).join('');
}
function contextLayerSettings(ps){
 const p=MimaStoryMemory.policy(ps.storyMemoryPolicy),cfg=MimaStandalone.getApiConfig(),usage=MimaStandalone.getLastUsage();let cap;
 try{cap=MimaStandalone.resolveContextBudget(cfg,'story');}catch(e){cap={usable:null};}
 const options=(values,current)=>values.map(([v,label])=>`<option value="${v}" ${v===current?'selected':''}>${label}</option>`).join('');
 const num=(id,label,v,min,max)=>`<div><label class="form-label" for="${id}">${label}</label><input class="field" id="${id}" type="number" min="${min}" max="${max}" step="1" value="${v}"></div>`;
 return `<section class="settings-section"><h3>上下文与分段记忆</h3><div class="context-window-link"><strong>模型：${escapeHtml(cfg.model||'尚未选择')}</strong><span>当前可用输入预算：${cap.usable==null?'未知 / 未限制':cap.usable.toLocaleString()+' Tokens'}（离线估算） · 单次输入上限 ${cfg.contextBudgetProfile.inputLimit||'不额外限制'}</span><span>${usage&&usage.model===cfg.model&&usage.inputTokens!=null?'最近 Provider 报告输入：'+usage.inputTokens.toLocaleString()+' Tokens':'尚无当前模型最近的真实用量报告'}</span><button class="ghost-btn" onclick="openSettings('api')">模型容量 / 输入上限</button></div>
 <div class="form-grid"><div><label class="form-label">超限处理</label><select class="field" id="ctx-layer-mode">${options([['legacy','旧滚动记忆（兼容）'],['notice','仅提示'],['confirm','确认后整理'],['auto','自动整理']],p.mode)}</select></div>
 <div><label class="form-label">二次归并</label><select class="field" id="ctx-layer-merge">${options([['notice','仅提醒'],['confirm','确认后合并'],['auto','自动合并']],p.mergeMode)}</select></div>
 ${num('ctx-trim-batch','每批整理最早的完整轮数',Number(ps.contextTrimBatchRounds??10),1,100)}${num('ctx-trim-min-recent','至少保留最近的完整轮数',Number(ps.contextMinRecentRounds??20),1,100000)}
 ${num('ctx-layer-target','每段摘要目标字数',p.targetChars,100,250000)}${num('ctx-layer-threshold','分段累计合并阈值（Tokens）',p.mergeTokens,100,100000000)}
 ${num('ctx-layer-merge-target','归并目标字数',p.mergeTargetChars,100,250000)}${num('ctx-layer-keep','归并时保留最新分段数',p.keepSegments,0,100)}
 ${num('ctx-layer-max','自动整理单次最多请求次数',p.maxRequests,1,20)}
 <div><label class="form-label">记忆模型（留空继承记忆页设置）</label><input class="field" id="ctx-layer-model" value="${escapeHtml(p.model)}"></div></div>
 <label class="check-row"><input id="ctx-inject-saved-rolling" type="checkbox" ${ps.injectSavedRolling!==false?'checked':''}> 让 AI 参考以前保存的剧情摘要（与自动生成独立）</label><label class="check-row"><input id="ctx-layer-raw" type="checkbox" ${p.rawPreferred?'checked':''}> 预算允许时优先发送原文（保留已整理记忆）</label><p class="helper">旧滚动自动整理与新分层模式互斥。只移出有效摘要已覆盖的完整轮次，本地原文全部保留。保留近期轮次后仍超限时会停止发送。自动整理/自动归并可能收费，互相独立授权。</p>
 <div class="toolbar"><button id="ctx-layer-save" class="primary-btn" type="button" onclick="saveContextSettings()">保存设置</button><button class="ghost-btn" onclick="previewContextLayerPlan()">免费预览整理计划</button><button class="ghost-btn" onclick="openSettings('memory')">查看全部记忆</button></div><div id="context-layer-plan" class="helper" role="status">预览使用已保存设置；未保存的修改不会生效。</div></section>`;
}
async function previewContextLayerPlan(){
 const id=currentSessionId,el=qs('context-layer-plan');if(!el||!id)return;
 el.planAbort?.abort();const controller=el.planAbort=new AbortController();
 el.textContent='正在估算完整请求…';
 const result=await fetchStory(`/sessions/${encodeURIComponent(id)}/context-plan`,'POST',{draft:qs('story-input')?.value||'',directorNote:qs('director-note')?.value||''},false,null,controller.signal);
 if(controller.signal.aborted||id!==currentSessionId||el!==qs('context-layer-plan'))return;
 const p=result.data?.contextPlan;
 if(!result.success){el.textContent=result.msg||'预览失败';return;}
 if(!p){el.textContent='完整输入估算 '+result.data.inputTokens.toLocaleString()+' Tokens（旧预算模式）';return;}
 const parts=Object.entries(p.breakdown||{}).map(([k,v])=>({memory:'记忆',persona:'Persona',preset:'预设',world_info:'世界书',history:'原文历史',latestInput:'最新输入',player_material:'固定资料',builtin:'内置协议',other:'其他协议与开销'}[k]||k)+' '+v.toLocaleString()).join(' · ');
 el.textContent=`完整输入约 ${p.fullInputTokens.toLocaleString()} / ${p.budget.usable?.toLocaleString()||'未知'} Tokens；超出 ${(p.deficit??Math.max(0,p.fullInputTokens-(p.budget.usable??Infinity))).toLocaleString()} Tokens；整理后预计 ${p.estimatedInputTokens.toLocaleString()}；完整批次 ${p.segments.length}，拟移出 ${p.segments.reduce((n,x)=>n+x.rounds,0)} 轮。${p.mergeCandidate?'已达到归并条件。':''} ${p.blockedReason||''} ${p.memoryPlan?'记忆模型 '+p.memoryPlan.model+'，预计 '+p.memoryPlan.requestCount+' 次请求，输入 '+p.memoryPlan.estimatedTotalInputTokens.toLocaleString()+' Tokens。':p.memoryPlanError||''} ${parts}`;
}
function describeMemoryOutput(plan){
 const n=plan.perRequestMaxTokens;
 const reserve='本地每次预留 '+plan.outputReservePerRequest.toLocaleString()+' Tokens';
 return n>0?'每次请求输出上限 '+n.toLocaleString()+' Tokens，共计最多 '+plan.totalOutputLimit.toLocaleString()+' Tokens。'+reserve:
   '未指定输出上限（不发送 max_tokens），由上游决定。'+reserve+'，不限制实际输出';
}
window.MimaContextConfirmation=({sessionId,plan,signed,merge,paid,signal,manual=false})=>new Promise(resolve=>{
 if(signal?.aborted||sessionId!==currentSessionId){resolve('cancel');return;}
 const d=document.createElement('dialog');d.className='context-layer-dialog';d.style.cssText='max-width:min(92vw,520px);width:100%;padding:16px;border:1px solid var(--line);border-radius:12px;color:var(--text,CanvasText);background:linear-gradient(var(--panel-solid,Canvas),var(--panel-solid,Canvas)),Canvas;max-height:80vh;overflow:auto;box-sizing:border-box;overflow-wrap:anywhere;font:inherit';
 const title=document.createElement('h3');title.textContent=merge?'确认归并剧情记忆':plan.segments?.[0]?.type==='replace'?'确认重新整理分段':'确认整理旧剧情';
 const msg=document.createElement('div');msg.className='context-plan-summary';
 const addLine=value=>{const row=document.createElement('p');row.textContent=value;msg.append(row);};
 const ranges=(plan?.segments||[]).map(x=>'第 '+(x.start+1)+'–'+x.end+' 条（'+x.rounds+' 轮）').join('、');
 const policy=MimaStoryMemory.policy(currentSessionData?.promptSettings?.storyMemoryPolicy);
 addLine('剧情输入预算 '+(plan?.budget?.usable?.toLocaleString()||'未限制')+' Tokens。'+(merge?'归并已有分段':ranges)+'，目标约 '+(merge?policy.mergeTargetChars:policy.targetChars)+' 字'+(merge?'。':' / 段。'));
 addLine('记忆模型 '+signed.model+'，本次最多请求 '+signed.requestCount+' 次，预计合计输入 '+signed.estimatedTotalInputTokens.toLocaleString()+' Tokens。');
 addLine(describeMemoryOutput(signed)+'。');
 addLine((paid?'本轮此前已授权最多 '+paid+' 次请求。':'')+'费用以服务商为准。原始剧情保留。');
 const buttons=document.createElement('div');buttons.className='toolbar';
 const finish=choice=>{signal?.removeEventListener('abort',abort);d.remove();resolve(choice);};
 const abort=()=>finish('cancel');
 for(const [value,label] of (manual?[['only','确认整理'],['cancel','取消']]:[['continue','整理并继续发送'],['only','只整理'],['cancel','取消']])){const b=document.createElement('button');b.type='button';b.className=value==='continue'?'primary-btn':'ghost-btn';b.textContent=label;b.onclick=()=>finish(value);buttons.append(b);}
 d.addEventListener('cancel',e=>{e.preventDefault();finish('cancel');});d.append(title,msg,buttons);document.body.append(d);signal?.addEventListener('abort',abort,{once:true});d.showModal();
});
function renderContextTab(box){const ps=currentSessionData.promptSettings||{};box.innerHTML=`<section class="settings-section"><h3><span class="mima-oss-icon mima-oss-icon--planet" aria-hidden="true"></span> Session（剧情会话）</h3><div class="form-grid"><div class="form-full"><label class="form-label">标题</label><input id="ctx-title" class="field" value="${escapeHtml(currentSessionData.title||'')}"></div><div><label class="form-label">Canon Level（设定层级）</label><select id="ctx-canon" class="field">${['temporary','alternate','soft','core'].map(x=>`<option value="${x}" ${currentSessionData.canonLevel===x?'selected':''}>${canonLabel(x)}</option>`).join('')}</select></div><div><label class="form-label">Temperature（温度）</label><input id="ctx-temp" class="field" type="number" min="0.1" max="2" step="0.05" value="${getTemp()}"></div></div><p class="helper">咪嘛馆的每段剧情独立保存在当前浏览器中，不会自动同步到其他应用或服务。</p></section>
${contextLayerSettings(ps)}<section class="settings-section"><h3><img src="./assets/mima-gothic-memory.png" class="mima-gothic-ui-icon" alt="" aria-hidden="true" draggable="false"> 长剧情与记忆</h3>
    <div class="context-window-link" role="status"><strong>当前 API 模型上下文总窗口：${Number(MimaStandalone.getApiConfig()?.contextWindowTokens)>=4096?`${Number(MimaStandalone.getApiConfig().contextWindowTokens).toLocaleString()} Tokens`:'未配置（0 / 未知）'}</strong><span>总窗口未知时，单次剧情输入上限仍然生效。两者都未设置时不按预算移出原文。</span><button type="button" class="ghost-btn" onclick="openSettings('api')">去设置模型实际窗口</button></div><div class="form-grid"><div><label class="form-label">旧滚动记忆保留的近期消息条数</label><input id="ctx-recent" class="field" type="number" min="6" max="100000" step="1" value="${Number(ps.recentMessageLimit??34)}"><div class="row-sub">这是自动整理时保留的近期消息窗口；模型容量允许时仍优先提供完整原始 History。修改后请点击下方保存。</div></div><div><label class="form-label">旧滚动记忆每积累多少条后可自动整理</label><input id="ctx-summary-trigger" class="field" type="number" min="12" max="200" value="${Number(ps.summaryTriggerMessages||28)}"><div class="row-sub">默认 28 条；不删减原始剧情，也不影响手动整理。</div></div><div><label class="form-label">世界书总预算（字符，最多 1,000,000）</label><input id="ctx-wbbudget" class="field" type="number" min="1000" max="1000000" step="1" value="${Number(ps.worldbookBudgetChars??16000)}"><label class="form-label" for="ctx-worldbook-protocol">世界书搜索范围</label><select id="ctx-worldbook-protocol" class="field">${regexWorldbookScopeOptions(ps)}</select><div class="row-sub">这是本轮命中条目允许占用的字符上限，不保证所有条目都触发；实际仍受模型上下文窗口限制。超过窗口会报错，不会暗中删除原始剧情。</div></div><div class="form-full"><label class="form-label">🎭 AIRP 输入语义</label><select id="ctx-airp-mode" class="field"><option value="auto" ${(ps.inputSemanticMode||'raw')==='auto'?'selected':''}>智能自动（主动选择，可能误判）</option><option value="dialogue_first" ${ps.inputSemanticMode==='dialogue_first'?'selected':''}>对话优先：普通文本=台词，括号=动作/心理</option><option value="quote_dialogue" ${ps.inputSemanticMode==='quote_dialogue'?'selected':''}>引号台词：引号=台词，其余普通文本=动作</option><option value="raw" ${(ps.inputSemanticMode||'raw')==='raw'?'selected':''}>原样发送（默认）：关闭语义解析</option></select><div class="row-sub">默认按原文发送；已存消息保留当时的解析模式。选择并保存非原样模式才会对新消息启用语义改写，可能误判。智能自动会兼容两种常见 AIRP：有明确引号时把引号当台词、周围当动作；没有引号时普通文本默认台词，括号永远不是台词。括号中的明确“心想/内心/OS”等会标记为私密想法。</div></div><div class="form-full"><label class="check-row"><input id="ctx-history-html-projection" type="checkbox" ${ps.historyHtmlMode!=='raw'?'checked':''}> 历史剧情 HTML 转纯文本（仅新模型请求和记忆总结，不改存档、渲染或预设）</label><div class="row-sub">保留 HTML 正文/状态栏文字与数值，去除布局标签、CSS 和装饰代码。预设/世界书/玩家输入不转换；按原请求重说保持旧快照。含真正代码示例的剧情可关闭。</div></div><div class="form-full"><label class="check-row"><input id="ctx-summary" type="checkbox" ${ps.autoRollingEnabled===true?'checked':''}> 旧滚动记忆自动整理（旧模式下生效，可能收费）</label><div class="row-sub">首次自动整理一般要积累至少 ${Math.max(0,Math.max(18,Number(ps.recentMessageLimit??34)-4)+Number(ps.summaryTriggerMessages||28))} 条消息（当前尚未总结时）；消息不等于问答轮。原始剧情不会删除。曾经失败的任务将暂停，需手动确认才继续。</div><label class="form-label">自动整理单次最多允许多少次模型请求</label><input id="ctx-auto-rolling-budget" class="field" type="number" min="1" max="20" value="${Number(ps.autoRollingMaxRequests||1)}"><label class="check-row"><input id="ctx-complete-html" type="checkbox" ${ps.outputContract?.completeHtml===true?'checked':''}> 明确要求回复 HTML 标签完整闭合（普通文本不受限制）</label><label class="check-row"><input id="ctx-require-html" type="checkbox" ${ps.outputContract?.requireHtml===true?'checked':''}> 独立 HTML 结构合同：必须包含 HTML 及下面的必需结构（默认关闭）</label><div class="row-sub">缺失结构将保护性拒绝自动入库，不会后台重复调用 API；可通过坏回复诊断和手动代码修复处理。</div><label class="check-row"><input id="ctx-three-part-html" type="checkbox" ${ps.outputContract?.structureMode==='three_part_html_status'?'checked':''}> 三段式 HTML 完整性检查（开头环境栏＋正文＋八个末尾模块；仅当前剧情主动开启）</label><label class="check-row"><input id="ctx-html-strict-values" type="checkbox" ${ps.outputContract?.strictValues===true?'checked':''}> 严格检查 progress 数值（可选）</label><label class="check-row"><input id="ctx-html-strict-template" type="checkbox" ${ps.outputContract?.strictTemplatePath===true?'checked':''}> 严格匹配模板层级（开启后不允许额外包装层；默认关闭）</label><label class="form-label">必需 CSS 选择器（每行或逗号分隔）</label><textarea id="ctx-html-selectors" class="field textarea" rows="2">${escapeHtml(ps.outputContract?.requiredSelectors||'')}</textarea><label class="form-label">标准 HTML 参考消息（手动选择，仅角色回复）</label><select id="ctx-html-template-message" class="field"><option value="">不绑定模板</option>${arr(currentSessionData.messages).filter(m=>m.role==='assistant'&&/[<][A-Za-z]/.test(m.content||'')).map(m=>`<option value="${escapeHtml(m.id)}" ${ps.outputContract?.templateMessageId===m.id?'selected':''}>${escapeHtml((m.content||'').replace(/<[^>]*>/g,' ').trim().slice(0,70)||m.id)}</option>`).join('')}</select><label class="form-label">模板的正文容器 CSS 选择器（唯一插槽，手动代码修复必填）</label><input id="ctx-html-body-slot" class="field" value="${escapeHtml(ps.outputContract?.bodySelector||'')}" placeholder="例如 .story-body"><label class="form-label">状态容器 CSS 选择器（含实时数据时不可自动伪造）</label><input id="ctx-html-status-slot" class="field" value="${escapeHtml(ps.outputContract?.statusSelector||'')}" placeholder="例如 .status-panel"><label class="form-label">允许继承固定文字的静态容器选择器（每行一个；仅授权固定标题/说明，不得包含正文槽或状态栏）</label><textarea id="ctx-html-static-slots" class="field textarea" rows="2">${escapeHtml(ps.outputContract?.staticSelectors||'')}</textarea><label class="form-label">允许自动继承固定 CSS 的规则选择器（每行一个；仅当该规则确实不含动态状态时授权）</label><textarea id="ctx-html-static-css" class="field textarea" rows="2">${escapeHtml(ps.outputContract?.staticCssSelectors||'')}</textarea><label class="form-label">明确属于固定布局的 class / 动画名（用空格或换行分隔；例如 card-wrapper，动态状态类不要填）</label><textarea id="ctx-html-static-classes" class="field textarea" rows="2">${escapeHtml(ps.outputContract?.staticClassTokens||'')}</textarea><label class="form-label">固定 HTML/CSS 注释精确白名单（每行一个，仅填写注释内部文字）</label><textarea id="ctx-html-static-comments" class="field textarea" rows="2">${escapeHtml(ps.outputContract?.staticCommentTexts||'')}</textarea><label class="check-row"><input id="ctx-pinned-on" type="checkbox" ${ps.pinnedFactsEnabled!==false?'checked':''}> 注入 Pinned Facts（固定事实）</label></div><div class="form-full"><label class="form-label">📌 Pinned Facts（固定事实，一行一条）</label><textarea id="ctx-pinned" class="field textarea">${escapeHtml(arr(currentSessionData.pinnedFacts).join('\n'))}</textarea></div><div class="form-full"><label class="form-label">玩家备注</label><textarea id="ctx-usernotes" class="field textarea">${escapeHtml(currentSessionData.userNotes||'')}</textarea></div><div class="form-full"><label class="form-label">AI（人工智能）备注</label><textarea id="ctx-ainotes" class="field textarea">${escapeHtml(currentSessionData.aiNotes||'')}</textarea></div></div></section>
<div class="toolbar"><button id="ctx-save" class="primary-btn" type="button" onclick="saveContextSettings()">保存长剧情与会话设置</button><span class="row-sub">保存成功后，重新打开此页面仍会显示你设定的数值。</span></div>
<section class="settings-section"><h3><img src="./assets/mima-gothic-archive.png" class="mima-gothic-ui-icon" alt="" aria-hidden="true" draggable="false"> 本地档案</h3><p class="helper">剧情、角色卡、世界书、预设、正则包保存在当前浏览器 IndexedDB（本地数据库）。分享剧情请选“纯剧情 TXT/JSON”，不含预设与历史请求快照；“原始会话存档”和“完整剧情资料备份”保留生成请求快照等私密上下文，仅用于自己的恢复与迁移。字体、API Key、小手机数据库和兼容库不会被打进这份“剧情资料备份”。</p><div class="toolbar"><button class="primary-btn" onclick="exportStoryTranscript('txt')">⇩ 纯剧情 TXT</button><button class="ghost-btn" onclick="exportStoryTranscript('json')">⇩ 纯剧情 JSON</button><button class="ghost-btn" onclick="exportStoryTranscript('narrative')">⇩ 仅正文 TXT</button><button class="ghost-btn" onclick="exportCurrentSession()">⇩ 原始会话存档（可导回）</button><button class="ghost-btn" onclick="exportWholeLibrary()">⇩ 原生剧情+工坊+壁纸备份</button><button class="ghost-btn" onclick="chooseLibraryImport()">⇧ 导入剧情资料备份</button><button class="danger-btn" onclick="deleteCurrentSession()">删除当前剧情</button></div></section>`}
async function saveContextSettings(){
    if(!currentSessionId)return toast('请先选择剧情会话');
    // Treat the input as authoritative only after validating it. Backend
    // normalization must never silently turn 500,000 into 160,000.
    const numeric=(id,label,min,max,{integer=true}={})=>{
        const field=qs(id),raw=String(field?.value??'').trim(),n=Number(raw);
        if(!raw||!Number.isFinite(n)||(integer&&!Number.isInteger(n))||n<min||n>max){
            toast(`${label}必须是 ${min}～${max} 的${integer?'整数':'数值'}，未保存`);
            field?.focus?.();return null;
        }
        return n;
    };
    const recent=numeric('ctx-recent','近期保留原文消息数',6,100000);
    if(recent===null)return null;
    const trigger=numeric('ctx-summary-trigger','自动整理间隔',12,200);
    if(trigger===null)return null;
    const trimBatch=numeric('ctx-trim-batch','超窗裁剪轮次批量',1,100);
    if(trimBatch===null)return null;
    const trimKeep=numeric('ctx-trim-min-recent','至少保留近期轮数',1,100000);
    if(trimKeep===null)return null;
    const worldBudget=numeric('ctx-wbbudget','世界书字符预算',1000,1000000);
    if(worldBudget===null)return null;
    const temp=numeric('ctx-temp','温度',0.1,2,{integer:false});
    if(temp===null)return null;
    const mode=qs('ctx-airp-mode')?.value||'raw';
    if(!['auto','dialogue_first','quote_dialogue','raw'].includes(mode)){
        toast('无效的 AIRP 输入模式，未保存');return null;
    }
    const rollingMax=numeric('ctx-auto-rolling-budget','自动整理单次请求上限',1,20);
    if(rollingMax===null)return null; // A failed field invalidates the ENTIRE form before confirmation or CAS.
    // Validate all form text BEFORE calling patchCurrent. Backend normalization
    // truncates these fields by contract; truncation after a write is not atomic validation.
    for(const [field,max] of Object.entries({'ctx-html-selectors':600,'ctx-html-template-message':200,
      'ctx-html-body-slot':200,'ctx-html-status-slot':200,'ctx-html-static-slots':600,
      'ctx-html-static-css':2000,'ctx-html-static-comments':4000,'ctx-html-static-classes':4000})){
        const input=qs(field);if(String(input?.value||'').length>max){toast('HTML 合同字段超过 '+max+' 字符，全部设置未保存');input?.focus?.();return null;}
    }
    const layer={rawPreferred:qs('ctx-layer-raw').checked,mode:qs('ctx-layer-mode').value,mergeMode:qs('ctx-layer-merge').value,model:qs('ctx-layer-model').value.trim()};
    for(const [k,id,min,max] of [['targetChars','ctx-layer-target',100,250000],['mergeTokens','ctx-layer-threshold',100,100000000],['mergeTargetChars','ctx-layer-merge-target',100,250000],['keepSegments','ctx-layer-keep',0,100],['maxRequests','ctx-layer-max',1,20]]){const value=numeric(id,id,min,max);if(value===null)return null;layer[k]=value;}
    const priorLayer=MimaStoryMemory.policy(currentSessionData.promptSettings?.storyMemoryPolicy);
    if((layer.mode==='auto'&&(priorLayer.mode!=='auto'||layer.maxRequests>priorLayer.maxRequests)||layer.mergeMode==='auto'&&(priorLayer.mergeMode!=='auto'||layer.maxRequests>priorLayer.maxRequests))&&!confirm('自动分段/归并会调用记忆模型，每次发送最多自动授权 '+layer.maxRequests+' 次模型请求。确定启用？'))return null;
    if(priorLayer.mode!=='legacy'&&layer.mode==='legacy'&&!confirm('切回旧滚动摘要策略。分段记忆保留但不再替代原文；旧摘要与原剧情重新生效。确定切换？'))return null;
    const wasAuto=currentSessionData.promptSettings?.autoRollingEnabled===true;
    if(qs('ctx-summary').checked&&!wasAuto&&!window.confirm('启用后会在达到剧情阈值时调用模型，可能收费；每个任务最多使用下面设置的请求次数。失败会停止自动重试。确定启用吗？'))return null;
    const expected={...(currentSessionData.promptSettings||{}),storyMemoryPolicy:MimaStoryMemory.policy(layer),recentMessageLimit:recent,
        summaryTriggerMessages:trigger,worldbookBudgetChars:worldBudget,worldbookProtocolRange:qs('ctx-worldbook-protocol')?.value||'all',contextTrimBatchRounds:trimBatch,contextMinRecentRounds:trimKeep,
        inputSemanticMode:mode,inputSemanticExplicit:true,historyHtmlMode:qs('ctx-history-html-projection').checked?'semantic':'raw',summaryEnabled:qs('ctx-summary').checked,autoRollingEnabled:qs('ctx-summary').checked,injectSavedRolling:qs('ctx-inject-saved-rolling').checked,autoRollingMaxRequests:rollingMax,
        pinnedFactsEnabled:qs('ctx-pinned-on').checked};
    expected.outputContract=(qs('ctx-complete-html').checked||qs('ctx-require-html')?.checked||qs('ctx-three-part-html')?.checked)?{
       completeHtml:qs('ctx-complete-html').checked,requireHtml:!!(qs('ctx-require-html')?.checked||qs('ctx-three-part-html')?.checked),
       strictTemplatePath:!!qs('ctx-html-strict-template')?.checked,structureMode:qs('ctx-three-part-html')?.checked?'three_part_html_status':'legacy',strictValues:!!qs('ctx-html-strict-values')?.checked,
       requiredSelectors:qs('ctx-html-selectors')?.value||'',templateMessageId:qs('ctx-html-template-message')?.value||'',
       bodySelector:qs('ctx-html-body-slot')?.value||'',statusSelector:qs('ctx-html-status-slot')?.value||'',staticSelectors:qs('ctx-html-static-slots')?.value||'',staticCssSelectors:qs('ctx-html-static-css')?.value||'',staticCommentTexts:qs('ctx-html-static-comments')?.value||'',staticClassTokens:qs('ctx-html-static-classes')?.value||''}:null;
    const htmlConfigErrors=window.MimaHtmlStructure.configErrors(expected.outputContract||{});
    if(htmlConfigErrors.length){toast('HTML 选择器无效，设置未保存：'+htmlConfigErrors.map(x=>x.field+'：'+x.selector).join('；'));return null;}
    // Do not overwrite unrelated Persona/source switches while saving context.
    const saved=await patchCurrent({
        title:qs('ctx-title').value||'未命名咪嘛宇宙',
        canonLevel:qs('ctx-canon').value,
        pinnedFacts:lines(qs('ctx-pinned').value),userNotes:qs('ctx-usernotes').value,
        aiNotes:qs('ctx-ainotes').value,promptSettings:expected
    },true);
    if(!saved)return null;
    // Detect unexpected server normalization instead of reporting fake success.
    const actual=saved.promptSettings||{};
    if(Object.keys(expected).some(k=>JSON.stringify(actual[k]??null)!==JSON.stringify(expected[k]??null))){
        toast('保存返回值与设定不一致，请检查存档及设置范围');
        renderSettings();return null;
    }
    localStorage.setItem(TEMP_KEY,String(temp));
    MimaStandalone.saveApiConfig({...MimaStandalone.getApiConfig(),temperature:temp});
    renderSettings();
    toast(`长剧情设置已保存：近期 ${recent} 条，世界书 ${worldBudget.toLocaleString('en-US')} 字符`);
    return saved;
}

function memoryStore(){
    const m=currentSessionData?.manualMemory||{};
    return {core:m.core||{content:'',source:'context',targetChars:1000,temperature:.35},facts:arr(m.facts),settings:{injectCore:m.settings?.injectCore!==false,injectFacts:m.settings?.injectFacts!==false,factInjectionLimit:Number(m.settings?.factInjectionLimit??0),factChunkRounds:Number(m.settings?.factChunkRounds??10),factTargetChars:Number(m.settings?.factTargetChars??1800),factScope:m.settings?.factScope==='all'?'all':'recent',factRecentRounds:Number(m.settings?.factRecentRounds??25),summaryTemperature:Number(m.settings?.summaryTemperature??.35),memoryModel:String(m.settings?.memoryModel||''),memoryStreamMode:['inherit','on','off'].includes(m.settings?.memoryStreamMode)?m.settings.memoryStreamMode:'inherit',summaryContext:{version:1,userPersona:m.settings?.summaryContext?.userPersona===true,characterPersona:m.settings?.summaryContext?.characterPersona===true,presetIds:arr(m.settings?.summaryContext?.presetIds),worldbookMode:m.settings?.summaryContext?.worldbookMode||'none',worldbookIds:arr(m.settings?.summaryContext?.worldbookIds),worldbookEntryIds:arr(m.settings?.summaryContext?.worldbookEntryIds),worldbookEntryRefs:arr(m.settings?.summaryContext?.worldbookEntryRefs)}}};
}
function storyRoundCount(){return arr(currentSessionData?.messages).filter(m=>m?.role==='user').length}
function memoryDateLabel(v){if(!v)return'尚未生成';try{return new Date(v).toLocaleString('zh-CN',{hour12:false})}catch(_){return String(v)}}
function memorySourceLabel(v){return v==='facts'?'事实记忆':v==='manual'?'手工编辑':'剧情原文'}
// Per-session UI drafts are not canonical memory. They only protect unsubmitted
// form edits against progress-driven / navigation-driven rerenders.
const memoryFormDrafts=new Map();
const MEMORY_FORM_DRAFT_IDS=['fact-memory-chunk','fact-memory-target','fact-memory-scope','fact-memory-recent','fact-memory-replace','memory-temp','memory-model','memory-inject-limit','memory-inject-core', 'memory-inject-facts','memory-ref-user','memory-ref-char','memory-ref-mode','core-memory-target','core-memory-source'];
function captureMemoryFormDraft(box){
    const id=box?.dataset?.memoryFormSessionId;
    if(!id)return;
    const form={...(memoryFormDrafts.get(id)||{})};
    for(const key of MEMORY_FORM_DRAFT_IDS){
        const node=box.querySelector('[id="'+key+'"]');
        if(node)form[key]=node.type==='checkbox'?node.checked:node.value;
    }
    if(box.querySelector('[data-memory-ref]')){
        form['memory-ref-preset']=Array.from(box.querySelectorAll('[data-memory-ref="preset"]:checked')).map(n=>n.value);
        form['memory-ref-book']=Array.from(box.querySelectorAll('[data-memory-ref="book"]:checked')).map(n=>n.value);
        form['memory-ref-entry']=Array.from(box.querySelectorAll('[data-memory-ref="entry"]:checked')).map(n=>n.value);
    }
    memoryFormDrafts.set(id,form);
}
function setupMemoryFormDraftCapture(box){
    if(box._mimaMemoryCaptureInstalled)return;
    box._mimaMemoryCaptureInstalled=true;
    box.addEventListener('input',()=>captureMemoryFormDraft(box));
    box.addEventListener('change',()=>captureMemoryFormDraft(box));
}
function memoryFormDraftValue(id,fallback){
    const values=memoryFormDrafts.get(currentSessionId);
    return values&&Object.hasOwn(values,id)?values[id]:fallback;
}
function memoryFormDraftNumber(id,fallback){
    const n=Number(memoryFormDraftValue(id,fallback));
    return Number.isFinite(n)?n:fallback;
}
function memoryFormDraftChecked(id,fallback){return memoryFormDraftValue(id,fallback)===true;}
function layerMemoryPanel(){
 const s=currentSessionData,p=MimaStoryMemory.policy(s.promptSettings?.storyMemoryPolicy),g=MimaStoryMemory.graph(s),v=MimaStoryMemory.view(s,g);
 if(p.mode==='legacy'&&!g.nodes.length)return '';
 const nodeHtml=g.nodes.map(n=>{
  const active=g.activeNodeIds.includes(n.id),stale=!v.proof(n),label=n.disabled?'已停用':stale?'失效':active?'活动':'归档';
  const action=(key,label)=>`<button class="ghost-btn" data-layer-action="${key}" data-layer-id="${escapeHtml(n.id)}">${label}</button>`;
  return `<details class="memory-card"><summary>${label} · ${n.level?'归并 L'+n.level:'一级分段'} · 第 ${n.range.start+1}–${n.range.end} 条 · ${n.text.length} 字</summary><div class="row-sub">${Math.ceil(n.text.length/2.5)} Tokens（估算） · ${escapeHtml(n.verification||'未审核')}</div><textarea class="field textarea" rows="5" data-layer-text="${escapeHtml(n.id)}">${escapeHtml(n.text)}</textarea><div class="toolbar">${action('source','查看原文')}${action('edit','保存编辑')}${active?action('delete','停用摘要'):MimaStoryMemory.canRestore(s,g,n,v)?action('restore','恢复摘要'):''}${active&&n.childIds.length?action('undo','撤销归并'):''}${active&&!stale&&n.level===0?action('replace','重新整理'):''}</div>${n.versions?.length?`<details><summary>编辑历史 · ${n.versions.length} 版</summary>${n.versions.map(v=>`<p class="helper">版本 ${v.revision}</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(v.text)}</pre>`).join('')}</details>`:''}</details>`;
 }).join('');
 return `<section class="settings-section" id="layer-memory-panel"><h3>剧情分段记忆</h3><p class="helper">活动记忆约 ${v.tokenEstimate.toLocaleString()} Tokens · 连续覆盖 ${v.frontier} 条原始消息 · ${g.operationReceipts.length} 次已提交任务。失效及归档保留，原文不会删除。</p>${s.contextIntent?`<p class="helper">发送前整理状态：${escapeHtml(s.contextIntent.status)} · 消息已保留。</p><button class="ghost-btn" id="layer-release-intent">核对并释放未结算发送意图</button>`:''}<div class="toolbar"><button class="ghost-btn" id="layer-run-segment" ${p.mode==='legacy'?'disabled':''}>手动整理下一批</button><button class="ghost-btn" id="layer-run-merge" ${p.mode==='legacy'?'disabled':''}>手动归并</button><button class="ghost-btn" id="layer-retry">核对待恢复任务</button></div><p class="helper" id="layer-task-status"></p>${nodeHtml||'<p class="helper">暂无分段；超限时可确认整理，也可以手动整理。</p>'}</section>`;
}
function bindLayerMemoryPanel(){
 const panel=qs('layer-memory-panel');if(!panel)return;
 panel.addEventListener('click',async e=>{
  const b=e.target.closest('[data-layer-action]');if(!b)return;const s=currentSessionData,id=s.id,g=MimaStoryMemory.graph(s),node=g.nodes.find(n=>n.id===b.dataset.layerId);if(!node)return;
  if(b.dataset.layerAction==='replace')return runManualLayer('replace',false,node.id);
  if(b.dataset.layerAction==='source'){const rows=s.messages,first=rows.findIndex(m=>m.id===node.range.firstId);const d=document.createElement('dialog');d.style.cssText='max-width:90vw;max-height:80vh;overflow:auto;color:inherit;background:Canvas';const pre=document.createElement('pre');pre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';pre.textContent=first<0||rows[first+node.range.count-1]?.id!==node.range.lastId?'原始范围已不在当前分支，请在历史档案查看。':rows.slice(first,first+node.range.count).map(m=>m.role+'：'+m.content).join('\n\n');const close=document.createElement('button');close.className='ghost-btn';close.textContent='关闭';close.onclick=()=>d.remove();d.append(close,pre);document.body.append(d);d.showModal();return;}
  if(!confirm('确认修改分段记忆？原始剧情不会删除。'))return;
  const text=Array.from(panel.querySelectorAll('[data-layer-text]')).find(x=>x.dataset.layerText===node.id)?.value;
  const r=await fetchStory(`/sessions/${encodeURIComponent(id)}/memory/layers`,'POST',{graphRevision:g.graphRevision,action:b.dataset.layerAction,id:node.id,text});
  if(!r.success)return toast(r.msg);if(currentSessionId===id){currentSessionData=r.data;renderMemoryTab(qs('settings-content'));scheduleRequestTokenEstimate();}
 });
 qs('layer-run-segment').onclick=()=>runManualLayer('segment');
 qs('layer-run-merge').onclick=()=>runManualLayer('merge');
 qs('layer-retry').onclick=async()=>{const job=await MimaLocalStore.getMemoryJob(currentSessionId,'story_layers');if(!job)return toast('无分段任务');const el=qs('layer-task-status');if(el)el.textContent=`任务状态 ${job.status} · ${job.stage} · ${job.code||''}`;if(job.status!=='committed'&&(job.status!=='running'||Number(job.leaseUntilEpoch||0)<=Date.now())&&confirm('只有在确认之前请求无法恢复、接受可能再次收费时才重试。确定？'))await runManualLayer(job.options?.operations?.[0]?.type||'segment',true,job.options?.operations?.[0]?.nodeId||null);};
 if(qs('layer-release-intent'))qs('layer-release-intent').onclick=async()=>{const s=currentSessionData;if(!confirm('确认原发送已中断？释放后可对未回答的玩家消息点击重说；不会自动重付费。'))return;const r=await fetchStory(`/sessions/${encodeURIComponent(s.id)}/context-intent/release`,'POST',{intentId:s.contextIntent.id});if(!r.success)return toast(r.msg);if(s.id===currentSessionId){currentSessionData=r.data;renderMemoryTab(qs('settings-content'));}};
}
let manualLayerController=null;
async function runManualLayer(type,retryUnknown=false,nodeId=null){
 if(manualLayerController||currentGenerationOwner())return toast('已有任务运行');
 const s=currentSessionData,id=s.id,p=MimaStoryMemory.policy(s.promptSettings.storyMemoryPolicy),g=MimaStoryMemory.graph(s),v=MimaStoryMemory.view(s,g);
 const max=MimaStoryMemory.eligibleEnd(s,s.promptSettings.contextMinRecentRounds,[...s.messages].reverse().find(m=>m.role==='assistant')?.id);
 const batch=type==='merge'?MimaStoryMemory.mergeCandidate(s,p):type==='replace'?v.valid.find(n=>n.id===nodeId&&n.level===0):MimaStoryMemory.nextBatch(s,v.frontier,max,s.promptSettings.contextTrimBatchRounds);
 if(!batch)return toast('没有满足完整轮次保护及归并条件的范围');
 const op=type==='merge'?batch:{start:batch.start,end:batch.end,rounds:batch.rounds||MimaStoryMemory.ranges(s).filter(r=>r.round&&r.start>=batch.start&&r.end<=batch.end).length,type,range:MimaStoryMemory.range(s,batch.start,batch.end),...(type==='replace'?{nodeId}:{})};
 const opts={operations:[op],graphRevision:g.graphRevision,model:p.model||s.manualMemory.settings.memoryModel,temperature:s.manualMemory.settings.summaryTemperature,retryUnknown};
 const ctl=new AbortController();manualLayerController=ctl;
 try{
  const url=`/sessions/${encodeURIComponent(id)}/memory/layers`,preview=await fetchStory(url+'/plan','POST',opts,false,null,ctl.signal);
  if(!preview.success)return toast(preview.msg||'预览失败');
  const decision=await MimaContextConfirmation({sessionId:id,plan:{segments:type==='merge'?[]:[op],budget:MimaStandalone.resolveContextBudget(MimaStandalone.getApiConfig(),'story')},signed:preview.data,merge:type==='merge',signal:ctl.signal,manual:true});
  if(decision==='cancel')return;
  const status=qs('layer-task-status');if(status){status.textContent='正在整理…';const stop=document.createElement('button');stop.className='ghost-btn';stop.textContent='停止整理';stop.onclick=()=>ctl.abort();status.append(stop);}
  const result=await fetchStory(url+'/run','POST',{...opts,approvedPlanDigest:preview.data.digest},false,null,ctl.signal);
  if(!result.success){if(status)status.textContent=result.msg||'整理未完成';return toast(result.msg||'整理未完成');}
  if(id===currentSessionId){currentSessionData=result.data;renderMemoryTab(qs('settings-content'));scheduleRequestTokenEstimate();}toast('分段记忆已保存');
 }catch(e){toast(e.message);}finally{manualLayerController=null;if(id===currentSessionId)qs('layer-task-status')?.querySelector('button')?.remove();}
}
function renderMemoryTab(box){
    captureMemoryFormDraft(box);
    setupMemoryFormDraftCapture(box);
    // Preserve an owner's unsubmitted edits when refreshes rerender the modal.
    const liveDraft=qs('memory-merge-result');
    if(memoryMergeDraft?.sessionId===currentSessionId&&liveDraft&&memoryMergeDraft.content!==liveDraft.value)queueFactMergeDraftSave(liveDraft.value);
    const mem=memoryStore(),core=mem.core||{},facts=mem.facts.slice().sort((a,b)=>Number(a.startRound||0)-Number(b.startRound||0)||Number(a.endRound||0)-Number(b.endRound||0));
    const refs=mem.settings.summaryContext||{},referenceSelection=(key,fallback)=>arr(memoryFormDraftValue(key,fallback));
    const selectedPresets=new Set(referenceSelection('memory-ref-preset',refs.presetIds));
    const selectedBooks=new Set(referenceSelection('memory-ref-book',refs.worldbookIds));
    const selectedEntries=new Set(referenceSelection('memory-ref-entry',refs.worldbookEntryRefs.map(x=>JSON.stringify([x.bookId,x.entryId]))));
    const legacySelectedEntries=new Set(refs.worldbookEntryIds||[]);
    const mountedPresets=presets.filter(x=>arr(currentSessionData?.presetIds).includes(x.id)&&x.enabled!==false);
    const mountedBooks=worldbooks.filter(x=>arr(currentSessionData?.worldbookIds).includes(x.id)&&x.enabled!==false);
    const refCheckbox=(kind,id,label,on)=>`<label class="check-row"><input data-memory-ref="${kind}" type="checkbox" value="${escapeHtml(id)}" ${on?'checked':''}> ${escapeHtml(label)}</label>`;
    const memoryReferenceControls=`<section class="settings-section"><h3><img src="./assets/mima-gothic-worldbook.png" class="mima-gothic-ui-icon" alt="" aria-hidden="true" draggable="false"> 总结时参考背景（可选）</h3><p class="helper">只作用于新的记忆生成请求，与后续剧情注入开关互不干扰。旧存档默认不读取。预设作为你选中的总结指令，Persona / 世界书只用于背景消歧，不会冒充已发生的剧情；完整内容增加上下文用量。</p><div class="form-grid"><div>${'<label class="form-label">人物设定</label>'}<label class="check-row"><input id="memory-ref-user" type="checkbox" ${memoryFormDraftChecked('memory-ref-user',refs.userPersona)?'checked':''}> 玩家 Persona</label><label class="check-row"><input id="memory-ref-char" type="checkbox" ${memoryFormDraftChecked('memory-ref-char',refs.characterPersona)?'checked':''}> 角色 Persona</label></div><div><label class="form-label">世界书条目选择方式</label><select id="memory-ref-mode" class="field"><option value="none" ${memoryFormDraftValue('memory-ref-mode',refs.worldbookMode)==='none'?'selected':''}>不读取</option><option value="selected_entries" ${memoryFormDraftValue('memory-ref-mode',refs.worldbookMode)==='selected_entries'?'selected':''}>指定条目</option><option value="matched_entries" ${memoryFormDraftValue('memory-ref-mode',refs.worldbookMode)==='matched_entries'?'selected':''}>当前命中条目</option></select></div></div><details><summary>选择已挂载预设（${mountedPresets.length}）</summary>${mountedPresets.map(x=>refCheckbox('preset',x.id,x.name,selectedPresets.has(x.id))).join('')||'<p class="helper">无已挂载预设</p>'}</details><details><summary>选择已挂载世界书及条目（${mountedBooks.length}）</summary>${mountedBooks.map(b=>`<fieldset><legend>${escapeHtml(b.name)}</legend>${refCheckbox('book',b.id,'启用此书作为参考来源',selectedBooks.has(b.id))}${arr(b.entries).filter(e=>e.enabled!==false).map(e=>refCheckbox('entry',JSON.stringify([b.id,e.id]),e.name||e.id,selectedEntries.has(JSON.stringify([b.id,e.id]))||(legacySelectedEntries.has(e.id)&&mountedBooks.reduce((n,w)=>n+arr(w.entries).filter(x=>x.id===e.id).length,0)===1))).join('')}</fieldset>`).join('')||'<p class="helper">无已挂载世界书</p>'}</details><p class="helper">若某个已保存的参考资源后来卸载或关闭，生成时会明确报错，不会静默忽略它。</p></section>`;
    const rounds=storyRoundCount(),temp=Math.max(.1,Math.min(2,Number(mem.settings.summaryTemperature??core.temperature??.35)||.35));
    const overlapCount=facts.reduce((n,f,i)=>n+facts.slice(0,i).filter(prev=>Number(prev.startRound)<=Number(f.endRound)&&Number(f.startRound)<=Number(prev.endRound)).length,0);
    const coreBehind=!!core.content&&core.source!=='manual'&&Number(core.sourceRoundCount||0)>0&&Number(core.sourceRoundCount)<rounds;
    const latestFactRound=facts.reduce((n,f)=>Math.max(n,Number(f.endRound)||0),0);
    const memoryWarnings=[
      ...(overlapCount?[`检测到 ${overlapCount} 组事实记忆轮次范围重叠，可能造成重复注入；旧记忆没有自动删除。`]:[]),
      ...(coreBehind?[`当前核心记忆只涵盖生成时的 ${core.sourceRoundCount} 轮，新增的 ${rounds-Number(core.sourceRoundCount)} 轮尚未压缩进核心记忆。`]:[]),
      ...(core.source==='facts'&&core.sourceFactsHash&&core.sourceFactsHash!==MimaStandalone.memoryFactSignature(facts)?[`核心记忆生成后事实列表已变化；旧核心记忆仍可注入，需要时可手动重新生成。`]:[]),
      ...(facts.length&&latestFactRound<rounds?[`事实记忆目前最多覆盖到第 ${latestFactRound} 轮，之后的轮次尚未总结。`]:[])
    ];
    const factCards=facts.length?facts.map(f=>`<div class="memory-card"><div class="memory-card-head"><div><label class="check-row"><input class="memory-merge-select" type="checkbox" data-fact-id="${escapeHtml(f.id)}" checked> <strong>第 ${Number(f.startRound||0)}–${Number(f.endRound||0)} 轮</strong></label><div class="entry-meta">${escapeHtml(memoryDateLabel(f.updatedAt||f.createdAt))} · 约 ${Number(f.targetChars||0)||'—'} 字 · T=${Number(f.temperature??.35).toFixed(2)}</div></div><div class="toolbar"><button class="tool-mini" onclick="startFactMemoryEdit(${escapeHtml(JSON.stringify(f.id))})">编辑</button><button class="tool-mini" onclick="deleteFactMemory(${escapeHtml(JSON.stringify(f.id))})">删除</button></div></div>${memoryFactEditId===f.id?`<textarea id="fact-edit-${escapeHtml(f.id)}" class="field textarea tall">${escapeHtml(f.content||'')}</textarea><div class="toolbar"><button class="primary-btn" onclick="saveFactMemoryEdit(${escapeHtml(JSON.stringify(f.id))})">保存修改</button><button class="ghost-btn" onclick="cancelFactMemoryEdit()">取消</button></div>`:`<div class="memory-text">${escapeHtml(f.content||'')}</div>`}</div>`).join(''):'<div class="memory-empty">还没有事实记忆。可以按 10 / 25 轮一段开始总结猫。</div>';
    const preview=memoryMergeDraft?.sessionId===currentSessionId?`<div class="memory-card" id="memory-merge-preview"><h4><img src="./assets/mima-gothic-memory.png" class="mima-gothic-ui-icon" alt="" aria-hidden="true" draggable="false"> AI 二次合并候选 · 原记忆还在</h4><p class="helper">已选择 ${memoryMergeDraft.selectedIds.length} 条 · 第 ${memoryMergeDraft.startRound}–${memoryMergeDraft.endRound} 轮。可先编辑内容，再确认替换；不确认就绝不改动旧记忆。</p><textarea class="field textarea tall" id="memory-merge-result" rows="14" oninput="queueFactMergeDraftSave(this.value)">${escapeHtml(memoryMergeDraft.content||'')}</textarea><div class="toolbar"><button type="button" class="primary-btn" onclick="confirmFactMemoryMerge()">确认合并并保存</button><button type="button" class="ghost-btn" onclick="cancelFactMemoryMerge()">放弃候选，保留原记忆</button></div></div>`:'';
    box.innerHTML=`
    <section class="settings-section memory-overview"><h3><img src="./assets/mima-gothic-memory.png" class="mima-gothic-ui-icon" alt="" aria-hidden="true" draggable="false"> 手动记忆总结</h3><p class="helper">使用当前 API 配置与所选记忆模型整理这个 Session（剧情会话）的长期记忆。这里的“1 轮”= 一次 User 发言 + 随后的角色回复；角色开场白会作为第 1 轮之前的前置信息纳入摘要，但不会单独占一轮。</p><div class="memory-stats"><div class="stat-card"><div class="stat-num">${rounds}</div><div class="stat-label">当前剧情轮数</div></div><div class="stat-card"><div class="stat-num">${facts.length}</div><div class="stat-label">事实记忆片段</div></div><div class="stat-card"><div class="stat-num">${core.content?'✓':'—'}</div><div class="stat-label">核心记忆</div></div></div>
    ${memoryWarnings.length?`<p class="helper" role="status">⚠ ${memoryWarnings.map(escapeHtml).join('　')}</p>`:''}<div class="form-grid memory-global-grid"><div><label class="form-label">Summary Temperature（总结温度）</label><input id="memory-temp" class="field" type="number" min="0.1" max="2" step="0.05" value="${escapeHtml(String(memoryFormDraftValue('memory-temp',temp.toFixed(2))))}"><div class="row-sub">独立于剧情温度；若 API 关闭发送温度则请求不会带温度。</div></div><div class="form-full"><label class="form-label">记忆模型（留空沿用剧情模型）</label><div class="inline-field-row"><select id="memory-model-list" class="field" onchange="selectMemoryModel()"><option value="">沿用剧情模型</option>${mem.settings.memoryModel?`<option selected value="${escapeHtml(mem.settings.memoryModel)}">${escapeHtml(mem.settings.memoryModel)}</option>`:''}</select><button class="ghost-btn" type="button" onclick="loadMemoryModels()">拉取模型</button></div><input id="memory-model" class="field" value="${escapeHtml(String(memoryFormDraftValue('memory-model',mem.settings.memoryModel)))}" placeholder="留空沿用剧情模型，也可手填模型 ID"><div class="row-sub">核心、事实、手动合并及后台滚动摘要共用独立记忆模型，具体请求绑定当次模型；不会改 API 页的剧情模型。</div></div><div><label class="form-label">后续剧情注入</label><label class="check-row"><input id="memory-inject-core" type="checkbox" ${memoryFormDraftChecked('memory-inject-core',mem.settings.injectCore)?'checked':''}> 注入核心记忆</label><label class="check-row"><input id="memory-inject-facts" type="checkbox" ${memoryFormDraftChecked('memory-inject-facts',mem.settings.injectFacts)?'checked':''}> 注入事实记忆</label></div><div><label class="form-label">最多注入最近几段事实记忆</label><input id="memory-inject-limit" class="field" type="number" min="0" step="1" value="${escapeHtml(String(memoryFormDraftNumber('memory-inject-limit',mem.settings.factInjectionLimit)))}"><div class="row-sub">填 0 使用全部事实记忆；填其他数字则使用最近对应条数。</div></div></div>
    <div class="form-full"><label class="form-label">记忆生成 Streaming（流式预览，不等于正式保存）</label><select id="memory-stream-mode" class="field"><option value="inherit" ${memoryFormDraftValue('memory-stream-mode',mem.settings.memoryStreamMode||'inherit')==='inherit'?'selected':''}>继承 API 设置</option><option value="on" ${memoryFormDraftValue('memory-stream-mode',mem.settings.memoryStreamMode||'inherit')==='on'?'selected':''}>打开</option><option value="off" ${memoryFormDraftValue('memory-stream-mode',mem.settings.memoryStreamMode||'inherit')==='off'?'selected':''}>关闭</option></select></div><div class="toolbar"><button class="ghost-btn" onclick="saveMemorySettings()" >保存记忆设置</button></div><div id="memory-progress" class="memory-progress ${memoryTask?.sessionId===currentSessionId?'':'hidden'}"><div class="memory-progress-head"><span id="memory-progress-label">正在调用 LLM（大语言模型）…</span><span id="memory-progress-percent">0%</span></div><div class="memory-progress-track"><div id="memory-progress-bar" class="memory-progress-bar"></div></div><div id="memory-progress-detail" class="row-sub"></div><label class="form-label">正在接收的记忆草稿（只读，非已提交）</label><textarea id="memory-stage-draft" class="field textarea tall" readonly style="user-select:text"></textarea><button class="tool-mini" onclick="stopMemorySummary()">停止总结</button></div></section>

    ${memoryReferenceControls}
    <section class="settings-section"><h3><span class="mima-oss-icon mima-oss-icon--gem" aria-hidden="true"></span> 核心记忆</h3><p class="helper">不是流水账。它会从第一轮开始提炼真正影响长期剧情的东西，尤其优先保存关系转变、承诺/约定、重要选择及后果、持续状态变化和未解决事项。也可以直接用已经生成的事实记忆再压缩一次。</p><div class="form-grid"><div><label class="form-label">总结来源</label><select id="core-memory-source" class="field"><option value="context" ${core.source!=='facts'?'selected':''}>从第一轮剧情原文开始总结</option><option value="facts" ${core.source==='facts'?'selected':''}>根据事实记忆总结核心记忆</option></select></div><div><label class="form-label">目标字数</label><input id="core-memory-target" class="field" type="number" min="100" max="12000" step="100" value="${memoryFormDraftNumber('core-memory-target',Number(core.targetChars||1000))}"><div class="memory-quick-targets"><button class="tool-mini" onclick="setCoreMemoryTarget(500)">500</button><button class="tool-mini" onclick="setCoreMemoryTarget(1000)">1000</button><button class="tool-mini" onclick="setCoreMemoryTarget(2000)">2000</button></div></div><div class="form-full"><label class="form-label">核心记忆正文 · ${escapeHtml(memorySourceLabel(core.source))} · ${escapeHtml(memoryDateLabel(core.updatedAt))}</label><textarea id="core-memory-content" class="field textarea tall" placeholder="生成后会显示在这里，也可以手工修订。">${escapeHtml(core.content||'')}</textarea></div></div><div class="toolbar"><button class="primary-btn memory-action" onclick="generateCoreMemory()" ${memoryGenerating?'disabled':''}>✨ 生成 / 重做核心记忆</button><button class="ghost-btn" onclick="saveCoreMemoryEdit()" >保存手工修改</button>${core.content?'<button class="danger-btn" onclick="clearCoreMemory()" '+(memoryGenerating?'disabled':'')+'>清空核心记忆</button>':''}</div></section>

    <section class="settings-section"><h3><span class="mima-oss-icon mima-oss-icon--star" aria-hidden="true"></span> 旧剧情自动整理（可撤销）</h3><p id="rolling-auto-status" class="helper">正在核对后台状态…</p><p class="helper">${currentSessionData?.promptSettings?.autoRollingEnabled===true?'自动生成已授权；失败后暂停自动收费':'自动生成当前关闭；已有摘要仍可独立选择注入'}。最近保留 ${Number(currentSessionData?.promptSettings?.recentMessageLimit||34)} 条，整理间隔 ${Number(currentSessionData?.promptSettings?.summaryTriggerMessages||28)} 条；首次大约 ${Math.max(18,Number(currentSessionData?.promptSettings?.recentMessageLimit||34)-4)+Number(currentSessionData?.promptSettings?.summaryTriggerMessages||28)} 条消息才触发。完整原始剧情不删除。</p><div class="toolbar"><button type="button" class="ghost-btn" onclick="manualRollingSummary()">查看请求计划并手动整理/恢复</button></div><p class="helper">只影响模型收到的旧剧情摘要，不会删除原始 History。错误摘要可撤销并从第一条重新总结；撤销前的版本暂存供恢复。正在运行的总结任务不能抢占。</p><div class="row-sub">已总结至消息索引 ${Number(currentSessionData?.lastSummarizedIndex||0)}；旧摘要备份 ${Array.isArray(currentSessionData?.rollingArchive)?currentSessionData.rollingArchive.length:0} 份</div><details><summary>查看当前滚动摘要</summary><pre class="memory-review-source">${escapeHtml(currentSessionData?.rollingSummary||currentSessionData?.summary||'(尚未生成)')}</pre></details><div class="toolbar"><button type="button" class="danger-btn" onclick="revokeRollingMemory()" ${memoryGenerating?'disabled':''}>撤销错误滚动摘要（保留原文）</button>${currentSessionData?.rollingArchive?.length?`<button type="button" class="ghost-btn" onclick="restoreRollingMemory()" ${memoryGenerating?'disabled':''}>恢复上一份摘要</button>`:''}</div></section>
    <section class="settings-section"><h3><span class="mima-oss-icon mima-oss-icon--receipt" aria-hidden="true"></span> 事实记忆</h3><p class="helper">将选定范围内的剧情一次送入模型，完整归类人物、事件、对话和关系变化；分组跨度影响事实分类和整份目标容量，不等于 API 请求次数。超过模型窗口才规划多阶段请求，并在收费前显示请求次数。原文 History 保持不变。</p><div class="form-grid"><div><label class="form-label">每 X 轮归为一组（不拆请求）</label><input id="fact-memory-chunk" class="field" type="number" min="1" max="200" value="${memoryFormDraftNumber('fact-memory-chunk',mem.settings.factChunkRounds)}"></div><div><label class="form-label">每组参考字数（整份随组数递增）</label><input id="fact-memory-target" class="field" type="number" min="80" max="12000" step="20" value="${memoryFormDraftNumber('fact-memory-target',mem.settings.factTargetChars)}"></div><div><label class="form-label">总结范围</label><select id="fact-memory-scope" class="field" onchange="syncFactMemoryScope()"><option value="recent" ${memoryFormDraftValue('fact-memory-scope',mem.settings.factScope)==='recent'?'selected':''}>只总结最近 X 轮</option><option value="all" ${memoryFormDraftValue('fact-memory-scope',mem.settings.factScope)==='all'?'selected':''}>从头到尾全部总结</option></select></div><div id="fact-memory-recent-wrap"><label class="form-label">最近多少轮</label><input id="fact-memory-recent" class="field" type="number" min="1" max="100000" value="${memoryFormDraftNumber('fact-memory-recent',mem.settings.factRecentRounds)}"></div><div class="form-full" id="fact-memory-replace-wrap"><label class="check-row"><input id="fact-memory-replace" type="checkbox" ${memoryFormDraftChecked('fact-memory-replace',false)?'checked':''}> 从头到尾完成后，用新事实记忆整体顶掉旧事实记忆</label><div class="row-sub">只在“从头到尾”模式生效。生成过程中如果 API 失败，旧记忆不会被提前删除。</div></div></div><div class="toolbar"><button class="primary-btn memory-action" onclick="generateFactMemories()" ${memoryGenerating?'disabled':''}>🧠 开始事实总结</button>${facts.length?'<button class="danger-btn" onclick="clearAllFactMemories()" '+(memoryGenerating?'disabled':'')+'>清空全部事实记忆</button>':''}</div><div class="memory-card"><h4>🧩 AI 二次合并事实记忆</h4><p class="helper">勾选下方需要合并的事实记忆（可一次合并 100 条以上），生成候选后手动检查或修改；确认前旧记忆完全不变。</p><label class="form-label">合并后目标字数（软目标，保留细节优先）</label><input class="field" type="number" id="memory-merge-target" min="100" max="250000" value="6000"><div class="toolbar"><button type="button" class="primary-btn" onclick="previewFactMemoryMerge()" ${memoryGenerating||facts.length<2?'disabled':''}>AI 合并已选记忆（仅预览）</button><button type="button" class="ghost-btn" onclick="toggleMergeFactSelection(true)">全选</button><button type="button" class="ghost-btn" onclick="toggleMergeFactSelection(false)">取消全选</button>${facts.length?'<button type="button" class="ghost-btn" onclick="undoFactMemoryMerge()">撤销上一次合并</button>':''}</div></div>${preview}<div class="memory-list">${factCards}</div></section>`;
    box.insertAdjacentHTML('afterbegin',layerMemoryPanel());bindLayerMemoryPanel();
    box.dataset.memoryFormSessionId=currentSessionId||'';
    syncFactMemoryScope();
    paintMemoryProgress();
    if(qs('memory-stage-draft'))qs('memory-stage-draft').value=memoryTask?.previewText||'';
    refreshDurableMemoryJobs().catch(e=>console.error('Memory journal UI:',e));
    refreshAutoRollingStatus().catch(e=>console.error('Rolling status UI:',e));
    if(!memoryMergeDraft||memoryMergeDraft.sessionId!==currentSessionId)
      restoreFactMergeDraft(currentSessionId).catch(e=>console.error('Durable merge draft read:',e));
}
async function refreshAutoRollingStatus(){
    if(currentSessionData?.promptSettings?.storyMemoryPolicy?.mode!=='legacy'){const el=qs('rolling-auto-status');if(el)el.textContent='分层模式已启用；旧滚动摘要是历史存档，撤销/恢复旧摘要不改变活动分段图；请在上方管理分段。';return;}
    const el=qs('rolling-auto-status'),s=currentSessionData;if(!el||!s)return;
    const msgCount=(s.messages||[]).length,ps=s.promptSettings||{},safe=Math.max(18,Number(ps.recentMessageLimit||34)-4),trigger=Number(ps.summaryTriggerMessages||28);
    const pending=Math.max(0,msgCount-safe-Math.max(0,Number(s.lastSummarizedIndex)||0));
    const sessionId=s.id;
    let job,preflight;try{[job,preflight]=await Promise.all([MimaLocalStore.getMemoryJob(sessionId,'rolling'),MimaLocalStore.getRollingPreflight(sessionId)])}
    catch(e){if(currentSessionId===sessionId)el.textContent='旧剧情整理状态读取失败（不是没有任务）：'+e.message;return;}
    if(currentSessionId!==sessionId||!el.isConnected)return;
    if(job?.status==='running'&&Number(job.leaseUntilEpoch||0)<=Date.now())el.textContent='旧剧情整理中断：已暂停收费；已有阶段候选可在任务记录中查看，手动继续前会再次确认计划';
    else if(job&&['failed','aborted','needs_review','interrupted'].includes(job.status))el.textContent=`整理失败已暂停 · ${job.code||job.stage||'查看任务诊断'} · 原文和旧摘要保留；不会因下一条剧情自动重新付费`;
    else if(job?.status==='running')el.textContent='整理进行中 · '+String(job.stage||'正在生成');
    else if(preflight?.status==='paused_no_charge'&&ps.autoRollingEnabled&&pending>=trigger){
        const cfg=MimaStandalone.getApiConfig();
        const stale=Number(preflight.sourceRevision)!==Number(s.recordRevision||0)||Number(preflight.sourceCount)!==msgCount||
          Number(preflight.allowedRequests)!==Number(ps.autoRollingMaxRequests||1)||
          (preflight.contextWindowTokens!==null && Number(preflight.contextWindowTokens)!==Number(cfg.contextWindowTokens||0));
        if(stale){el.textContent='旧剧情整理：之前的免费暂停记录已因剧情来源或预算变化而过期，未在后台重新收费或规划。请手动点击「查看请求计划并手动整理/恢复」重新核对。';return;}
        const count=preflight.requestCount?`完整计划预计 ${preflight.requestCount} 次请求`:'模型窗口或完整计划尚未核实';
        const tokens=preflight.estimatedInputTokens?`、预计输入约 ${preflight.estimatedInputTokens} tokens（离线估算）`:'';
        el.textContent=`自动整理已免费暂停：${count}${tokens}；授权上限 ${preflight.allowedRequests} 次。原因：${preflight.detail||preflight.code}。继续可能收费；目前没有发起付费请求。请点击下方「查看请求计划并手动整理/恢复」来决定是否付费。`;
    }else if(!ps.autoRollingEnabled)el.textContent='自动整理：关（已保存的旧摘要仍可按注入开关使用）';
    else if(pending<trigger){
        const configuredWindow=Number(MimaStandalone.getApiConfig()?.contextWindowTokens);
        el.textContent=`等待整理：还差约 ${trigger-pending} 条消息；当前 ${pending}/${trigger} 条较早剧情`+
          (!(configuredWindow>=4096)?'。注意：未声明可核实的模型上下文窗口，达到阈值时将免费暂停，不能直接自动收费。':'');
    }
    else el.textContent=`已满足整理条件：当前 ${pending} 条待整理；最多 ${ps.autoRollingMaxRequests||1} 次 API 请求/任务`;
}
window.addEventListener('mima:rolling-preflight',event=>{
    if(event.detail?.sessionId===currentSessionId)refreshAutoRollingStatus().catch(e=>console.error('Rolling preflight UI:',e));
});
function setCoreMemoryTarget(n){const el=qs('core-memory-target');if(el)el.value=String(n)}
function syncFactMemoryScope(){const scope=qs('fact-memory-scope')?.value||'recent',recent=qs('fact-memory-recent-wrap'),replace=qs('fact-memory-replace-wrap');if(recent)recent.style.display=scope==='recent'?'block':'none';if(replace)replace.style.display=scope==='all'?'block':'none'}
function getMemoryTemperature(){const n=Number(qs('memory-temp')?.value??memoryStore().settings.summaryTemperature??.35);return Number.isFinite(n)?Math.max(.1,Math.min(2,n)):.35}
function memoryFloatingElement(){
    let floating=qs('memory-task-floating');
    if(!floating){
        floating=document.createElement('aside');floating.id='memory-task-floating';floating.className='memory-task-floating hidden';
        const label=document.createElement('div');label.id='memory-task-floating-text';
        const actions=document.createElement('div');actions.className='memory-task-actions';
        const view=document.createElement('button');view.type='button';view.className='ghost-btn';view.textContent='查看进度';
        view.addEventListener('click',()=>{
            if(!memoryTask)return;
            if(currentSessionId===memoryTask.sessionId)openSettings('memory');
            else openSession(memoryTask.sessionId,false).then(()=>openSettings('memory'));
        });
        const stop=document.createElement('button');stop.type='button';stop.className='ghost-btn';stop.textContent='停止';stop.addEventListener('click',stopMemorySummary);
        actions.append(view,stop);floating.append(label,actions);document.body.appendChild(floating);
    }
    return floating;
}
function paintMemoryProgress(){
    const task=memoryTask,root=qs('memory-progress');
    if(root){
        const relevant=!!task&&task.sessionId===currentSessionId&&settingsTab==='memory';
        root.classList.toggle('hidden',!relevant);
        if(relevant){
            const payload=task.progress||{},n=Math.max(2,Math.min(100,Number(payload.percent)||2));
            const bar=qs('memory-progress-bar'),pct=qs('memory-progress-percent'),detail=qs('memory-progress-detail'),label=qs('memory-progress-label');
            if(bar)bar.style.width=`${n}%`;
            if(pct)pct.textContent=`${Math.round(n)}%`;
            if(detail)detail.textContent=payload.detail||'正在准备总结…';
            if(label)label.textContent=task.controller.signal.aborted?'正在停止总结…':payload.phase==='done'?'正在确认保存…':`${task.kind==='core'?'核心记忆':task.kind==='merge'?'事实合并':'事实记忆'} · 运行中`;
        }
    }
    const floating=memoryFloatingElement();floating.classList.toggle('hidden',!task);
    if(task){
        const detail=task.progress?.detail||'正在准备材料…';
        qs('memory-task-floating-text').textContent=`🧠 ${task.kind==='core'?'核心记忆':task.kind==='merge'?'事实合并':'事实记忆'} · ${task.sessionTitle} · ${task.controller.signal.aborted?'正在停止…':detail}`;
    }
}
function handleMemoryProgress(payload={}){
    if(!memoryTask)return;
    // Progress belongs to the task, not to the currently mounted settings DOM.
    const prev=Number(memoryTask.progress?.percent)||0;
    memoryTask.progress={...memoryTask.progress,...payload,percent:Math.max(prev,Number(payload.percent)||0)};
    if(typeof payload.streamText==='string')memoryTask.previewText=payload.streamText;
    if(typeof payload.stageContent==='string')memoryTask.previewText=payload.stageContent;
    const draft=qs('memory-stage-draft');if(draft)draft.value=memoryTask.previewText||'';
    paintMemoryProgress();
}
// Read-only owner diagnostics; never duplicate prompt text, API keys or the canonical history.
async function manualRollingSummary(){
    if(currentSessionData?.promptSettings?.storyMemoryPolicy?.mode!=='legacy')return runManualLayer('segment');
    if(!currentSessionId||memoryGenerating)return toast('请先选择空闲的剧情');
    const sessionId=currentSessionId,options={temperature:getMemoryTemperature()};
    const plan=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/memory/rolling/plan`,'POST',options);
    if(!plan.success)return toast('无法规划旧剧情整理：'+(plan.msg||'来源/容量不可验证'));
    const d=plan.data;
    if(!window.confirm(`本次整理预计调用 ${d.requestCount} 次模型请求，可能收费。输入约 ${d.estimatedTotalInputTokens} tokens；保留原始剧情。是否确认？`))return;
    if(memoryGenerating)return toast('已有记忆任务正在运行');
    memoryGenerating=true;
    try{
        const res=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/memory/rolling/run`,'POST',{...options,approvedPlanDigest:d.digest});
        if(!res.success)throw Error(res.msg||'旧剧情整理失败');
        await MimaLocalStore.clearRollingPreflight(sessionId);
        toast('旧剧情整理完成，摘要已安全保存');
        if(currentSessionId===sessionId){currentSessionData=res.data;renderSettings();}
    }catch(e){toast('整理失败，旧摘要仍在：'+e.message)}
    finally{memoryGenerating=false;}
}
function memoryJobDiagnostic(job){
    const checks=Array.isArray(job?.checkpoints)?job.checkpoints:[];
    const failures=checks.filter(p=>/_error$/.test(p.stage||''));
    const committed=job.status==='committed';
    const discarded=job.status==='discarded';
    const inactive=committed||discarded;
    const activeFailureStatuses=new Set(['failed','aborted','interrupted','needs_review']);
    const hasAttemptMarkers=checks.some(p=>p.stage==='attempt_started');
    // Previous failed attempts stay in the immutable journal, but are NEVER
    // presented as the current outcome after a different attempt committed.
    const currentErrors=hasAttemptMarkers?failures.filter(p=>p.attemptId===job.attemptId):failures;
    const latest=!committed&&activeFailureStatuses.has(job.status)?(currentErrors[currentErrors.length-1]||{}):{};
    const priorErrors=failures.map(p=>({stage:p.stage,time:p.time||'',code:p.errorCode||'',attemptId:p.attemptId||'legacy_unstamped',httpStatus:Number(p.httpStatus)||null,message:p.errorMessage||'',hint:p.hint||'',details:p.details||''}));
    let transport={};try{if(typeof latest.details==='string')transport=JSON.parse(latest.details);}catch(_){}
    const audit=[...checks].reverse().find(p=>p.stage==='source_audit')||{};
    const lastReceived=[...checks].reverse().find(p=>/_received$/.test(p.stage||''))||{};
    const currentCode=inactive?'':(job.code||latest.errorCode||'');
    return {
        task:{id:job.id,kind:job.kind,status:job.status,stage:job.stage,code:currentCode,startedAt:job.startedAt,updatedAt:job.updatedAt,attemptId:job.attemptId,sourceCount:job.sourceCount,sourceHash:job.sourceHash},
        outcome:{committed,discarded,lastCommittedAttemptId:job.lastCommittedAttemptId|| (committed?job.attemptId:null),finishedAt:job.finishedAt||null,lastReceivedStage:lastReceived.stage||null,lastReceivedChars:lastReceived.chars||null,lastReceivedFinishReason:lastReceived.finishReason||null},
        sourceAudit:Object.keys(audit).length?{mode:audit.sourceMode||'unknown',canonicalHistoryCount:audit.canonicalHistoryCount??null,timelineMessageCount:audit.timelineMessageCount??null,timelineRoundCount:audit.timelineRoundCount??null,openingMessageCount:audit.openingMessageCount??null,sourceTextChars:audit.sourceTextChars??null,sourceTextEstimatedTokens:audit.sourceTextEstimatedTokens??null,sourceProjection:audit.sourceProjection||null,referenceRecords:audit.referenceRecords??null,referenceMessageChars:audit.referenceMessageChars??null,fullEligibleTimelineIncluded:audit.fullEligibleTimelineIncluded??null,stageCount:audit.stageCount??null,sourceParts:audit.sourceParts||[]}:null,
        request:{model:transport.model||job.options?.model||'(沿用当时剧情模型)',httpStatus:Number(latest.httpStatus||transport.httpStatus)||null,endpointOrigin:transport.endpointOrigin||'',requestId:transport.requestId||'',providerRequestId:transport.providerRequestId||transport.providerError?.requestId||'',requestBytes:transport.requestBytes||null,stage:transport.stage||latest.stage||'',requestFields:transport.requestFields||[],providerError:transport.providerError||null,
          failureSource:transport.errorSource||'未记录',finishKind:transport.finishKind||'未记录',finishReason:transport.finishReason||'未记录',responseObserved:!!Number(latest.httpStatus||transport.httpStatus)},
        lastError:{stage:latest.stage||'',time:latest.time||'',code:inactive?'':(latest.errorCode||job.code||''),message:latest.errorMessage||'',hint:latest.hint||'',details:latest.details||''},
        historicalFailures:priorErrors,
        checkpoints:checks.slice(-45).map(p=>({stage:p.stage,time:p.time,attemptId:p.attemptId||null,errorCode:p.errorCode,elapsedMs:p.elapsedMs,chars:p.chars,partCount:p.partCount,finishReason:p.finishReason}))
    };
}
function showMemoryJobDetails(job,root){
    if(!root)return;
    root.replaceChildren();
    const data=memoryJobDiagnostic(job);
    const summary=document.createElement('p');summary.className='helper';
    const kindLabels={http:'网关 HTTP 错误',transport:'网络请求未取得可读取响应',stream:'已连接后流式响应出错',provider_refusal:'模型明确拒绝返回正文',provider_terminal_admission:'模型终止原因拒绝/拦截',response_shape:'模型返回内容不可用',response_body_parse:'响应正文解析失败'};
    const observed=data.request.responseObserved;
    const source=data.request.failureSource;
    summary.textContent=data.outcome.discarded
        ?`${data.task.kind} · 已废弃的历史记忆任务 · ${data.historicalFailures.length} 条失败记录仅供回溯，不代表当前请求失败`
        :data.outcome.committed
        ?`${data.task.kind} · 已成功保存 · ${data.outcome.lastReceivedChars||'已收到'} 字 · ${data.historicalFailures.length?`历史有 ${data.historicalFailures.length} 次失败（不代表当前失败）`:'无失败记录'}`
        :`${data.task.kind} · ${data.task.status} · ${data.lastError.code||data.task.code||'本次未记录错误'} · ${observed?'HTTP '+data.request.httpStatus:'HTTP 状态未记录'} · ${kindLabels[source]||'失败来源待核实'} · ${data.request.model}`;
    const pre=document.createElement('pre');pre.className='memory-review-source';pre.style.cssText='white-space:pre-wrap;word-break:break-word;max-height:40vh;overflow:auto;user-select:text';
    pre.textContent=JSON.stringify(data,null,2);
    const buttons=document.createElement('div');buttons.className='toolbar';
    const copy=document.createElement('button');copy.type='button';copy.className='tool-mini';copy.textContent='复制诊断';copy.onclick=()=>{if(!navigator.clipboard?.writeText)return toast('当前浏览器不支持直接复制，请长按选取诊断文字');navigator.clipboard.writeText(pre.textContent).then(()=>toast('已复制记忆任务诊断')).catch(()=>toast('复制失败，请长按选取诊断文字'));};
    const dl=document.createElement('button');dl.type='button';dl.className='tool-mini';dl.textContent='导出诊断 JSON';dl.onclick=()=>downloadJson(`memory-diagnostic-${data.task.kind}-${Date.now()}.json`,data);
    buttons.append(copy,dl);root.append(summary,buttons,pre);
}
async function refreshDurableMemoryJobs(){
    if(!currentSessionId||settingsTab!=='memory')return;
    const host=qs('memory-job-debts')||document.createElement('div');host.id='memory-job-debts';
    if(!host.isConnected)qs('memory-progress')?.parentNode?.appendChild(host);
    const sessionId=currentSessionId;const rows=[];
    for(const kind of ['core','facts','rolling']){
        try{const job=await MimaLocalStore.getMemoryJob(sessionId,kind);
            if(job)rows.push(job);
        }catch(e){host.textContent='记忆任务记录读取失败，禁止当作空任务：'+e.message;window.MimaNativePolish?.content(host);return;}
    }
    if(currentSessionId!==sessionId||settingsTab!=='memory')return;
    host.replaceChildren();
    const title=document.createElement('h4');title.textContent='记忆任务诊断与安全恢复';host.appendChild(title);
    const intro=document.createElement('p');intro.className='helper';intro.textContent='已成功保存的任务优先展示正式结算，旧 attempt 的拒绝/拦截仅在历史记录中保留。新任务同时记录原文范围、语义投影及实际选择的参考资料；历史旧记录缺少这些字段时不伪称已完整证明。';host.appendChild(intro);
    if(!rows.length){const empty=document.createElement('p');empty.className='helper';empty.textContent='当前会话没有持久化的记忆任务记录。';host.appendChild(empty);window.MimaNativePolish?.content(host);return;}
    for(const job of rows){
        const line=document.createElement('div');line.className='entry-card';
        const label=document.createElement('div');label.textContent=job.status==='committed'
          ?`${job.kind} · 已成功保存 · ${job.stage}${(job.checkpoints||[]).some(p=>/_error$/.test(p.stage||''))?' · 早期尝试曾失败（可查看历史）':''}`
          :job.status==='discarded'?`${job.kind} · 历史任务已废弃（非当前错误）`
          :`${job.kind} · ${job.status} · ${job.stage} · ${job.code||''}`;line.appendChild(label);
        const actions=document.createElement('div');actions.className='toolbar';
        const detail=document.createElement('button');detail.type='button';detail.className='tool-mini';detail.textContent=job.status==='committed'?'查看来源与历史执行记录':'查看详细错误 / 请求摘要';
        const pane=document.createElement('div');pane.hidden=true;detail.onclick=()=>{pane.hidden=!pane.hidden;if(!pane.hidden)showMemoryJobDetails(job,pane);};actions.appendChild(detail);
        const recoverable=['failed','interrupted','aborted','needs_review','running'].includes(job.status);
        if(recoverable){
            const btn=document.createElement('button');btn.className='tool-mini';btn.textContent=job.status==='running'&&Number(job.leaseUntilEpoch||0)>Date.now()?'其他窗口可能仍运行（查看状态）':'按原任务参数安全恢复';
            btn.onclick=()=>resumeMemoryJob(job.kind,job.id);actions.appendChild(btn);
            if(job.kind!=='rolling'){
                const fresh=document.createElement('button');fresh.type='button';fresh.className='tool-mini';fresh.textContent='使用当前设置新建总结';
                fresh.onclick=()=>{if(memoryTask)return toast('请等待当前任务结算再开启新任务');if(job.kind==='core')generateCoreMemory();else generateFactMemories();};actions.appendChild(fresh);
            }
            const discard=document.createElement('button');discard.type='button';discard.className='tool-mini';discard.textContent='废弃失败候选（保留任务记录）';
            discard.onclick=()=>discardMemoryCandidate(job);actions.appendChild(discard);
        }
        line.append(actions,pane);host.appendChild(line);
    }
    window.MimaNativePolish?.content(host);
    // Display verified persisted stage bodies, NOT just bounded diagnostic checkpoints.
    try{
      const parts=[];
      for(const kind of ['core','facts']){
        const job=rows.find(x=>x.kind===kind);
        if(!job)continue;
        const stages=await MimaLocalStore.listMemoryStages(sessionId,kind);
        for(const stage of stages)parts.push({...stage,fromCurrentSource:stage.sourceHash===job.sourceHash});
      }
      if(currentSessionId!==sessionId||settingsTab!=='memory')return;
      if(parts.length){
        const section=document.createElement('section');section.className='entry-card';
        const title=document.createElement('h4');title.textContent=`独立耐久记忆候选（${parts.length} 段）`;section.appendChild(title);
        const note=document.createElement('p');note.className='helper';note.textContent='已通过原任务持久化的阶段正文，可以查看、复制和导出；不等于正式核心/事实已提交。旧阶段不会因停止而清零。';section.appendChild(note);
        for(const stage of parts){
          const group=document.createElement('details');const label=document.createElement('summary');label.textContent=`${stage.fromCurrentSource?'当前来源':'历史来源，仅供查看'} · ${stage.kind} · ${stage.stage} · ${stage.outputLength} 字 · ${stage.createdAt||''}`;group.appendChild(label);
          const body=document.createElement('textarea');body.readOnly=true;body.className='field textarea tall';body.style.userSelect='text';body.value=stage.outputText;group.appendChild(body);
          const buttons=document.createElement('div');buttons.className='toolbar';
          const copy=document.createElement('button');copy.type='button';copy.className='tool-mini';copy.textContent='复制阶段正文';copy.onclick=()=>navigator.clipboard?.writeText(stage.outputText).then(()=>toast('已复制候选')).catch(()=>toast('复制失败，请长按选择文本'));buttons.append(copy);
          const exportButton=document.createElement('button');exportButton.type='button';exportButton.className='tool-mini';exportButton.textContent='导出 TXT';exportButton.onclick=()=>{const blob=new Blob([stage.outputText],{type:'text/plain;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`mima-memory-${stage.kind}-${stage.stage}.txt`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};buttons.append(exportButton);group.appendChild(buttons);section.appendChild(group);
        }
        host.appendChild(section);
      }
    }catch(e){const n=document.createElement('p');n.className='helper';n.textContent='耐久记忆候选读取失败，未当作空数据：'+e.message;host.appendChild(n);}
    window.MimaNativePolish?.content(host);
    // Raw rejected/truncated output archive. These drafts are never silently
    // promoted into canonical facts, but the owner can inspect/export them.
    try{
      const rejected=[];
      for(const kind of ['core','facts'])for(const item of await MimaLocalStore.listMemoryRejectedDrafts(sessionId,kind))rejected.push(item);
      if(currentSessionId!==sessionId||settingsTab!=='memory')return;
      if(rejected.length){
        const section=document.createElement('section');section.className='entry-card';
        const heading=document.createElement('h4');heading.textContent=`未通过验收的生成原文（${rejected.length} 条）`;section.appendChild(heading);
        const notice=document.createElement('p');notice.className='helper';notice.textContent='这些文字已由 API 返回，但可能被截断、拦截或格式不完整。没有自动加入正式记忆；可以查看、复制或导出后自行核对。';section.appendChild(notice);
        for(const draft of rejected){
          const item=document.createElement('details'),title=document.createElement('summary');
          title.textContent=`${draft.kind==='facts'?'事实':'核心'} · ${draft.createdAt||''} · ${draft.chars||draft.text.length} 字 · ${draft.reason||'未通过检查'}${draft.truncatedForStorage?' · 保存长度受限':''}`;
          item.appendChild(title);
          const body=document.createElement('textarea');body.readOnly=true;body.className='field textarea tall';body.style.userSelect='text';body.value=draft.text;item.appendChild(body);
          const buttons=document.createElement('div');buttons.className='toolbar';
          const copy=document.createElement('button');copy.type='button';copy.className='tool-mini';copy.textContent='复制生成原文';copy.onclick=()=>navigator.clipboard?.writeText(draft.text).then(()=>toast('已复制生成原文')).catch(()=>toast('复制失败，可长按文本选择'));buttons.append(copy);
          const exportButton=document.createElement('button');exportButton.type='button';exportButton.className='tool-mini';exportButton.textContent='导出生成原文 TXT';exportButton.onclick=()=>{const blob=new Blob([draft.text],{type:'text/plain;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`mima-memory-rejected-${draft.kind}-${draft.attemptId}.txt`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};buttons.append(exportButton);
          item.append(buttons);section.appendChild(item);
        }
        host.appendChild(section);
      }
    }catch(e){const msg=document.createElement('p');msg.className='helper';msg.textContent='失败生成原文读取失败（不能视作无记录）：'+e.message;host.appendChild(msg);}
    // Independent durable candidates; only exact complete ranges can be
    // approved, and all+replace keeps its original all-or-nothing contract.
    try{
      const view=await MimaLocalStore.listFactRangeCandidates(sessionId);
      if(currentSessionId!==sessionId||settingsTab!=='memory')return;
      const ranges=view.ranges||[],eligible=ranges.filter(r=>!r.replaceExisting&&r.version===3&&r.referenceContract&&r.referenceDigest&&r.stageDigest);
      if(ranges.length){
        const section=document.createElement('section');section.className='entry-card';
        const h=document.createElement('h4');h.textContent='已保存的事实分片（独立于任务日志）';section.appendChild(h);
        const info=document.createElement('p');info.className='helper';
        info.textContent=ranges.some(r=>r.replaceExisting)?'全部替换模式必须完整总结后一次提交，禁止局部替换。':'下列范围已经生成并保存，但不等于已进入正式事实记忆。原始剧情及旧记忆不会自动改变。';section.appendChild(info);
        for(const range of ranges){
          const label=document.createElement('label');label.className='check-row';
          const cb=document.createElement('input');cb.type='checkbox';cb.className='memory-partial-range';cb.value=range.stage;
          // Pre-R4.7 ranges remain read-only historical evidence: no signed
          // reference/stage contract exists to certify a partial commit.
          const signed=range.version===3&&!!range.referenceContract&&!!range.referenceDigest&&!!range.stageDigest;
          cb.disabled=!signed||range.replaceExisting||!view.job||view.job.status==='committed'||(view.job.status==='running'&&Number(view.job.leaseUntilEpoch||0)>Date.now());
          label.append(cb,document.createTextNode(` 第 ${range.startRound}–${range.endRound} 轮 · ${range.fact?.content?.length||0} 字 · ${signed?'已保存签名候选，须复核来源':'旧版无完整引用签名，保留内容但不可直接提交'}`));section.appendChild(label);
        }
        if(eligible.length){const btn=document.createElement('button');btn.className='tool-mini';btn.type='button';btn.textContent='确认提交选中的完整成功范围';btn.onclick=async()=>{
          const selected=Array.from(section.querySelectorAll('.memory-partial-range:checked')).map(x=>x.value);
          if(!selected.length)return toast('请先选中至少一个成功区段');
          if(!confirm(`仅将选中的 ${selected.length} 个完整范围加入事实记忆？没有选中的空缺仍保持未总结，已有事实不覆盖。`))return;
          try{const operationId=`partial:${view.job.id}:${selected.slice().sort().join('|')}`;
            const snapshot=await MimaLocalStore.loadResourceSnapshot();
            const session=snapshot.sessions.find(s=>s.id===sessionId);
            if(!session)throw new Error('E_STORY_SESSION_MISSING');
            // Read and fence the exact current facts. History changes alone
            // must not silently invalidate a manual partial commit.
            const expectedFactsSignature=MimaStandalone.memoryFactSignature(MimaMemoryContracts.normalizeManualMemory(session.manualMemory||{}).facts);
            await MimaLocalStore.commitVerifiedFactRanges(sessionId,view.job.id,selected,operationId,expectedFactsSignature);
            await MimaStandalone.init();
            if(currentSessionId===sessionId){const response=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}`);if(response.success)currentSessionData=response.data;renderMemoryTab(qs('settings-content'));}
            toast('选中区段已原子提交；未成功区段和旧记忆未修改。');
          }catch(e){toast('部分提交被保护性拒绝：'+e.message);}
        };section.appendChild(btn);}
        host.appendChild(section);
      }
    }catch(e){const msg=document.createElement('p');msg.className='helper';msg.textContent='已保存事实分片读取失败（不视作空记录）：'+e.message;host.appendChild(msg);}
    window.MimaNativePolish?.content(host);
}
async function discardMemoryCandidate(job){
    if(!confirm('废弃本次失败/待审核的记忆候选？不会删除原始剧情，也不会删除已经提交的记忆。任务日志仍保留用于排障。'))return;
    try{await MimaLocalStore.dismissMemoryJob(currentSessionId,job.kind,job.id);await refreshDurableMemoryJobs();toast('已废弃错误候选，原始剧情和已提交记忆不变。');}
    catch(e){toast('废弃未完成：'+e.message);}
}
async function revokeRollingMemory(){
    if(memoryGenerating)return toast('请先停止本页记忆任务。');
    if(!confirm('撤销当前滚动剧情摘要并把摘要进度归零？原始剧情不会删除，旧摘要会保存一份可恢复副本。'))return;
    const res=await fetchStory(`/sessions/${encodeURIComponent(currentSessionId)}/memory/rolling`,'POST',{action:'revoke'});
    if(res.success){currentSessionData=res.data;toast('已撤销滚动摘要，剧情原文保持不变。');renderMemoryTab(qs('settings-content'));}
    else toast(res.msg||'撤销失败');
}
async function restoreRollingMemory(){
    if(memoryGenerating)return toast('请先停止本页记忆任务。');
    if(!confirm('恢复最近一次撤销的滚动摘要？只有原始来源未发生修改时才会恢复。'))return;
    const res=await fetchStory(`/sessions/${encodeURIComponent(currentSessionId)}/memory/rolling`,'POST',{action:'restore'});
    if(res.success){currentSessionData=res.data;toast('已恢复上一份滚动摘要。');renderMemoryTab(qs('settings-content'));}
    else toast(res.msg||'恢复失败');
}
async function resumeMemoryJob(kind,jobId){
    try{if(memoryTask)return toast('本页面仍有正在运行的记忆任务，先停止并等待结算。');
        const sessionId=currentSessionId,old=await MimaLocalStore.getMemoryJob(sessionId,kind);
        if(!old||old.id!==jobId)return toast('任务版本已发生变化，请刷新。');
        if(old.status==='running'&&Number(old.leaseUntilEpoch||0)>Date.now()){
            return toast('任务租约仍有效，可能在另一标签页运行；为避免重复结算，当前不能抢占。');
        }
        if(kind==='rolling'){
            const result=await MimaStandalone.runRecordedMemory('rolling',sessionId,old.options||{},null,null);
            toast('原滚动摘要债务已恢复并结算。');return result;
        }
        await runMemorySummary(kind,sessionId,old.options||{});
    }catch(e){toast('恢复任务失败：'+(e.code||e.message));}
    finally{refreshDurableMemoryJobs().catch(console.error);}
}
function stopMemorySummary(){
    if(!memoryTask)return toast('目前没有正在运行的记忆总结。');
    if(!memoryTask.controller.signal.aborted)memoryTask.controller.abort();
    memoryTask.progress={...memoryTask.progress,detail:'已请求停止；不提交尚未完成的结果。'};
    paintMemoryProgress();
}
function validatedSettingNumber(id,label,min,max,integer=true,allowBlank=false){
    const input=qs(id),raw=String(input?.value??'').trim(),value=raw===""&&allowBlank?0:Number(raw);
    if((!raw&&!allowBlank)||!Number.isFinite(value)||(integer&&!Number.isInteger(value))||value<min||value>max){
        toast(`${label}必须在 ${min}～${max} 范围内，未保存`);input?.focus?.();return null;
    }
    return value;
}
async function saveMemorySettings(){
    const limit=validatedSettingNumber('memory-inject-limit','事实记忆注入条数（0 为全部）',0,Number.MAX_SAFE_INTEGER);
    if(limit===null)return null;
    const temperature=validatedSettingNumber('memory-temp','记忆总结温度',0.1,2,false);
    if(temperature===null)return null;
    const factChunkRounds=validatedSettingNumber('fact-memory-chunk','事实记忆分类跨度',1,200);
    const factTargetChars=validatedSettingNumber('fact-memory-target','事实记忆每组参考字数',80,12000);
    const factRecentRounds=validatedSettingNumber('fact-memory-recent','事实记忆最近轮数',1,100000);
    if(factChunkRounds===null||factTargetChars===null||factRecentRounds===null)return null;
    const requested={injectCore:!!qs('memory-inject-core')?.checked,injectFacts:!!qs('memory-inject-facts')?.checked,factInjectionLimit:limit,summaryTemperature:temperature,memoryModel:qs('memory-model')?.value.trim()||'',factChunkRounds,factTargetChars,factScope:qs('fact-memory-scope')?.value==='all'?'all':'recent',factRecentRounds,memoryStreamMode:qs('memory-stream-mode')?.value||'inherit',
      summaryContext:{version:1,userPersona:!!qs('memory-ref-user')?.checked,characterPersona:!!qs('memory-ref-char')?.checked,
        presetIds:Array.from(document.querySelectorAll('#settings-content [data-memory-ref="preset"]:checked')).map(n=>n.value),
        worldbookMode:qs('memory-ref-mode')?.value||'none',
        worldbookIds:Array.from(document.querySelectorAll('#settings-content [data-memory-ref="book"]:checked')).map(n=>n.value),
        worldbookEntryIds:[],worldbookEntryRefs:Array.from(document.querySelectorAll('#settings-content [data-memory-ref="entry"]:checked')).map(n=>{const [bookId,entryId]=JSON.parse(n.value);return {bookId,entryId};})}};
    const targetSessionId=currentSessionId;
    const res=await fetchStory(`/sessions/${encodeURIComponent(targetSessionId)}/memory`,'PATCH',{settings:requested});
    if(!res.success){toast(res.msg||'保存失败');return null;}
    const returned=res.data?.manualMemory?.settings||{};
    if(Object.keys(requested).some(k=>JSON.stringify(returned[k])!==JSON.stringify(requested[k]))){
        toast('记忆设置保存后的数值与输入不一致，请检查存档');return null;
    }
    if(currentSessionId===targetSessionId){currentSessionData=res.data;if(isSettingsOpen()&&settingsTab==='memory')renderMemoryTab(qs('settings-content'));}
    toast('记忆设置已保存');return res.data;
}
async function saveCoreMemoryEdit(){
    const targetChars=validatedSettingNumber('core-memory-target','核心记忆目标字数',100,12000);
    if(targetChars===null)return null;
    const temperature=validatedSettingNumber('memory-temp','记忆总结温度',0.1,2,false);
    if(temperature===null)return null;
    const content=qs('core-memory-content')?.value||'';
    const targetSessionId=currentSessionId;
    const res=await fetchStory(`/sessions/${encodeURIComponent(targetSessionId)}/memory`,'PATCH',{core:{content,source:'manual',targetChars,temperature},settings:{summaryTemperature:temperature}});
    if(!res.success){toast(res.msg||'保存失败');return null;}
    if(res.data?.manualMemory?.core?.targetChars!==targetChars||res.data?.manualMemory?.settings?.summaryTemperature!==temperature){
        toast('核心记忆保存后的数值与输入不一致，请检查存档');return null;
    }
    if(currentSessionId===targetSessionId){currentSessionData=res.data;if(isSettingsOpen()&&settingsTab==='memory')renderMemoryTab(qs('settings-content'));}
    toast('核心记忆手工修改已保存');return res.data;
}
async function runMemorySummary(kind,sessionId,options){
    const task={kind,sessionId,sessionTitle:currentSessionData?.title||'当前剧情',controller:new AbortController(),progress:{phase:'preparing',percent:4,detail:'正在准备记忆材料…'}};
    memoryGenerating=true;memoryTask=task;
    if(isSettingsOpen()&&settingsTab==='memory'&&currentSessionId===sessionId)renderMemoryTab(qs('settings-content'));
    paintMemoryProgress();
    try{
        // Preview the identical frozen source/reference/window contract BEFORE the first paid POST.
        const planned=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/memory/plan`,'POST',{kind,options},false);
        if(!planned.success){toast('记忆规划失败，没有请求模型：'+(planned.msg||planned.code));return;}
        const plan=planned.data;
        const first=plan.stages.slice(0,12).map(x=>x.stage).join(', ');
        const warning=plan.unknownCapacityWarning?'模型实际窗口未声明；无法保证这一次完整输入被网关接受。\n':'';
        const split=plan.requiresSplit?'所选全文超过已配置模型窗口；已规划必要的分段与合并，每次会重复选中的参考信息。\n':'';
        const approved=confirm(`记忆任务付费前计划（不保证实际费用）\n${warning}${split}预计 API 请求：${plan.requestCount} 次\n输入估算：${plan.estimatedTotalInputTokens} tokens\n${describeMemoryOutput(plan)}\n每次重复参考约：${plan.referenceTokensPerRequest} tokens\n阶段：${first}${plan.requestCount>12?' …':''}\n\n确认才会开始请求；取消不花费本轮 API。`);
        if(!approved){toast('已取消记忆生成，未请求模型。');return;}
        options={...options,approvedPlanDigest:plan.digest};
        const endpoint=`/sessions/${encodeURIComponent(sessionId)}/memory/${kind==='core'?'core':'facts'}`;
        const res=await fetchStory(endpoint,'POST',options,false,handleMemoryProgress,task.controller.signal);
        if(!res.success && (res.aborted || task.controller.signal.aborted)){toast('记忆总结已停止，已保存的旧记忆未删除。');return;}
        if(!res.success){
            if(res.code==='E_MEMORY_NEEDS_REVIEW'){
                toast('摘要候选需要核对来源；它并非 API 故障，也没有写入长期记忆。请在下方任务记录中审核或驳回。');
                await refreshDurableMemoryJobs().catch(console.error);return;
            }
            console.error('记忆总结失败',{sessionId,kind,code:res.code,status:res.status,details:res.details,message:res.msg});
            const summary=res.code==='E_API_HTTP_400'&&/blocked|prohibited|content policy|prompt_blocked/i.test(String(res.msg||''))
                ?'HTTP 400 · 接口拒绝提交本次记忆请求'
                :`${res.code||'E_MEMORY_FAILED'} · ${String(res.msg||'未知原因').slice(0,90)}`;
            toast(`记忆总结失败：${summary}。详情与恢复入口在下方「记忆任务诊断」。`);return;
        }
        // Late replies must not switch the user's current session or reopen a closed modal.
        if(currentSessionId===sessionId){
            currentSessionData=res.data;
            refreshHeader();
        }
        try{await refreshSessionSummaryList()}
        catch(e){console.error('记忆已提交但会话列表刷新失败',{sessionId,kind,error:e});toast('记忆已保存；列表读取失败，请检查本地存储');return;}
        toast(`${task.sessionTitle} · ${kind==='core'?'核心':'事实'}记忆已保存到本地。`);
    }catch(e){console.error('记忆总结结算失败',{sessionId,kind,error:e});toast(`记忆总结未能完成：${e?.message||e}`)}
    finally{
        if(memoryTask===task){
            memoryTask=null;memoryGenerating=false;paintMemoryProgress();
            if(currentSessionId===sessionId&&isSettingsOpen()&&settingsTab==='memory')renderMemoryTab(qs('settings-content'));
        }
    }
}
async function generateCoreMemory(){
    if(memoryGenerating)return toast('当前已有一个记忆任务；剧情生成不受限制。');
    const sessionId=currentSessionId,source=qs('core-memory-source')?.value||'context',targetChars=Number(qs('core-memory-target')?.value||1000),temperature=getMemoryTemperature(),model=qs('memory-model')?.value.trim()||'';
    if(source==='facts'&&!memoryStore().facts.length)return toast('还没有事实记忆，请先生成事实记忆。');
    if(!await saveMemorySettings())return;
    await runMemorySummary('core',sessionId,{source,targetChars,temperature,model,memoryStreamMode:qs('memory-stream-mode')?.value||'inherit'});
}
async function generateFactMemories(){
    if(memoryGenerating)return toast('当前已有一个记忆任务；剧情生成不受限制。');
    const sessionId=currentSessionId,scope=qs('fact-memory-scope')?.value||'recent',chunkRounds=Number(qs('fact-memory-chunk')?.value||10),recentRounds=Number(qs('fact-memory-recent')?.value||25),targetChars=Number(qs('fact-memory-target')?.value||360),temperature=getMemoryTemperature(),model=qs('memory-model')?.value.trim()||'',replaceExisting=scope==='all'&&!!qs('fact-memory-replace')?.checked;
    if(!storyRoundCount())return toast('当前还没有可以总结的剧情轮次。');
    if(replaceExisting&&!confirm('这次“从头到尾”总结全部成功后，会用新事实记忆整体替换旧事实记忆。继续吗？'))return;
    if(!await saveMemorySettings())return;
    // Save chosen generation settings before the model call. Provider rejection
    // must not silently revert the owner's configuration to the old defaults.
    const values={factChunkRounds:validatedSettingNumber('fact-memory-chunk','事实记忆分类跨度',1,200),
        factTargetChars:validatedSettingNumber('fact-memory-target','事实记忆每组参考字数',80,12000),
        factRecentRounds:validatedSettingNumber('fact-memory-recent','事实记忆最近轮数',1,100000)};
    if(Object.values(values).some(v=>v===null))return;
    const savedSettings=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/memory`,'PATCH',{settings:{...values,factScope:scope,summaryTemperature:temperature,memoryModel:model}});
    if(!savedSettings.success){toast('事实总结参数未能保存，本次未启动：'+(savedSettings.msg||savedSettings.code||'未知错误'));return;}
    if(currentSessionId===sessionId)currentSessionData=savedSettings.data;
    await runMemorySummary('facts',sessionId,{scope,chunkRounds:values.factChunkRounds,recentRounds:values.factRecentRounds,targetChars:values.factTargetChars,temperature,model,replaceExisting,memoryStreamMode:qs('memory-stream-mode')?.value||'inherit'});
}
async function loadMemoryModels(){
    const select=qs('memory-model-list'),input=qs('memory-model');if(!select||!input)return;
    const previous=input.value.trim();
    try{
        const models=await MimaStandalone.listModels();
        if(!select.isConnected)return;
        select.replaceChildren();const follow=document.createElement('option');follow.value='';follow.textContent='沿用剧情模型';select.appendChild(follow);
        for(const id of models){const option=document.createElement('option');option.value=id;option.textContent=id;select.appendChild(option);}
        if(previous&&!models.includes(previous)){const option=document.createElement('option');option.value=previous;option.textContent=previous+' · 手动';select.appendChild(option);}
        select.value=previous;toast(`已取得 ${models.length} 个模型，选择后请保存记忆设置。`);
    }catch(e){toast('记忆模型列表读取失败：'+(e?.message||e));}
}
function selectMemoryModel(){const select=qs('memory-model-list'),field=qs('memory-model');if(select&&field)field.value=select.value;}
function startFactMemoryEdit(id){memoryFactEditId=id;renderMemoryTab(qs('settings-content'));}
function cancelFactMemoryEdit(){memoryFactEditId=null;renderMemoryTab(qs('settings-content'));}
async function saveFactMemoryEdit(id){
    if(memoryGenerating)return toast('有记忆任务正在运行，请等待结束。');
    const sessionId=currentSessionId,content=qs('fact-edit-'+id)?.value||'';
    if(!content.trim())return toast('正文不能留空，可以使用删除按钮');
    const res=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/memory/facts/${encodeURIComponent(id)}`,'PATCH',{content});
    if(!res.success)return toast(res.msg||'保存失败');
    if(currentSessionId===sessionId){currentSessionData=res.data;memoryFactEditId=null;renderMemoryTab(qs('settings-content'));}
    toast('事实记忆已按手工编辑保存');
}
function toggleMergeFactSelection(enabled){qsa('.memory-merge-select',qs('settings-content')).forEach(x=>{x.checked=enabled;});}
async function restoreFactMergeDraft(sessionId){
    const saved=await window.MimaLocalStore?.getMergeDraft?.(sessionId);
    if(!saved||!['DRAFT_PERSISTED','USER_EDITED'].includes(saved.status)||currentSessionId!==sessionId)return;
    if(memoryMergeDraft?.sessionId===sessionId&&memoryMergeDraft.draftId===saved.draftId)return;
    memoryMergeDraft=saved;memoryMergeDraft._persistedContent=String(saved.content||'');memoryMergeWriteError=null;
    if(isSettingsOpen()&&settingsTab==='memory')renderMemoryTab(qs('settings-content'));
}
// Draft editing is write-through instead of a 350ms unprotected tail window.
// A serial versioned writer coalesces keystrokes but never announces a save
// until IDB transaction completion. Browser termination while a transaction
// is in flight cannot be guaranteed; the old canonical facts remain intact.
let memoryMergeWriteError=null;
function queueFactMergeDraftSave(value){
    const draft=memoryMergeDraft;if(!draft||draft.sessionId!==currentSessionId||!draft.draftId)return;
    draft.content=String(value);
    if(draft._persistedContent===undefined)draft._persistedContent=String(draft.content||'');
    if(draft._saving)return;
    draft._saving=true;
    memoryMergeWrite=memoryMergeWrite.catch(()=>{}).then(async()=>{
        while(draft.status!=='DISCARDED'&&draft.status!=='COMMITTED'&&draft._persistedContent!==draft.content){
            const requested=draft.content;
            const saved=await window.MimaLocalStore.updateMergeDraft(draft.sessionId,draft.draftId,draft.version,requested);
            draft.version=saved.version;draft.updatedAt=saved.updatedAt;
            draft._persistedContent=requested;memoryMergeWriteError=null;
        }
    }).catch(err=>{
        memoryMergeWriteError=err;
        console.error('[MemoryMerge] durable draft save failed',{sessionId:draft.sessionId,draftId:draft.draftId,version:draft.version,error:err});
        toast('合并草稿保存失败，原始记忆未改变：'+err.message);
        throw err;
    }).finally(()=>{draft._saving=false;});
}
async function flushFactMergeDraftSave(){
    clearTimeout(memoryMergeSaveTimer);memoryMergeSaveTimer=null;
    const draft=memoryMergeDraft;
    if(draft?.draftId&&draft.status!=='DISCARDED'&&draft.status!=='COMMITTED'&&!draft._saving&&draft._persistedContent!==draft.content)
        queueFactMergeDraftSave(draft.content);
    await memoryMergeWrite;
    if(memoryMergeWriteError)throw memoryMergeWriteError;
    if(draft?.draftId&&draft.status!=='DISCARDED'&&draft.status!=='COMMITTED'&&draft._persistedContent!==draft.content){
        queueFactMergeDraftSave(draft.content);await memoryMergeWrite;
    }
    if(draft?.draftId&&draft.status!=='DISCARDED'&&draft.status!=='COMMITTED'&&draft._persistedContent!==draft.content)
        throw new Error('E_MEMORY_MERGE_DRAFT_NOT_DURABLE');
}
window.addEventListener('pagehide',()=>{
    // Fire the pending DB transaction now; never claim pagehide guarantees durability.
    if(memoryMergeDraft?.draftId&&memoryMergeDraft._persistedContent!==memoryMergeDraft.content)
        queueFactMergeDraftSave(memoryMergeDraft.content);
});
async function previewFactMemoryMerge(){
    if(memoryGenerating||factMergePlanning)return toast('另一个记忆任务尚未结束');
    const sessionId=currentSessionId,selectedIds=qsa('.memory-merge-select',qs('settings-content')).filter(x=>x.checked).map(x=>x.dataset.factId);
    if(selectedIds.length<2)return toast('请勾选至少两条事实记忆');
    const targetChars=validatedSettingNumber('memory-merge-target','合并目标字数',100,250000);
    if(targetChars===null)return;
    const temperature=getMemoryTemperature(),model=qs('memory-model')?.value.trim()||'';
    // Zero-provider-call preflight. The same backend recomputes this digest
    // immediately before the first paid request; a changed source fails shut.
    const selections={factIds:selectedIds,targetChars,temperature,model};
    factMergePlanning=true;
    let planRes;try{planRes=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/memory/facts/merge-plan`,'POST',selections,false);}
    catch(error){toast('付费前计划获取失败，未发出模型请求：'+(error?.message||error));return;}
    finally{factMergePlanning=false;}
    if(!planRes.success){toast('无法在收费前验证合并计划：'+(planRes.msg||planRes.code||'错误'));return;}
    const plan=planRes.data;
    if(!plan?.planDigest||!Number.isInteger(plan.requestCount)||!plan.requestCount){toast('费用计划无效，已拒绝请求');return;}
    const approved=confirm(`🧠 手动事实二次合并付费前确认\n模型：${plan.model||'当前配置'}\n选中 ${plan.selectedCount} 条事实\n完整阶段数：${plan.requestCount}，最多 ${plan.requestCount} 次模型调用\n预计输入 token 总量约 ${plan.estimatedInputTokens}（离线估算）\n容量：${plan.contextWindowTokens||'未知'} token ${plan.capacityVerifiedForAllStages?'（声明容量内）':'（未验证）'}\n已保存且合同一致的阶段将复用。\n确定批准执行此完整阶段计划？`);
    if(!approved)return toast('主人未批准合并费用：0 次付费请求');
    if(sessionId!==currentSessionId)return toast('已切换剧情，拒绝在旧剧情上执行付费合并');
    const task={kind:'merge',sessionId,sessionTitle:currentSessionData?.title||'当前剧情',controller:new AbortController(),progress:{percent:2,detail:'正在准备合并候选…'}};
    memoryTask=task;memoryGenerating=true;paintMemoryProgress();
    try{
      const res=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/memory/facts/merge-preview`,'POST',{...selections,approvedPlanDigest:plan.planDigest},false,handleMemoryProgress,task.controller.signal);
      if(!res.success){toast(res.aborted?'已停止合并，旧记忆未改动':res.msg||res.code||'合并候选生成失败');return;}
      memoryMergeDraft={...res.data,sessionId,_persistedContent:String(res.data.content||'')};memoryMergeWriteError=null;
      if(currentSessionId===sessionId&&isSettingsOpen()&&settingsTab==='memory')renderMemoryTab(qs('settings-content'));
      toast('合并候选已生成！旧事实记忆仍完整保留，请检查后决定是否保存。');
    }catch(e){toast('合并候选生成失败：'+(e?.message||e));}
    finally{if(memoryTask===task){memoryTask=null;memoryGenerating=false;paintMemoryProgress();if(currentSessionId===sessionId&&isSettingsOpen()&&settingsTab==='memory')renderMemoryTab(qs('settings-content'));}}
}
async function cancelFactMemoryMerge(){
    const draft=memoryMergeDraft;if(!draft)return;
    try{await flushFactMergeDraftSave();await window.MimaLocalStore.updateMergeDraft(draft.sessionId,draft.draftId,draft.version,draft.content,'discard');
    memoryMergeDraft=null;renderMemoryTab(qs('settings-content'));toast('已放弃合并候选，原记忆未改变');}
    catch(e){toast('草稿放弃操作失败，原候选保留：'+e.message);}
}
async function confirmFactMemoryMerge(){
    if(memoryGenerating)return toast('请先等待记忆任务结束');
    const draft=memoryMergeDraft;if(!draft||draft.sessionId!==currentSessionId)return toast('没有可提交的合并候选');
    const content=qs('memory-merge-result')?.value.trim()||'';if(!content)return toast('合并正文为空，请编辑后保存');
    if(!confirm(`将 ${draft.selectedIds.length} 条事实记忆替换为一条合并记忆？原文 History 不变，并可撤销上一次合并。`))return;
    const sessionId=draft.sessionId;
    let legacyReferenceApproved=false;
    if(!draft.referenceContract){
      legacyReferenceApproved=confirm('这是旧版本生成的记忆合并草稿，缺少生成时所选预设/世界书的版本证明。\n请自行核对候选与当前参考资料一致；若不确认，取消并重新生成候选。\n确定仍要手动采纳这份旧草稿吗？');
      if(!legacyReferenceApproved)return toast('已保留旧候选，原记忆未被修改');
    }
    try{queueFactMergeDraftSave(content);await flushFactMergeDraftSave();}catch(e){return toast('合并候选尚未安全保存，拒绝确认：'+e.message);}
    const res=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/memory/facts/merge-commit`,'POST',{...draft,content,legacyReferenceApproved});
    if(!res.success)return toast('合并未提交；旧事实记忆仍在：'+(res.msg||res.code||'错误'));
    if(currentSessionId===sessionId){currentSessionData=res.data;memoryMergeDraft=null;renderMemoryTab(qs('settings-content'));}
    toast('合并已保存，旧记忆已备份，可撤销最近一次合并');
}
async function undoFactMemoryMerge(){
    if(memoryGenerating)return toast('有记忆任务正在运行');
    if(!confirm('撤销最近一次手动事实合并？若合并后事实列表已有其他修改，会拒绝覆盖。'))return;
    const sessionId=currentSessionId,res=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/memory/facts/merge-undo`,'POST',{});
    if(!res.success)return toast('未撤销：'+(res.msg||res.code||'无可撤销记录'));
    if(currentSessionId===sessionId){currentSessionData=res.data;memoryMergeDraft=null;renderMemoryTab(qs('settings-content'));}
    toast('已恢复合并前的全部事实记忆，原始剧情未修改');
}
async function clearCoreMemory(){if(!confirm('清空当前核心记忆？剧情原文不会受影响。'))return;const targetId=currentSessionId;const res=await fetchStory(`/sessions/${encodeURIComponent(targetId)}/memory/core`,'DELETE');if(res.success){if(currentSessionId!==targetId)return toast('原剧情记忆操作已保存，当前剧情未改变');currentSessionData=res.data;toast('核心记忆已清空');renderMemoryTab(qs('settings-content'))}else toast(res.msg||'清空失败')}
async function deleteFactMemory(id){if(!confirm('删除这一段事实记忆？'))return;const targetId=currentSessionId;const res=await fetchStory(`/sessions/${encodeURIComponent(targetId)}/memory/facts/${encodeURIComponent(id)}`,'DELETE');if(res.success){if(currentSessionId!==targetId)return toast('原剧情记忆操作已保存，当前剧情未改变');currentSessionData=res.data;renderMemoryTab(qs('settings-content'))}else toast(res.msg||'删除失败')}
async function clearAllFactMemories(){if(!confirm('清空全部事实记忆？核心记忆和剧情原文不会被删除。'))return;const targetId=currentSessionId;const res=await fetchStory(`/sessions/${encodeURIComponent(targetId)}/memory/facts`,'DELETE');if(res.success){if(currentSessionId!==targetId)return toast('原剧情记忆操作已保存，当前剧情未改变');currentSessionData=res.data;toast('事实记忆已清空');renderMemoryTab(qs('settings-content'))}else toast(res.msg||'清空失败')}
async function exportWholeLibrary(){try{const data=await MimaStandalone.exportLibrary(),atelier=await MimaAtelierCore.exportRecords(),wallpapers=await MimaChatWallpaper.exportRecords();downloadJson('mimatavern-full-backup.json',{format:'mimamao-tavern-standalone',version:2,exportedAt:new Date().toISOString(),data,atelier,wallpapers,localPrefs:{[MIMA_DEFAULT_TITLE_KEY]:globalNewSessionTitle()}});toast('原生剧情、工坊与壁纸已导出；小手机和兼容库需分别备份')}catch(e){toast('完整备份失败：'+e.message)}}
function chooseLibraryImport(){qs('library-file-input').value='';qs('library-file-input').click()}
function chooseTemplateRestorePolicy(current,incoming){
    const mine=Array.isArray(current?.settingTemplates)?current.settingTemplates:[];
    const theirs=Array.isArray(incoming?.settingTemplates)?incoming.settingTemplates:[];
    if(!mine.length)return 'replace';
    const choice=window.prompt(`当前有 ${mine.length} 套剧情设置模板，备份包含 ${theirs.length} 套。\n输入 1：完整覆盖（当前模板可能被删除）\n输入 2：保留当前全部模板（备份中的模板不导入）\n输入 3：合并无冲突模板（同 ID 不同内容拒绝）\n取消：不恢复`, '2');
    return ({'1':'replace','2':'preserve','3':'merge'})[String(choice||'').trim()]||null;
}
async function importWholeLibrary(file){
    if(!file)return;
    try{
        const raw=JSON.parse(await file.text()),valid=MimaStandalone.validateLibrary(raw);
        if(raw.localPrefs!==undefined){
          if(!raw.localPrefs||typeof raw.localPrefs!=='object'||Array.isArray(raw.localPrefs))throw Error('备份的本机命名偏好格式无效');
          validateFontAppearanceBackupPrefs(raw.localPrefs);
        }
        const atelierPlan=raw.atelier?await MimaAtelierCore.previewRecordImport(raw.atelier):null;
        if(raw.wallpapers)await MimaChatWallpaper.previewRecordImport(raw.wallpapers);
        // Verify BOTH stores are able to accept this import before any writes.
        if(!MimaStandalone.previewLibraryImport)throw Error('主资料库恢复预检不可用，拒绝风险导入');
        const current=await MimaStandalone.exportLibrary();
        const describe=data=>`会话 ${data.sessions.length} / 小说 ${data.novelProjects?.length||0} / 角色卡 ${data.masks.length} / 世界书 ${data.worldbooks.length} / 预设 ${data.presets.length}`;
        const templatePolicy=chooseTemplateRestorePolicy(current,valid);if(!templatePolicy)return toast('已取消恢复：未写入资料库');
        await MimaStandalone.previewLibraryImport(valid,{templatePolicy});
        if(!confirm(`已通过资料库结构校验。\n当前：${describe(current)}\n导入：${describe(valid)}\n\n这会替换当前资料库，建议先导出应急备份。确认覆盖吗？`))return;
        let added=null,committed=false;
        try{
          if(raw.atelier)added=await MimaAtelierCore.importRecords(raw.atelier);
          if(raw.wallpapers)await MimaChatWallpaper.importRecords(raw.wallpapers);
          await MimaStandalone.importLibrary(raw,{templatePolicy});committed=true;
          if(raw.localPrefs&&Object.hasOwn(raw.localPrefs,MIMA_DEFAULT_TITLE_KEY))
            try{restorePortableLocalPrefs({[MIMA_DEFAULT_TITLE_KEY]:raw.localPrefs[MIMA_DEFAULT_TITLE_KEY]});}
            catch(prefError){console.error('剧情已恢复，本机命名偏好恢复失败',prefError);toast('剧情已恢复；本机标题偏好未能写入：'+prefError.message);}
        }catch(error){
          const count=added?.imported||0;
          const receipt={phase:committed?'COMMITTED':'CANONICAL_NOT_COMMITTED',atelierImported:count,atelierAlreadyPresent:atelierPlan?.alreadyPresent||0,canonicalCommitted:committed};
          console.error('[Backup] precise partial restore receipt',receipt,error);
          throw Error('主资料库未提交；工坊独立资源已新增 '+count+' 项，原有资料未被覆盖。再次导入可幂等继续。原因：'+error.message);
        }
        currentSessionId=null;currentSessionData=null;
        try{await loadAll();toast('完整备份已恢复；新增工坊素材 '+(added?.imported||0)+' 项');}
        catch(e){console.error('[Backup] canonical committed, UI reload pending',e);toast('资料库已成功提交，页面刷新失败：'+e.message+'。请勿重复覆盖导入');}
    }catch(e){toast(`备份恢复未完成：${e.message}`)}
}


const FULL_SETTINGS_FORMAT = 'mimamao-tavern-full-settings';
const FULL_SETTINGS_VERSION = 4; // Personal audio records are an optional, backward-compatible sidecar.
const ASSISTANT_BACKUP_KEY='MIMAMAO_TAVERN_ASSISTANT_STUDIO_V1';
const FULL_SETTINGS_KEYS = [MIMA_DEFAULT_TITLE_KEY, 'mima-r19-ui-feedback-prefs-v1', 'mimamao_tavern_url_fonts_v1', MIMA_UI_DENSITY_KEY, MIMA_DISPLAY_DENSITY_KEY, TEMP_KEY, LEGACY_FONT_URL_KEY, LEGACY_FONT_FAMILY_KEY, STORY_TYPO_KEY, 'mimamao_tavern_ui_font', 'mimamao_tavern_story_font', 'mimamao_tavern_font_weight_v1', 'mimamao_tavern_font_subsets_v1', 'MIMAMAO_TAVERN_ASSISTANT_STUDIO_V1'];

function collectPortableLocalPrefs(){
    const out={};
    for(const key of FULL_SETTINGS_KEYS){if(key===ASSISTANT_BACKUP_KEY)continue;const v=localStorage.getItem(key);if(v!==null||key===MIMA_DEFAULT_TITLE_KEY)out[key]=v??'';}
    return out;
}
function validateFontAppearanceBackupPrefs(prefs){
    if(!prefs||typeof prefs!=='object')return;
    const interactionKey=window.MimaInteraction?.preferenceKey;
    if(interactionKey&&Object.hasOwn(prefs,interactionKey)){
        try{MimaInteraction.validatePolishPreferences(JSON.parse(prefs[interactionKey]));}
        catch(error){throw Error('备份中的外观交互设置无效：'+error.message);}
    }
    if(Object.prototype.hasOwnProperty.call(prefs,MIMA_DEFAULT_TITLE_KEY)){
        const title=prefs[MIMA_DEFAULT_TITLE_KEY];
        if(typeof title!=='string'||title.length>120||!isValidTitlePattern(title))
            throw Error('备份中的默认剧情标题规则无效，未修改任何资料');
    }
    if(Object.prototype.hasOwnProperty.call(prefs,'mimamao_tavern_font_weight_v1')){
        let cfg;try{cfg=JSON.parse(prefs.mimamao_tavern_font_weight_v1)}catch(_){throw Error('备份字重设置 JSON 损坏，未修改任何资料');}
        if(cfg?.version!==1||!['ui','story'].every(k=>cfg[k]&&typeof cfg[k].enabled==='boolean'&&typeof cfg[k].synthesis==='boolean'&&Number.isFinite(cfg[k].value)&&cfg[k].value>=1&&cfg[k].value<=1000))
            throw Error('备份字重设置不合法，未修改任何资料');
    }
    if(Object.prototype.hasOwnProperty.call(prefs,'mimamao_tavern_font_subsets_v1')){
        let cfg;try{cfg=JSON.parse(prefs.mimamao_tavern_font_subsets_v1)}catch(_){throw Error('备份补字设置 JSON 损坏，未修改任何资料');}
        if(cfg?.version!==1||!['ui','story'].every(k=>cfg[k]===null||(cfg[k]&&typeof cfg[k].family==='string'&&Array.isArray(cfg[k].ids)&&cfg[k].ids.length<=32&&cfg[k].ids.every(id=>typeof id==='string'&&id.length<150)&&new Set(cfg[k].ids).size===cfg[k].ids.length)))
            throw Error('备份补字设置不合法，未修改任何资料');
    }
}
function restorePortableLocalPrefs(prefs={}){
    if(!Object.prototype.hasOwnProperty.call(prefs,MIMA_DISPLAY_DENSITY_KEY)&&Object.prototype.hasOwnProperty.call(prefs,MIMA_UI_DENSITY_KEY)){const legacy=Number(prefs[MIMA_UI_DENSITY_KEY]);if([70,80,90,100,110].includes(legacy))prefs={...prefs,[MIMA_DISPLAY_DENSITY_KEY]:String(legacy/.8)};}
    for(const key of FULL_SETTINGS_KEYS){
        if(key===ASSISTANT_BACKUP_KEY)continue;
        if(Object.prototype.hasOwnProperty.call(prefs,key)){
            if(key===MIMA_DEFAULT_TITLE_KEY&&!prefs[key])localStorage.removeItem(key);
            else localStorage.setItem(key,String(prefs[key]??''));
        }
    }
}
async function buildFullSettingsBackup({includeApiKey=false,includeFonts=true}={}){
    const library=await MimaStandalone.exportLibrary();
    const api={...MimaStandalone.getApiConfig()};
    if(!includeApiKey){
        api.apiKey='';
        // User-supplied header names are arbitrary and may carry credentials.
        // Do not leak Authorization, X-API-Key, Cookie or custom bearer headers.
        api.extraHeaders='';
    }
    const fonts=includeFonts&&MimaFontManager.exportPortable?await MimaFontManager.exportPortable():[];
    const atelier=await MimaAtelierCore.exportRecords();
    const wallpapers=await MimaChatWallpaper.exportRecords();
    const personalSounds=await MimaInteraction.exportSounds();
    const localPrefs=collectPortableLocalPrefs(),assistant=await MimaAssistantStudio.exportPortableState(),writingWorkspace=await MimaWritingWorkspace.exportRecords();
    if(assistant!==null)localPrefs[ASSISTANT_BACKUP_KEY]=assistant;
    return {
        format:FULL_SETTINGS_FORMAT,
        version:FULL_SETTINGS_VERSION,
        exportedAt:new Date().toISOString(),
        warning:includeApiKey?'此文件包含 API Key（接口密钥），请勿公开分享。':'此文件未包含 API Key（接口密钥）。',
        data:{library,atelier,wallpapers,personalSounds,writingWorkspace,api,localPrefs,fonts,selectedFonts:{ui:MimaFontManager.getSelected('ui'),story:MimaFontManager.getSelected('story')}}
    };
}
function assertSettingsFontInventory(inventory){
    const broken=Object.entries(inventory?.defects||{}).filter(([,rows])=>Array.isArray(rows)&&rows.length);
    if(broken.length)throw Error('字体库存在未索引、孤立或缺失的原件（'+broken.map(([key,rows])=>key+':'+rows.length).join('，')+'），已阻止不完整的设置备份。请先到外观页查看只读检查结果');
}
async function snapshotHash(source){
    if(source instanceof Blob){
        const sha=window.MimaSHA256.create();
        const block=192*1024;
        for(let off=0;off<source.size;off+=block)sha.update(new Uint8Array(await source.slice(off,off+block).arrayBuffer()));
        return sha.hex();
    }
    const raw=await crypto.subtle.digest('SHA-256',source);
    return Array.from(new Uint8Array(raw),b=>b.toString(16).padStart(2,'0')).join('');
}
async function withSettingsSnapshotOwner(work){
    if(navigator.locks?.request)return navigator.locks.request('mima-settings-snapshot-write',{mode:'exclusive',ifAvailable:true},lock=>{
        if(!lock)throw Error('另一个标签正在保存本机快照');return work();
    });
    return work(); // Atomic IDB stage ownership also protects browsers without Web Locks.
}
async function saveFullSettingsSnapshot(){
    try{
        const includeApiKey=!!qs('backup-api-key')?.checked;
        const includeFonts=qs('backup-fonts')?.checked!==false;
        const backup=await buildFullSettingsBackup({includeApiKey,includeFonts:false});
        const inventory=includeFonts?await MimaFontManager.listBackupInventory():null;
        if(inventory)assertSettingsFontInventory(inventory);
        await withSettingsSnapshotOwner(async()=>{
            const token=await MimaLocalStore.beginSettingsSnapshotV2(inventory?.records.length||0);
            let saved=false;
            try{
                for(const meta of inventory?.records||[]){
                    const source=await MimaFontManager.openBackupSource(meta.id);
                    try{
                        if(source.size!==meta.size)throw Error('快照字体长度已变化：'+meta.id);
                        const blob=source.snapshotBlob();
                        const sha256=await snapshotHash(blob); // ONE font at a time, not whole library
                        await MimaLocalStore.stageSettingsSnapshotFontV2(token,{...meta,size:blob.size,sha256},blob);
                        await source.confirm();
                    }finally{source.close();}
                }
                if(inventory)await MimaFontManager.assertBackupInventory(inventory);
                await MimaLocalStore.completeSettingsSnapshotV2(token,backup);saved=true;
            }finally{
                if(!saved){try{await MimaLocalStore.discardFailedSettingsSnapshotV2(token);}catch(error){
                    console.error('本机快照保存失败后暂存回收未完成',error);
                    throw Error('快照保存失败且暂存无法安全回收：'+error.message+'。请关闭其他标签后使用“清理失败快照”；原快照保留');
                }}
            }
            try{while(await MimaLocalStore.pruneOldSettingsSnapshotsV2()){} }catch(e){console.warn('新快照已提交；旧快照延后清理',e)}
        });
        const el=qs('data-backup-status');if(el)el.textContent=`✅ 本机设置与独立字体原件快照已保存 · ${new Date().toLocaleString('zh-CN')}。清除网站数据仍会删除本机快照。`;
        toast('设置及字体快照已单独保存；仍需导出设备外备份');
    }catch(e){const el=qs('data-backup-status');if(el)el.textContent=`❌ 保存失败：${e.message}`;toast(`保存失败：${e.message}`)}
}
async function cleanupSettingsSnapshotStaging(){
    if(!confirm('确认所有其他咪嘛馆标签页已关闭、没有正在保存快照？只清理未完成快照的临时字体副本，不删除已保存快照和原数据。'))return;
    try{const result=await withSettingsSnapshotOwner(()=>MimaLocalStore.discardFailedSettingsSnapshotV2());toast(result?'未完成快照的暂存已清理':'没有未完成的快照暂存');}
    catch(e){toast('清理失败：'+e.message)}
}
async function cleanupSettingsJsonTemp(){try{toast(await MimaSettingsJsonStream.cleanup());}catch(e){toast('临时 JSON 清理失败：'+e.message)}}
async function resumeSettingsJsonTemp(){try{toast(await MimaSettingsJsonStream.resume());}catch(e){toast('重新打开临时 JSON 失败：'+e.message)}}
async function exportFullSettingsBackup(){
    const includeApiKey=!!qs('backup-api-key')?.checked;
    const includeFonts=qs('backup-fonts')?.checked!==false;
    if(includeApiKey&&!confirm('这份备份会包含 API Key（接口密钥）。请只保存在你自己的设备，不要上传到公开仓库或发给别人。继续导出吗？'))return;
    try{
        // File-picker permission must be acquired during the original click;
        // the writer then collects metadata and streams one font at a time.
        const name=`mimatavern-settings-${new Date().toISOString().slice(0,10)}.json`;
        const mode=await MimaSettingsJsonStream.write({name,onProgress:message=>{const el=qs('data-backup-status');if(el)el.textContent=message;},loadData:async()=>{
            const base=await buildFullSettingsBackup({includeApiKey,includeFonts:false});
            return {data:base.data,warning:base.warning};
        },includeFonts});
        toast(mode==='opfs'?'设置 JSON 已准备；请点击弹出的“保存到文件”完成设备外备份':mode==='compat_pending'?'兼容 JSON 尚未保存，请从文件保存面板重试':mode==='compat'?'兼容 JSON 已请求下载或分享，请确认设备上存在文件；小手机和兼容库需独立备份':'设置 JSON 写入完毕；小手机和兼容独立库需另外备份');
    }catch(e){toast(`设置 JSON 导出失败：${e.message}`)}
}
function chooseFullSettingsImport(){const input=qs('full-settings-file-input');input.value='';input.click()}
async function applyFullSettingsBackup(raw,{fromSnapshot=false,templatePolicy='replace',portableFontSource=null}={}){
    if(!raw||raw.format!==FULL_SETTINGS_FORMAT||Number(raw.version)>FULL_SETTINGS_VERSION)throw new Error('不是受支持的咪嘛馆完整设置备份');
    const src=raw.data;
    if(!src||typeof src!=='object'||!src.library)throw new Error('备份里缺少剧情资料 library（资料库）');
    // Before changing fonts, preferences or API keys, verify the entire canonical data shape.
    MimaStandalone.validateLibrary(src.library);
    if(src.localPrefs!==undefined&&(!src.localPrefs||typeof src.localPrefs!=='object'||Array.isArray(src.localPrefs)))throw new Error('localPrefs 结构无效');
    validateFontAppearanceBackupPrefs(src.localPrefs||{});
    const assistantBackup=src.localPrefs?.[ASSISTANT_BACKUP_KEY];
    if(assistantBackup!==undefined)MimaAssistantStudio.validatePortableState(assistantBackup);
    if(src.fonts!==undefined&&!Array.isArray(src.fonts))throw new Error('fonts 结构无效');
    if(src.personalSounds!==undefined)MimaInteraction.validateSounds(src.personalSounds);
    if(src.writingWorkspace!==undefined)MimaWritingWorkspace.validateRecords(src.writingWorkspace);
    // Verify the incoming API snapshot before importing any external assets.
    if(src.api!==undefined)MimaStandalone.validateApiConfigSnapshot(src.api);
    const atelierPlan=src.atelier?await MimaAtelierCore.previewRecordImport(src.atelier):null;
    if(src.wallpapers)await MimaChatWallpaper.previewRecordImport(src.wallpapers);
    // Validate canonical template preservation/merge against the CURRENT DB,
    // and decode/validate every font before any irreversible write.
    if(!MimaStandalone.previewLibraryImport)throw new Error('E_BACKUP_PREFLIGHT_UNAVAILABLE');
    await MimaStandalone.previewLibraryImport(src.library,{templatePolicy});
    const fontPlan=Array.isArray(src.fonts)&&src.fonts.length
      ? await MimaFontManager.planPortableImport(src.fonts) : null;
    if(portableFontSource)await portableFontSource.preflight((index,total)=>{const el=qs('data-backup-status');if(el)el.textContent=`正在校验备份字体 ${index}/${total}；尚未修改资料`;});
    const independentFontRecords=fromSnapshot&&raw.snapshotId&&Array.isArray(raw.snapshotFontRecords)?raw.snapshotFontRecords:null;
    if(independentFontRecords){
        const seen=new Set();
        // Preflight every immutable source before touching canonical or sidecar data.
        for(const row of independentFontRecords){
            if(!row||typeof row.id!=='string'||seen.has(row.id)||!Number.isSafeInteger(row.size)||!(/^[0-9a-f]{64}$/i).test(row.sha256||''))
                throw Error('快照字体清单无效，原数据未改动');
            seen.add(row.id);
            const blob=await MimaLocalStore.loadSettingsSnapshotFontV2(raw.snapshotId,row.id);
            if(blob.size!==row.size||await snapshotHash(blob)!==row.sha256)
                throw Error('快照字体原件或 SHA-256 校验失败：'+row.id);
            // Release each preflight buffer immediately; never accumulate plans.
            await MimaFontManager.planBinaryFontRestore({...row,buffer:blob});
        }
    }
    const previousApiBytes=MimaStandalone.captureApiConfigBytes(),previousPrefs=collectPortableLocalPrefs();
    let fontReceipts=[],atelierReceipt=null,canonicalCommitted=false,restoreWarnings=[];
    const selected={ui:MimaFontManager.getSelected('ui'),story:MimaFontManager.getSelected('story')};
    try{
        // Prepare external assets before the final canonical commit. Font imports only add assets;
        // they must never trigger an empty library write on partial import failure.
        if(fontPlan)fontReceipts.push(await MimaFontManager.commitPortablePlan(fontPlan));
        if(portableFontSource){
            for await(const record of portableFontSource.records()){
                const plan=await MimaFontManager.planPortableImport([record]);
                if(plan.records.length)fontReceipts.push(await MimaFontManager.commitPortablePlan(plan,{deferRefresh:true}));
            }
            if(fontReceipts.length)await MimaFontManager.refreshAfterBinaryRestore();
        }
        if(independentFontRecords){
            for(const row of independentFontRecords){
                const blob=await MimaLocalStore.loadSettingsSnapshotFontV2(raw.snapshotId,row.id);
                if(blob.size!==row.size||await snapshotHash(blob)!==row.sha256)
                    throw Error('恢复期间快照字体原件发生变化：'+row.id);
                const plan=await MimaFontManager.planBinaryFontRestore({...row,buffer:blob});
                if(plan.records.length)fontReceipts.push(await MimaFontManager.commitPortablePlan(plan,{deferRefresh:true}));
            }
            if(fontReceipts.length)await MimaFontManager.refreshAfterBinaryRestore();
        }
        if(src.atelier)atelierReceipt=await MimaAtelierCore.importRecords(src.atelier);
        if(src.wallpapers)await MimaChatWallpaper.importRecords(src.wallpapers);
        if(src.api&&typeof src.api==='object'){
            const incoming={...src.api};
            // A backup without credentials cannot authorize moving an old key/header
            // to a different endpoint. Empty credentials remain empty, even for the
            // same provider; the user must explicitly configure them again.
            incoming.apiKey=typeof incoming.apiKey==='string'?incoming.apiKey:'';
            incoming.extraHeaders=typeof incoming.extraHeaders==='string'?incoming.extraHeaders:'';
            MimaStandalone.replaceApiConfigSnapshot(incoming);
        }
        restorePortableLocalPrefs(src.localPrefs||{});
        if(src.selectedFonts?.ui!==undefined)MimaFontManager.setSelected('ui',src.selectedFonts.ui||'');
        if(src.selectedFonts?.story!==undefined)MimaFontManager.setSelected('story',src.selectedFonts.story||'');
        const restored=await MimaStandalone.importLibrary(src.library,{templatePolicy}); // last; atomic compare-and-swap
        canonicalCommitted=true; // commit boundary: later UI work must never undo or misreport canonical
        restoreWarnings=Array.isArray(restored?.importWarnings)?restored.importWarnings:[];
        if(assistantBackup!==undefined){
            try{await MimaAssistantStudio.restorePortableState(assistantBackup);}
            catch(error){restoreWarnings.push('助手历史恢复未提交：'+error.message);}
        }
        if(src.writingWorkspace!==undefined){try{await MimaWritingWorkspace.importRecords(src.writingWorkspace);}catch(error){restoreWarnings.push('文章与聊天恢复未提交：'+error.message);}}
        // Canonical commit is authoritative; personal sounds are a separate, atomic IDB sidecar.
        if(src.personalSounds!==undefined){try{await MimaInteraction.importSounds(src.personalSounds);}catch(soundError){restoreWarnings.push('个人点击音效未恢复（现有音效保持）：'+soundError.message);}}
    }catch(e){
        if(canonicalCommitted){
            // A post-commit error is NOT a failed DB restore. Keep canonical + font receipt.
            console.error('E_FULL_RESTORE_POST_COMMIT: 资料库已提交，后续非事务步骤失败',e);
            return {canonicalCommitted:true,uiRefreshed:false,warnings:['已提交，后续刷新失败：'+(e?.message||String(e))]};
        }
        let rollbackError=null;
        for(const receipt of fontReceipts.reverse())try{await MimaFontManager.rollbackPortablePlan(receipt);}catch(issue){rollbackError=issue;}
        MimaStandalone.restoreApiConfigBytes(previousApiBytes);
        for(const key of FULL_SETTINGS_KEYS){if(key===ASSISTANT_BACKUP_KEY)continue;if(Object.prototype.hasOwnProperty.call(previousPrefs,key))localStorage.setItem(key,previousPrefs[key]);else localStorage.removeItem(key)}
        MimaFontManager.setSelected('ui',selected.ui||'');MimaFontManager.setSelected('story',selected.story||'');
        applyStoryTypography();applyFontWeightPrefs();applyMimaUiDensity({reload:true});restoreLegacyFont();window.MimaInteraction?.reloadPreferences?.();void window.MimaAssistantStudio?.reloadState?.().catch(error=>console.error('助手记录重新读取失败',error));
        const partialInfo='主资料库尚未提交，工坊素材新增 '+(atelierReceipt?.imported||0)+' 项（原记录保留），可重新导入继续；';
        console.error('[Backup] staged assets recovery receipt',{canonicalCommitted:false,atelierImported:atelierReceipt?.imported||0,atelierAlreadyPresent:atelierPlan?.alreadyPresent||0},e);
        if(rollbackError){const partial=new Error('E_FULL_RESTORE_PARTIAL: '+partialInfo+'字体回滚失败，请保留网站数据：'+rollbackError.message);partial.cause=e;throw partial;}
        throw Error(partialInfo+e.message);
    }
    // Canonical is already durable. Appearance and UI refresh cannot retroactively
    // turn this into a failed import (which would tempt a second destructive restore).
    try{
        applyStoryTypography();applyFontWeightPrefs();applyMimaUiDensity({reload:true});restoreLegacyFont();window.MimaInteraction?.reloadPreferences?.();
        currentSessionId=null;currentSessionData=null;
        await loadAll();
        void window.MimaAssistantStudio?.reloadState?.().catch(error=>console.error('助手记录重新读取失败',error));
        if(currentSessionId)await MimaChatWallpaper.onSession(currentSessionId);
        if(!fromSnapshot)openSettings('data');
    }catch(e){
        console.error('E_FULL_RESTORE_POST_COMMIT: 资料库已提交，界面刷新失败',e);
        return {canonicalCommitted:true,uiRefreshed:false,warnings:[...restoreWarnings,'外观或页面刷新失败：'+(e?.message||String(e))]};
    }
    return {canonicalCommitted:true,uiRefreshed:true,warnings:restoreWarnings};
}
// UI receipt is separate from the canonical library transaction: a sidecar
// failure must be visible, but must never falsely undo an already committed story.
let lastFullSettingsRestoreReceipt=null;
function showFullSettingsRestoreReceipt(result,{fromSnapshot=false}={}){
 const warnings=Array.isArray(result?.warnings)?result.warnings.map(String):[];
 lastFullSettingsRestoreReceipt={uiRefreshed:!!result?.uiRefreshed,warnings,fromSnapshot};
 const summary=!result?.uiRefreshed
   ?'主资料库已恢复，但页面刷新失败；请刷新页面检查，勿重复导入'
   :warnings.length?'主资料库已恢复，但部分设置未恢复；请查看数据备份中的恢复结果'
   :fromSnapshot?'本机设置快照已完整恢复':'剧情与设置已恢复；小手机/兼容库需独立恢复';
 toast(summary);
 if(warnings.length)console.warn('设置恢复存在部分失败：',warnings);
 // Keep the result visible after the short toast disappears. A fresh render
 // also works when the async Data tab was still loading during the import.
 if(!isSettingsOpen()||settingsTab!=='data')openSettings('data');else renderSettings();
}
async function importFullSettingsFile(file){
    if(!file)return;
    if(!confirm('导入完整设置会用备份中的剧情/角色卡/世界书/预设/CSS 数据覆盖当前资料库，并恢复外观与 API 配置。继续吗？'))return;
    try{
        const source=await MimaSettingsJsonImport.prepare(file);
        const raw=source.raw;
        const policy=chooseTemplateRestorePolicy(await MimaStandalone.exportLibrary(),raw?.data?.library);
        if(!policy)return;
        const result=await applyFullSettingsBackup(raw,{templatePolicy:policy,portableFontSource:source.count?source:null});
        showFullSettingsRestoreReceipt(result);
    }catch(e){toast(`完整设置导入失败：${e.message}`)}
}
async function restoreSavedSettingsSnapshot(){
    try{
        const snap=await MimaLocalStore.loadSettingsSnapshot();
        if(!snap)return toast('当前浏览器还没有保存过咪嘛馆设置快照');
        if(!confirm(`恢复本机设置快照？\n保存时间：${snap.savedAt||snap.exportedAt||'未知'}\n\n这会覆盖当前剧情资料库。`))return;
        const policy=chooseTemplateRestorePolicy(await MimaStandalone.exportLibrary(),snap?.data?.library);if(!policy)return;
        const result=await applyFullSettingsBackup(snap,{fromSnapshot:true,templatePolicy:policy});
        showFullSettingsRestoreReceipt(result,{fromSnapshot:true});
    }catch(e){toast(`恢复快照失败：${e.message}`)}
}
function renderPresetRecovery(){
    const card=qs('preset-recovery-card');
    if(!card)return;
    const affected=presets.filter(row=>MimaLocalStore.readPresetStoryPlacement(row)===null);
    card.hidden=!affected.length;
    if(!affected.length){card.replaceChildren();return;}
    card.innerHTML=`<div class="row-title">旧预设位置修复</div>
    <p class="row-sub">这些旧预设的位置无效，正常备份会暂停。可先导出原生资料救援文件，保全剧情、记忆、预设和原始位置。救援文件仅供取回原始资料，不能直接导入。逐项修正后即可重新导出正常备份。</p>
    <div class="toolbar"><button type="button" class="primary-btn" data-preset-recovery-export>导出原始救援文件</button></div>
    <div data-preset-recovery-list></div>`;
    const download=card.querySelector('[data-preset-recovery-export]');
    download.onclick=async()=>{
        download.disabled=true;
        try{
            const snapshot=await MimaLocalStore.exportPresetRecovery();
            const mode=await downloadText('mimatavern-preset-recovery.json',JSON.stringify(snapshot,null,2),'application/json;charset=utf-8');
            if(mode==='download_requested')toast('已请求下载原始救援文件，请在下载中确认。');
        }catch(error){toast('救援文件未导出：'+error.message);}
        finally{download.disabled=false;}
    };
    const list=card.querySelector('[data-preset-recovery-list]');
    for(const preset of affected){
        const row=document.createElement('div');
        row.className='preset-row';
        row.innerHTML='<div class="row-main"><div class="row-title"></div></div><button type="button" class="ghost-btn">修正位置</button>';
        row.querySelector('.row-title').textContent=preset.name;
        const button=row.querySelector('button');
        button.onclick=async()=>{
            const owner=editorState;
            button.disabled=true;
            try{
                const result=await fetchStory('/presets/'+encodeURIComponent(preset.id)+'/repair-placement');
                if(!row.isConnected||settingsTab!=='data'||!isSettingsOpen()||editorState!==owner)return;
                if(!result.success)throw Error(result.msg||'最新预设读取失败');
                const latest=result.data?.preset,index=presets.findIndex(item=>item.id===preset.id);
                if(index>=0){if(latest)presets[index]=latest;else presets.splice(index,1);}
                if(latest&&MimaLocalStore.readPresetStoryPlacement(latest)===null)openPresetEditor(preset.id,{repairPlacementOnly:true,repairToken:result.data.expectedToken});
                else{renderPresetRecovery();toast(latest?'这条预设的位置已修正。':'这条预设已不存在。');}
            }catch(error){toast('预设未打开：'+error.message);}
            finally{button.disabled=false;}
        };
        list.appendChild(row);
    }
}
async function renderDataTab(box,renderEpoch=++settingsRenderEpoch){
    let snap=null;try{snap=await MimaLocalStore.loadSettingsSnapshotSummary()}catch(error){console.warn('本机快照概览读取失败',error)}
    if(!settingsRenderIsCurrent('data',renderEpoch,box))return;
    const cfg=MimaStandalone.getApiConfig();
    const receipt=lastFullSettingsRestoreReceipt;
    const backupRestoreResult=receipt?`<div class="data-backup-card" role="${receipt.warnings.length||!receipt.uiRefreshed?'alert':'status'}" style="white-space:pre-wrap"><strong>${receipt.warnings.length||!receipt.uiRefreshed?'⚠️ 本次恢复：部分完成':'✅ 本次恢复：完成'}</strong><div class="row-sub">${!receipt.uiRefreshed?'主资料库已提交，但页面刷新失败；请检查后手动刷新，不要重复导入。':receipt.warnings.length?'主资料库已经恢复，但下列设置未能全部恢复：':'主资料库和本次设置均已恢复。'}</div>${receipt.warnings.map(item=>`<div class="row-sub">• ${escapeHtml(String(item).slice(0,650))}</div>`).join('')}</div>`:'';
    box.innerHTML=`<section class="settings-section"><h3><img src="./assets/mima-gothic-backup.png" class="mima-gothic-ui-icon" alt="" aria-hidden="true" draggable="false"> Data Backup（数据备份）</h3><p class="helper">这里备份的不只是剧情，还包括角色卡、世界书、预设、正则包、CSS Preset（CSS 预设）、API（接口）参数、温度/流式设置、字体选择；可选把本地字体文件也一起装进备份。普通“刷新 / 强制刷新”不会删除这些数据，但 Safari 的“清除历史记录与网站数据”或删除网站数据会清掉 IndexedDB（本地数据库）和 localStorage（本地存储），所以真正保险的是导出 JSON（数据文件）到“文件”App。</p>
    <div id="preset-recovery-card" class="data-backup-card" hidden></div>
    ${window.MimaTavernBackup?.markup?.()||''}${window.MimaCloudBackupUI?.markup?.()||''}<div class="data-backup-card"><div class="row-title">本机设置快照</div><div class="row-sub">${snap?`最近保存：${escapeHtml(snap.savedAt||snap.exportedAt||'已保存')}`:'尚未保存本机快照'}</div><div class="toolbar"><button class="primary-btn" onclick="saveFullSettingsSnapshot()">保存咪嘛馆设置数据</button><button class="ghost-btn" onclick="restoreSavedSettingsSnapshot()">恢复本机快照</button><button class="ghost-btn" onclick="cleanupSettingsSnapshotStaging()">清理失败快照暂存</button></div><div class="row-sub">新版快照将字体原件独立保存。它仍位于本网站数据库，不能替代设备外备份。</div></div>
    <div class="data-backup-card"><div class="row-title">剧情与设置备份（不含小手机）</div><div class="row-sub"><strong>重要：这不是整馆迁移。</strong>只包含原生剧情、资源、工坊、壁纸及可选字体／接口设置；不包含小手机独立数据库或外部角色卡剧情库。清除网站数据或换设备前，还必须分别在小手机备份页、角色卡解析页导出各自存档。尚不支持多库一键原子恢复。</div><label class="check-row"><input id="backup-fonts" type="checkbox" checked> 把本地字体文件也加入备份（文件可能变大）</label><label class="check-row"><input id="backup-api-key" type="checkbox"> 把 API Key（接口密钥）加入导出/快照 <strong>（敏感）</strong></label><div class="toolbar"><button class="primary-btn" onclick="exportFullSettingsBackup()">⇩ 导出剧情与设置</button><button class="ghost-btn" onclick="chooseFullSettingsImport()">⇧ 恢复剧情与设置</button><button class="ghost-btn" onclick="resumeSettingsJsonTemp()">继续保存临时 JSON</button><button class="ghost-btn" onclick="cleanupSettingsJsonTemp()">清理导出临时文件</button></div><div class="row-sub">当前 API（接口）：${cfg.apiBase?escapeHtml(cfg.apiBase):'未配置'} · Model（模型）：${cfg.model?escapeHtml(cfg.model):'未选择'}</div></div>
    <div id="data-backup-status" class="api-status">${snap?'✅ 当前浏览器已有本机快照。':'建议先保存一次本机快照，再导出一份文件备份。'}</div>${backupRestoreResult}</section>
    <section class="settings-section"><h3><span class="mima-oss-icon mima-oss-icon--broom" aria-hidden="true"></span> Cache（缓存）说明</h3><p class="helper"><strong>只想让 GitHub Pages 加载新代码时，不需要先清除网站数据。</strong>本版已经给 CSS / JS 资源加入版本号 <code>?v=1.1.0</code>，部署后浏览器会把它们当成新资源重新拉取。若仍显示旧页面，先关闭该标签页再重新打开，或做一次强制刷新；不要直接使用会删除网站数据的清理方式，除非你已经导出了完整设置备份。</p></section>`;
    renderPresetRecovery();
    window.MimaNativePolish?.content(box);
    if(window.MimaTavernBackup)void MimaTavernBackup.mount().catch(error=>console.error('迁移收据读取失败',error)).finally(()=>window.MimaNativePolish?.content(box));
    if(window.MimaCloudBackupUI)void MimaCloudBackupUI.mount().catch(()=>{const n=document.getElementById('mima-cloud-status');if(n)n.textContent='云端设置加载失败。当前本地备份不受影响。';}).finally(()=>window.MimaNativePolish?.content(box));
}

function appearancePersonalSoundRows(){
 const names={normal:'普通按钮',send:'发送 / 继续 / 推进',menu:'菜单 / 设置'};
 const info=window.MimaInteraction?.getSoundInfo?.()||{};
 return Object.entries(names).map(([kind,label])=>{
  const rec=info[kind]||{custom:false};
  return `<div class="mima-personal-sound-row"><div class="mima-personal-sound-name"><strong>${label}</strong><small>${rec.custom?'已导入 · '+escapeHtml(rec.name):'当前使用主题自带声音（未单独覆盖）'}</small></div><div class="mima-personal-sound-actions"><button type="button" class="ghost-btn" onclick="chooseMimaFeedbackSound('${kind}')">导入</button><button type="button" class="ghost-btn" data-mima-no-interaction="" onclick="previewMimaFeedbackSound('${kind}',this)">试听</button>${rec.custom?`<button type="button" class="ghost-btn" onclick="resetMimaFeedbackSound('${kind}',this)">恢复主题声音</button>`:''}</div></div>`;
 }).join('');
}
function updateAppearanceSoundRows(){const box=qs('mima-personal-sound-rows');if(box)box.innerHTML=appearancePersonalSoundRows();}
let mimaPersonalSoundTarget='normal';
function chooseMimaFeedbackSound(kind){
 if(!['normal','send','menu'].includes(kind))return;
 const input=qs('mima-feedback-sound-file');if(!input){toast('音效导入入口未加载，请刷新页面');return;}
 mimaPersonalSoundTarget=kind;input.value='';input.click();
}
async function importMimaFeedbackSound(file){if(!file)return;const kind=mimaPersonalSoundTarget;
 try{await MimaInteraction.setSound(kind,file);updateAppearanceSoundRows();toast('自定义音效已保存，可立即试听');}
 catch(error){console.error('[Appearance] personal sound import rejected',error);toast('音效未保存：'+error.message);}
}
function previewMimaFeedbackSound(kind,button){
 if(!MimaInteraction.getPreferences().soundEnabled){toast('点击音效已关闭，请先打开音效开关再试听');return;}
 MimaInteraction.demoCurrent(kind,button);
}
async function resetMimaFeedbackSound(kind,button){
 if(button)button.disabled=true;
 try{await MimaInteraction.clearSound(kind);updateAppearanceSoundRows();toast('已恢复该类别的主题声音');}
 catch(error){if(button)button.disabled=false;toast('恢复主题声音失败：'+error.message);}
}
function previewMimaBuiltinSound(){
 const selected=qs('mima-builtin-sound-style')?.value||'classic';
 if(!window.MimaInteraction?.previewBuiltInSound?.(selected,'normal'))toast('点击音效已关闭，请先打开音效开关并调高音量');
}
function nativeAppearancePreferencesHtml(){
 const p=window.MimaInteraction?.getPreferences?.()||{inputAccentMode:'theme',inputAccentColor:'#9a6f85',scrollEdgeEnabled:true};
 return `<section class="settings-section mima-appearance-display"><h3>输入与滚动</h3>
 <div class="mima-native-input-prefs"><label>输入重点色<select id="mima-input-accent-mode" class="field" onchange="setMimaFeedbackPreference('inputAccentMode',this.value,this)">
 ${[['theme','跟随主题'],['browser','浏览器默认'],['custom','自定义']].map(([id,label])=>`<option value="${id}" ${p.inputAccentMode===id?'selected':''}>${label}</option>`).join('')}
 </select></label><label id="mima-input-accent-custom" ${p.inputAccentMode==='custom'?'':'hidden'}>自定义输入色
 <input id="mima-input-accent-color" type="color" value="${p.inputAccentColor}" onchange="setMimaFeedbackPreference('inputAccentColor',this.value,this)"></label></div>
 <p class="row-sub">用于光标和文本选区。主题显式指定的颜色仍可生效。</p>
 <label class="check-row"><input id="mima-scroll-edge-enabled" type="checkbox" ${p.scrollEdgeEnabled?'checked':''} onchange="setMimaFeedbackPreference('scrollEdgeEnabled',this.checked,this)"> 滚动边缘柔化</label>
 <p class="row-sub">有更多内容时，靠近滚动边缘的文字轻微淡出。</p></section>`;
}
function appearanceFeedbackHtml(){
 const p=window.MimaInteraction?.getPreferences?.()||{motionEnabled:true,soundEnabled:true,particleEnabled:true,transitionsEnabled:true,animation:'theme',volume:100,screenTouchEnabled:true,soundStyle:'classic'};
 const checked=x=>x?'checked':'';
 const anims=[['theme','跟随当前主题','由当前主题决定反馈风格'],['jelly','果冻回弹','横纵软弹，像捏了一下果冻'],['press','柔软下陷','轻轻按下，再自然复位'],['glow','魔法光晕','一圈细腻微光向外扩散'],['ripple','水波扩散','双层涟漪缓缓散开'],['float','轻羽上浮','像小羽毛一样向上飘散'],['orbit','星轨旋绕','双环旋转，中心闪现一点星光'],['twinkle','水晶轻闪','一颗小星光闪烁后消散'],['heartbeat','心动轻跳','轻轻连续跳动两下'],['none','不播放按钮动画','关闭按钮动画，其他设置不变']];
 return `<section class="settings-section mima-feedback-settings mima-motion-settings" id="mima-motion-settings"><h3><span class="mima-oss-icon mima-oss-icon--star" aria-hidden="true"></span> 按钮动画</h3><p class="helper">立即生效并自动保存。选择风格、粒子和过渡效果，不会修改剧情或主题文件。</p>
 <div class="mima-feedback-setting-row"><div><strong>动画状态</strong><small>关闭后停止按钮动画、粒子和弹窗过渡；音效可以独立播放</small></div><label class="mima-feedback-switch"><input type="checkbox" ${checked(p.motionEnabled)} aria-label="开启按钮动画" onchange="setMimaFeedbackPreference('motionEnabled',this.checked,this)"><span>${p.motionEnabled?'开启':'关闭'}</span></label></div>
 <div class="mima-motion-choice"><label class="form-label" for="mima-feedback-animation">当前样式：<strong id="mima-current-animation-label">${anims.find(x=>x[0]===p.animation)?.[1]||'跟随当前主题'}</strong></label><select class="field" id="mima-feedback-animation" onchange="setMimaFeedbackPreference('animation',this.value,this)">${anims.map(([value,label])=>`<option value="${value}" ${p.animation===value?'selected':''}>${label}</option>`).join('')}</select><p class="mima-motion-style-description" id="mima-current-animation-description">${anims.find(x=>x[0]===p.animation)?.[2]||anims[0][2]}</p><button class="ghost-btn mima-motion-demo" type="button" onclick="demoMimaFeedbackAnimation(this,event)"><span class="mima-oss-icon mima-oss-icon--star" aria-hidden="true"></span> 点击试看动画</button></div>
 <label class="check-row"><input type="checkbox" ${checked(p.particleEnabled)} onchange="setMimaFeedbackPreference('particleEnabled',this.checked,this)"> 显示星星、花瓣等点击粒子</label>
 <label class="check-row"><input type="checkbox" ${checked(p.screenTouchEnabled!==false)} onchange="setMimaFeedbackPreference('screenTouchEnabled',this.checked,this)"> 屏幕轻触光纹（含空白处轻点与长按光晕，不影响滑动、复制和原生菜单）</label>
 <label class="check-row"><input type="checkbox" ${checked(p.transitionsEnabled)} onchange="setMimaFeedbackPreference('transitionsEnabled',this.checked,this)"> 菜单和弹窗淡入过渡</label>
 <p class="helper">动画受系统「减少动态效果」偏好约束。主题工坊还可以单独调整主题内的动画素材。</p></section>
 <section class="settings-section mima-feedback-settings mima-sound-settings"><h3><span class="mima-oss-icon mima-oss-icon--sound" aria-hidden="true"></span> 点击声音</h3><div class="mima-feedback-setting-row"><div><strong>点击音效</strong><small>关闭后只静音，按钮动画照常运行</small></div><label class="mima-feedback-switch"><input type="checkbox" ${checked(p.soundEnabled)} aria-label="开启点击音效" onchange="setMimaFeedbackPreference('soundEnabled',this.checked,this)"><span>${p.soundEnabled?'开启':'关闭'}</span></label></div>
 <div class="mima-feedback-slider"><label for="mima-feedback-volume">音效音量 <output id="mima-feedback-volume-value">${p.volume}%</output></label><input id="mima-feedback-volume" type="range" min="0" max="100" step="5" value="${p.volume}" oninput="document.getElementById('mima-feedback-volume-value').textContent=this.value+'%'" onchange="setMimaFeedbackPreference('volume',Number(this.value),this)"><small>100% 为主题原始音量，不会额外放大。</small></div>
 <div class="mima-sound-style-choice"><label class="form-label" for="mima-builtin-sound-style">内置音效音色</label><select class="field" id="mima-builtin-sound-style" onchange="setMimaFeedbackPreference('soundStyle',this.value,this)">${[['classic','原版轻铃'],['glass','玻璃糖'],['soft','绵软轻音'],['wood','木珠轻叩'],['bubble','泡泡三连'],['chime','晶莹风铃'],['pixel','复古电子']].map(([id,label])=>`<option value="${id}" ${p.soundStyle===id?'selected':''}>${label}</option>`).join('')}</select><button type="button" class="ghost-btn" data-mima-no-interaction="" onclick="previewMimaBuiltinSound()">试听内置音效</button><small>内置音色只作用于尚未设置主题音频或个人音频的按钮；已经导入的音效优先保留，不会被覆盖。</small></div>
 <div class="mima-feedback-audio-head"><strong><span class="mima-oss-icon mima-oss-icon--music" aria-hidden="true"></span> 自定义点击音效</strong><small>导入后立即使用，只影响本机；不替换当前 CSS。每个文件最多 4MB。</small></div><div id="mima-personal-sound-rows">${appearancePersonalSoundRows()}</div>
 <button class="ghost-btn" type="button" onclick="MimaThemeAtelier.open()"><span class="mima-oss-icon mima-oss-icon--palette" aria-hidden="true"></span> 打开主题工坊配置音效</button></section>`;
}
function demoMimaFeedbackAnimation(button,event){
 const prefs=window.MimaInteraction?.getPreferences?.();
 if(!prefs?.motionEnabled||prefs.animation==='none')return toast('按钮动画已关闭，开启后即可试听效果');
 // A trusted click was already animated by MimaInteraction's document capture; do not double-run it.
 if(event?.isTrusted)return;
 window.MimaInteraction.demo({...window.MimaInteraction.get(),soundEnabled:false},'normal',button);
}
function setMimaFeedbackPreference(key,value,control){
 try{
  if(!window.MimaInteraction?.setPreference)throw Error('交互引擎尚未加载，请刷新页面');
  window.MimaInteraction.setPreference(key,value);
  if(key==='inputAccentMode'){const picker=qs('mima-input-accent-custom');if(picker)picker.hidden=value!=='custom';}
  if(key==='animation'){const label=qs('mima-current-animation-label');if(label)label.textContent=control?.selectedOptions?.[0]?.textContent||value;const detail=qs('mima-current-animation-description');if(detail){const descriptions={theme:'由当前主题决定反馈风格',jelly:'横纵软弹，像捏了一下果冻',press:'轻轻按下，再自然复位',glow:'一圈细腻微光向外扩散',ripple:'双层涟漪缓缓散开',float:'像小羽毛一样向上飘散',orbit:'双环旋转，中心闪现一点星光',twinkle:'一颗小星光闪烁后消散',heartbeat:'轻轻连续跳动两下',none:'关闭按钮动画，其他设置不变'};detail.textContent=descriptions[value]||descriptions.theme;}}
  if(control?.type==='checkbox'){
   const label=control.closest('.mima-feedback-switch')?.querySelector('span');if(label)label.textContent=control.checked?'开启':'关闭';
  }
 }catch(error){
  console.error('[Appearance] preference not saved',error);
  const old=window.MimaInteraction?.getPreferences?.()?.[key];
  if(control){if(control.type==='checkbox')control.checked=!!old;else control.value=String(old??'');}
  const output=qs('mima-feedback-volume-value');if(output&&key==='volume')output.textContent=String(old??100)+'%';
  toast('交互设置未保存：'+(error?.message||String(error)),'error');
 }
}
// Both initial appearance rendering and background v1 sync share one safe
// option/row builder. Font IDs are data, never executable inline handlers.
// Weight preferences have their own versioned storage, independent of the
// five existing story-typography values and font family selections.
const FONT_WEIGHT_KEY='mimamao_tavern_font_weight_v1';
const fontWeightKnownAxes=new Map();
const FONT_WEIGHT_DEFAULT={version:1,ui:{enabled:false,value:400,synthesis:true},story:{enabled:false,value:400,synthesis:true}};
function fontWeightPrefs(){
 const raw=localStorage.getItem(FONT_WEIGHT_KEY);if(!raw)return structuredClone(FONT_WEIGHT_DEFAULT);
 const cfg=JSON.parse(raw);
 if(cfg?.version!==1||!['ui','story'].every(k=>cfg[k]&&typeof cfg[k].enabled==='boolean'&&
    typeof cfg[k].synthesis==='boolean'&&Number.isFinite(cfg[k].value)&&cfg[k].value>=1&&cfg[k].value<=1000))
    throw Error('字重偏好格式无效，未修改原保存值');
 return cfg;
}
function fontWeightSafe(){try{return fontWeightPrefs()}catch(e){console.warn('字重偏好无法读取，已保留原始值',e);return structuredClone(FONT_WEIGHT_DEFAULT);}}
function applyFontWeightPrefs(){
 const cfg=fontWeightSafe(),root=document.documentElement;
 for(const k of ['ui','story']){
  const flag='mima'+(k==='ui'?'Ui':'Story')+'Weight',enabled=cfg[k].enabled?'on':'off';
  if(root.dataset[flag]!==enabled)root.dataset[flag]=enabled;
  const weight='--mima-'+k+'-weight',weightValue=cfg[k].enabled?String(cfg[k].value):'inherit';
  const synthesis='--mima-'+k+'-synthesis',synthesisValue=cfg[k].synthesis?'auto':'none';
  if(root.style.getPropertyValue(weight)!==weightValue||root.style.getPropertyPriority(weight))root.style.setProperty(weight,weightValue);
  if(root.style.getPropertyValue(synthesis)!==synthesisValue||root.style.getPropertyPriority(synthesis))root.style.setProperty(synthesis,synthesisValue);
 }
}
function fontWeightControlsHtml(kind){
 const c=fontWeightSafe()[kind],name=kind==='ui'?'界面':'剧情正文';
 return `<fieldset class="mima-weight-control"><legend>${name}字重</legend><label class="check-row"><input type="checkbox" ${c.enabled?'checked':''} onchange="updateFontWeightPref('${kind}','enabled',this.checked)"> 自定义字重（关闭则跟随原样 CSS）</label><div class="mima-weight-fields" ${c.enabled?'':'hidden'}><label class="form-label">字重档位</label><select class="field" onchange="updateFontWeightPref('${kind}','value',Number(this.value))" id="font-weight-${kind}-select">${[300,400,500,600,700,800,900].map(n=>`<option value="${n}" ${n===c.value?'selected':''}>${n} · ${{300:'轻',400:'标准',500:'中',600:'半粗',700:'加粗',800:'特粗',900:'黑体'}[n]}</option>`).join('')}</select><label class="form-label">可变字体细调（检查字重范围后使用）</label><input class="field" type="number" inputmode="numeric" id="font-weight-${kind}-value" min="1" max="1000" step="1" value="${c.value}" onchange="updateFontWeightPref('${kind}','value',Number(this.value))"><button class="ghost-btn" type="button" onclick="checkFontWeightSupport('${kind}')">检查真实字重／可变轴</button><label class="check-row"><input type="checkbox" ${c.synthesis?'checked':''} onchange="updateFontWeightPref('${kind}','synthesis',this.checked)"> 允许浏览器模拟加粗</label></div><div class="row-sub" id="font-weight-${kind}-hint">静态 TTF/OTF 只有文件自带的字重，可选择模拟加粗；精确细调适用于有 wght 轴的可变字体。</div></fieldset>`;
}
function updateFontWeightPref(kind,field,value){
 if(!['ui','story'].includes(kind)||!['enabled','value','synthesis'].includes(field))return;
 try{
  const cfg=fontWeightPrefs();
  if(field==='value'){
   if(!Number.isFinite(value)||value<1||value>1000)throw Error('字重必须在 1–1000 之间');
   const known=fontWeightKnownAxes.get(kind);if(known?.id===selectedLocalFontRecord(kind)?.id&&known.axis&&
       (value<known.axis.min||value>known.axis.max))throw Error('该可变字体支持 '+known.axis.min+'–'+known.axis.max+'，请在真实轴范围内调整');
   cfg[kind].value=value;
  }else cfg[kind][field]=!!value;
  localStorage.setItem(FONT_WEIGHT_KEY,JSON.stringify(cfg));applyFontWeightPrefs();
  const fields=qs('font-weight-'+kind+'-select')?.closest('.mima-weight-fields');if(fields)fields.hidden=!cfg[kind].enabled;
  const select=qs('font-weight-'+kind+'-select');if(select)select.value=String(cfg[kind].value);
  const number=qs('font-weight-'+kind+'-value');if(number)number.value=String(cfg[kind].value);
  updateFontApplicationStatus();
 }catch(e){toast('字重没有保存，原设置保留：'+(e?.message||e));if(settingsTab==='appearance')void renderAppearanceTab(qs('settings-content'));}
}
function selectedLocalFontRecord(kind){
 const family=MimaFontManager.getSelected(kind);
 return fontRecords.filter(m=>m.family===family).sort((a,b)=>String(a.createdAt||'').localeCompare(String(b.createdAt||''))||String(a.id).localeCompare(String(b.id))).at(-1)||null;
}
async function checkFontWeightSupport(kind){
 const family=MimaFontManager.getSelected(kind),item=selectedLocalFontRecord(kind),out=qs('font-weight-'+kind+'-hint');
 if(!out)return;
 if(!item){out.textContent='链接字体需要检查 CSS 作者提供的权重声明；不能把单个文件当成全部字重。';return;}
 out.textContent='正在只读检查原始字重表…';
 try{const p=await MimaFontManager.inspectFont(item.id);
  out.textContent=p.axis?`真实可变 wght 轴：${p.axis.min}–${p.axis.max}（默认 ${p.axis.default}）。可以在上方输入范围内任意整数。`:
    p.weight?`静态字体原生字重：${p.weight}。选用其它档位可能由浏览器匹配或模拟，不能保证原生加粗。`:'该格式无法可靠识别字重；不宣称有真实粗体。';
  fontWeightKnownAxes.set(kind,{family,id:item.id,axis:p.axis||null});
  const number=qs('font-weight-'+kind+'-value');if(number&&p.axis){number.min=String(p.axis.min);number.max=String(p.axis.max);}
 }catch(e){out.textContent='字重检查失败，原设置不变：'+(e?.message||e);}
}
async function mimaCheckFontCoverage(id){
 const out=qs('mima-font-coverage-output');if(!out)return;
 out.hidden=false;out.textContent='正在只读检查 cmap 映射，不修改原字体…';
 try{const sentence=qs('mima-font-test-text')?.value||'',p=await MimaFontManager.inspectFont(id,sentence);
  const row=fontRecords.find(f=>f.id===id);
  const lines=[`文件：${row?.name||id} · ${p.kind||'未知格式'}`,p.supported?'已从文件 cmap 读取码位映射；编码覆盖不等于简繁/日中字形形状相同。':'无法可靠分析覆盖范围；预览仍保留。',p.weight?`静态字重 ${p.weight}`:'未确认静态字重',p.axis?`可变 wght: ${p.axis.min}–${p.axis.max}`:'',p.warning||'',...(p.samples||[]).map(x=>`${x.name}：${x.status==='unknown'?'无法确定':`${x.matched}/${x.total} 字符有映射`}${x.missing?'；缺字 '+x.missing:''}`),p.custom?`自定义：${p.custom.status==='unknown'?'无法确定':`${p.custom.matched}/${p.custom.total} 字符有映射，缺字：${p.custom.missing||'无'}`}`:''];
  out.textContent=lines.filter(Boolean).join('\n');
 }catch(e){out.textContent='检查失败：'+(e?.message||e)+'；原字节和选择均保留。';}
}
async function addFontSupplement(kind,id,remove=false){
 try{
  const current=MimaFontManager.bundleFor(kind),next=remove?current.filter(x=>x!==id):[...new Set([...current,id])];
  await MimaFontManager.setBundle(kind,next);
  renderFontBundleStatus();updateFontApplicationStatus();toast(remove?'已移出补字组合':'已加入补字组合，原字体文件未修改');
 }catch(e){toast('字体组合操作未全部完成，请核对当前状态：'+(e?.message||e));renderFontBundleStatus();updateFontApplicationStatus();}
}
function renderFontBundleStatus(){
 const el=qs('font-bundle-status');if(!el)return;el.replaceChildren();
 for(const kind of ['ui','story']){
  const names=MimaFontManager.bundleFor(kind),item=document.createElement('div');item.className='mima-bundle-line';
  const header=document.createElement('span');header.textContent=(kind==='ui'?'界面':'正文')+'补字文件：'+(names.length?'':'未组合');item.append(header);
  for(const id of names){const metadata=fontRecords.find(r=>r.id===id),button=document.createElement('button');button.type='button';button.className='ghost-btn';button.textContent=(metadata?.name||id)+' × 移除';button.onclick=()=>addFontSupplement(kind,id,true);item.append(button);}
  el.append(item);
 }
}
const MIMA_APPEARANCE_FOLD_PREFIX='mima-appearance-fold-v1:';
// Automatic picker previews are optional. Disabled by default to keep iOS
// font CSS editing from decoding multiple unrelated local font files.
const MIMA_AUTO_FONT_PREVIEW_KEY='mima-auto-font-preview-v1';
let autoFontPreviewEnabled=(()=>{try{return localStorage.getItem(MIMA_AUTO_FONT_PREVIEW_KEY)==='1';}catch(_){return false;}})();
function mimaAppearanceFoldOpen(name,defaultOpen=false){
  try{const stored=localStorage.getItem(MIMA_APPEARANCE_FOLD_PREFIX+name);if(stored!==null)return stored==='1';}catch(_){}
  return defaultOpen;
}
function mimaAppearanceFoldAttr(name,defaultOpen=false){return mimaAppearanceFoldOpen(name,defaultOpen)?'open':'';}
let mimaAppearanceActivePanel='theme',mimaAppearanceScrollTicket=0;
function mimaShowAppearancePanel(panel){
  ++mimaAppearanceScrollTicket;
  const root=qs('settings-content');if(!root||settingsTab!=='appearance')return;
  const previous=mimaAppearanceActivePanel;
  mimaAppearanceActivePanel=panel;
  for(const el of root.querySelectorAll('[data-appearance-panel]')){const hidden=el.dataset.appearancePanel!==panel;if(el.hidden!==hidden)el.hidden=hidden;}
  for(const b of root.querySelectorAll('.mima-appearance-jumps button[data-appearance-target]')){const pressed=String(b.dataset.appearanceTarget===panel);if(b.getAttribute('aria-pressed')!==pressed)b.setAttribute('aria-pressed',pressed);}
  // CSS cards are a heavy subtree; release only their DOM, not saved CSS,
  // categories, selection, session state or edit data, when this tab is hidden.
  if(previous==='css-presets'&&panel!=='css-presets'){
    const list=qs('css-preset-list');if(list){list.replaceChildren();delete list.dataset.loaded;}
  }
}
async function mimaEnsureAppearanceFontInventory(){
  if(settingsTab!=='appearance'||!['font-settings','local-fonts'].includes(mimaAppearanceActivePanel))return;
  const box=qs('settings-content');if(!box||box.dataset.fontInventoryLoaded==='1')return;
  if(box.dataset.fontInventoryLoading==='1')return;
  box.dataset.fontInventoryLoading='1';
  try{
    const records=await MimaFontManager.listMetadata();
    if(settingsTab!=='appearance'||qs('settings-content')!==box||!['font-settings','local-fonts'].includes(mimaAppearanceActivePanel))return;
    fontRecords=records;refreshFontSelectors(records);
    box.dataset.fontInventoryLoaded='1';
    const list=qs('font-list');
    if(list&&mimaAppearanceFoldOpen('local-fonts',false)){
      renderLocalFontRows(list,records);list.dataset.loaded='1';
    }
    const hint=qs('mima-local-fonts')?.querySelector('.mima-fold-hint');
    if(hint)hint.textContent=records.length+' 款 · 导入 / 预览 / 补字 / 批量删除 / 备份';
    const shortcut=box.querySelector('.mima-font-manager-shortcuts button[onclick*="local-fonts"]');
    if(shortcut)shortcut.textContent='📁 管理本地字体（'+records.length+' 款）';
    updateFontApplicationStatus();renderFontBundleStatus();
  }catch(error){
    console.error('外观字体库读取失败，原字体数据与设置均未更改',error);
    const list=qs('font-list');if(list)list.textContent='字体库读取失败，原文件未改变：'+(error?.message||error);
  }finally{if(qs('settings-content')===box){delete box.dataset.fontInventoryLoading;window.MimaNativePolish?.content(box);}}
}
function mimaCompactAppearance(box){
  const nav=box.querySelector('.mima-appearance-jumps');if(!nav)return;
  nav.classList.add('mima-appearance-subnav');
  nav.innerHTML=[['theme','主题'],['font-settings','字体'],['css-presets','CSS'],['display','显示'],['motion','动效'],['sound','声音'],['local-fonts','本地字体'],['remote-fonts','网络字体']].map(([id,name])=>`<button type="button" data-appearance-target="${id}" aria-pressed="false" onclick="mimaOpenAppearanceSection('${id}')">${name}</button>`).join('');
  // Preserve all original panels in DOM; only the visible one owns vertical room.
  for(const child of [...box.children]){
    if(child===nav||child.matches?.('.appearance-feedback'))continue;
    if(child.classList?.contains('mima-appearance-jumps'))continue;
    let panel='theme';
    if(child.classList?.contains('mima-motion-settings'))panel='motion';
    else if(child.classList?.contains('mima-sound-settings')){panel='sound';child.id='mima-sound-settings';}
    else if(child.id==='mima-font-settings'||child.querySelector?.('#mima-font-settings')||child.querySelector?.('.typography-grid'))panel='font-settings';
    else if(child.querySelector?.('#mima-local-fonts'))panel='local-fonts';
    else if(child.querySelector?.('#mima-remote-fonts'))panel='remote-fonts';
    else if(child.id==='mima-css-presets')panel='css-presets';
    else if(child.classList?.contains('mima-appearance-display'))panel='display';
    child.dataset.appearancePanel=panel;
  }
  const preview=box.querySelector('.mima-font-quick-preview');
  if(preview){const d=document.createElement('details');d.className='mima-preview-details';const summary=document.createElement('summary');summary.textContent='实时字体预览（展开查看）';preview.before(d);d.append(summary,preview);}
  const themeCards=box.querySelector('.novel-theme-grid');if(themeCards)themeCards.classList.add('mima-theme-palette');
  for(const el of box.querySelectorAll('.mima-css-manager > .helper,.mima-css-manager > .css-scope-note,.mima-css-manager > .css-default-tools')){
    if(el.closest('details'))continue;const d=document.createElement('details');d.className='mima-appearance-info';const summary=document.createElement('summary');summary.textContent=el.classList.contains('css-default-tools')?'更多 CSS 工具':'说明与高级选项';el.before(d);d.append(summary,el);
  }
  mimaShowAppearancePanel(mimaAppearanceActivePanel);
  // Scroll after the fresh panel is rendered and enhanced; navigation/search cancels this.
  const ticket=mimaAppearanceScrollTicket,epoch=settingsRenderEpoch;
  requestAnimationFrame(()=>{if(ticket===mimaAppearanceScrollTicket&&settingsRenderIsCurrent('appearance',epoch,box))box.scrollTop=0;});
}
function mimaOpenAppearanceSection(name){
  mimaShowAppearancePanel(name);
  window.MimaNativePolish?.content(qs('settings-content'));
  if(name==='theme'){qs('settings-content').scrollTop=0;return;}
  // Only mount the heavyweight resource widgets when their panel is visible.
  if(name==='css-presets'){
    const list=qs('css-preset-list');
    if(list&&list.dataset.loaded!=='1'){renderCssPresetLibrary(list);list.dataset.loaded='1';}
  }
  if(name==='font-settings'||name==='local-fonts')void mimaEnsureAppearanceFontInventory();
  const id={'font-settings':'mima-font-settings','local-fonts':'mima-local-fonts','remote-fonts':'mima-remote-fonts',
    'css-presets':'mima-css-presets','display':'mima-appearance-display',
    'motion':'mima-motion-settings','sound':'mima-sound-settings'}[name];
  const target=id?document.getElementById(id):null;
  if(!target){toast('对应设置尚未显示，请重新打开外观页');return;}
  if(target.tagName==='DETAILS'&&!target.open)target.open=true;
  // The panel navigation is already visible; avoid scrolling a hidden parent
  // or moving the entire modal after clicking a tab.
  qs('settings-content').scrollTop=0;
}
function mimaAppearanceFoldChanged(name,element){
  const open=!!element?.open;
  try{localStorage.setItem(MIMA_APPEARANCE_FOLD_PREFIX+name,open?'1':'0');}catch(_){}
  if(name==='local-fonts'){
    const root=qs('font-list');if(!root)return;
    if(open){if(!root.dataset.loaded){renderLocalFontRows(root,fontRecords);root.dataset.loaded='1';}}
    else{stopVisibleFontPreviews();root.replaceChildren();root.dataset.loaded='';}
  }else if(name==='remote-fonts'){
    const root=qs('url-font-list');if(root){root.innerHTML=open?urlFontItemsHtml():'';}
  }else if(name==='css-presets'){
    const root=qs('css-preset-list');if(root){if(open)renderCssPresetLibrary(root);else root.replaceChildren();}
  }
}
const mimaCssFoldCache=new Map();
function mimaCssFoldOpen(name,defaultOpen){
  if(mimaCssFoldCache.has(name))return mimaCssFoldCache.get(name);
  try{const value=sessionStorage.getItem('mima-css-category-fold-v1:'+name);if(value!==null)return value==='1';}catch(_){}
  return defaultOpen;
}
function mimaCssFoldRemember(name,open){
  mimaCssFoldCache.set(name,open);
  try{sessionStorage.setItem('mima-css-category-fold-v1:'+name,open?'1':'0');}catch(_){}
}
function mimaCssFoldAll(open){
  const root=qs('css-preset-list');if(!root)return;
  root.querySelectorAll('details.mima-css-category-fold').forEach(group=>{group.open=open;});
}
function localFontOptions(records){
    // The legacy selector persists the family name. Do not offer two identical
    // values that appear to select different binaries; rows preview each ID.
    const groups=new Map();
    for(const record of records){const list=groups.get(record.family)||[];list.push(record);groups.set(record.family,list);}
    return '<option value="">系统默认字体</option>'+
        Array.from(groups,([family,versions])=>{
            const latest=[...versions].sort((a,b)=>String(a.createdAt||'').localeCompare(String(b.createdAt||''))||String(a.id).localeCompare(String(b.id))).at(-1);
            const note=versions.length>1?` · ${versions.length} 个版本（默认用最新）`:'';
            return `<option value="${escapeHtml(family)}">本地 · ${escapeHtml(family)} · ${formatBytes(latest.size)}${note}</option>`;
        }).join('')+
        MimaFontManager.urlFonts().map(f=>`<option value="${escapeHtml(f.family)}">链接 · ${escapeHtml(f.name)}</option>`).join('');
}
function refreshFontSelectors(records){
    const html=localFontOptions(records);
    for(const [kind,id] of [['ui','font-ui-select'],['story','font-story-select']]){
        const select=qs(id);if(!select)continue;
        select.innerHTML=html;select.value=MimaFontManager.getSelected(kind);
    }
}
// Selection is transient UI state only. No font bytes are read on selection.
const selectedLocalFontIds=new Set();
let deletingLocalFonts=false;
function updateLocalFontBulkControls(root,records){
    const available=new Set(records.map(r=>r.id));
    for(const id of selectedLocalFontIds)if(!available.has(id))selectedLocalFontIds.delete(id);
    const count=selectedLocalFontIds.size;
    const status=root.querySelector('[data-font-bulk-count]');if(status)status.textContent=`已选 ${count} 款`;
    const all=root.querySelector('[data-font-bulk-all]');
    if(all){all.checked=!!records.length&&count===records.length;all.indeterminate=count>0&&count<records.length;all.disabled=deletingLocalFonts;}
    const remove=root.querySelector('[data-font-bulk-remove]');if(remove){remove.disabled=deletingLocalFonts||!count;remove.textContent=deletingLocalFonts?'删除中…':`删除所选${count?'（'+count+'）':''}`;}
    root.querySelectorAll('input[data-font-select-id]').forEach(input=>{input.checked=selectedLocalFontIds.has(input.dataset.fontSelectId);input.disabled=deletingLocalFonts;});
}
// TTC membership is persisted for new imports; older expanded TTC rows are
// grouped by their original filenames without rewriting or deleting old data.
function localFontCollection(record){
    if(record.collection?.sourceName){
        const c=record.collection;
        return {key:'source:'+(c.sourceFingerprint||c.sourceKey||c.sourceName),name:c.sourceName,
            index:c.faceIndex,total:c.total,faceName:c.faceName||record.name,shared:record.storage==='collection'};
    }
    const match=String(record.name||'').match(/^(.*\.(?:ttc|otc)) · (\d+)\/(\d+) · (.+)\.(?:ttf|otf)$/i);
    return match?{key:'old:'+match[1],name:match[1],index:Number(match[2])-1,
        total:Number(match[3]),faceName:match[4],shared:false}:null;
}
function renderLocalFontRows(root,records){
    stopVisibleFontPreviews();root.replaceChildren();
    if(!records.length){selectedLocalFontIds.clear();root.textContent='当前没有本地字体。';return;}
    const controls=document.createElement('div');controls.className='mima-font-bulk-bar';
    const selectLabel=document.createElement('label');selectLabel.className='mima-font-bulk-select-all';
    const selectAll=document.createElement('input');selectAll.type='checkbox';selectAll.dataset.fontBulkAll='1';
    selectAll.onchange=()=>{for(const item of records){if(selectAll.checked)selectedLocalFontIds.add(item.id);else selectedLocalFontIds.delete(item.id);}updateLocalFontBulkControls(root,records);};
    selectLabel.append(selectAll,document.createTextNode('全选'));
    const count=document.createElement('span');count.className='row-sub';count.dataset.fontBulkCount='1';
    const removeSelected=document.createElement('button');removeSelected.type='button';removeSelected.className='danger-btn';removeSelected.dataset.fontBulkRemove='1';removeSelected.onclick=deleteSelectedLocalFonts;
    controls.append(selectLabel,count,removeSelected);root.append(controls);
    const buckets=new Map(),order=[];
    for(const f of records){
        const info=localFontCollection(f),key=info?.key||'single:'+f.id;
        if(!buckets.has(key)){const bucket={info,items:[]};buckets.set(key,bucket);order.push(bucket);}
        buckets.get(key).items.push(f);
    }
    let rowNumber=0;
    for(const bucket of order){
        let target=root;
        if(bucket.info){
            const wrap=document.createElement('details');wrap.className='mima-font-collection';
            const heading=document.createElement('summary');
            const total=bucket.info.total;
            const name=document.createElement('span');name.className='mima-font-collection-name';
            name.textContent=`${bucket.info.name} · ${bucket.items.length}${total>bucket.items.length?' / '+total:''} 款`;
            name.title=name.textContent;
            const note=document.createElement('span');note.className='row-sub';
            const bytes=bucket.items.reduce((sum,item)=>sum+Number(item.size||0),0);
            const shared=bucket.items.filter(item=>item.storage==='collection').length;
            note.textContent=shared===bucket.items.length?'集合共享存储 · 原文件一份':
                shared?`部分共享 · ${formatBytes(bytes)} 字形数据`:`字形独立存储 · ${formatBytes(bytes)}`;
            heading.append(name,note);wrap.append(heading);root.append(wrap);target=wrap;
            wrap.open=bucket.items.some(x=>selectedLocalFontIds.has(x.id));
        }
        for(const f of bucket.items){
            const row=document.createElement('div');row.className='font-row';row.dataset.mimaFontPreviewId=f.id;
            const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.className='mima-font-bulk-checkbox';
            checkbox.dataset.fontSelectId=f.id;checkbox.setAttribute('aria-label','选择 '+f.name);
            checkbox.onchange=()=>{if(checkbox.checked)selectedLocalFontIds.add(f.id);else selectedLocalFontIds.delete(f.id);updateLocalFontBulkControls(root,records);};
            row.append(checkbox);
            const main=document.createElement('div');main.className='row-main';
            main.title=f.family+'\n'+f.name;
            const title=document.createElement('div');title.className='row-title mima-local-font-preview';title.dataset.previewStatus='pending';title.textContent='Aa　'+f.family;
            const priorFailure=MimaFontManager.getDecodeFailure?.(f);
            if(priorFailure){title.dataset.previewStatus='error';title.title='解析失败，已暂停自动重试：'+priorFailure;}
            const sub=document.createElement('div');sub.className='row-sub';
            sub.textContent=f.name+' · '+formatBytes(f.size)+' · ID: '+f.id.slice(-12)+(f.health==='corrupt'?' · ⚠️ '+(f.diagnostic||'原文件需检查'):'');
            const inlineSample=document.createElement('div');inlineSample.className='mima-font-row-sample';inlineSample.hidden=true;
            main.append(title,sub,inlineSample);row.append(main);
            const buttons=document.createElement('div');buttons.className='mima-font-row-primary-actions';
            const preview=document.createElement('button');preview.type='button';preview.className='ghost-btn';preview.textContent=priorFailure?'重新验证':'预览';preview.onclick=()=>previewLocalFont(f.id);
            const more=document.createElement('button');more.type='button';more.className='ghost-btn mima-font-more-toggle';more.textContent='更多';
            const actions=document.createElement('div');actions.className='mima-font-row-actions';actions.hidden=true;
            actions.id='mima-font-row-actions-'+(++rowNumber);
            actions.setAttribute('role','group');actions.setAttribute('aria-label',f.name+'的字体操作');
            more.setAttribute('aria-controls',actions.id);more.setAttribute('aria-expanded','false');
            more.onclick=()=>{const open=actions.hidden;actions.hidden=!open;row.classList.toggle('mima-font-row-expanded',open);more.setAttribute('aria-expanded',String(open));more.textContent=open?'收起':'更多';};
            const inspect=document.createElement('button');inspect.type='button';inspect.className='ghost-btn';inspect.textContent='检查字形';inspect.onclick=()=>mimaCheckFontCoverage(f.id);
            const addUi=document.createElement('button');addUi.type='button';addUi.className='ghost-btn';addUi.textContent='＋ 界面补字';addUi.onclick=()=>addFontSupplement('ui',f.id);
            const addStory=document.createElement('button');addStory.type='button';addStory.className='ghost-btn';addStory.textContent='＋ 正文补字';addStory.onclick=()=>addFontSupplement('story',f.id);
            const remove=document.createElement('button');remove.type='button';remove.className='danger-btn';remove.textContent='删除';remove.onclick=()=>deleteLocalFont(f.id);
            actions.append(inspect,addUi,addStory,remove);
            buttons.append(preview,more);row.append(buttons,actions);target.append(row);
        }
    }
    updateLocalFontBulkControls(root,records);
    startVisibleFontPreviews(root,records);
}
async function renderAppearanceTab(box,renderEpoch=++settingsRenderEpoch){
    let fontReadError=null,records=[];
    const needsFontInventory=['font-settings','local-fonts'].includes(mimaAppearanceActivePanel);
    if(needsFontInventory){
      try{records=await MimaFontManager.listMetadata()}catch(error){fontReadError=error;console.error('外观字体库读取失败，未更改字体存储或偏好',error)}
    }
    if(!settingsRenderIsCurrent('appearance',renderEpoch,box))return;
    window.MimaInteraction?.ready?.then(updateAppearanceSoundRows).catch(error=>console.warn('[Appearance] 个人音效读取失败，原始数据未修改',error));
    if(needsFontInventory&&!fontReadError)fontRecords=records;
    const ui=MimaFontManager.getSelected('ui'),story=MimaFontManager.getSelected('story'),typo=getStoryTypography();const opts=localFontOptions(fontReadError?[]:fontRecords);const themeState=MimaStandalone.getThemeSettings?.()||{theme:'default'},themeCards=(MimaThemeEngine?.getBuiltins?.()||[]).map(t=>`<button class="novel-theme-card ${themeState.theme===t.id?'active':''}" data-theme-choice="${t.id}" onclick="setBuiltInTheme('${t.id}')"><strong>${escapeHtml(t.name)}</strong><span>${escapeHtml(t.description)}</span></button>`).join('');box.innerHTML=`${appearanceFeedbackHtml()}${currentSessionData?.customCssId&&!isStoryCss(cssPresets.find(p=>p.id===currentSessionData.customCssId))?'<p class="mima-draft-note">此剧情保留了旧版误挂的助手或小说 CSS 引用。请在下方找到该 CSS，点击「应用到助手」或「应用到当前小说」；原剧情资料已保留。</p>':''}<nav class="mima-appearance-jumps" aria-label="外观设置快捷入口"><button type="button" onclick="mimaOpenAppearanceSection('font-settings')">🔤 字体设置</button><button type="button" onclick="mimaOpenAppearanceSection('local-fonts')">📁 本地字体管理</button><button type="button" onclick="mimaOpenAppearanceSection('remote-fonts')">🔗 网络字体管理</button><button type="button" onclick="mimaOpenAppearanceSection('css-presets')">🎨 CSS 列表</button></nav><section class="settings-section"><h3>日夜模式</h3><label class="form-label" for="mima-color-mode">主题日夜外观</label><select id="mima-color-mode" class="field" style="max-width:240px" onchange="setMimaColorMode(this.value)"><option value="system" ${!themeState.colorMode||themeState.colorMode==='system'?'selected':''}>跟随系统（默认）</option><option value="day" ${themeState.colorMode==='day'?'selected':''}>固定日间</option><option value="night" ${themeState.colorMode==='night'?'selected':''}>固定夜间</option></select></section><section class="settings-section"><h3>🌓 Built-in Theme（内置主题）</h3><p class="helper">Default 保留原始外观；深色、电子墨水、暖纸与韩系柔色主题覆盖聊天、设置、小说及助手的常用组件。启用全局 CSS 时内置皮肤暂停；停用全局 CSS 后恢复这里选择的主题。基础布局始终保留。</p><div class="novel-theme-grid">${themeCards}</div></section>${mimaDensityControlMarkup()}<section class="settings-section mima-font-settings-card" id="mima-font-settings"><h3>🔤 字体设置 <span class="mima-fold-hint">界面和正文分别选择，随时可改</span></h3><p class="helper">这里始终显示当前正在使用的字体、字重和补字组合；管理字体文件请使用下方的「本地字体管理」或「网络字体管理」。收起字体库不会停用已选字体。</p><div class="form-grid"><div><label class="form-label">UI（界面）字体</label><select id="font-ui-select" class="field" onchange="changeFont('ui',this.value)">${opts}</select></div><div><label class="form-label">剧情正文字体</label><select id="font-story-select" class="field" onchange="changeFont('story',this.value)">${opts}</select></div></div><div class="mima-weight-grid">${fontWeightControlsHtml('ui')}${fontWeightControlsHtml('story')}</div><div class="mima-font-quick-preview" aria-label="正在使用的界面与正文实时字体预览"><div class="mima-preview-label">实时预览 · 当前选中字体与字重</div><div class="mima-font-quick-ui"><small>界面 / 菜单</small><div class="mima-font-quick-menu"><strong>✦ 咪嘛馆</strong><span class="mima-font-quick-button">保存设置</span><span class="mima-font-quick-button">剧情列表</span></div></div><div class="mima-font-quick-story"><small>剧情正文 / 中日英文</small><p class="story-prose story-paragraph">雨停了，她轻声说：「おかえり、咪嘛。」The moon is beautiful.</p><p class="story-prose story-paragraph">第二段用来观察字号、行高、字重与段落间距。</p></div><button type="button" class="ghost-btn mima-preview-full" onclick="mimaExpandAppearancePreview()">展开完整聊天 / 小说 / 助手预览 ↗</button></div><div id="font-bundle-status" class="mima-bundle-status"></div><div id="font-application-status" class="mima-font-load-status" role="status" aria-live="polite"></div><div class="toolbar mima-font-manager-shortcuts"><button type="button" class="ghost-btn" onclick="mimaOpenAppearanceSection('local-fonts')">📁 管理本地字体（${fontRecords.length} 款）</button><button type="button" class="ghost-btn" onclick="mimaOpenAppearanceSection('remote-fonts')">🔗 管理网络字体（${MimaFontManager.urlFonts().length} 款）</button></div></section><section class="settings-section mima-appearance-group"><details id="mima-local-fonts" class="mima-appearance-fold" ${mimaAppearanceFoldAttr('local-fonts',false)} ontoggle="mimaAppearanceFoldChanged('local-fonts',this)"><summary>📁 本地字体管理 <span class="mima-fold-hint">${fontRecords.length} 款 · 导入 / 预览 / 补字 / 批量删除 / 备份</span></summary><div class="mima-appearance-fold-body"><p class="helper">可一次选择多个字体文件；TTC 可勾选需要的字形。字体仅保存在本机，不会上传。</p><div class="toolbar"><button class="primary-btn" id="font-import-batch-button" onclick="chooseFontImport()">＋ 导入字体</button><button class="ghost-btn" type="button" onclick="exportReadableFonts()">⇩ 分卷备份本地字体</button><button class="ghost-btn" type="button" onclick="exportReadableFontsToFolder()" ${typeof window.showDirectoryPicker==='function'?'':'hidden'}>⇩ 一键保存到文件夹</button><button class="ghost-btn" type="button" onclick="importLocalFontBackup()">⇧ 导入本地字体备份</button></div><pre id="font-local-import-status" class="row-sub" hidden role="status" aria-live="polite" style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow:auto;margin:8px 0"></pre><div id="font-volume-export-status" class="row-sub" role="status" style="margin:8px 0;display:flex;flex-wrap:wrap;align-items:center;gap:8px"></div><p class="helper">单独字体备份每卷最多 16 MiB；支持的浏览器可以一键保存到选定文件夹，手机上可逐卷保存并在刷新后继续；恢复时一次选择同轮清单和所有分卷。旧版 JSON 仍可导入。未完成全部卷不能视为完整备份。异常字体若保留了原始字节，也会正常备份。若存在真正无法读取的文件，单独备份会明确列出缺失记录；这不是完整字体备份。旧版导入字体移除后原始字节暂时保留，不会立即腾出旧库存储。</p><label class="check-row" for="mima-auto-font-preview" style="margin:10px 0 3px"><input id="mima-auto-font-preview" type="checkbox" ${autoFontPreviewEnabled?'checked':''} onchange="setAutoFontPreview(this.checked)"> 自动预览字体（默认关闭）</label><p class="helper" id="mima-auto-font-preview-hint">关闭后不会因滚动字体列表而批量加载字体；仍可点击每款字体的「预览」，已应用字体和 CSS 不受影响。</p><label class="form-label" for="mima-font-test-text">自定义字形测试句（按需检查，不会扫描全部字体）</label><input id="mima-font-test-text" class="field" value="咪嘛馆 中文简体 你好 字体预览 日本語 あいうえお 漢字 Aa 0123"><pre id="mima-font-coverage-output" class="mima-font-coverage" hidden aria-live="polite"></pre><div id="font-list" style="margin-top:14px"></div><div id="font-preview-sample" class="row-sub" aria-live="polite">${autoFontPreviewEnabled?'自动预览已开启：滚动到可见区域时才加载该字体。':'自动预览已关闭：点击某款字体的「预览」可单独查看效果。'}</div><details class="mima-font-diagnostics"><summary>字体检查与诊断</summary><div class="mima-font-diagnostic-actions"><button type="button" class="ghost-btn" onclick="mimaAuditFontData()">本地字体紧急检查（只读）</button><button type="button" class="ghost-btn" onclick="mimaInspectFontFailure()">检查字体为什么没生效（只读）</button><button type="button" class="ghost-btn" onclick="mimaCopyFontReport()">复制字体诊断</button></div><pre id="mima-font-diagnostic-output" hidden style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:42vh;overflow:auto;padding:10px;margin-top:8px;border:1px solid var(--line);border-radius:12px;font:12px/1.55 ui-monospace,monospace;background:var(--surface,white)"></pre></details></div></details></section>
<section class="settings-section"><h3><img src="./assets/mima-gothic-guide.png" class="mima-gothic-ui-icon" alt="" aria-hidden="true" draggable="false"> Novel Typography（小说正文排版）</h3><p class="helper">进入本页会自动打开上方实时预览。字号、正文字体、行高与字间距也会作为 Safe HTML 的基础继承值；段间距与首行缩进仍只作用于咪嘛馆识别出的普通小说段落，不会强行挤压 &lt;system&gt; / &lt;details&gt; / 表格等状态栏结构。</p>
<div class="typography-grid">
${typographyControlHtml('字号','fontSize',12,26,.5,typo.fontSize,'px')}
${typographyControlHtml('行间距','lineHeight',1.2,2.6,.05,typo.lineHeight,'')}
${typographyControlHtml('段间距','paragraphGap',0,3,.05,typo.paragraphGap,'em')}
${typographyControlHtml('字间距','letterSpacing',-.04,.18,.005,typo.letterSpacing,'em')}
${typographyControlHtml('首行缩进','firstLineIndent',0,4,.25,typo.firstLineIndent,'em')}
</div><div class="typography-indent-hint"><span>中文小说推荐：<strong>2em</strong>（约两个汉字宽）</span><div class="typography-quick-buttons"><button class="tool-mini" onclick="updateStoryTypography('firstLineIndent',0)">0</button><button class="tool-mini" onclick="updateStoryTypography('firstLineIndent',1)">1em</button><button class="tool-mini" onclick="updateStoryTypography('firstLineIndent',2)">2em</button><button class="tool-mini" onclick="updateStoryTypography('firstLineIndent',3)">3em</button></div></div><div class="toolbar typography-actions"><button class="ghost-btn" onclick="resetStoryTypography()">恢复默认排版</button></div></section>
<section class="settings-section mima-appearance-group"><details id="mima-remote-fonts" class="mima-appearance-fold" ${mimaAppearanceFoldAttr('remote-fonts',false)} ontoggle="mimaAppearanceFoldChanged('remote-fonts',this)"><summary>🔗 网络字体管理 <span class="mima-fold-hint">${MimaFontManager.urlFonts().length} 款 · 添加 / 批量导入 / 下载离线</span></summary><div class="mima-appearance-fold-body"><p class="helper">字体文件链接可点「下载离线」，校验成功后保存到本机字体库；CSS（例如 Google Fonts）链接仍在线加载，想离线使用请导入完整字体文件。离线副本不占用临时 HTTP 缓存，普通清理缓存通常不影响它；但清除网站数据仍可能删除 IndexedDB。为了真正防丢，请到「数据备份」勾选字体文件，导出完整备份 JSON 到「文件」App。</p><div class="toolbar" role="group" aria-label="网络字体添加方式" style="display:flex;flex-wrap:wrap;gap:9px;margin:12px 0 14px"><button type="button" id="url-font-mode-single" class="primary-btn" aria-pressed="true" style="min-height:44px" onclick="setUrlFontImportMode('single')">单条添加</button><button type="button" id="url-font-mode-batch" class="ghost-btn" aria-pressed="false" style="min-height:44px" onclick="setUrlFontImportMode('batch')">＋ 批量导入字体链接</button></div><div id="url-font-single-panel" class="form-grid"><div><label class="form-label">收藏名称</label><input id="url-font-name" class="field" placeholder="例如：我的日文字体"></div><div><label class="form-label">字体族名（Google Fonts CSS 需要与其声明一致）</label><input id="url-font-family" class="field" placeholder="例如：Noto Sans JP"></div><div class="form-full"><label class="form-label">HTTPS 字体文件或 CSS 地址</label><input id="url-font-address" type="url" class="field" inputmode="url" placeholder="https://…/font.woff2"></div><div class="form-full"><button type="button" class="ghost-btn" onclick="saveUrlFont()">＋ 保存到字体库（不启用）</button></div></div><div id="url-font-batch-panel" class="mima-font-batch" style="display:none;margin:13px 0;padding:12px;border:1px solid var(--line);border-radius:13px"><p class="helper">一次粘贴多条 HTTPS 链接（每行一条，也支持空格分隔）。字体文件自动命名为「自定义字体1、2……」并生成 CSS；Google Fonts 的 CSS 会自动识别字体族名，其他 CSS 地址需允许跨站读取才能识别。链接只收藏，选择时才加载，不更改当前字体。最多收藏 100 个。</p><label class="form-label" for="url-font-batch-links">字体链接（可一次粘贴多条）</label><textarea id="url-font-batch-links" class="field textarea mono" rows="5" style="min-height:110px" spellcheck="false" placeholder="https://example.com/font1.woff2&#10;https://example.com/font2.ttf&#10;https://fonts.googleapis.com/css2?family=Noto+Sans+JP&amp;display=swap"></textarea><div class="toolbar" style="margin-top:9px"><button id="url-font-batch-import" type="button" class="primary-btn" style="min-height:56px" onclick="batchImportUrlFonts()">＋ 批量导入到字体库</button></div><div id="url-font-batch-status" class="row-sub" role="status" aria-live="polite" style="white-space:pre-wrap;overflow-wrap:anywhere;margin-top:8px"></div></div><div class="toolbar"><button type="button" class="ghost-btn" onclick="exportUrlFontRaw()">⇩ 导出链接字体收藏原始数据（救援）</button></div><div id="url-font-list" class="mima-url-font-list">${mimaAppearanceFoldOpen('remote-fonts',false)?urlFontItemsHtml():''}</div><details class="mima-legacy-font"><summary>旧版单链接字体（兼容保留）</summary><div class="form-grid"><div><label class="form-label">旧 URL</label><input id="legacy-font-url" class="field" value="${escapeHtml(localStorage.getItem(LEGACY_FONT_URL_KEY)||'')}"></div><div><label class="form-label">字体族名</label><input id="legacy-font-family" class="field" value="${escapeHtml(localStorage.getItem(LEGACY_FONT_FAMILY_KEY)||'')}"></div><div class="form-full"><button type="button" class="ghost-btn" onclick="applyLegacyUrlFont()">应用旧版链接</button></div></div></details></div></details></section>
${window.MimaChatWallpaper?.markup?.()||''}<section class="settings-section mima-appearance-group mima-css-manager" id="mima-css-presets"><h3><span class="mima-oss-icon mima-oss-icon--palette" aria-hidden="true"></span> CSS 样式管理 <span class="mima-fold-hint">${cssPresets.length} 款 · 分类可单独展开或收起</span></h3><p class="helper">支持直接粘贴或导入<strong>纯 CSS</strong>，不需要手动包 &lt;style&gt;。CSS 可以只美化模型输出的自定义 HTML，也可以覆盖剧情区域，或选择“咪嘛馆全局”直接二改整个 UI（界面）。模型输出本身仍经过 Safe HTML sanitizer（安全 HTML 清洗器），不会执行 &lt;script&gt; / &lt;style&gt;。</p><div id="css-current-status" class="row-sub" style="margin:8px 0 12px">当前聊天：${currentCssPreset()?escapeHtml(currentCssPreset().name):'未挂载'} · ${currentSessionData?.customCssEnabled===false?'已禁用':'已启用'}</div><div class="mima-css-list-head"><strong>已保存的 CSS · 点击分类标题展开或收起</strong><span class="row-sub">可按分类整理，不用逐张滑动</span></div><div class="toolbar mima-css-list-quick-actions"><button type="button" class="primary-btn" onclick="openCssPresetEditor()">＋ 新建 CSS</button><button type="button" class="ghost-btn" onclick="chooseCssImport()">⇧ 批量导入 CSS</button></div><div id="css-library-toolbar">${mimaLibraryToolbar('css',cssPresets)}</div><div id="css-preset-list" class="mima-css-group-list" style="margin-top:12px"></div><div class="toolbar css-default-tools"><button class="ghost-btn" onclick="copyDefaultCss()">⧉ 一键复制默认 CSS（样式）</button><button class="ghost-btn" onclick="exportDefaultCss()">⇩ 导出默认 CSS（样式）</button><button class="ghost-btn" onclick="forkDefaultCss()">✦ 默认 CSS 二改</button><button class="ghost-btn" onclick="MimaAssistantStudio.open('css')">✦ CSS 美化助手</button></div><div class="toolbar mima-css-rescue-tools"><button type="button" class="danger-btn" onclick="emergencyDisableCss()">🚑 临时禁用自定义 CSS（样式）</button></div><div class="toolbar"><button class="ghost-btn" onclick="stopAtelierAndRestoreCss()">停用工坊全局主题（保留旧 CSS）</button></div><div class="row-sub css-scope-note">Scope（作用域）：自定义 HTML / Chat / Novel / Assistant / 咪嘛馆全局。Novel 与 Assistant 使用稳定公开 selector；全局 CSS 仍拥有最高覆盖能力。</div><div id="css-recovery-status">${cssRecoveryMarkup()}</div><div id="css-session-actions" class="toolbar">${currentSessionData?.customCssId?'<button class="ghost-btn" onclick="unapplyCss()">取消应用</button>':''}${currentSessionData?.customCssId&&currentSessionData?.customCssEnabled===false?'<button class="ghost-btn" onclick="reenableCss()">重新启用</button>':''}</div><button class="ghost-btn" onclick="unapplyGlobalCssPreset()">取消全局 CSS</button></section>
${nativeAppearancePreferencesHtml()}<section class="settings-section mima-appearance-display" id="mima-appearance-display"><h3>显示与 Safe HTML</h3><label class="check-row"><input id="render-html-setting" type="checkbox" ${currentSessionData?.renderMode==='safe_html'?'checked':''} onchange="toggleSafeHtml(this.checked)"> 允许 Safe HTML（安全 HTML）状态栏渲染</label><p class="helper">开启后会保留正文原有换行与空格，并支持 &lt;system&gt;、&lt;details&gt;、&lt;summary&gt;、区块、表格等安全结构，方便 CSS 状态栏直接生效。</p></section>`;mimaCompactAppearance(box);syncMimaDensityControl(getMimaDisplayDensity());qs('font-ui-select').value=ui;qs('font-story-select').value=story;stopUrlFontPreview();stopVisibleFontPreviews();applyFontWeightPrefs();updateFontApplicationStatus();renderFontBundleStatus();const root=qs('font-list');if(fontReadError){stopVisibleFontPreviews();root.textContent='字体库读取失败，原字体和选择均未更改：'+(fontReadError.message||String(fontReadError));}
else if(needsFontInventory&&mimaAppearanceFoldOpen('local-fonts',false)){renderLocalFontRows(root,fontRecords);root.dataset.loaded='1';}
if(needsFontInventory)box.dataset.fontInventoryLoaded='1';
if(mimaAppearanceActivePanel==='css-presets'){
  const cssList=qs('css-preset-list');if(cssList){renderCssPresetLibrary(cssList);cssList.dataset.loaded='1';}
}
syncStoryTypographyControls(typo);window.MimaFontBackup?.refresh?.();window.MimaNativePolish?.content(box);}

// Legacy font indexing can finish after the settings sheet is opened. Refresh
// ONLY the font-picker rows and choices; never discard in-progress CSS edits.
window.addEventListener('mima-font-library-change',()=>{
    void (async()=>{
        if(settingsTab!=='appearance'||!isSettingsOpen())return;
        const root=qs('font-list');if(!root)return;
        const box=qs('settings-content');if(box)delete box.dataset.fontInventoryLoaded;
        if(!['font-settings','local-fonts'].includes(mimaAppearanceActivePanel))return;
        const records=await MimaFontManager.listMetadata();
        if(settingsTab!=='appearance'||!isSettingsOpen()||qs('font-list')!==root)return;
        fontRecords=records;
        refreshFontSelectors(records);
        const summary=document.querySelector('#mima-local-fonts .mima-fold-hint');if(summary)summary.textContent=records.length+' 款 · 导入 / 预览 / 补字 / 批量删除 / 备份';
        if(mimaAppearanceFoldOpen('local-fonts',false)){renderLocalFontRows(root,records);root.dataset.loaded='1';}
        updateFontApplicationStatus();
    })().catch(e=>console.warn('字体列表更新失败；原选择保留',e));
});
function typographyControlHtml(label,key,min,max,step,value,unit){return `<div class="typography-control"><div class="typography-control-head"><label class="form-label" for="typo-${key}-range">${label}</label><span id="typo-${key}-value" class="value-pill">${storyTypoDisplay(key,value)}</span></div><div class="typography-control-row"><input id="typo-${key}-range" class="typography-range" type="range" min="${min}" max="${max}" step="${step}" value="${value}" oninput="updateStoryTypography('${key}',this.value)"><input id="typo-${key}-number" class="field typography-number" type="number" inputmode="decimal" min="${min}" max="${max}" step="${step}" value="${value}" onchange="updateStoryTypography('${key}',this.value)"><span class="typography-unit">${unit}</span></div></div>`}
let mimaColorModeSaveTail=Promise.resolve(),mimaColorModeChoiceEpoch=0;
function syncDrawerColorMode(){
 const mode=MimaStandalone.getThemeSettings?.()?.colorMode||'system';
 for(const button of document.querySelectorAll('[data-drawer-color-mode]')){
  const pressed=String(button.dataset.drawerColorMode===mode);
  if(button.getAttribute('aria-pressed')!==pressed)button.setAttribute('aria-pressed',pressed);
 }
 const picker=qs('mima-color-mode');
 if(picker&&picker.value!==mode)picker.value=mode;
}
function setMimaColorMode(colorMode){
 if(!['system','day','night'].includes(colorMode))return Promise.resolve();
 const epoch=++mimaColorModeChoiceEpoch;
 const commit=async()=>{
  if(epoch!==mimaColorModeChoiceEpoch)return;
  const res=await fetchStory('/theme','PATCH',{colorMode,applyOnCommit:false});
  if(!res?.success){
   if(epoch===mimaColorModeChoiceEpoch){toast(res?.msg||'日夜模式保存失败');syncDrawerColorMode();}
   return;
  }
  // An earlier save must never revert the user's newer selection in the UI.
  if(epoch!==mimaColorModeChoiceEpoch)return;
  const settings=MimaStandalone.getThemeSettings?.()||res.data;
  const apply=()=>{
   if(epoch!==mimaColorModeChoiceEpoch)return;
   MimaThemeEngine?.applyColorMode?.(settings.colorMode,settings);
   // Paint the controls and confirmation with the saved palette. Separate
   // writes between commit and paint can force layout in the old palette.
   syncDrawerColorMode();
   toast('日夜模式已保存');
  };
  if(window.MimaThemeCanvas?.queuePresentation)MimaThemeCanvas.queuePresentation('color-mode',apply);
  else apply();
 };
 const next=mimaColorModeSaveTail.then(commit,commit);
 mimaColorModeSaveTail=next.catch(error=>{if(epoch===mimaColorModeChoiceEpoch){toast(error?.message||'日夜模式保存失败');syncDrawerColorMode();}});
 return next;
}
async function setBuiltInTheme(theme){const res=await fetchStory('/theme','PATCH',{theme});if(!res.success)return toast(res.msg||'主题切换失败');MimaThemeEngine?.apply?.(res.data);if(settingsTab==='appearance')await renderSettings();toast(res.data.globalCssEnabled!==false&&res.data.globalCssPresetId?'内置主题选择已保存；停用全局 CSS 后生效':`主题已切换为 ${theme}`)}
function isStoryCss(p){return !!p&&['story','global','chat'].includes(p.scope)&&!['novel','assistant'].includes(p.surface);}
function currentCssPreset(){return cssPresets.find(x=>x.id===currentSessionData?.customCssId&&isStoryCss(x))||null}
function ensureCustomCssStyle(){let tag=qs('mima-custom-css-style');if(!tag){tag=document.createElement('style');tag.id='mima-custom-css-style';document.head.appendChild(tag)}return tag}
function stripEmbeddedStyleTags(css){return String(css||'').replace(/<\/?style\b[^>]*>/gi,'')}
function findMatchingBrace(src,open){let depth=0,quote='',comment=false;for(let i=open;i<src.length;i++){const ch=src[i],next=src[i+1];if(comment){if(ch==='*'&&next==='/'){comment=false;i++}continue}if(!quote&&ch==='/'&&next==='*'){comment=true;i++;continue}if(quote){if(ch==='\\'){i++;continue}if(ch===quote)quote='';continue}if(ch==='"'||ch==="'"){quote=ch;continue}if(ch==='{')depth++;else if(ch==='}'&&--depth===0)return i}return-1}
function scopeCssBlock(css,scope){
 const src=String(css||'');let out='',cursor=0;
 while(cursor<src.length){
  let open=-1,statementEnd=-1,quote='',comment=false,round=0,square=0;
  for(let i=cursor;i<src.length;i++){const ch=src[i],next=src[i+1];
   if(comment){if(ch==='*'&&next==='/'){comment=false;i++;}continue;}
   if(quote){if(ch==='\\'){i++;continue;}if(ch===quote)quote='';continue;}
   if(ch==='/'&&next==='*'){comment=true;i++;continue;}
   if(ch==='\\'){i++;continue;}
   if(ch==='"'||ch==="'"){quote=ch;continue;}
   if(ch==='(')round++;else if(ch===')')round--;else if(ch==='[')square++;else if(ch===']')square--;
   if(ch===';'&&round===0&&square===0&&src.slice(cursor,i).replace(/\/\*[\s\S]*?\*\//g,'').trim().startsWith('@')){statementEnd=i;break;}
   if(ch==='{'){open=i;break;}
  }
  if(statementEnd>=0){out+=src.slice(cursor,statementEnd+1);cursor=statementEnd+1;continue;}
  if(open<0){out+=src.slice(cursor);break;}
  const close=findMatchingBrace(src,open);if(close<0)throw Error('CSS 区块缺少结束括号');
  const header=src.slice(cursor,open),prefix=header.match(/^(?:\s|\/\*[\s\S]*?\*\/)*/)?.[0]||'',clean=header.slice(prefix.length).trim(),body=src.slice(open+1,close);
  if(/^@(media|supports|container|layer|document|scope|starting-style)\b/i.test(clean))out+=header+'{'+scopeCssBlock(body,scope)+'}';
  else if(clean.startsWith('@'))out+=header+'{'+body+'}';
  else out+=prefix+splitCssSelectorList(clean).map(sel=>cssScopeSelector(sel,scope)).join(', ')+'{'+body+'}';
  cursor=close+1;
 }
 return out;
}
function cssScopeSelector(selector,scope){
    const clean=selector.trim();if(!clean)return'';
    if(clean===scope||clean.startsWith(scope+' ')||clean.startsWith(scope+':'))return clean;
    // A document-root attribute constrains the actual <html>/<body> node,
    // never an imaginary html child inside the story. Keep such qualifiers
    // outside the story scope; the color-mode compiler can then reconcile old
    // default/midnight identities against the effective in-app mode.
    const qualifiedRoot=clean.match(/^(?:html|body|:root)(?:\[[^\]]+\])+(?=\s|$)/i);
    if(qualifiedRoot&&(!clean.slice(qualifiedRoot[0].length)||/^\s/.test(clean.slice(qualifiedRoot[0].length)))){
        const descendant=clean.slice(qualifiedRoot[0].length).trim();
        return qualifiedRoot[0]+' '+scope+(descendant?' '+descendant:'');
    }
    // .msg-content IS the scoped story root; nesting it below itself makes user font CSS dead.
    const withoutDocumentRoot=clean.replace(/^(?:html|body|:root)(?=\s|[.#:[>+~]|$)\s*/i,'').trim();
    const match=withoutDocumentRoot.match(/^(?:\.msg-content|\.tavern-story-content)(?=\s|[.#:[>+~]|$)/);
    if(match){
        const rest=withoutDocumentRoot.slice(match[0].length);
        return rest ? ( /^\s/.test(rest)?`${scope} ${rest.trim()}`:`${scope}${rest}`) : scope;
    }
    return withoutDocumentRoot?`${scope} ${withoutDocumentRoot}`:scope;
}
function splitCssSelectorList(input){
    const out=[];let part='',depth=0,quote='',escaped=false;
    for(const ch of String(input)){
        if(escaped){part+=ch;escaped=false;continue;}
        if(ch==='\\'){part+=ch;escaped=true;continue;}
        if(quote){part+=ch;if(ch===quote)quote='';continue;}
        if(ch==='"'||ch==="'"){quote=ch;part+=ch;continue;}
        if(ch==='('||ch==='[')depth++;
        else if(ch===')'||ch===']')depth--;
        if(ch===','&&depth===0){if(part.trim())out.push(part.trim());part='';continue;}
        part+=ch;
    }
    if(part.trim())out.push(part.trim());return out;
}
function scopeCssWithBrowserParser(css,scope){
    const directives=String(css).replace(/\/\*[\s\S]*?\*\//g,'').replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,'');
    if(/@import\s/i.test(directives))throw Error('Scoped CSS 不支持 @import；请使用全局 CSS');
    let sheet;try{sheet=new CSSStyleSheet();if(typeof sheet.replaceSync!=='function')throw Error('CSSOM unavailable');sheet.replaceSync(css);}catch(_){return scopeCssBlock(css,scope);}
    const preservePaint=window.MimaStoryDisplay;
    preservePaint?.indexPaintSources(css,sheet.cssRules);
    const declarations=(selectors,style)=>selectors.join(', ')+'{'+(preservePaint?.scopedPaintText(style)??style.cssText)+'}';
    const mapRules=(rules,parents=null)=>Array.from(rules).map(rule=>{
        if(rule.type===CSSRule.STYLE_RULE){
            const selectors=parents?preservePaint.nestedSelectors(rule.selectorText,parents,scope):splitCssSelectorList(rule.selectorText).map(sel=>cssScopeSelector(sel,scope));
            return declarations(selectors,rule.style)+(preservePaint&&rule.cssRules?.length?mapRules(rule.cssRules,selectors):'');
        }
        if(parents&&rule.constructor.name==='CSSNestedDeclarations')return declarations(parents,rule.style);
        if(rule.type===CSSRule.IMPORT_RULE)throw new Error('Scoped CSS 不允许 @import 跨作用域加载外部样式；请使用全局 CSS 或直接粘贴规则');
        if(rule.cssRules&&rule.type!==CSSRule.KEYFRAMES_RULE)return rule.cssText.slice(0,rule.cssText.indexOf('{'))+'{'+mapRules(rule.cssRules,parents)+'}';
        return rule.cssText; // keyframes/font-face preserve legacy behavior (global namespaces)
    }).join('\n');
    return mapRules(sheet.cssRules);
}
function compileCustomCss(preset,targetSurface=null){
 if(!preset?.css)return '';
 const clean=stripEmbeddedStyleTags(preset.css);
 if(preset.scope==='app')return clean;
 const surface=targetSurface||preset.surface||(preset.scope==='novel'?'novel':preset.scope==='assistant'?'assistant':'chat');
 const scope=surface==='novel'?'.novel-studio-root':surface==='assistant'?'.assistant-studio-panel':preset.scope==='global'?'#story-chat-box.tavern-story-scope':'.tavern-story-content';
 return scopeCssWithBrowserParser(clean,scope);
}
function ensureGlobalCssStyle(){let tag=qs('mima-global-css-style');if(!tag){tag=document.createElement('style');tag.id='mima-global-css-style';document.head.appendChild(tag)}return tag}
// One visible CSS version. Prepare immutable assets before touching either mounted
// stylesheet. A failed/newer request cannot tear down the last successful view.
let cssPaintEpoch=0,atelierMigrationInFlight=false;
const cssMounted=new Map();
function syncReadingPaperAppearance(){
 const paper=window.MimaReadingPaper;if(!paper)return;
 if(emergencyCssVisualBypass||window.MimaCssRecoveryBypass||new URLSearchParams(location.search).get('noCss')==='1'){paper.suspend();return;}
 const mounted=id=>{
  const tag=qs(id),entry=cssMounted.get(id);
  return tag?.isConnected&&!tag.disabled&&!tag.sheet?.disabled&&!tag.media&&entry?.p?entry:null;
 };
 const story=mounted('mima-custom-css-style'),global=mounted('mima-global-css-style');
 paper.setAppearance(currentSessionId,cssPaintEpoch,(story?.sessionId===currentSessionId?story.paper:null)??global?.paper??null);
}
let lastCssVisualProblem='';
function cssAbort(signal){if(signal?.aborted)throw new DOMException('已被新的外观操作替代','AbortError');}
async function cssAwait(work,signal,cleanup=()=>{}){cssAbort(signal);if(!signal)return work;let stop;try{return await Promise.race([work,new Promise((_,reject)=>{stop=()=>{cleanup();reject(new DOMException('外观准备已取消','AbortError'));};signal.addEventListener('abort',stop,{once:true});})]);}finally{if(stop)signal.removeEventListener('abort',stop);}}
async function preloadAtelierVisualResources(project,signal){
 if(!project||typeof Image==='undefined')return;
 const sources=new Set();for(const elements of [project.elements,project.variants?.night?.elements])for(const value of Object.values(elements||{}))if(value?.image)sources.add(value.image);
 for(const sticker of project.stickers||[])if(!sticker.hidden&&sticker.src)sources.add(sticker.src);
 for(const src of sources){cssAbort(signal);window.MimaCssResources?.inspectImage?.(src);const pic=new Image();try{
  // resolveLibraryCss has already leased Blob URLs for compiled theme assets.
  // Decode from that same URL instead of constructing a second data: image path
  // with another complete base64 copy on every theme change. Non-pooled
  // external/sticker resources keep their original URL and validation behavior.
  const visualUrl=window.MimaAtelierCore?.previewImageUrl?.(src)||src;
  let load;if(typeof pic.decode==='function'){pic.src=visualUrl;load=pic.decode();}else load=new Promise((resolve,reject)=>{pic.onload=resolve;pic.onerror=()=>reject(Error('图像无法解码'));pic.src=visualUrl;});
  await cssAwait(load,signal,()=>pic.removeAttribute('src'));cssAbort(signal);
 }finally{pic.onload=null;pic.onerror=null;pic.removeAttribute('src');}}
 // Font rules remain lazy; only the browser's actually used font workset loads.
}
let emergencyCssVisualBypass=false,cssPaintController=null,cssBodyController=null,cssPaintPromise=null,cssPaintIdentity=null,lastCssThemeSettings=null,cssPaintRollback=null;
let cssSelectionPending=0,cssSelectionContext=null,cssPassiveRepaintPending=false,cssCanonicalReady=false;
// Temporary per-layer holds prevent unrelated paint events from reviving a CSS
// which the user is in the middle of explicitly disabling.
const cssDisableVisualHold={story:null,global:null};
function clearCssSafetyUrl(){try{const url=new URL(location.href);if(url.searchParams.get('noCss')==='1'){url.searchParams.delete('noCss');history.replaceState(null,'',url.href);}sessionStorage.removeItem('mima-atl-safe-disabled');sessionStorage.removeItem('mima-css-paint-pending-v1');}catch(e){console.warn('[CSS rescue]',e);}}
function resumeCssAfterExplicitEnable(surface,p,sessionId){
 if(cssRecoveryState.legacyUnknown){toast('旧版中断记录无法确定故障样式，请先点击“退出 CSS 安全模式”再主动应用');return null;}
 if(emergencyCssVisualBypass||window.MimaCssRecoveryBypass||new URLSearchParams(location.search).get('noCss')==='1'){
  // Lifting the temporary page-wide rescue must not authorize the OTHER layer.
  const setting=MimaStandalone.getThemeSettings?.()||{},global=setting.globalCssEnabled!==false?cssPresets.find(x=>x.id===setting.globalCssPresetId&&x.scope==='app'):null;
  const story=currentSessionData?.customCssEnabled!==false?currentCssPreset():null;
  for(const [kind,preset]of [['global',global],['story',story]])if(preset&&!cssRecoveryState.blocked.some(x=>cssRecoveryMatches(x,kind,cssRecoveryCandidate(preset),currentSessionId)))cssRecoveryState.blocked.push({surface:kind,sessionId:kind==='story'?currentSessionId:null,candidate:cssRecoveryCandidate(preset),stable:null,status:'safety_hold'});
  emergencyCssVisualBypass=false;window.MimaCssRecoveryBypass=false;clearCssSafetyUrl();cssRecoverySave();
 }
 return {surface,sessionId:surface==='story'?sessionId:null,candidate:cssRecoveryCandidate(p)};
}
function cssSignature(p){return p?[p.id,p.atelierReleaseKey||'',p.scope,p.surface,p.contentRevision||0,p.contentHash||''].join('|'):'off';} // Immutable source identity avoids comparing multi-MB original bodies on ordinary repaint.
function mountedCssMatches(tag,p){
 const old=tag&&cssMounted.get(tag.id);
 return !!(old&&tag.isConnected&&!tag.disabled&&!tag.sheet?.disabled&&!tag.media&&tag.textContent===old.css&&
   old.signature===cssSignature(p)&&(!p||(p.contentHash?old.hash===p.contentHash:old.source===p.css)));
}
function retireSessionCss(sessionId){
 const tag=qs('mima-custom-css-style'),mounted=tag&&cssMounted.get(tag.id);
 if(!tag)return;
 const inFlight=cssPaintPromise&&cssPaintIdentity?.[1]!==sessionId;
 if(inFlight)cancelSupersededCssPreparation();
 if(mounted?.sessionId===sessionId&&!inFlight)return;
 const preset=currentSessionData?.customCssEnabled!==false
   ?cssRecoveryResolve('story',currentCssPreset(),sessionId):null;
 if(!inFlight&&mountedCssMatches(tag,preset))return;
 if(tag.textContent)tag.textContent='';
 if(mounted){mounted.result?.release?.();window.MimaAtelierCore?.releaseAssets?.('library-session');cssMounted.delete(tag.id);}
 syncReadingPaperAppearance();
}
function cssAppearanceForCurrentMode(visualSettings){
 // The user can switch day/night while an image-heavy CSS is preparing.
 // CSS paint owns the selected stylesheet, not the newer color-mode choice.
 const latest=MimaStandalone.getThemeSettings?.()||{};
 return {...visualSettings,theme:latest.theme??visualSettings.theme,colorMode:latest.colorMode??visualSettings.colorMode};
}
function cssPaintFrame(){return new Promise(resolve=>{const timer=setTimeout(resolve,250);requestAnimationFrame(()=>{clearTimeout(timer);resolve();});});}
function assertCssVisible(){if(typeof getComputedStyle!=='function')return;
 const editor=qs('editor-modal'),editing=editor&&!editor.classList.contains('hidden');
 const settings=qs('settings-modal'),inspectSettings=isSettingsOpen()&&settings?.dataset.mimaEditorObscured!=='1';
 for(const el of [document.documentElement,document.body,qs('story-chat-box')?.closest('.app-shell'),editing?editor:null,inspectSettings?settings:null].filter(Boolean)){
  const style=getComputedStyle(el);if(style.display==='none'||style.visibility==='hidden'||Number(style.opacity)<.01)throw Error('新 CSS 隐藏了正在使用的界面，已恢复原外观');
 }
}
function applyCustomCss(options={}){
 if(!cssCanonicalReady)return Promise.resolve({status:'DEFERRED',reason:'canonical-not-ready'});
 // Passive notifications must not replace a user-selected candidate with the
 // previous canonical selection while its paint/storage transaction is active.
 if(!options.commitIntent&&!options.authoritativeRepaint&&cssSelectionContext&&cssSelectionContext.sessionId===currentSessionId&&cssSelectionContext.navigation===sessionNavigationEpoch){
  cssPassiveRepaintPending=true;return Promise.resolve({status:'DEFERRED',reason:'css-selection-in-progress'});
 }
 if(!window.MimaCssMigrationReadOnly&&!options.commitIntent&&!options.disableReconciled&&(cssDisableReconcileTask||cssRecoveryState.disables.some(x=>!cssDisableLocal.has(x.key)&&!cssDisableChecked.has(x.key)))){
  return reconcileCssDisableIntents().then(()=>applyCustomCss({...options,disableReconciled:true}));
 }
 const oldHold=cssDisableVisualHold.story;
 if(oldHold&&oldHold.sessionId!==currentSessionId){
  const oldTag=ensureCustomCssStyle();oldTag.textContent='';oldTag.media=oldHold.oldMedia;
  cssDisableVisualHold.story=null;
 }
 const bodyIntent=++cssBodyApplyEpoch;
 cssBodyController?.abort();cssBodyController=null;
 // An unrelated font/Atelier event must not release rollback resources or
 // resurrect a layer while its explicit disable is awaiting canonical CAS.
 if(cssDisableVisualHold.global||cssDisableVisualHold.story?.sessionId===currentSessionId)return Promise.resolve({status:'STALE',reason:'css-disable-in-progress'});
 const paintSessionId=currentSessionId;
 const setting=MimaStandalone.getThemeSettings?.()||{},engine=window.MimaAtelierCore;
 const safe=emergencyCssVisualBypass||window.MimaCssRecoveryBypass===true||new URLSearchParams(location.search).get('noCss')==='1';
 const global=Object.hasOwn(options,'globalPreset')?options.globalPreset:cssPresets.find(x=>x.id===setting.globalCssPresetId&&x.scope==='app');
 const appPreset=!safe&&!cssDisableVisualHold.global&&(Object.hasOwn(options,'globalPreset')||setting.globalCssEnabled!==false)?cssRecoveryResolve('global',global,currentSessionId,options.retry):null;
 const selected=Object.hasOwn(options,'sessionPreset')?options.sessionPreset:currentCssPreset();const sessionPreset=isStoryCss(selected)&&!safe&&!(cssDisableVisualHold.story&&cssDisableVisualHold.story.sessionId===currentSessionId)&&(Object.hasOwn(options,'sessionPreset')||currentSessionData?.customCssEnabled!==false)&&selected?.scope!=='app'?cssRecoveryResolve('story',selected,currentSessionId,options.retry):null;
 const installedGlobal=qs('mima-global-css-style'),installedStory=qs('mima-custom-css-style');
 if(!cssPaintPromise&&!cssPaintRollback&&!options.commitIntent&&!options.retry&&!lastCssVisualProblem&&
    !appPreset?.atelierReleaseKey&&!engine?.getActive?.().id&&!engine?.getApplied?.()&&
    lastCssThemeSettings?.theme===setting.theme&&lastCssThemeSettings?.colorMode===setting.colorMode&&
    mountedCssMatches(installedGlobal,appPreset)&&mountedCssMatches(installedStory,sessionPreset)){
  cssMounted.get(installedStory.id).sessionId=paintSessionId;
  syncReadingPaperAppearance();
  window.MimaPerfDiagnostics?.detail('css_apply_skipped');
  const receipt={status:'APPLIED',generation:cssPaintEpoch,canonicalId:appPreset?.id||null,reused:true};
  const fastIntent=bodyIntent,fastSelection=cssSelectionContext,fastController=new AbortController();
  cssBodyController=fastController;
  return cssAwait(window.MimaThemeCanvas?.settleCssPaint?.(fastController.signal)||Promise.resolve(),fastController.signal).then(()=>
   fastIntent===cssBodyApplyEpoch&&fastSelection===cssSelectionContext&&paintSessionId===currentSessionId&&
    mountedCssMatches(qs('mima-global-css-style'),appPreset)&&mountedCssMatches(qs('mima-custom-css-style'),sessionPreset)
    ?receipt:{status:'STALE',reason:'css-selection-changed'},error=>{if(error.name==='AbortError')return {status:'STALE'};throw error;}).finally(()=>{if(cssBodyController===fastController)cssBodyController=null;});
 }
 const missing=[{preset:appPreset,tag:installedGlobal},{preset:sessionPreset,tag:installedStory}].filter(({preset,tag})=>
   preset&&typeof preset.css!=='string'&&(!mountedCssMatches(tag,preset)||preset.atelierReleaseKey&&!engine?.getApplied?.()));
 if(missing.length){
  const applyId=bodyIntent,bodyController=new AbortController();cssBodyController=bodyController;
  return (async()=>{try{
   const loaded=await cssAwait(Promise.all(missing.map(({preset})=>ensureCssBody(preset.id))),bodyController.signal);
   if(applyId!==cssBodyApplyEpoch||paintSessionId!==currentSessionId||cssDisableVisualHold.global||
      cssDisableVisualHold.story?.sessionId===paintSessionId)return {status:'STALE'};
   const byId=new Map(loaded.map(p=>[p.id,p]));
   const resolved={...options};
   if(appPreset)resolved.globalPreset=byId.get(appPreset.id)||appPreset;
   if(sessionPreset)resolved.sessionPreset=byId.get(sessionPreset.id)||sessionPreset;
   return await applyCustomCss(resolved);
  }catch(error){
   if(bodyController.signal.aborted||applyId!==cssBodyApplyEpoch)return {status:'STALE'};
   console.error('E_CSS_BODY_LAZY_READ',error);toast('CSS 原件未修改；读取目标正文失败：'+error.message);
   return {status:'FAILED',error:error.message};
  }finally{if(cssBodyController===bodyController)cssBodyController=null;}})();
 }
 const identity=[safe,currentSessionId,options.commitIntent||null,appPreset?.id,appPreset?.contentHash||appPreset?.css,appPreset?.atelierReleaseKey,sessionPreset?.id,sessionPreset?.contentHash||sessionPreset?.css,sessionPreset?.scope,sessionPreset?.surface];
 if(cssPaintPromise&&cssPaintIdentity?.every((value,i)=>value===identity[i])){
  window.MimaPerfDiagnostics?.detail('css_apply_skipped');return cssPaintPromise;
 }
 const rollbackPrevious=cssPaintRollback?.();cssPaintRollback=null;cssPaintController?.abort();const controller=new AbortController(),signal=controller.signal;cssPaintController=controller;cssPaintIdentity=identity;const generation=++cssPaintEpoch;
 const tag=ensureCustomCssStyle(),globalTag=ensureGlobalCssStyle();
 const previousStory=cssMounted.get(tag.id);
 if(previousStory&&previousStory.sessionId!==paintSessionId&&!mountedCssMatches(tag,sessionPreset)){
  tag.textContent='';previousStory.result?.release?.();engine?.releaseAssets?.('library-session');cssMounted.delete(tag.id);
 }
 if(!safe&&setting.globalCssEnabled!==false&&!setting.globalCssPresetId&&!cssPresets.some(p=>p.atelierReleaseKey)&&!atelierMigrationInFlight&&engine?.getActive?.().id){atelierMigrationInFlight=true;engine.migrateLegacyTheme().then(async r=>{if(r?.status==='MIGRATED'){await reloadCssLibrary();await applyCustomCss();}}).catch(e=>toast('旧工坊主题迁移未完成：'+e.message)).finally(()=>atelierMigrationInFlight=false);}
 const plan=[{tag:globalTag,p:appPreset,owner:'library-global'},{tag,p:sessionPreset,owner:'library-session'}];
 const pending=[],old=plan.map(x=>({tag:x.tag,css:x.tag.textContent,mounted:cssMounted.get(x.tag.id)}));const priorProject=engine?.getApplied?.();let mounted=false;
 const perfCss=window.MimaPerfDiagnostics;
 const perfCssStart=perfCss?.isRunning()?performance.now():null;
 perfCss?.detail('css_apply_start');
 const task=(async()=>{try{
  await rollbackPrevious;cssAbort(signal);cssRecoveryBegin(generation,plan,old,paintSessionId,options);
  r19Lifecycle('css_prepare',{generation,globalId:appPreset?.id||null,chars:(appPreset?.css?.length||0)+(sessionPreset?.css?.length||0)});
  for(const item of plan){cssAbort(signal);const {p,owner}=item,previous=cssMounted.get(item.tag.id),signature=cssSignature(p);
   if(previous&&previous.signature===signature&&((p?.contentHash&&previous.hash===p.contentHash)||previous.source===(p?.css||''))&&item.tag.textContent===previous.css&&!(p?.atelierReleaseKey&&owner==='library-global'&&!engine?.getApplied?.())){pending.push({...item,...previous,unchanged:true});continue;}
   if(!p){pending.push({...item,css:'',source:'',signature});continue;}
   let result;try{
    if(p.atelierReleaseKey){result=await engine.resolveLibraryCss(p,owner,{signal});cssAbort(signal);}
    else {if(!window.MimaCssResources)throw Error('CSS 资源准备模块未加载');
     const began=perfCssStart!==null?performance.now():null;
     // Convert inline image payloads into leased short Blob URLs before the
     // synchronous CSSOM selector-scope pass. Parsing multi-MB base64 twice
     // here was a real UI-thread/memory peak on embedded-image themes.
     const prepared=await MimaCssResources.prepare(p.css,{signal});
     const preparedAt=began===null?null:performance.now();
     try{result={...prepared,css:compileCustomCss({...p,css:prepared.css})};}
     catch(error){prepared.discard();throw error;}
     if(preparedAt!==null){perfCss.detail('css_resource_ready',preparedAt-began);perfCss.detail('css_selector_compile',performance.now()-preparedAt);}
     perfCss?.detail('css_resource_prepare',began===null?0:performance.now()-began,{bytes:p.css?.length||0});}
    cssAbort(signal);pending.push({...item,css:result.css,source:p.contentHash?'':p.css||'',hash:p.contentHash||'',signature,result,paper:window.MimaReadingPaper?.declaration(p.css)});
   }catch(e){result?.discard?.();throw e;}
  }
  cssAbort(signal);
  if(currentSessionId!==paintSessionId)throw new DOMException('剧情已切换','AbortError');
  const next=pending[0];
  if(appPreset?.atelierReleaseKey)cssRecoveryPhase(generation,'painting');
  const accepted=await engine?.syncGlobalAppearance?.(appPreset,{allowLegacy:false,preparedProject:next.result?.project??(appPreset?.atelierReleaseKey?engine?.getApplied?.():null)});cssAbort(signal);if(accepted===false)throw new DOMException('外观请求已过时','AbortError');
  let rollbackTask,rolledBack=false;
  cssPaintRollback=()=>{if(rolledBack)return rollbackTask;rolledBack=true;for(const x of old){const css=x.tag===tag&&currentSessionId!==paintSessionId?'':x.css;if(x.tag.textContent!==css)MimaUiDensity.mountAuthorCss(x.tag,css===x.css?(x.mounted?.unprojectedCss??css):css);}MimaThemeEngine?.apply?.(cssAppearanceForCurrentMode(lastCssThemeSettings||{...setting,globalCssEnabled:false}));MimaFontManager?.refreshUrlFontUsage?.();restoreLegacyFont({syncSelection:false});syncReadingPaperAppearance();return rollbackTask=engine?.syncGlobalAppearance?.(old[0].mounted?.p||null,{allowLegacy:false,preparedProject:priorProject});};
  if(!appPreset?.atelierReleaseKey)cssRecoveryPhase(generation,'painting');
  const writes=pending.filter(x=>x.tag.textContent!==x.css);
  if(writes.length){
   closeSessionActionMenu();window.MimaReadingPaper?.suspend();
  }
  const at=()=>perfCssStart===null?null:performance.now();
  const elapsed=(kind,start)=>{if(start!==null)perfCss.detail(kind,performance.now()-start);};
  const writeAt=at();
  mounted=true;
  for(const x of writes){
   const step=at();MimaUiDensity.mountAuthorCss(x.tag,x.css);elapsed('css_density_projection',step);
   perfCss?.detail('css_style_write');
  }
  if(writes.length)window.MimaNativePolish?.appearance();
  const nextTheme=cssAppearanceForCurrentMode({...setting,globalCssPresetId:appPreset?.id||null,globalCssEnabled:!!appPreset});
  const themeAt=at();MimaThemeEngine?.apply?.(nextTheme);elapsed('css_theme_apply',themeAt);
  // Old CSS font imports are demand-driven by *mounted* authored CSS, so
  // revisit those references after a successful theme switch, not at startup
  // on the basis of every saved URL alone.
  const fontAt=at();MimaFontManager?.refreshUrlFontUsage?.();elapsed('css_font_usage',fontAt);
  const settleAt=writeAt===null?null:performance.now();
  if(settleAt!==null)perfCss.detail('css_style_mount',settleAt-writeAt);
  await cssAwait(window.MimaThemeCanvas?.settleCssPaint?.(signal)||cssPaintFrame(),signal);cssAbort(signal);
  const visibleAt=at();if(!safe)assertCssVisible();cssRecoveryPhase(generation,'visual_ready');elapsed('css_visible_check',visibleAt);
  if(settleAt!==null)perfCss.detail('css_canvas_settled',performance.now()-settleAt);
  for(const x of pending){if(!x.unchanged){const before=cssMounted.get(x.tag.id);x.result?.accept?.();before?.result?.release?.();if(!x.p?.atelierReleaseKey)engine?.releaseAssets?.(x.owner);cssMounted.set(x.tag.id,{signature:x.signature,source:x.source,hash:x.hash,css:x.tag.textContent,unprojectedCss:x.css,p:x.p,result:x.result,paper:x.paper,sessionId:x.owner==='library-session'?paintSessionId:null});}else if(x.owner==='library-session')cssMounted.get(x.tag.id).sessionId=paintSessionId;}
  syncReadingPaperAppearance();
  cssPaintRollback=null;trimIdleCssBodies();lastCssThemeSettings=nextTheme;lastCssVisualProblem='';engine?.reaffirm?.();window.MimaInteraction?.apply?.(appPreset?.atelierReleaseKey?(next.result?.project?.interactions||engine?.getApplied?.()?.interactions):null);
  if(isSettingsOpen())scheduleSettingsChrome();
  syncHistoryPresentationCompatibility();
  window.MimaNativeHistoryWindow?.geometryChanged?.();
  if(!options.commitIntent){
   cssRecoveryVerified('global',cssRecoveryCandidate(appPreset),paintSessionId);
   cssRecoveryVerified('story',cssRecoveryCandidate(sessionPreset),paintSessionId);
   cssRecoveryClearPending(generation);cssRecoverySave();
  }
  r19Lifecycle('css_applied',{generation,globalId:appPreset?.id||null});
  perfCss?.detail('css_apply_success',perfCssStart===null?0:performance.now()-perfCssStart);
  return {status:'APPLIED',generation,canonicalId:appPreset?.id||null};
 }catch(e){
  if(mounted&&generation===cssPaintEpoch){
   const rollback=cssPaintRollback;cssPaintRollback=null;
   try{await rollback?.();if(!signal.aborted)await cssAwait(window.MimaThemeCanvas?.settleCssPaint?.(signal)||Promise.resolve(),signal);}catch(restore){console.error('[CSS rollback]',restore);}
  }
  pending.forEach(x=>{if(!x.unchanged)x.result?.discard?.();});
  if(e.name!=='AbortError'&&generation===cssPaintEpoch)cssRecoveryBlock(cssRecoveryState.pending,'visual_failed');
  cssRecoveryClearPending(generation);
  if(e.name==='AbortError'||generation!==cssPaintEpoch){r19Lifecycle('css_cancelled',{generation});perfCss?.detail('css_apply_cancelled');return {status:'STALE'};}
  lastCssVisualProblem=e.message||String(e);
  r19Lifecycle('css_failed',{generation,message:lastCssVisualProblem.slice(0,250)});perfCss?.detail('css_apply_failed',perfCssStart===null?0:performance.now()-perfCssStart);console.error('[CSS apply]',e);toast('CSS 原件保留，页面维持上一成功外观：'+lastCssVisualProblem);return {status:'FAILED',error:lastCssVisualProblem};
 }})();
 cssPaintPromise=task;task.finally(()=>{if(cssPaintPromise===task)cssPaintPromise=null;});return task;
}
window.addEventListener('mima-font-selection-change',()=>restoreLegacyFont({syncSelection:false}));
window.addEventListener('mima-atelier-presentation-change',()=>applyCustomCss());
window.addEventListener('load',()=>{window.MimaAtelierCore?.ready?.then(()=>applyCustomCss()).catch(e=>console.error('[CSS library] Atelier readiness',e));});
async function selectLegacyCssAppearance(action){return action();}
async function stopAtelierAndRestoreCss(){
 const setting=MimaStandalone.getThemeSettings?.()||{};
 const mounted=cssPresets.find(x=>x.id===setting.globalCssPresetId&&setting.globalCssEnabled!==false);
 const hasOld=!!window.MimaAtelierCore?.getActive?.().id;
 if(!mounted?.atelierReleaseKey&&!hasOld)return toast('当前没有工坊全局主题；普通 CSS 未改变');
 try{
  if(mounted?.atelierReleaseKey){
   // Reuse the exact same confirmed visual-first CAS as the ordinary button.
   const result=await unapplyGlobalCssPreset();
   if(result?.status!=='APPLIED')return result;
  }else ++globalCssSelectionEpoch;
  // Legacy pointer is no longer the application authority. Retiring it must
  // not undo a successfully persisted canonical selection.
  if(hasOld){
   try{await window.MimaAtelierCore.unapply();}catch(e){console.warn('[Atelier] legacy pointer cleanup pending',e);}
   const visual=await applyCustomCss();
   if(visual?.status!=='APPLIED'){toast('工坊旧指针已处理，CSS 画面尚待确认；请检查当前外观');return visual;}
  }
  if(settingsTab==='appearance')refreshCssLibraryView();
  if(!mounted?.atelierReleaseKey)toast('工坊旧主题已停用；现有 CSS 预设均已保留');
  return {status:'APPLIED'};
 }catch(e){toast('停用工坊失败：'+e.message);return {status:'FAILED',error:e.message};}
}
// Only active, in-edit or in-flight CSS retains a full text in this tab.
const cssBodyRequests=new Map();let cssBodyApplyEpoch=0;
async function ensureCssBody(id){
 const existing=cssPresets.find(p=>p.id===id);
 if(!existing)throw Error('CSS 已不存在，请刷新管理列表');
 if(typeof existing.css==='string')return existing;
 if(!cssBodyRequests.has(id)){
  const task=(async()=>{
   const r=await fetchStory('/css-presets/'+encodeURIComponent(id)+'/content');
   if(!r?.success||typeof r.data?.css!=='string')throw Error(r?.msg||'CSS 正文读取失败，未覆盖原件');
   const latest=cssPresets.find(p=>p.id===id);
   if(!latest||latest.contentHash!==r.data.contentHash||latest.contentRevision!==r.data.contentRevision)
     throw Error('E_CSS_BODY_STALE: CSS 读取期间版本变化，未挂载旧正文');
   latest.css=r.data.css;
   // loadCssContent already verified these exact bytes using the async hasher.
   // Preserve the previously verified metadata identity instead of hashing the
   // same multi-MB original synchronously again for recovery bookkeeping.
   rememberVerifiedCssIdentity(latest);
   return latest;
  })().finally(()=>cssBodyRequests.delete(id));cssBodyRequests.set(id,task);
 }
 return cssBodyRequests.get(id);
}
function trimIdleCssBodies(){
 const setting=MimaStandalone.getThemeSettings?.()||{};
 const keep=new Set([setting.globalCssEnabled!==false?setting.globalCssPresetId:null,
   currentSessionData?.customCssEnabled!==false?currentSessionData?.customCssId:null,
   editorState?.type==='css-preset'?editorState.id:null]);
 for(const mounted of cssMounted.values())if(mounted?.p?.id)keep.add(mounted.p.id);
 for(const p of cssPresets)if(!keep.has(p.id)&&typeof p.css==='string')delete p.css;
}
function replaceCssCatalog(rows){
 const old=new Map(cssPresets.filter(p=>typeof p.css==='string').map(p=>[p.id,p]));
 cssPresets=rows.map(p=>{const previous=old.get(p.id);if(previous&&previous.contentHash===p.contentHash&&previous.contentRevision===p.contentRevision){const row={...p,css:previous.css};rememberVerifiedCssIdentity(row);return row;}return p;});
 trimIdleCssBodies();
}
async function reloadCssLibrary(){
 const r=await fetchStory('/css-presets/catalog');
 if(!r?.success||!Array.isArray(r.data))throw Error(r?.msg||'CSS 库读取未确认');
 replaceCssCatalog(r.data);
}
function refreshCssLibraryView(){
 const tools=qs('css-library-toolbar');if(tools)tools.innerHTML=mimaLibraryToolbar('css',cssPresets);
 const status=qs('css-current-status');if(status)status.textContent='当前聊天：'+(currentCssPreset()?.name||'未挂载')+' · '+(currentSessionData?.customCssEnabled===false?'已禁用':'已启用');
 const actions=qs('css-session-actions');if(actions)actions.innerHTML=(currentSessionData?.customCssId?'<button class="ghost-btn" onclick="unapplyCss()">取消应用</button>':'')+(currentSessionData?.customCssId&&currentSessionData?.customCssEnabled===false?'<button class="ghost-btn" onclick="reenableCss()">重新启用</button>':'');
 const recovery=qs('css-recovery-status');if(recovery)recovery.innerHTML=cssRecoveryMarkup();
 renderCssPresetLibrary(qs('css-preset-list'));
}
let globalCssSelectionEpoch=0,cssSelectionTail=Promise.resolve();
// A passive redraw is not part of the preceding selection's canonical CAS or
// its own visual acknowledgement. Keeping it in the queue's finally clause
// made a stalled redraw hold every subsequent "cancel/switch" operation.
// Explicit operations still wait for their own paint and durable commit; only
// this supersedable, post-selection refresh is detached from the mutex.
function flushCssPassiveRepaint(){
 if(cssSelectionPending||!cssPassiveRepaintPending)return;
 cssPassiveRepaintPending=false;
 void Promise.resolve().then(()=>{
  if(cssSelectionPending){cssPassiveRepaintPending=true;return;}
  return applyCustomCss({disableReconciled:true});
 }).then(result=>{
  if(result?.status==='FAILED'||result?.status==='UNKNOWN')
   console.error('[CSS passive repaint] visual refresh not confirmed',result);
 }).catch(error=>{
  console.error('[CSS passive repaint] refresh failed',error);
  toast('CSS 已保留，外观自动更新失败：'+(error?.message||String(error)));
 });
}
function queueCssSelection(action){
 cssSelectionPending++;
 const job=cssSelectionTail.then(async()=>{
  cssSelectionContext={sessionId:currentSessionId,navigation:sessionNavigationEpoch};
  try{return await action();}
  finally{
   cssSelectionContext=null;cssSelectionPending--;
   flushCssPassiveRepaint();
  }
 });
 cssSelectionTail=job.catch(()=>{});return job;
}
function cancelSupersededCssPreparation(){
 // Invalidate lazy body reads now, not after a queued multi-MB paint finishes.
 ++cssBodyApplyEpoch;cssBodyController?.abort();
 // Withdraw the candidate synchronously before abort releases pending images.
 // Its catch/finally still awaits this same rollback and settles ownership.
 if(cssPaintRollback){const restored=cssPaintRollback();cssPaintRollback=()=>restored;}
 // Never bump cssPaintEpoch here: that would suppress its settlement.
 cssPaintController?.abort();
}
function queueGlobalCssSelection(action){const intent=++globalCssSelectionEpoch;cancelSupersededCssPreparation();return queueCssSelection(()=>intent===globalCssSelectionEpoch?action(intent):{status:'STALE'});}
async function recoverCssCommit(generation,detail){
 const key=cssReceiptPage+':'+generation,surface=cssRecoveryState.unsettled.find(x=>x.key===key)?.commitIntent;
 cssRecoveryCommitResult(generation,false);
 const result=await reconcileCssRecovery();await applyCustomCss({authoritativeRepaint:true});refreshCssLibraryView();
 const saved=result.outcomes?.some(x=>x.receiptKey===key&&x.surface===surface&&x.status==='committed_visual_uncertain');
 toast(result.status==='READ_FAILED'?'CSS 保存结果尚未确认，已保留恢复记录与安全外观；可重新核对':saved?'CSS 已保存，显示安全待确认；可主动重新应用':'CSS 未提交或已被新设置替代，已读取当前保存状态：'+detail);
 return {status:result.status==='READ_FAILED'?'UNKNOWN':saved?'SAVED_VISUAL_UNCERTAIN':'FAILED',error:detail};
}
function resumeDisabledCssLayer(surface,owner=null){
 const hold=cssDisableVisualHold[surface];
 if(!hold||surface==='story'&&hold.sessionId!==owner)return;
 const tag=surface==='global'?ensureGlobalCssStyle():ensureCustomCssStyle();
 tag.textContent='';tag.media=hold.oldMedia;cssDisableVisualHold[surface]=null;
}
function applyGlobalCssPreset(id,options={}){
 if(!cssPresets.some(p=>p.id===id&&p.scope==='app'))return Promise.resolve({status:'FAILED',error:'全局样式已不存在，请刷新列表'});
 clearCssDisableIntent('global');return queueGlobalCssSelection(intent=>{resumeDisabledCssLayer('global');return commitGlobalCssPreset(id,options,intent);});
}
async function applySavedCssResource(id,target=null){
 await reloadCssLibrary();const p=cssPresets.find(x=>x.id===id);if(!p)return {status:'FAILED',error:'已保存的 CSS 未读到'};
 const globalTarget=target?.surface==='global';
 if(globalTarget&&p.scope!=='app')return {status:'STALE',error:'CSS 作用域已改变，本次全局应用未执行'};
 if(p.scope==='app')return target&&!globalTarget?{status:'STALE',error:'该 CSS 属于全局，请在外观页明确应用到全局'}:applyGlobalCssPreset(id);
 if(target&&(currentSessionId!==target.id||sessionNavigationEpoch!==target.epoch))return {status:'STALE',error:'剧情已切换，CSS 已保留在库中'};
 const owner=currentSessionId,navigation=sessionNavigationEpoch;
 if(!owner)return {status:'FAILED',error:'请先打开目标剧情'};
 const fresh=await fetchStory(`/sessions/${encodeURIComponent(owner)}/canonical-view`);
 if(!fresh?.success)return {status:'FAILED',error:fresh?.msg||'剧情保存状态读取失败'};
 if(currentSessionId!==owner||sessionNavigationEpoch!==navigation)return {status:'STALE',error:'剧情已切换'};
 if(Number(fresh.data.recordRevision)<Number(currentSessionData?.recordRevision))return {status:'STALE',error:'剧情已有更新'};
 currentSessionData=fresh.data;return applyCssPreset(id);
}
async function commitGlobalCssPreset(id,{render=true}={},intent){
 const preset=cssPresets.find(x=>x.id===id&&x.scope==='app');if(!preset)return {status:'FAILED'};
 const head=await fetchStory('/theme/css-selection-head');
 if(!head?.success)return {status:'FAILED',error:head?.msg||'全局样式保存状态读取失败'};
 if(intent!==globalCssSelectionEpoch)return {status:'STALE'};
 const expected=head.data;
 const identity=cssIdentityCached(preset);
 const retry=resumeCssAfterExplicitEnable('global',preset,null);if(!retry)return {status:'SAFETY_MODE'};
 const visual=await applyCustomCss({globalPreset:preset,commitIntent:'global',expected,retry});
 if(visual?.status!=='APPLIED'){refreshCssLibraryView();return visual;}
 if(intent!==globalCssSelectionEpoch||cssPaintEpoch!==visual.generation){cssRecoveryClearPending(visual.generation);cssPassiveRepaintPending=true;return {status:'STALE'};}
 try{
  cssRecoveryPhase(visual.generation,'commit_unknown');
  const r=await fetchStory('/theme/css-selection','POST',{expected,candidate:{globalCssPresetId:id},identity});
  if(!r.success)throw Error(r.msg||'候选全局 CSS 已变化，未保存');
 }catch(e){return recoverCssCommit(visual.generation,e.message);}
 cssRecoveryCommitResult(visual.generation,true);
 if(intent!==globalCssSelectionEpoch)return {status:'STALE',committed:true};
 if(cssPaintEpoch!==visual.generation)await applyCustomCss();
 if(render)refreshCssLibraryView();toast('已应用全局主题；内置皮肤已挂起，原主题和素材仍保留');return visual;
}
function unapplyGlobalCssPreset(){
 const intent=++globalCssSelectionEpoch;
 const tx=stageCssDisable('global');
 return queueCssSelection(()=>commitUnapplyGlobalCssPreset(intent,tx));
}
async function commitUnapplyGlobalCssPreset(intent,tx){
 if(tx.status!=='READY')return tx;
 const read=await fetchStory('/theme/css-selection-head');
 if(!read?.success){const failure={status:'UNKNOWN',error:read?.msg||'全局样式保存状态读取失败'};await settleCssDisableFailure(tx,failure);return failure;}
 const expected=read.data;
 const snapshot={globalCssPresetId:expected.globalCssPresetId||null,globalCssEnabled:expected.globalCssEnabled,selectionRevision:expected.selectionRevision};
 if(tx.status!=='READY')return tx;
 const response=await saveCssDisable('/theme/css-disable',{expected:snapshot,clearSelection:true},'global',null);
 if(response.status!=='SAVED'){
  await settleCssDisableFailure(tx,response);return response;
 }
 const finish=await finishCssDisable(tx);
 if(finish.status!=='APPLIED')return finish;
 if(intent===globalCssSelectionEpoch){refreshCssLibraryView();toast('已取消全局 CSS，原样式保留在库中，恢复所选内置主题');}
 return {status:'APPLIED',saved:true};
}

function cssScopeLabel(scope){return scope==='app'?'咪嘛馆全局 Scope（作用域）':scope==='novel'?'Novel Studio（小说工作区）':scope==='assistant'?'Assistant Studio（助手工作区）':scope==='global'?'剧情面板级 Scope（作用域）':'自定义 HTML 内容级 Scope（作用域）'}
function renderCssPresetLibrary(root){
 if(!root)return;
 const active=currentSessionData?.customCssEnabled===false?null:currentSessionData?.customCssId;
 const theme=MimaStandalone.getThemeSettings?.();
 const globalId=theme?.globalCssEnabled===false?null:theme?.globalCssPresetId;
 const list=mimaVisibleResources('css',cssPresets);
 root.replaceChildren();
 if(!list.length){root.innerHTML='<div class="mima-category-empty"><p class="row-sub">当前没有符合条件的 CSS。可以取消筛选、新建分类或导入样式。</p><div class="toolbar"><button type="button" class="primary-btn" onclick="openCssPresetEditor()">＋ 新建 CSS</button><button type="button" class="ghost-btn" onclick="chooseCssImport()">⇧ 批量导入 CSS</button></div></div>';window.MimaNativePolish?.content(root);return;}
 list.sort((a,b)=>Number(!!b.favorite)-Number(!!a.favorite)||String(a.name).localeCompare(String(b.name),'zh'));
 const groups=new Map();for(const p of list){const name=String(p.category||'未分类');if(!groups.has(name))groups.set(name,[]);groups.get(name).push(p);}
 const searching=!!mimaLibraryView.css.search.trim();
 if(!searching&&!mimaLibraryView.css.favorites&&mimaLibraryView.css.category==='all')
   for(const c of mimaCategoryEntries('css'))if(!groups.has(c.name))groups.set(c.name,[]);
 const ordered=[...groups.entries()].sort(([a],[b])=>a==='未分类'?-1:b==='未分类'?1:a.localeCompare(b,'zh'));
 const actions=document.createElement('div');actions.className='toolbar mima-css-fold-controls';
 for(const [label,open] of [['全部展开',true],['全部收起',false]]){
   const button=document.createElement('button');button.type='button';button.className='ghost-btn';button.textContent=label;
   button.addEventListener('click',()=>mimaCssFoldAll(open));actions.appendChild(button);
 }
 const counter=document.createElement('span');counter.className='row-sub';counter.textContent=`${list.length} 款 CSS · ${ordered.length} 个分类（点分类名称展开）`;actions.appendChild(counter);root.appendChild(actions);
 const drawCards=(container,items)=>{
  container.replaceChildren();
  for(const p of items){
   const global=p.scope==='app',dedicated=['novel','assistant'].includes(p.scope)||['novel','assistant'].includes(p.surface),mounted=global?p.id===globalId:!dedicated&&p.id===active;
   const row=document.createElement('div');row.className=`library-card ${mounted?'mounted':''}`;
   row.innerHTML=`<label class="mima-resource-select"><input type="checkbox" ${mimaCategorySelected.css.has(p.id)?'checked':''} data-mima-action="select"> 选择</label><div class="card-title"><span>${escapeHtml(p.name)}</span>${mounted?`<span class="tag">${global?'全局挂载':'当前 Session'}</span>`:''}</div><div class="card-desc">${escapeHtml(p.category||'未分类')} · ${cssScopeLabel(p.scope)} · ${p.contentChars??String(p.css||'').length} 字符</div><div class="card-actions mima-css-actions"><button class="${mounted?'primary-btn':'primary-btn'} mima-css-apply" data-mima-action="apply">${p.scope==='assistant'||p.surface==='assistant'?'应用到助手':p.scope==='novel'||p.surface==='novel'?'应用到当前小说':global?(mounted?'重新应用':'应用到全局'):mounted?(currentSessionData?.customCssEnabled===false?'启用':'重新应用'):'应用到聊天'}</button><button class="ghost-btn mima-css-edit" data-mima-action="edit">编辑</button><button class="ghost-btn mima-css-star" title="${p.favorite?'取消收藏':'收藏'}" aria-label="${p.favorite?'取消收藏':'收藏'} ${escapeHtml(p.name)}" data-mima-action="favorite">${p.favorite?'★':'☆'}</button><button type="button" class="ghost-btn mima-css-more" aria-expanded="false" aria-label="更多操作 ${escapeHtml(p.name)}">⋯</button><div class="mima-css-more-menu hidden"><button type="button" data-mima-action="duplicate">复制预设</button><button type="button" data-mima-action="export">导出 CSS</button>${(p.contentChars??String(p.css||'').length)>200000&&mounted?`<button type="button" onclick="${global?'unapplyGlobalCssPreset':'unapplyCss'}()">停用大型 CSS</button>`:''}<button type="button" class="mima-css-danger" data-mima-action="delete">删除 CSS…</button></div></div>`;
   mimaBindResourceActions(row,{select:el=>mimaCategorySelect('css',p.id,el.checked),apply:()=>global?applyGlobalCssPreset(p.id):applyCssPreset(p.id),edit:()=>openCssPresetEditor(p.id),favorite:()=>mimaToggleFavorite('css',p.id),duplicate:()=>duplicateCssPreset(p.id),export:()=>exportCssPreset(p.id),delete:()=>deleteCssPreset(p.id)});
   const more=row.querySelector('.mima-css-more'),menu=row.querySelector('.mima-css-more-menu');
   const hideMenu=target=>{
     target.classList.add('hidden');target.classList.remove('flip-up');target.style.maxHeight='';
     const card=target.closest('.library-card');card?.classList.remove('mima-css-menu-open');
     card?.closest('.mima-css-category-fold')?.classList.remove('mima-css-menu-open');
     target.previousElementSibling?.setAttribute('aria-expanded','false');
   };
   const hide=()=>hideMenu(menu);
   more.onclick=()=>{const shouldOpen=menu.classList.contains('hidden');
     root.querySelectorAll('.mima-css-more-menu:not(.hidden)').forEach(hideMenu);
     if(!shouldOpen)return;
     menu.classList.remove('hidden');more.setAttribute('aria-expanded','true');
     row.classList.add('mima-css-menu-open');
     row.closest('.mima-css-category-fold')?.classList.add('mima-css-menu-open');
     const viewport=qs('settings-content')?.getBoundingClientRect();
     const bound=viewport||{top:0,bottom:window.innerHeight};
     const rect=menu.getBoundingClientRect(),anchor=more.getBoundingClientRect();
     const below=Math.min(bound.bottom,window.innerHeight)-anchor.bottom-8;
     const above=anchor.top-Math.max(bound.top,0)-8;
     if(rect.height>below&&above>below)menu.classList.add('flip-up');
     menu.style.maxHeight=Math.max(88,Math.floor(Math.max(below,above)))+'px';
   };
   row.addEventListener('focusout',e=>{if(!row.contains(e.relatedTarget))hide();});
   row.addEventListener('keydown',e=>{if(e.key==='Escape'&&!menu.classList.contains('hidden')){e.preventDefault();e.stopPropagation();hide();more.focus();}});
   container.appendChild(row);
  }
 };
 for(const [name,items] of ordered){
   const detail=document.createElement('details');detail.className='mima-css-category-fold';detail.dataset.cssGroup=name;
   const selected=items.some(p=>p.id===active||p.id===globalId);
   const defaultOpen=selected||name===ordered[0]?.[0];
   detail.open=searching||mimaLibraryView.css.category!=='all'||mimaCssFoldOpen(name,defaultOpen);
   const summary=document.createElement('summary');summary.className='mima-css-category-title';summary.title='点击展开或收起这一分类';
   const label=document.createElement('strong');label.textContent=name;
   const count=document.createElement('span');count.className='mima-css-category-count';count.textContent=`${items.length} 款`;
   summary.append(label,count);
   if(selected){const chip=document.createElement('span');chip.className='tag';chip.textContent='当前使用';summary.appendChild(chip);}
   detail.appendChild(summary);
   const cards=document.createElement('div');cards.className='card-grid css-preset-grid mima-css-category-cards';detail.appendChild(cards);
   if(detail.open)drawCards(cards,items);
   detail.addEventListener('toggle',()=>{
     if(!searching)mimaCssFoldRemember(name,detail.open);
     if(detail.open){if(!cards.childElementCount)drawCards(cards,items);}
     else cards.replaceChildren();
   });
   root.appendChild(detail);
 }
 window.MimaNativePolish?.content(root);
}
async function openCssPresetEditor(id=null){if(id){const meta=cssPresets.find(p=>p.id===id);if(meta&&(meta.contentChars??0)<=200000&&typeof meta.css!=='string')try{await ensureCssBody(id)}catch(e){return toast('CSS 正文未载入：'+e.message)}}const p=id?cssPresets.find(x=>x.id===id):{name:'',css:'',scope:'story'};const giant=(p?.contentChars??String(p?.css||'').length)>200000;editorState={type:'css-preset',id,giant,loaded:!giant};qs('editor-title').textContent=id?`编辑 CSS · ${p?.name||''}`:'新建 CSS Preset（CSS 预设）';qs('editor-eyebrow').textContent='CSS PRESET（CSS 预设）';qs('editor-body').innerHTML=`<div class="form-grid"><div class="form-full"><label class="form-label">名称</label><input id="css-pre-name" class="field" value="${escapeHtml(p?.name||'')}"></div><div class="form-full"><label class="form-label">分类</label><input id="css-pre-category" class="field" list="mima-css-category-choices" value="${escapeHtml(p?.category||'未分类')}"><datalist id="mima-css-category-choices">${mimaCategoryEntries('css').map(c=>`<option value="${escapeHtml(c.name)}"></option>`).join('')}</datalist></div><div class="form-full"><label class="form-label">Scope（作用域）</label><select id="css-pre-scope" class="field"><option value="story" ${p?.scope==='story'||!p?.scope?'selected':''}>自定义 HTML / 剧情内容（最安全）</option><option value="global" ${p?.scope==='global'?'selected':''}>剧情聊天区域</option><option value="app" ${p?.scope==='app'?'selected':''}>咪嘛馆全局 UI + HTML（全局二改）</option><option value="novel" ${p?.scope==='novel'?'selected':''}>Novel Studio（小说）</option><option value="assistant" ${p?.scope==='assistant'?'selected':''}>Assistant Studio（助手）</option></select><div class="row-sub">“咪嘛馆全局”会按原样应用 CSS，可修改顶栏、设置中心、输入框和剧情 HTML；若样式把 UI 隐藏，请重新打开页面后在外观里点“🚑 临时禁用”；极端情况下可在网址末尾加 <code>?noCss=1</code> 进入 CSS 安全模式。</div></div><div class="form-full">${giant?`<div class="row-sub" style="padding:12px;border:1px solid currentColor">这个 CSS 有 ${(p.contentChars??String(p.css||'').length).toLocaleString()} 字符，默认不加载正文以保护手机。可以直接修改名称、分类或作用域并保存，CSS 原文保持不变。<button type="button" class="ghost-btn" onclick="mimaLoadLargeCssForEdit()">确认后加载巨型 CSS</button></div>`:''}<label class="form-label">CSS（样式）</label><textarea id="css-pre-code" class="field textarea tall css-code-editor" spellcheck="false" ${giant?'disabled':''} placeholder="/* 直接写 CSS，不用 <style> */&#10;system, .status-card { padding: 12px; border-radius: 16px; }">${giant?'':escapeHtml(p?.css||'')}</textarea></div></div>`;setupEditorButtons(id?()=>deleteCssPreset(id):null,saveCssPresetEditor);showEditorModal()}
async function mimaLoadLargeCssForEdit(){
 if(editorState?.type!=='css-preset'||!editorState.giant)return;
 const p=cssPresets.find(x=>x.id===editorState.id);
 if(!p)return toast('原始 CSS 已不存在；未改变任何数据');
 if(!confirm(`确定加载 ${(p.contentChars??0).toLocaleString()} 字符 CSS？低内存手机可能卡顿。`))return;
 try{const source=await ensureCssBody(p.id);
  if(editorState?.id!==p.id)return;
  qs('css-pre-code').disabled=false;qs('css-pre-code').value=source.css;editorState.loaded=true;
  const initial=editorInitialForm?.find(field=>field[0]==='css-pre-code');if(initial)initial[1]=source.css;
 }catch(error){toast('CSS 正文未载入：'+error.message)}
}
async function saveCssPresetEditor(){
 const original=editorState?.id?cssPresets.find(x=>x.id===editorState.id):null;
 if(editorState?.giant&&!editorState.loaded&&!original)return toast('CSS 原件不存在，拒绝保存空正文');
 const wantedScope=qs('css-pre-scope').value;
 const scope=['story','global','app','novel','assistant'].includes(wantedScope)?wantedScope:'story';
 const surface=scope==='novel'?'novel':scope==='assistant'?'assistant':scope==='app'?'global':'chat';
 const writingCss=!editorState?.giant||editorState.loaded;
 const nextCss=writingCss?stripEmbeddedStyleTags(qs('css-pre-code').value):undefined;
 const body={name:qs('css-pre-name').value.trim()||'未命名 CSS（样式）',
  category:(qs('css-pre-category').value||'未分类').trim().slice(0,60),scope,surface,
  ...(writingCss?{css:nextCss}:{}),
  atelierReleaseKey:original&&scope===original.scope&&surface===original.surface&&
   (!writingCss||nextCss===original.css)?original.atelierReleaseKey||'':''};
 const selectedGlobal=MimaStandalone.getThemeSettings?.();
 const active=!!original&&(currentSessionData?.customCssId===original.id||
  selectedGlobal?.globalCssEnabled!==false&&selectedGlobal?.globalCssPresetId===original.id);
 const contentChanged=!!original&&(
  scope!==original.scope||surface!==original.surface||body.atelierReleaseKey!==(original.atelierReleaseKey||'')||
  (writingCss&&nextCss!==original.css));
 const saveAsNew=active&&contentChanged;
 if(saveAsNew&&!writingCss){try{body.css=(await ensureCssBody(original.id)).css;}catch(error){return toast('无法读取原 CSS，未另存：'+error.message)}}
 if(saveAsNew)body.name=body.name+' · 未启用修改';
 let forked=saveAsNew;
 let res=await fetchStory(editorState.id&&!saveAsNew?`/css-presets/${encodeURIComponent(editorState.id)}`:'/css-presets',editorState.id&&!saveAsNew?'PATCH':'POST',body);
 if(!res?.success&&res?.code==='E_CSS_REFERENCED_FORK_REQUIRED'&&original&&contentChanged){
  // Another story/tab may have mounted this exact CSS after the editor opened.
  // Never retry PATCH: copy once as a new inert resource without its old ID.
  if(typeof body.css!=='string'){try{body.css=(await ensureCssBody(original.id)).css;}catch(error){return toast('无法读取原 CSS，未另存：'+error.message)}}
  forked=true;res=await fetchStory('/css-presets','POST',{...body,name:body.name+' · 未启用修改'});
 }
 if(!res?.success)return toast(res?.msg||'保存 CSS 失败');const saved=res.data;closeEditor();await reloadCssLibrary();refreshCssLibraryView();toast(forked?`已另存「${saved.name}」，原 CSS 及其它剧情保持不变；新预设未启用`:`CSS 预设「${saved.name}」已保存到库，未自动启用；当前外观保持不变`)}
let storyCssSelectionEpoch=0;
function applyCssPreset(id){
 const dedicated=cssPresets.find(x=>x.id===id);
 if(!dedicated)return Promise.resolve({status:'FAILED',error:'样式已不存在，请刷新列表'});
 if(dedicated?.scope==='assistant'||dedicated?.surface==='assistant')return MimaAssistantStudio.applyCssPreset(id);
 if(dedicated?.scope==='novel'||dedicated?.surface==='novel')return MimaNovelStudio.applyCssPreset(id);
 if(cssPresets.find(x=>x.id===id)?.scope==='app')return applyGlobalCssPreset(id);
 const intent=++storyCssSelectionEpoch,owner=currentSessionId;
 clearCssDisableIntent('story',owner);cancelSupersededCssPreparation();
 const navigation=sessionNavigationEpoch;
 return queueCssSelection(()=>{if(intent!==storyCssSelectionEpoch||owner!==currentSessionId||navigation!==sessionNavigationEpoch)return {status:'STALE'};resumeDisabledCssLayer('story',owner);return commitStoryCssPreset(id,intent,owner);});
}
async function commitStoryCssPreset(id,intent,owner){
 const p=cssPresets.find(x=>x.id===id);if(!p)return {status:'FAILED',error:'CSS 不存在'};
 if(!isStoryCss(p))return {status:'STALE',error:'请选择剧情外观；助手和小说有各自独立的外观入口'};
 const old=currentSessionData,navigation=sessionNavigationEpoch;
 if(!owner||old?.id!==owner)return {status:'STALE'};
 const expected={recordRevision:old.recordRevision,customCssId:old.customCssId||null,customCssEnabled:old.customCssEnabled,customCssSelectionRevision:Number(old.customCssSelectionRevision)||0};
 const identity=cssIdentityCached(p);
 const retry=resumeCssAfterExplicitEnable('story',p,owner);if(!retry)return {status:'SAFETY_MODE'};
 const visual=await applyCustomCss({sessionPreset:p,commitIntent:'story',expected,retry});
 if(visual?.status!=='APPLIED'){refreshCssLibraryView();return visual;}
 const valid=()=>intent===storyCssSelectionEpoch&&cssPaintEpoch===visual.generation&&currentSessionId===owner&&sessionNavigationEpoch===navigation&&(currentSessionData?.customCssId||null)===(expected.customCssId||null)&&(currentSessionData?.customCssEnabled!==false)===(expected.customCssEnabled!==false)&&
  cssPresets.some(x=>x.id===id&&cssIdentityCached(x)===identity);
 if(!valid()){cssRecoveryClearPending(visual.generation);cssPassiveRepaintPending=true;return {status:'STALE'};}
 cssRecoveryPhase(visual.generation,'commit_unknown');
 let res;try{res=await fetchStory(`/sessions/${encodeURIComponent(owner)}/css-selection`,'POST',{expected,candidate:{customCssId:id,customCssEnabled:true},identity});}catch(error){res={success:false,msg:error?.message||String(error)};}
 if(!res?.success){
  return recoverCssCommit(visual.generation,res?.msg||'存储拒绝');
 }
 cssRecoveryCommitResult(visual.generation,true);
 if(currentSessionId===owner&&sessionNavigationEpoch===navigation&&Number(res.data.recordRevision)>=Number(currentSessionData?.recordRevision||0))currentSessionData=res.data;
 if(intent!==storyCssSelectionEpoch||currentSessionId!==owner||sessionNavigationEpoch!==navigation)return {status:'STALE',committed:true};
 if(cssPaintEpoch!==visual.generation)await applyCustomCss();
 try{await refreshSessionSummaryList()}catch(e){console.error('CSS 选择保存后列表刷新失败',e)}
 refreshCssLibraryView();toast('已应用并保存当前剧情 CSS');return visual;
}
function unapplyCss(){
 const intent=++storyCssSelectionEpoch,owner=currentSessionId,navigation=sessionNavigationEpoch;
 if(!owner||currentSessionData?.id!==owner)return Promise.resolve({status:'FAILED',error:'请先打开剧情'});
 const tx=stageCssDisable('story',owner);
 return queueCssSelection(async()=>{
  if(tx.status!=='READY')return tx;
  const read=await fetchStory(`/sessions/${encodeURIComponent(owner)}/css-selection-head`);
  if(!read?.success){const failure={status:'UNKNOWN',error:read?.msg||'原剧情样式保存状态读取失败'};await settleCssDisableFailure(tx,failure);return failure;}
  const expected=read.data;
  const response=await saveCssDisable(`/sessions/${encodeURIComponent(owner)}/css-disable`,{expected,clearSelection:true},'story',owner);
  if(response.status!=='SAVED'){await settleCssDisableFailure(tx,response);return response;}
  if(currentSessionId===owner&&navigation===sessionNavigationEpoch&&response.canonical)currentSessionData=response.canonical;
  const finish=await finishCssDisable(tx);
  if(finish.status!=='APPLIED')return finish;
  if(intent===storyCssSelectionEpoch&&owner===currentSessionId&&navigation===sessionNavigationEpoch){refreshCssLibraryView();toast('当前剧情已取消 CSS，样式原件仍保留在库中');}
  return {status:'APPLIED',saved:true};
 });
}

// Disabling must not compile the other CSS layer (which may itself be broken),
// nor persist a success before the target style is visibly disconnected.
// The high-priority exit has NO await before detaching the stylesheet.
// media=not all changes the cascade without re-parsing multi-MB source text.
function beginCssDisableIntent(surface,sessionId,existing){
 const targets=new Map(),add=(p,revision)=>{if(p?.id)targets.set(p.id+':'+revision,{id:p.id,hash:p.contentHash||null,selectionRevision:revision});};
 const theme=MimaStandalone.getThemeSettings?.()||{},revision=surface==='global'?Number(theme.selectionRevision)||0:Number(currentSessionData?.customCssSelectionRevision)||0;
 add(cssPresets.find(p=>p.id===(surface==='global'?theme.globalCssPresetId:currentSessionData?.customCssId)),revision);add(existing?.p,revision);
 for(const tx of [cssRecoveryState.pending,...cssRecoveryState.unsettled].filter(Boolean)){
  if(tx.commitIntent!==surface||tx.phase!=='commit_unknown'||surface==='story'&&tx.sessionId!==sessionId)continue;
  const candidate=tx.candidates?.[surface];if(!candidate?.id)continue;
  const expectedRevision=surface==='global'?Number(tx.expected?.selectionRevision)||0:Number(tx.expected?.customCssSelectionRevision)||0;
  add(cssPresets.find(p=>p.id===candidate.id),expectedRevision+1);
 }
 clearCssDisableIntent(surface,sessionId);
 const receipt={key:cssReceiptPage+':disable:'+String(surface)+':'+String(Date.now())+':'+Math.random().toString(36).slice(2),surface,sessionId,
  targets:[...targets.values()],status:'pending'};
 cssRecoveryState.disables.push(receipt);cssDisableLocal.add(receipt.key);cssRecoverySave();return receipt;
}
async function reconcileCssDisableIntents(force=false){
 if(cssDisableReconcileTask)return cssDisableReconcileTask;
 const jobs=cssRecoveryState.disables.filter(x=>!cssDisableLocal.has(x.key)&&(force||!cssDisableChecked.has(x.key)));
 if(!jobs.length)return {status:'SETTLED'};
 const work=async()=>{
  const outcomes=[];
  for(const receipt of jobs){
   if(!cssRecoveryState.disables.includes(receipt))continue;
   cssDisableChecked.add(receipt.key);
   const surface=receipt.surface,owner=receipt.sessionId;
   try{
    const path=surface==='global'?'/theme/css-selection-head':`/sessions/${encodeURIComponent(owner)}/css-selection-head`;
    const read=await fetchStory(path);if(!read?.success)throw Error(read?.msg||'关闭状态未能读取');
    const head=read.data,id=surface==='global'?head.globalCssPresetId:head.customCssId,enabled=surface==='global'?head.globalCssEnabled:head.customCssEnabled;
    let canonical=null;
    if(enabled!==false||id){
     const revision=surface==='global'?head.selectionRevision:Number(head.customCssSelectionRevision)||0;
     const target=receipt.targets.find(x=>x.id===id&&x.selectionRevision===revision);
     const catalog=target?await MimaLocalStore.loadCssCatalog():null;
     const preset=catalog?.find(p=>p.id===id);
     // A later choice or edited source in another tab supersedes this close.
     if(!target||!target.hash||preset?.contentHash!==target.hash){
      cssRecoveryState.disables=cssRecoveryState.disables.filter(x=>x!==receipt);outcomes.push({surface,status:'SUPERSEDED'});continue;
     }
     if(!cssRecoveryState.disables.includes(receipt))continue;
     const response=await saveCssDisable(surface==='global'?'/theme/css-disable':`/sessions/${encodeURIComponent(owner)}/css-disable`,{expected:head,clearSelection:true},surface,owner);
     if(response.status!=='SAVED')throw Error(response.error||'关闭状态未能保存');
     canonical=response.canonical;
    }
    if(surface==='story'&&currentSessionId===owner){
     if(!canonical){const fresh=await fetchStory(`/sessions/${encodeURIComponent(owner)}/canonical-view`);if(!fresh?.success)throw Error(fresh?.msg||'关闭已保存，剧情显示状态未能读取');canonical=fresh.data;}
     if(Number(canonical.recordRevision)>=Number(currentSessionData?.recordRevision||0))currentSessionData=canonical;
    }
    cssRecoveryState.disables=cssRecoveryState.disables.filter(x=>x!==receipt);outcomes.push({surface,status:'SAVED'});
   }catch(error){receipt.status='unknown';receipt.error=String(error.message||error).slice(0,250);outcomes.push({surface,status:'UNKNOWN'});}
  }
  cssRecoverySave();return {status:outcomes.some(x=>x.status==='UNKNOWN')?'UNKNOWN':'RECONCILED',outcomes};
 };
 const task=cssSelectionContext?work():queueCssSelection(work);cssDisableReconcileTask=task;
 try{return await task;}finally{if(cssDisableReconcileTask===task)cssDisableReconcileTask=null;}
}
function stageCssDisable(surface,sessionId=null){
 ++cssBodyApplyEpoch;
 const owner=surface==='story'?sessionId:null,hold={sessionId:owner,token:Symbol('css-disable')};
 if(surface==='story'&&currentSessionId!==owner)return {status:'STALE'};
 // Cancel the entire tentative two-layer paint, before capturing either
 // layer or suppressing its media. The other layer must keep its last
 // committed text and image leases, not an unsaved candidate.
 cancelSupersededCssPreparation();
 const tag=surface==='global'?ensureGlobalCssStyle():ensureCustomCssStyle();
 hold.oldMedia=cssDisableVisualHold[surface]?.oldMedia??tag.media;
 const existing=cssMounted.get(tag.id),theme=surface==='global'?(MimaStandalone.getThemeSettings?.()||{}):null;
 const tx={status:'READY',surface,sessionId:owner,hold,tag,existing,theme,
  oldText:existing?.css??tag.textContent,oldMedia:hold.oldMedia,oldThemeCache:lastCssThemeSettings};
 cssDisableVisualHold[surface]=hold;
 // Keep the current paint generation's rollback until its own catch
 // settles. If visual_ready already completed, the epoch invalidates that
 // uncommitted selection and the queued canonical repaint repairs it.
 cssPaintIdentity=null;cssPassiveRepaintPending=true;
 if(!cssPaintRollback)++cssPaintEpoch;
 tag.media='not all';
 syncReadingPaperAppearance();
 tx.receipt=beginCssDisableIntent(surface,owner,existing);
 window.MimaThemeCanvas?.requestSync();
 r19Lifecycle('css_disable_visual',{surface,sessionId:owner});
 toast('CSS 已临时隐藏，正在保存关闭状态…');
 return tx;
}
async function finishCssDisable(tx){
 if(tx.receipt){cssDisableLocal.delete(tx.receipt.key);cssRecoveryState.disables=cssRecoveryState.disables.filter(x=>x.key!==tx.receipt.key);cssRecoverySave();}
 if(cssDisableVisualHold[tx.surface]!==tx.hold)return {status:'STALE',saved:true,reason:'newer-css-disable-owns-sheet'};
 if(tx.surface==='story'&&currentSessionId!==tx.sessionId){cssDisableVisualHold.story=null;return {status:'STALE',saved:true,reason:'session-changed'};}
 // Keep the sheet disconnected until its full text is cleared.
 tx.tag.textContent='';tx.tag.media=tx.oldMedia;
 cssDisableVisualHold[tx.surface]=null;
 if(tx.surface==='global'){
  lastCssThemeSettings={...tx.theme,globalCssPresetId:null,globalCssEnabled:false};
  window.MimaInteraction?.apply?.(null);
 }
 window.MimaThemeCanvas?.sync();
 cssMounted.get(tx.tag.id)?.result?.release?.();cssMounted.delete(tx.tag.id);
 syncReadingPaperAppearance();
 try{
  if(tx.surface==='global'){
   const accepted=await window.MimaAtelierCore?.syncGlobalAppearance?.(null,{allowLegacy:false});
   if(accepted===false)throw Error('工坊预览仍占用全局外观');
   MimaThemeEngine?.apply?.(MimaStandalone.getThemeSettings?.()||lastCssThemeSettings);
  }
  window.MimaAtelierCore?.releaseAssets?.(tx.surface==='global'?'library-global':'library-session');
  MimaFontManager?.refreshUrlFontUsage?.();
  return {status:'APPLIED',saved:true};
 }catch(error){
  // The canonical selection is already disabled. Do not report a complete
  // visual success if the original built-in appearance failed to resume.
  console.error('[CSS disable] post-commit visual cleanup',error);
  toast('CSS 已保存关闭，但工坊外观同步失败：'+(error?.message||String(error)));
  return {status:'SAVED_VISUAL_UNCERTAIN',saved:true,error:error?.message||String(error)};
 }
}
async function settleCssDisableFailure(tx,response){
 if(tx.receipt){cssDisableLocal.delete(tx.receipt.key);if(response.status==='FAILED')cssRecoveryState.disables=cssRecoveryState.disables.filter(x=>x.key!==tx.receipt.key);else{tx.receipt.status='unknown';tx.receipt.error=String(response.error||'保存结果未确认').slice(0,250);cssDisableChecked.add(tx.receipt.key);}cssRecoverySave();}
 if(cssDisableVisualHold[tx.surface]!==tx.hold)return;
 if(tx.surface==='story'&&currentSessionId!==tx.sessionId){cssDisableVisualHold.story=null;return;}
 if(response.status==='FAILED'){
  // The original text was never removed; restoring media is instant.
  tx.tag.textContent=tx.oldText;
  tx.tag.media=tx.oldMedia;
  cssDisableVisualHold[tx.surface]=null;
  syncReadingPaperAppearance();
  window.MimaThemeCanvas?.sync();
  lastCssThemeSettings=tx.oldThemeCache;
  MimaFontManager?.refreshUrlFontUsage?.();
  toast('CSS 关闭未保存，已恢复原画面：'+(response.error||'保存冲突'));
 }else{
  // Unknown transaction result must remain visually hidden until explicitly
  // reconciled with the small authoritative selection head.
  toast('CSS 已临时隐藏，持久状态待确认；可核对状态或进入 ?noCss=1 安全模式');
 }
 refreshCssLibraryView();
}
async function saveCssDisable(path,body,surface,owner){
 let r;
 try{r=await fetchStory(path,'POST',body);}catch(error){r={success:false,msg:error?.message||String(error)};}
 if(r?.success)return {status:'SAVED',canonical:r.data};
 // A lost response is not proof of a failed transaction. Re-read the full
 // canonical snapshot, including CSS identity, before any visual rollback.
 try{
  const read=surface==='global'?await fetchStory('/theme/css-selection-head'):
    await fetchStory(`/sessions/${encodeURIComponent(owner)}/canonical-view`);
  if(!read?.success)throw Error(read?.msg||'独立资料校验失败');
  const canonical=read.data;
  if(!canonical)return {status:'UNKNOWN',error:'原剧情未读到'};
  if(surface==='global'?canonical.globalCssEnabled===false&&!canonical.globalCssPresetId:canonical.customCssEnabled===false&&!canonical.customCssId){
   return {status:'SAVED',canonical};
  }
  const expected=body.expected||{};
  const unchanged=surface==='global'?
   (canonical.globalCssPresetId||null)===(expected.globalCssPresetId||null)&&(canonical.globalCssEnabled!==false)===(expected.globalCssEnabled!==false)&&(expected.selectionRevision===undefined||canonical.selectionRevision===expected.selectionRevision):
   (canonical.customCssId||null)===(expected.customCssId||null)&&(canonical.customCssEnabled!==false)===(expected.customCssEnabled!==false)&&canonical.recordRevision===expected.recordRevision;
  return {status:unchanged?'FAILED':'UNKNOWN',error:r?.msg||'其它窗口已改变 CSS 选择',canonical};
 }catch(error){return {status:'UNKNOWN',error:error?.message||String(error)};}
}


async function emergencyDisableCss(){
 // Disarm in-flight asynchronous CSS paints BEFORE removing styles. A failed
 // storage operation must never turn this temporary visual rescue into a lie.
 const owner=currentSessionId,navigation=sessionNavigationEpoch;
 ++globalCssSelectionEpoch;++storyCssSelectionEpoch;cssDisableVisualHold.story=null;cssDisableVisualHold.global=null;emergencyCssVisualBypass=true;window.MimaCssRecoveryBypass=true;
 // Never discard an in-flight rollback while it still owns the sheets. Its
 // completion must not be able to revive the candidate AFTER rescue closes.
 const interruptedPaint=cssPaintPromise;
 cancelSupersededCssPreparation();cssPaintIdentity=null;
 const rescueTags=[ensureCustomCssStyle(),ensureGlobalCssStyle()];
 // Media suppression remains effective even if an older asynchronous rollback
 // briefly writes its stylesheet text before that transaction settles.
 for(const tag of rescueTags){tag.media='not all';tag.textContent='';}
 window.MimaReadingPaper?.suspend();
 window.MimaThemeCanvas?.sync();try{window.MimaAtelierCore?.disabled?.();}catch(e){console.error('[CSS rescue] atelier disable',e)}window.MimaNovelStudio?.releaseNovelCssForRescue?.();
 const novel=qs('novel-project-custom-css');if(novel)novel.textContent='';MimaThemeEngine?.apply?.(MimaStandalone.getThemeSettings());
 toast('🚑 已在当前页面临时隐藏自定义 CSS，正在保存停用设置…');
 return queueCssSelection(async()=>{
 // The rollback belongs to the old paint. Settle it once, then clear the
 // sheets for good and release only its already-retired asset leases.
 try{await interruptedPaint;}catch(error){console.error('[CSS rescue] interrupted paint',error);}
 for(const tag of rescueTags){tag.textContent='';tag.media='';}
 window.MimaThemeCanvas?.sync();
 try{window.MimaAtelierCore?.disabled?.();}catch(error){console.error('[CSS rescue] post-rollback atelier disable',error);}
 for(const x of cssMounted.values())x.result?.release?.();cssMounted.clear();
 let sessionSaved=!owner,globalSaved=false;const failures=[];
 try{if(owner){const r=await fetchStory(`/sessions/${encodeURIComponent(owner)}/css-disable`,'POST',{});sessionSaved=!!r?.success;if(sessionSaved&&currentSessionId===owner&&sessionNavigationEpoch===navigation)currentSessionData=r.data;if(!sessionSaved)failures.push('剧情：'+(r?.msg||'保存未确认'));}}
 catch(e){failures.push(`剧情：${e.code||''} ${e.message}`);console.error('[CSS rescue] session persistence failed',e);}
 try{const r=await fetchStory('/theme/css-disable','POST',{});globalSaved=!!r?.success;if(!globalSaved)failures.push(`全局：${r?.code||''} ${r?.msg||'保存未确认'}`);}
 catch(e){failures.push(`全局：${e.code||''} ${e.message}`);console.error('[CSS rescue] global persistence failed',e);}
 try{if(settingsTab==='appearance')renderAppearanceTab(qs('settings-content'));}catch(e){console.error('[CSS rescue] settings refresh failed',e);}
 if(sessionSaved&&globalSaved)toast('🚑 CSS 已在当前页隐藏，剧情及全局停用均已保存');
 else toast(`⚠️ 当前页已隐藏 CSS；剧情${sessionSaved?'已保存':'未保存'}，全局${globalSaved?'已保存':'未保存'}。刷新可能恢复未保存部分；可用 ?noCss=1 进入。${failures.join('；')}`);
 return {visualHidden:true,sessionSaved,globalSaved,failures};
 });
}
async function reenableCss(){const id=currentSessionData?.customCssId;if(!id)return;const result=await applyCssPreset(id);if(settingsTab==='appearance'&&isSettingsOpen())await renderSettings();return result;}
async function duplicateCssPreset(id){let p;
 try{p=await ensureCssBody(id)}catch(e){return toast('无法复制 CSS：'+e.message)}
 const res=await fetchStory('/css-presets','POST',{name:`${p.name} · 副本`,css:p.css,scope:p.scope,surface:p.surface,category:p.category,atelierReleaseKey:p.atelierReleaseKey||'',favorite:false});if(res.success){await reloadCssLibrary();refreshCssLibraryView();toast('CSS Preset（CSS 预设）已复制')}else toast(res.msg||'复制失败')}
async function deleteCssPreset(id){if(!confirm('删除这个 CSS Preset（CSS 预设）？挂载它的 Session（剧情会话）会自动取消应用。'))return;const res=await fetchStory(`/css-presets/${encodeURIComponent(id)}`,'DELETE');if(!confirmedSingleDelete(res,id))return toast(res.msg||'CSS 删除未确认，请刷新列表');closeEditor();await reloadCssLibrary();if(currentSessionId){const fresh=await fetchStory('/sessions/'+encodeURIComponent(currentSessionId));if(fresh?.success)currentSessionData=fresh.data;else return toast('CSS 已删除；当前剧情状态重新读取失败，请重新打开剧情');}await applyCustomCss();refreshCssLibraryView()}
function chooseCssImport(){const input=qs('css-file-input');input.value='';input.click();}
function importCssFiles(fileList){
 const files=Array.from(fileList||[]).filter(Boolean);if(!files.length)return;
 const previous=document.querySelector('dialog.mima-css-batch-import[open]');if(previous)return toast('请先完成或取消当前批量导入');
 const revision=MimaStandalone.getAppearanceRevision();
 if(!Number.isSafeInteger(revision)||revision<0)return toast('CSS 库修订号未核实，请重新打开外观设置');
 const scopeOptions=[['app','咪嘛馆全局'],['global','剧情聊天区域'],['story','剧情正文 HTML'],['novel','小说工作室'],['assistant','助手工作室']];
 const scopeNames=new Map(scopeOptions);
 const existing=[...new Set(['未分类',...mimaCategoryEntries('css').map(c=>c.name)])];
 const stagedCategories=[];
 const rows=files.map(file=>({file,selected:true,scope:'app',category:'未分类'}));
 const dialog=document.createElement('dialog');dialog.className='mima-css-batch-import';dialog.setAttribute('aria-label','批量导入 CSS 主题');
 const title=document.createElement('h3');title.textContent=`批量导入 CSS · ${files.length} 份`;
 const explanation=document.createElement('p');explanation.className='row-sub';
 explanation.textContent='本次导入下列全部文件。复选框只用于选择「批量设置分类／作用域」的对象，不控制导入数量；清空勾选也不会跳过导入。每份文件之前设置的分类会保留，保存前可检查下方摘要。';
 const controls=document.createElement('div');controls.className='mima-css-import-controls';
 const makeLabel=(title,control)=>{const label=document.createElement('label');const text=document.createElement('span');text.textContent=title;label.append(text,control);return label;};
 const categorySelect=document.createElement('select');categorySelect.className='field';categorySelect.setAttribute('aria-label','要批量分配的分类');
 const addCategory=name=>{const option=new Option(name,name);categorySelect.add(option);categorySelect.value=name;};
 existing.forEach(addCategory);categorySelect.value='未分类';
 const scopeSelect=document.createElement('select');scopeSelect.className='field';scopeSelect.setAttribute('aria-label','要批量分配的作用域');
 for(const [value,label] of scopeOptions)scopeSelect.add(new Option(label,value));
 const applyGroup=document.createElement('button');applyGroup.type='button';applyGroup.className='primary-btn';applyGroup.textContent='设置到所选文件';
 const newCategory=document.createElement('button');newCategory.type='button';newCategory.className='ghost-btn';newCategory.textContent='＋ 新建分类';
 controls.append(makeLabel('目标分类',categorySelect),newCategory,makeLabel('作用域',scopeSelect),applyGroup);
 const selection=document.createElement('div');selection.className='mima-css-import-select-actions';
 const selectAll=document.createElement('button');selectAll.type='button';selectAll.className='ghost-btn';selectAll.textContent='全选分组目标';
 const clear=document.createElement('button');clear.type='button';clear.className='ghost-btn';clear.textContent='清空分组勾选';
 const count=document.createElement('span');count.className='row-sub';count.setAttribute('role','status');
 selection.append(selectAll,clear,count);
 const list=document.createElement('div');list.className='mima-css-import-file-list';list.setAttribute('role','group');list.setAttribute('aria-label','本次全部导入文件；复选框仅决定批量设置的目标');
 const status=document.createElement('p');status.className='mima-css-import-status row-sub';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const actions=document.createElement('div');actions.className='mima-css-import-actions';
 const cancel=document.createElement('button');cancel.type='button';cancel.className='ghost-btn';cancel.textContent='取消';
 const save=document.createElement('button');save.type='button';save.className='primary-btn';save.textContent=`保存全部 ${rows.length} 份到 CSS 库`;actions.append(cancel,save);
 const rowWidgets=[];let busy=false;
 const update=()=>{const total=rows.filter(x=>x.selected).length;
   count.textContent=`分组目标 ${total}/${rows.length} · 导入全部 ${rows.length} 份`; save.disabled=busy;applyGroup.disabled=busy||!total;};
 for(const record of rows){
   const label=document.createElement('label');label.className='mima-css-import-file';
   const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.checked=true;checkbox.setAttribute('aria-label','将 '+record.file.name+' 作为批量分组目标');
   const info=document.createElement('span');info.className='mima-css-import-file-info';
   const name=document.createElement('strong');name.textContent=record.file.name;
   const meta=document.createElement('small');info.append(name,meta);label.append(checkbox,info);list.appendChild(label);
   checkbox.addEventListener('change',()=>{record.selected=checkbox.checked;update();});rowWidgets.push({checkbox,meta,record});
 }
 const updateRows=()=>{for(const {meta,record} of rowWidgets)meta.textContent=`${record.category} · ${scopeNames.get(record.scope)}`;};
 // A selector is an edit, not a pending draft requiring a second hidden commit.
 // Apply only to the currently checked subset; previously assigned groups remain intact.
 const applySelectedField=(field,value)=>{const targets=rows.filter(x=>x.selected);
   if(!targets.length){status.textContent='请先勾选要设置的 CSS 文件';return false;}
   for(const record of targets)record[field]=value;
   updateRows();status.textContent=`已为 ${targets.length} 份 CSS 设置${field==='scope'?'作用域':'分类'}：${field==='scope'?scopeNames.get(value):value}。保存时会按每份文件显示的设置入库。`;
   return true;
 };
 categorySelect.addEventListener('change',()=>applySelectedField('category',categorySelect.value));
 scopeSelect.addEventListener('change',()=>applySelectedField('scope',scopeSelect.value));
 selectAll.addEventListener('click',()=>{rowWidgets.forEach(({checkbox,record})=>{record.selected=true;checkbox.checked=true;});update();});
 clear.addEventListener('click',()=>{rowWidgets.forEach(({checkbox,record})=>{record.selected=false;checkbox.checked=false;});update();});
 applyGroup.addEventListener('click',()=>{for(const record of rows)if(record.selected){record.category=categorySelect.value;record.scope=scopeSelect.value;}
   updateRows();status.textContent=`已将选中的 ${rows.filter(x=>x.selected).length} 份 CSS 设置为「${categorySelect.value}」· ${scopeNames.get(scopeSelect.value)}。`;});
 newCategory.addEventListener('click',()=>{const input=prompt('新建 CSS 分类（仅在保存所选 CSS 时一并创建）');if(input===null)return;
   const name=input.trim();if(!name||name.length>60||name==='未分类')return toast('分类名称须为 1～60 字且不能叫「未分类」');
   if([...existing,...stagedCategories].some(old=>old.toLocaleLowerCase()===name.toLocaleLowerCase()))return toast('分类已存在');
   stagedCategories.push(name);addCategory(name);
   if(!applySelectedField('category',name))status.textContent=`新分类「${name}」已备好；请勾选文件后分配分类。`;
 });
 const finish=()=>{dialog.close?.();dialog.remove();};
 cancel.addEventListener('click',()=>{if(!busy)finish();});
 dialog.addEventListener('cancel',event=>{event.preventDefault();if(!busy)finish();});
 save.addEventListener('click',async()=>{
   if(busy)return;const selected=rows.slice();
   const summary=selected.map(row=>`${row.file.name} → ${row.category} / ${scopeNames.get(row.scope)}`).join('\n');
   if(!confirm(`确认导入以下全部 ${selected.length} 份 CSS（勾选仅用于批量分组）：\n\n${summary}`))return;
   busy=true;update();cancel.disabled=true;newCategory.disabled=true;categorySelect.disabled=true;scopeSelect.disabled=true;
   selectAll.disabled=true;clear.disabled=true;for(const {checkbox} of rowWidgets)checkbox.disabled=true;
   try{
     const items=[];for(let i=0;i<selected.length;i++){
       status.textContent=`正在读取 CSS 文件 ${i+1}/${selected.length}：${selected[i].file.name}`;
       const raw=await selected[i].file.text();
       items.push({name:selected[i].file.name.replace(/\.css$/i,'')||'导入 CSS',
         css:stripEmbeddedStyleTags(raw),category:selected[i].category,scope:selected[i].scope});
     }
     status.textContent=`正在一次性保存 ${items.length} 份 CSS（失败则整批不提交）…`;
     const needed=stagedCategories.filter(name=>selected.some(item=>item.category===name));
     const result=await fetchStory('/css-presets/import-batch','POST',{items,newCategories:needed,expectedAppearanceRevision:revision});
     if(!result?.success||result.data?.count!==items.length)throw Error(result?.msg||'没有收到完整批量保存回执');
     finish();
     try{await reloadCssLibrary();refreshCssLibraryView();
       toast(`已将 ${items.length} 份 CSS 批量保存到库（未自动启用）`);}
     catch(error){console.error('E_CSS_BATCH_IMPORT_POST_COMMIT_REFRESH',error);
       toast(`已保存 ${items.length} 份 CSS，但列表刷新失败；请重新打开外观设置核对，勿重复导入`);}
   }catch(error){console.error('E_CSS_BATCH_IMPORT',error);
     status.textContent='批量导入未完成：'+error.message+'。当前选择和分组已保留，可核对后重试或取消。';
     toast('CSS 批量导入失败：'+error.message);
   }finally{busy=false;cancel.disabled=false;newCategory.disabled=false;categorySelect.disabled=false;scopeSelect.disabled=false;
     selectAll.disabled=false;clear.disabled=false;for(const {checkbox} of rowWidgets)checkbox.disabled=false;update();}
 });
 dialog.append(title,explanation,controls,selection,list,status,actions);document.body.appendChild(dialog);
 try{if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','');}
 catch(error){dialog.remove();toast('无法打开 CSS 批量导入面板：'+error.message);return;}
 updateRows();update();
}

async function exportCssPreset(id){
 try{const p=await ensureCssBody(id);downloadText(`${p.name||'mimamao'}.css`,p.css,'text/css;charset=utf-8')}
 catch(e){toast('CSS 导出失败，原件未改变：'+e.message)}
}
let defaultCssSourceCache='';
async function loadDefaultCssSource(){
    if(defaultCssSourceCache)return defaultCssSourceCache;
    try{
        const res=await fetch('./style.css?v=1.1.0',{cache:'no-store'});
        if(!res.ok)throw new Error(`HTTP ${res.status}`);
        defaultCssSourceCache=await res.text();
    }catch(fetchErr){
        try{
            const sheet=[...document.styleSheets].find(x=>String(x.href||'').includes('style.css'));
            defaultCssSourceCache=[...(sheet?.cssRules||[])].map(r=>r.cssText).join('\n\n');
        }catch(_){ }
        if(!defaultCssSourceCache)throw new Error(`无法读取默认 CSS：${fetchErr.message}`);
    }
    return defaultCssSourceCache;
}
async function copyTextPortable(text){
    if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(text);return}
    const ta=document.createElement('textarea');ta.value=text;ta.setAttribute('readonly','');ta.style.cssText='position:fixed;left:-9999px;top:0';document.body.appendChild(ta);ta.select();const ok=document.execCommand('copy');ta.remove();if(!ok)throw new Error('浏览器拒绝复制到剪贴板');
}
async function copyDefaultCss(){try{const css=await loadDefaultCssSource();await copyTextPortable(css);toast(`默认 CSS（样式）已复制 · ${css.length} 字符`,'success')}catch(e){toast(`复制默认 CSS 失败：${e.message}`)}}
async function exportDefaultCss(){try{const css=await loadDefaultCssSource();downloadText('mimatavern-default-v1.0.9.css',css,'text/css;charset=utf-8');toast('咪嘛馆默认 CSS（样式）已导出')}catch(e){toast(`导出默认 CSS 失败：${e.message}`)}}
async function forkDefaultCss(){try{const css=await loadDefaultCssSource();openCssPresetEditor();qs('css-pre-name').value='咪嘛馆默认主题 · 二改';qs('css-pre-scope').value='app';qs('css-pre-code').value=css;toast('默认 CSS 已装进编辑器，可直接全局二改')}catch(e){toast(`载入默认 CSS 失败：${e.message}`)}}
function chooseFontImport(){qs('font-file-input').value='';qs('font-file-input').click()}
let fontImportInProgress=false;
async function importFontFiles(files){
 const entries=Array.from(files||[]);if(!entries.length)return;
 if(fontImportInProgress){toast('已有一批本地字体正在导入，请先查看当前结果');return;}
 fontImportInProgress=true;
 const status=qs('font-local-import-status'),button=qs('font-import-batch-button');
 if(button)button.disabled=true;
 const lines=[];
 const report=()=>{
   if(!status)return;
   const added=lines.filter(x=>x.status==='added').length,duplicate=lines.filter(x=>x.status==='duplicate').length,failed=lines.filter(x=>x.status==='failed').length,skipped=lines.filter(x=>x.status==='skipped').length;
   status.hidden=false;
   status.textContent=`本次批量导入：成功 ${added} 款 · 已存在 ${duplicate} 款 · 失败 ${failed} 款${skipped?' · 跳过 '+skipped+' 个文件':''}\n`+
     lines.map(x=>`${x.status==='added'?'✓ 已保存':x.status==='duplicate'?'＝ 已存在':x.status==='skipped'?'— 已跳过':'× 失败'}  ${x.name}${x.error?'：'+x.error:''}`).join('\n');
 };
 try{
   if(status){status.hidden=false;status.textContent=`正在导入 ${entries.length} 个文件……`;}
   await MimaFontManager.importFiles(entries,{onChooseCollection:chooseFontCollectionFaces,
     onProgress:item=>{lines.push(item);report();}});
 }catch(error){lines.push({status:'failed',name:'导入流程',error:String(error?.message||error)});report();}
 finally{
   fontImportInProgress=false;if(button)button.disabled=false;
   try{fontRecords=await MimaFontManager.listMetadata();refreshFontSelectors(fontRecords);
      const list=qs('font-list');if(list)renderLocalFontRows(list,fontRecords);
   }catch(error){lines.push({status:'failed',name:'字体列表刷新',error:String(error?.message||error)});}
   report();const ok=lines.filter(x=>x.status==='added').length,failed=lines.filter(x=>x.status==='failed').length;
   toast(`字体导入完成：新增 ${ok} 款${failed?'，失败 '+failed+' 款（查看下方详情）':''}`);
 }
}
// The file bytes are already owned by font-manager at this point. Only names
// and indices cross into this dialog; previewing choices never decodes faces.
function chooseFontCollectionFaces({file,faces}){
    return new Promise(resolve=>{
        const overlay=document.createElement('div');overlay.className='mima-font-import-overlay';
        overlay.setAttribute('role','presentation');
        const panel=document.createElement('section');panel.className='mima-font-import-dialog';
        panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');
        panel.setAttribute('aria-label','选择要导入的字体');
        const title=document.createElement('h3');title.textContent='选择要导入的字体';
        const caption=document.createElement('p');caption.className='row-sub';
        caption.textContent=file.name+' · '+faces.length+' 款 · '+formatBytes(file.size)+'。将自动选择更省空间的保存方式。';
        const tools=document.createElement('div');tools.className='mima-font-import-tools';
        const all=document.createElement('button');all.type='button';all.className='ghost-btn';all.textContent='全选';
        const none=document.createElement('button');none.type='button';none.className='ghost-btn';none.textContent='全不选';
        tools.append(all,none);
        const list=document.createElement('div');list.className='mima-font-import-options';
        const checks=[];
        for(const face of faces){
            const row=document.createElement('label');row.className='mima-font-import-choice';
            const cb=document.createElement('input');cb.type='checkbox';cb.checked=true;cb.value=String(face.index);
            const label=document.createElement('span');label.textContent=`${face.index+1}. ${face.name}${face.weight?' · 字重 '+face.weight:''}`;
            row.append(cb,label);list.append(row);checks.push(cb);
        }
        const actions=document.createElement('div');actions.className='mima-font-import-actions';
        const cancel=document.createElement('button');cancel.type='button';cancel.className='ghost-btn';cancel.textContent='跳过此文件';
        const ok=document.createElement('button');ok.type='button';ok.className='primary-btn';
        actions.append(cancel,ok);
        panel.append(title,caption,tools,list,actions);overlay.append(panel);
        const before=document.activeElement;
        let done=false;
        function finish(value){if(done)return;done=true;document.removeEventListener('keydown',onKey,true);overlay.remove();
            if(before?.isConnected&&typeof before.focus==='function')before.focus();resolve(value);}
        function onKey(e){if(e.key==='Escape'){e.preventDefault();finish(null)}
            if(e.key==='Tab'){const focusables=[all,none,...checks,cancel,ok];const index=focusables.indexOf(document.activeElement);
                if(e.shiftKey&&index===0){e.preventDefault();ok.focus()}
                else if(!e.shiftKey&&index===focusables.length-1){e.preventDefault();all.focus()}}
        }
        function refresh(){const count=checks.filter(cb=>cb.checked).length;ok.textContent=`导入所选（${count}）`;ok.disabled=count===0;}
        checks.forEach(cb=>cb.addEventListener('change',refresh));
        all.onclick=()=>{checks.forEach(cb=>{cb.checked=true});refresh()};
        none.onclick=()=>{checks.forEach(cb=>{cb.checked=false});refresh()};
        cancel.onclick=()=>finish(null);
        ok.onclick=()=>finish(checks.filter(cb=>cb.checked).map(cb=>Number(cb.value)));
        document.addEventListener('keydown',onKey,true);
        document.body.append(overlay);refresh();ok.focus();
    });
}
// Kept for older callers and integrations.
async function importFontFile(file){return importFontFiles(file?[file]:[])}
async function exportReadableFonts(){
 try{await MimaFontBackup.start();}
 catch(error){toast('字体备份未开始：'+(error?.message||error));}
}
async function exportReadableFontsToFolder(){
 try{await MimaFontBackup.startToDirectory();}
 catch(error){toast('文件夹备份未完成：'+(error?.message||error));}
}
function importLocalFontBackup(){
 const input=document.createElement('input');input.type='file';input.accept='.json,.mfontpart';input.multiple=true;
 input.onchange=async()=>{
  const files=Array.from(input.files||[]);if(!files.length)return;
  try{
   if(files.length!==1 || files[0].name.endsWith('.mfontmanifest.json') || files[0].name.endsWith('.mfontpart')){
     const result=await MimaFontBackup.importFiles(files);
     if(!result||result.cancelled)return;
     const box=qs('settings-content');
     if(box&&settingsTab==='appearance')try{await renderAppearanceTab(box);}catch(error){console.warn('字体已导入，但外观列表刷新失败',error);}
     toast(`已恢复 ${result.added} 款字体，${result.duplicates} 款已存在${result.failed?`；原归档有 ${result.failed} 款缺失`:''}。原文件和既有记录未覆盖`);
     if(result.ownershipReleaseError)toast(result.ownershipReleaseError);
     return;
   }
   // Keep original v1 Base64 JSON import compatibility. Only the NEW export
   // uses bounded binary volumes; old backups must remain recoverable.
   const raw=JSON.parse(await files[0].text());
   if(!raw||raw.format!=='mimatavern-local-fonts'||raw.version!==1||!Array.isArray(raw.fonts))throw new Error('请选择旧版单独字体 JSON 或新版清单及全部分卷');
   if(raw.failed?.length&&!confirm(`此备份缺失 ${raw.failed.length} 款原件，仅恢复其中可读取的 ${raw.fonts.length} 款字体，继续？`))return;
   const plan=await MimaFontManager.planPortableImport(raw.fonts);
   if(!plan.records.length){toast('字体均已存在，没有覆盖原文件');return;}
   await MimaFontManager.commitPortablePlan(plan);
   const box=qs('settings-content');if(box&&settingsTab==='appearance')await renderAppearanceTab(box);
   toast(`已安全恢复 ${plan.records.length} 款字体，已有记录未覆盖`);
  }catch(error){toast('字体备份导入失败，原有字体保留：'+(error?.message||error));}
 };
 input.click();
}
async function changeFont(kind,family){try{await MimaFontManager.setSelected(kind,family);renderFontBundleStatus();}catch(e){toast('已保留字体选择，但本次加载失败：'+(e?.message||String(e))+'。可在下方点击重新加载。');const control=qs(kind==='ui'?'font-ui-select':'font-story-select');if(control)control.value=MimaFontManager.getSelected(kind);updateFontApplicationStatus();}}
// The font library previews each *visible* font in its own face rather than
// inheriting the currently selected UI font. Never decode the entire collection.
let visibleFontPreviewObserver=null,visibleFontPreviewGeneration=0;
const visibleFontPreviewOwners=new Map(),visibleFontPreviewTimers=new Map();
const previewJobs=[],previewJobIds=new Set();let previewDecodes=0;
const PREVIEW_DECODE_BUDGET=3;
function pumpFontPreviewJobs(){
 while(previewDecodes<PREVIEW_DECODE_BUDGET&&previewJobs.length){
  const task=previewJobs.shift();previewJobIds.delete(task.id);
  if(!task.active())continue;
  previewDecodes++;
  // Native FontFace.load cannot be cancelled. Unsettled tasks retain their
  // budget and backing bytes; other independent tasks may continue.
  Promise.resolve().then(task.run).catch(e=>console.warn('字体行预览失败',e)).finally(()=>{previewDecodes--;pumpFontPreviewJobs();});
 }
}
function stopVisibleFontPreviews(){
 ++visibleFontPreviewGeneration;
 visibleFontPreviewObserver?.disconnect();visibleFontPreviewObserver=null;
 for(const timer of visibleFontPreviewTimers.values())clearTimeout(timer);
 visibleFontPreviewTimers.clear();previewJobs.length=0;previewJobIds.clear();
 for(const owner of visibleFontPreviewOwners.values())MimaFontManager.releaseUsage(owner);
 visibleFontPreviewOwners.clear();
}
function setAutoFontPreview(enabled){
 autoFontPreviewEnabled=enabled===true;
 try{localStorage.setItem(MIMA_AUTO_FONT_PREVIEW_KEY,autoFontPreviewEnabled?'1':'0');}catch(_){}
 // In-flight native FontFace.load() cannot be cancelled. Retire its owner and
 // generation so it cannot paint the row when it eventually settles.
 stopVisibleFontPreviews();
 const root=qs('font-list');
 if(root){
  root.querySelectorAll('[data-mima-font-preview-id]').forEach(row=>{
   const title=row.querySelector('.mima-local-font-preview');if(!title)return;
   if(title.dataset.previewSource==='manual')return;
   title.style.removeProperty('font-family');delete title.dataset.previewSource;
   const record=fontRecords.find(f=>f.id===row.dataset.mimaFontPreviewId);
   const failure=record&&MimaFontManager.getDecodeFailure?.(record);
   title.dataset.previewStatus=failure?'error':'pending';
   if(failure)title.title='已暂停自动解析：'+failure;else title.removeAttribute('title');
  });
  if(autoFontPreviewEnabled&&root.dataset.loaded==='1'&&qs('mima-local-fonts')?.open)
   startVisibleFontPreviews(root,fontRecords);
 }
 const checkbox=qs('mima-auto-font-preview');if(checkbox)checkbox.checked=autoFontPreviewEnabled;
 const sample=qs('font-preview-sample');
 if(sample&&!sample.style.fontFamily)sample.textContent=autoFontPreviewEnabled?'自动预览已开启：滚动到可见区域时才加载该字体。':'自动预览已关闭：点击某款字体的「预览」可单独查看效果。';
}
function updateFontApplicationStatus(){
 const panel=qs('font-application-status');if(!panel)return;
 panel.replaceChildren();
 for(const [kind,label] of [['ui','界面'],['story','剧情正文']]){
  const info=MimaFontManager.getLoadStatus?.(kind)||{state:'idle'};
  const wanted=MimaFontManager.getSelected(kind);
  const row=document.createElement('div');row.className='mima-font-load-row';
  if(!wanted){row.textContent=`${label}：系统默认字体`;}
  else if(info.state==='error'&&info.family===wanted){
   row.classList.add('mima-font-load-error');
   const message=document.createElement('span');message.textContent=`${label}「${wanted}」加载失败：${info.message||'原始字节或原生解析出错'}（原文件保留）`;
   row.appendChild(message);
   const retry=document.createElement('button');retry.type='button';retry.className='ghost-btn';retry.textContent='重新验证';
   retry.onclick=async()=>{retry.disabled=true;retry.textContent='验证中…';try{await MimaFontManager.reloadSelected(kind);toast('字体重新验证成功');}catch(e){toast('验证未成功：'+(e?.message||e));}finally{updateFontApplicationStatus();}};
   row.appendChild(retry);
  }else if(info.state==='loaded'&&info.family===wanted){row.textContent=`${label}「${wanted}」：原生解码已完成并注册`;}
  else if(info.state==='partial'&&info.family===wanted){row.textContent=`${label}「${wanted}」：主字体可用，但部分补字文件尚不可用；原组合记录保留，请检查补字列表`; }
  else if(info.state==='registered'&&info.family===wanted){row.textContent=`${label}「${wanted}」：已注册，浏览器解码仍在进行`;}
  else if(info.state==='external'&&info.family===wanted){row.textContent=`${label}「${wanted}」：外部 CSS 字体，需要核实原 CSS 的多子集声明`;}
  else row.textContent=`${label}「${wanted}」：正在恢复或原生解码尚未结算`;
  if(wanted){
   const target=kind==='ui'?(document.querySelector('.app-shell')||document.body):
     (document.querySelector('.typography-preview-assistant .msg-content')||document.querySelector('.assistant-msg .msg-content')||document.querySelector('.msg-content'));
   const css=target?getComputedStyle(target):null;
   const families=String(css?.fontFamily||'').replace(/["']/g,'').split(',').map(x=>x.trim());
   const hint=document.createElement('div');hint.className='row-sub';
   hint.textContent=css?`目标 CSS：${families.includes(MimaFontManager.scopedFamily?.(kind,wanted)||wanted)?'选中的家族已命中':'当前样式没有选中此家族'}；实际 CSS 字重 ${css.fontWeight}。字符是否真正使用该字体请单独检查 cmap。`:'当前没有可用的正文节点检测 CSS';
   row.append(hint);
  }
  panel.append(row);
 }
}
window.addEventListener('mima-font-load-state',updateFontApplicationStatus);
function startVisibleFontPreviews(root,records){
 if(!autoFontPreviewEnabled||!('IntersectionObserver' in window))return;
 const generation=visibleFontPreviewGeneration,byId=new Map(records.map(f=>[f.id,f]));const visible=new Set();
 const observer=new IntersectionObserver(entries=>{
  for(const entry of entries){
   const row=entry.target,id=row.dataset.mimaFontPreviewId,record=byId.get(id);
   if(!record)continue;
   const title=row.querySelector('.mima-local-font-preview'),owner=`font-picker-${generation}-${id}`;
   if(entry.isIntersecting){
    if(visible.has(id))continue;visible.add(id);
    if(title?.dataset.previewSource==='manual')continue;
    const fail=MimaFontManager.getDecodeFailure?.(record);
    if(fail){title.dataset.previewStatus='error';title.title='已暂停自动解析：'+fail;const b=row.querySelector('.ghost-btn');if(b)b.textContent='重新验证';continue;}
    visibleFontPreviewOwners.set(id,owner);
    const timer=setTimeout(()=>{
     visibleFontPreviewTimers.delete(id);
     const active=()=>autoFontPreviewEnabled&&generation===visibleFontPreviewGeneration&&visible.has(id)&&visibleFontPreviewOwners.get(id)===owner;
     if(!active()||previewJobIds.has(id))return;
     previewJobIds.add(id);title.dataset.previewStatus='waiting';title.title='预览排队中；其它设置仍可操作';
     previewJobs.push({id,active,run:async()=>{
      if(!active())return;
      title.dataset.previewStatus='decoding';title.title='原生字体解码中（已启动的解码无法取消）';
      try{
       const face=await MimaFontManager.useFont(owner,id);
       if(!active())return;
       if(!face||face.status!=='loaded')throw Error('原生字体尚未完成解码');
       title.style.fontFamily=`"${face.family.replace(/["\\]/g,'')}" ,system-ui`;
       title.dataset.previewStatus='loaded';title.dataset.previewSource='auto';title.title='正在预览 '+record.name;
      }catch(e){if(!active())return;title.dataset.previewStatus='error';title.title='预览失败：'+(e?.message||e);title.style.removeProperty('font-family');
       if(MimaFontManager.getDecodeFailure?.(record)){const b=row.querySelector('.ghost-btn');if(b)b.textContent='重新验证';}
       MimaFontManager.releaseUsage(owner);
      }
     }});pumpFontPreviewJobs();
    },160);visibleFontPreviewTimers.set(id,timer);
   }else{
    const timer=visibleFontPreviewTimers.get(id);if(timer){clearTimeout(timer);visibleFontPreviewTimers.delete(id);}
    visible.delete(id);visibleFontPreviewOwners.delete(id);MimaFontManager.releaseUsage(owner);
    if(title?.dataset.previewSource!=='manual'){
     title.style.removeProperty('font-family');delete title.dataset.previewSource;
     const fail=MimaFontManager.getDecodeFailure?.(record);title.dataset.previewStatus=fail?'error':'pending';
     if(fail)title.title='已暂停自动预览：'+fail;else title.removeAttribute('title');
    }
   }
  }
 },{root:qs('settings-content'),rootMargin:'0px',threshold:.01});
 visibleFontPreviewObserver=observer;
 root.querySelectorAll('[data-mima-font-preview-id]').forEach(row=>observer.observe(row));
}
let fontPreviewEpoch=0;async function previewLocalFont(id){const epoch=++fontPreviewEpoch,record=fontRecords.find(f=>f.id===id);if(!record)return;try{const face=await MimaFontManager.ensureFont(id);if(epoch!==fontPreviewEpoch||settingsTab!=='appearance'||!isSettingsOpen())return;if(!face||face.status!=='loaded')throw new Error('所选字体未能完成加载');
    // Explicit preview takes ownership: a slower automatic decoder must not repaint
    // this row or later clear the user's manually chosen sample on scroll-away.
    const automaticOwner=visibleFontPreviewOwners.get(id);
    if(automaticOwner){visibleFontPreviewOwners.delete(id);MimaFontManager.releaseUsage(automaticOwner);}
    const el=qs('font-preview-sample');if(el){el.style.fontFamily=face?.family||'';el.textContent='Aa 咪嘛馆字体预览 · '+record.family;}
    const row=Array.from(document.querySelectorAll('[data-mima-font-preview-id]')).find(item=>item.dataset.mimaFontPreviewId===id);
    const inlineSample=row?.querySelector('.mima-font-row-sample');if(inlineSample){inlineSample.hidden=false;inlineSample.style.fontFamily=`"${String(face.family).replace(/["\\]/g,'')}" ,system-ui`;inlineSample.textContent=(qs('mima-font-test-text')?.value||'咪嘛馆 中文简体 日本語 あいうえお Aa 0123')+' · 仅预览，未应用';}
    const label=row?.querySelector('.mima-local-font-preview');if(label){label.dataset.previewStatus='loaded';label.dataset.previewSource='manual';label.title='已验证：'+record.name;label.style.fontFamily=face.family;}
    const button=row?.querySelector('.ghost-btn');if(button)button.textContent='预览';}catch(e){if(epoch===fontPreviewEpoch&&settingsTab==='appearance'&&isSettingsOpen())toast('字体预览失败：'+e.message);}}
window.previewLocalFont=previewLocalFont;window.exportReadableFonts=exportReadableFonts;window.importLocalFontBackup=importLocalFontBackup;

// Read-only, on-device evidence for font regressions: no database writes,
// Incident response: inspect both IndexedDB stores without writing to either.
// User explicitly opts in to rebuilding old metadata or exporting orphan bytes.
async function mimaAuditFontData(){
 const out=qs('mima-font-diagnostic-output');if(!out)return;
 out.hidden=false;out.replaceChildren();out.textContent='正在只读检查旧字体原件、新库索引和新库二进制…';
 try{
  const audit=await MimaFontManager.auditStoredFonts();
  mimaLastFontReport=JSON.stringify({diagnostic:'MimaTAVERN-font-storage-forensics-v539',...audit},null,2);
  out.replaceChildren();
  const summary=document.createElement('div');
  summary.textContent=`旧库原件 ${audit.legacy.count} 个；新库索引 ${audit.modern.metadataCount} 个；新库二进制 ${audit.modern.binaryCount} 个；孤立二进制 ${audit.modern.orphanBinaryIds.length} 个。检查过程没有改动任何数据。`;
  out.append(summary);
  for(const warning of audit.warnings){const item=document.createElement('p');item.textContent='⚠️ '+warning;out.append(item)}
  if(audit.legacy.count){
   const button=document.createElement('button');button.type='button';button.className='ghost-btn';button.textContent='从现存旧库原件重新建立字体索引（不删除原件）';
   button.onclick=async()=>{
    if(!confirm('只重建当前确实存在的旧字体索引，不删除旧原件、现有新库字体或其他数据。确定继续？'))return;
    button.disabled=true;
    try{const result=await MimaFontManager.recoverLegacyIndex();toast('旧字体索引复查完成，当前新库索引 '+result.modern.metadataCount+' 个');
      if(settingsTab==='appearance'&&isSettingsOpen()){const box=qs('settings-content');if(box)await renderAppearanceTab(box)}
    }catch(error){toast('索引重建失败，原数据保留：'+(error?.message||error));button.disabled=false}
   };out.append(button);
  }
  if(audit.modern.orphanBinaryIds.length){
   const info=document.createElement('p');info.textContent='以下是新库仍在、但缺少索引的原始字体。逐个下载只读取字节，不写回数据库；文件名可能不再是原名。';out.append(info);
   for(const id of audit.modern.orphanBinaryIds){
    const button=document.createElement('button');button.type='button';button.className='ghost-btn';button.style.margin='4px';
    button.textContent='导出残留原件 '+id.slice(-14);
    button.onclick=async()=>{
     button.disabled=true;try{
      const raw=await MimaFontManager.readOrphanBinary(id);
      const blob=raw instanceof Blob?raw:new Blob([raw],{type:'application/octet-stream'});
      const head=new Uint8Array(await blob.slice(0,4).arrayBuffer());
      const tag=String.fromCharCode(...head);
      const ext=tag==='wOF2'?'woff2':tag==='wOFF'?'woff':tag==='OTTO'?'otf':(head[0]===0&&head[1]===1&&head[2]===0&&head[3]===0||tag==='true'||tag==='typ1')?'ttf':'bin';
      const url=URL.createObjectURL(blob),link=document.createElement('a');
      link.href=url;link.download='rescue_font_'+id.replace(/[^a-zA-Z0-9_-]/g,'_').slice(-70)+'.'+ext;
      document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
      toast('已请求下载残留字体原件；请检查「文件」App 是否真实保存');
     }catch(error){toast('原件导出失败，未修改数据库：'+(error?.message||error));}finally{button.disabled=false}
    };out.append(button);
   }
  }
  const json=document.createElement('details');const title=document.createElement('summary');title.textContent='查看完整只读检查记录（可复制）';
  const detail=document.createElement('pre');detail.style.whiteSpace='pre-wrap';detail.textContent=mimaLastFontReport;json.append(title,detail);out.append(json);
 }catch(error){out.textContent='底层存储检查失败，未更改数据：'+(error?.message||error);mimaLastFontReport=out.textContent}
}
// no font re-decoding, no document text, no font binary and no account data.
let mimaLastFontReport='';
async function mimaInspectFontFailure(){
 const out=qs('mima-font-diagnostic-output');if(!out)return;
 out.hidden=false;out.textContent='正在读取字体状态（不会更改存档、主题或字体）…';
 const say=x=>String(x??''),clip=x=>say(x).slice(0,180),errorText=e=>clip(e?.name||'Error')+': '+clip(e?.message||e);
 try{
  const selected={ui:MimaFontManager.getSelected('ui'),story:MimaFontManager.getSelected('story')};
  const allFaces=Array.from(document.fonts||[]).map(f=>({family:say(f.family).replace(/^['"]|['"]$/g,''),status:f.status,source:'browser'}));
  const urls=MimaFontManager.urlFonts();const output={diagnostic:'MimaTAVERN-font-readonly-20261029',recordedAt:new Date().toISOString(),
   environment:{userAgent:clip(navigator.userAgent),fontFaceSupported:typeof window.FontFace==='function',fontSetSupported:!!document.fonts},
   selections:selected,
   loadStatus:{ui:MimaFontManager.getLoadStatus?.('ui'),story:MimaFontManager.getLoadStatus?.('story')},
   cssVariables:{uiInline:document.documentElement.style.getPropertyValue('--font-ui').trim(),storyInline:document.documentElement.style.getPropertyValue('--font-story').trim(),uiComputed:getComputedStyle(document.documentElement).getPropertyValue('--font-ui').trim(),storyComputed:getComputedStyle(document.documentElement).getPropertyValue('--font-story').trim()},
   usedElements:{},faces:allFaces.slice(0,40),localAssets:{},customCss:{},conclusion:[]};
  for(const [name,selector] of Object.entries({app:'body',input:'#story-input',story:'#story-chat-box .msg-content',storyProse:'#story-chat-box .story-prose',fontPreview:'#font-preview-sample'})){
   const node=document.querySelector(selector);output.usedElements[name]=node?{exists:true,fontFamily:getComputedStyle(node).fontFamily,inlineFont:node.style.fontFamily||''}:{exists:false};
  }
  const settings=MimaStandalone.getThemeSettings?.()||{};
  output.customCss={globalEnabled:settings.globalCssEnabled!==false,globalSelected:!!settings.globalCssPresetId,sessionEnabled:currentSessionData?.customCssEnabled!==false,sessionSelected:!!currentSessionData?.customCssId,
   globalCssRulesSize:document.getElementById('mima-global-css-style')?.textContent?.length||0,sessionCssRulesSize:document.getElementById('mima-custom-css-style')?.textContent?.length||0,
   globalCssFontRules:(document.getElementById('mima-global-css-style')?.textContent?.match(/@font-face\b/gi)||[]).length,sessionCssFontRules:(document.getElementById('mima-custom-css-style')?.textContent?.match(/@font-face\b/gi)||[]).length};
  let metadata=[];try{metadata=await MimaFontManager.listMetadata();output.localAssets.libraryCount=metadata.length;}catch(e){output.localAssets.readError=errorText(e);output.conclusion.push('字体库元数据读取失败：本机数据库读取环节');}
  for(const kind of ['ui','story']){
   const family=selected[kind];if(!family){output.localAssets[kind]={type:'system/default'};continue;}
   const renderFamily=MimaFontManager.scopedFamily?.(kind,family)||family;
   const list=metadata.filter(f=>f.family===family),url=urls.find(f=>f.family===family);
   const found=allFaces.filter(f=>f.family===renderFamily);
   output.localAssets[kind]={family,renderFamily,subsets:MimaFontManager.bundleFor?.(kind)||[],localRecordCount:list.length,storedSizes:list.map(x=>x.size),registeredFaces:found.map(x=>x.status),urlFont:!!url,urlCss:url?.css===true};
   if(list.length){
    // Do not materialize the font binary during diagnosis: a second multi-MB
    // ArrayBuffer copy can itself trigger the original iOS low-memory problem.
    output.localAssets[kind].binaryRead='not_attempted_memory_safe';
    if(!found.length)output.conclusion.push(kind+' 选中了本地字体，但浏览器未注册同名字体：注册/解码环节');
    else if(found.every(f=>f.status==='error'))output.conclusion.push(kind+' 浏览器注册的字体均处于 error：解码/格式环节');
    else if(found.some(f=>f.status==='unloaded'||f.status==='loading'))output.conclusion.push(kind+' 字体处于 unloaded/loading：加载尚未确认完成');
   } else if(url){
    const status=MimaFontManager.getLoadStatus?.(kind);
    output.localAssets[kind].externalLoadStatus=status?.state||'unknown';
    output.localAssets[kind].externalError=status?.message||'';
    if(status?.state==='error')output.conclusion.push(kind+' 网络字体加载失败：'+(status.message||'请检查地址、字体文件响应和跨域许可'));
    else if(!found.length)output.conclusion.push(kind+' 浏览器未报告此网络字体的 FontFace；仍需核对外部 CSS 或资源响应');
    else if(found.every(f=>f.status!=='loaded'))output.conclusion.push(kind+' 网络字体已登记，但尚未完成加载');
   } else output.conclusion.push(kind+' 选中项在本地库和网络字体收藏中均未找到：选择与记录对应关系异常（旧版单 URL 除外）');
   const rendered=output.usedElements[kind==='ui'?'app':'story'];
   if(rendered?.exists&&!rendered.fontFamily.includes(renderFamily))output.conclusion.push(kind+' 实际正文/界面 font-family 没有目标名称：有 CSS 覆盖或作用域未接入');
  }
  if(!output.conclusion.length)output.conclusion.push('选中、文件和 CSS 链尚未查出确定性缺失。若字形仍不对，需核对字体字符覆盖范围、主题更具体的子元素和浏览器字体解码结果。');
  mimaLastFontReport=JSON.stringify(output,null,2);out.textContent=mimaLastFontReport;
 }catch(e){mimaLastFontReport=JSON.stringify({diagnostic:'MimaTAVERN-font-readonly-20261029',fatal:errorText(e)},null,2);out.textContent=mimaLastFontReport;}
}
async function mimaCopyFontReport(){
 if(!mimaLastFontReport){await mimaInspectFontFailure();if(!mimaLastFontReport)return;}
 try{await copyTextPortable(mimaLastFontReport);toast('字体诊断已复制（不含字体文件或剧情正文）');}catch(e){toast('复制失败，可直接长按诊断文字：'+e.message);}
}

async function refreshLocalFontInventory(){
    fontRecords=await MimaFontManager.listMetadata();
    if(settingsTab!=='appearance'||!isSettingsOpen())return;
    refreshFontSelectors(fontRecords);renderFontBundleStatus();updateFontApplicationStatus();
    const root=qs('font-list');
    if(root&&qs('mima-local-fonts')?.open){renderLocalFontRows(root,fontRecords);root.dataset.loaded='1';}
    const hint=qs('mima-local-fonts')?.querySelector('.mima-fold-hint');
    if(hint)hint.textContent=fontRecords.length+' 款 · 导入 / 预览 / 补字 / 批量删除 / 备份';
    const shortcut=qs('settings-content')?.querySelector('.mima-font-manager-shortcuts button[onclick*="local-fonts"]');
    if(shortcut)shortcut.textContent='📁 管理本地字体（'+fontRecords.length+' 款）';
}
async function deleteSelectedLocalFonts(){
    if(deletingLocalFonts)return;
    const ids=[...selectedLocalFontIds].filter(id=>fontRecords.some(record=>record.id===id));
    if(!ids.length)return;
    if(!confirm(`确定删除选中的 ${ids.length} 款本地字体？如果删除了正在使用的字体，将自动更新字体选择。`))return;
    deletingLocalFonts=true;
    const list=qs('font-list');if(list)updateLocalFontBulkControls(list,fontRecords);
    try{
        const result=await MimaFontManager.deleteFonts(ids);
        ids.forEach(id=>selectedLocalFontIds.delete(id));
        try{await refreshLocalFontInventory();}catch(error){toast('字体已删除，但列表更新失败：'+(error?.message||error));return;}
        toast(`已删除 ${result.deleted} 款字体${result.refreshError?'；显示刷新异常：'+result.refreshError:''}`);
    }catch(error){toast('批量删除未成功，字体保留：'+(error?.message||error));}
    finally{deletingLocalFonts=false;const current=qs('font-list');if(current)updateLocalFontBulkControls(current,fontRecords);}
}
async function deleteLocalFont(id){
 if(deletingLocalFonts)return;
 if(!confirm('删除这款本地字体？'))return;
 deletingLocalFonts=true;
 try{
    const result=await MimaFontManager.deleteFonts([id]);selectedLocalFontIds.delete(id);
    try{await refreshLocalFontInventory();}catch(error){toast('字体已删除，但列表更新失败：'+(error?.message||error));return;}
    toast(result.refreshError?'已删除字体；显示刷新异常：'+result.refreshError:'字体已删除');
 }catch(error){toast('删除未成功，原字体保留：'+(error?.message||error));}
 finally{deletingLocalFonts=false;const list=qs('font-list');if(list)updateLocalFontBulkControls(list,fontRecords);}
}
async function toggleSafeHtml(on){await patchCurrent({renderMode:on?'safe_html':'text'},true);refreshChatBox();renderAppearancePreview()}
function formatBytes(n){if(!Number.isFinite(Number(n)))return'';if(n<1024)return`${n} B`;if(n<1024*1024)return`${(n/1024).toFixed(1)} KB`;return`${(n/1024/1024).toFixed(1)} MB`}
function fontFormat(url){const c=String(url).split('?')[0].toLowerCase();if(c.endsWith('.woff2'))return'woff2';if(c.endsWith('.woff'))return'woff';if(c.endsWith('.ttf'))return'truetype';if(c.endsWith('.otf'))return'opentype';return''}
// URL fonts deliberately have a separate, click-to-preview lifecycle. A
// collection of 100 links must never start 100 network/decode jobs merely
// because the settings page was opened.
let urlFontPreviewFrame=null,urlFontPreviewId='',urlFontPreviewEpoch=0;
function stopUrlFontPreview(){
    ++urlFontPreviewEpoch;
    urlFontPreviewFrame?.remove();
    urlFontPreviewFrame=null;
    urlFontPreviewId='';
    document.querySelectorAll('#url-font-list [data-url-preview-button]').forEach(button=>{
        button.setAttribute('aria-expanded','false');button.textContent='预览';
    });
    document.querySelectorAll('#url-font-list .mima-url-font-preview').forEach(panel=>panel.remove());
}
document.addEventListener('click',event=>{
 const button=event.target.closest?.('#url-font-list [data-url-font-action]');
 if(!button)return;
 const row=button.closest('[data-url-font-id]'),id=row?.dataset.urlFontId;
 if(!id)return;
 const actions={preview:()=>previewUrlFont(id),activate:()=>activateUrlFont(id),offline:()=>activateOfflineFont(id),cache:()=>cacheUrlFontLocally(id,button),compat:()=>toggleUrlFontCompatibility(id),remove:()=>removeUrlFont(id)};
 const run=actions[button.dataset.urlFontAction];if(run)run();
});
function urlFontItemsHtml(){
    const cached=new Map((fontRecords||[]).filter(f=>f.sourceUrlFontId).map(f=>[f.sourceUrlFontId,f]));
    return MimaFontManager.urlFonts().map(f=>{
        const saved=cached.get(f.id),valid=saved?.sourceUrl===f.url;
        return `<div class="font-row mima-url-font-row" data-url-font-id="${escapeHtml(f.id)}"><div class="row-main"><div class="row-title">${escapeHtml(f.name)}${valid?' · ✅ 已保存离线副本':''}</div><div class="row-sub">${escapeHtml(f.css?'CSS · '+f.family:'字体文件')} · ${escapeHtml(f.url.length>90?f.url.slice(0,90)+'…':f.url)}</div></div><button type="button" class="ghost-btn" data-url-preview-button aria-expanded="false" aria-label="预览 ${escapeHtml(f.name)}" data-url-font-action="preview">预览</button><button type="button" class="ghost-btn" data-url-font-action="activate">应用链接</button>${valid?`<button type="button" class="ghost-btn" data-url-font-action="offline">应用离线</button>`:!f.css?`<button type="button" class="ghost-btn" data-url-font-action="cache">下载离线</button>`:''}${f.css?`<button type="button" class="ghost-btn" title="仅当旧字体 CSS 被主题引用但无法识别时启用；会在未选中时加载外部 CSS" data-url-font-action="compat">${f.compatAlwaysLoad===true||(f.lazy===false&&f.compatAlwaysLoad!==false)?'关闭强制加载':'兼容加载'}</button>`:''}<button type="button" class="danger-btn" data-url-font-action="remove">删除</button></div>`;
    }).join('')||'<div class="row-sub">还没有收藏字体链接。</div>';
}
async function cacheUrlFontLocally(id,button){
    if(button?.disabled)return;
    if(button){button.disabled=true;button.textContent='正在保存…';}
    try{
        const source=MimaFontManager.urlFonts().find(f=>f.id===id);
        if(!source)throw new Error('字体链接已经删除');
        await MimaFontManager.cacheUrlFont(id);
        fontRecords=await MimaFontManager.listMetadata();
        // Downloading is not selecting; the separate "应用离线" button is the
        // only authority to switch. Refresh rows, not the entire settings tab.
        if(settingsTab==='appearance'){
            const list=qs('url-font-list');if(list){stopUrlFontPreview();list.innerHTML=urlFontItemsHtml();}
            refreshFontSelectors(fontRecords);
            const localList=qs('font-list');if(localList)renderLocalFontRows(localList,fontRecords);
        }
        toast('离线字体已保存（当前字体不变）；需要切换请点「应用离线」。完整备份请包含字体文件');
    }catch(error){toast('保存离线字体失败：'+(error?.message||String(error)));}
    finally{if(button?.isConnected){button.disabled=false;button.textContent='下载离线';}}
}
async function activateOfflineFont(id){
    const source=MimaFontManager.urlFonts().find(f=>f.id===id);
    const local=(fontRecords||[]).find(f=>f.sourceUrlFontId===id&&f.sourceUrl===source?.url);
    if(!local)return toast('本机离线副本不存在，请重新下载');
    try{await MimaFontManager.setSelected('story',local.family);
        const picker=qs('font-story-select');if(picker)picker.value=local.family;
        toast('已切换到本机离线字体：'+source.name);
    }catch(error){toast('离线字体未能应用：'+(error?.message||String(error)));}
}

async function previewUrlFont(id){
    const font=MimaFontManager.urlFonts().find(f=>f.id===id);
    if(!font)return toast('字体链接已不存在');
    if(urlFontPreviewId===id){stopUrlFontPreview();return;}
    stopUrlFontPreview();
    const row=Array.from(document.querySelectorAll('#url-font-list [data-url-font-id]')).find(el=>el.dataset.urlFontId===id);
    if(!row)return;
    const epoch=urlFontPreviewEpoch;
    urlFontPreviewId=id;
    const button=row.querySelector('[data-url-preview-button]');
    if(button){button.setAttribute('aria-expanded','true');button.textContent='收起预览';}
    const panel=document.createElement('div');panel.className='mima-url-font-preview';
    const state=document.createElement('div');state.className='mima-url-font-preview-state';
    state.setAttribute('role','status');state.textContent='正在加载字体预览…';
    const frame=document.createElement('iframe');
    frame.className='mima-url-font-preview-frame';
    frame.setAttribute('title','字体「'+font.name+'」效果预览');
    frame.setAttribute('sandbox','allow-same-origin'); // No scripts or navigation.
    // A CSS URL may contain arbitrary site styles: it must NOT be mounted into
    // the main page just to preview a font. Isolate it in a disposable frame.
    frame.srcdoc='<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body{margin:0;padding:0;background:transparent}body{padding:5px 2px;font-size:19px;line-height:1.55}p{margin:0;overflow-wrap:anywhere}</style></head><body><p id="sample">Aa 123 · 咪嘛馆字体预览 · 春日花开 日本語</p></body></html>';
    panel.append(state,frame);row.after(panel);
    urlFontPreviewFrame=frame;
    const current=()=>urlFontPreviewEpoch===epoch&&urlFontPreviewFrame===frame&&frame.isConnected;
    frame.addEventListener('load',async()=>{
        if(!current())return;
        try{
            const doc=frame.contentDocument,view=frame.contentWindow;
            if(!doc?.fonts||!view)throw Error('当前浏览器不支持隔离字体预览');
            const sample=doc.getElementById('sample');
            const previewTextColor=getComputedStyle(row).color;
            doc.documentElement.style.setProperty('background','transparent','important');
            doc.body.style.setProperty('background','transparent','important');
            doc.body.style.setProperty('color',previewTextColor,'important');
            sample.style.setProperty('background','transparent','important');
            sample.style.setProperty('color',previewTextColor,'important');
            const declaration=JSON.stringify(font.family);
            if(font.css){
                await new Promise((resolve,reject)=>{
                    const link=doc.createElement('link');link.rel='stylesheet';link.href=font.url;
                    link.onload=resolve;
                    link.onerror=()=>reject(Error('外部字体 CSS 加载失败，请检查链接和网络'));
                    doc.head.appendChild(link);
                });
                if(!current())return;
                const faces=await doc.fonts.load('normal 19px '+declaration,sample.textContent);
                if(!faces?.some(face=>face.status==='loaded'))
                    throw Error('CSS 没有加载到对应字体，请检查字体族名和字体跨域权限');
            }else{
                if(!view.FontFace)throw Error('当前浏览器不支持字体文件预览');
                const face=new view.FontFace(font.family,`url(${JSON.stringify(font.url)})`,{display:'swap'});
                doc.fonts.add(face);
                await face.load();
            }
            if(!current())return;
            sample.style.setProperty('font-family',declaration+', sans-serif','important');
            sample.style.setProperty('display','block','important');
            state.textContent='字体预览已加载 · 仅预览，不更改当前字体';
        }catch(error){
            if(!current())return;
            state.textContent='预览失败：'+(error?.message||String(error));
            state.classList.add('mima-url-font-preview-error');
        }
    },{once:true});
}
window.previewUrlFont=previewUrlFont;
function setUrlFontImportMode(mode){
    const batch=mode==='batch';
    const singlePanel=qs('url-font-single-panel'),batchPanel=qs('url-font-batch-panel');
    if(!singlePanel||!batchPanel)return;
    singlePanel.style.display=batch?'none':'';
    batchPanel.style.display=batch?'':'none';
    const singleButton=qs('url-font-mode-single'),batchButton=qs('url-font-mode-batch');
    if(singleButton){singleButton.className=batch?'ghost-btn':'primary-btn';singleButton.setAttribute('aria-pressed',String(!batch));}
    if(batchButton){batchButton.className=batch?'primary-btn':'ghost-btn';batchButton.setAttribute('aria-pressed',String(batch));}
    if(batch)qs('url-font-batch-links')?.focus({preventScroll:true});
}
async function batchImportUrlFonts(){
    const field=qs('url-font-batch-links'),status=qs('url-font-batch-status'),button=qs('url-font-batch-import');
    if(!field||!status||!button)return;
    button.disabled=true;button.textContent='正在识别链接…';
    try{
        const result=await MimaFontManager.addUrlFontsBatch(field.value);
        const {added,rejected}=result;
        // Update the small collection only, preserving the rest of the
        // appearance panel, font preview state and the user's scroll position.
        for(const kind of ['ui','story']){
            const picker=qs(kind==='ui'?'font-ui-select':'font-story-select');
            if(!picker)continue;
            for(const font of added){const option=document.createElement('option');option.value=font.family;option.textContent='链接 · '+font.name;picker.appendChild(option);}
        }
        const list=qs('url-font-list');if(list){stopUrlFontPreview();list.innerHTML=urlFontItemsHtml();}
        status.textContent=`成功收藏 ${added.length} 个字体链接${rejected.length?'；跳过 '+rejected.length+' 个：\n'+rejected.map(r=>r.url+'：'+r.reason).join('\n'):''}。`;
        if(added.length){
            // If some entries were rejected, retain their URLs for easy repair.
            field.value=rejected.map(r=>r.url).join('\n');
            toast(`成功导入 ${added.length} 个字体链接，已加入字体选择框`);
        }else if(rejected.length)toast('没有新增字体，请查看下方原因');
    }catch(error){status.textContent='导入未完成：'+(error?.message||String(error));toast('批量导入未完成');}
    finally{button.disabled=false;button.textContent='＋ 批量导入到字体库';}
}
async function saveUrlFont(){
 try{const f=MimaFontManager.addUrlFont(qs('url-font-name').value,qs('url-font-address').value,qs('url-font-family').value);
  refreshFontSelectors(fontRecords);const list=qs('url-font-list');if(list){stopUrlFontPreview();list.innerHTML=urlFontItemsHtml();}toast('网络字体「'+f.name+'」已收藏，未启用');
 }catch(e){toast(e?.message||String(e));}
}
async function activateUrlFont(id){
    const f=MimaFontManager.urlFonts().find(x=>x.id===id);if(!f)return toast('字体链接已不存在');
    try{
        await MimaFontManager.setSelected('story',f.family);
        const picker=qs('font-story-select');if(picker)picker.value=f.family;
        toast('网络字体已加载：'+f.name);
    }catch(error){
        const picker=qs('font-story-select');if(picker)picker.value=MimaFontManager.getSelected('story');
        toast('网络字体加载失败：'+(error?.message||String(error)));
    }
}
function toggleUrlFontCompatibility(id){
    const f=MimaFontManager.urlFonts().find(x=>x.id===id&&x.css);if(!f)return;
    try{
        const forceEnabled=f.compatAlwaysLoad===true||(f.lazy===false&&f.compatAlwaysLoad!==false);
        if(!MimaFontManager.setUrlFontCompatibility(id,!forceEnabled))throw Error('记录已失效');
        const list=qs('url-font-list');if(list){stopUrlFontPreview();list.innerHTML=urlFontItemsHtml();}
        toast(forceEnabled?'已关闭强制加载，仍会在选中或主题引用时加载':'已启用旧版兼容加载；未选中时也会请求此 CSS');
    }catch(e){toast('兼容加载设置失败：'+(e.message||String(e)));}
}
function exportUrlFontRaw(){try{MimaFontManager.exportRawUrlFontLibrary();toast('原始记录已发起下载，请确认文件保存完成');}catch(e){toast('原始数据导出失败：'+(e.message||String(e)));}}
function removeUrlFont(id){
    const f=MimaFontManager.urlFonts().find(x=>x.id===id);if(!f)return;
    if(!confirm('从字体收藏库删除「'+f.name+'」？不会影响已导入字体或剧情。'))return;
    try{MimaFontManager.deleteUrlFont(id);stopUrlFontPreview();renderAppearanceTab(qs('settings-content'));}catch(e){toast('删除被拒绝，旧收藏原文已保留：'+(e.message||String(e)));}
}
function applyLegacyUrlFont(){
    const url=qs('legacy-font-url').value.trim().replace(/[\n\r\t'"()\\]/g,'');
    const family=(qs('legacy-font-family').value.trim()||'MimaUrlFont').replace(/['"\\;\n\r{}]/g,'');
    if(url){localStorage.setItem(LEGACY_FONT_URL_KEY,url);localStorage.setItem(LEGACY_FONT_FAMILY_KEY,family)}
    else{localStorage.removeItem(LEGACY_FONT_URL_KEY);localStorage.removeItem(LEGACY_FONT_FAMILY_KEY)}
    restoreLegacyFont();
    toast(url?(MimaFontManager.getSelected('story')?'URL 字体链接已保存；当前独立正文字体优先':'URL 字体链接已保存并启用；显示情况取决于浏览器加载'):'旧 URL 字体已停用');
}

function renderApiTab(box){
    const c=MimaStandalone.getApiConfig();
    const temp=Number.isFinite(Number(c.temperature))?Number(c.temperature):getTemp();
    box.innerHTML=`<section class="settings-section"><h3><span class="mima-oss-icon mima-oss-icon--plug" aria-hidden="true"></span> API（接口）设置</h3><p class="helper">使用你自己的 OpenAI-compatible（兼容 OpenAI 格式）API（接口）。API Key（密钥）只保存在当前浏览器 localStorage（本地存储），不会进入剧情/角色卡/世界书导出文件，也不会发送给咪嘛馆作者。</p>
    <div class="form-grid"><div class="form-full"><label class="form-label">API Base URL（接口基础地址）</label><input id="api-base" class="field" oninput="apiIdentityDraftChanged()" placeholder="https://example.com/v1" value="${escapeHtml(c.apiBase||'')}"><div class="row-sub">支持直接填 .../v1，也支持完整 .../chat/completions 地址。</div></div>
    <div class="form-full"><label class="form-label">API Key（接口密钥）</label><input id="api-key" class="field" type="password" autocomplete="off" placeholder="sk-..." value="${escapeHtml(c.apiKey||'')}"></div>
    <div class="form-full"><label class="form-label">Model（模型）</label><div class="model-picker-stack"><div class="inline-field-row"><select id="api-model-select" class="field" onchange="syncApiModelSelect()"><option value="">先点“拉取模型”，然后从这里展开选择</option>${c.model?`<option value="${escapeHtml(c.model)}" selected>${escapeHtml(c.model)} · 当前</option>`:''}</select><button class="ghost-btn" onclick="loadApiModels()">拉取模型</button></div><input id="api-model" class="field" oninput="apiIdentityDraftChanged()" placeholder="也可以手动填写模型名" value="${escapeHtml(c.model||'')}"><div class="row-sub">iPhone / iPad（苹果移动设备）会使用原生下拉选择器；选择后会自动同步到下方模型名输入框。</div></div></div>
    <div class="form-full"><label class="form-label">Temperature（温度） <span id="api-temp-value" class="value-pill">${temp.toFixed(2)}</span></label><div class="temperature-row"><input id="api-temp-range" class="temp-range" type="range" min="0.1" max="2" step="0.05" value="${temp}" oninput="syncTemperature('range')"><input id="api-temperature" class="field temp-number" type="number" min="0.1" max="2" step="0.05" value="${temp}" oninput="syncTemperature('number')"></div><div class="row-sub">数值越高通常越发散，越低通常越稳定。具体有效范围以模型/中转站为准。</div></div>
    <div class="form-full"><label class="form-label">Top-p（核采样） <span id="api-top-p-value" class="value-pill">${Number(c.topP??1).toFixed(2)}</span></label><div class="temperature-row"><input id="api-top-p-range" class="temp-range" type="range" min="0" max="1" step="0.01" value="${Number(c.topP??1)}" oninput="syncTopP('range')"><input id="api-top-p" class="field temp-number" type="number" min="0" max="1" step="0.01" value="${Number(c.topP??1)}" oninput="syncTopP('number')"></div><label class="check-row"><input id="api-send-top-p" type="checkbox" ${c.sendTopP===true?'checked':''}> 发送 top_p 参数</label><div class="row-sub">默认不发送。勾选后向兼容 OpenAI Chat Completions 的接口附加 top_p；具体模型不支持时会直接提示 API 错误，不修改其它采样参数。</div></div>
    <div><label class="form-label">模型上下文窗口（Tokens，0=未知，不假设硬上限）</label><input id="api-context-window" class="field" type="number" min="0" value="${Number(c.contextWindowTokens||0)}"><div class="row-sub">这是整个输入+输出共享的上下文容量，不等于下方 Max Tokens（只控制输出）。填写服务商确认的容量后会进行预算检查和按需有凭据地规划剧情；留 0 表示总窗未知，仍会应用已设置的独立输入上限。不用虚构的 32K 限制拦截请求，也不会删除本地 History。</div></div><div><label class="form-label">预算计算策略</label><select class="field" id="api-budget-strategy"><option value="legacy" ${c.contextBudgetProfile.strategy==='legacy'?'selected':''}>沿用旧 85% 规则</option><option value="shared" ${c.contextBudgetProfile.strategy==='shared'?'selected':''}>总窗减输出及安全余量</option></select></div>
    <div><label class="form-label">单次剧情输入上限（0=不额外限制）</label><input class="field" id="api-input-limit" type="number" min="0" max="100000000" value="${c.contextBudgetProfile.inputLimit}"><div class="row-sub">只限制单次剧情输入；25 万是输入专属时填 250000，总窗口未知填 0。</div></div>
    <div><label class="form-label">记忆模型输入上限（0=不额外限制）</label><input class="field" id="api-memory-input-limit" type="number" min="0" max="100000000" value="${c.contextBudgetProfile.memoryInputLimit}"></div>
    <div><label class="form-label">总窗安全预留（%）</label><input class="field" id="api-reserve-percent" type="number" min="0" max="99" value="${c.contextBudgetProfile.reservePercent}"></div>
    <div><label class="form-label">未限制输出时预留 Tokens</label><input class="field" id="api-default-output-reserve" type="number" min="1" max="100000000" value="${c.contextBudgetProfile.defaultOutput}"></div>
    <div class="form-full"><button class="ghost-btn" onclick="openSettings('context')">上下文与记忆策略</button><div class="row-sub">预算是离线估算，不是服务商的真实分词结果。</div></div><div><label class="form-label">最大输出 Tokens（0=不发送）</label><select id="api-output-mode" class="field" onchange="apiIdentityDraftChanged()"><option value="global" ${c.outputLimitMode!=='model'?'selected':''}>全局输出上限（沿用旧设置）</option><option value="model" ${c.outputLimitMode==='model'?'selected':''}>按模型和接口单独设置</option></select><input id="api-max-tokens" class="field" type="number" min="0" max="100000000" step="1" value="${Number(c.maxTokens||0)}"><div class="row-sub">切换模型时显示对应的输出上限。独立模式中，新模型默认 0（不发送），不会借用其它模型的限制；旧全局值仍保留，切回全局即可使用。</div></div>
    <div class="form-full"><label class="form-label">续写接口方式</label><select id="api-continuation-mode" class="field"><option value="assistant_tail" ${c.continuationMode!=='deepseek_prefix'?'selected':''}>普通 Chat：生成后续 assistant 段落</option><option value="deepseek_prefix" ${c.continuationMode==='deepseek_prefix'?'selected':''}>已确认支持 DeepSeek prefix 的端点</option></select><div class="row-sub">普通 Chat 保留真实 assistant 尾文，不保证原文前缀补全。prefix 模式仅适用于支持该字段的端点；部分模型要求请求以 user 结束，可能不支持无伪玩家消息的续写。失败会保留原文，不自动换端点或追加指令。</div><label class="check-row"><input id="api-prefix-suffix" type="checkbox" ${c.prefixReturnsSuffix===true?'checked':''}> 前缀接口仅回新后缀（仅在接口确实如此时选择；默认按完整前缀响应校验）</label></div>
    <div class="form-full"><h4><span class="mima-oss-icon mima-oss-icon--brain" aria-hidden="true"></span> Thinking（模型思考显示）</h4><div class="row-sub">普通剧情不自动插入任何角色表达、思考或创作方式提示词，包括旧版保存的“角色意识／纯正文”配置。你的预设、面具与世界书原文保持不变。若服务商返回 Thinking 文本或摘要，咪嘛馆会与剧情正文分开保存。</div>
    <label class="form-label">推理强度（只在服务商支持时发送）</label><select id="api-reasoning-effort" class="field"><option value="inherit" ${!c.reasoningEffort||c.reasoningEffort==='inherit'?'selected':''}>默认（不传额外参数）</option><option value="high" ${c.reasoningEffort==='high'?'selected':''}>High</option><option value="medium" ${c.reasoningEffort==='medium'?'selected':''}>Medium</option><option value="low" ${c.reasoningEffort==='low'?'selected':''}>Low</option></select>
    <label class="check-row"><input id="api-show-thinking" type="checkbox" ${c.showThinking!==false?'checked':''}> 在每条角色回复上方显示可折叠 Thinking（如有）与真实计时</label>
    <label class="check-row"><input id="api-request-gemini-thoughts" type="checkbox" ${c.requestGeminiThoughts===true?'checked':''}> 请求 Gemini 思考摘要（发送 Google 专用 extra_body；中转不一定支持）</label>
    <div class="row-sub">观测时间与真实推理时间不同；没有 Thinking 字段时会明确说明。Gemini 3.1 Pro 无法完全关闭原生推理。当前渠道若不支持额外参数会直接报错，不自动换模型或丢弃上下文。</div></div>
    <div><label class="check-row api-check"><input id="api-send-temp" type="checkbox" ${c.sendTemperature!==false?'checked':''}> 发送 Temperature（温度）参数</label><label class="check-row"><input id="api-stream" type="checkbox" ${c.stream?'checked':''}> Streaming（流式传输）</label></div>
    <div class="form-full"><details><summary>Advanced（高级设置）</summary><div class="form-grid advanced-grid"><div class="form-full"><label class="form-label">Chat Endpoint Override（聊天端点覆盖，可空）</label><input id="api-chat-endpoint" class="field" oninput="apiIdentityDraftChanged()" placeholder="例如 /v1/chat/completions" value="${escapeHtml(c.chatEndpoint||'')}"></div><div class="form-full"><label class="form-label">Models Endpoint Override（模型端点覆盖，可空）</label><input id="api-models-endpoint" class="field" placeholder="例如 /v1/models" value="${escapeHtml(c.modelsEndpoint||'')}"></div><div class="form-full"><label class="form-label">Extra Headers JSON（额外请求头 JSON 数据，可空）</label><textarea id="api-extra-headers" class="field textarea" placeholder='{"X-Custom-Key":"value"}'>${escapeHtml(c.extraHeaders||'')}</textarea></div></div></details></div></div>
    <div class="toolbar"><button class="primary-btn" onclick="saveApiSettings()">保存 API（接口）</button><button class="ghost-btn" onclick="testApiConnection()">检查模型列表</button><button class="ghost-btn" onclick="chooseApiImport()">⇧ 导入 API（接口）配置</button></div><div id="api-status" class="api-status"></div></section>
    <section class="settings-section"><h3><span class="mima-oss-icon mima-oss-icon--globe" aria-hidden="true"></span> 浏览器直连说明</h3><p class="helper">Standalone（独立版）是纯前端，因此 API（接口）服务必须允许浏览器跨域（CORS）。如果出现 “Failed to fetch（请求失败） / CORS（跨域）” 而地址和 Key（密钥）都正确，是 API 站点禁止网页直连，不是咪嘛馆剧情配置错误。此时需要换支持 CORS 的中转，或把本静态前端部署到该服务允许的来源。</p></section>`;
}
function apiIdentityDraftChanged(){
    const c=MimaStandalone.getApiConfig();const draft={...c,apiBase:qs('api-base')?.value?.trim()||'',
      chatEndpoint:qs('api-chat-endpoint')?.value?.trim()||'',model:qs('api-model')?.value?.trim()||''};
    const identity=MimaStandalone.apiCapacityIdentity(draft);
    const known=Number(c.modelCapacityProfiles?.[identity]);
    const field=qs('api-context-window');if(field)field.value=Number.isSafeInteger(known)&&known>=4096?String(known):'0';
    const p=MimaContextBudget.profile(c.modelContextBudgetProfiles?.[identity]);
    for(const [id,value] of [['api-budget-strategy',p.strategy],['api-input-limit',p.inputLimit],['api-memory-input-limit',p.memoryInputLimit],['api-reserve-percent',p.reservePercent],['api-default-output-reserve',p.defaultOutput]])if(qs(id))qs(id).value=String(value);
    const mode=qs('api-output-mode')?.value==='model'?'model':'global';
    const cap=mode==='model'?Number(c.modelOutputProfiles?.[identity]??0):Number(c.globalMaxTokens??c.maxTokens??0);
    const output=qs('api-max-tokens');if(output)output.value=String(cap);
    const status=qs('api-status');if(status)status.textContent=identity===c.contextWindowIdentity
      ?'模型身份未变。修改后仍需点击「保存 API」。'
      :'已切换模型或渠道（尚未保存）。该模型的上下文窗口独立设置，未确认时为 0；填写后点击「保存 API」。';
}
function syncApiModelSelect(){const sel=qs('api-model-select'),input=qs('api-model');if(sel?.value&&input){input.value=sel.value;apiIdentityDraftChanged();}}
function syncTemperature(source){const range=qs('api-temp-range'),num=qs('api-temperature'),pill=qs('api-temp-value');let v=Number(source==='range'?range?.value:num?.value);if(!Number.isFinite(v))v=.85;v=Math.max(.1,Math.min(2,v));if(range&&source!=='range')range.value=v;if(num&&source!=='number')num.value=v.toFixed(2);if(pill)pill.textContent=v.toFixed(2)}
function syncTopP(source){const range=qs('api-top-p-range'),num=qs('api-top-p'),pill=qs('api-top-p-value');const raw=source==='range'?range?.value:num?.value;const v=Number(raw);if(!Number.isFinite(v)||v<0||v>1)return;if(range&&source!=='range')range.value=String(v);if(num&&source!=='number')num.value=v.toFixed(2);if(pill)pill.textContent=v.toFixed(2)}
function populateApiModelSelect(models){const sel=qs('api-model-select');if(!sel)return;const current=qs('api-model')?.value.trim()||'';sel.innerHTML='<option value="">请选择 Model（模型）</option>'+models.map(x=>`<option value="${escapeHtml(x)}" ${x===current?'selected':''}>${escapeHtml(x)}</option>`).join('');if(current&&!models.includes(current)){const opt=document.createElement('option');opt.value=current;opt.textContent=`${current} · 手动`;opt.selected=true;sel.appendChild(opt)}}
function collectApiForm(){const temp=Math.max(.1,Math.min(2,Number(qs('api-temperature')?.value||.85)));return{apiBase:qs('api-base').value.trim(),apiKey:qs('api-key').value.trim(),model:qs('api-model').value.trim(),chatEndpoint:qs('api-chat-endpoint').value.trim(),modelsEndpoint:qs('api-models-endpoint').value.trim(),extraHeaders:qs('api-extra-headers').value.trim(),sendTemperature:qs('api-send-temp').checked,temperature:temp,sendTopP:qs('api-send-top-p')?.checked===true,topP:Number(qs('api-top-p')?.value),stream:qs('api-stream').checked,maxTokens:Number(qs('api-max-tokens').value||0),outputLimitMode:qs('api-output-mode')?.value==='model'?'model':'global',outputLimitExplicit:true,contextWindowTokens:Number(qs('api-context-window')?.value||0),contextBudgetExplicit:true,contextBudgetProfile:MimaContextBudget.profile({strategy:qs('api-budget-strategy').value,inputLimit:qs('api-input-limit').value,memoryInputLimit:qs('api-memory-input-limit').value,reservePercent:qs('api-reserve-percent').value,defaultOutput:qs('api-default-output-reserve').value}),continuationMode:qs('api-continuation-mode')?.value||'assistant_tail',prefixReturnsSuffix:qs('api-prefix-suffix')?.checked===true,thinkingMode:'normal',showThinking:qs('api-show-thinking')?.checked!==false,reasoningEffort:qs('api-reasoning-effort')?.value||'inherit',requestGeminiThoughts:qs('api-request-gemini-thoughts')?.checked===true}}
function saveApiSettings(){
    try{
        // Invalid numbers must not be silently clamped or saved as defaults.
        const temp=validatedSettingNumber('api-temperature','API 温度',0.1,2,false);
        const windowSize=validatedSettingNumber('api-context-window','模型上下文窗口',0,100000000,true,true);
        const maxTokens=validatedSettingNumber('api-max-tokens','最大输出 Tokens',0,100000000,true,true);
        const topP=validatedSettingNumber('api-top-p','Top-p 核采样',0,1,false);
        if(temp===null||windowSize===null||maxTokens===null||topP===null)return false;
        for(const [id,label,min,max] of [['api-input-limit','单次剧情输入上限',0,100000000],['api-memory-input-limit','记忆输入上限',0,100000000],['api-reserve-percent','安全预留',0,99],['api-default-output-reserve','默认输出预留',1,100000000]]){
            if(validatedSettingNumber(id,label,min,max,true,false)===null)return false;
        }
        const c=collectApiForm();
        MimaStandalone.resolveContextBudget(c,'story');
        MimaStandalone.resolveContextBudget(c,'memory');
        if(c.extraHeaders)JSON.parse(c.extraHeaders);
        MimaStandalone.saveApiConfig({...c,capacityExplicit:true});
        scheduleRequestTokenEstimate();
        const actual=MimaStandalone.getApiConfig();
        if(actual.temperature!==temp||actual.topP!==topP||actual.sendTopP!==c.sendTopP||actual.maxTokens!==maxTokens||actual.contextWindowTokens!==windowSize||actual.model!==c.model||actual.apiBase!==c.apiBase||actual.chatEndpoint!==c.chatEndpoint||actual.stream!==c.stream)
            throw new Error('保存后的 API 数值与输入不一致');
        localStorage.setItem(TEMP_KEY,String(c.temperature));
        toast(`API 配置已保存 · ${actual.stream?'流式已开启':'非流式已选择'}`);
        const el=qs('api-status');if(el)el.textContent=`✅ 已保存 · ${actual.stream?'后续新请求启用流式（stream:true）':'后续新请求为非流式'}。按原请求重试或重说仍会遵守原始快照。`;return true;
    }catch(e){
        const info=describeApiError(e);toast(`API（接口）配置错误：${info.message}`);
        const el=qs('api-status');if(el)el.textContent=`❌ ${info.code} · ${info.message}\n可能原因：${info.hint}`;return false;
    }
}
async function loadApiModels(){if(!saveApiSettings())return;const status=qs('api-status');status.textContent='正在拉取模型……';try{const models=await MimaStandalone.listModels();populateApiModelSelect(models);status.textContent=`✅ 拉到 ${models.length} 个 Model（模型）。现在可以点击上方下拉框展开选择，也可以继续手填。`;if(models.length&&!qs('api-model').value){qs('api-model').value=models[0];populateApiModelSelect(models);apiIdentityDraftChanged()}}catch(e){const info=describeApiError(e);status.textContent=`❌ ${info.code}${info.status?` · HTTP（状态码） ${info.status}`:''}\n${info.message}\n可能原因：${info.hint}`}}
async function testApiConnection(){if(!saveApiSettings())return;const status=qs('api-status');status.textContent='正在读取模型列表……';try{const r=await MimaStandalone.testApi();status.textContent=`✅ 模型列表可访问，共 ${r.count} 个；本操作未测试聊天生成。`;populateApiModelSelect(r.models)}catch(e){const info=describeApiError(e);status.textContent=`❌ ${info.code}${info.status?` · HTTP（状态码） ${info.status}`:''}\n${info.message}\n可能原因：${info.hint}`}}
function describeApiError(e){const message=e?.message||e?.msg||(typeof e==='string'?e:'未知 API 错误');const code=e?.code||(/Failed to fetch|NetworkError|Load failed|CORS/i.test(message)?'E_API_NETWORK_CORS':'E_API_UNKNOWN');const status=Number(e?.status)||0;let hint=e?.hint||'';if(!hint&&code==='E_API_NETWORK_CORS')hint='浏览器 Fetch 在拿不到响应时无法可靠区分 CORS、网络断线、证书错误或“网关错误响应缺少 CORS 头”。如果同一配置一会成功一会失败，更像中转/CDN 节点抖动，而不是你的剧情数据坏了。';if(!hint&&code==='E_STREAM_INTERRUPTED')hint='流式连接已建立后中断。不要自动重复计费；可点击“仅重试本轮”手动重试，玩家消息不会重复写入。';if(!hint&&code==='E_API_REFUSAL_CONTENT')hint='模型把拒绝文本当普通回复返回；正文已拦截且不会进入角色历史或旧版本。可手动重试，不会自动重复计费。';if(!hint)hint='请检查 API（接口）地址、密钥、模型名、参数兼容性以及中转站状态。';return{message,code,status,hint,details:e?.details||'',partialDraft:typeof e?.partialDraft==='string'?e.partialDraft.slice(0,24000):''}}
function friendlyApiError(e){const i=describeApiError(e);return `${i.code}${i.status?` · HTTP（状态码） ${i.status}`:''} · ${i.message}\n可能原因：${i.hint}`}
function chooseApiImport(){qs('api-config-file-input').value='';qs('api-config-file-input').click()}
async function importApiConfigFile(file){if(!file)return;try{const raw=JSON.parse(await file.text()),src=raw.data||raw;const temperature=Number(src.temperature??localStorage.getItem(TEMP_KEY)??.85);MimaStandalone.replaceApiConfigSnapshot({apiBase:src.apiBase||src.baseUrl||src.base_url||'',outputLimitMode:src.outputLimitMode==='model'?'model':'global',globalMaxTokens:src.globalMaxTokens??src.maxTokens??0,modelOutputProfiles:src.modelOutputProfiles||{},modelCapacityProfiles:src.modelCapacityProfiles||{},modelContextBudgetProfiles:src.modelContextBudgetProfiles||{},contextWindowIdentity:src.contextWindowIdentity||'',outputLimitExplicit:true,apiKey:src.apiKey||src.api_key||src.key||'',model:src.model||'',chatEndpoint:src.chatEndpoint||'',modelsEndpoint:src.modelsEndpoint||'',extraHeaders:typeof src.extraHeaders==='string'?src.extraHeaders:src.extraHeaders?JSON.stringify(src.extraHeaders):'',sendTemperature:src.sendTemperature!==false,temperature,sendTopP:src.sendTopP===true,topP:src.topP??src.top_p??1,stream:!!(src.stream??src.streaming),...(Object.prototype.hasOwnProperty.call(src,'maxTokens')?{maxTokens:src.maxTokens}:{}),contextWindowTokens:Number(src.contextWindowTokens??src.context_window??0),capacityExplicit:true,continuationMode:src.continuationMode==='deepseek_prefix'?'deepseek_prefix':'assistant_tail',prefixReturnsSuffix:src.prefixReturnsSuffix===true,thinkingMode:src.thinkingMode||'normal',showThinking:src.showThinking!==false,reasoningEffort:src.reasoningEffort||'inherit',requestGeminiThoughts:src.requestGeminiThoughts===true});localStorage.setItem(TEMP_KEY,String(temperature));renderApiTab(qs('settings-content'));toast('API（接口）配置已导入到当前浏览器')}catch(e){toast(`API（接口）配置导入失败：${e.message}`)}}

function renderPureRequestControls(box){
 const ps=currentSessionData?.promptSettings||{},section=document.createElement('section');section.className='settings-section';
 section.innerHTML=`<h3>纯净请求</h3><p class="helper">默认只发送已挂载资料、已启用记忆和真实历史。扫描后按最终请求核对来源与字节数；未知来源显示未核实。格式解析与单轮结束在本地执行。</p><label class="form-label" for="prompt-input-projection">API 中的玩家输入与历史</label><select id="prompt-input-projection" class="field"><option value="raw" ${ps.apiInputProjection!=='semantic'?'selected':''}>原样正文（默认，不添加输入标签）</option><option value="semantic" ${ps.apiInputProjection==='semantic'?'selected':''}>结构化语义（按每条消息保存的输入模式）</option></select><label class="check-row"><input id="prompt-attach-format" type="checkbox" ${ps.attachFormatInstructions===true?'checked':''}> 将格式合同、续写位置与所选状态栏视角附加至模型请求</label><p class="row-sub">选择结构化语义时保留台词、动作、舞台说明及私密心理的区分。输入模式在上下文设置中选择。关闭附加格式文字时，原格式及视角选择仍保留，本地检查继续生效。扫描下方实际消息可查看具体发送内容。</p><p class="row-sub">这些选项影响下一次按当前挂载生成；按原请求重说或重试沿用冻结快照，旧来源与指定后缀兼容清理会在实际请求诊断中标明。可选择「按当前挂载重说」应用新设置。</p><p id="prompt-purity-feedback" class="row-sub" role="status"></p>`;
 box.prepend(section);
 const save=async()=>{try{
   const owner=currentSessionId;
   const saved=await patchCurrent({promptSettings:{...currentSessionData.promptSettings,
     apiInputProjection:section.querySelector('#prompt-input-projection').value,
     attachFormatInstructions:section.querySelector('#prompt-attach-format').checked}},true);
   if(saved&&owner===currentSessionId){section.querySelector('#prompt-purity-feedback').textContent='已保存，下次按当前挂载生成生效。';await refreshPromptInspector();}
 }catch(error){section.querySelector('#prompt-purity-feedback').textContent='保存失败：'+error.message;}};
 section.querySelectorAll('input,select').forEach(el=>{el.disabled=!currentSessionData;el.onchange=save;});
}
function requestAuditOperationLabel(value){
 return {send:'发送',regenerate_original:'按原请求重说',regenerate_current:'按当前挂载重说',retry:'重试原轮',continue:'续写',auto_advance:'推进剧情'}[value]||value||'旧记录（操作来源未核实）';
}
function requestAuditSummaryText(audit){
 if(!audit)return '来源未核实：此记录没有最终请求审计，不能把缺失数字视作 0。';
 const p=audit.summary||{},count=p.verified?`${p.automaticNarrativeCount} 条 / ${p.automaticNarrativeBytes} 字节`:'未核实';
 return `${audit.lineage==='frozen_history'?'冻结历史来源':'当前挂载来源'} · 程序自动文字：${count}。已确认的程序文字 ${p.knownAutomaticCount??'未核实'} 条；未核实来源 ${p.unknownCount??'未核实'} 条；用户显式启用格式 ${p.explicitFormatCount??'未核实'} 条 / ${p.explicitFormatBytes??'未核实'} 字节。`;
}
const requestSourceLabels={
 canonical_history:'剧情历史 History',preset:'已挂载预设',persona:'Persona',world_info:'世界书',
 memory:'记忆',director_note:'导演备注',builtin:'程序内建文字',optional_format:'显式启用的格式合同',
 player_material:'用户资料',unknown:'未知或未核实来源'
};
const diagnosticInteger=value=>Number.isSafeInteger(value)&&value>=0;
const diagnosticNumber=value=>diagnosticInteger(value)?value.toLocaleString():'未记录';
function requestSourcePosition(source){
 const placement=source.actualStoryPlacement||source.storyPlacement;
 const storyLabel={system:'系统提示词',story_start:'剧情开头',before_last_user:'最后一轮用户发言前',after_last_user:'最后一轮用户发言后'}[placement];
 const worldSection=source.kind==='world_info'?{worldbook_front:'系统前段',worldbook_middle:'系统中段',worldbook_back:'系统后段'}[source.section]:null;
 return [presetInjectionPositionLabels[source.injectionPosition]||storyLabel||worldSection,source.position,source.slot,source.depth==null?null:'深度 '+source.depth].filter(value=>value!=null&&value!=='').join(' / ');
}
function presetTraceMarkup(row){
 const placement=row.injectionPosition||row.actualStoryPlacement;
 const position=placement?presetLocationLabel(placement):'位置未核实';
 const reason={included:'已进入本次预览',missing_preset:'挂载资源缺失',invalid_placement:'放置位置无效',disabled:'预设已停用',empty:'正文为空'}[row.reason]||'未注入';
 const order=row.injected?`预计消息 #${row.sendIndex}`:'未注入';
 const mount=row.mounted?'已挂载':'未挂载';
 return `<div class="hit-item">${escapeHtml(row.name||row.id)} · ${escapeHtml(position)} · ${escapeHtml(row.role||'—')} · 顺序 ${row.priority??'—'} · ${mount} · ${order} · ${reason}${row.frozen?' · 冻结版本':''}${row.injected&&row.actualStoryPlacement!==row.storyPlacement?' · 暂无用户发言':''}</div>`;
}
function renderActualApiMessages(root,d,{actual=false,record=null}={}){
 const section=document.createElement('section');section.className='settings-section mima-request-audit';
 const head=document.createElement('h4');head.textContent=actual?'本次发送给模型的完整消息':'API 消息预览';section.append(head);
 const line=(text,className='row-sub')=>{const node=document.createElement('p');node.className=className;node.textContent=text;return node;};
 const button=(label,action)=>{const node=document.createElement('button');node.type='button';node.className='ghost-btn';node.textContent=label;node.onclick=action;return node;};
 const disclosure=(label,className)=>{const details=document.createElement('details'),summary=document.createElement('summary');details.className=className;summary.textContent=label;details.append(summary);return details;};
 const preview=d.messagePreview||[],audit=d.requestAudit||null;
 const estimate=audit?.tokenEstimate||d.requestTokenEstimate||(!actual?MimaStandalone.estimateRequestTokens(d.apiBody):null);
 const count=record?.messageCount||audit?.messageCount||d.apiBody?.messages?.length||preview.length;
 const requestBytes=record?.requestBytes||audit?.bodyBytes;
 const total=diagnosticInteger(estimate?.inputTokens)?estimate.inputTokens:null;
 const totals=line('消息 '+diagnosticNumber(count)+' 条 · 估算输入 '+diagnosticNumber(total)+' tokens'+
   (actual?' · 请求体 '+diagnosticNumber(requestBytes)+' B UTF-8':''),'row-sub request-token-summary');
 if(total!==null)totals.dataset.tokens=String(total);
 const state=record?.transport?.responseReceivedAt?'已收到 HTTP 响应':record?.fetchInvoked?'已调用，响应未记录':'已组装，请求送达未核实';
 const result={committed:'已保存',rejected:'失败',aborted:'已停止',conflict:'结算冲突',preparing:'准备中',requesting:'请求中',provider_returned:'收到服务商结果'}[record?.status];
 const operation=requestAuditOperationLabel(audit?.operation||record?.action);
 section.append(totals,line(actual?`${operation} · ${result||state}${result?' · '+state:''}`:'本次普通发送的预览，尚未调用模型。'));
 if(actual){
   const rawUsage=record?.providerUsage;
   const usage=MimaStandalone.extractUsageMetrics({usage:rawUsage},record?.model);
   const metrics=[['输入',usage?.inputTokens],['输出',usage?.outputTokens],['合计',usage?.totalTokens],
     ['缓存命中',usage?.cachedTokens??rawUsage?.cache_read_input_tokens],['缓存写入',rawUsage?.cache_creation_input_tokens]]
     .filter(([,n])=>diagnosticInteger(n)).map(([name,n])=>name+' '+n.toLocaleString()).join(' · ');
   section.append(line(metrics?'服务商报告 tokens · '+metrics:'服务商未返回 token 用量。','row-sub diag-token-stats'),
     line('本机诊断占用估算 '+diagnosticNumber(d.localArchiveBytes)+' B'));
 }
 if(audit?.continuation||audit?.lineage==='frozen_history'){
  section.append(line([audit.lineage==='frozen_history'?'沿用原轮冻结消息':'当前挂载',
   {complete_missing:'补齐原回复',separate:'独立下一轮'}[audit.continuation],audit.compatibilityChanges?.length?`兼容调整 ${audit.compatibilityChanges.length} 条`:null].filter(Boolean).join(' · ')));
 }
 const proof=disclosure('请求完整性与来源依据','request-proof');
 proof.append(line(requestAuditSummaryText(audit)));
 const sentHash=actual?record?.requestBodySha256:null;
 const verification=line(actual?(sentHash||audit?.bodySha256?'客户端发送完整性：待校验':'客户端发送完整性：未验证（旧记录缺少凭据）'):'客户端发送完整性：预览尚未发送');
 section.append(verification);
 if(sentHash&&sentHash!==audit?.bodySha256)proof.append(line(`实际发送 SHA-256 ${sentHash}`,'row-sub request-hashes'));
 if(audit?.bodySha256||audit?.messagesSha256)proof.append(line(`请求 SHA-256 ${audit.bodySha256||'未记录'} · 消息序列 SHA-256 ${audit.messagesSha256||'未记录'}`,'row-sub request-hashes'));
 if(actual&&audit?.preparedMatch)proof.append(line({matched:'准备快照与发送序列化匹配。',different:'准备快照与发送序列化有差异。',unverified:'没有可核对的准备快照。'}[audit.preparedMatch]||'准备快照状态未记录。'));
 section.append(proof);
 section.append(line(record?.providerUsageTelemetry==='suspicious'?'Provider 接收完整性：无法直接验证 · Provider 遥测可疑':'Provider 接收完整性：无法直接验证'));
 if(actual){
   const requested=record?.requestedModel||record?.requestMeta?.requestedModel||record?.requestMeta?.model||record?.model||null;
   const declared=record?.responseDeclaredModel||null;
   const identity=record?.responseModelConflict?'流式声明冲突':!declared?'上游未声明':requested===declared?'同名':'名称不同';
   section.append(line('请求模型：'+(requested||'未记录')),line('响应声明模型：'+(declared||'上游未提供')),line('身份状态：'+identity));
   if(record?.responseModelConflict)section.append(line('流式声明序列：'+(record.responseDeclaredModels||[]).join(' → ')));
   if(record?.responseModelHeaderHint)section.append(line('响应头模型线索：'+Object.entries(record.responseModelHeaderHint).map(([k,v])=>k+'='+v).join(' · ')));
   if(record?.providerUsageTelemetry==='suspicious')section.append(line('Provider 报告的输入 token 与客户端估算差异很大；可能是 tokenizer/usage 口径差异、中转遥测异常或上下文处理差异，不能仅凭此项认定截断。'));
 }
 const storedLedger=audit?.sourceDecisionLedger||d.sourceDecisionLedger;
 // Re-check only the record's frozen evidence. Never consult current mounts
 // to manufacture source identities missing from an older archive.
 const ledger=storedLedger&&audit?MimaStandalone.auditSourceDecisionLedger(storedLedger,audit.rows||[],audit.lineage):storedLedger;
 const decisions=disclosure('Persona、预设与世界书进入／未进入原因','request-source-ledger');
 const decisionBody=document.createElement('div');decisions.append(decisionBody);
 const reasons={entered:'已进入',disabled:'已停用',empty:'正文为空',not_selected:'未挂载',worldbook_keyword_miss:'关键词激活未命中',budget_excluded:'被世界书预算排除',invalid_source:'资源或位置无效',source_not_in_final_body:'最终消息未包含该来源',unverified_source_identity:'旧来源配对或投影未核实'};
 const ledgerRows=ledger?.entries||[];
 function ledgerPage(page=0){
   decisionBody.replaceChildren();
   if(!ledger){decisionBody.append(line('这条旧记录没有来源决策账本。现有消息来源凭据和完整请求仍可查看。'));return;}
   const wb=ledger.worldbooks;
   if(wb)decisionBody.append(line(`世界书候选 ${wb.candidateBooks} 本／${wb.candidateEntries} 条 · 启用 ${wb.enabledEntries} 条 · 激活命中 ${wb.matchedEntries} 条 · 已核实进入 ${wb.enteredEntries} 条${wb.unverifiedEntries?' · 来源未核实 '+wb.unverifiedEntries+' 条':''}`));
   for(const entry of ledgerRows.slice(page*24,(page+1)*24)){
     const name=(entry.bookName?entry.bookName+' / ':'')+(entry.name||entry.section||entry.sourceId||'未选资源');
     const row=disclosure(name+' · '+(reasons[entry.decisionReason]||entry.decisionReason),'request-ledger-row');
     row.ontoggle=()=>{
       row.querySelector('pre')?.remove();if(!row.open)return;
       const pre=document.createElement('pre');pre.className='prompt-pre';pre.textContent=JSON.stringify(entry,null,2);row.append(pre);
     };
     row.append(line([entry.category,entry.section||entry.placement,entry.enabled===true?'已启用':entry.enabled===false?'已停用':'启用状态未记录',entry.decision==='unverified'?'是否进入最终消息尚未核实':entry.finalMessageIndices?.length?'最终消息 '+entry.finalMessageIndices.map(i=>'#'+(i+1)).join('、'):'未进入最终消息'].filter(Boolean).join(' · ')));
     if(entry.category==='world_info'&&entry.finalMessageHashes?.length)row.append(line('finalMessageHashes 是包含本条目的最终消息 hash；条目自身正文 hash 为 contentSha256。'));
     decisionBody.append(row);
   }
   if(ledgerRows.length>24){
     const nav=document.createElement('div');nav.className='toolbar';
     const prev=button('上一组',()=>ledgerPage(page-1)),next=button('下一组',()=>ledgerPage(page+1));prev.disabled=page===0;next.disabled=(page+1)*24>=ledgerRows.length;
     nav.append(prev,line(`${page*24+1}–${Math.min((page+1)*24,ledgerRows.length)} / ${ledgerRows.length}`),next);decisionBody.append(nav);
   }
 }
 decisions.ontoggle=()=>{if(decisions.open)ledgerPage();else decisionBody.replaceChildren();};section.append(decisions);
 const area=document.createElement('div');area.className='request-message-list';
 const notes=line('');notes.setAttribute('role','status');
 const stored=!!(record?.request||record?.requestArchive)&&!record?.requestArchiveMissing;
 const canRead=actual?stored:!!d.apiBody;
 let reading=null,openArchive=null,ordered=false,rows=[];
 const releaseCollapsed=()=>{if(!area.querySelector('.request-message[open]'))openArchive=null;};
 const read=async()=>{
   if(!canRead)throw Error('完整请求正文未留存');
   if(!actual)return {body:d.apiBody,raw:JSON.stringify(d.apiBody)};
   if(openArchive)return openArchive;
   const job=reading??=MimaDiagnosticJournal.readRequestBody(record);
   try{
     const value=await job;
     if(section.isConnected){
       if(area.querySelector('.request-message[open]'))openArchive=value;
       verification.textContent=value.verified?'客户端发送完整性：已验证，归档与发送凭据一致。':'客户端发送完整性：未验证，缺少可对照的发送凭据。';
     }
     return value;
   }catch(error){
     if(section.isConnected)verification.textContent='客户端发送完整性：校验失败，'+error.message;
     throw error;
   }finally{if(reading===job)reading=null;}
 };
 function makeRows(items){
   const auditRows=new Map((audit?.rows||[]).map(row=>[row.index,row]));
   return Array.from({length:items?.length??count},(_,index)=>{
     const item=items?.[index],proofRow=auditRows.get(index);
     const source=d.messageSources?.[index]||item?.source||{};
     const verified=proofRow?.verification==='verified'&&proofRow.sourceMatch!=='different';
     const category=verified&&Object.hasOwn(requestSourceLabels,proofRow.category)?proofRow.category:'unknown';
     return {index,role:item?.role||proofRow?.role||'未记录',prefix:item?.prefix===true||proofRow?.prefix===true,
       verified,category,source,proof:proofRow,position:requestSourcePosition(source),
       sourceId:proofRow?.sourceId||source.sourceId||source.messageId||null,
       tokens:proofRow?.estimatedTokens??estimate?.messageTokens?.[index],bytes:proofRow?.bytes};
   });
 }
 const toolbar=document.createElement('div');toolbar.className='toolbar';
 const mode=button('按实际发送顺序查看',()=>{ordered=!ordered;showRows();});mode.setAttribute('aria-pressed','false');
 function message(row){
   const view=disclosure(`#${row.index+1} ${row.role}${row.prefix?' · prefix=true':''}${ordered?' · '+requestSourceLabels[row.category]:''} · ${diagnosticNumber(row.tokens)} tokens · ${diagnosticNumber(row.bytes)} B`,'request-message');
   view.dataset.requestIndex=String(row.index);
   const proof=row.proof;
   const info=line([
     `来源 ID ${row.sourceId||'未记录'}`, row.verified?'已核实':proof?'来源未核实':'来源凭据未记录',
     proof?.sourceIdentityVersion===2&&proof.sourceRefs?.length?'结构化世界书来源 '+proof.sourceRefs.length+' 条（具体配对见来源账本）':null,
     row.category==='world_info'&&proof?.sourceIdentityVersion!==2?'具体世界书条目配对未核实':null,
     proof?.enabled===true?'已启用':proof?.enabled===false?'来源标记为停用，需核对':'启用状态未核实',
     `插入位置 ${row.position||'未记录'}`, row.source.originalRole&&row.source.originalRole!==row.role?'原角色 '+row.source.originalRole:null,
     proof?.lineage==='frozen_history'?'冻结来源':null,
     row.verified&&row.category==='optional_format'&&proof.enabled===true?'用户显式启用的格式合同':null,
     proof?.inputProjection?'输入投影：'+proof.inputProjection:null,
     proof?.sourceMatch==='different'?'最终文字与来源投影哈希不同，未核实':null,
   ].filter(Boolean).join(' · '),'row-sub request-message-origin');
   const body=document.createElement('div');body.className='request-message-body';view.append(info,body);
   let ticket=0;
   view.ontoggle=async()=>{
     const turn=++ticket;body.replaceChildren();
     if(!view.open){releaseCollapsed();return;}
     body.append(line('正在读取这条消息…'));
     try{
       const from=preview[row.index]||(await read()).body.messages?.[row.index];
       if(!view.isConnected||!view.open||turn!==ticket)return;
       if(!from)throw Error('原请求中没有这一条消息');
       const text=typeof from.content==='string'?from.content:JSON.stringify(from.content??null);
       const pre=document.createElement('pre');pre.className='prompt-pre';pre.textContent=text;body.replaceChildren(pre);
     }catch(error){if(view.isConnected&&view.open&&turn===ticket)body.replaceChildren(line(error.message));}
     window.MimaNativePolish?.content(qs('settings-content'));
   };
   return view;
 }
 function list(container,entries,initial=0){
   const size=24;
   const page=Math.min(Math.floor(initial/size),Math.max(0,Math.ceil(entries.length/size)-1));
   container.replaceChildren(...entries.slice(page*size,(page+1)*size).map(message));
   releaseCollapsed();
   if(entries.length>size){
     const nav=document.createElement('div');nav.className='toolbar request-page-nav';
     const previous=button('上一组',()=>list(container,entries,(page-1)*size));previous.disabled=page===0;
     const next=button('下一组',()=>list(container,entries,(page+1)*size));next.disabled=(page+1)*size>=entries.length;
     nav.append(previous,line(`${page*size+1}–${Math.min((page+1)*size,entries.length)} / ${entries.length}`),next);
     container.append(nav);
   }
   window.MimaNativePolish?.content(qs('settings-content'));
 }
 function groupMetric(entries,field,suffix){
   let sum=0,missing=0;
   for(const row of entries){if(diagnosticInteger(row[field]))sum+=row[field];else missing++;}
   return {sum,missing,label:missing===entries.length?suffix+' 未记录':sum.toLocaleString()+' '+suffix+(missing?'（部分）':'')};
 }
 function showRows(target=null){
   area.replaceChildren();releaseCollapsed();
   mode.textContent=ordered?'按来源分组':'按实际发送顺序查看';
   mode.setAttribute('aria-pressed',String(ordered));mode.hidden=!rows.length;
   if(ordered){list(area,rows,target??0);return;}
   for(const category of Object.keys(requestSourceLabels)){
     const entries=rows.filter(row=>row.category===category);if(!entries.length)continue;
     const tokens=groupMetric(entries,'tokens','tokens'),bytes=groupMetric(entries,'bytes','B');
     const share=!tokens.missing&&total>0?' · '+(tokens.sum/total*100).toLocaleString(undefined,{maximumFractionDigits:1})+'%':'';
     const detail=disclosure(`${requestSourceLabels[category]} · ${entries.length} 条 · ${tokens.label}${share} · ${bytes.label}`,'request-source-group');
     const children=document.createElement('div');
     detail.append(children);detail.ontoggle=()=>{
       if(detail.open)list(children,entries);
       else{children.replaceChildren();releaseCollapsed();}
       window.MimaNativePolish?.content(qs('settings-content'));
     };
     area.append(detail);
   }
 }
 async function checkSources(){
   notes.textContent='正在核对最终请求与来源…';
   try{
     const archive=await read();
     if(!section.isConnected)return;
     if(!archive.verified){notes.textContent='这条记录缺少可验证的最终请求凭据。';return;}
     const seen=new Map();let unverified=0;
     for(const row of rows){
       const hash=row.proof?.contentSha256;
       if(!row.verified||!row.sourceId||!row.position||!hash||row.proof?.sourceMatch!=='matched'){unverified++;continue;}
       const refs=row.proof?.sourceRefs;
       if(row.category==='world_info'&&(row.proof?.sourceIdentityVersion!==2||!refs?.length)){unverified++;continue;}
       if((row.proof.chars||0)<24)continue;
       const identity=row.category==='world_info'?refs.map(ref=>[ref.bookId,ref.entryId,ref.occurrence]):[row.sourceId,row.source.resourceId||null,row.source.section||null];
       const key=JSON.stringify([identity,row.role,row.prefix,row.position,hash]);
       if(!seen.has(key))seen.set(key,[]);
       seen.get(key).push(row);
     }
     const candidates=[];
     for(const group of seen.values()){
       if(group.length<2)continue;
       const matching=[];
       for(const row of group){
         const actualMessage=archive.body.messages?.[row.index];
         if(actualMessage?.role!==row.role)continue;
         const content=typeof actualMessage.content==='string'?actualMessage.content:JSON.stringify(actualMessage.content??null);
         if((await MimaRequestHash.digestText(content)).sha256===row.proof.contentSha256)matching.push(row);
       }
       if(matching.length>=2)candidates.push(matching);
     }
     if(!section.isConnected)return;
     notes.textContent=(candidates.length?`发现 ${candidates.length} 组具有同一来源、位置和正文哈希的消息。`:'有完整位置凭据的消息中未发现疑似重复。')+
       (unverified?` ${unverified} 条来源或位置未核实。`:'');
     for(const group of candidates){
       const actions=document.createElement('span');actions.className='request-duplicate-links';
       for(const row of group)actions.append(button('#'+(row.index+1),()=>{
         ordered=true;showRows(row.index);
         const target=area.querySelector(`[data-request-index="${row.index}"]`);
         target.open=true;target.querySelector('summary').focus();
       }));
       notes.append(actions);
     }
   }catch(error){if(section.isConnected)notes.textContent='来源核对失败：'+error.message;}
   finally{window.MimaNativePolish?.content(notes);}
 }
 if(preview.length||d.apiBody?.messages?.length)rows=makeRows(preview.length?preview:d.apiBody.messages);
 else if(audit?.rows?.length===count)rows=makeRows();
 else if(canRead)toolbar.append(button('读取旧记录的消息',async()=>{
   try{const exact=await read();if(section.isConnected){rows=makeRows(exact.body.messages);showRows();}}
   catch(error){if(section.isConnected)notes.textContent=error.message;}
 }));
 const groupActions=document.createElement('div');groupActions.className='toolbar';groupActions.append(mode);
 if(canRead){
   if(actual)toolbar.append(button('核查重复来源',checkSources));
   toolbar.append(button('复制完整请求',async()=>{
     try{const value=await read();if(!section.isConnected)return;await copyTextPortable(value.raw);toast('已复制完整请求','success');}
     catch(error){if(section.isConnected)toast('复制失败：'+error.message,'error');}
   }),button('下载完整请求',async()=>{
     try{const value=await read();if(section.isConnected)await downloadText('咪嘛馆-实际请求.json',value.raw,'application/json;charset=utf-8');}
     catch(error){if(section.isConnected)toast('下载失败：'+error.message,'error');}
   }));
 }else if(actual)notes.textContent=record?.requestArchiveMissing?'请求归档缺失，现有诊断与来源摘要仍保留。':'这条记录没有留存完整请求。';
 if(!actual){
   const trace=disclosure('输入正则与本轮前后差异','request-proof');
   trace.ontoggle=()=>{
     if(!trace.open){trace.querySelector('pre')?.remove();return;}
     const pre=document.createElement('pre');pre.className='prompt-pre';
     pre.textContent=JSON.stringify({input:d.inputPreview,rules:d.regexRules||[],prompt:d.regexTrace||[]},null,2);trace.append(pre);
   };
   section.append(trace);
 }
 section.append(groupActions,area,toolbar,notes);showRows();
 if(actual)root.append(section);else root.prepend(section);
}
function renderPromptTab(box){box.innerHTML=`<section class="settings-section"><h3><span class="mima-oss-icon mima-oss-icon--flask" aria-hidden="true"></span> 本次正常新请求的提示词预览</h3><p class="helper">只预览、不调用 LLM。咪嘛馆在模型上下文容量允许时优先提供完整原始剧情；每轮各注入一份已启用 Persona / Preset 与预算内命中的 Worldbook。模型窗口不足时按完整轮次分批裁剪，默认每批10轮且至少保留最新20轮；未有可信来源范围的滚动摘要时暂停，不请求 Provider。原始 History 永远完整保留。v1.1.4 还会显示上游返回的缓存命中统计；没有统计不等于没有缓存。</p><div class="toolbar"><button class="primary-btn" onclick="refreshPromptInspector()">扫描本轮 Prompt（提示词）</button><button class="ghost-btn" onclick="switchSettingsTab('diagnostics')">核对各操作的实际请求</button></div><div id="prompt-inspector"><div class="row-sub">点击上方按钮生成预览。</div></div></section>`;renderPureRequestControls(box);}
async function refreshPromptInspector(){
    const targetSessionId=currentSessionId,root=qs('prompt-inspector'),epoch=settingsRenderEpoch;
    if(!targetSessionId||!root)return;
    root.innerHTML='<div class="row-sub">正在组装……</div>';
    const res=await fetchStory(`/sessions/${encodeURIComponent(targetSessionId)}/prompt-preview`,'POST',{draft:qs('story-input').value,directorNote:qs('director-note').value});
    if(targetSessionId!==currentSessionId||epoch!==settingsRenderEpoch||root!==qs('prompt-inspector')||settingsTab!=='prompt'||!isSettingsOpen())return;
    if(!res.success){
        root.replaceChildren();
        const error=document.createElement('p');error.className='helper';error.textContent=`本轮请求已暂停（未调用模型）：${res.msg||'预算预检未通过'}${res.code?' · '+res.code:''}`;root.appendChild(error);
        if(res.hint){const guide=document.createElement('p');guide.className='helper';guide.textContent=res.hint;root.appendChild(guide);}
        if(res.code==='E_CONTEXT_MEMORY_COVERAGE'){
            const memory=document.createElement('button');memory.type='button';memory.className='ghost-btn';memory.textContent='查看滚动记忆 / 免费请求计划';memory.onclick=()=>switchSettingsTab('memory');root.appendChild(memory);
        }
        window.MimaNativePolish?.content(root);
        return;
    }
    const d=res.data,u=d.upstreamUsage||MimaStandalone.getLastUsage?.()||null;
    const cached=u?.cachedTokens;
    const hasCached=cached!==null&&cached!==undefined&&Number.isFinite(Number(cached));
    const cacheText=hasCached?Number(cached).toLocaleString():'—';
    const cacheNote=u?`最近一次上游 usage${u.model?` · ${escapeHtml(u.model)}`:''}${hasCached?`：缓存命中 ${Number(cached).toLocaleString()} tokens`:'：未提供 cached tokens 字段'}。`:'当前中转/模型尚未返回可识别的 usage 统计。';
    root.innerHTML=`<div class="prompt-stats"><div class="stat-card"><div class="stat-num">${Number(d.estimatedInputTokens||0).toLocaleString()}</div><div class="stat-label">估算输入 Tokens</div></div><div class="stat-card"><div class="stat-num">${d.recentMessageCount}/${d.recentMessageLimit||'—'}</div><div class="stat-label">最近消息窗口</div></div><div class="stat-card"><div class="stat-num">${d.matchedWorldbookEntries.length}</div><div class="stat-label">世界书命中</div></div><div class="stat-card"><div class="stat-num">${cacheText}</div><div class="stat-label">最近缓存命中 Tokens</div></div><div class="stat-card"><div class="stat-num">${d.systemChars}</div><div class="stat-label">System 字符</div></div><div class="stat-card"><div class="stat-num">${d.finalMessageCount}</div><div class="stat-label">最终 Messages</div></div></div><div class="cache-insight-card"><strong>🧊 Cache Insight（缓存观察）</strong><div class="row-sub">${cacheNote} 缓存是否真正命中由上游 Provider 决定；咪嘛馆不会伪造“已缓存”。</div></div><div class="row-sub">${d.contextTrace?.uncoveredRawCount?`本轮有 ${d.contextTrace.uncoveredRawCount} 条待总结旧原文处于最近窗口外；相关检索 ${d.contextTrace.retrievedCount} 条，未覆盖 ${d.contextTrace.omittedCount} 条（原文仍在本地）。`:'旧原文覆盖无额外缺口。'} ${d.contextTrace?.budgetVerified?'上下文预算：使用玩家配置的模型窗口。':'模型上下文窗口未核实：大请求将拒绝发送；请填写服务商真实窗口，不会猜测 32K 或 100 万容量。'} · 分批移出 ${Number(d.contextTrace?.plannedTrimRounds||0)} 轮，保留至少 ${Number(d.contextTrace?.protectedRecentRounds||20)} 轮，记忆来源覆盖 ${d.contextTrace?.memoryCoverageProof?'已核对':'未验证'}。</div><div class="row-sub">🧹 历史 HTML 净化：${escapeHtml(d.historyHtmlProjection?.mode==='raw'?'已关闭':'已开启')} · 发送历史中转换 ${Number(d.historyHtmlProjection?.changedMessages||0)} / ${Number(d.historyHtmlProjection?.processedMessages||0)} 条角色消息 · 减少 ${Number(d.historyHtmlProjection?.savedChars||0).toLocaleString()} 字符 · 粗估减少 ${Number(d.historyHtmlProjection?.estimatedTokensSaved||0).toLocaleString()} Tokens（不是上游精确计费）。玩家消息与 System 预设不计入此项。</div><h4>本轮 Prompt 构成（字符数，非精确 Tokens）</h4><div class="hit-list">${(d.sections||[]).slice().sort((a,b)=>b.chars-a.chars).map(x=>`<div class="hit-item">${escapeHtml(x.source?.kind==='preset'?(x.source.name||x.name)+' · '+presetLocationLabel(x.source.injectionPosition):x.name)}：${Number(x.chars||0).toLocaleString()} 字符</div>`).join('')||'<div class="hit-item">暂无项目</div>'}</div><h4>本轮记忆注入情况</h4><div class="hit-list">${(d.memoryTrace||[]).map(x=>`<div class="hit-item">${x.kind==='rolling'?'滚动剧情摘要':x.kind==='core'?'核心记忆':`事实记忆 第${x.startRound}–${x.endRound}轮`}：${x.injected?'✅ 预计注入本轮 System':'— 本轮未注入'} · ${Number(x.chars||0)} 字 · ${escapeHtml(x.reason||'unknown')}${!x.sourceCurrent&&x.injected?' · 旧剧情已修改，但保留玩家选择的记忆注入':''}</div>`).join('')||'<div class="hit-item">没有可用记忆记录</div>'}</div><div class="row-sub">这反映当前时间线的 Prompt 预览；旧轮冻结重说和失败重试仍按原请求快照发送，不自动追加新记忆。</div><h4>本轮世界书</h4><div class="row-sub">本轮预算：${Number(d.worldbookBudgetChars??0).toLocaleString()} 字符，实际占用：${Number(d.worldbookUsedChars??0).toLocaleString()} 字符。未注入条目请核对触发条件与跳过原因。</div><div class="hit-list">${d.matchedWorldbookEntries.length?d.matchedWorldbookEntries.map(x=>`<div class="hit-item">✅ ${escapeHtml(x.bookName)} / ${escapeHtml(x.entryName)} · Depth（深度） ${x.depth} · ${escapeHtml(x.position)} · ${escapeHtml(x.reason)}${x.hits?.length?` · 命中：${escapeHtml(x.hits.join(', '))}`:''}</div>`).join(''):'<div class="hit-item">本轮没有触发世界书条目；未触发条目不会进入本轮 Prompt。</div>'}</div><h4 style="margin-top:16px">预览 System 消息（玩家挂载与来源资料）</h4><pre class="prompt-pre">${escapeHtml(d.actualSystemPreview||'')}</pre><h4>面具加载与注入状态</h4><div class="hit-list">${(d.maskTrace||[]).map(x=>`<div class="hit-item">${escapeHtml(x.kind)} / ${escapeHtml(x.name||x.id||'未挂载')}：${escapeHtml(x.reason)} · ${x.injected?'已注入 System 资料':'未注入'}</div>`).join('')}</div><h4>本次新请求预计包含的预设</h4><div class="row-sub">同一位置按预设顺序排列，数字小的在前。下方消息队列可核对完整内容。</div><div class="hit-list">${(d.presetTrace||[]).map(presetTraceMarkup).join('')||'本轮未挂载预设'}</div><h4>世界书未注入原因</h4><div class="hit-list">${(d.worldbookMountTrace||[]).filter(x=>x.reason!=='enabled').map(x=>`<div class="hit-item">${escapeHtml(x.bookName||x.bookId)}：${escapeHtml(x.reason)}</div>`).join('')}${(d.skippedWorldbookEntries||[]).map(x=>`<div class="hit-item">${escapeHtml(x.bookName)} / ${escapeHtml(x.entryName)}：${escapeHtml(x.reason)}${x.reason==='budget'?`（需要 ${x.neededChars} 字符，剩余 ${x.remainingChars}）`:''}</div>`).join('')||'无额外跳过条目'}</div><h4>世界书深度注入（System 来源资料）</h4><div class="hit-list">${(d.depthInjections||[]).map(x=>`<div class="hit-item">${escapeHtml(x.bookName)} / ${escapeHtml(x.entryName)} · depth=${x.depth} · ${x.chars} 字符</div>`).join('')||'本轮无深度注入'}</div>`;
    renderActualApiMessages(root,d);
    const origin=d.playerInputProtocol;
    if(origin?.compiledMessageIds?.length||origin?.assistantTagMessageIds?.length){
      const info=document.createElement('p');info.className='helper';
      info.textContent=`玩家输入格式：${origin.compiledMessageIds?.length||0} 条消息按用户选择发送语义标签；来源说明仅在本地展示。${origin.assistantTagMessageIds?.length?`发现 ${origin.assistantTagMessageIds.length} 条角色历史含玩家输入标签；它们仍属于角色回复，并非玩家提交。请核对原文，必要时编辑或按当前挂载重说。`:''}`;
      root.insertBefore(info,root.firstChild);
    }
    if(d.inputPreview){
      const view=document.createElement('details');view.className='mima-prompt-input-preview';
      const heading=document.createElement('summary');heading.textContent='查看玩家草稿发送前处理（原文 / 输入正则 / 实际 user 消息）';view.appendChild(heading);
      const note=document.createElement('p');note.className='helper';note.textContent='本轮预览不发送请求、不改变 History。下方完整消息队列中的 user content 才是实际的结构化结果。';view.appendChild(note);
      const text=document.createElement('pre');text.className='prompt-pre';text.textContent=`原文：\n${d.inputPreview.raw}\n\n输入正则后：\n${d.inputPreview.afterInputRegex}\n\n输入语义模式：${d.inputPreview.mode}`;view.appendChild(text);
      root.insertBefore(view,root.firstChild);
    }
    window.MimaNativePolish?.content(root);
}

// Opt-in read-only performance diagnostics.
let performanceStartFrame=0;
function startPerformanceRecheck(trace){
 const meter=window.MimaPerfDiagnostics;
 if(performanceStartFrame||meter.blocked())return toast('请先结束当前诊断');
 if(!currentSessionId||!currentSessionData||currentGenerationOwner()||document.hidden)return toast('请先打开剧情、结束生成并保持页面在前台。');
 if(meter.recordingId()!==null&&!confirm('复检完成后将替换本页的上次性能报告。中途取消会保留原报告。现在开始吗？'))return;
 const sessionId=currentSessionId,navigation=sessionNavigationEpoch;
 closeSettings();
 if(isSettingsOpen())return toast('设置尚未关闭，复检未开始。');
 performanceStartFrame=requestAnimationFrame(()=>{
  performanceStartFrame=0;
  const port=qs('story-chat-box');
  if(!port?.getClientRects().length)return toast('当前剧情未显示，复检未开始。');
  const valid=()=>port.isConnected&&!isSettingsOpen()&&sessionId===currentSessionId&&
    navigation===sessionNavigationEpoch&&!currentGenerationOwner();
  const hud=document.createElement('div');hud.id='mima-perf-recheck-hud';
  const label=document.createElement('span');label.setAttribute('role','status');
  const close=makeToolButton('取消',()=>meter.cancelRecheck());
  hud.append(label,close);
  const started=meter.startRecheck({trace,valid,render:left=>{label.textContent='画布复检 · 剩余 '+left+' 秒';},
   complete:reason=>{
    hud.remove();
    if(reason==='completed'){
     label.textContent='15 秒复检完成';
     hud.replaceChildren(label,makeToolButton('查看结果',()=>{hud.remove();void openSettings('performance');}),makeToolButton('关闭',()=>hud.remove()));
     document.body.append(hud);
    }else toast(reason==='hidden'?'页面离开前台，已中止复检。':reason==='scene_changed'?'当前剧情或操作已变化，已中止复检。':'已取消复检。');
   }});
  if(started){qs('mima-perf-recheck-hud')?.remove();document.body.append(hud);}
  else toast('当前无法开始复检，请结束其他诊断后重试。');
 });
}
function renderPerformanceTab(box){
 const meter=window.MimaPerfDiagnostics;
 box.innerHTML=`<section class="settings-section mima-perf-panel"><h3>⚡ 性能检查 · 只读</h3>
 <p class="helper">普通记录从点击「开始记录」起观察当前页面。报告保存在当前页内存，页面刷新后清空。</p>
 <div class="toolbar"><button type="button" class="primary-btn" id="mima-perf-start">▶ 开始记录</button><button type="button" class="ghost-btn" id="mima-perf-stop">■ 停止记录</button><button type="button" class="ghost-btn" id="mima-perf-refresh">刷新结果</button></div>
 <div class="toolbar"><button type="button" class="ghost-btn" id="mima-perf-boot">↻ 记录下次启动</button><button type="button" class="ghost-btn" id="mima-perf-idle">◎ 开始静置阶段</button><button type="button" class="ghost-btn" id="mima-perf-survey">抽样当前画面的合成效果</button></div>
 <label class="form-label"><input type="checkbox" id="mima-perf-trace"> 在本次记录中统计刷新来源（默认关闭）</label>
 <div class="toolbar"><button type="button" class="ghost-btn" id="mima-perf-copy">复制诊断 JSON</button><button type="button" class="ghost-btn" id="mima-perf-download">导出 JSON</button><button type="button" class="ghost-btn" id="mima-perf-clear">清空本次记录</button></div>
 <div class="toolbar"><button type="button" class="ghost-btn" id="mima-isolation-start">一键画布复验（15 秒）</button></div>
 <p class="helper">15 秒复检会返回剧情。保持前台，可输入和滚动。完成后可直接查看报告，中途也可取消。</p>
 <div class="toolbar"><button type="button" class="ghost-btn" id="mima-html-layout-start">状态栏错位／加载专项诊断</button><button type="button" class="ghost-btn" id="mima-html-layout-download">导出状态栏诊断</button><button type="button" class="ghost-btn" id="mima-html-paint-download">导出绘制对照</button></div>
 <p class="helper">状态栏专项允许生成、滚动和展开。错位时点击「出现异常」。90 秒自动结束，报告可从此处导出。</p>
 <p id="mima-perf-status" role="status" class="row-sub"></p>
 <div id="mima-perf-summary" class="prompt-stats"></div>
 <div id="mima-perf-signals" class="hit-list"></div>
 <details><summary>查看完整性能数据</summary><pre id="mima-perf-report" class="prompt-pre"></pre></details>
 <p class="helper">帧间隔与输入延迟在记录期间统计。合成效果需主动抽样，结果仅覆盖当时画面内的部分图层。「不可观测」表示浏览器未提供该指标。</p></section>`;
 const pick=id=>box.querySelector('#'+id);
 const status=pick('mima-perf-status'),summary=pick('mima-perf-summary'),signals=pick('mima-perf-signals'),report=pick('mima-perf-report'),details=report.closest('details');
 const useTrace=()=>pick('mima-perf-trace').checked;
 function renderReport(){if(details.open)report.textContent=meter.exportText();}
 details.addEventListener('toggle',()=>{if(details.open)renderReport();else report.textContent='';});
 function display(){
  const data=meter.snapshot(),running=meter.isRunning(),available=!!data.startedAt;
  for(const id of ['mima-perf-start','mima-perf-boot','mima-isolation-start','mima-html-layout-start'])pick(id).disabled=meter.blocked();
  for(const id of ['mima-perf-copy','mima-perf-download','mima-perf-clear'])pick(id).disabled=!available;
  pick('mima-perf-start').textContent=(!running&&available)?'▶ 开始新一轮记录':'▶ 开始记录';
  pick('mima-perf-stop').disabled=!running;
  pick('mima-perf-idle').disabled=!running||data.stages?.current==='idle';
  pick('mima-perf-survey').disabled=!running||meter.isRechecking();
  if(!available){
   status.textContent='尚未开始记录。检查启动耗时时，可选择「记录下次启动」。';
   summary.replaceChildren();signals.replaceChildren();report.textContent='';return;
  }
  status.textContent=(running?'● 正在记录':data.kind==='canvas_recheck'?'✓ 15 秒复检已完成':'■ 报告已保存')+' · 前台 '+data.foregroundSeconds+' 秒 · '+data.build;
  const canvas=data.themeCanvas,edges=data.native_polish_edge_update;
  const rows=[['记录阶段',data.stages.current==='idle'?'静置':'启动／操作'],
   ['原生剧情刷新',data.operations.native_refresh.count+' 次'],['流式正文更新',data.operations.stream_dom_patch.count+' 次'],
   ['兼容剧情刷新',data.operations.compat_render.count+' 次'],['历史重挂／卸载',data.operations.history_hydrate.count+' / '+data.operations.history_suspend.count],
   ['超过 100ms 的帧间隔',data.frameIntervalSample.over100+' / '+data.frameIntervalSample.measured],
   ['最长帧间隔',data.frameIntervalSample.maxGapMs+' ms'],
   ['输入到下一帧 p95',data.inputToNextFrame.p95UpperMs==null?'待输入':data.inputToNextFrame.p95UpperMs+' ms'],
   ['浏览器长任务',data.support.longTasks?data.browserLongTasks.count+' 次':'不可观测'],
   ['浏览器长动画帧',data.support.longAnimationFrames?data.browserLongAnimationFrames.count+' 次':'不可观测'],
   ['边缘批次／写入',edges.flushes+' / '+edges.overlayWrites],
   ['可见遮罩（抽样）',data.composition.mask?data.composition.mask.count+' 个':'未抽样'],
   ['当前活动动画（抽样）',data.cssAnimations.supported?data.cssAnimations.running+' 个':data.cssAnimations.supported===false?'不可观测':'未抽样'],
   ['字体解码',String(data.fonts?.nativeLoadPending??'—')+' 个']];
  if(canvas?.before&&canvas.after)rows.push(['画布目录重建',String(canvas.after.catalogBuilds-canvas.before.catalogBuilds)+' 次'],
   ['背景完整采样',String(canvas.after.nativeRootSamples+canvas.after.retainedRootSamples-canvas.before.nativeRootSamples-canvas.before.retainedRootSamples)+' 次']);
  summary.replaceChildren(...rows.map(([name,num])=>{
   const card=document.createElement('div');card.className='stat-card';
   const n=document.createElement('div');n.className='stat-num';n.textContent=num;
   const label=document.createElement('div');label.className='stat-label';label.textContent=name;
   card.append(n,label);return card;
  }));
  signals.replaceChildren(...data.signals.map(text=>{
   const line=document.createElement('div');line.className='hit-item';line.textContent=text;return line;
  }));
  renderReport();window.MimaNativePolish?.content(box);
 }
 pick('mima-perf-start').onclick=()=>{
  if(meter.recordingId()!==null&&!confirm('完成新记录后将替换本页的上次报告。现在开始吗？'))return;
  if(performanceStartFrame||!meter.start({trace:useTrace()}))return toast('请先结束当前诊断。');
  display();
 };
 pick('mima-perf-stop').onclick=()=>{meter.stop();display();};
 pick('mima-perf-idle').onclick=()=>{meter.markIdle();display();};
 pick('mima-perf-survey').onclick=()=>{if(meter.survey())display();else toast('请先开始普通记录。');};
 pick('mima-perf-boot').onclick=()=>{
  if(meter.blocked())return toast('请先结束当前诊断。');
  if(!confirm('此操作会刷新页面并记录下一次启动。请先保存正在编辑的内容。继续吗？'))return;
  if(!meter.armNextReload(useTrace()))return toast('浏览器阻止了本次启动记录，请用普通记录。');
  location.reload();
 };
 pick('mima-perf-refresh').onclick=display;
 pick('mima-perf-clear').onclick=()=>{meter.reset();display();};
 pick('mima-perf-copy').onclick=async()=>{
  const result=meter.exportText();if(!result)return;
  try{await copyTextPortable(result);toast('已复制性能报告');}
  catch(error){details.open=true;report.textContent=result;toast('自动复制不可用，请选取报告文字复制。');}
 };
 pick('mima-perf-download').onclick=()=>{const result=meter.exportText();if(result)void downloadText('MimaTAVERN-performance-readonly.json',result,'application/json;charset=utf-8');};
 pick('mima-isolation-start').onclick=()=>startPerformanceRecheck(useTrace());
 const layoutProbe=window.MimaHtmlLayoutDiagnostics;
 box.querySelector('#mima-html-layout-start').onclick=()=>{
  if(!currentSessionId)return toast('请先打开剧情');
  if(performanceStartFrame||meter.blocked())return toast('请先结束当前诊断');
  closeSettings();
  const session=currentSessionId;
  if(isSettingsOpen())return toast('请关闭设置后开始专项诊断。');
  performanceStartFrame=requestAnimationFrame(()=>{
   performanceStartFrame=0;
   if(isSettingsOpen()||session!==currentSessionId||meter.blocked())return toast('场景已变化，专项诊断未开始。');
   layoutProbe.start(qs('story-chat-box'),()=>{
    const st=liveStreamState,restore=r19ReadingRestore;
    return {sameSession:session===currentSessionId,generationActive:!!currentGenerationOwner(),settingsOpen:isSettingsOpen(),canonicalMessages:currentSessionData?.messages?.length||0,renderMode:currentSessionData?.renderMode||null,positioned:!!r19RenderState?.positioned,renderPass:r19RefreshPass,userIntent:r19StoryUserInteractionEpoch,regexPending:r19DisplayPending.length,regexLanes:r19DisplayLanes.size,regexTasks:r19DisplayTasksById.size,readingMode:!!readingMode,readingRestore:restore?{started:!!restore.started,placed:!!restore.placed,appearanceReady:!!restore.appearanceReady,windowPending:!!restore.windowPending}:null,stream:st?{followTail:st.followTail!==false,regexProcessing:!!st.regexProcessing,regexDirty:!!st.regexDirty,visualPaused:!!st.visualPaused,targetChars:st.targetText?.length||0,displayChars:st.displayText?.length||0,paints:st.paints||0,lastPaintDurationMs:st.lastPaintDurationMs??null,nativeUnits:st.nativeUnits??null,nativeCompiledUnits:st.nativeCompiledUnits??null}:null};
   },el=>{const host=el.querySelector(':scope > .msg-content'),cache=host&&r19NativeHosts.get(host),task=r19DisplayTasksById.get(el.dataset.msgId);return {displayTask:!!task,sourceChars:task?.source?.length??null,nativeRows:cache?.rows?.size??null};});
  });
 };
 box.querySelector('#mima-html-layout-download').onclick=()=>{if(!layoutProbe.download())toast('请先完成状态栏专项诊断');};
 box.querySelector('#mima-html-paint-download').onclick=()=>{if(!window.MimaPaintIsolation?.download())toast('请先完成绘制对照');};
 display();
}

// Independent diagnostics viewer. No route into canonical History or Memory.
const diagnosticViewState={scope:'session',kind:'all',selectedId:null,page:0};
let diagnosticViewRefreshSequence=0;
function renderDiagnosticsTab(box){
    box.innerHTML=`<section class="settings-section"><h3><span class="mima-oss-icon mima-oss-icon--receipt" aria-hidden="true"></span> 生成诊断日志（独立保存）</h3>
    <p class="helper">这里只记录原生正常剧情的真实模型请求、结果和失败证据；不是剧情历史，也不会被模型、预设、记忆或外部插件读取。日志保留在当前浏览器的独立 IndexedDB，不随剧情备份导出。Prompt 包含私人剧情，请勿随意分享。</p>
    <div class="toolbar"><label class="form-label">查看范围 <select id="diag-scope" class="field"><option value="session">当前剧情</option><option value="all">全部剧情</option></select></label>
    <label class="form-label">记录类型 <select id="diag-kind" class="field"><option value="all">全部请求</option><option value="errors">只看异常</option></select></label>
    <button class="ghost-btn" id="diag-refresh">刷新日志</button></div>
    <div class="toolbar"><button class="ghost-btn" id="diag-clear-session">清空当前剧情日志</button><button class="ghost-btn danger" id="diag-clear-all">一键清空全部日志</button></div>
    <details class="mima-lifecycle-detail"><summary>页面刷新／设置打开记录（本机最近 24 条）</summary><pre id="mima-lifecycle-log" class="prompt-pre"></pre></details>
    <div id="diag-status" class="row-sub" role="status">正在读取独立日志……</div><div id="diag-list" class="hit-list"></div><div id="diag-detail"></div>
    </section>`;
    const log=qs('mima-lifecycle-log');
    if(log){try{const rows=JSON.parse(localStorage.getItem('mima-r19-lifecycle-v1')||'[]');log.textContent=(Array.isArray(rows)?rows:[]).map(x=>`${new Date(x.at).toLocaleString()} · ${x.kind} · ${x.navigationType||'?'} · ${x.persistedStage||'无任务'} · ${x.tab||x.action||''}`).join('\n')||'没有本地生命周期记录。'}catch(e){log.textContent='生命周期记录读取失败：'+e.message;}}
    const scope=qs('diag-scope'),kind=qs('diag-kind');
    if(!currentSessionId){diagnosticViewState.scope='all';scope.querySelector('option[value="session"]').disabled=true;}
    scope.value=diagnosticViewState.scope;kind.value=diagnosticViewState.kind;
    scope.onchange=()=>{diagnosticViewState.scope=scope.value;diagnosticViewState.selectedId=null;diagnosticViewState.page=0;void refreshDiagnosticsView();};
    kind.onchange=()=>{diagnosticViewState.kind=kind.value;diagnosticViewState.selectedId=null;diagnosticViewState.page=0;void refreshDiagnosticsView();};
    qs('diag-refresh').onclick=()=>void refreshDiagnosticsView();
    qs('diag-clear-session').disabled=!currentSessionId;
    qs('diag-clear-session').onclick=async()=>{
        const id=currentSessionId;if(!id||!confirm('确定只清除当前剧情的诊断日志？不会删除任何剧情、预设或记忆。'))return;
        try{await MimaDiagnosticJournal.clearSession(id);diagnosticViewState.selectedId=null;await refreshDiagnosticsView();}catch(e){toast(`清理日志失败：${e.message}`)}
    };
    qs('diag-clear-all').onclick=async()=>{
        if(!confirm('确定一键清空本浏览器里所有剧情的诊断日志？此操作不可撤销，但不会删除剧情与记忆。'))return;
        try{await MimaDiagnosticJournal.clearAll();diagnosticViewState.selectedId=null;await refreshDiagnosticsView();}catch(e){toast(`清理日志失败：${e.message}`)}
    };
    void refreshDiagnosticsView();
}
const diagnosticRecoveryBusy=new Set();
async function inspectDiagnosticRecovery(record){
  if(record.ledgerIdentity){
    const response=await fetchStory('/sessions/'+encodeURIComponent(record.sessionId)+'/recover-reply/history','POST',{ledgerIdentity:record.ledgerIdentity},false);
    if(!response.success)throw Error(response.msg||'账本正式正文查询失败。');
    return response.data.mode==='uncommitted'?{mode:'unavailable',reason:'未找到可核对的已采纳账本正文。'}:response.data;
  }
  const compat=String(record.action||'').startsWith('compat_');
  const committedStatus=record.status==='committed';
  const unsettled=['requesting','provider_returned'].includes(record.status);
  let compatCanRecover=false;
  {
    let plan;
    if(compat)plan=await MimaCompatRuntime.recoverCompatHistoryReply(record);
    else{
      const response=await fetchStory('/sessions/'+encodeURIComponent(record.sessionId)+'/recover-reply/history','POST',{diagnosticId:record.id},false);
      if(!response.success)throw Error(response.msg||'正式正文查询失败。');
      plan=response.data;
    }
    if(plan.mode!=='uncommitted'&&(plan.mode!=='export'||plan.body))return plan;
    compatCanRecover=plan.recoverUnsettled===true;
    if(plan.mode==='export'||committedStatus||compat&&unsettled&&!compatCanRecover){
      const candidate=await MimaDiagnosticJournal.candidatePreview(record.id);
      return {...plan,mode:'export',body:candidate.raw,format:'provider',
        reason:plan.reason||(compat?'原兼容回合尚未取得已结算的恢复权限。':'原日志仍待结算。')};
    }
  }
  const candidate=await MimaDiagnosticJournal.candidatePreview(record.id);
  if(!candidate.raw.trim())return {mode:'unavailable',reason:candidate.ledgerReadError?
    '独立账本读取失败。原记录已保留，可重新打开查看。':'本机没有留下可恢复的正文。'};
  const reason=candidate.complete?'找到完整的本机留存正文。':'本机只留下部分正文。';
  if(unsettled){
    if(compatCanRecover)return {mode:'compat-unsettled',body:candidate.raw,format:'provider',reason:reason+'提交前会核对兼容回合及其他页面。'};
    if(record.sessionId!==currentSessionId||generationOwners.has(record.sessionId))
      return {mode:'export',body:candidate.raw,format:'provider',reason:reason+'请在原剧情中结束或核对原请求。'};
    return {mode:'unsettled',body:candidate.raw,format:'provider',reason:reason+'提交前会核对原任务与其他窗口。'};
  }
  if(['rejected','aborted','conflict'].includes(record.status))
    return {mode:'failed',body:candidate.raw,format:'provider',reason:record.manualRecovery?'这条任务曾手动恢复过，可检查原文。':reason};
  return {mode:'export',body:candidate.raw,format:'provider',reason:reason+'当前记录的任务状态无法核对。'};
}

async function restoreDiagnosticHistory(record,plan,stillSelected){
  if(diagnosticRecoveryBusy.has(record.id)||!stillSelected())return;
  const copy=plan.mode==='version'?'确认把原文恢复到同一条消息，并保留当前版本？':'确认把缺失的原文补回原消息位置？';
  if(!confirm(copy)||!stillSelected())return;
  const sessionAtStart=currentSessionId,nav=sessionNavigationEpoch;
  diagnosticRecoveryBusy.add(record.id);
  let settled=false;
  try{
    const request={confirmed:true,diagnosticId:record.id,mode:plan.mode,messageId:plan.messageId,expectedRevision:plan.revision,
      ...(record.ledgerIdentity?{ledgerIdentity:record.ledgerIdentity}:{})};
    let result;
    if(String(record.action||'').startsWith('compat_')){
      result=await MimaCompatRuntime.recoverCompatHistoryReply(record,request);
    }else{
      const response=await fetchStory('/sessions/'+encodeURIComponent(record.sessionId)+'/recover-reply/history','POST',request,false);
      if(!response.success)throw Error(response.msg||'原正文恢复失败。');
      result=response.data;
    }
    settled=true;
    if(result.session&&sessionAtStart===record.sessionId&&sessionAtStart===currentSessionId&&nav===sessionNavigationEpoch){
      currentSessionData=result.session;refreshChatBox({scrollToBottom:false});
    }
    if(result.sessionId)document.dispatchEvent(new CustomEvent('mima:manual-reply-restored',{detail:{sessionId:record.sessionId}}));
    if(!result.alreadyRestored&&!record.ledgerIdentity)await MimaDiagnosticJournal.event(record.id,{type:'manual_recovery',messageId:result.messageId,action:record.action});
    if(result.session)await refreshSessionSummaryList();
    toast(result.alreadyRestored?'原文已在对应位置。':'已恢复原文并保存到剧情。');
  }catch(error){toast((settled?'正文已保存，刷新或诊断标记失败：':'正文未恢复：')+error.message);}
  finally{diagnosticRecoveryBusy.delete(record.id);}
}

function diagnosticRecoveryPanel(record,isCurrent){
  const section=document.createElement('details');section.className='diag-reply-panel mima-diag-recovery';
  const label=document.createElement('summary');label.textContent='手动恢复正文';
  const host=document.createElement('div');section.append(label,host);
  let version=0;
  const update=()=>window.MimaNativePolish?.content(section);
  section.ontoggle=async()=>{
    const ticket=++version;host.replaceChildren();update();
    if(!section.open)return;
    const status=document.createElement('p');status.className='helper';status.setAttribute('role','status');
    status.textContent='正在核对原任务和留存正文…';host.append(status);
    const fresh=()=>isCurrent()&&section.isConnected&&section.open&&ticket===version;
    try{
      const plan=await inspectDiagnosticRecovery(record);
      if(!fresh())return;
      status.textContent=plan.reason;
      if(!plan.body?.trim()){update();return;}
      const controls=document.createElement('div');controls.className='toolbar';
      const noun=plan.format==='canonical'?'正式正文':'本机留存文字';
      const preview=document.createElement('details'),summary=document.createElement('summary');
      summary.textContent='查看'+noun+' · '+plan.body.length.toLocaleString()+' 字符';preview.append(summary);
      preview.ontoggle=()=>{
        preview.querySelector('pre')?.remove();
        if(preview.open){
          const pre=document.createElement('pre');pre.className='prompt-pre';pre.textContent=plan.body;preview.append(pre);
        }
        update();
      };
      controls.append(makeToolButton('复制'+noun,async()=>{
        try{await copyTextPortable(plan.body);toast(noun+'已复制。');}catch(error){toast('复制失败：'+error.message);}
      }),makeToolButton('下载'+noun,()=>downloadText('MimaTAVERN-recovered-text.txt',plan.body)));
      const restore=async()=>{
        if(!fresh())return;
        if(plan.mode==='unsettled')return recoverUnsettledGeneration({diagnosticId:record.id,sessionId:record.sessionId,
          generationId:record.generationId,attempt:record.generationAttempt},fresh);
        if(plan.mode==='failed'||plan.mode==='compat-unsettled')return recoverDiagnosticReply(record.id,null,fresh,plan.mode==='compat-unsettled');
        return restoreDiagnosticHistory(record,plan,fresh);
      };
      if(['unsettled','compat-unsettled','failed','version','insert'].includes(plan.mode)){
        const button=makeToolButton(plan.mode==='version'?'恢复这个历史版本':plan.mode==='insert'?'补回原消息':'恢复留存正文',async()=>{
          button.disabled=true;
          try{await restore();}finally{
            if(fresh()){
              button.disabled=false;void section.ontoggle();
            }
          }
        });
        button.classList.add('diag-recover-confirm');controls.prepend(button);
      }
      host.append(controls,preview);
    }catch(error){if(fresh())status.textContent='正文核对失败：'+error.message;}
    if(fresh())update();
  };
  return section;
}

async function recoverDiagnosticReply(diagnosticId,expectedHudIdentity=null,stillSelected=()=>true,allowCompatUnsettled=false){
    if(diagnosticRecoveryBusy.has(diagnosticId))return;
    diagnosticRecoveryBusy.add(diagnosticId);
    let restored=false;
    try{
        const record=await MimaDiagnosticJournal.recoveryCandidate(diagnosticId,{allowPartial:true,allowUnsettled:allowCompatUnsettled});
        // A quick action may outlive its error panel while the user switches stories.
        // Never confirm a recovery selected for another generation or session.
        if(expectedHudIdentity&&(record.sessionId!==expectedHudIdentity.sessionId||
          record.generationId!==expectedHudIdentity.generationId||
          record.generationAttempt!==expectedHudIdentity.attempt||
          record.action!==expectedHudIdentity.action||
          currentSessionId!==expectedHudIdentity.sessionId||
          sessionNavigationEpoch!==expectedHudIdentity.navigationEpoch||
          r19HudRecoveryDiagnosticId!==diagnosticId||
          r19FailedHudIdentity!==expectedHudIdentity.owner))
            throw new Error('失败任务或当前剧情已经变化，请重新打开对应的生成失败记录。');
        if(!stillSelected())return false;
        const warning=record.recoveryIsPartial?'当前只保留了 '+record.rawRejectedReply.length+' 字符的片段，后半段可能缺失。将仅恢复这些实际保存的文字，不补写缺失内容。':'已找到 '+record.rawRejectedReply.length+' 字符的完整本机留存文本。';
        const finishWarning=record.finishKind&&record.finishKind!=='complete'?'\n注意：原模型结束标记为 '+record.finishKind+'（'+(record.finishReason||'未提供')+'）；本机原文留存完整不等于模型已正常写完。':'';
        if(!confirm(warning+finishWarning+'\n\n手动恢复跳过自动 HTML 结构复检，不重新请求模型，也不重跑输出正则。显示仍经过安全渲染及显示正则。\n发送将补回角色回复；重说将替换原目标并归档旧版本；续写将追加到原回复并保留旧版本。\n\n服务端的中断或截断标记仍保留。确定'+(record.recoveryIsPartial?'恢复现有片段':'恢复到原剧情')+'吗？'))return;
        if(!stillSelected())return false;
        const selectedAtStart=currentSessionId,navigationAtStart=sessionNavigationEpoch;
        let result;
        if(String(record.action||'').startsWith('compat_')){
            if(typeof window.MimaCompatRuntime?.restoreRejectedReply!=='function')throw new Error('角色卡兼容恢复组件未加载，请完整更新本版本。');
            result=await MimaCompatRuntime.restoreRejectedReply(diagnosticId,{confirmed:true,allowPartial:record.recoveryIsPartial===true,allowUnsettled:allowCompatUnsettled});
        }else{
            let response=await fetchStory('/sessions/'+encodeURIComponent(record.sessionId)+'/recover-reply','POST',{diagnosticId,confirmed:true,allowPartial:record.recoveryIsPartial===true});
            if(!response.success&&response.code==='E_REPLY_RECOVERY_EDITED_TIMELINE'&&record.action==='send'){
                const approved=confirm('检测到你在本轮生成期间编辑了此前的剧情。\n\n这份回复是根据编辑前的上下文生成的，可能与现在的剧情或玩家消息不完全一致，但仍能核对到原来的最后一条玩家消息。\n\n要把已经收到的回复作为新角色回复保存吗？此前编辑的内容会完整保留，不会重新请求模型，也不会覆盖任何已有回复。');
                if(!approved)return false;
                response=await fetchStory('/sessions/'+encodeURIComponent(record.sessionId)+'/recover-reply','POST',{diagnosticId,confirmed:true,allowPartial:record.recoveryIsPartial===true,recoverEditedAsLatest:true});
            }
            if(!response.success&&response.code==='E_REPLY_RECOVERY_STALE'&&record.action==='send'){
                const approved=confirm('原失败请求已被后来的一次请求替换。若原用户消息仍是当前剧情最后一条、而新请求也已结束，可以把这份已收到的文字补回为单独的 Assistant 回复。\n\n不会重发 API、覆盖已有角色回复或改写其它剧情；若已有后续消息或请求还在进行，系统将拒绝。要核对并尝试补回吗？');
                if(approved&&stillSelected())response=await fetchStory('/sessions/'+encodeURIComponent(record.sessionId)+'/recover-reply','POST',{diagnosticId,confirmed:true,allowPartial:record.recoveryIsPartial===true,recoverSupersededAsLatest:true});
            }
            if(!response.success)throw new Error(response.msg||'未恢复，原剧情保持不变；诊断原文仍可下载。');
            result=response.data;
        }
        restored=true;
        let notice='';
        try{await MimaDiagnosticJournal.event(diagnosticId,{type:'manual_recovery',messageId:result.messageId,action:result.action});}
        catch(e){notice='；剧情已保存，但日志标记写入失败';console.error('手动恢复已提交，诊断标记未保存',e);}
        try{
            if(String(record.action||'').startsWith('compat_'))document.dispatchEvent(new CustomEvent('mima:manual-reply-restored',{detail:{sessionId:record.sessionId}}));
            else{
                if(currentSessionId===record.sessionId&&selectedAtStart===currentSessionId&&navigationAtStart===sessionNavigationEpoch&&
                  (!expectedHudIdentity||(r19HudRecoveryDiagnosticId===diagnosticId&&r19FailedHudIdentity===expectedHudIdentity.owner))){
                    currentSessionData=result.session;refreshChatBox({scrollToBottom:false});
                }
                await refreshSessionSummaryList();
            }
        }catch(e){notice+='；界面刷新失败，请重新打开原剧情';console.error('手动恢复已提交，界面刷新失败',e);}
        toast((result.alreadyRestored?'这条回复已经手动恢复，没有重复写入':result.editedTimelineOwnerApproved?'已按你的确认保存新回复，此前编辑保留，没有重新请求模型':record.recoveryIsPartial?'已恢复现有片段，缺失部分未补写，没有请求模型':'已手动恢复到原剧情，没有重新请求模型')+notice);
    }catch(e){toast((restored?'回复已保存，后续操作失败：':'无法恢复：')+e.message);}
    finally{diagnosticRecoveryBusy.delete(diagnosticId);if(settingsTab==='diagnostics'&&isSettingsOpen())await refreshDiagnosticsView();}
    return restored;
}
async function reviewRejectedDiagnosticHtml(record){
    if(!record?.id||String(record.action||'').startsWith('compat_'))return toast('本入口仅支持原生剧情的失败输出。');
    const ticket=beginHtmlReview();
    const result=await fetchStory('/sessions/'+encodeURIComponent(record.sessionId)+'/recover-reply/html-repair','POST',{diagnosticId:record.id},false);
    if(!isCurrentHtmlReview(ticket))return;
    if(!result.success)return toast('无法安全修复：'+htmlRepairError(result)+'；没有调用 API。');
    const candidate=result.data;
    editorState={type:'rejected_html_code_repair',sessionId:record.sessionId,msg:{id:candidate.messageId},candidate,record};
    qs('editor-title').textContent='拒绝的模型正文 · 手动代码补全预览';
    qs('editor-eyebrow').textContent='原始生成任务 · 0 API 请求 · 待主人确认';
    const body=qs('editor-body');body.replaceChildren();
    const intro=document.createElement('p');intro.textContent='源自失败生成诊断。不会重新采样或续写；确认后将按原生成 ID 保存同一条消息，并保留原始 rawContent 与诊断证据。';body.appendChild(intro);
    for(const [name,txt] of [['未通过 HTML 合同的原始正文',candidate.oldContent],[candidate.repairMode==='tag_closure'?'仅追加闭合标签的候选（原文不改）':'按固定模板生成的候选',candidate.proposedContent]]){
        const lbl=document.createElement('label');lbl.textContent=name;lbl.className='form-label';
        const area=document.createElement('textarea');area.className='field textarea tall';area.value=txt;area.readOnly=true;body.append(lbl,area);
    }
    appendHtmlRepairDynamicFields(body,candidate);
    setupEditorButtons(null,async()=>{
      if(!confirm('确认使用零 API 代码补全结果恢复原失败生成？旧诊断保留。'))return;
      const e=editorState;
      let dynamicValues;try{dynamicValues=readHtmlRepairDynamicFields();}catch(error){return toast(error.message);}
      const done=await fetchStory('/sessions/'+encodeURIComponent(e.sessionId)+'/recover-reply','POST',
        {diagnosticId:e.record.id,confirmed:true,htmlCandidateId:e.candidate.id,dynamicValues},false);
      if(!done.success)return toast('恢复未提交：'+htmlRepairError(done));
      if(editorState===e)closeEditor();
      if(currentSessionId===e.sessionId){currentSessionData=done.data.session;refreshChatBox({scrollToBottom:false});}
      await refreshSessionSummaryList();toast('原失败正文已按 HTML 结构修复并恢复，没有再次调用模型。');
      if(settingsTab==='diagnostics')await refreshDiagnosticsView();
    });
    qs('editor-save').textContent='确认恢复修复版';showEditorModal();
}
function diagnosticHtmlCodeRepairButton(record){
    const b=document.createElement('button');b.type='button';b.className='ghost-btn';b.textContent='HTML 免 API 补全';b.title='优先只追加缺失的 HTML 闭合标签；复杂结构仍需绑定模板或手动恢复。没有 API 请求。';
    b.disabled=!!record.manualRecovery||record.requestSent===false;
    b.onclick=()=>void reviewRejectedDiagnosticHtml(record);return b;
}
function diagnosticRecoveryButton(record){
    const b=document.createElement('button');b.type='button';b.className='ghost-btn diag-recover-button';
    b.textContent=record.manualRecovery?'♻ 核对已恢复正文':diagnosticRecoveryBusy.has(record.id)?'正在恢复…':'♻ 手动恢复';
    b.disabled=diagnosticRecoveryBusy.has(record.id);
    b.title='恢复已收到的文本，不重新请求模型；空文本、诊断被裁剪或原任务变化时会说明原因。';
    b.onclick=async()=>{diagnosticViewState.selectedId=record.id;await refreshDiagnosticsView();
      if(diagnosticViewState.selectedId===record.id)document.querySelector('.mima-diag-recovery')?.setAttribute('open','');};return b;
}
async function refreshDiagnosticsView(){
    const refreshId=++diagnosticViewRefreshSequence,epoch=settingsRenderEpoch;
    const sessionId=diagnosticViewState.scope==='session'?currentSessionId:null;
    const root=qs('diag-list'),status=qs('diag-status'),detail=qs('diag-detail');
    if(!root||!status||!detail)return;
    const fresh=()=>isSettingsOpen()&&refreshId===diagnosticViewRefreshSequence&&settingsTab==='diagnostics'&&epoch===settingsRenderEpoch&&
      root===qs('diag-list')&&sessionId===(diagnosticViewState.scope==='session'?currentSessionId:null);
    let page;
    try{page=await MimaDiagnosticJournal.listSummaries({sessionId,errorsOnly:diagnosticViewState.kind==='errors',cursor:diagnosticViewState.page*20,limit:20});}
    catch(e){if(fresh()){status.textContent=`独立日志读取失败：${e.message}。未删除诊断或剧情资料。`;root.textContent='';detail.textContent='';window.MimaNativePolish?.content(root);}console.error('诊断日志读取失败',e);return;}
    if(!fresh())return;
    if(page.total>0&&!page.items.length&&diagnosticViewState.page>0){diagnosticViewState.page=0;return refreshDiagnosticsView();}
    const {items:records,total,nextCursor}=page,policy=MimaDiagnosticJournal.status();
    status.textContent=`共 ${total} 条 · 第 ${diagnosticViewState.page+1} 页 · 每页最多 20 条 · 自动保留 ${policy.limitCount} 条、${policy.limitDays} 天、约 ${Math.round(policy.limitBytes/1048576)} MB。${policy.error?'最近存储错误：'+policy.error:'点击记录查看请求总览；正文按需展开。'}`;
    root.replaceChildren();detail.replaceChildren();let selectedRow=null;
    for(const summary of records){
        const b=document.createElement('button');b.type='button';b.className='ghost-btn diag-list-item';
        b.setAttribute('aria-pressed',String(diagnosticViewState.selectedId===summary.id));
        b.setAttribute('aria-expanded',String(diagnosticViewState.selectedId===summary.id));
        let label={committed:'✅ 已提交',rejected:'⛔ 已拒绝',aborted:'⏹ 已取消',conflict:'⚠️ 提交冲突',requesting:'⏳ 请求中或异常退出',provider_returned:'⏳ 已返回，待结算',preparing:'⏳ 准备中'}[summary.status]||summary.status;
        const code=summary.errorCode||'',http=summary.httpStatus||0;
        if(summary.status==='rejected')label=summary.phase==='preflight'?'🧮 发送前已拦截 · 0 次模型请求':summary.finishKind==='blocked'||/REFUSAL/.test(code)?'⛔ 拒绝类回复':summary.finishKind==='truncated'||/TRUNCATED/.test(code)?'✂ 回复被截断':/STREAM_INTERRUPTED/.test(code)?'⚠ 连接中断':http>=400?'⚠ 请求失败 · HTTP '+http:'⚠ 未通过提交';
        b.textContent=`${label} · ${new Date(summary.createdAt).toLocaleString()} · ${requestAuditOperationLabel(summary.requestOperation||summary.action||'send')} · ${summary.model||(summary.phase==='preflight'?'预检未发送':'模型名称未记入日志')} · ${code||summary.finishReason||''}${Number.isSafeInteger(summary.estimatedInputTokens)?' · 约 '+summary.estimatedInputTokens.toLocaleString()+' 输入 tokens':''}`;
        b.onclick=()=>{diagnosticViewState.selectedId=diagnosticViewState.selectedId===summary.id?null:summary.id;void refreshDiagnosticsView();};
        const row=document.createElement('div');row.className='diag-list-row';row.appendChild(b);
        if(diagnosticViewState.selectedId===summary.id)selectedRow=row;
        if(['rejected','aborted','conflict'].includes(summary.status)){
            if(summary.requestSent!==false)row.appendChild(diagnosticRecoveryButton(summary));
            if(['E_HTML_STRUCTURE_MISSING','E_HTML_REQUIRED_NODE_MISSING','E_STORY_OUTPUT_INCOMPLETE'].includes(code)){
                const repair=document.createElement('button');repair.type='button';repair.className='ghost-btn';repair.textContent='HTML 免 API 补全';
                repair.disabled=summary.manualRecovery===true;
                repair.onclick=async()=>{try{const identity=await MimaDiagnosticJournal.getForRecovery(summary.id);if(identity)await reviewRejectedDiagnosticHtml(identity);else toast('诊断已被其它窗口删除');}catch(e){toast('读取原诊断失败：'+e.message);}};
                row.appendChild(repair);
            }
        }
        root.appendChild(row);
    }
    if(!records.length)root.textContent='当前范围没有诊断记录。若正在升级旧日志，读取失败会明确报错而不是清空记录。';
    if(diagnosticViewState.page>0||nextCursor!==null){
        const bar=document.createElement('div');bar.className='toolbar';
        const previous=document.createElement('button');previous.type='button';previous.className='ghost-btn';previous.textContent='上一页';previous.disabled=diagnosticViewState.page===0;
        previous.onclick=()=>{diagnosticViewState.page--;diagnosticViewState.selectedId=null;void refreshDiagnosticsView();};
        const next=document.createElement('button');next.type='button';next.className='ghost-btn';next.textContent='下一页';next.disabled=nextCursor===null;
        next.onclick=()=>{diagnosticViewState.page++;diagnosticViewState.selectedId=null;void refreshDiagnosticsView();};
        bar.append(previous,next);root.appendChild(bar);
    }
    window.MimaNativePolish?.content(root);
    const summary=records.find(r=>r.id===diagnosticViewState.selectedId);
    if(!summary)return;
    let record;
    try{record=await MimaDiagnosticJournal.getForDisplay(summary.id);}
    catch(error){if(fresh()){status.textContent='单条诊断读取失败（原文保留）：'+error.message;window.MimaNativePolish?.content(status);}return;}
    if(!fresh()||summary.id!==diagnosticViewState.selectedId)return;
    if(!record){status.textContent='所选诊断已经被其他窗口删除。';window.MimaNativePolish?.content(status);return;}
    const wrap=document.createElement('div'),toolbar=document.createElement('div');wrap.className='diag-detail entry-card';toolbar.className='toolbar';
    const heading=document.createElement('h4');heading.textContent='诊断详情 · '+requestAuditOperationLabel(record.requestAudit?.operation||record.action);wrap.appendChild(heading);
    const info=document.createElement('div');info.className='row-sub';
    info.textContent=`会话：${record.sessionId||'—'} · Turn：${record.turnId||'—'} · Request：${record.requestId||'—'} · ${record.status} · ${record.model||'模型未记录'} · ${record.finishKind||'—'}/${record.finishReason||'—'} · HTTP：${Number(record.transport?.httpStatus||record.error?.status)||'—'}`;
    const replyBox=document.createElement('details');replyBox.className='diag-reply-panel';
    const replyHead=document.createElement('summary');replyHead.textContent='查看模型原始生成';
    const textStatus=document.createElement('p');textStatus.className='helper';textStatus.textContent='正在读取这条诊断的留存正文…';
    const replyBody=document.createElement('div');replyBody.append(textStatus);
    replyBox.append(replyHead,replyBody);
    const archiveBytes=summary.entryBytes==null||summary.hasCandidate&&summary.candidateBytes==null?null:summary.entryBytes+(summary.candidateBytes||0);
    const requestPanel=document.createElement('details'),requestTitle=document.createElement('summary');
    requestTitle.textContent='查看实际请求与来源';
    requestPanel.append(requestTitle);
    requestPanel.ontoggle=()=>{
      if(!requestPanel.open)requestPanel.querySelectorAll(':scope > :not(summary)').forEach(el=>el.remove());
      else if(fresh()&&requestPanel.childElementCount===1)renderActualApiMessages(requestPanel,{
        requestAudit:record.requestAudit,requestTokenEstimate:record.requestTokenEstimate,
        messageSources:record.messageSources,localArchiveBytes:archiveBytes},{actual:true,record});
      window.MimaNativePolish?.content(requestPanel);
    };
    const technical=document.createElement('details'),technicalTitle=document.createElement('summary');
    technicalTitle.textContent='请求参数与传输详情';technical.append(technicalTitle,info);
    const recovery=diagnosticRecoveryPanel(record,()=>fresh()&&record.id===diagnosticViewState.selectedId);
    wrap.append(recovery,replyBox,requestPanel,technical,toolbar);
    function actionButton(label,fn){const b=document.createElement('button');b.type='button';b.className='ghost-btn';b.textContent=label;b.onclick=fn;toolbar.appendChild(b);return b;}
    let retained=null,readingRetained=null;
    async function readRetained(){
        if(retained)return retained;
        const job=readingRetained??=MimaDiagnosticJournal.candidatePreview(record.id);
        try{
          const value=await job;
          if(!fresh()||record.id!==diagnosticViewState.selectedId)throw Error('已切换剧情或诊断条目，请重新打开');
          if(replyBox.open)retained=value;
          return value;
        }finally{if(readingRetained===job)readingRetained=null;}
    }
    async function fullExport(){let candidate=null,recoveryReadError='';try{candidate=await readRetained();}catch(e){recoveryReadError=String(e?.message||e);}
      const {requestArchive,request,...exported}=record;
      if(requestArchive||request||record.requestArchiveMissing){
        try{const result=await MimaDiagnosticJournal.readRequestBody(record);exported.request=result.body;exported.requestVerified=result.verified;}
        catch(e){exported.requestReadError=String(e?.message||e);}
      }
      return {...exported,...(requestArchive?{requestArchive:{encoding:requestArchive.encoding,rawBytes:requestArchive.rawBytes,storedBytes:requestArchive.storedBytes}}:{}),...(candidate?.raw?{recoveryPreview:candidate}:{}),...(recoveryReadError?{recoveryReadError}:{})};}
    actionButton('删除这条',async()=>{
        if(!confirm('删除这条诊断记录？不会删除剧情消息。'))return;
        try{await MimaDiagnosticJournal.remove(record.id);diagnosticViewState.selectedId=null;await refreshDiagnosticsView();}catch(e){toast(`删除日志失败：${e.message}`);}
    });
    actionButton('复制此条 JSON',async()=>{
        if(!confirm('本记录可能含完整私人 Prompt。确定复制到剪贴板？'))return;
        try{const exported=await fullExport();await copyTextPortable(JSON.stringify(exported,null,2));toast(exported.requestReadError?'已复制可读的诊断证据，包含原请求归档错误。':'诊断记录已复制。');}catch(e){toast('复制失败：'+e.message);}
    });
    actionButton('下载此条 JSON',async()=>{
        try{const exported=await fullExport();await downloadText(`咪嘛馆_诊断_${String(record.requestId||record.id).replace(/[^\w.-]/g,'_')}.json`,JSON.stringify(exported,null,2),'application/json;charset=utf-8');if(exported.requestReadError)toast('已导出可读的诊断证据，包含原请求归档错误。');}
        catch(e){toast('导出失败：'+e.message);}
    });
    const stats=document.createElement('p');stats.className='row-sub';
    stats.textContent=`准备 ${record.preparationElapsedMs==null?'未记录':Number(record.preparationElapsedMs)+' ms'} · 等待响应头 ${record.transport?Number(record.transport.fetchElapsedMs)+' ms':'未记录'}`;
    technical.append(stats);
    if(record.protocolBoundary){
        const boundary=document.createElement('p');boundary.className='row-sub';
        boundary.textContent=(record.protocolBoundary.source==='schema_auto'?'自动核对完整格式的根级结尾。':'按用户手动结束标记核对。')+(record.protocolBoundary.localCompletion?'本机已结束接收；服务商完成状态另列。':'')+
          (record.protocolBoundary.tailChars?'已收到的越界文字 '+record.protocolBoundary.tailChars+' 字符，随诊断原文保存。':'');
        technical.appendChild(boundary);
    }
    const delivery=document.createElement('p');delivery.className='helper';
    const received=!!record.transport?.responseReceivedAt;
    const attempted=record.fetchInvoked===true;
    const serialized=record.requestSerialized===true||!!record.request;
    delivery.textContent=received?'✅ 已收到 HTTP 响应（并不代表模型已正常写完）':attempted?'⏳ 已尝试发起网络请求，尚无 HTTP 响应；服务商是否收到未知':serialized?'📝 客户端已组装待发请求体，尚无可靠网络发起证据':record.requestSent===true?'⚠ 旧版记录仅标记“已发送”，无法区分组装和网络送达':'尚无请求体发送证据';
    technical.appendChild(delivery);
    const meta=document.createElement('div');meta.className='row-sub';meta.textContent='请求参数概要 '+JSON.stringify(record.requestMeta||{});technical.appendChild(meta);
    if(record.requestTruncated){const warning=document.createElement('p');warning.className='helper';warning.textContent='请求超过诊断留存上限，客户端只保存来源摘要，不包含完整提示词。不会影响网络发送。';wrap.appendChild(warning);}
    if(record.error){
        const errorDetails=document.createElement('details'),summary=document.createElement('summary');summary.textContent='技术错误详情（需要时展开）';
        errorDetails.append(summary);
        errorDetails.ontoggle=()=>{
          errorDetails.querySelector('pre')?.remove();
          if(errorDetails.open){const error=document.createElement('pre');error.className='prompt-pre';error.textContent=JSON.stringify(record.error,null,2);errorDetails.append(error);}
          window.MimaNativePolish?.content(errorDetails);
        };
        wrap.appendChild(errorDetails);
    }
    let replyView=0;
    replyBox.ontoggle=async()=>{
      const ticket=++replyView;
      replyBody.replaceChildren();
      if(!replyBox.open){retained=null;return;}
      replyBody.append(textStatus);textStatus.textContent='正在读取留存正文…';
      try{
        const candidate=await readRetained();
        if(!fresh()||!replyBox.open||ticket!==replyView||!replyBox.isConnected)return;
        textStatus.textContent=candidate?.raw?`已收到 ${candidate.rawChars.toLocaleString()} 字符 · ${candidate.complete?'本机完整留存':'现存片段，可能缺少后文'}`
          :record.status==='committed'?'成功回复保存在剧情历史。':'本条没有留存可恢复的回复正文。';
        if(!candidate?.raw)return;
        const pre=document.createElement('pre');pre.className='prompt-pre diag-reply-text';pre.textContent=candidate.raw;replyBody.append(pre);
        const boundary=record.protocolBoundary;
        if(boundary?.status==='complete_verified'&&Number.isSafeInteger(boundary.acceptedEnd)&&boundary.acceptedEnd<=candidate.raw.length){
          for(const [label,start,end] of [['本轮接收的角色片段',boundary.acceptedStart||0,boundary.acceptedEnd],['隔离的越界尾部',boundary.acceptedEnd,candidate.raw.length]]){
            const detail=document.createElement('details'),summary=document.createElement('summary');summary.textContent=label+' · '+(end-start)+' 字符';detail.append(summary);
            const copy=document.createElement('button');copy.className='ghost-btn';copy.textContent='复制'+label;copy.type='button';
            copy.onclick=async()=>{try{await copyTextPortable(candidate.raw.slice(start,end));toast('已复制'+label,'success');}catch(error){toast('复制失败：'+error.message,'error');}};
            detail.append(copy);
            detail.ontoggle=()=>{detail.querySelector('pre')?.remove();if(detail.open){const node=document.createElement('pre');node.className='prompt-pre';node.textContent=candidate.raw.slice(start,end)||'（无）';detail.append(node);}};
            replyBody.append(detail);
          }
        }
      }catch(error){if(fresh()&&replyBox.open&&ticket===replyView)textStatus.textContent='正文读取失败：'+error.message;}
      window.MimaNativePolish?.content(qs('settings-content'));
    };
    actionButton('复制留存正文',async()=>{try{const c=await readRetained();if(!c.raw)throw Error('没有可复制的正文');await copyTextPortable(c.raw);toast('已复制留存正文');}catch(e){toast('复制失败：'+e.message);}});
    actionButton('下载留存正文',async()=>{try{const c=await readRetained();if(!c.raw)throw Error('没有可下载的正文');downloadText('咪嘛馆-未采纳正文.txt',c.raw);}catch(e){toast('下载失败：'+e.message);}});
    if(['rejected','aborted','conflict'].includes(record.status)){
        // Keep recovery and HTML repair in the row itself; no duplicated buttons
        // after expanding the very same record.
        const note=document.createElement('p');note.className='helper';note.textContent=record.manualRecovery?'这条已手动恢复；原始诊断仍保留。':'手动恢复时仍会核对原请求身份和 History 版本，不重发模型请求。';wrap.appendChild(note);
    }
    (selectedRow||detail).appendChild(wrap);
    window.MimaNativePolish?.content(qs('settings-content'));
}
function releaseEditorKeyboardForSave(){
 // The form values have already been captured; release the active iOS input before
 // IndexedDB work. The editor stays visible on failure and no content is discarded.
 const active=document.activeElement;
 if(active?.closest?.('#editor-modal .editor-body')&&active.matches?.('input,textarea,select,[contenteditable="true"]'))active.blur();
}
function editorSaveStatus(message,kind='saving'){
 const line=qs('editor-save-status');if(!line)return;
 line.hidden=false;line.dataset.kind=kind;line.textContent=message;
}
function editorSaveNotice(message){
 let node=qs('mima-editor-save-notice');if(!node){node=document.createElement('div');node.id='mima-editor-save-notice';node.setAttribute('role','status');node.setAttribute('aria-live','polite');document.body.appendChild(node);}
 node.textContent=message;node.classList.add('visible');clearTimeout(node._timer);
 node._timer=setTimeout(()=>node.classList.remove('visible'),4500);
}
function lockResourceEditorFields(){
 const fields=[...(qs('editor-body')?.querySelectorAll('input,textarea,select')||[])].map(el=>({el,disabled:el.disabled,readOnly:el.readOnly}));
 for(const {el} of fields){
  if(el.matches('textarea,input:not([type="checkbox"]):not([type="radio"]):not([type="file"])'))el.readOnly=true;
  else el.disabled=true;
 }
 // Restore even after a failed transaction, without rebuilding the draft DOM.
 return ()=>{for(const {el,disabled,readOnly} of fields)if(el.isConnected){el.disabled=disabled;el.readOnly=readOnly;}};
}
function setupEditorButtons(deleteFn,saveFn){
 editorInitialForm=editorState?.type==='regex-pack'?[]:editorFormSnapshot();editorInitialDraft=editorState?.type==='regex-pack'?null:JSON.stringify(editorState?.draft??null);editorDraftStructureChanged=false;
 const status=qs('editor-save-status');if(status){status.hidden=true;status.textContent='';status.dataset.kind='';}
 const save=qs('editor-save');save.disabled=false;save.textContent='保存';
 const del=qs('editor-delete');del.disabled=false;
 if(deleteFn)del.classList.remove('hidden');else{del.classList.add('hidden');del.onclick=null;}
 // Every editor gets visible progress and a no-duplicate-submit gate. Existing
 // per-resource CAS and model/recovery ownership rules remain authoritative.
 const owner=editorState;let pending=false, deleting=false;
 if(owner?.type==='regex-pack'&&MimaRegexEditor.isLoading(owner)){save.disabled=del.disabled=true;MimaRegexEditor.ready(owner).then(result=>{if(editorState===owner&&result.status==='READY'&&!pending&&!deleting){save.disabled=false;del.disabled=false;}});}
 if(deleteFn)del.onclick=async()=>{
  if(pending||deleting||editorState!==owner||owner.__editorSavePending)return;
  deleting=true;owner.__editorDeletePending=true;del.disabled=true;save.disabled=true;const oldLabel=del.textContent;del.textContent='正在处理…';
  try{await deleteFn();}
  catch(error){console.error('E_EDITOR_DELETE',error);if(editorState===owner)editorSaveStatus('删除未确认：'+String(error?.message||error),'error');}
  finally{deleting=false;owner.__editorDeletePending=false;if(editorState===owner){del.textContent=oldLabel;del.disabled=false;save.disabled=false;}}
 };
 save.onclick=async()=>{
  if(pending||deleting||owner.__editorDeletePending||editorState!==owner)return;
  pending=true;owner.__editorSavePending=true;r19Lifecycle('editor_save_begin',{tab:owner?.type||'unknown'});qs('mima-editor-save-notice')?.classList.remove('visible');save.disabled=true;del.disabled=true;save.textContent='正在保存…';editorSaveStatus('正在提交，请勿重复点击…','saving');
  let unlockFields=()=>{};
  try{
   // The save handler captures the original values synchronously before its first
   // await. Lock only resource editors so edits made during persistence cannot be
   // silently discarded by the success close.
   const task=saveFn();
   if(['mask','preset','worldbook','regex-pack','custom-protocol','native-protocol'].includes(owner?.type))unlockFields=lockResourceEditorFields();
   await task;
   if(editorState===owner){
    const status=qs('editor-save-status');if(status?.dataset.kind==='saving')editorSaveStatus('尚未收到保存成功确认，请检查操作结果','error');
   }else if(!qs('editor-modal')?.classList.contains('hidden')){
    // Another editor was opened, do not overwrite its status.
   }else if(owner?.type!=='mask'&&owner?.type!=='preset')editorSaveNotice('操作已完成 ✓');
  }catch(e){console.error('E_EDITOR_SAVE',e);if(editorState===owner)editorSaveStatus('保存未完成：'+String(e?.message||e),'error');}
  finally{r19Lifecycle('editor_save_end',{tab:owner?.type||'unknown'});unlockFields();pending=false;owner.__editorSavePending=false;if(editorState===owner){save.disabled=false;del.disabled=false;save.textContent='保存';}}
 };
}
function downloadText(name,text,type='text/plain;charset=utf-8'){return window.MimaFileExport.save(name,String(text??''),type)}
function downloadJson(name,obj){downloadText(name,JSON.stringify(obj,null,2),'application/json;charset=utf-8')}
function toast(text,status='neutral'){
 let node=qs('mima-toast');
 if(!node){node=document.createElement('div');node.id='mima-toast';node.setAttribute('role','status');node.setAttribute('aria-live','polite');document.body.appendChild(node);}
 node.dataset.status=status;node.textContent=text;node.classList.add('visible');
 clearTimeout(node._timer);node._timer=setTimeout(()=>node.classList.remove('visible'),3600);
}

function getTemp(){const cfg=MimaStandalone.getApiConfig?.()||{};const n=Number(cfg.temperature??localStorage.getItem(TEMP_KEY)??.85);return Number.isFinite(n)?Math.max(.1,Math.min(2,n)):.85}
const memoryPriorityWaiters=new Set();
window.MimaMemoryPriority={
    whenIdle(signal){
        if(!isGenerating)return Promise.resolve();
        return new Promise((resolve,reject)=>{
            const release=()=>{memoryPriorityWaiters.delete(release);signal?.removeEventListener?.('abort',abort);resolve();};
            const abort=()=>{memoryPriorityWaiters.delete(release);reject(new DOMException('记忆等待剧情期间已停止','AbortError'));};
            if(signal?.aborted){abort();return;}
            signal?.addEventListener?.('abort',abort,{once:true});memoryPriorityWaiters.add(release);
        });
    }
};
let r19TaskViewerCopiedText='';
let r19TaskViewerReadToken=0;
function latestGenerationInfo(session=currentSessionData){
 const pending=session?.pendingGeneration,last=session?.lastGeneration;
 if(pending?.status==='prepared')return pending;
 if(last?.id&&(!pending||last.preparedAt>=pending.preparedAt))return last;
 return pending||null;
}
function updateGenerationTaskViewerShortcut(session=currentSessionData){
 const btn=qs('generation-task-viewer-open');if(!btn)return;
 const last=latestGenerationInfo(session);btn.classList.toggle('hidden',!currentSessionId||!last);
 if(last){btn.textContent=last.status==='prepared'?'◷ 上轮状态':last.status==='completed'?'✓ 上轮结果':'◷ 上轮记录';}
 window.MimaNativePolish?.content(btn);
}
let r19UnsettledRecovery=null;
function closeGenerationTaskViewer(){r19TaskViewerReadToken++;qs('generation-task-recovery-panel')?.remove();r19UnsettledRecovery=null;qs('generation-task-manual-recover')?.classList.add('hidden');qs('generation-task-viewer')?.classList.add('hidden');r19TaskViewerCopiedText='';}
async function openGenerationTaskViewer(){
 const viewer=qs('generation-task-viewer'),status=qs('generation-task-status'),body=qs('generation-task-text');
 if(!viewer||!currentSessionId)return;
 qs('generation-task-recovery-panel')?.remove();viewer.classList.remove('hidden');status.textContent='正在读取本地记录…';body.textContent='';r19UnsettledRecovery=null;qs('generation-task-manual-recover')?.classList.add('hidden');
 const button=qs('generation-task-manual-recover');if(button)button.textContent='手动恢复本机文字';
 const sessionId=currentSessionId,nav=sessionNavigationEpoch,readToken=++r19TaskViewerReadToken;
 try{
   const res=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/canonical-view`);
   if(!res.success||res.data?.id!==sessionId||!Array.isArray(res.data.messages))throw new Error(res.msg||'剧情数据读取失败');
   if(currentSessionId!==sessionId||nav!==sessionNavigationEpoch||readToken!==r19TaskViewerReadToken||viewer.classList.contains('hidden'))return;
   updateGenerationTaskViewerShortcut(res.data);
   const entry=latestGenerationInfo(res.data);
   if(!entry){status.textContent='当前剧情还没有可查看的任务记录。';r19TaskViewerCopiedText='';return;}
   let draft='',receipt=null,draftProblem='';
   try{
     const read=await MimaLocalStore.generationRead({sessionId,generationId:entry.id,attempt:entry.attempt});
     draft=read.text||'';receipt=read.receipt;
   }catch(error){draftProblem='本机临时片段读取异常：'+error.message+'。未删除任何原始记录。';}
   if(currentSessionId!==sessionId||nav!==sessionNavigationEpoch||readToken!==r19TaskViewerReadToken||viewer.classList.contains('hidden'))return;
   const stage=entry.status==='completed'?'已完成并保存':entry.status==='failed'?'生成失败':entry.status==='aborted'?'已停止':entry.status==='interrupted'?'已中断（旧请求不再写入剧情）':'结果尚未确认';
   const localOwner=generationOwners.get(sessionId),localActive=!!localOwner&&localOwner.generationId===entry.id&&localOwner.generationAttempt===entry.attempt;
   const hasSavedReply=entry.status==='completed';
   const actualReply=hasSavedReply?res.data.messages.find(m=>m.id===entry.resultMessageId):null;
   const reply=actualReply?.rawContent||actualReply?.content||'';
   const recordLength=Number(receipt?.persistedChars)||draft.length;
   status.textContent=`${stage} · ${entry.action||'生成'} · ${entry.attempt||1} 次尝试`+
     (receipt?`\n本机已核实接收 ${recordLength} 字符 · 记录阶段 ${receipt.stage||'未知'}`:'\n没有独立流式接收记录')+
     (hasSavedReply?`\n正式保存正文 ${reply.length} 字符`: '')+
     (receipt?.finishKind?`\n模型结束状态：${receipt.finishKind} · ${receipt.finishReason||'旧版本未记录具体原因'}`:'')+
     (localActive?'\n当前页面仍在生成，可在剧情中查看流式输出。':'')+
     (entry.status==='prepared'?'\n刷新后的原网络请求不能重新连接；这里仅展示本地真实收到的内容，不会调用或取消 API。':'')+
     (draftProblem?'\n'+draftProblem:'');
   r19TaskViewerCopiedText=reply||draft;
   body.textContent=reply||draft||(hasSavedReply?'回复已保存到剧情，但无法通过记录定位到原消息。请在剧情中查看。':'这轮没有在本机留下可核实的正文。非流式请求在页面关闭前未收到的响应无法恢复。');
   // The saved fragment ledger is independent of History. Offer explicit
   // Owner restoration for a lost prepared attempt, never for a live owner.
   // A settled failed send may have stream fragments even if the independent
   // diagnostic row was lost. Do not force the Owner to copy-only or mislabel
   // this as a Provider empty response. Backend still checks exact identity.
   if(entry.status==='failed'&&entry.action==='send'&&!localActive&&!draftProblem&&draft.trim()&&receipt?.fragmentCount>0){
     const original=res.data.messages.at(-1);
     if(original?.role==='user'&&entry.id===res.data.pendingGeneration?.id&&entry.attempt===res.data.pendingGeneration?.attempt&&
        original.metadata?.submissionTraceId===res.data.pendingGeneration?.ownerId){
       r19UnsettledRecovery={mode:'ledger',sessionId,generationId:entry.id,attempt:entry.attempt};
       const recoverButton=qs('generation-task-manual-recover');
       if(recoverButton){recoverButton.textContent='恢复本机片段（需确认）';recoverButton.classList.remove('hidden');}
       status.textContent+='\n诊断正文缺失时，可由主人明确确认恢复账本中的实际片段；不会补造缺失结尾。';
     }
   }
   const record=entry.manualRecovery===true&&entry.partialCapture===true&&entry.action==='send'?
     {id:'ledger:'+entry.id+':'+entry.attempt,sessionId,generationId:entry.id,generationAttempt:entry.attempt,action:'send',ledgerIdentity:{generationId:entry.id,attempt:entry.attempt}}:
     await MimaDiagnosticJournal.findGeneration({sessionId,generationId:entry.id,attempt:entry.attempt,action:entry.action});
   const fresh=()=>currentSessionId===sessionId&&nav===sessionNavigationEpoch&&readToken===r19TaskViewerReadToken&&!viewer.classList.contains('hidden');
   if(record&&fresh()){
     r19UnsettledRecovery={mode:'review',record,navigation:nav,readToken};
     if(button){button.textContent='手动恢复正文';button.classList.remove('hidden');}
     if(hasSavedReply){
       try{
         const plan=await inspectDiagnosticRecovery(record);
         if(!fresh())return;
         r19TaskViewerCopiedText=plan.body||'';body.textContent=plan.body||plan.reason;
         status.textContent+='\n原任务正文核对：'+plan.reason;
       }catch(error){if(fresh()){r19TaskViewerCopiedText='';body.textContent='原任务正文核对失败：'+error.message;}}
     }
   }
 }catch(error){if(currentSessionId===sessionId&&nav===sessionNavigationEpoch&&readToken===r19TaskViewerReadToken&&!viewer.classList.contains('hidden')){status.textContent='本地读取失败，历史未被更改：'+error.message;body.textContent='';r19TaskViewerCopiedText='';}}
}
async function recoverUnsettledGeneration(identity=r19UnsettledRecovery,stillSelected=()=>true){
 if(identity?.mode==='review'){
   const viewer=qs('generation-task-viewer');
   const fresh=()=>currentSessionId===identity.record.sessionId&&sessionNavigationEpoch===identity.navigation&&
     r19TaskViewerReadToken===identity.readToken&&!viewer.classList.contains('hidden');
   if(!fresh())return;
   const record=identity.record.ledgerIdentity?identity.record:await MimaDiagnosticJournal.getForRecovery(identity.record.id);
   if(!fresh()||!record)return;
   const panel=diagnosticRecoveryPanel(record,fresh);panel.id='generation-task-recovery-panel';
   qs('generation-task-recovery-panel')?.remove();
   qs('generation-task-text').after(panel);panel.open=true;return;
 }
 if(identity?.mode==='ledger')return recoverFailedStreamLedgerFromViewer(identity);
 if(identity?.mode==='diagnostic')return recoverDiagnosticReply(identity.diagnosticId);
 const navigationAtStart=sessionNavigationEpoch;
 if(!stillSelected())return false;
 if(!identity||diagnosticRecoveryBusy.has(identity.diagnosticId)||currentSessionId!==identity.sessionId)return toast('原任务身份已经变化，请重新打开上轮状态');
 if(generationOwners.has(identity.sessionId))return toast('本窗口的生成仍在进行，不能提前恢复');
 diagnosticRecoveryBusy.add(identity.diagnosticId);
 let restored=false;
 try{
   const response=await fetchStory(`/sessions/${encodeURIComponent(identity.sessionId)}/canonical-view`);
   const pending=response.data?.pendingGeneration;
   if(!response.success||pending?.status!=='prepared'||pending.id!==identity.generationId||pending.attempt!==identity.attempt)throw Error('原任务不再处于待结算状态，请重新查看剧情');
   const read=await MimaLocalStore.generationRead(identity);
   if(!read.complete)throw Error('原任务的本机流式账本不完整');
   const stillRunning=await r19ProbeOtherWindow(identity,read.receipt?.ownerId||pending.ownerId);
   if(stillRunning)throw Error('另一个窗口仍在执行原任务，请先回到原窗口查看，不会覆盖正在生成的回复');
   const record=await MimaDiagnosticJournal.getForRecovery(identity.diagnosticId);
   const candidate=await MimaDiagnosticJournal.candidatePreview(identity.diagnosticId);
   if(!record||record.sessionId!==identity.sessionId||record.generationId!==identity.generationId||record.generationAttempt!==identity.attempt||!['requesting','provider_returned'].includes(record.status)||!candidate.raw.trim()||(candidate.source!=='full_candidate'&&candidate.raw!==read.text))throw Error('诊断与临时正文不再匹配；未改动剧情');
   if(!stillSelected()||currentSessionId!==identity.sessionId||sessionNavigationEpoch!==navigationAtStart)return false;
   const kind=candidate.complete?'已保留的完整正文':'目前实际保存的片段（后半段可能缺失）';
   if(!confirm(`本机找到 ${candidate.raw.length} 字符${kind}。\n\n其他窗口未回应不代表原请求已经结束。若原请求仍在运行，本次手动提交可能使它无法再自动结算。\n\n确定按原发送／重说／续写位置恢复吗？不会重发模型请求，也不会补造文字。`))return;
   if(!stillSelected()||currentSessionId!==identity.sessionId||sessionNavigationEpoch!==navigationAtStart)return false;
   const result=await fetchStory(`/sessions/${encodeURIComponent(identity.sessionId)}/recover-reply`,'POST',{diagnosticId:record.id,confirmed:true,allowPartial:!candidate.complete,allowUnsettled:true});
   if(!result.success)throw Error(result.msg||'恢复失败，未改动剧情');
   restored=true;
   let notice='';
   try{await MimaDiagnosticJournal.event(record.id,{type:'manual_recovery',messageId:result.data.messageId,action:result.data.action});}
   catch(error){notice='；诊断标记保存失败';console.error('正文已恢复，诊断标记未能保存',error);}
   try{
     if(currentSessionId===identity.sessionId&&sessionNavigationEpoch===navigationAtStart){currentSessionData=result.data.session;refreshChatBox({scrollToBottom:false});}
     closeGenerationTaskViewer();await refreshSessionSummaryList();updateGenerationTaskViewerShortcut();
   }catch(error){notice+='；页面刷新失败，请重新打开该剧情';console.error('正文已保存，界面后处理失败',error);}
   toast((result.data.alreadyRestored?'该回复已经恢复，没有重复写入':'已手动恢复本机留存正文，没有重发模型请求')+notice);
 }catch(error){toast((restored?'正文已保存，但后续操作失败：':'未恢复：')+error.message);console.error('原任务恢复流程异常',error);}
 finally{diagnosticRecoveryBusy.delete(identity.diagnosticId);if(restored&&settingsTab==='diagnostics'&&isSettingsOpen())await refreshDiagnosticsView();}
 return restored;
}
function downloadGenerationTaskViewerText(){
 if(!r19TaskViewerCopiedText)return toast('本机未找到可下载的正文片段');
 downloadText('咪嘛馆-上轮本机留存正文.txt',r19TaskViewerCopiedText);
}
async function recoverFailedStreamLedgerFromViewer(identity){
 if(currentSessionId!==identity.sessionId||generationOwners.has(identity.sessionId))return toast('已切换剧情或原任务仍在本窗口运行');
 const nav=sessionNavigationEpoch;
 try{
   const view=await fetchStory(`/sessions/${encodeURIComponent(identity.sessionId)}/canonical-view`);
   const pending=view.data?.pendingGeneration;
   if(!view.success||pending?.id!==identity.generationId||pending.attempt!==identity.attempt||pending.status!=='failed'||pending.action!=='send')throw Error('最新剧情任务身份已变化，未恢复');
   const read=await MimaLocalStore.generationRead(identity);
   if(!read.complete||!read.text?.trim()||!read.receipt?.fragmentCount)throw Error('没有可核对的实际接收片段');
   const kind=`${read.text.length} 个字符（仅为已保存片段，后半段可能缺失）`;
   if(!confirm(`本机账本确实保存了 ${kind}。

这不是完整模型回复的证明，将跳过自动 HTML 结构检查，由主人明确选择是否补回。
不会重发请求；只有原主人消息仍是最后一条且任务已失败，才会允许保存。

确定手动恢复吗？`))return;
   const done=await fetchStory(`/sessions/${encodeURIComponent(identity.sessionId)}/recover-stream-ledger`,'POST',{
     generationId:identity.generationId,attempt:identity.attempt,confirmed:true,allowPartial:true});
   if(!done.success)throw Error(done.msg||'账本片段恢复失败');
   if(currentSessionId===identity.sessionId&&sessionNavigationEpoch===nav){currentSessionData=done.data.session;refreshChatBox({scrollToBottom:false});}
   closeGenerationTaskViewer();await refreshSessionSummaryList();
   toast(done.data.alreadyRestored?'这条片段已经恢复，不重复写入':'已恢复本机实际保存片段；缺失的结尾没有补造');
 }catch(error){toast('不能恢复本机片段：'+error.message);}
}
async function copyGenerationTaskViewerText(){
 if(!r19TaskViewerCopiedText)return toast('没有已核实的文字可复制');
 try{await navigator.clipboard.writeText(r19TaskViewerCopiedText);toast('已复制本机已收到的文字');}catch(error){toast('复制失败，请长按文字手动选择');}
}
async function retireOrphanedGenerationForNewTurn(sessionId){
 try{
   const verified=await reconcileCanonicalGenerationSession(sessionId);
   if(!verified||currentSessionId!==sessionId)return false;
   const pending=verified.pendingGeneration;
   if(pending?.status!=='prepared')return true;
   const identity={sessionId,generationId:pending.id,attempt:pending.attempt};
   const read=await MimaLocalStore.generationRead(identity);
   const activeElsewhere=await r19ProbeOtherWindow(identity,read.receipt?.ownerId||pending.ownerId);
   if(currentSessionId!==sessionId)return false;
   if(activeElsewhere){toast('另一窗口仍在生成这轮剧情，请返回原窗口查看，或关闭原窗口后再开始新一轮。');return false;}
   // Release the stale transaction without touching story messages or saved
   // fragments. The core performs a revision-checked CAS and fences late replies.
   const result=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/generation-abandon`,'POST',identity);
   if(!result.success||result.data?.id!==sessionId)throw new Error(result.msg||'旧任务只读状态无法结算');
   currentSessionData=result.data;generationFailures.delete(sessionId);
   updateGenerationTaskViewerShortcut();
   return true;
 }catch(error){toast('旧任务本地记录暂时无法核对，未发起新请求：'+error.message);return false;}
}
function toggleUnknownGenerationActions(visible){
 for(const id of ['generation-check-unknown','generation-view-draft','generation-takeover-unknown','generation-abandon-unknown'])qs(id)?.classList.toggle('hidden',!visible);
}
function showUnknownGeneration(pending,receipt=null,activeOtherTab=false,verified=false,readError=false){
 if(!pending||currentGenerationOwner())return;
 cancelGenerationHudDismissal();
 r19LastUnknown={sessionId:currentSessionId,generationId:pending.id,attempt:pending.attempt,verified};
 const panel=qs('generation-panel'),label=qs('generation-label'),detail=qs('generation-detail'),pct=qs('generation-percent');
 panel?.classList.remove('hidden','done');panel?.classList.add('error');
 if(label)label.textContent=activeOtherTab?'已核实其他窗口正在执行原轮':'上一轮生成结果尚未确认';if(pct)pct.textContent='UNKNOWN';
 if(detail)detail.textContent=`原轮 ID：${pending.id} / 尝试 ${pending.attempt}。${activeOtherTab?'另一个窗口的原生成执行者刚刚回应了存活核对；请在那个窗口查看状态。':'当前窗口没有可验证的原请求执行者，原上游可能已计费。'}${receipt?.persistedChars?`本机已保存 ${receipt.persistedChars} 字符临时流式草稿；它不是正式回复。`:'本机没有已确认可恢复的流式正文。'}${readError?'独立恢复存储读取失败：当前禁止接管或生成，防止未知数据被误判为空。':''}\n免费核对不会调用模型。若原 API 已计费，新尝试可能再次计费。`;
 toggleUnknownGenerationActions(true);qs('generation-takeover-unknown')?.classList.toggle('hidden',activeOtherTab||!verified);qs('generation-abandon-unknown')?.classList.toggle('hidden',activeOtherTab||!verified);setGenerationRetryVisible(false);
 qs('generation-reconcile')?.classList.add('hidden');toggleUIState(false);
}
async function checkUnknownGeneration(silent=false){
 const id=currentSessionId;if(!id||generationOwners.has(id))return null;
 const result=await reconcileCanonicalGenerationSession(id);
 if(!result||currentSessionId!==id)return null;
 if(result.pendingGeneration?.status==='prepared'){
  let receipt=null,activeOtherTab=false,verified=true,readError=false;
  try{const identity={sessionId:id,generationId:result.pendingGeneration.id,attempt:result.pendingGeneration.attempt};
   const detail=await MimaLocalStore.generationRead(identity);receipt=detail.receipt;
   if(receipt?.ownerId)activeOtherTab=await r19ProbeOtherWindow(identity,receipt.ownerId);
  }
  catch(e){verified=false;readError=true;console.error('独立临时生成账本读取失败；状态依然 UNKNOWN，禁止旧任务接管',{sessionId:id,error:e});}
  if(currentSessionId===id)updateGenerationTaskViewerShortcut(result);
 }else{
  r19LastUnknown=null;toggleUnknownGenerationActions(false);
  if(currentSessionId===id){restoreGenerationView();if(!silent)toast(result.pendingGeneration?.status==='failed'?'核对完成：原生成已失败结算。':'核对完成：以已保存的剧情为准。');}
 }
 return result;
}
async function viewUnknownGenerationDraft(){
 const id=r19LastUnknown;if(!id||currentSessionId!==id.sessionId)return;
 try{
  const checked=await fetchStory(`/sessions/${encodeURIComponent(id.sessionId)}/canonical-view`);
  if(!checked.success||currentSessionId!==id.sessionId||checked.data?.pendingGeneration?.id!==id.generationId||checked.data?.pendingGeneration?.attempt!==id.attempt)throw Error('原任务身份已改变，请先免费核对。');
  const draft=await MimaLocalStore.generationRead(id),pre=qs('generation-recovery-draft');
  if(pre){pre.classList.remove('hidden');pre.dataset.receivedDraft=draft.text||'';pre.textContent=draft.text||'本机没有已持久确认的流式文字。非流式请求无法从已关闭的页面找回未传给浏览器的正文。';qs('generation-copy-draft')?.classList.toggle('hidden',!draft.text);}
 }catch(e){console.error('临时生成草稿核验失败',{sessionId:id.sessionId,error:e});toast('草稿核对失败：'+e.message);}
}
function copyUnknownGenerationDraft(){
 const pre=qs('generation-recovery-draft');
 if(!r19LastUnknown||!pre||pre.classList.contains('hidden'))return toast('请先查看本地草稿');
 const data=pre.dataset.receivedDraft||'';if(!data)return toast('当前没有已确认的流式正文可复制');
 if(!navigator.clipboard?.writeText)return toast('此浏览器不能自动复制，请手动选择草稿文字');
 navigator.clipboard.writeText(data).then(()=>toast('已复制本机暂存文字（不代表正式回复）')).catch(e=>{console.error('复制临时草稿失败',{error:e});toast('自动复制失败，请手动选择文字');});
}
// A failed/blocked stream is a read-only *transport* artifact, never an
// accepted assistant message. Read it by exact canonical generation identity;
// do not turn diagnostic previews (which may be capped) into "complete" text.
let r19FailedStreamIdentity=null;
function hideFailedStreamControls(){
 r19FailedStreamIdentity=null;
 for(const id of ['generation-view-failed-stream','generation-copy-failed-stream'])qs(id)?.classList.add('hidden');
}
// Failed-stream buttons share the same identity-checked HUD refresh as the
// diagnostic recovery button. Never start a second full canonical read here.
async function readFailedGenerationStream(){
 const id=r19FailedStreamIdentity;
 if(!id||currentSessionId!==id.sessionId)throw new Error('当前会话没有已核实的失败流式原文');
 const pending=(await MimaLocalStore.loadSessionRecord(id.sessionId))?.pendingGeneration;
 if(!pending||pending.status!=='failed'||pending.id!==id.generationId||pending.attempt!==id.attempt)throw new Error('原任务已经改变；不能显示旧轮的流式正文');
 const draft=await MimaLocalStore.generationRead(id);
 if(!draft.complete||!draft.text.length||currentSessionId!==id.sessionId)throw new Error('本机流式记录不完整或会话已切换');
 return draft.text;
}
async function viewFailedGenerationStream(){
 try{
  const text=await readFailedGenerationStream(),pre=qs('generation-recovery-draft');
  if(!pre)return;
  pre.textContent='【失败或拦截时本机已持久化的流式片段 · 未提交剧情】\n已保存 '+text.length+' 字符；不能证明上游全部内容均已发送或落盘。\n\n'+text;
  pre.classList.remove('hidden');
  qs('generation-copy-failed-stream')?.classList.remove('hidden');
 }catch(e){toast('流式草稿核对失败：'+e.message);}
}
async function copyFailedGenerationStream(){
 try{
  const value=await readFailedGenerationStream();
  if(!navigator.clipboard?.writeText)throw new Error('当前浏览器不允许自动复制，请在预览框长按选择文字');
  await navigator.clipboard.writeText(value);
  toast('已复制本机已核实保存的全部片段（不是正式回复）');
 }catch(e){toast('复制失败：'+e.message);}
}
async function retryUnknownGeneration(){
 const id=r19LastUnknown;if(!id||currentSessionId!==id.sessionId)return;
 const verified=await checkUnknownGeneration(true);
 if(!verified||!r19LastUnknown?.verified||verified.pendingGeneration?.status!=='prepared'||verified.pendingGeneration?.id!==id.generationId||verified.pendingGeneration?.attempt!==id.attempt)return toast('原生成身份未核实，请重新核对；不调用模型。');
 if(!confirm('原请求的上游结算仍可能未知，重新生成可能再次收费。新尝试会用同一冻结剧情与新的 attempt，旧回复不能覆盖新回复。确定继续吗？'))return;
 return triggerChat('','retry',{confirmUnknownTakeover:true,retryParameters:'original'});
}
async function abandonUnknownGeneration(){
 const identity=r19LastUnknown;
 if(!identity||currentSessionId!==identity.sessionId)return toast('请先核对未结算的原任务');
 if(currentGenerationOwner())return toast('当前窗口仍有正在执行的请求，请使用停止生成');
 const checked=await checkUnknownGeneration(true);
 if(!checked||currentSessionId!==identity.sessionId||!r19LastUnknown?.verified||
   checked.pendingGeneration?.status!=='prepared'||checked.pendingGeneration.id!==identity.generationId||
   checked.pendingGeneration.attempt!==identity.attempt)return toast('无法确认原任务身份，暂不解除锁定');
 const button=qs('generation-abandon-unknown');
 if(button?.classList.contains('hidden'))return toast('检测到其他窗口可能正在执行，请回到原窗口操作');
 if(!confirm('原生成的上游是否已经完成或计费仍未知。本操作只在本机放弃等待，不调用 API、不撤销上游请求、不删除历史和已保存流式草稿。旧轮回复此后不会再自动提交；如果重新生成，可能再次收费。确定解除锁定吗？'))return;
 button.disabled=true;
 try{
   const result=await fetchStory(`/sessions/${encodeURIComponent(identity.sessionId)}/generation-abandon`,'POST',{
     generationId:identity.generationId,attempt:identity.attempt
   });
   if(!result.success)throw Error(result.msg||'生成解除锁定失败');
   if(currentSessionId===identity.sessionId){
     currentSessionData=result.data;
     r19LastUnknown=null;
     restoreGenerationView();
     toast('已放弃等待旧任务，剧情解锁；没有发送模型请求');
   }
 }catch(error){toast('解除锁定失败：'+error.message);await checkUnknownGeneration(true);}
 finally{button.disabled=false;}
}
function toggleUIState(generating){
    // The flag remains globally useful for memory priority; composer controls
    // depend only on the selected session's own request.
    isGenerating=generationOwners.size>0;
    if(!isGenerating){for(const release of [...memoryPriorityWaiters])release();}
    const verification=generationReconcileStates.get(currentSessionId);
    const visible=!!currentGenerationOwner()||r19DraftReadBlocked.has(currentSessionId)||verification?.status==='checking'||verification?.status==='degraded';
    qs('send-btn').disabled=visible;
    qsa('.quick-actions .chip-btn').forEach(b=>{if(!['stop-btn','generation-reconcile-footer','generation-task-viewer-open','mima-reading-toggle'].includes(b.id))b.disabled=visible});
    const footerRecovery=qs('generation-reconcile-footer');
    if(footerRecovery){const blocked=!!visible&&!currentGenerationOwner();footerRecovery.classList.toggle('hidden',!blocked);footerRecovery.disabled=!blocked;footerRecovery.textContent=verification?.status==='checking'?'↻ 核对中':r19DraftReadBlocked.has(currentSessionId)?'↻ 免费核对草稿':'↻ 免费核对失败轮';footerRecovery.title='仅核对本机旧任务和剧情，不调用模型';}
    qs('stop-btn').classList.toggle('hidden',!currentGenerationOwner());qs('generation-stop-inline')?.classList.toggle('hidden',!currentGenerationOwner());
    window.MimaNativePolish?.content(qs('stop-btn'));
    // After the send's durable saved_user receipt, the original input was
    // cleared by clearSubmittedDraft. The next draft can be typed while the
    // model streams, but the SEND action stays locked until settlement.
    const input=qs('story-input'),owner=currentGenerationOwner();
    input.disabled=visible&&(!owner||owner.action==='send'&&!owner.userSaved||r19DraftReadBlocked.has(currentSessionId));
    input.placeholder=owner&&owner.userSaved?'可以继续写下一条，等生成完成再发送…':'写下你的动作、语言或剧情……';
    if(!owner)qs('generation-panel')?.removeAttribute('data-mima-receiving');
    if(qs('director-note'))qs('director-note').disabled=r19DraftReadBlocked.has(currentSessionId);
    qs('generation-reconcile')?.classList.toggle('hidden',!visible||!!currentGenerationOwner());
    scheduleRequestTokenEstimate();
}
function generationActionLabel(action){return action==='regenerate'?'正在重新生成':action==='continue'?'正在续写':action==='auto_advance'?'正在推进剧情':'正在生成剧情'}
function syncGenerationMinimizedBadge(percent=0){const badge=qs('generation-minimized-badge'),ring=badge?.querySelector('.generation-minimized-ring'),pct=qs('generation-minimized-percent');if(!badge||!ring||!pct)return;const n=Math.max(2,Math.min(100,Number(percent)||2));badge.style.setProperty('--generation-mini-progress',`${n}%`);ring.style.setProperty('--generation-mini-progress',`${n}%`);pct.textContent=`${Math.round(n)}%`;}
function setGenerationPanelMinimized(next){const panel=qs('generation-panel'),badge=qs('generation-minimized-badge');generationPanelMinimized=!!next;panel?.classList.toggle('minimized',generationPanelMinimized);const minimizable=!!currentGenerationOwner()||!!panel?.classList.contains('error');badge?.classList.toggle('hidden',!generationPanelMinimized||!minimizable);if(!generationPanelMinimized)badge?.classList.add('hidden');}
function toggleGenerationPanelMinimize(force){if(!currentGenerationOwner()&&!qs('generation-panel')?.classList.contains('error')){dismissGenerationPanel();return;}setGenerationPanelMinimized(force===undefined?!generationPanelMinimized:!!force);}
function restoreGenerationPanel(){setGenerationPanelMinimized(false);}
const generationReceivingPhases=new Set(['streaming','receiving','thinking']);
function setGenerationProgress(payload={}){const panel=qs('generation-panel'),bar=qs('generation-progress-bar'),label=qs('generation-label'),pct=qs('generation-percent'),detail=qs('generation-detail');if(!panel)return;cancelGenerationHudDismissal();panel.classList.remove('hidden','error','done');
    panel.toggleAttribute('data-mima-receiving',!!currentGenerationOwner()&&!document.hidden&&generationReceivingPhases.has(payload.phase));
    // Thinking, usage and diagnostics are phase-only updates. They MUST NOT
    // reset an already established transport percentage to the default 2%.
    if(payload.percent!==undefined&&payload.percent!==null&&Number.isFinite(Number(payload.percent))){
      const n=Math.max(2,Math.min(100,Number(payload.percent)));bar.style.width=`${n}%`;pct.textContent=`${Math.round(n)}%`;syncGenerationMinimizedBadge(n);
    }
    if(payload.label)label.textContent=payload.label;if(payload.detail)detail.textContent=payload.detail}
function setGenerationRetryVisible(visible){for(const id of ['generation-retry','generation-retry-current'])qs(id)?.classList.toggle('hidden',!visible);}
function beginGenerationProgress(action){r19FailedHudReadToken++;r19FailedHudIdentity=null;cancelGenerationHudPaint();
 // Old failure recovery controls belong to the PREVIOUS task.  Never expose
 // them as actions for the newly generating turn; the journal remains intact.
 r19HudRecoveryDiagnosticId=null;
 for(const id of ['generation-owner-preview','generation-owner-recover','generation-owner-html-repair','generation-view-draft','generation-copy-draft'])qs(id)?.classList.add('hidden');
 qs('generation-owner-raw-preview')?.remove();qs('generation-hud-recovery-error')?.remove();
 toggleUnknownGenerationActions(false);
 hideFailedStreamControls();qs('generation-recovery-draft')?.classList.add('hidden');qs('generation-copy-failed-stream')?.classList.add('hidden');deferredGenerationProgress=null;currentGenerationAction=action;lastGenerationFailure=null;contextRecoveryReceipt=null;setGenerationRetryVisible(false);setGenerationPanelMinimized(false);qs('generation-capacity-recovery')?.classList.add('hidden');qs('generation-resume-unanswered')?.classList.add('hidden');const panel=qs('generation-panel');panel?.classList.remove('hidden','error','done');setGenerationProgress({percent:4,label:generationActionLabel(action),detail:'正在准备本轮剧情…'})}
function isStoryNearBottom(box,threshold=96){return !box||((box.scrollHeight-box.scrollTop-box.clientHeight)<=threshold)}
function updateStoryFollowButton(){qs('story-follow-stream')?.classList.toggle('hidden',!liveStreamState||liveStreamState.followTail!==false);}
function resumeStoryStreamFollow(){
 if(!liveStreamState)return;
 liveStreamState.followSuspended=false;
 liveStreamState.followTail=true;
 const box=qs('story-chat-box');if(box)window.MimaScrollState.bottom(box,'storyTail');
 updateStoryFollowButton();
}
function bindStoryStreamScroll(){
 r19BindStreamReadingIntent();
 const box=qs('story-chat-box');if(!box||box.dataset.streamFollowBound==='1')return;
 box.dataset.streamFollowBound='1';
 window.MimaScrollState.subscribe(box,sample=>{
  const st=liveStreamState;if(!st)return;
  // An expanded HTML panel or a deliberate history scroll is sticky until the
  // reader explicitly taps "跟随输出". Neither scroll anchoring nor app-initiated
  // scrollTop writes are permission to resume following.
  if(st.followSuspended){updateStoryFollowButton();return;}
  const range=window.MimaScrollState.measure(box,false,sample);
  const nearBottom=range.extent-range.top-range.viewport<=96;
  if(!nearBottom&&performance.now()-r19LastStreamReaderGestureAt<3500){
   st.followSuspended=true;st.followTail=false;
  }else if(nearBottom){st.followTail=true;}
  // A layout-only scroll away from the end is not a new reading gesture;
  // retain the previous follow intent instead of spuriously pausing/resuming.
  updateStoryFollowButton();
 });
}
function newGenerationTraceId(){
    // Durable cross-tab identity. UI clock/counter is not a trace identity.
    const uuid=globalThis.crypto?.randomUUID?.();
    if(uuid)return 'gen_'+uuid;
    const bytes=new Uint8Array(20);
    if(!globalThis.crypto?.getRandomValues)throw new Error('E_DIAGNOSTIC_SECURE_ID_UNAVAILABLE');
    globalThis.crypto.getRandomValues(bytes);
    return 'gen_'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
function persistStoryUiTiming(owner,phase,st=null){
    if(!owner||!MimaDiagnosticJournal?.uiTiming)return;
    const timing={sessionId:owner.sessionId,turnId:String(owner.turnId),traceId:owner.traceId,phase,
      elapsedSinceUiSubmitMs:Math.round((performance.now()-owner.uiStartedAt)*100)/100,
      paintDurationMs:st?.lastPaintDurationMs||0,paintCount:st?.paints||0,chars:st?.displayText?.length||0,
      maxPaintDurationMs:st?.maxPaintDurationMs||0,totalPaintDurationMs:st?.totalPaintDurationMs||0,
      lastVisibility:typeof document!=='undefined'?document.visibilityState:'unknown',
      receivedChars:owner.streamText?.length||0,
      regexParsedChars:st?.regexParsedChars||0,htmlSanitizedChars:st?.htmlSanitizedChars||0,
      htmlCachedChars:st?.htmlCachedChars||0,stableHtmlNodes:st?.safeHtmlStream?.prefixNodes||0,
      fullDomPatches:st?.fullDomPatches||0};
    void MimaDiagnosticJournal.uiTiming(timing).catch(e=>console.error('剧情 UI 时间诊断持久化失败',{sessionId:owner.sessionId,turnId:owner.turnId,phase,error:e}));
}
// Keep unchanged streamed DOM branches stable across paints. Every update still
// runs the FULL Regex + Safe HTML sanitation pipeline before incremental DOM
// reconciliation; no user text, History, event or security path is skipped.
function patchLiveRenderedChildren(oldParent,newParent,startAt=0){
 const incoming=Array.from(newParent.childNodes);
 const sameAttributes=(a,b)=>a.attributes.length===b.attributes.length&&
  Array.from(a.attributes).every(attr=>b.getAttribute(attr.name)===attr.value);
 for(let i=0;i<incoming.length;i++){
  const next=incoming[i],old=oldParent.childNodes[startAt+i];
  if(!old){oldParent.appendChild(next);continue;}
  if(old.isEqualNode(next)){MimaStoryDisplay.transferInlineSource(old,next,true);continue;}
  if(old.nodeType===1&&next.nodeType===1&&old.tagName===next.tagName&&
     old.namespaceURI===next.namespaceURI&&(sameAttributes(old,next)||old.tagName==='DETAILS')){
    MimaStoryDisplay.transferInlineSource(old,next);
    if(old.tagName==='DETAILS'){
      // Keep the reader's expanded state while applying ONLY sanitized attrs
      // from the latest snapshot; never retain stale unsanitized markup.
      const expanded=old.open;
      for(const a of [...old.attributes])if(a.name!=='open'&&!next.hasAttribute(a.name))old.removeAttribute(a.name);
      for(const a of [...next.attributes])if(a.name!=='open'&&old.getAttribute(a.name)!==a.value)old.setAttribute(a.name,a.value);
      old.open=expanded;
    }
    patchLiveRenderedChildren(old,next);
  }else if(old.nodeType===3&&next.nodeType===3){
    if(old.textContent!==next.textContent)old.textContent=next.textContent;
  }else oldParent.replaceChild(next,old);
 }
 while(oldParent.childNodes.length>startAt+incoming.length)oldParent.lastChild.remove();
}
// Fast path is valid only if neither arbitrary display regex nor macro expansion
// can alter earlier text. Re-render only the actively growing paragraph; every
// completed paragraph retains its original sanitized Markdown DOM and CSS.
function patchPlainStreamSuffix(st,raw,token){
 const normalized=raw.includes('\r')?raw.replace(/\r\n?/g,'\n'):raw;
 let cache=st.plainStream;
 if(!cache||cache.token!==token||!normalized.startsWith(cache.previous)){
  st.contentNode.replaceChildren();
  cache={token,previous:'',tailOffset:0,lastNode:null,appendSafe:true,trailing:''};
  st.plainStream=cache;
 }
 const delta=normalized.slice(cache.previous.length);
 if(!delta)return;
 // renderStoryInline() treats the ENTIRE prose paragraph as literal text only
 // when it contains neither * nor backslash. We can append those plain text
 // deltas without reparsing; Markdown-bearing paragraphs must always use the
 // original renderer because even later plain letters can change tokenization.
 // Single newlines remain inside the same DOM paragraph, as in final rendering.
 const pending=(cache.trailing||'')+delta;
 const newParagraph=/\n{2,}/.test(pending);
 const syntaxChange=/[\\*]/.test(delta);
 const liveText=cache.lastNode?.lastChild;
 const canAppend=cache.appendSafe&&!newParagraph&&!syntaxChange&&
  (!cache.lastNode||(cache.lastNode.isConnected&&liveText?.nodeType===Node.TEXT_NODE));
 if(canAppend){
  const hasNode=!!cache.lastNode;
  const incoming=hasNode?pending:pending.trimStart();
  const visible=incoming.trimEnd();
  cache.trailing=incoming.slice(visible.length);
  if(visible){
   if(hasNode)liveText.appendData(visible);
   else{
    const paragraph=document.createElement('div');
    paragraph.className='story-prose story-paragraph';
    paragraph.textContent=visible;
    st.contentNode.appendChild(paragraph);cache.lastNode=paragraph;
   }
  }
  cache.previous=normalized;
  return;
 }
 // A syntax change may reinterpret earlier emphasis, escaped punctuation or
 // literal HTML. Rebuild only the unfinished paragraph through the ORIGINAL
 // Markdown renderer; do not split on single newlines or change final output.
 const tail=normalized.slice(cache.tailOffset),previousStart=cache.tailOffset;
 if(cache.lastNode?.isConnected)cache.lastNode.remove();
 const before=st.contentNode.childElementCount;
 appendProseText(st.contentNode,tail,true);
 const separators=/\n{2,}/g;let separator;
 while((separator=separators.exec(tail)))cache.tailOffset=previousStart+separator.index+separator[0].length;
 const unfinished=normalized.slice(cache.tailOffset);
 cache.lastNode=unfinished.trim()&&st.contentNode.childElementCount>before?st.contentNode.lastElementChild:null;
 const trailingMatch=/\s*$/.exec(unfinished);
 cache.trailing=trailingMatch?trailingMatch[0]:'';
 // A paragraph containing any Markdown marker cannot be extended without
 // re-running the parser: tokenization can change even on ordinary letters.
 cache.appendSafe=!/[\\*]/.test(unfinished);
 cache.previous=normalized;
}
// Conservative Safe HTML stable-root caching. Commit only independently
// balanced top-level roots. For display regex, the native Worker still applies
// EVERY rule to the complete snapshot first; only the *verified transformed*
// prefix can be reused. A later cross-boundary replacement invalidates it.
function r19SafeHtmlStableBoundary(tail){
 if(/<\s*(?:script|template|table|tbody|thead|tfoot|tr|td|th|select|svg|math|iframe|textarea|noscript)\b/i.test(tail))return null;
 const tags=/<!--[\s\S]*?-->|<style\b[^>]*>[\s\S]*?<\/style\s*>|<(\/)?([a-z][a-z0-9-]*)(?:\s+(?:[^\"'<>]|\"[^\"<>]*\"|'[^'<>]*')*)?\s*(\/?)>/gi;
 const rootTags=new Set(['SYSTEM','DIV','SECTION','ARTICLE','ASIDE','DETAILS','P','HEADER','FOOTER','NAV','MIMA-STYLE']);
 const voidTags=new Set(['BR','HR','IMG']);
 const allowed=new Set(['SYSTEM','DIV','SECTION','ARTICLE','ASIDE','DETAILS','SUMMARY','P','HEADER','FOOTER','NAV','SPAN','STRONG','B','EM','I','SMALL','MARK','S','U','SUB','SUP','KBD','BLOCKQUOTE','PRE','CODE','H1','H2','H3','H4','H5','H6','UL','OL','LI','DL','DT','DD','BR','HR','PROGRESS','METER','IMG','MIMA-STYLE']);
 let stack=[],lastEnd=0,lastTagEnd=0,seenRoot=false,tag;
 while((tag=tags.exec(tail))){
   if(!tag[2]){
     const between=tail.slice(lastTagEnd,tag.index);
     if(between.includes('<')||(!stack.length&&between.trim()))return null;
     if(!stack.length){lastEnd=tags.lastIndex;seenRoot=true;}
     lastTagEnd=tags.lastIndex;continue;
   }
   const name=tag[2].toUpperCase();
   if(!allowed.has(name)||(tag[1]&&voidTags.has(name))||(tag[3]&&!voidTags.has(name)))return null;
   if(!tag[1]&&stack.includes('P')&&rootTags.has(name))return null;
   const between=tail.slice(lastTagEnd,tag.index);
   // An unrecognised '<' may be an unfinished tag or malformed markup whose
   // repair by the browser could change preceding nodes. Never cache it.
   if(between.includes('<')||(!stack.length&&between.trim()))return null;
   if(!stack.length&&!tag[1]&&!rootTags.has(name))return null;
   if(tag[1]){
     if(stack.pop()!==name)return null;
   }else if(!voidTags.has(name)&&!tag[3]){
     if(stack.at(-1)==='P'&&rootTags.has(name))return null;
     stack.push(name);
   }
   if(!stack.length){lastEnd=tags.lastIndex;seenRoot=true;}
   lastTagEnd=tags.lastIndex;
 }
 // A trailing partial tag or unfinished element stays in the re-rendered tail;
 // only already closed top-level roots are cached across paints.
 if(!seenRoot)return 0;
 return lastEnd;
}
const r19NativeHosts=new WeakMap();let r19FinalNativeTransfer=null;
function r19PatchNativeProjection(host,projection,token,stats={}){
 let cache=r19NativeHosts.get(host);
 const paper=window.MimaReadingPaper;
 let touched=paper?.active()?new Set():null;
 const remember=node=>{
  if(!touched||!node)return;
  let root=node;
  while(root.parentNode&&root.parentNode!==host)root=root.parentNode;
  if(root.parentNode===host)touched.add(root);
 };
 if(!cache||cache.token!==token||cache.key!==projection.key||projection.units.some(u=>cache.rows.has(u.id)&&cache.rows.get(u.id).parent!==u.parent)){
  paper?.prepare(host);touched=null;
  MimaStoryDisplay.clearHost(host);host.replaceChildren();cache={token,key:projection.key,rows:new Map(),styles:[]};r19NativeHosts.set(host,cache);
 }
 const live=new Set(projection.units.map(u=>u.id));
 for(const [id,row]of cache.rows)if(!live.has(id)){
  if(touched){row.nodes.forEach(remember);paper.prepare(host,touched);}
  for(const node of row.nodes)node.remove();row.start.remove();row.end.remove();cache.rows.delete(id);
 }
 const changed=[];
 for(const unit of projection.units){let row=cache.rows.get(unit.id);if(!row||row.html!==unit.html){const part=MimaStoryDisplay.parseFragment(cleanCorruptText(unit.html));changed.push({unit,row,part});}}
 const updates=new Map(changed.map(c=>[c.unit.id,c.part]));
 const context=MimaStoryDisplay.createContext(projection.units.map(unit=>updates.get(unit.id)||{styles:cache.rows.get(unit.id)?.styles||[],diagnostics:[]}));cache.styles=context.styles;
 MimaStoryDisplay.scopeHost(host,context);
 if(touched&&cache.context?.plan!==context.plan){paper.prepare(host);touched=null;}
 for(const {unit,row:old,part}of changed){
  let row=old;const staged=document.createElement('div');appendStoryDisplayPart(staged,part,storyHtmlScope(host),context,true);
  stats.htmlSanitizedChars=(stats.htmlSanitizedChars||0)+unit.html.length;
  if(!row){const parent=unit.parent?cache.rows.get(unit.parent):null,anchor=parent?.slot||null,container=anchor?.parentNode||host;
   const start=document.createComment('record '+unit.id),end=document.createComment('/record');container.insertBefore(start,anchor);container.insertBefore(end,anchor);
   row={...unit,count:null,start,end,nodes:[]};cache.rows.set(unit.id,row);
  }else{
   if(touched){row.nodes.forEach(remember);paper.prepare(host,touched);}
   for(const node of row.nodes)node.remove();
  }
  row.html=unit.html;row.styles=part.styles;row.nodes=[...staged.childNodes];for(const node of row.nodes)row.end.parentNode.insertBefore(node,row.end);
  if(touched)row.nodes.forEach(remember);
  if(unit.container){const walker=document.createTreeWalker(row.end.parentNode,NodeFilter.SHOW_COMMENT);let n;while(n=walker.nextNode())if(n.nodeValue==='mima-protocol-slot'&&row.nodes.some(root=>root===n||root.contains?.(n))){row.slot=n;break;}if(!row.slot)throw Error('语义栏目插入位置缺失');}
 }
 for(const unit of projection.units)if(unit.count!==null&&unit.count!==undefined){const row=cache.rows.get(unit.id);if(row.count!==unit.count){const summary=row.nodes.flatMap(n=>n.nodeType===1?[...(n.matches('summary')?[n]:[]),...n.querySelectorAll('summary')]:[])[0];if(summary){const textNodes=document.createTreeWalker(summary,NodeFilter.SHOW_TEXT);let textNode;while(textNode=textNodes.nextNode())if(/展开楼内回复/.test(textNode.nodeValue)){textNode.nodeValue=textNode.nodeValue.replace(/展开楼内回复(?: · \d+条)?/,'展开楼内回复 · '+unit.count+'条');break;}}row.count=unit.count;}}
 if(cache.context?.plan!==context.plan)MimaStoryDisplay.refreshInlineNames(host,context);
 cache.context=context;stats.nativeUnits=projection.units.length;stats.nativeCompiledUnits=(stats.nativeCompiledUnits||0)+changed.length;stats.protocolScannedChars=projection.scannedChars;
 if(paper?.active()&&(!touched||touched.size))paper.commit(host,currentSessionId,stats.owner?.generationId||host.parentElement?.dataset.msgId,token,touched);
 return true;
}
function r19PatchSafeHtmlSuffix(st,raw,token){
 const cache=st.safeHtmlStream;
 if(cache&&(cache.token!==token||!raw.startsWith(cache.previous))){
   st.safeHtmlStream=null;return false;
 }
 if(cache&&raw===cache.previous)return true;
 const tail=raw.slice(cache?.committedChars||0),cut=r19SafeHtmlStableBoundary(tail);
 if(cut===null){st.safeHtmlStream=null;return false;}
 const host=st.contentNode,scope=storyHtmlScope(host);
 const options={resources:st.protocolResources};
 const prefix=cut?MimaStoryDisplay.parseFragment(tail.slice(0,cut),options):null;
 const unfinished=cut<tail.length?MimaStoryDisplay.parseFragment(tail.slice(cut),options):null;
 const stable=MimaStoryDisplay.createContext(prefix?[prefix]:[],cache?.styles||[]);
 const context=MimaStoryDisplay.createContext(unfinished?[unfinished]:[],stable.styles);
 // The same authored cascade belongs to the entire message, including DOM
 // already committed before the latest style marker or mutable tail arrived.
 MimaStoryDisplay.scopeHost(host,context);
 if(cache&&cache.context.plan!==context.plan)
   MimaStoryDisplay.refreshInlineNames(host,context);
 const staged=document.createElement('div');
 if(prefix)appendStoryDisplayPart(staged,prefix,scope,context,true);
 const newlyCommittedNodes=staged.childNodes.length;
 if(unfinished)appendStoryDisplayPart(staged,unfinished,scope,context,true);
 if(!cache&&host.hasChildNodes())st.fullDomPatches=(st.fullDomPatches||0)+1;
 const from=cache?.prefixNodes||0,paper=window.MimaReadingPaper,styleChanged=cache?.context.plan!==context.plan;
 if(paper?.active())paper.prepare(host,styleChanged?null:paper.tail(host,from));
 patchLiveRenderedChildren(host,staged,from);
 if(paper?.active())paper.commit(host,st.owner.sessionId,st.owner.generationId,token,styleChanged?null:paper.tail(host,from));
 const committedChars=(cache?.committedChars||0)+cut;
 st.safeHtmlStream={token,previous:raw,committedChars,prefixNodes:(cache?.prefixNodes||0)+newlyCommittedNodes,styles:stable.styles,context};
 st.htmlSanitizedChars=(st.htmlSanitizedChars||0)+tail.length;
 st.htmlCachedChars=(st.htmlCachedChars||0)+(cache?.committedChars||0);
 return true;
}
// Latest-snapshot rendering: decouple SSE arrival from the browser's paint budget.
// A completed generation still goes through the original full renderer unchanged.
async function renderLiveStreamText(){
    const st=liveStreamState;
    if(!st?.contentNode||!ownsVisibleGeneration(st.owner))return;
    // One in-flight sanitized snapshot. Later SSE updates may arrive while a
    // Regex Worker is running; queue the newest snapshot without blocking paint.
    if(st.regexProcessing){st.regexDirty=true;return;}
    st.regexProcessing=true;
    st.regexDirty=false;
    st.protocolResources??=MimaStandalone.protocolDisplayResources(st.owner.sessionId,st.owner.protocolRef);
    const raw=st.displayText||'',token=r19RegexRenderToken(),renderMode=currentSessionData?.renderMode,started=performance.now();
    try{
        const projection=renderMode==='safe_html'?MimaStandalone.nativeDisplayProjection(st.owner.sessionId,raw,{protocolRef:st.owner.protocolRef,protocolOwner:'turn:'+st.owner.sessionId+':'+st.owner.generationId+':'+st.owner.generationAttempt}):null;
        if(projection){
          st.safeHtmlStream=null; // native DOM ownership supersedes any previous ordinary suffix cache
          st.contentNode.className='msg-content tavern-story-content live-stream-content safe-html-content';r19PatchNativeProjection(st.contentNode,projection,token,st);
          st.paints=(st.paints||0)+1;st.lastPaintDurationMs=performance.now()-started;
          st.totalPaintDurationMs=(st.totalPaintDurationMs||0)+st.lastPaintDurationMs;st.maxPaintDurationMs=Math.max(st.maxPaintDurationMs||0,st.lastPaintDurationMs);
          if(st.paints===1)persistStoryUiTiming(st.owner,'ui_first_visible',st);
          const box=qs('story-chat-box');if(box&&st.followTail!==false&&!readingMode)window.MimaScrollState.bottom(box,'storyTail');
          window.MimaNativePolish?.content(box);updateStoryFollowButton();return;
        }
        r19NativeHosts.delete(st.contentNode);
        // HTML needs the complete safe sanitizer; arbitrary display regex and
        // {{user}}/{{char}} can rewrite previous chars. Only ordinary prose is
        // independently composable, so append its stable Markdown paragraphs.
        const isPlainAppend=currentSessionData?.renderMode!=='safe_html'&&
          !MimaStandalone.hasActiveRegexForSession(st.owner.sessionId,'display',st.owner.protocolRef)&&
          !raw.includes('{');
        if(isPlainAppend){
          window.MimaReadingPaper?.release(st.contentNode);
          st.contentNode.className='msg-content tavern-story-content live-stream-content';
          patchPlainStreamSuffix(st,raw,token);
          st.paints=(st.paints||0)+1;
          st.lastPaintDurationMs=Math.round((performance.now()-started)*100)/100;
          st.totalPaintDurationMs=(st.totalPaintDurationMs||0)+st.lastPaintDurationMs;
          st.maxPaintDurationMs=Math.max(st.maxPaintDurationMs||0,st.lastPaintDurationMs);
          if(st.paints===1)persistStoryUiTiming(st.owner,'ui_first_visible',st);
          const box=qs('story-chat-box');if(box&&st.followTail!==false&&!readingMode)window.MimaScrollState.bottom(box,'storyTail');
          window.MimaNativePolish?.content(box);updateStoryFollowButton();return;
        }
        st.plainStream=null;
        const canReuseHtml=renderMode==='safe_html'&&
          !MimaStandalone.hasActiveRegexForSession(st.owner.sessionId,'display',st.owner.protocolRef)&&!raw.includes('{');
        let safeHtmlFastRejected=false;
        if(canReuseHtml){
          st.contentNode.className='msg-content tavern-story-content live-stream-content safe-html-content';
          if(r19PatchSafeHtmlSuffix(st,raw,token)){
            st.paints=(st.paints||0)+1;
            st.lastPaintDurationMs=Math.round((performance.now()-started)*100)/100;
            st.totalPaintDurationMs=(st.totalPaintDurationMs||0)+st.lastPaintDurationMs;
            st.maxPaintDurationMs=Math.max(st.maxPaintDurationMs||0,st.lastPaintDurationMs);
            if(st.paints===1)persistStoryUiTiming(st.owner,'ui_first_visible',st);
            const box=qs('story-chat-box');if(box&&st.followTail!==false&&!readingMode)window.MimaScrollState.bottom(box,'storyTail');
            window.MimaNativePolish?.content(box);updateStoryFollowButton();return;
          }
          safeHtmlFastRejected=true;
        }else if(renderMode!=='safe_html')st.safeHtmlStream=null;
        st.regexController=new AbortController();
        let rendered;
        st.regexParsedChars=(st.regexParsedChars||0)+raw.length;
        try{rendered=await MimaStandalone.applyRegexForSessionAsync(st.owner.sessionId,raw,'display',null,{signal:st.regexController.signal,protocolRef:st.owner.protocolRef,protocolOwner:'turn:'+st.owner.sessionId+':'+st.owner.generationId+':'+st.owner.generationAttempt});}
        catch(e){
          if(liveStreamState===st&&ownsVisibleGeneration(st.owner)&&token===r19RegexRenderToken()&&!st.regexDirty&&st.displayText===raw){
            // The error text replaces the live tree, invalidating cached node
            // offsets; a later valid Worker result must start from a clean tree.
            st.safeHtmlStream=null;st.plainStream=null;
            window.MimaReadingPaper?.release(st.contentNode);
            st.contentNode.textContent=`正则未执行（${e.code||'E_REGEX_WORKER_FAILED'}）：${e.message}。本轮原始流仍保留。`;
          }
          if(st.displayText!==raw||token!==r19RegexRenderToken()||renderMode!==currentSessionData?.renderMode)st.regexDirty=true;
          return;
        }
        if(liveStreamState!==st||!ownsVisibleGeneration(st.owner))return;
        // A new cumulative prefix does not invalidate an older, already
        // sanitized prefix. Paint that safe prefix now instead of throwing
        // away every frame while streaming is faster than Regex processing.
        // Non-prefix replacement, rule changes and mode changes still discard.
        if(token!==r19RegexRenderToken()||renderMode!==currentSessionData?.renderMode||
           (st.displayText!==raw&&!st.displayText.startsWith(raw))){st.regexDirty=true;return;}
        const allowHtml=currentSessionData?.renderMode==='safe_html';
        st.contentNode.className=`msg-content tavern-story-content live-stream-content${allowHtml?' safe-html-content':''}`;
        const perfDomAt=window.MimaPerfDiagnostics?.isRunning()?performance.now():0;
        // The Worker has just evaluated ALL display rules and resolved macros
        // against this complete cumulative snapshot. startsWith(cache.previous)
        // inside r19PatchSafeHtmlSuffix proves that the previously committed
        // output is unchanged *for this snapshot*. If a later capture, anchor,
        // or multiline rule changes it, the helper discards the cache and
        // renders the new complete output. No regex rule is skipped or sliced.
        // The raw snapshot already failed the conservative boundary check.
        // An unchanged Worker result must not scan the same unsafe HTML twice.
        const patchedSuffix=allowHtml&&!(safeHtmlFastRejected&&rendered===raw)&&r19PatchSafeHtmlSuffix(st,rendered,token);
        if(!patchedSuffix){
          st.safeHtmlStream=null;
          st.fullDomPatches=(st.fullDomPatches||0)+1;
          if(allowHtml)st.htmlSanitizedChars=(st.htmlSanitizedChars||0)+rendered.length;
          const staged=document.createElement('div');
          if(allowHtml)appendSafeHtmlWithProse(staged,rendered,true,{host:st.contentNode,resources:st.protocolResources});
          else{MimaStoryDisplay.clearHost(st.contentNode);appendProseText(staged,rendered,true);}
          const paper=window.MimaReadingPaper;
          if(allowHtml)paper?.prepare(st.contentNode);else paper?.release(st.contentNode);
          patchLiveRenderedChildren(st.contentNode,staged);
          if(allowHtml)paper?.commit(st.contentNode,st.owner.sessionId,st.owner.generationId,token);
        }
        if(perfDomAt)window.MimaPerfDiagnostics?.mark('stream_dom_patch',performance.now()-perfDomAt);
        const box=qs('story-chat-box');if(box&&st.followTail!==false&&!readingMode)window.MimaScrollState.bottom(box,'storyTail');
        st.lastPaintDurationMs=Math.round((performance.now()-started)*100)/100;
          st.totalPaintDurationMs=(st.totalPaintDurationMs||0)+st.lastPaintDurationMs;
          st.maxPaintDurationMs=Math.max(st.maxPaintDurationMs||0,st.lastPaintDurationMs);
        st.paints=(st.paints||0)+1;
        if(st.paints===1)persistStoryUiTiming(st.owner,'ui_first_visible',st);
        window.MimaNativePolish?.content(box);updateStoryFollowButton();
        if(st.displayText!==raw)st.regexDirty=true;
    }finally{
        st.regexProcessing=false;
        // Yield to the browser between full-text sanitization passes. Never
        // spin through an unbounded do/while while the SSE transport is active.
        if(st.regexDirty&&liveStreamState===st&&ownsVisibleGeneration(st.owner)&&!isSettingsOpen()&&!st.visualPaused&&!st.renderTimer){
          if(st.targetText!==st.displayText){pumpLiveStream();}
          else st.renderTimer=requestAnimationFrame(()=>{st.renderTimer=null;if(liveStreamState===st&&ownsVisibleGeneration(st.owner)&&!isSettingsOpen()&&!st.visualPaused)void renderLiveStreamText();});
        }
    }
}

// Preserve user-operated HTML panels between streamed snapshots and the final
// canonical renderer. This touches only presentation state, never Story/History.
function r19CaptureStreamView(st,box){
 if(!st?.contentNode?.isConnected||!box)return null;
 const rect=box.getBoundingClientRect(),contentRect=st.contentNode.getBoundingClientRect();
 const inLive=contentRect.bottom>rect.top&&contentRect.top<rect.bottom;
 return {sessionId:currentSessionId,navEpoch:sessionNavigationEpoch,layoutEpoch:readingLayoutEpoch,
  followTail:!readingMode&&st.followTail!==false,
  inLive,contentOffset:inLive?rect.top-contentRect.top:0,
  previousAnchor:!inLive?r19CaptureReadingAnchor(box):null,
  scrollTop:box.scrollTop,
  detailsOpen:Array.from(st.contentNode.querySelectorAll('details')).map(d=>d.open),
  userEpoch:r19StoryUserInteractionEpoch};
}
let r19StoryUserInteractionEpoch=0;
let r19LastStreamReaderGestureAt=-Infinity;
function r19BindStreamReadingIntent(){
 const box=qs('story-chat-box');if(!box||box.dataset.streamReadingIntentBound==='1')return;
 box.dataset.streamReadingIntentBound='1';
 for(const name of ['touchstart','wheel','pointerdown','keydown'])document.addEventListener(name,event=>{
  const scrollKey=name==='keydown'&&['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key);
  if(!box.contains(event.target)&&!(r19ReadingRestore?.node&&(event.target.closest?.('.mima-history-nav')||
      scrollKey&&!r19ReaderInteractiveTarget(event.target))))return;
  r19StoryUserInteractionEpoch++;
  r19EndReadingRestore();
  // Only scrolling-related keyboard input counts as reading intent. All
  // interactions still invalidate stale final-scroll callbacks as before.
  if(name!=='keydown'||scrollKey)r19LastStreamReaderGestureAt=performance.now();
 },{passive:name!=='keydown',capture:true});
}
function r19FinishStreamViewport(box,view,finalContent){
 if(!box||!view||!finalContent?.isConnected||currentSessionId!==view.sessionId||
    sessionNavigationEpoch!==view.navEpoch||readingLayoutEpoch!==view.layoutEpoch||
    r19StoryUserInteractionEpoch!==view.userEpoch)return;
 // Expanded Safe HTML remains expanded when the stream node is replaced.
 finalContent.querySelectorAll('details').forEach((d,i)=>{
  if(i<view.detailsOpen.length)d.open=view.detailsOpen[i];
 });
 if(view.followTail){window.MimaScrollState.bottom(box,'storyTail');return;}
 if(view.inLive){
  // Offset relative to the SAME generated body, not a stale document scrollTop.
  const rect=box.getBoundingClientRect();
  MimaHistoryNavigator.scrollByVisual(box,finalContent.getBoundingClientRect().top-rect.top+view.contentOffset);
 }else if(view.previousAnchor?.id){
  const target=r19ReaderMessage(box,view.previousAnchor.id);
  if(target)MimaHistoryNavigator.scrollByVisual(box,target.getBoundingClientRect().top-box.getBoundingClientRect().top-view.previousAnchor.offset);
  else window.MimaScrollState.writeTop(box,view.scrollTop,'streamRestore');
 }else window.MimaScrollState.writeTop(box,view.scrollTop,'streamRestore');
}
function ensureLiveStreamBubble(owner=currentGenerationOwner()){
    if(!ownsVisibleGeneration(owner))return null;
    if(liveStreamState?.owner===owner&&liveStreamState.node?.isConnected)return liveStreamState;
    clearLiveStream();const box=qs('story-chat-box');if(!box)return null;
    const div=document.createElement('article');div.className='message assistant-msg live-stream-message';
    const header=document.createElement('div');header.className='msg-header';header.textContent=`${currentChar()?.name||'角色'} · 流式生成中`;
    const content=document.createElement('div');content.className='msg-content tavern-story-content live-stream-content';
    // Opening a live HTML disclosure is a reading action, not consent to
    // jump to the newest token. Resume following only on an explicit action.
    content.addEventListener('click',event=>{
      if(event.target.closest?.('summary')&&liveStreamState?.owner===owner){
        liveStreamState.followSuspended=true;liveStreamState.followTail=false;updateStoryFollowButton();
      }
    },true);
    div.append(header,content);box.appendChild(div);window.MimaNativePolish?.content(box);
    liveStreamState={owner,node:div,contentNode:content,targetText:'',displayText:'',timer:null,followTail:isStoryNearBottom(box),followSuspended:false,lastPaintAt:0,paints:0};
    updateStoryFollowButton();return liveStreamState;
}
function pumpLiveStream(){
    const st=liveStreamState;if(!st||st.timer||st.waitTimer)return;
    // The transport and IDB draft ledger never wait for this paint budget.
    // Full Safe HTML/regex snapshots are coalesced; ordinary paragraphs use
    // the incremental renderer in renderLiveStreamText.
    st.timer=requestAnimationFrame(function drawFrame(now){
        st.timer=null;
        if(liveStreamState!==st||!ownsVisibleGeneration(st.owner)||isSettingsOpen()||st.visualPaused)return;
        if(st.targetText===st.displayText)return;
        const expensive=currentSessionData?.renderMode==='safe_html'||MimaStandalone.hasActiveRegexForSession(st.owner.sessionId,'display',st.owner.protocolRef);
        const minPaintInterval=expensive?Math.min(1250,250+Math.floor(st.targetText.length/3500)*85):Math.min(160,60+Math.floor(st.targetText.length/10000)*15);
        const adaptive=expensive?Math.min(1250,Math.max(minPaintInterval,Math.ceil((st.lastPaintDurationMs||0)*4))):minPaintInterval;
        const remaining=adaptive-(now-st.lastPaintAt);
        if(remaining>0){st.waitTimer=setTimeout(()=>{st.waitTimer=null;if(liveStreamState===st)pumpLiveStream()},remaining);return;}
        if(MimaStandalone.classifyStoryReply?.(st.targetText)?.blocked===true){
          st.displayText=st.targetText;st.lastPaintAt=now;
          window.MimaReadingPaper?.release(st.contentNode);
          st.contentNode.replaceChildren();st.contentNode.textContent='收到服务商拒绝类回复，原文暂存等待核验，不会写入正式剧情。';
          st.plainStream=null;return;
        }
        st.displayText=st.targetText;st.lastPaintAt=now;
        void renderLiveStreamText();
        if(st.targetText!==st.displayText)pumpLiveStream();
    });
}
let r19HudFrame=0,r19HudPayload=null,generationHudDismissal=null;
function cancelGenerationHudDismissal(){
 if(!generationHudDismissal)return;
 clearTimeout(generationHudDismissal.timer);
 generationHudDismissal=null;
}
function cancelGenerationHudPaint(){
 if(r19HudFrame)cancelAnimationFrame(r19HudFrame);
 r19HudFrame=0;r19HudPayload=null;
}
function scheduleGenerationHudPaint(owner,payload){
 // Only small UI metadata is retained; streamText and Thinking stay in the
 // independent owner/live-bubble path and are never copied into HUD state.
 r19HudPayload={owner,payload};
 if(r19HudFrame)return;
 r19HudFrame=requestAnimationFrame(()=>{
   r19HudFrame=0;
   const next=r19HudPayload;r19HudPayload=null;
   if(next&&ownsVisibleGeneration(next.owner)&&!isSettingsOpen())setGenerationProgress(next.payload);
 });
}
function liveProtocolSource(owner){
 const base=owner.continuationPrefix,visible=owner.streamText||'';
 if(!base)return visible;
 if(base.startsWith(visible))return base;
 if(visible.startsWith(base)||visible.trimStart().startsWith(owner.continuationOpen))return visible;
 return MimaStandalone.continuationSource(base,visible);
}
function handleGenerationProgress(payload,owner=currentGenerationOwner()){
    if(!owner||generationOwners.get(owner.sessionId)!==owner)return;
    const hudPayload={phase:payload?.phase,percent:payload?.percent,label:payload?.label,detail:payload?.detail};
    owner.lastProgress=hudPayload;
    if(payload?.generationId&&Number.isFinite(Number(payload.attempt))){
        owner.generationId=payload.generationId;owner.generationAttempt=Number(payload.attempt);
    }
    if(payload?.phase==='generation_prepared'){
        owner.protocolRef=payload.protocolRef;owner.continuationPrefix=payload.continuationPrefix;owner.continuationOpen=payload.continuationOpen;
    }
    if(payload?.phase==='saved_user'){
        if(payload.sessionId!==owner.sessionId||payload.traceId!==owner.traceId||typeof payload.messageId!=='string'||!payload.messageId||!Number.isSafeInteger(payload.recordRevision)||payload.recordRevision<1){console.warn('忽略未绑定正确剧情/请求的消息保存回执');return;}
        owner.userSaved=true;owner.userMessageId=payload.messageId;clearSubmittedDraft(owner);
        if(ownsVisibleGeneration(owner))toggleUIState(true);
        if(!owner.acceptedNotified){owner.acceptedNotified=true;try{owner.onAccepted?.({accepted:true,status:'accepted',sessionId:owner.sessionId,messageId:owner.userMessageId,generationId:owner.generationId});}catch(e){console.error('游玩工具发送回执显示失败',e);}}
    }
    if(payload?.thinkingText!==undefined)owner.thinkingProgress=String(payload.thinkingText||'');
    let blocked=false;
    if(payload?.streamText!==undefined){
        // Full cumulative refusal/HTML scans are paid once per visual snapshot,
        // not for every tiny SSE delta. Raw incoming text stays in the ledger.
        owner.streamText=String(payload.streamText||'');
    }
    if(!ownsVisibleGeneration(owner))return;
    if(isSettingsOpen())deferredGenerationProgress={owner,payload:hudPayload};else scheduleGenerationHudPaint(owner,hudPayload);
    if((payload?.streamText!==undefined&&!blocked)||payload?.thinkingText!==undefined){
        const st=ensureLiveStreamBubble(owner);
        if(st&&MimaStandalone.getApiConfig()?.showThinking!==false&&payload?.thinkingText!==undefined){
          if(!st.thinkingNode){st.thinkingNode=document.createElement('details');st.thinkingNode.className='mima-thinking-panel';const head=document.createElement('summary');head.textContent='🧠 模型 Thinking（接收中）';const body=document.createElement('div');body.className='mima-thinking-body';st.thinkingNode.append(head,body);st.node.insertBefore(st.thinkingNode,st.contentNode);}
          st.thinkingNode.lastElementChild.textContent=owner.thinkingProgress;}
        if(st&&payload?.streamText!==undefined&&!blocked){
          st.targetText=liveProtocolSource(owner);st.visualPaused=isSettingsOpen();
          // Render the first visible body delta immediately: otherwise a fast
          // completing response can clear the placeholder before the first RAF.
          if(!st.visualPaused&&!st.regexProcessing&&st.paints===0&&st.targetText&&st.targetText.length<=8000&&
             MimaStandalone.classifyStoryReply?.(st.targetText)?.blocked!==true){
            st.displayText=st.targetText;st.lastPaintAt=performance.now();void renderLiveStreamText();
          }else pumpLiveStream();
        }
    }
}
function clearLiveStream(){
    liveStreamState?.regexController?.abort();
    if(liveStreamState?.timer)cancelAnimationFrame(liveStreamState.timer);
    if(liveStreamState?.waitTimer)clearTimeout(liveStreamState.waitTimer);
    if(liveStreamState?.renderTimer)cancelAnimationFrame(liveStreamState.renderTimer);
    if(liveStreamState?.paints)persistStoryUiTiming(liveStreamState.owner,'ui_last_visible',liveStreamState);
    window.MimaReadingPaper?.release(liveStreamState?.contentNode);
    if(liveStreamState?.node?.isConnected){
      const port=liveStreamState.node.parentElement;liveStreamState.node.remove();window.MimaNativePolish?.content(port);
    }
    liveStreamState=null;updateStoryFollowButton();
}
function finishGenerationProgress(owner,stopped=false){
    const sessionId=owner.sessionId,nav=sessionNavigationEpoch;
    if(currentSessionId!==sessionId||currentGenerationOwner())return;
    cancelGenerationHudPaint();
    deferredGenerationProgress=null;lastGenerationFailure=null;currentGenerationAction=null;
    setGenerationRetryVisible(false);
    setGenerationProgress(stopped?{percent:100,label:'已停止生成',detail:'已保存的主人消息仍在剧情中。'}:
      {percent:100,label:'生成完成',detail:'剧情已保存到本机。'});
    const panel=qs('generation-panel');panel?.classList.toggle('done',!stopped);
    setGenerationPanelMinimized(false);
    // This receipt belongs to one paint of the completed/stopped turn, even
    // if the same Session has another owner by the time the timer is queued.
    const dismissal={timer:setTimeout(()=>{
      if(generationHudDismissal!==dismissal)return;
      generationHudDismissal=null;
      if(currentSessionId===sessionId&&sessionNavigationEpoch===nav&&!currentGenerationOwner()&&panel&&
         !panel.classList.contains('error')&&panel.classList.contains('done')===!stopped)dismissGenerationPanel();
    },stopped?900:650)};
    generationHudDismissal=dismissal;
}
function showGenerationError(err,action=currentGenerationAction,fromRestore=false,receivedText='',generationHint=null){
    cancelGenerationHudPaint();cancelGenerationHudDismissal();r19FailedHudReadToken++;
    // Read-only HUD eligibility uses the exact owning attempt and keyed
    // generation receipt; it does not clone the entire canonical state.
    const savedPending=currentSessionData?.pendingGeneration;
    const hint=generationHint?.sessionId===currentSessionId?generationHint:
      (fromRestore&&savedPending?.status==='failed'?{sessionId:currentSessionId,generationId:savedPending.id,attempt:savedPending.attempt,action:savedPending.action}:null);
    r19FailedHudIdentity=hint?.generationId&&Number.isSafeInteger(Number(hint.attempt))&&Number(hint.attempt)>0?
      {sessionId:currentSessionId,generationId:hint.generationId,attempt:Number(hint.attempt),action:hint.action||action}:null;
    deferredGenerationProgress=null;
    setGenerationPanelMinimized(false);
    const info=describeApiError(err),panel=qs('generation-panel'),bar=qs('generation-progress-bar'),label=qs('generation-label'),pct=qs('generation-percent'),detail=qs('generation-detail'),retry=qs('generation-retry');
    if(!panel)return;
    lastGenerationFailure={...info,action};
    if(!fromRestore&&currentSessionId)generationFailures.set(currentSessionId,lastGenerationFailure);
    panel.classList.remove('hidden','done');panel.classList.add('error');panel.removeAttribute('data-mima-receiving');bar.style.width='100%';
    pct.textContent=info.status?`HTTP（状态码） ${info.status}`:'ERROR（错误）';label.textContent=`生成失败 · ${info.code}`;
    qs('generation-hud-recovery-error')?.remove();
    detail.textContent=`${info.message}\n可能原因：${info.hint}`;
    const addLazyEvidence=(summary,source,openInitially=false)=>{
      if(!source)return;
      const disclosure=document.createElement('details'),caption=document.createElement('summary');
      caption.textContent=summary;disclosure.appendChild(caption);
      let pre=null;
      disclosure.addEventListener('toggle',()=>{
        if(disclosure.open){
          if(!pre){pre=document.createElement('pre');pre.className='generation-error-diagnostic';
            pre.style.maxHeight='32vh';pre.style.overflow='auto';pre.style.whiteSpace='pre-wrap';pre.style.overflowWrap='anywhere';
            pre.textContent=source;disclosure.appendChild(pre);}
        }else if(pre){pre.remove();pre=null;}
      });
      detail.appendChild(disclosure);
      if(openInitially)disclosure.open=true;
    };
    addLazyEvidence('展开完整错误诊断（不影响关闭和重试）',info.details);
    addLazyEvidence('⚠ 查看本轮已接收但未正式保存的正文（可复制）',receivedText);
    if(info.partialDraft&&(!receivedText||!receivedText.startsWith(info.partialDraft)))
      addLazyEvidence('查看本轮未完成片段（仅诊断，未写入剧情或记忆）',info.partialDraft);
    const retryable=info.code==='E_API_NETWORK_CORS'||info.code==='E_STREAM_INTERRUPTED'||[408,409,429,502,503,504].includes(info.status)||info.status>=500;
    setGenerationRetryVisible(retryable);
    const recover=qs('generation-capacity-recovery'),status=qs('generation-capacity-status'),input=qs('generation-context-tokens');
    const capacityBlocked=['E_CONTEXT_WINDOW_REQUIRED','E_CONTEXT_BUDGET_CONFIG','E_CONTEXT_RECENT_MINIMUM','E_CONTEXT_MEMORY_COVERAGE','E_CONTEXT_BUDGET'].includes(info.code);
    recover?.classList.toggle('hidden',!capacityBlocked);
    if(status)status.textContent=info.code==='E_CONTEXT_WINDOW_REQUIRED'
      ?'当前保存的模型上下文窗口为 0／未知；其他裁剪与 Max Tokens 设置不会替代它。已暂停且没有发出模型请求。'
      :info.code==='E_CONTEXT_MEMORY_COVERAGE'?'当前输入超过预算，需要先整理有来源的旧剧情。'
      :'模型容量或受保护的最近轮数不满足本轮预算；可核实服务商窗口后免费重新预检。';
    if(input)input.value=Number(MimaStandalone.getApiConfig()?.contextWindowTokens)>=4096?String(MimaStandalone.getApiConfig().contextWindowTokens):'';
    qs('generation-resume-unanswered')?.classList.add('hidden');
    contextRecoveryReceipt=null;
    void refreshFailedGenerationRecovery();
}
let r19HudRecoveryDiagnosticId=null;
let r19FailedHudIdentity=null;
let r19FailedHudReadToken=0;
async function refreshFailedGenerationRecovery(){
 const token=++r19FailedHudReadToken;
 const preview=qs('generation-owner-preview'),recover=qs('generation-owner-recover'),repair=qs('generation-owner-html-repair');
 if(!preview||!recover)return;
 r19HudRecoveryDiagnosticId=null;hideFailedStreamControls();
 // The previous successful recovery hides the button while it is disabled.
 // Always clear that transient state before evaluating the next failed turn.
 // The optional raw-preview button has the same stale-disabled risk after
 // a switched session interrupts its asynchronous read.
 recover.disabled=false;recover.textContent='♻ 直接手动恢复（免费）';
 preview.disabled=false;preview.textContent='查看原文（可选）';
 preview.classList.add('hidden');recover.classList.add('hidden');repair?.classList.add('hidden');
 const sessionId=currentSessionId,nav=sessionNavigationEpoch,panel=qs('generation-panel'),identity=r19FailedHudIdentity;
 if(!sessionId||!identity||identity.sessionId!==sessionId||!panel?.classList.contains('error')||panel.classList.contains('hidden'))return;
 const valid=()=>token===r19FailedHudReadToken&&currentSessionId===sessionId&&
   nav===sessionNavigationEpoch&&panel===qs('generation-panel')&&panel.classList.contains('error')&&!panel.classList.contains('hidden');
 try{
   // A tiny keyed receipt is sufficient to show read-only recovery actions.
   // Actual view/restore still checks canonical generation, owner, attempt and
   // History revision in its original authoritative transaction. Do not
   // touch History/Memory/other sessions merely to open an error panel.
   const currentPending=currentSessionData?.pendingGeneration;
   if(currentPending?.status==='prepared'&&currentPending.id!==identity.generationId)return;
   const receipt=await MimaLocalStore.generationStatus(identity);
   if(!valid()||receipt?.stage==='CANONICAL_COMMITTED')return;
   if(receipt?.fragmentCount>0&&receipt.persistedChars>0){
     r19FailedStreamIdentity=identity;
     qs('generation-view-failed-stream')?.classList.remove('hidden');
   }
   // Use a cursor on the existing diagnostics session index. Do not invoke
   // list() (which prunes and scans huge saved Prompt/candidate records) or
   // candidatePreview() (which assembles full text) on popup appearance.
   const record=await MimaDiagnosticJournal.findFailedGeneration(identity);
   if(!valid()||!record)return;
   r19HudRecoveryDiagnosticId=record.id;
   // Metadata-only lookup established the original failed attempt. Expose the
   // action now; the click handler does the authoritative full-text, identity,
   // partial-capture and History checks before offering confirmation.
   const recovering=diagnosticRecoveryBusy.has(record.id);
   recover.disabled=recovering;
   recover.textContent=recovering?'正在恢复…':'♻ 直接手动恢复（免费）';
   recover.title='直接恢复本轮实际留存的文字，点击后自动验证原任务和正文；不会请求模型，片段须确认';
   recover.classList.remove('hidden');
   preview.textContent='查看原文（可选）';preview.classList.remove('hidden');
 }catch(e){
   if(valid()){
     let note=qs('generation-hud-recovery-error');
     if(!note){note=document.createElement('div');note.id='generation-hud-recovery-error';note.className='generation-detail';panel.appendChild(note);}
     note.textContent='本机恢复记录核验失败：'+String(e.message||e).slice(0,180)+'。原始记录未被清理，可从诊断中心重新核对。';
     console.error('生成失败 HUD 记录核验失败（未清理数据）',{sessionId,error:e});
   }
 }
}
async function previewFailedGenerationRaw(){
 const id=r19HudRecoveryDiagnosticId,identity=r19FailedHudIdentity,token=r19FailedHudReadToken;
 if(!id||!identity)return toast('当前没有对应的失败正文记录');
 const sessionId=currentSessionId,nav=sessionNavigationEpoch,button=qs('generation-owner-preview');
 const valid=()=>currentSessionId===sessionId&&sessionNavigationEpoch===nav&&
   token===r19FailedHudReadToken&&r19HudRecoveryDiagnosticId===id&&
   r19FailedHudIdentity===identity&&qs('generation-panel')?.classList.contains('error');
 if(button){button.disabled=true;button.textContent='正在核对本机原文…';}
 try{
   const candidate=await MimaDiagnosticJournal.candidatePreview(id);
   if(!valid())return;
   if(!candidate.raw?.trim())throw Error('本机没有可核实的已收到正文；原记录仍保留');
   const panel=qs('generation-detail');
   let details=qs('generation-owner-raw-preview');if(details)details.remove();
   details=document.createElement('details');details.id='generation-owner-raw-preview';details.open=true;
   const sum=document.createElement('summary');sum.textContent=(candidate.complete?'完整留存正文':'现存正文片段 · 后半段可能缺失')+' · 纯文本展示（非执行 HTML）';
   const pre=document.createElement('pre');pre.className='generation-error-diagnostic';pre.style.maxHeight='35vh';pre.style.overflow='auto';pre.textContent=candidate.raw;
   details.append(sum,pre);panel.append(details);
   const recover=qs('generation-owner-recover'),repair=qs('generation-owner-html-repair');
   if(recover){recover.textContent=candidate.complete?'手动恢复正文':'恢复现存片段（需确认）';recover.classList.remove('hidden');}
   if(candidate.complete&&identity.action&&!identity.action.startsWith('compat_'))repair?.classList.remove('hidden');
 }catch(e){if(valid()){toast('本机正文核验失败：'+e.message);console.error('生成原文按需核验失败，未删除任何数据',{sessionId,diagnosticId:id,error:e});}}
 finally{if(valid()&&button){button.disabled=false;button.textContent='查看原文（可选）';}}
}
async function recoverFailedGenerationRaw(){
 const id=r19HudRecoveryDiagnosticId,owner=r19FailedHudIdentity,nav=sessionNavigationEpoch;
 if(!id||!owner||currentSessionId!==owner.sessionId)return toast('原失败任务未核验，请先查看诊断日志');
 if(diagnosticRecoveryBusy.has(id))return;
 const button=qs('generation-owner-recover');
 if(button){button.disabled=true;button.textContent='正在核验并恢复…';}
 try{
   const restored=await recoverDiagnosticReply(id,{...owner,navigationEpoch:nav,owner});
   if(restored){
     // A newer failed task can take over the HUD while the recovery commits.
     // Only dismiss the exact HUD that initiated this operation.
     if(currentSessionId===owner.sessionId&&sessionNavigationEpoch===nav&&
       r19HudRecoveryDiagnosticId===id&&r19FailedHudIdentity===owner){
       if(button)button.disabled=false;
       r19FailedHudReadToken++;r19FailedHudIdentity=null;r19HudRecoveryDiagnosticId=null;hideFailedStreamControls();
       for(const name of ['generation-owner-preview','generation-owner-recover','generation-owner-html-repair'])qs(name)?.classList.add('hidden');
     }
     return;
   }
 }finally{
   // Cancellation/error leaves the local bytes untouched; restore a usable
   // button only when the same popup is still current.
   if(button&&r19HudRecoveryDiagnosticId===id&&r19FailedHudIdentity===owner){
     button.disabled=false;button.textContent='♻ 直接手动恢复（免费）';
   }
 }
 if(r19HudRecoveryDiagnosticId===id&&r19FailedHudIdentity===owner)await refreshFailedGenerationRecovery();
}
async function repairFailedGenerationHtml(){const id=r19HudRecoveryDiagnosticId;if(!id)return toast('没有可修复的已核验原文');try{const record=await MimaDiagnosticJournal.recoveryCandidate(id);await reviewRejectedDiagnosticHtml(record);}catch(e){toast('免费 HTML 补全不可用：'+e.message);}}
function currentRecoverySnapshot(){const session=MimaStandalone.getState()?.sessions?.find(s=>s.id===currentSessionId);return session?{
    sessionId:session.id,recordRevision:session.recordRevision,lastId:session.messages?.at(-1)?.id||'',
    sourceFingerprint:MimaStandalone.memorySourceFingerprint(session.messages||[],session.messages?.length||0)}:null;}
async function saveGenerationContextAndPreview(){
    const status=qs('generation-capacity-status'),input=qs('generation-context-tokens'),resume=qs('generation-resume-unanswered');
    if(resume)resume.classList.add('hidden');contextRecoveryReceipt=null;
    const raw=String(input?.value||'').trim(),n=Number(raw);
    if(!raw||!Number.isSafeInteger(n)||n<4096||n>100000000){if(status)status.textContent='请填写服务商确认的上下文总窗口，整数 4096～100000000 Tokens。未修改设置、未发送请求。';return false;}
    const sessionId=currentSessionId,action=lastGenerationFailure?.action;
    if(!sessionId||currentGenerationOwner()){if(status)status.textContent='当前会话正在生成或已切换，不能重新规划。';return false;}
    try{
        const original=MimaStandalone.getApiConfig();
        MimaStandalone.saveApiConfig({...original,contextWindowTokens:n,capacityExplicit:true});
        if(Number(MimaStandalone.getApiConfig()?.contextWindowTokens)!==n)throw new Error('E_CONTEXT_WINDOW_WRITE_VERIFY');
        if(status)status.textContent='窗口设置已单独保存到本浏览器。正在进行零 API 的完整 Prompt 容量预检…';
        const preview=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/prompt-preview`,'POST',{draft:'',directorNote:qs('director-note')?.value||''});
        if(sessionId!==currentSessionId)return false;
        if(!preview.success){const i=describeApiError(preview);if(status)status.textContent=`保存成功，但免费预检仍暂停：${i.code} · ${i.message}。
${i.hint||'请检查记忆来源或窗口设置。'}`;return false;}
        const inspector=preview.data||{},snap=currentRecoverySnapshot();
        if(!snap){if(status)status.textContent='当前会话读取失败。不会自动发送。';return false;}
        const canResume=(action==='send'&&snap.lastId&&MimaStandalone.getState().sessions.find(s=>s.id===sessionId)?.messages?.at(-1)?.role==='user')||action==='continue';
        contextRecoveryReceipt={...snap,contextWindowTokens:n,action,model:original.model};
        const omitted=inspector.temporarilyOmittedCount||0;
        if(status)status.textContent=`免费预检通过：预计输入 ${Number(inspector.estimatedInputTokens||0).toLocaleString()} Tokens；仅本轮请求移出 ${omitted} 条旧消息，本地 History 未动。${canResume?'可手动恢复未完成轮。':'请使用正常的续写／重说按钮重新操作。'}预检不是服务商实际分词保证。`;
        // A previous preflight error is historical. Do not keep its heading
        // looking like the result of this successful zero-API preview.
        if(qs('generation-panel')?.classList.contains('error')){
          const label=qs('generation-label'),pct=qs('generation-percent');
          if(label)label.textContent='✓ 上下文预检通过 · 尚未请求模型';
          if(pct)pct.textContent='READY';
        }
        if(canResume)resume?.classList.remove('hidden');
        return true;
    }catch(e){const i=describeApiError(e);if(status)status.textContent=`保存或预检未完成：${i.code} · ${i.message}`;return false;}
}
function resumeGenerationAfterCapacityPreview(){
    const receipt=contextRecoveryReceipt,now=currentRecoverySnapshot(),cfg=MimaStandalone.getApiConfig();
    if(!receipt||!now||currentGenerationOwner()||receipt.sessionId!==currentSessionId||receipt.sourceFingerprint!==now.sourceFingerprint||receipt.recordRevision!==now.recordRevision||receipt.lastId!==now.lastId||Number(cfg.contextWindowTokens)!==receipt.contextWindowTokens||cfg.model!==receipt.model){
      const status=qs('generation-capacity-status');if(status)status.textContent='原会话、模型或剧情在预检后发生了变化，请再次免费预检；没有发送模型请求。';contextRecoveryReceipt=null;qs('generation-resume-unanswered')?.classList.add('hidden');return false;
    }
    contextRecoveryReceipt=null;qs('generation-resume-unanswered')?.classList.add('hidden');
    if(receipt.action==='send')return triggerChat('','regenerate',{regenerationContext:'current'});
    if(receipt.action==='continue')return continueMsg();
    return false;
}
function retryFailedGeneration(parameters='original'){
    if(currentGenerationOwner())return toast('当前剧情正在生成中。');
    if(generationReconcileStates.get(currentSessionId)?.status)return toast('请先核对失败轮的剧情版本，再尝试恢复。');
    const failure=generationFailures.get(currentSessionId);
    if(!failure)return toast('当前剧情没有可重试的失败请求。');
    setGenerationRetryVisible(false);
    return triggerChat('','retry',{retryParameters:parameters==='current'?'current':'original'});
}
function dismissGenerationPanel(){cancelGenerationHudDismissal();r19FailedHudReadToken++;r19FailedHudIdentity=null;qs('generation-panel')?.classList.add('hidden');qs('generation-minimized-badge')?.classList.add('hidden');generationPanelMinimized=false;}
// Read from canonical IndexedDB, never the possibly stale UI/standalone in-memory cache.
// Failed reads are a DEGRADED state: do not infer an empty transcript or send a model request.
async function reconcileCanonicalGenerationSession(sessionId){
    const previous=generationReconcileStates.get(sessionId);
    if(previous?.status==='checking'&&previous.promise)return previous.promise;
    const state={status:'checking',sessionId};
    generationReconcileStates.set(sessionId,state);
    toggleUIState(true);
    const navEpoch=sessionNavigationEpoch;
    const run=(async()=>{
        try{
            const result=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/canonical-view`);
            if(!result.success||result.data?.id!==sessionId||!Array.isArray(result.data.messages)||!Number.isFinite(Number(result.data.recordRevision))){
                const problem=new Error(result.msg||'未能核对最新剧情；原始历史和失败轮均保持不变');
                problem.code=result.code||'E_STORY_CANONICAL_VIEW_UNVERIFIED';throw problem;
            }
            if(generationReconcileStates.get(sessionId)!==state)return null;
            if(currentSessionId===sessionId&&sessionNavigationEpoch===navEpoch){
                const box=qs('story-chat-box'),top=box?.scrollTop;
                currentSessionData=result.data;
                refreshChatBox({scrollTop:top??0,scrollToBottom:false});refreshHeader();updateGenerationTaskViewerShortcut();
            }
            generationReconcileStates.delete(sessionId);
            qs('generation-reconcile')?.classList.add('hidden');
            toggleUIState(false);
            return result.data;
        }catch(error){
            console.error('剧情失败轮 canonical 读取未验证，禁止使用旧 UI 目标重说',{sessionId,stage:'canonical_reconciliation',error});
            if(generationReconcileStates.get(sessionId)===state){
                generationReconcileStates.set(sessionId,{status:'degraded',sessionId,code:error.code||'E_STORY_CANONICAL_VIEW_UNVERIFIED',message:error.message});
                if(currentSessionId===sessionId){
                    cancelGenerationHudDismissal();
                    const panel=qs('generation-panel'),label=qs('generation-label'),detail=qs('generation-detail');
                    panel?.classList.remove('hidden','done');panel?.classList.add('error');
                    if(label)label.textContent='剧情版本尚未核对 · 已暂停重说';
                    if(detail)detail.textContent=`${error.message}\n旧剧情和玩家输入没有删除。点击「重新核对剧情」后再重说，无需刷新页面，也不会自动调用模型。`;
                    qs('generation-reconcile')?.classList.remove('hidden');
                }
                toggleUIState(false);
            }
            return null;
        }
    })();
    state.promise=run;
    return run;
}
async function retryGenerationReconciliation(){
    const id=currentSessionId;
    if(!id||generationOwners.has(id))return;
    const result=await reconcileCanonicalGenerationSession(id);
    if(result&&currentSessionId===id){
        if(result.pendingGeneration?.status==='prepared'){
            // Canonical messages can be readable while a request remains UNKNOWN.
            // A successful read must never tell the user regeneration is available.
            updateGenerationTaskViewerShortcut(result);
            toast('上轮任务仍未确认；可点「上轮状态」查看记录。新生成会单独结算旧任务。');
            return;
        }
        if(result.pendingGeneration?.status==='failed'){
            restoreGenerationView();
            toast('原轮已失败结算；可以重新点击重说或查看已保存原文');
        }else{
            generationFailures.delete(id);dismissGenerationPanel();
            toggleUIState(false);
            toast('剧情已核对，可以继续生成；没有调用模型');
        }
    }
}
async function triggerChat(text,actionType='send',generationOptions={}){
    const targetSessionId=currentSessionId;
    const blocked=reason=>{toast(reason);return {accepted:false,status:'blocked',sessionId:targetSessionId,reason};};
    let receipt={accepted:false,status:'failed',sessionId:targetSessionId,reason:'发送尚未确认，请核对当前剧情状态，勿重复提交。'};
    if(generationOptions.expectedSessionId&&generationOptions.expectedSessionId!==targetSessionId)return blocked('剧情已切换，未发送到其他剧情');
    if(!targetSessionId)return blocked('请先创建一个剧情。');
    if(generationOwners.has(targetSessionId))return blocked('当前剧情仍在生成，请先停止或等待本轮完成。');
    // The viewer is READ-ONLY. Starting a new turn is the explicit action that
    // retires a previous page's orphaned transaction, without an unlock wizard.
    // A verified live owner in another tab is left alone.
    if(currentSessionData?.pendingGeneration?.status==='prepared'){
        const released=await retireOrphanedGenerationForNewTurn(targetSessionId);
        if(!released||currentSessionId!==targetSessionId)return blocked('上轮状态尚未结算，或剧情已切换；本次未发送');
    }
    const verification=generationReconcileStates.get(targetSessionId);
    if(verification?.status==='checking')return blocked('正在核对剧情，请勿重复提交。');
    if(verification?.status==='degraded')return blocked('剧情尚未核实，请先点击错误面板的「重新核对剧情」。');
    // Regenerate is a read-modify-write operation, not a UI-cache operation.
    // Canonical view may include a newly saved user after a failed send.
    const actionNavigationEpoch=sessionNavigationEpoch;
    let verifiedSession=null;
    if(actionType==='regenerate'){
        verifiedSession=await reconcileCanonicalGenerationSession(targetSessionId);
        if(!verifiedSession||currentSessionId!==targetSessionId||sessionNavigationEpoch!==actionNavigationEpoch)return blocked('剧情核对未确认，或已切换剧情');
        if(generationOwners.has(targetSessionId))return blocked('剧情核对期间已有生成开始，请先等待。');
    }
    const directorNote=qs('director-note').value.trim();
    let targetMessageId=null;
    if(actionType==='regenerate'){
        const msgs=arr(verifiedSession.messages);let lastUser=-1,lastAssistant=-1;
        for(let i=msgs.length-1;i>=0&&(lastUser<0||lastAssistant<0);i--){if(lastUser<0&&msgs[i]?.role==='user')lastUser=i;if(lastAssistant<0&&msgs[i]?.role==='assistant')lastAssistant=i}
        if(lastAssistant>=0&&(lastUser<0||lastAssistant>lastUser))targetMessageId=msgs[lastAssistant]?.id||null;
    }
    contextRecoveryReceipt=null;
    let owner;
    try{owner={turnId:++generationSerial,traceId:newGenerationTraceId(),sessionId:targetSessionId,action:actionType,text:String(text||''),
        controller:new AbortController(),lastProgress:null,streamText:'',userSaved:false,preserveComposer:generationOptions.preserveComposer===true,inputCleared:false,onAccepted:generationOptions.onAccepted,uiStartedAt:performance.now()};}
    catch(e){generationFailures.set(targetSessionId,{...describeApiError(e),action:actionType});showGenerationError(e,actionType);return blocked(e.message||'无法开始发送');}
    generationOwners.set(targetSessionId,owner);r19Lifecycle('generation_begin',{action:actionType});generationFailures.delete(targetSessionId);toggleUnknownGenerationActions(false);
    try{
        clearLiveStream();
        if(actionType==='send'&&owner.text.trim())renderPendingUserMessage(owner.text);
        toggleUIState(true);beginGenerationProgress(actionType);
        // Distinct sessions must never abort each other's Direct Reply.
        const res=await fetchStory(`/sessions/${encodeURIComponent(targetSessionId)}/chat`,'POST',
            {text,action:actionType,temperature:getTemp(),directorNote,targetMessageId,regenerationContext:generationOptions.regenerationContext||'original',retryParameters:generationOptions.retryParameters||'original',confirmUnknownTakeover:generationOptions.confirmUnknownTakeover===true,expectedRecordRevision:verifiedSession?.recordRevision??null,expectedSourceFingerprint:verifiedSession?MimaStandalone.memorySourceFingerprint(verifiedSession.messages,verifiedSession.messages.length):null,diagnosticTurnId:String(owner.turnId),diagnosticTraceId:owner.traceId},false,
            payload=>handleGenerationProgress(payload,owner),owner.controller.signal);
        // Validate every successful response before publishing any acceptance,
        // including background replies. A boolean success is not a durable receipt.
        if(res.success){
            if(res.data?.id!==targetSessionId)throw new Error('E_GENERATION_WRONG_SESSION: 回复的会话身份不匹配');
            if(actionType==='send'&&!owner.userSaved){
                const canonical=await fetchStory(`/sessions/${encodeURIComponent(targetSessionId)}/canonical-view`);
                const user=canonical.success&&canonical.data?.id===targetSessionId&&arr(canonical.data.messages).find(m=>m.role==='user'&&m.metadata?.submissionTraceId===owner.traceId);
                if(!user)throw new Error('E_GENERATION_ACCEPTANCE_UNVERIFIED: 本轮用户消息尚未确认写入正确剧情，请核对原记录；没有自动重发。');
                owner.userSaved=true;owner.userMessageId=user.id;
                if(ownsVisibleGeneration(owner))toggleUIState(true);
            }
        }
        receipt={accepted:owner.userSaved||res.success===true,status:res.success?'sent':res.aborted?'aborted':'failed',sessionId:targetSessionId,reason:res.success?'回复已保存':res.msg||'用户消息可能已提交，但生成未完成，请查看剧情状态'};
        if(receipt.accepted&&!owner.acceptedNotified){owner.acceptedNotified=true;try{owner.onAccepted?.(receipt);}catch(e){console.error('游玩工具发送回执显示失败',e);}}
        if(!res.success&&!res.aborted&&generationOwners.get(targetSessionId)===owner){
            generationFailures.set(targetSessionId,{...describeApiError(res),action:actionType});
        }
        const visible=ownsVisibleGeneration(owner);
        const storyBox=visible?qs('story-chat-box'):null;
        const finalStreamView=visible&&liveStreamState?.owner===owner&&storyBox?r19CaptureStreamView(liveStreamState,storyBox):null;
        const preserveReading=visible&&(readingMode||(liveStreamState?.owner===owner&&liveStreamState.followTail===false));
        const preservedReaderAnchor=!finalStreamView&&readingMode&&storyBox?r19CaptureImmersiveAnchor(storyBox):null;
        const preservedScrollTop=preserveReading&&storyBox?storyBox.scrollTop:null;
        // A failed send may have already committed a new user. Keep quick actions
        // locked until the durable transcript is reconciled, not until UI cleanup.
        if(!res.success)generationReconcileStates.set(targetSessionId,{status:'checking',sessionId:targetSessionId});
        if(generationOwners.get(targetSessionId)===owner)generationOwners.delete(targetSessionId);
        if(visible){
            if(res.success&&liveStreamState?.owner===owner&&r19NativeHosts.has(liveStreamState.contentNode))r19FinalNativeTransfer={host:liveStreamState.contentNode,source:liveStreamState.displayText,sessionId:targetSessionId,messageId:targetMessageId||res.data.messages.findLast(m=>m.role==='assistant')?.id,protocolRef:owner.protocolRef};
            clearLiveStream();toggleUIState(false);
            if(res.aborted){
                toast('生成已停止，主人消息已保留。');
                finishGenerationProgress(owner,true);
                await reconcileCanonicalGenerationSession(targetSessionId);
            }else if(res.code==='E_CONTEXT_ORGANIZED_ONLY'){
                toast('整理已保存，未发送剧情模型。点击重说可继续。');finishGenerationProgress(owner,true);await reconcileCanonicalGenerationSession(targetSessionId);
            }else if(res.success){
                clearSubmittedDraft(owner);
                currentSessionData=res.data;updateGenerationTaskViewerShortcut();
                refreshChatBox(finalStreamView?{finalStreamView,scrollToBottom:false}:preservedReaderAnchor?{readerAnchor:preservedReaderAnchor,scrollToBottom:false}:preserveReading?{scrollTop:preservedScrollTop,scrollToBottom:false}:{scrollToBottom:true});
                requestAnimationFrame(()=>{if(currentSessionId===targetSessionId)persistStoryUiTiming(owner,'ui_final_stable');});
                r19FinalNativeTransfer=null;refreshHeader();finishGenerationProgress(owner);
            }else{
                showGenerationError(res,actionType,false,owner.streamText,{sessionId:targetSessionId,generationId:owner.generationId,attempt:owner.generationAttempt,action:actionType});toast(`生成失败 · ${res.code||'E_UNKNOWN'}`);
                await reconcileCanonicalGenerationSession(targetSessionId);
            }
            if(preserveReading&&!finalStreamView&&!preservedReaderAnchor&&storyBox&&preservedScrollTop!==null)
                requestAnimationFrame(()=>{if(currentSessionId===targetSessionId)window.MimaScrollState.writeTop(storyBox,preservedScrollTop,'commitRestore')});
        }else if(res.success){
            clearSubmittedDraft(owner);
        }else if(!res.aborted){
            console.warn('后台剧情生成失败，已登记在原会话，不影响当前剧情',{sessionId:targetSessionId,turnId:owner.turnId,code:res.code||'E_GENERATION_FAILED'});
            await reconcileCanonicalGenerationSession(targetSessionId);
        }else{
            await reconcileCanonicalGenerationSession(targetSessionId);
        }
        try{await refreshSessionSummaryList();}catch(e){console.error('剧情请求已结束但会话列表刷新失败',{targetSessionId,turnId:owner.turnId,error:e});if(currentSessionId===targetSessionId)toast('剧情状态已保存；会话列表暂时无法刷新');}
    }catch(e){
        receipt={accepted:owner?.userSaved===true,status:'failed',sessionId:targetSessionId,reason:e.message||'发送未确认'};
        generationReconcileStates.set(targetSessionId,{status:'checking',sessionId:targetSessionId});
        if(generationOwners.get(targetSessionId)===owner)generationOwners.delete(targetSessionId);
        generationFailures.set(targetSessionId,{...describeApiError(e),action:actionType});
        if(currentSessionId===targetSessionId){clearLiveStream();toggleUIState(false);showGenerationError(e,actionType,false,owner?.streamText||'',owner?{sessionId:targetSessionId,generationId:owner.generationId,attempt:owner.generationAttempt,action:actionType}:null);toast(`生成失败 · ${e?.code||'E_UNKNOWN'}`);}
        else console.error('其他剧情请求异常，原会话仍持有错误信息',{targetSessionId,turnId:owner.turnId,error:e});
        await reconcileCanonicalGenerationSession(targetSessionId);
    }finally{
        r19Lifecycle('generation_end',{action:actionType,status:receipt.status});
        if(generationOwners.get(targetSessionId)===owner)generationOwners.delete(targetSessionId);
        toggleUIState(false);
    }
    return receipt;
}
function stopGeneration(){
    const owner=currentGenerationOwner();
    if(!owner){
      if(currentSessionData?.pendingGeneration?.status==='prepared'){
        void checkUnknownGeneration(true);
        toast('页面刷新后原请求已失去执行者，不能远程停止；请核对后明确放弃等待');
      }
      return;
    }
    owner.controller.abort(); // Only the selected request; settlement happens in triggerChat.
    if(liveStreamState?.owner===owner)clearLiveStream();
}
function sendMsg(){const txt=qs('story-input').value;if(txt.trim())triggerChat(txt,'send')}
function regenerateMsg(){triggerChat('','regenerate')}
function regenerateCurrentMsg(){triggerChat('','regenerate',{regenerationContext:'current'})}
function continueMsg(){triggerChat('','continue')}
function autoAdvance(){triggerChat(qs('director-note').value,'auto_advance')}
function syncComposerContentState(){const el=qs('story-input');if(el)el.classList.toggle('has-content',!!el.value)}
// Keystrokes and composition events may arrive several times in one frame.
// Keep the original synchronous API for drafts, session changes and send/clear;
// only coalesce input-event geometry work to avoid forced layout during IME.
function scheduleComposerResize(){
 if(r19ComposerResizeFrame)return;
 r19ComposerResizeFrame=requestAnimationFrame(()=>{r19ComposerResizeFrame=0;autoResizeInput();});
}
function prepareComposerResize(){
 if(r19ComposerResizeFrame){cancelAnimationFrame(r19ComposerResizeFrame);r19ComposerResizeFrame=0;}
 const el=qs('story-input');if(!el)return;
 syncComposerContentState();
 el.style.height='auto';
 return ()=>{
  // Read the live viewport and the reset textarea in the same layout pass.
  // Reading visualViewport before the height reset can lay out the full theme twice.
  const available=Math.max(1,window.visualViewport?.height||window.innerHeight||600);
  const unit=Number(getComputedStyle(document.documentElement).getPropertyValue('--mima-component-unit'))||1;
  const maxHeight=Math.max(70*unit,Math.min(360*unit,available*0.56*unit));
  el.style.height=Math.min(maxHeight,Math.max(58*unit,el.scrollHeight))+'px';
  mimaExpandedComposerSyncFromMain();
 };
}
function autoResizeInput(){prepareComposerResize()?.();}

// R19 long-draft editor. The original #story-input remains the only canonical
// draft; each editor keystroke forwards the existing input event/persistence
// pathway. Never introduce a second localStorage key or duplicate send turn.
let mimaExpandedComposerSessionId=null;
function mimaExpandedComposerSyncFromMain(){
 const box=qs('mima-compose-expanded'),editor=qs('mima-compose-expanded-input'),main=qs('story-input');
 if(box?.hidden!==false||!editor||!main)return;
 if(mimaExpandedComposerSessionId!==currentSessionId){mimaCloseExpandedComposer(false);return;}
 if(editor.value!==main.value)editor.value=main.value;
 mimaExpandedComposerUpdateCount();
}
function mimaExpandedComposerUpdateCount(){
 const editor=qs('mima-compose-expanded-input'),count=qs('mima-compose-expanded-count');
 if(editor&&count)count.textContent=editor.value.length.toLocaleString('zh-CN')+' 字（约）';
}
function mimaExpandedComposerInput(){
 const box=qs('mima-compose-expanded'),editor=qs('mima-compose-expanded-input'),main=qs('story-input');
 if(box?.hidden!==false||!editor||!main)return;
 if(mimaExpandedComposerSessionId!==currentSessionId){mimaCloseExpandedComposer(false);return;}
 if(editor.value!==main.value){
  main.value=editor.value;
  main.dispatchEvent(new Event('input',{bubbles:true}));
 }
 mimaExpandedComposerUpdateCount();
}
function mimaOpenExpandedComposer(){
 const box=qs('mima-compose-expanded'),editor=qs('mima-compose-expanded-input'),main=qs('story-input');
 if(!box||!editor||!main)return;
 if(box.hidden){
  mimaExpandedComposerSessionId=currentSessionId;
  editor.value=main.value;
  box.hidden=false;
  document.documentElement.classList.add('mima-expanded-composer-open');
  mimaExpandedComposerUpdateCount();
 }
 editor.focus({preventScroll:true});
 const end=editor.value.length;
 try{editor.setSelectionRange(end,end);}catch(_){}
}
function mimaCloseExpandedComposer(focusMain=false){
 const box=qs('mima-compose-expanded');if(!box||box.hidden)return;
 // The editor is synchronized on input, but the final IME composition may
 // complete on focusout. Commit that final value before hiding the panel.
 if(mimaExpandedComposerSessionId===currentSessionId)mimaExpandedComposerInput();
 box.hidden=true;
 mimaExpandedComposerSessionId=null;
 document.documentElement.classList.remove('mima-expanded-composer-open');
 if(focusMain)qs('story-input')?.focus({preventScroll:true});
}
function mimaSendExpandedComposer(){
 mimaExpandedComposerInput();
 if(!qs('story-input')?.value.trim()){qs('mima-compose-expanded-input')?.focus({preventScroll:true});return;}
 mimaCloseExpandedComposer(false);
 sendMsg();
}
// UI reconciliation never mutates canonical History. Store render snapshots outside session data.
let r19RenderState={sessionId:null,renderMode:null,roleNames:'',regexToken:'',nodes:new Map()};
// Revisions are updated at the verified regex-library read boundary, never
// while reconciling History. An unrelated canonical write cannot invalidate DOM.
let r19RegexPackSignatures=new Map(),r19RegexSemanticRevision=0;
function r19AcceptRegexLibrary(packs){
 const problems=MimaStoryDisplay.registerResources(packs),next=new Map();
 for(const pack of arr(packs)){
  if(pack.enabled===false)continue;
  const execution=MimaRegexEngine.executionKey([pack]);
  if(execution==='display:')continue;
  const styles=arr(pack.displayStyles).map(row=>row?.id||'').join(' ');
  const signature=execution+'|'+styles+'|'+JSON.stringify(problems.get(pack.id)||[]);
  const old=r19RegexPackSignatures.get(pack.id);
  next.set(pack.id,{signature,revision:old?.signature===signature?old.revision:++r19RegexSemanticRevision});
 }
 r19RegexPackSignatures=next;
}
function r19RegexRenderToken(){
 return JSON.stringify(arr(currentSessionData?.regexPackIds).flatMap(id=>{const p=r19RegexPackSignatures.get(id);return p?[[id,p.revision]]:[];}));
}
// A bounded serial pipeline avoids spawning hundreds of native Workers when a
// large History is opened. Newest replies are painted first. In-flight jobs
// survive harmless DOM reuse, but cannot write into a different session/rule set.
let r19DisplayQueueContext='',r19DisplayQueueController=null,r19DisplayQueue=Promise.resolve();
let r19DisplayPending=[],r19DisplayLanes=new Set();
let r19DisplayTasksById=new Map();
let r19DisplaySourceOwner=null,r19DisplaySourceList=null,r19DisplaySourceIndex=new Map();
function r19DisplaySources(){
 const list=currentSessionData?.messages||[];
 if(r19DisplaySourceOwner!==currentSessionData||r19DisplaySourceList!==list||r19DisplaySourceIndex.size!==list.length){
  r19DisplaySourceOwner=currentSessionData;r19DisplaySourceList=list;
  r19DisplaySourceIndex=new Map(list.map(m=>[m.id,m]));
 }
 return r19DisplaySourceIndex;
}
function r19DisplayContext(sessionId,token){
 const next=String(sessionId||'')+'|'+String(token||'');
 if(r19DisplayQueueContext!==next){
  for(const task of r19DisplayTasksById.values())task.finish?.();
  r19DisplayTasksById=new Map();
  r19DisplayQueueController?.abort();
  r19DisplayQueueController=new AbortController();
  r19DisplayQueueContext=next;r19DisplayPending=[];
  r19DisplaySourceOwner=null;r19DisplaySourceList=null;r19DisplaySourceIndex=new Map();
  r19DisplayLanes=new Set();r19DisplayQueue=Promise.resolve();
 }
 return r19DisplayQueueController;
}
window.MimaHistoryDisplaySettled=async messageId=>{
 if(messageId!==undefined){const task=r19DisplayTasksById.get(String(messageId));if(task)await task.promise;return;}
 let observing;
 do{observing=r19DisplayQueue;await observing;}while(observing!==r19DisplayQueue);
};
function r19DisplayTaskIsCurrent(task,token,messagesById){
 const entry=r19RenderState.nodes.get(task.messageId);
 return task.node.isConnected && task.content.isConnected && task.node.contains(task.content) && currentSessionId===task.sessionId &&
  r19RegexRenderToken()===token && entry?.el===task.node &&
  String(messagesById.get(task.messageId)?.content??'')===task.source && messagesById.get(task.messageId)?.metadata?.replyProtocolRef===task.protocolRef && messagesById.get(task.messageId)?.metadata?.displayResourceProtocolRef===task.resourceProtocolRef;
}
function r19RenderDisplayFailure(task,error){
 window.MimaReadingPaper?.release(task.content);
 task.node.dataset.mimaDisplayRegex='error';task.content.replaceChildren();
 const warning=document.createElement('div');warning.className='row-sub';warning.setAttribute('role','status');
 warning.textContent=`显示正则未完成（${error.code||'E_REGEX_WORKER_FAILED'}）：${error.message}。原文保留在存档中，可用“复制原文”；未把原文当作过滤结果显示。`;
 const retry=makeToolButton('重试显示正则',()=>refreshChatBox({retryDisplayRegex:true,scrollToBottom:false}));
 const raw=document.createElement('pre');raw.className='mima-display-regex-raw';
 raw.textContent=task.source; // literal text, never innerHTML; usable even if regex worker hangs.
 task.content.append(warning,retry,raw);
 window.MimaNativePolish?.content(task.content);
 task.onSettled?.();
}
function r19RenderDisplayResult(task,transformed){
 const {content,node,allowHtml,source}=task;
 // An unchanged display-regex result cannot break a structure that the
 // original content satisfied. Avoid parsing the same HTML twice on render.
 const hasRef=task.protocolRef!==null&&task.protocolRef!==undefined&&task.protocolRef!=='';
 const frozen=hasRef?currentSessionData?.displayProtocols?.find(row=>row.id===task.protocolRef):null;
 if(hasRef&&!frozen)throw Object.assign(new Error('这条显示结果缺少原格式版本；原文仍保留'),{code:'E_PROTOCOL_VERSION_MISSING'});
 const contract=frozen?frozen.contract.outputContract:currentSessionData?.promptSettings?.outputContract;
 const resources=MimaStandalone.protocolDisplayResources(task.sessionId,task.resourceProtocolRef||task.protocolRef);
 const changed=source!==transformed;
 if(frozen&&changed&&allowHtml){
  const decoderContract=frozen.contract.version===2?MimaDisplayContract.read(frozen.contract.pack.compactContract):null;
  const projection=MimaDisplayContract.inspectProjection(transformed,decoderContract,resources);
  if(contract?.requireHtml&&!MimaHtmlStructure.inspect(projection.html,contract).ok)throw Object.assign(new Error('过滤结果不符合此历史版本的 HTML 结构要求；原文保留'),{code:'E_REGEX_HTML_CONTRACT'});
 }else if(changed&&allowHtml&&contract?.requireHtml&&window.MimaHtmlStructure?.inspect){
  if(window.MimaHtmlStructure.inspect(source,contract).ok&&!window.MimaHtmlStructure.inspect(MimaStoryDisplay.inspectionHtml(transformed,'mima_display_check',{resources}).html,contract).ok)
   throw Object.assign(new Error('过滤结果不符合当前 HTML 结构要求；请调整显示规则或 HTML 设置'),{code:'E_REGEX_HTML_CONTRACT'});
 }
 window.MimaReadingPaper?.prepare(content);
 content.replaceChildren();appendRenderedContent(content,cleanCorruptText(transformed),allowHtml,true,{resources});
 if(allowHtml)window.MimaReadingPaper?.commit(content,task.sessionId,task.messageId,r19RegexRenderToken());
 node.dataset.mimaDisplayRegex='ready';
 window.MimaNativePolish?.content(content);
 task.onSettled?.();
}
function r19EnqueueDisplayRegex(tasks,sessionId,token){
 if(!tasks.length)return;
 const controller=r19DisplayContext(sessionId,token);
 const pending=r19DisplayPending,lanes=r19DisplayLanes;
 for(const task of tasks){
  const prior=r19DisplayTasksById.get(String(task.messageId));if(prior&&prior.node!==task.node)prior.finish?.();
  task.promise=new Promise(resolve=>task.finish=resolve);
  r19DisplayTasksById.set(String(task.messageId),task);pending.push(task);
 }
 // A free lane keeps pulling from the same queue, including nodes mounted by
 // scrolling while its peer is stuck in a single native RegExp.
 const run=async()=>{
  while(pending.length&&!controller.signal.aborted){
   const task=pending.pop();
   try{
    if(!r19DisplayTaskIsCurrent(task,token,r19DisplaySources()))continue;
    const [result]=await MimaStandalone.applyDisplayBatchForSessionAsync(sessionId,[task.source],
      {signal:controller.signal,budgetMs:8000,protocolRefs:[task.protocolRef],appliedPackIds:[task.appliedPackIds]});
    if(controller.signal.aborted||!r19DisplayTaskIsCurrent(task,token,r19DisplaySources()))continue;
    if(result.ok)r19RenderDisplayResult(task,result.output);
    else r19RenderDisplayFailure(task,result.error);
   }catch(error){
    if(!controller.signal.aborted&&r19DisplayTaskIsCurrent(task,token,r19DisplaySources()))r19RenderDisplayFailure(task,error);
   }finally{
    task.finish?.();
    if(r19DisplayTasksById.get(String(task.messageId))===task)r19DisplayTasksById.delete(String(task.messageId));
    r19ScheduleReadingRestore(task.node);
   }
  }
 };
 const needed=Math.min(2-lanes.size,pending.length);
 for(let i=0;i<needed;i++){
  const lane=Promise.resolve().then(run).finally(()=>lanes.delete(lane));
  lanes.add(lane);
 }
 r19DisplayQueue=Promise.all([...lanes]);
}
function r19MsgSnapshot(msg){
 // The transcript shows only the number of archived versions. Version actions
 // read the current canonical message on click; serializing their full bodies
 // here duplicated long replies on every unrelated session revision.
 return {role:msg.role||'system',content:msg.content||'',edited:!!msg.isEdited,versions:arr(msg.versions).length,protocolRef:msg.metadata?.replyProtocolRef,resourceRef:msg.metadata?.displayResourceProtocolRef,applied:JSON.stringify(msg.metadata?.displayAppliedPackIds||[]),chrome:JSON.stringify([
  msg.metadata?.shortProtocolEdit?.state||'',msg.metadata?.thinking||null,msg.metadata?.thinkingContinuations||[],
  MimaStandalone.getApiConfig()?.showThinking!==false,
  !!currentSessionData?.promptSettings?.outputContract?.requireHtml,
  !!currentSessionData?.promptSettings?.outputContract?.completeHtml])};
}
function r19SameBody(a,b){return a&&a.role===b.role&&a.content===b.content&&a.protocolRef===b.protocolRef&&a.resourceRef===b.resourceRef&&a.applied===b.applied;}
function r19Unchanged(a,b){return r19SameBody(a,b)&&a.edited===b.edited&&a.versions===b.versions&&a.chrome===b.chrome;}
const historyStyleCompatibility=new WeakMap();
function historyStyleNeedsFullView(sheet){
 if(!sheet)return false;
 const revision=window.MimaUiDensity?.sheetRevision?.(sheet)||0;
 const cached=historyStyleCompatibility.get(sheet);
 if(cached&&cached.revision===revision)return cached.value;
 const chat=/#story-chat-box|\.tavern-story-(?:scope|content)|\.msg-content|\.(?:assistant|user|system)-msg\b|\.message\b/;
 const descendant=/\.(?:safe-html-content|tavern-story-content|msg-content)\b/;
 const shell='(?:article(?:\\.(?:message|assistant-msg|user-msg|system-msg))*|\\.(?:message|assistant-msg|user-msg|system-msg))';
 const directShell=new RegExp('^\\s*([>+~])\\s*'+shell+'\\s*$');
 const shellAnchor=new RegExp('(?:^|[>\\s])'+shell+'$');
 const shellPair=new RegExp('(^|[>\\s])'+shell+'\\s*[+~]\\s*('+shell+')(?=$|[>\\s])','g');
 const sibling=/[~+]\s*(?:article|\.(?:message|assistant-msg|user-msg|system-msg)\b)|(?:\barticle|\.(?:message|assistant-msg|user-msg|system-msg))\b\s*[~+]/i;
 function hasEnd(selector,start){
  let level=1,quote='';
  for(let i=start;i<selector.length;i++){
   const char=selector[i];
   if(char==='\\'){i++;continue;}
   if(quote){if(char===quote)quote='';continue;}
   if(char==='"'||char==="'"){quote=char;continue;}
   if(char==='(')level++;
   if(char===')'&&!--level)return i;
  }
  return selector.length;
 }
 function selectorAnchorPrefix(prefix){
  let anchor='',groups=0,attribute=false,quote='';
  for(let i=0;i<prefix.length;i++){
   const char=prefix[i];
   if(char==='\\'){if(!groups&&!attribute)anchor+=prefix.slice(i,i+2);i++;continue;}
   if(quote){if(char===quote)quote='';continue;}
   if(char==='"'||char==="'"){quote=char;continue;}
   if(char==='['){attribute=true;continue;}
   if(char===']'){attribute=false;continue;}
   if(attribute)continue;
   if(char==='('){groups++;continue;}
   if(char===')'){groups--;continue;}
   if(!groups)anchor+=char;
  }
  // An unfinished selector list can still change which element owns :has().
  return groups||attribute||quote?'':anchor;
 }
 function crossesMessage(selector){
  // The reader always retains the direct article shells. A selector testing
  // just their existence, role or sibling relationship remains native even
  // while a different article's rendered descendants are suspended.
  let outside='',cursor=0;
  for(let at=selector.indexOf(':has(');at>=0;at=selector.indexOf(':has(',cursor)){
   const prefix=selector.slice(0,at).replace(/:(?:not|is|where)\(\s*$/i,'').trim();
   const end=hasEnd(selector,at+5),branches=MimaStoryDisplay.selectors(selector.slice(at+5,end));
   outside+=selector.slice(cursor,at);cursor=end+1;
   // A completed group (for example a palette :is()) is part of an earlier
   // compound. Its commas cannot start another branch of this anchor.
   const anchor=selectorAnchorPrefix(prefix);
   if(!anchor.includes(',')&&descendant.test(anchor))continue;
   const sameShell=branches.every(branch=>{
    const rel=directShell.exec(branch)?.[1];
    return rel==='>'?/#story-chat-box$/.test(prefix):!!rel&&shellAnchor.test(prefix);
   });
   if(!sameShell)return true;
  }
  outside+=selector.slice(cursor);
  let previous;
  do{previous=outside;outside=outside.replace(shellPair,'$1$2');}while(outside!==previous);
  if(sibling.test(outside))return true;
  return /:(?:nth-child\([^)]*\bof\b|empty\b)/.test(outside)&&!descendant.test(outside);
 }
 const rows=[],resetters=new Map();
 const counterNames=value=>value.trim().split(/\s+/).filter(token=>!/^[-+]?\d+$/.test(token));
 const simpleWrapper=selector=>/^(?:(\.tavern-story-content|#story-chat-box\.tavern-story-scope)\s+)?(\.[-\w]+)$/.exec(selector);
 function collect(rules,unconditional=true,parents=null){
  for(const rule of rules){
   if(rule.type===3){if(!rule.styleSheet)return false;try{if(!collect(rule.styleSheet.cssRules,false))return false;}catch(error){if(error.name==='SecurityError')return false;throw error;}continue;}
   const sourceSelector=rule.selectorText;
   const selectors=sourceSelector&&rule.style
    ?parents?MimaStoryDisplay.nestedSelectors(sourceSelector,parents):MimaStoryDisplay.selectors(sourceSelector)
    :rule.constructor?.name==='CSSNestedDeclarations'?parents:null;
   if(selectors){
    const {style}=rule;
    const reset=style.getPropertyValue('counter-reset'),increments=style.getPropertyValue('counter-increment'),set=style.getPropertyValue('counter-set');
    const content=style.getPropertyValue('content');
    const used=[...content.matchAll(/\bcounters?\(\s*([-\w]+)/gi)].map(match=>match[1]);
    for(const selector of selectors){
     rows.push({selector,style,reset,increments,set,used});
     const wrapper=unconditional&&simpleWrapper(selector);
     if(wrapper&&reset&&reset!=='none')for(const name of counterNames(reset)){
      if(!resetters.has(name))resetters.set(name,new Set());
      resetters.get(name).add(selector);
     }
    }
   }
   if(rule.cssRules&&!collect(rule.cssRules,unconditional&&(!!selectors||rule.constructor?.name==='CSSLayerBlockRule'),selectors||parents))return false;
  }
  return true;
 }
 function insideReset(selector,name){
  return [...(resetters.get(name)||[])].some(reset=>{
   const [,scope,wrapper]=simpleWrapper(reset);
   const ancestor=new RegExp('(?:^|[\\s>])'+wrapper.replace('.','\\.')+'(?=[\\s>])').exec(selector);
   return ancestor&&(!scope||selector.slice(0,ancestor.index+1).includes(scope))&&!/[+~]/.test(selector.slice(ancestor.index+ancestor[0].length));
  });
 }
 function walk(rules){
  if(!collect(rules))return true;
  if(resetters.size&&rows.some(row=>row.reset==='none'))return true;
  for(const {selector,style,reset,increments,set,used}of rows){
   const inChat=chat.test(selector);
   // A counter reset on an unconditional wrapper can be local when all
   // of its increments and visible reads are descendants of that reset.
   for(const name of used)if(!insideReset(selector,name))return true;
   for(const value of [increments,set])if(value&&value!=='none'){
    if(counterNames(value).some(name=>!insideReset(selector,name)))return true;
   }
   if(reset&&reset!=='none'&&counterNames(reset).some(name=>!resetters.get(name)?.has(selector)))return true;
   if(!inChat)continue;
   const position=style.getPropertyValue('position');
   const outer=/\barticle(?:\.[\w-]+)*\b|\.(?:message|assistant-msg|user-msg|system-msg)\b|#story-chat-box\b/.test(selector);
   if(crossesMessage(selector)||/^(fixed|sticky)$/.test(position)||
      outer&&!descendant.test(selector)&&style.getPropertyValue('order'))return true;
  }
  return false;
 }
 let value;try{value=walk(sheet.cssRules);}catch(error){if(error.name!=='SecurityError')throw error;value=true;}
 historyStyleCompatibility.set(sheet,{revision,value});return value;
}
window.MimaHistoryStyleChanged=sheet=>{
 if(window.MimaStyleSheetOwnership?.isBrowserOwned(sheet))return;
 historyStyleCompatibility.delete(sheet);
 if(currentSessionId)queueMicrotask(syncHistoryPresentationCompatibility);
};
function syncHistoryPresentationCompatibility(){
 const box=qs('story-chat-box');if(!box)return;
 const tags=['mima-global-css-style','mima-custom-css-style','mima-atelier-runtime-style'];
 const shared=tags.some(id=>{const tag=qs(id);return tag?.sheet&&!tag.disabled&&!tag.sheet.disabled&&(!tag.media||matchMedia(tag.media).matches)&&historyStyleNeedsFullView(tag.sheet);});
 window.MimaNativeHistoryWindow?.retainAll(box,currentSessionId,shared);
}
if(document.head)new MutationObserver(records=>{
 if(records.some(({target})=>target.id==='mima-global-css-style'||target.id==='mima-custom-css-style'||target.id==='mima-atelier-runtime-style'))queueMicrotask(syncHistoryPresentationCompatibility);
}).observe(document.head,{attributes:true,attributeFilter:['media','disabled'],subtree:true});
function r19CaptureReadingAnchor(box){
 if(!box)return null;
 const capture=window.MimaHistoryNavigator?.captureAnchor?.(box);if(capture)return capture;
 const view=box.getBoundingClientRect(),children=box.children;
 const display=getComputedStyle(box).display||'';let candidate=null;
 if(!display.includes('flex')&&!display.includes('grid')){
  let lo=0,hi=children.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(children[mid].getBoundingClientRect().bottom>view.top)hi=mid;else lo=mid+1;}
  for(let i=lo;i<children.length&&i<lo+8;i++){const el=children[i],r=el.getBoundingClientRect();if(el.classList.contains('message')&&r.bottom>view.top&&r.top<view.bottom){candidate=el;break;}}
 }
 if(!candidate){
  const xs=[view.left+view.width*.25,view.left+view.width*.5,view.left+view.width*.75];
  const ys=[view.top+12,view.top+34,view.top+Math.min(72,view.height*.35),view.top+view.height*.5];
  for(const y of ys){if(candidate)break;if(y<0||y>=Math.min(innerHeight,view.bottom))continue;
   for(const x of xs){if(x<0||x>=innerWidth)continue;for(const node of document.elementsFromPoint?.(x,y)||[]){const el=node.closest?.('article.message');if(el?.parentElement===box){candidate=el;break;}}if(candidate)break;}}
 }
 return candidate?{id:candidate.dataset.msgId,offset:candidate.getBoundingClientRect().top-view.top,scrollTop:box.scrollTop}:{id:null,offset:0,scrollTop:box.scrollTop};
}
let r19RefreshPass=0;
function r19EndReadingRestore(restore=r19ReadingRestore,completed=false){
 if(!restore?.node||restore!==r19ReadingRestore)return;
 if(restore.frame)cancelAnimationFrame(restore.frame);
 // Keep the stored anchor protected from a cancelled, provisional viewport.
 r19ReadingRestore=completed?null:{id:restore.id,intent:restore.intent};
 restore.unpin?.();
}
function r19ReadingGeometryDependsOn(restore,node){
 return node.parentNode===restore.box&&(node===restore.node||restore.clamped||
  !!(restore.node.compareDocumentPosition(node)&Node.DOCUMENT_POSITION_PRECEDING));
}
function r19PrioritizeReadingBody(restore){
 if(restore!==r19ReadingRestore)return;
 const task=r19DisplayTasksById.get(restore.node.dataset.msgId),index=r19DisplayPending.indexOf(task);
 if(index>=0&&index<r19DisplayPending.length-1)r19DisplayPending.push(...r19DisplayPending.splice(index,1));
}
function r19ApplyReadingRestore(restore){
 if(restore!==r19ReadingRestore)return;
 if(restore.id!==currentSessionId||restore.navigation!==sessionNavigationEpoch||restore.layout!==readingLayoutEpoch||
    restore.pass!==r19RefreshPass||restore.intent!==r19StoryUserInteractionEpoch||restore.node.parentNode!==restore.box){
  r19EndReadingRestore(restore);return;
 }
 const {box,node}=restore;
 if(!restore.appearanceReady||node.dataset.mimaDisplayRegex==='pending')return;
 if(!node.querySelector(':scope > .msg-content')){r19EndReadingRestore(restore);return;}
 const viewport=box.getBoundingClientRect(),row=node.getBoundingClientRect();
 if(!viewport.height||!row.height){r19EndReadingRestore(restore);return;}
 const offset=Math.max(1-row.height,Math.min(restore.offset,viewport.height-1));
 const delta=row.top-viewport.top-offset,moved=Math.abs(delta)>0.75;
 if(moved)MimaHistoryNavigator.scrollByVisual(box,delta);
 restore.clamped=moved&&Math.abs(node.getBoundingClientRect().top-box.getBoundingClientRect().top-offset)>1;
 if(restore.windowed&&(!restore.placed||moved))restore.windowPending=window.MimaNativeHistoryWindow.positioned(box,restore.id);
 if(!restore.placed)window.MimaHistoryNavigator?.refreshProgress();
 restore.placed=true;
 // A completed prefix can change the target's visual position. Coalesce
 // those actual commits, and keep end-clamped targets until the tail can fit.
 if(!restore.windowPending&&![...r19DisplayTasksById.values()].some(task=>r19ReadingGeometryDependsOn(restore,task.node)))
  r19EndReadingRestore(restore,true);
}
function r19ScheduleReadingRestore(changedNode){
 const restore=r19ReadingRestore;
 if(!restore?.node||!restore.started||!restore.appearanceReady||restore.frame||restore.node.dataset.mimaDisplayRegex==='pending'||
    (changedNode&&!r19ReadingGeometryDependsOn(restore,changedNode)))return;
 if(document.hidden){r19ApplyReadingRestore(restore);return;}
 restore.frame=requestAnimationFrame(()=>{restore.frame=0;r19ApplyReadingRestore(restore);});
}
function r19ReadingWindowCommit(remaining){
 const restore=r19ReadingRestore;
 if(!restore?.node||!restore.windowed||!restore.started)return;
 if(restore.placed)restore.windowPending=remaining;
 r19ScheduleReadingRestore();
}
function refreshChatBox(options={}){
    scheduleRequestTokenEstimate();
 const box=qs('story-chat-box'),renderedSessionId=currentSessionId,renderedEpoch=sessionNavigationEpoch,renderedLayoutEpoch=readingLayoutEpoch;
 r19EndReadingRestore();
 if(r19ReadingRestore?.id!==renderedSessionId)r19ReadingRestore=null;
 const renderPass=++r19RefreshPass,userIntent=r19StoryUserInteractionEpoch;
 if(!box)return;
 const messages=currentSessionData?.messages||[];
 if(!messages.length){window.MimaNativeHistoryWindow?.reset();r19DisplayContext(currentSessionId,r19RegexRenderToken());r19RenderState={sessionId:currentSessionId,renderMode:null,roleNames:'',regexToken:'',nodes:new Map()};for(const child of [...box.children])if(!child.classList.contains('mima-theater-shelf')){window.MimaReadingPaper?.release(child);child.remove();}const empty=document.createElement('div');empty.innerHTML=`<div class="empty-state"><div class="empty-icon">${currentChar()?'<span class="mima-gothic-empty-icon" aria-hidden="true"></span>':'🍷'}</div><h2>${escapeHtml(currentChar()?.name||'这个宇宙还是空的')}</h2><p>${currentChar()?.firstMessage?'角色卡里有开场白，可以在角色设置中插入。':'写下第一句话，剧情从这里开始。'}</p><button class="ghost-btn" onclick="MimaCompatUI.open()">🎴 尝试解析 SillyTavern 角色卡</button></div>`;box.append(...empty.childNodes);window.MimaHistoryNavigator?.sync(currentSessionId,messages);window.MimaPlayTools?.ensure('native',box);window.MimaNativePolish?.content(box);return;}
 const start=performance.now();
 const roles=[currentUser()?.name||'你',currentChar()?.name||'',!!currentSessionData?.promptSettings?.outputContract?.requireHtml].join('|');
 const regexToken=r19RegexRenderToken();
 const contextChange=r19RenderState.sessionId!==currentSessionId||r19RenderState.renderMode!==currentSessionData?.renderMode||r19RenderState.roleNames!==roles||r19RenderState.regexToken!==regexToken;
 const history=window.MimaNativeHistoryWindow;
 // Heights are hints for the same typography/width/theme only. Actual
 // geometry is measured again when a message enters the viewport.
 const geometryBase=JSON.stringify([document.documentElement.dataset.mimaEffectiveMode,
   getMimaDisplayDensity(),MimaFontManager.getSelected('story'),getStoryTypography(),
   MimaUiDensity.diagnostics().textFactor,
   cssSignature(cssPresets.find(p=>p.id===MimaStandalone.getThemeSettings?.()?.globalCssPresetId)),
   cssSignature(currentCssPreset())]);
 // An appearance-only refresh can leave every rendered node in place. Check
 // the visible metadata and the child order before reading scroll geometry.
 const snapshots=messages.map(r19MsgSnapshot);
 if(!contextChange&&r19RenderState.positioned&&r19RenderState.owner===currentSessionData&&!currentGenerationOwner()&&
     options.scrollToBottom===false&&Object.keys(options).length===1&&r19RenderState.nodes.size===messages.length){
   let child=box.firstChild;
   if(child?.classList?.contains('mima-theater-shelf'))child=child.nextSibling;
   const unchanged=messages.every((message,i)=>{
    const entry=r19RenderState.nodes.get(message.id);
    if(!entry||entry.el!==child||!r19Unchanged(entry.snapshot,snapshots[i]))return false;
    child=child.nextSibling;return true;
   });
   if(unchanged&&!child){
    history?.updateGeometryBase?.(box,geometryBase);
    window.__mimaR19RenderStats={count:messages.length,created:0,reused:messages.length,durationMs:Math.round((performance.now()-start)*100)/100};
    window.MimaPerfDiagnostics?.mark('native_refresh',performance.now()-start,{created:0,reused:messages.length,messages:messages.length});
    return Promise.resolve(true);
   }
 }
 const oldScroll=box.scrollTop,oldBottom=box.scrollHeight-box.clientHeight-oldScroll<80;
 const capture=r19CaptureReadingAnchor(box);
 const anchorId=capture?.id||null,anchorOffset=capture?.offset||0;
 const finalId=options.finalStreamView?[...messages].reverse().find(m=>m.role==='assistant')?.id:null;
 const preferred=options.readerAnchorLite?.messageId||options.readerAnchor?.messageId||
   ((!contextChange&&(options.scrollToBottom===false||!oldBottom))?anchorId:null);
 const presentation=history?.presentation(messages,{allowHtml:currentSessionData?.renderMode==='safe_html',anchorId:preferred,
   fromStart:Number(options.scrollTop)===0&&options.scrollToBottom===false});
 const renderKey=JSON.stringify([currentSessionData?.renderMode,roles,regexToken]);
 const geometryKey=history?.geometryKey?.(box,geometryBase)||geometryBase;
 if(contextChange)history?.reset();
 const theaterHeader=window.MimaPlayTools?.ensure('native',box);
 const prior=contextChange?new Map():r19RenderState.nodes,next=new Map();let cursor=theaterHeader?theaterHeader.nextSibling:box.firstChild,created=0,reused=0;
 const staging=contextChange?document.createDocumentFragment():null;
 const displayTasks=[];r19DisplayContext(currentSessionId,regexToken);
 // A refresh also invalidates the lookup for any same-array message replacement.
 r19DisplaySourceOwner=null;
 for(const [messageIndex,msg] of messages.entries()){
   const id=typeof msg.id==='string'&&msg.id?msg.id:null,snapshot=snapshots[messageIndex];
   const existing=id?prior.get(id):null;
   let el;
   if(existing&&r19SameBody(existing.snapshot,snapshot)&&existing.el.isConnected&&!(options.retryDisplayRegex&&existing.el.dataset.mimaDisplayRegex==='error')){
    el=existing.el;reused++;
    if(!r19Unchanged(existing.snapshot,snapshot)&&el.querySelector(':scope > .msg-content'))r19PatchMessageChrome(el,msg);
   }
   else {el=presentation?.windowed&&(!finalId||id!==finalId)?history.createShell(msg,{sessionId:currentSessionId,renderKey,geometryKey}):renderMessageToUI(msg,document.createDocumentFragment(),displayTasks);created++;if(contextChange||prior.size===0)el.dataset.mimaHistorical='1';else el.dataset.mimaNew='1';}
   if(staging)staging.append(el);
   else if(el!==cursor)box.insertBefore(el,cursor);else cursor=cursor.nextSibling;
   if(id)next.set(id,{el,snapshot});
 }
 if(staging){
   if(window.MimaReadingPaper?.active())for(const child of box.children)window.MimaReadingPaper.release(child);
   if(theaterHeader)box.replaceChildren(theaterHeader,staging);else box.replaceChildren(staging);
 }else while(cursor){const following=cursor.nextSibling;window.MimaReadingPaper?.release(cursor);cursor.remove();cursor=following;}
 window.MimaNativePolish?.content(box);
 r19RenderState={sessionId:currentSessionId,owner:currentSessionData,renderMode:currentSessionData?.renderMode,roleNames:roles,regexToken,nodes:next};
 const anchor=options.readerAnchorLite,anchorNode=anchor&&next.get(anchor.messageId)?.el;
 const restore=anchorNode?{id:renderedSessionId,box,node:anchorNode,offset:anchor.offset,intent:userIntent,
  navigation:renderedEpoch,layout:renderedLayoutEpoch,pass:renderPass,windowed:!!presentation?.windowed}:null;
 if(restore){
  r19ReadingRestore=restore;
  Promise.resolve(options.readerAppearance).then(()=>{
   if(r19ReadingRestore!==restore)return;
   restore.appearanceReady=true;r19ScheduleReadingRestore();
  },()=>r19EndReadingRestore(restore));
 }
 history?.sync(box,messages,{sessionId:currentSessionId,presentation,renderKey,geometryBase,geometryKey,
  onGeometryCommit:restore?.windowed?r19ReadingWindowCommit:null,
  hydrate:(el,msg,settled)=>{const tasks=[],full=renderMessageToUI(msg,document.createDocumentFragment(),tasks);el.replaceChildren(...full.childNodes);el.className=full.className;if(full.dataset.mimaDisplayRegex)el.dataset.mimaDisplayRegex=full.dataset.mimaDisplayRegex;else delete el.dataset.mimaDisplayRegex;for(const t of tasks){t.node=el;t.onSettled=settled;}r19EnqueueDisplayRegex(tasks,currentSessionId,r19RegexRenderToken());}});
 if(restore?.windowed)restore.unpin=history.pinReadingAnchor(box,renderedSessionId,anchor.messageId);
 const finalView=options.finalStreamView;
 const finalAssistant=finalView?[...messages].reverse().find(m=>m.role==='assistant'):null;
 const finalNode=finalAssistant?next.get(finalAssistant.id)?.el:null;
 const finalContent=finalNode?.querySelector('.msg-content');
 const pendingFinal=finalNode&&displayTasks.find(task=>task.node===finalNode);
 if(finalView&&finalContent){
  const settle=()=>requestAnimationFrame(()=>r19FinishStreamViewport(box,finalView,finalContent));
  if(pendingFinal)pendingFinal.onSettled=settle;
  else options.finalStreamReady=settle;
 }
 r19EnqueueDisplayRegex(displayTasks,currentSessionId,regexToken);
 if(restore)r19PrioritizeReadingBody(restore);
 window.__mimaR19RenderStats={count:messages.length,created,reused,durationMs:Math.round((performance.now()-start)*100)/100};
 window.MimaPerfDiagnostics?.mark('native_refresh',performance.now()-start,{created,reused,messages:messages.length});
 if(contextChange||created||prior.size!==messages.length||[...prior.keys()].some((id,i)=>messages[i]?.id!==id))window.MimaHistoryNavigator?.sync(currentSessionId,messages);
 return new Promise((resolve,reject)=>{
  let frame=0;
  const onHidden=()=>{if(document.hidden)place();};
  function place(){
  document.removeEventListener('visibilitychange',onHidden);
  if(frame)cancelAnimationFrame(frame);
  try{
  if(renderPass!==r19RefreshPass||renderedSessionId!==currentSessionId||renderedEpoch!==sessionNavigationEpoch){resolve(false);return;}
  if(renderedLayoutEpoch!==readingLayoutEpoch){
    history?.positioned(box,renderedSessionId);
    r19RenderState.positioned=true;
    resolve(false);return;
  }
  if(presentation?.windowed)history.prime(box,renderedSessionId,presentation.eager);
  history?.positioned(box,renderedSessionId);
  r19RenderState.positioned=true;
  if(userIntent!==r19StoryUserInteractionEpoch){resolve(false);return;}
  if(restore){
    if(r19ReadingRestore!==restore){resolve(false);return;}
    restore.started=true;
    if(restore.windowed){
     // Bring the primed row into the viewport while its display result is
     // pending. The stored in-message offset is used only with real geometry.
     if(!restore.appearanceReady||restore.node.dataset.mimaDisplayRegex==='pending')
      MimaHistoryNavigator.scrollByVisual(box,restore.node.getBoundingClientRect().top-box.getBoundingClientRect().top);
     r19PrioritizeReadingBody(restore);
    }
    r19ApplyReadingRestore(restore);
    resolve(true);return;
  }
  if(options.finalStreamView){
    // If display regex is pending, its own completion owns final restoration.
    // This avoids scrolling to a tiny placeholder before HTML expands.
    if(options.finalStreamReady)options.finalStreamReady();
  }
  else if(options.readerAnchor&&r19RestoreImmersiveAnchor(box,options.readerAnchor)){}
  else if(Number.isFinite(Number(options.scrollTop)))window.MimaScrollState.writeTop(box,Number(options.scrollTop),'renderPosition');
  else if(options.scrollToBottom!==false&&!readingMode&&(contextChange||oldBottom))window.MimaScrollState.bottom(box,'storyTail');
  else if(anchorId){const replacement=next.get(anchorId)?.el;if(replacement)MimaHistoryNavigator.scrollByVisual(box,replacement.getBoundingClientRect().top-box.getBoundingClientRect().top-anchorOffset);else window.MimaScrollState.writeTop(box,oldScroll,'renderRestore');}
  else window.MimaScrollState.writeTop(box,oldScroll,'renderRestore');
  if(!oldBottom&&options.scrollToBottom===false)window.MimaHistoryNavigator?.refreshProgress();
  resolve(true);
  }catch(error){reject(error);}
  }
  if(document.hidden)place();
  else {document.addEventListener('visibilitychange',onHidden);frame=requestAnimationFrame(place);}
 });
}

function renderPendingUserMessage(text){const box=qs('story-chat-box');if(!box)return;const div=document.createElement('article');div.className='message user-msg pending-user-message';div.dataset.msgId='pending_'+Date.now();const header=document.createElement('div');header.className='msg-header';header.textContent=`${currentUser()?.name||'你'} · 正在提交`;const content=document.createElement('div');content.className='msg-content tavern-story-content';appendRenderedContent(content,cleanCorruptText(text),false);div.append(header,content);box.appendChild(div);window.MimaScrollState.bottom(box,'storyTail')}
function mimaThinkingPanel(record,caption='模型 Thinking（上游返回）'){
    if(!record||typeof record!=='object')return null;
    const details=document.createElement('details');details.className='mima-thinking-panel';
    const summary=document.createElement('summary');summary.className='mima-thinking-summary';
    const secs=n=>Number.isFinite(n)?(n/1000).toFixed(2)+'s':null;
    const parts=[caption];
    if(record.observedThinkingMs!==null&&record.observedThinkingMs!==undefined)parts.push('观测推理段 '+secs(record.observedThinkingMs));
    else if(record.firstContentWaitMs!==null&&record.firstContentWaitMs!==undefined)parts.push('首字等待 '+secs(record.firstContentWaitMs));
    else if(record.totalResponseMs!==null&&record.totalResponseMs!==undefined)parts.push('完整响应等待 '+secs(record.totalResponseMs));
    if(Number.isFinite(record.reasoningTokens))parts.push('推理 '+record.reasoningTokens+' tokens');
    summary.textContent='🧠 '+parts.join(' · ');details.appendChild(summary);
    const content=document.createElement('div');content.className='mima-thinking-body';
    content.textContent=record.text||'上游未返回可查看的思考内容。这不等于模型没有进行内部推理。';
    details.appendChild(content);
    const note=document.createElement('div');note.className='mima-thinking-note';
    note.textContent=record.text?'这是上游提供的推理文本或摘要，不代表内部完整思维链。':'该接口没有提供 Thinking 文本。';
    if(record.timingNote)note.textContent+=' '+record.timingNote;
    if(Number(record.thoughtSnapshotsMerged)>0)note.textContent+=` 已合并 ${record.thoughtSnapshotsMerged} 次疑似累计/重复 Thinking 帧；这不代表删除了剧情正文。`;
    details.appendChild(note);return details;
}
function r19AppendMessageHeading(div,msg){
 const role=msg.role||'system',header=document.createElement('div');header.className='msg-header';
 const roleName=role==='user'?(currentUser()?.name||'你'):(role==='assistant'?(currentChar()?.name||'角色'):'系统');
 header.textContent=`${roleName}${msg.isEdited?' · 已编辑':''}${msg.metadata?.shortProtocolEdit?.state==='retained_incomplete'?' · 栏位待补':''}${msg.versions?.length?` · ${msg.versions.length} 个旧版本`:''}`;
 div.appendChild(header);
 if(role==='assistant'&&MimaStandalone.getApiConfig()?.showThinking!==false){
  const panel=mimaThinkingPanel(msg.metadata?.thinking);if(panel)div.appendChild(panel);
  for(const [i,item] of (msg.metadata?.thinkingContinuations||[]).entries()){
   const extra=mimaThinkingPanel(item,'续写 Thinking '+(i+1));if(extra)div.appendChild(extra);
  }
 }
}
function r19AppendMessageTools(div,msg){
 const role=msg.role||'system';if(role!=='user'&&role!=='assistant')return;
 const liveMsg=()=>currentSessionData?.messages?.find(m=>m.id===msg.id)||msg;
 const protocolRef=msg.metadata?.replyProtocolRef;
 const schema=protocolRef?currentSessionData?.displayProtocols?.find(row=>row.id===protocolRef)?.contract.schema:null;
 const tools=document.createElement('div');tools.className='msg-tools';
 tools.append(makeToolButton('复制原文',()=>copyStoryMessageText(liveMsg())),makeToolButton('编辑',()=>openMessageEditor(liveMsg(),false)),makeToolButton('从这里分支',()=>openMessageEditor(liveMsg(),true)),makeToolButton('删除',()=>deleteStoryMessage(liveMsg()),true));
 if(schema)tools.append(makeToolButton('短协议检查',()=>reviewShortProtocol(liveMsg())));
 if(role==='assistant'&&!schema&&(currentSessionData?.promptSettings?.outputContract?.requireHtml||currentSessionData?.promptSettings?.outputContract?.completeHtml))tools.append(makeToolButton('HTML检测 / 代码补全',()=>reviewStoryHtmlRepair(liveMsg())));
 if(role==='assistant'&&!schema&&currentSessionData?.promptSettings?.outputContract?.requireHtml)tools.append(makeToolButton('AI重排（另收费）',()=>reviewStoryAiHtmlRepair(liveMsg())),makeToolButton('查看重排草稿',()=>showHtmlRepairDraft(liveMsg())));
 if(role==='assistant'&&msg.versions?.length)tools.append(makeToolButton('看旧版本',()=>showVersions(liveMsg())));
 div.appendChild(tools);
}
function r19PatchMessageChrome(el,msg){
 const oldPanels=[...el.querySelectorAll(':scope > .mima-thinking-panel')];
 const oldHeader=el.querySelector(':scope > .msg-header'),oldTools=el.querySelector(':scope > .msg-tools');
 const next=document.createElement('div');r19AppendMessageHeading(next,msg);r19AppendMessageTools(next,msg);
 const panels=[...next.querySelectorAll(':scope > .mima-thinking-panel')];
 panels.forEach((panel,i)=>{panel.open=!!oldPanels[i]?.open;});
 oldHeader?.remove();oldPanels.forEach(panel=>panel.remove());oldTools?.remove();
 el.prepend(...[...next.children].filter(child=>!child.classList.contains('msg-tools')));
 const tools=next.querySelector(':scope > .msg-tools');if(tools)el.appendChild(tools);
}
function renderMessageToUI(msg,renderTarget=null,displayTasks=null){const box=renderTarget||qs('story-chat-box');const role=msg.role||'system';const div=document.createElement('article');div.className=`message ${role}-msg`;div.dataset.msgId=msg.id||'';r19AppendMessageHeading(div,msg);const transfer=role==='assistant'&&r19FinalNativeTransfer?.sessionId===currentSessionId&&msg.id===r19FinalNativeTransfer.messageId&&msg.metadata?.replyProtocolRef===r19FinalNativeTransfer.protocolRef&&String(msg.content||'').startsWith(r19FinalNativeTransfer.source)?r19FinalNativeTransfer:null;const content=transfer?.host||document.createElement('div');if(transfer)r19FinalNativeTransfer=null;const allowHtml=role==='assistant'&&currentSessionData?.renderMode==='safe_html';content.className=`msg-content tavern-story-content${allowHtml?' safe-html-content':''}`;const displaySessionId=currentSessionId,displaySource=String(msg.content||'');let displayText=displaySource;
// Never flash unfiltered text before the asynchronous display filter runs.
// No active rule: keep immediate rendering, including persona macro expansion.
const protocolRef=msg.metadata?.replyProtocolRef,resourceProtocolRef=msg.metadata?.displayResourceProtocolRef;
const schema=protocolRef?currentSessionData?.displayProtocols?.find(row=>row.id===protocolRef)?.contract.schema:null;
const needsDisplay=role==='assistant'&&MimaStandalone.hasActiveRegexForSession?.(displaySessionId,'display',protocolRef,msg.metadata?.displayAppliedPackIds);
const nativeProjection=allowHtml?MimaStandalone.nativeDisplayProjection(displaySessionId,displaySource,{protocolRef,protocolOwner:'history:'+displaySessionId+':'+msg.id}):null;
if(nativeProjection){r19PatchNativeProjection(content,nativeProjection,transfer?r19NativeHosts.get(content)?.token:r19RegexRenderToken());div.dataset.mimaDisplayRegex='ready';}
else if(needsDisplay&&displayTasks){
 div.dataset.mimaDisplayRegex='pending';content.textContent='正在应用显示正则…';
 displayTasks.push({node:div,content,sessionId:displaySessionId,messageId:msg.id,source:displaySource,allowHtml,protocolRef,resourceProtocolRef,appliedPackIds:msg.metadata?.displayAppliedPackIds});
}else if(needsDisplay){
 content.textContent='显示正则需要队列处理；请刷新剧情视图。';
}else{
 const immediate=role==='assistant'?MimaStandalone.resolveMacrosForSession(displaySessionId,displaySource):displaySource;
 const resources=resourceProtocolRef?MimaStandalone.protocolDisplayResources(displaySessionId,resourceProtocolRef):null;
 appendRenderedContent(content,cleanCorruptText(immediate),allowHtml,role==='assistant',{resources});
}
div.appendChild(content);
r19AppendMessageTools(div,msg);box.appendChild(div);
if(allowHtml&&div.dataset.mimaDisplayRegex!=='pending')window.MimaReadingPaper?.commit(content,displaySessionId,msg.id,r19RegexRenderToken());
return div}
async function copyStoryMessageText(message){
 if(!message)return toast('原消息已不存在，未复制任何内容');
 try{
  // Read the canonical message directly: no range selection across thousands
  // of rendered paragraphs, and no additional huge textarea is mounted on HTTPS.
  const original=String(message.content??'');
  await copyTextPortable(original);
  toast('已复制完整原文 · '+original.length.toLocaleString()+' 字符');
 }catch(error){
  console.warn('[Story copy] Clipboard rejected',error);
  toast('复制失败：'+(error?.message||'剪贴板不可用')+'；可使用剧情导出保存全文');
 }
}
function makeToolButton(text,fn,danger=false){const b=document.createElement('button');b.className=`tool-mini${danger?' danger':''}`;b.textContent=text;b.onclick=fn;return b}
async function reviewShortProtocol(message){
 const ticket=beginHtmlReview(),id=ticket.sessionId,path='/sessions/'+encodeURIComponent(id)+'/messages/'+encodeURIComponent(message.id)+'/short-protocol';
 const response=await fetchStory(path,'GET',null,false);
 if(!isCurrentHtmlReview(ticket,true))return;
 if(!response.success)return toast(response.msg);
 const {report,schema,expectedRevision}=response.data;
 if(schema.kind==='semantic')return reviewSemanticProtocol(message,response.data,ticket);
 const own=editorState={type:'short-protocol',sessionId:id,msg:message,saving:false};
 const body=qs('editor-body');body.replaceChildren();
 qs('editor-title').textContent='短协议检查';
 qs('editor-eyebrow').textContent=report.ok?'栏位齐全':'查看缺漏并修改原文栏位';
 const status=document.createElement('p');status.className='helper';status.setAttribute('role','status');
 status.textContent=report.ok?'已核对 '+report.records+' 条编号记录。':'发现 '+report.issues.length+' 处缺漏或格式错误。';
 const reportDetails=document.createElement('details');reportDetails.className='mima-settings-fold';
 const reportHeading=document.createElement('summary');reportHeading.textContent='检查结果';
 const issues=document.createElement('ul');
 for(const item of report.issues){
  const li=document.createElement('li');li.textContent=[item.line?'第 '+item.line+' 行':'',schema.pages[item.page]?.label,item.record?'记录 '+item.record:'',item.description].filter(Boolean).join(' · ');
  issues.append(li);
 }
 if(report.issues.length){reportDetails.append(reportHeading,issues);body.append(reportDetails);reportDetails.open=true;}
 const controls=document.createElement('div');controls.className='form-grid mima-protocol-fields';
 const addSelect=labelText=>{
  const label=document.createElement('label');label.className='form-label';
  const select=document.createElement('select');select.className='field';label.append(document.createTextNode(labelText),select);controls.append(label);return select;
 };
 const section=addSelect('栏目'),record=addSelect('记录'),field=addSelect('字段');
 const pageRows=Object.values(schema.pages).filter(page=>page.records.length);
 for(const page of pageRows)section.add(new Option(page.label,page.tag));
 const fields=document.createElement('div');fields.className='mima-protocol-values';
 const updateFields=()=>{
  const definition=schema.pages[section.value]?.records.find(row=>row.id===record.value);
  const original=report.pages.find(page=>page.tag===section.value)?.records.find(row=>row.id===record.value);
  fields.replaceChildren();if(!definition)return;
  const labels=original?.labels||definition.fields;
  const selected=Math.max(0,Math.min(labels.length-1,Number(field.value)||0));
  field.replaceChildren(...labels.map((label,i)=>new Option(label,String(i))));field.value=String(selected);
  field.disabled=!original;
  const indices=original?[selected]:labels.map((_,i)=>i);
  for(const i of indices){
   const label=document.createElement('label');label.className='form-label';
   const input=document.createElement('textarea');input.className='field textarea';input.rows=2;input.value=original?.fields[i]?.text||'';
   label.append(document.createTextNode(labels[i]),input);fields.append(label);
  }
 };
 const updateRecords=()=>{
  record.replaceChildren(...schema.pages[section.value].records.map(row=>new Option(row.id+' · '+row.fields[0],row.id)));
  updateFields();
 };
 section.onchange=updateRecords;record.onchange=()=>{field.value='0';updateFields();};field.onchange=updateFields;
 const first=report.issues.find(issue=>issue.page&&issue.record&&schema.pages[issue.page]?.records.some(row=>row.id===issue.record));
 if(first)section.value=first.page;updateRecords();
 if(first){record.value=first.record;updateFields();field.value=String(first.field??0);updateFields();}
 const toolbar=document.createElement('div');toolbar.className='toolbar';
 const preview=document.createElement('div');preview.className='msg-content tavern-story-content safe-html-content';
 let previewVersion=0;
 const action=(label,fn)=>{
  const button=document.createElement('button');button.type='button';button.className='ghost-btn';button.textContent=label;button.onclick=fn;toolbar.append(button);
 };
 const apply=async changes=>{
  if(editorState!==own||own.saving||id!==currentSessionId)return;
  own.saving=true;const save=qs('editor-save');save.disabled=true;
  try{
   const result=await fetchStory(path,'PATCH',{...changes,expectedRevision},false);
   if(!result.success){if(editorState===own)status.textContent=result.msg;return;}
   if(id===currentSessionId){currentSessionData=result.data.session;refreshChatBox({scrollToBottom:false});}
   if(editorState===own)closeEditor();
   toast(changes.action==='convert_html'?'已转换为 HTML，原短格式在旧版本中':result.data.report.ok?'已保存，栏位检查通过':'已保存，这条回复仍有其他栏位待补');
  }finally{own.saving=false;if(editorState===own)save.disabled=false;}
 };
 if(!report.ok)action('保留带缺漏的原文',()=>apply({action:'retain'}));
 action('显示预览',async()=>{
  const seq=++previewVersion;
  const ref=message.metadata.replyProtocolRef;
  own.previewController?.abort();
  const controller=own.previewController=new AbortController();
  try{
   const display=await MimaStandalone.applyRegexForSessionAsync(id,message.content,'display',null,{protocolRef:ref,signal:controller.signal});
   if(editorState!==own||id!==currentSessionId||seq!==previewVersion)return;
   preview.replaceChildren();
   appendRenderedContent(preview,display,currentSessionData?.renderMode==='safe_html',true,{resources:MimaStandalone.protocolDisplayResources(id,ref)});
  }catch(error){if(editorState===own&&seq===previewVersion&&!controller.signal.aborted)status.textContent=error.message;}
 });
 action('编辑原文',()=>openMessageEditor(message));
 if(report.ok)action('转存为 HTML',()=>{if(confirm('把本条回复存为展开的 HTML？当前短格式可从旧版本恢复。'))void apply({action:'convert_html'});});
 body.prepend(status);body.append(controls,fields,toolbar,preview);
 setupEditorButtons(null,()=>{
  const values=Array.from(fields.querySelectorAll('textarea'),input=>input.value);
  void apply(field.disabled?{action:'add_record',page:section.value,record:record.value,values}:
    {action:'replace_field',page:section.value,record:record.value,field:Number(field.value),value:values[0]});
 });
 qs('editor-save').textContent='保存栏位';showEditorModal();
}
function reviewSemanticProtocol(message,{report,schema,expectedRevision},ticket){
 const id=ticket.sessionId,path='/sessions/'+encodeURIComponent(id)+'/messages/'+encodeURIComponent(message.id)+'/short-protocol';
 const own=editorState={type:'short-protocol',sessionId:id,msg:message,saving:false},body=qs('editor-body');body.replaceChildren();
 qs('editor-title').textContent='语义标签检查';qs('editor-eyebrow').textContent='按记录与字段修改原文';
 const status=document.createElement('p');status.className='helper';const localIssues=report.localIssues||[];status.textContent=(report.ok?'已核对 '+report.records+' 条记录':'发现 '+report.issues.length+' 处'+(schema.local?'局部标签':'完整格式')+'缺漏或错误')+(localIssues.length?'；另有 '+localIssues.length+' 处局部标签提示，不影响完整格式检查':'');body.append(status);
 const list=document.createElement('ul');for(const item of [...report.issues,...localIssues]){const li=document.createElement('li');li.textContent=(item.localRoot?'局部标签 '+item.localRoot:(item.path||item.page||''))+' · '+item.description;list.append(li);}body.append(list);
 const record=document.createElement('select'),field=document.createElement('select'),value=document.createElement('textarea');
 record.className=field.className='field';value.className='field textarea';value.rows=4;
 for(const row of report.editableRows||report.recordRows)record.add(new Option(row.path+' · '+(row.fields.find(f=>f.name==='姓名')?.text||row.id.split(':').at(-1)),String(row.start)));
 const current=()=>(report.editableRows||report.recordRows).find(row=>row.start===Number(record.value));
 const changeField=()=>{const row=current();value.value=row?.fields.find(f=>f.name===field.value)?.text||'';};
 const changeRecord=()=>{field.replaceChildren(...(current()?.fields||[]).map(f=>new Option(f.name,f.name)));changeField();};
 record.onchange=changeRecord;field.onchange=changeField;changeRecord();
 const label=(text,el)=>{const l=document.createElement('label');l.className='form-label';l.append(document.createTextNode(text),el);return l;};
 body.append(label('记录（保留实际姓名）',record),label('命名字段',field),label('字段内容',value));
 const toolbar=document.createElement('div');toolbar.className='toolbar';body.append(toolbar);
 const apply=async changes=>{
  if(editorState!==own||own.saving||currentSessionId!==id)return;own.saving=true;
  try{const result=await fetchStory(path,'PATCH',{...changes,expectedRevision},false);if(!result.success)throw Error(result.msg);
   if(currentSessionId===id){currentSessionData=result.data.session;refreshChatBox({scrollToBottom:false});}if(editorState===own)closeEditor();toast('已保存原文与旧版本');
  }catch(error){if(editorState===own)status.textContent=error.message;}finally{own.saving=false;}
 };
 const action=(name,fn)=>{const b=document.createElement('button');b.type='button';b.className='ghost-btn';b.textContent=name;b.onclick=fn;toolbar.append(b);};
 const preview=document.createElement('div');preview.className='msg-content tavern-story-content safe-html-content';body.append(preview);
 const addPanel=document.createElement('details');addPanel.className='mima-settings-fold';const addTitle=document.createElement('summary');addTitle.textContent='补入一条实际记录';addPanel.append(addTitle);
 const parentChoice=document.createElement('select'),kindChoice=document.createElement('select'),addValues=document.createElement('div');parentChoice.className=kindChoice.className='field';
 const eligible=(report.containers||[]).filter(row=>schema.definitions[row.path].children.some(child=>schema.definitions[child.path].kind==='record'));
 const instances=new Map();for(const row of eligible){const number=(instances.get(row.path)||0)+1;instances.set(row.path,number);parentChoice.add(new Option(row.path.split('/').filter(Boolean).join(' / ')+' · 第'+number+'组',String(row.start)));}
 const updateAddValues=()=>{addValues.replaceChildren();const def=schema.definitions[kindChoice.value];if(!def)return;for(const fieldName of def.fields.length?def.fields:[def.tag]){const input=document.createElement('textarea');input.className='field textarea';input.rows=2;input.dataset.protocolField=fieldName;addValues.append(label(fieldName+(def.fieldRules?.[fieldName]?.required===false?'（可选）':''),input));}};
 const updateAddKinds=()=>{const row=eligible.find(row=>row.start===Number(parentChoice.value));kindChoice.replaceChildren(...(schema.definitions[row?.path]?.children||[]).filter(child=>schema.definitions[child.path].kind==='record').map(child=>new Option(schema.definitions[child.path].tag,child.path)));updateAddValues();};parentChoice.onchange=updateAddKinds;kindChoice.onchange=updateAddValues;updateAddKinds();
 const addButton=document.createElement('button');addButton.type='button';addButton.className='ghost-btn';addButton.textContent='保存这条记录';addButton.onclick=()=>apply({action:'add_record',parentStart:Number(parentChoice.value),recordPath:kindChoice.value,values:Object.fromEntries([...addValues.querySelectorAll('[data-protocol-field]')].map(input=>[input.dataset.protocolField,input.value]))});
 addPanel.append(label('补入栏目',parentChoice),label('记录类型',kindChoice),addValues,addButton);body.insertBefore(addPanel,toolbar);
 action('显示预览',async()=>{const controller=new AbortController();const text=await MimaStandalone.applyRegexForSessionAsync(id,message.content,'display',null,{protocolRef:message.metadata.replyProtocolRef,signal:controller.signal});if(editorState!==own)return;preview.replaceChildren();appendRenderedContent(preview,text,true,true,{resources:MimaStandalone.protocolDisplayResources(id,message.metadata.replyProtocolRef)});});
 action('编辑完整原文',()=>{closeEditor();openMessageEditor(message,false);});
 action('保留当前异常内容',()=>apply({action:'retain'}));
 if(report.ok)action('转存为 HTML',()=>apply({action:'convert_html'}));
 setupEditorButtons(null,()=>apply({action:'replace_field',nodeStart:Number(record.value),fieldName:field.value,value:value.value}));
 qs('editor-save').textContent='保存字段';showEditorModal();
}
function appendHtmlRepairDynamicFields(body,candidate){
    if(!Array.isArray(candidate.missingFields)||!candidate.missingFields.length)return;
    const alert=document.createElement('p');alert.className='helper';alert.textContent='模板中未经证明可继承的文字、注释、样式、CSS 选择器及状态属性都必须确认来源；旧例子不代表本轮事实。只会提交你明确填写并通过校验的值。';body.appendChild(alert);
    for(const field of candidate.missingFields){
        const wrap=document.createElement('div'),lab=document.createElement('label'),input=document.createElement('input');
        lab.className='form-label';lab.textContent=String(field.label||field.key)+'（原模板例子：'+String(field.previousExample||'')+'，非本轮真实值）';
        input.className='field';input.dataset.htmlDynamicKey=field.key;input.placeholder=field.kind==='css_selector'?'填写本轮 CSS 选择器（完整）':'填写本轮确认值';input.autocomplete='off';
        wrap.append(lab,input);body.appendChild(wrap);
    }
}
function readHtmlRepairDynamicFields(){const result={};for(const el of qs('editor-body').querySelectorAll('[data-html-dynamic-key]')){
    if(!el.value.trim())throw new Error('状态值尚未全部填写，请先确认本轮事实：'+el.dataset.htmlDynamicKey);
    result[el.dataset.htmlDynamicKey]=el.value.trim();
}return result;}
function htmlRepairError(result){
 const labels={E_HTML_SYNTAX:'HTML 标签残缺或交叉，原文已保留，可先尝试免费补全。',E_HTML_REPAIR_AMBIGUOUS:'原文含混合 HTML，无法只补闭合；可尝试 AI 重排或手动编辑。',E_HTML_TAG_CLOSURE_NOT_NEEDED:'原文不缺闭合标签；若要恢复缺少的模块，请绑定标准 HTML 模板。',E_HTML_REPAIR_BODY_SLOT_NOT_UNIQUE:'模板中找不到唯一正文容器，请检查正文容器选择器。',E_HTML_REPAIR_TEMPLATE_INCOMPLETE:'模板无法满足当前结构要求，请检查必需模块与选择器。',E_HTML_CONTRACT_SELECTOR_INVALID:'有无效的 CSS 选择器，请修正长剧情设置中的对应条目。'};
 return [labels[result.code],result.msg,result.details].filter(Boolean).join('；')+(result.code?' ['+result.code+']':'');
}
let htmlReviewSequence=0;
function beginHtmlReview(sessionId=currentSessionId){return {id:++htmlReviewSequence,sessionId,editor:editorState};}
function isCurrentHtmlReview(ticket,readOnly=false){return !!ticket&&ticket.id===htmlReviewSequence&&ticket.sessionId===currentSessionId&&ticket.editor===editorState&&(readOnly||!currentGenerationOwner());}
async function showHtmlRepairDraft(msg,fallback='',expectedId='',ownerSessionId=currentSessionId,ticket=null,recovery={}){
 ticket=ticket||beginHtmlReview(ownerSessionId);
 if(!isCurrentHtmlReview(ticket,true))return;
 const sessionId=ticket.sessionId,response=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(msg.id)}/html-repair/draft`,'GET',null,false);
 if(!isCurrentHtmlReview(ticket,true))return;
 const received=recovery.draft?.sessionId===sessionId&&recovery.draft?.messageId===msg.id?recovery.draft:null;
 if(!response.success&&!fallback&&!received)return toast('草稿读取未完成，原记录未修改：'+htmlRepairError(response));
 const saved=response.success?response.data:null,matching=expectedId&&saved?.id!==expectedId?null:saved,draft=matching||received;
 if(!draft&&!fallback)return toast('这条消息还没有未采纳的重排草稿。');
 const truncated=!draft&&recovery.truncated===true;
 editorState={type:'html_repair_draft',msg,sessionId};
 qs('editor-title').textContent='未采纳的 HTML 重排草稿';qs('editor-eyebrow').textContent='已收到 · 未写入剧情';
 const body=qs('editor-body');body.replaceChildren();
 const note=document.createElement('p');note.className='helper';note.textContent=truncated?'这里只收到被截断的返回片段，不是完整草稿；原剧情未修改。':draft?.reason||'返回文本未通过格式检查；原剧情未修改。';
 const area=document.createElement('textarea');area.className='field textarea tall';area.value=draft?.content||fallback;area.style.userSelect='text';
 const copy=document.createElement('button');copy.className='ghost-btn';copy.textContent=truncated?'复制返回片段':'复制完整草稿';copy.onclick=async()=>{try{await copyTextPortable(area.value);toast(truncated?'已复制返回片段':'已复制完整草稿');}catch(e){toast('复制失败：'+e.message);}};
 body.append(note,area,copy);
 if(draft?.persisted===false){
   const download=document.createElement('button');download.className='ghost-btn';download.textContent='下载完整草稿';download.onclick=async()=>{try{await downloadText('咪嘛馆-未保存的HTML重排草稿.txt',area.value);}catch(e){toast('下载未完成：'+e.message);}};body.append(download);
 }
 setupEditorButtons(null,()=>{if(currentSessionId!==sessionId)return toast('请回到原剧情再编辑。');if(currentGenerationOwner())return toast('当前生成尚未完成；可以先复制草稿，结束后再转入编辑。');openMessageEditor({...msg,content:area.value},false);});
 qs('editor-save').textContent='转入手动编辑（尚不保存）';showEditorModal();
}
async function reviewStoryHtmlRepair(msg){
 let ticket;
 try{
    if(!msg?.id||currentGenerationOwner())return toast('当前生成任务尚未完成，不能修复其消息。');
    const sessionId=currentSessionId,contract=currentSessionData?.promptSettings?.outputContract;
    if(!contract?.requireHtml&&!contract?.completeHtml)return toast('请先在长剧情设置中开启 HTML 完整性或结构检查。');
    ticket=beginHtmlReview(sessionId);
    const diagnostic=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(msg.id)}/html-repair/inspect`,'GET',null,false);
    if(!isCurrentHtmlReview(ticket))return;
    if(!diagnostic.success)return toast('检查未完成：'+htmlRepairError(diagnostic));
    const stages=diagnostic.data,valid=stages.canonical;
    if(valid.status==='config_error')return toast('选择器配置错误：'+valid.missing.join('；'));
    if(valid.ok){
      const rows=[['模型原文',stages.raw],['存档正文（输出处理后）',valid],['显示正则后',stages.display],['安全渲染后',stages.safe]];
      const faults=rows.filter(([,v])=>!v.ok);
      const renderNote=stages.renderMode!=='safe_html'?'；当前使用纯文本显示，可在外观设置中选择安全 HTML 显示':'';
      if(!faults.length&&!renderNote&&stages.presentation?.ok!==false)return toast('正文结构与状态栏样式检查通过。');
      editorState={type:'html_diagnostic',sessionId};qs('editor-title').textContent='HTML 分阶段检查';qs('editor-eyebrow').textContent='原剧情未修改';
      const body=qs('editor-body');body.replaceChildren();
      for(const [name,v] of rows){const line=document.createElement('p');line.textContent=name+'：'+(v.ok?'通过':v.missing.join('；'));body.appendChild(line);}
      const losses=stages.presentation?.losses||[];if(losses.length){const warning=document.createElement('p');warning.className='helper';warning.textContent='样式检查：'+losses.map(x=>x.reason+(x.name?'（'+x.name+'）':'')).join('；');body.appendChild(warning);}
      const tip=document.createElement('p');tip.className='helper';tip.textContent='存档结构已通过，补全不会改写正确原文。'+(!stages.safe.ok&&stages.display.ok?'原生安全显示移除了必需节点或属性，请调整模板选择器或使用受支持的结构。':'')+(stages.rules?.length?'请到正则设置检查显示规则：'+stages.rules.map(p=>p.name).join('、'):'')+renderNote;body.appendChild(tip);
      for(const item of stages.trace||[]){const p=document.createElement('p');p.textContent='结构首次变化的显示规则：'+item.name+'；'+item.missing.join('；');body.appendChild(p);}
      setupEditorButtons(null,()=>closeEditor());qs('editor-save').textContent='知道了';showEditorModal();return;
    }
    const result=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(msg.id)}/html-repair`,'POST',{},false);
    if(!isCurrentHtmlReview(ticket))return;
    if(!result.success)return toast('代码修复停止（未发送 API）：'+htmlRepairError(result));
    const candidate=result.data;
    editorState={type:'html_code_repair',msg,candidate,sessionId};
    qs('editor-title').textContent='HTML 免 API 代码补全 · 差异审阅';
    qs('editor-eyebrow').textContent='CODE GENERATED / UNCOMMITTED · 不生成新状态事实';
    const body=qs('editor-body');body.replaceChildren();
    const intro=document.createElement('p');intro.className='helper';intro.textContent=candidate.repairMode==='tag_closure'?'这里只在原文末尾追加缺少的闭合标签，不改动原有字符。确认后才保存，并保留原版本；取消不会修改剧情。':'下面是当前原文和按参考模板恢复的候选，保留可确认的现存正文与状态。缺失状态需要主人填写；确认后才保存，并保留原版本。';body.appendChild(intro);
    for(const [label,text] of [['原正文（不变）',candidate.oldContent],['候选 HTML（未提交）',candidate.proposedContent]]){
      const title=document.createElement('label');title.className='form-label';title.textContent=label;
      const area=document.createElement('textarea');area.className='field textarea tall';area.readOnly=true;area.value=text;area.style.userSelect='text';body.append(title,area);
    }
    appendHtmlRepairDynamicFields(body,candidate);
    setupEditorButtons(null,()=>approveStoryHtmlRepair());
    qs('editor-save').textContent='确认应用代码修复';showEditorModal();
 }catch(error){if(!ticket||isCurrentHtmlReview(ticket))toast('HTML 检查未完成：'+(error.message||error));}
}
async function reviewStoryAiHtmlRepair(msg){
    if(!msg?.id||currentGenerationOwner())return toast('当前生成未结算，请先完成原任务。');
    const contract=currentSessionData?.promptSettings?.outputContract;
    if(!contract?.requireHtml||!contract.templateMessageId||!contract.bodySelector)
      return toast('请先绑定 HTML 标准模板和唯一正文槽，再使用 AI 重排。');
    if(!confirm('只有混合 HTML 等代码不能直接恢复、且正文可逐字核验时才尝试。优先使用免费代码补全。这是额外的付费模型请求，明确确认后最多请求一次，不会自动重试。费用取决于当前配置的网关费率，无法在此可靠报价。若原文/模板不能逐字验证，结果会被拒收，仍可能产生一次费用。继续吗？'))return;
    const sessionId=currentSessionId;
    const ticket=beginHtmlReview(sessionId);
    const response=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(msg.id)}/html-repair/ai`,'POST',{confirmedCharge:true},false);
    if(!isCurrentHtmlReview(ticket))return;
    if(!response.success){toast('AI 重排未采纳：'+htmlRepairError(response));if(response.repairDraftId||response.partialDraft||response.recoveryDraft)await showHtmlRepairDraft(msg,response.partialDraft||'',response.repairDraftId||response.recoveryDraft?.id||'',sessionId,ticket,{draft:response.recoveryDraft,truncated:response.partialDraftTruncated});return;}
    const candidate=response.data;
    editorState={type:'html_code_repair',msg,candidate,sessionId};
    qs('editor-title').textContent=response.data.apiRequests===0?'免费代码修复 · 本次未发送 API':'AI HTML 重排 · 逐字核验通过 · 未提交';
    qs('editor-eyebrow').textContent=response.data.apiRequests===0?'未发送 API · 未修改剧情':'单次重排返回 · 尚未保存';
    const body=qs('editor-body');body.replaceChildren();
    const note=document.createElement('p');note.textContent=(response.data.apiRequests===0?'本次由本机代码免费修复，没有发送模型请求。':'模型仅完成排版，正文逐字文本、已有状态与模板结构通过了代码核验。')+'确认后才写入，原始模型回复与版本保留。';body.appendChild(note);
    for(const [label,text] of [['现有正文',candidate.oldContent],['AI 排版候选',candidate.proposedContent]]){
      const title=document.createElement('label');title.className='form-label';title.textContent=label;
      const area=document.createElement('textarea');area.className='field textarea tall';area.readOnly=true;area.value=text;body.append(title,area);
    }
    appendHtmlRepairDynamicFields(body,candidate);
    setupEditorButtons(null,()=>approveStoryHtmlRepair());
    qs('editor-save').textContent='确认应用已验证排版';showEditorModal();
}
async function approveStoryHtmlRepair(){
    const e=editorState;if(e?.type!=='html_code_repair')return;
    if(!confirm('确定应用这份经主人确认状态值的 HTML 修复？原回复仍会在旧版本中保留。'))return;
    let dynamicValues;try{dynamicValues=readHtmlRepairDynamicFields();}catch(err){return toast(err.message);}
    const result=await fetchStory(`/sessions/${encodeURIComponent(e.sessionId)}/messages/${encodeURIComponent(e.msg.id)}/html-repair/approve`,'POST',{candidateId:e.candidate.id,dynamicValues},false);
    if(!result.success)return toast('代码修复未能提交：'+htmlRepairError(result));
    if(currentSessionId===e.sessionId){currentSessionData=result.data;if(editorState===e)closeEditor();refreshChatBox();}
    toast('主人已批准代码修复；原始模型回复及旧版本保留。');
}
function openMessageEditor(msg,truncateAfter=false){editorState={type:'message',msg,truncateAfter,sessionId:currentSessionId};qs('editor-title').textContent=truncateAfter?'编辑并从这里建立新时间线':'编辑消息';qs('editor-eyebrow').textContent='STORY MESSAGE（剧情消息）';qs('editor-body').innerHTML=`<label class="form-label" for="message-edit-content">消息内容</label><textarea id="message-edit-content" class="field textarea tall">${escapeHtml(msg.content||'')}</textarea>${msg.role==='user'?'<label class="mima-template-choice"><input type="checkbox" id="message-reinterpret-semantic">这次按当前语义模式重新解释（不勾选则保留这条消息原有模式）</label>':''}${truncateAfter?'<p class="helper">保存后，这条消息之后的旧剧情会进入 archivedBranches（归档分支），不会直接丢失。</p>':'<p class="helper">如果这是角色错误输出，也可以直接删除这一条；删除只影响当前剧情历史，不会删除角色卡、预设或其他资料库。</p>'}`;setupEditorButtons(truncateAfter?null:()=>deleteStoryMessage(msg),saveMessageEditor);showEditorModal()}
async function saveMessageEditor(){
    const e=editorState;if(e?.type!=='message'||!e.sessionId)return;
    const {msg,truncateAfter,sessionId}=e,content=qs('message-edit-content')?.value||'';
    const res=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(msg.id)}`,'PATCH',{content,truncateAfter,reinterpretSemantic:qs('message-reinterpret-semantic')?.checked===true});
    if(!res.success)return toast(res.msg||'编辑失败');
    if(currentSessionId!==sessionId||editorState!==e){toast('原剧情编辑已保存；当前阅读剧情未改变');return;}
    currentSessionData=res.data;closeEditor();refreshChatBox();
    if(truncateAfter&&msg.role==='user'&&confirm('现在从这条玩家消息重新生成后续吗？'))await triggerChat('','regenerate');
}
async function deleteStoryMessage(msg){
    if(!currentSessionId||!msg?.id)return;
    if(currentGenerationOwner())return toast('本剧情正在生成中，请先停止或等待本轮完成后再删除历史消息。');
    const who=msg.role==='assistant'?(currentChar()?.name||'角色'):(currentUser()?.name||'你');
    const preview=String(msg.content||'').replace(/\s+/g,' ').slice(0,72);
    if(!confirm(`确定删除 ${who} 的这条历史消息吗？${preview?`

${preview}${String(msg.content||'').length>72?'…':''}`:''}

它会从当前剧情上下文中移除；为了误删恢复，咪嘛馆只在本 Session 的 deletedMessages 回收记录中保留一份隐藏副本。`))return;
    const sessionId=currentSessionId,storyBox=qs('story-chat-box'),preservedScrollTop=storyBox?.scrollTop??0;
    const res=await fetchStory(`/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(msg.id)}`,'DELETE');
    if(!res.success)return toast(res.msg||'删除消息失败');
    if(currentSessionId===sessionId){currentSessionData=res.data;
      if(editorState?.type==='message'&&editorState.msg?.id===msg.id)closeEditor();
      refreshChatBox({scrollTop:preservedScrollTop});}
    await refreshSessionSummaryList();
    toast(currentSessionId===sessionId?'这条历史消息已删除':'原剧情消息已删除；当前剧情未改变');
}
function showVersions(msg){
    editorState={type:'versions',msg,sessionId:currentSessionId,expectedContent:msg.content,expectedVersionCount:arr(msg.versions).length};
    qs('editor-title').textContent='旧版本';qs('editor-eyebrow').textContent='MESSAGE VERSIONS（消息旧版本）';
    const body=qs('editor-body');body.innerHTML=arr(msg.versions).map((v,i)=>({v,i})).reverse().map(({v,i})=>`<div class="entry-card"><div class="entry-meta">${escapeHtml(v.reason||'version（版本）')} · ${escapeHtml(v.time||'')}</div><div style="white-space:pre-wrap;line-height:1.6;margin-top:8px">${escapeHtml(v.content||'')}</div><button type="button" class="tool-mini" data-version-index="${i}">恢复这一版</button></div>`).join('');
    body.querySelectorAll('[data-version-index]').forEach(button=>button.addEventListener('click',()=>restoreMessageVersion(Number(button.dataset.versionIndex))));
    setupEditorButtons(null,closeEditor);qs('editor-save').textContent='关闭';showEditorModal();
}
async function restoreMessageVersion(index){
    const edit=editorState;if(edit?.type!=='versions'||!edit.msg?.id)return;
    if(generationOwners.has(edit.sessionId))return toast('本剧情正在生成，请先停止或等待完成。');
    const res=await fetchStory(`/sessions/${encodeURIComponent(edit.sessionId)}/messages/${encodeURIComponent(edit.msg.id)}/versions/${index}/restore`,'POST',{expectedContent:edit.expectedContent,expectedVersionCount:edit.expectedVersionCount});
    if(!res.success)return toast(res.msg||'版本恢复失败');
    if(currentSessionId===edit.sessionId){currentSessionData=res.data;closeEditor();refreshChatBox();}
    await refreshSessionSummaryList();toast('版本已恢复，原当前版本也已归档。');
}
let storyInlineMarkdownErrorLogged=false;
function appendProseText(parent,text,inlineMarkdown=false){
    const raw=String(text??'').replace(/\r\n?/g,'\n');if(!raw.trim())return;
    const chunks=raw.split(/\n{2,}/);
    chunks.forEach(chunk=>{
        if(!chunk.trim())return;
        const p=document.createElement('div');p.className='story-prose story-paragraph';
        const prose=chunk.trim();
        if(inlineMarkdown){
            try{
                if(typeof window.MimaCompatMarkdown?.renderStoryInline!=='function')throw new Error('Markdown 正文渲染模块未加载');
                window.MimaCompatMarkdown.renderStoryInline(p,prose);
            }catch(error){
                if(!storyInlineMarkdownErrorLogged){console.error('咪嘛馆正文 Markdown 渲染失败，保留原文展示',error);storyInlineMarkdownErrorLogged=true;}
                p.textContent=prose;
            }
        }else p.textContent=prose;
        parent.appendChild(p);
    });
}
function parseBondMeterPercent(text){
    const raw=String(text||'').replace(/\s+/g,' ').trim();
    if(!raw)return null;
    let match=raw.match(/(-?(?:\d+(?:\.\d+)?|\.\d+))\s*\/\s*(-?(?:\d+(?:\.\d+)?|\.\d+))/);
    if(match){
        const current=Number(match[1]),maximum=Number(match[2]);
        if(Number.isFinite(current)&&Number.isFinite(maximum)&&maximum>0)return Math.max(0,Math.min(100,current/maximum*100));
    }
    match=raw.match(/(-?(?:\d+(?:\.\d+)?|\.\d+))\s*%/);
    if(match){
        const numeric=Number(match[1]);
        if(Number.isFinite(numeric))return Math.max(0,Math.min(100,numeric));
    }
    return null;
}
function hydrateSafeHtmlDynamicMeters(root){
    if(!root?.querySelectorAll)return;
    for(const meter of root.querySelectorAll('.mima-meter')){
        const fill=meter.querySelector('.mima-meter-fill');
        if(!fill)continue;
        let percent=null;
        const declared=String(fill.style?.getPropertyValue?.('--value')||'').trim();
        const declaredMatch=declared.match(/^(-?(?:\d+(?:\.\d+)?|\.\d+))%$/);
        if(declaredMatch){
            const numeric=Number(declaredMatch[1]);
            if(Number.isFinite(numeric))percent=Math.max(0,Math.min(100,numeric));
        }
        // v1.1.10 fallback: historical/model-generated BOND HTML often carries
        // only the visible "85 / 100" number and no inline --value at all.
        // Derive the bounded visual width from that already-visible value.
        const numberNode=meter.querySelector('.mima-meter-number');
        const fromNumber=parseBondMeterPercent(numberNode?.textContent||'');
        if(fromNumber!==null)percent=fromNumber;
        if(percent===null)continue;
        const safeValue=`${percent}%`;
        fill.style.setProperty('--value',safeValue);
        // Inline !important is intentional here: the value is code-derived and
        // bounded, and it must survive user CSS rules that also use !important.
        fill.style.setProperty('width',safeValue,'important');
    }
}
function storyHtmlScope(node){
 if(!node.dataset.mimaHtmlScope)node.dataset.mimaHtmlScope='mima_'+Math.random().toString(36).slice(2,12);
 return node.dataset.mimaHtmlScope;
}
function appendStoryDisplayPart(node,part,scope,context,inlineMarkdown,options={}){
    const fragment=(options.displayCompiler||MimaStoryDisplay).cleanFragment(part,scope,context,{shared:options.shared!==false});
    hydrateSafeHtmlDynamicMeters(fragment);
    let prose='';
    const flush=()=>{if(prose.trim())appendProseText(node,prose,inlineMarkdown);prose='';};
    for(const child of [...fragment.childNodes]){
        if(child.nodeType===Node.TEXT_NODE){prose+=child.nodeValue||'';continue;}
        if(child.nodeType===Node.ELEMENT_NODE&&child.tagName==='BR'){prose+='\n';continue;}
        flush();node.appendChild(child);
    }
    flush();
}
function appendSafeHtmlWithProse(node,text,inlineMarkdown=false,options={}){
 const host=options.host||node,scope=storyHtmlScope(host);
 const compiler=options.displayCompiler||MimaStoryDisplay;
 const part=compiler.parseFragment(cleanCorruptText(text),options);
 const context=compiler.createContext([part]);
 compiler.scopeHost(host,context,{shared:options.shared!==false});
 appendStoryDisplayPart(node,part,scope,context,inlineMarkdown,options);
 return context;
}
function appendRenderedContent(node,text,allowHtml=false,inlineMarkdown=false,options={}){
 if(allowHtml)return appendSafeHtmlWithProse(node,text,inlineMarkdown,options);
 appendProseText(node,text,inlineMarkdown);
}
function sanitizeSafeInlineStyle(styleText){
    const kept=[];
    for(const declaration of String(styleText||'').split(';')){
        const colon=declaration.indexOf(':');
        if(colon<=0)continue;
        const name=declaration.slice(0,colon).trim().toLowerCase();
        const value=declaration.slice(colon+1).trim();
        // Safe HTML deliberately does NOT allow arbitrary inline CSS. The one
        // legacy dynamic status value we preserve is the BOND meter percentage.
        if(name==='--value'){
            const match=value.match(/^(-?(?:\d+(?:\.\d+)?|\.\d+))%$/);
            if(!match)continue;
            const numeric=Math.max(0,Math.min(100,Number(match[1])));
            if(Number.isFinite(numeric))kept.push(`--value:${numeric}%`);
        }
    }
    return kept.join(';');
}
// Preserve benign template CSS only inside its own story message. Unlike an
// unscoped <style> in the host page, these rules cannot restyle other messages,
// the composer, settings, or the app shell. Unsafe/network CSS is stripped by
// the existing shared CSSOM sanitizer before scoped reconstruction.
function scopedStoryCss(raw,scope){return MimaStoryDisplay.compileCss(raw,scope);}
function sanitizeAllowedHtml(html,htmlScope='',asFragment=false){
 const scope=htmlScope||'mima_detached';
 if(asFragment)return MimaStoryDisplay.compile(cleanCorruptText(html),scope);
 // Structure inspectors use source IDs; mounted elements use message-local IDs.
 const view=MimaStoryDisplay.inspectionHtml(cleanCorruptText(html),scope);return view.html;
}

function restoreLegacyFont({syncSelection=true}={}){
    const url=localStorage.getItem(LEGACY_FONT_URL_KEY);
    const tag=qs('legacy-url-font-style')||document.createElement('style');
    tag.id='legacy-url-font-style';if(!tag.isConnected)document.head.appendChild(tag);
    if(!url){if(tag.textContent)tag.textContent='';if(syncSelection)MimaFontManager?.applySelected?.();return;}
    const family=(localStorage.getItem(LEGACY_FONT_FAMILY_KEY)||'MimaUrlFont').replace(/['"\\;\n\r{}]/g,'');
    const fmt=fontFormat(url);
    // Register the font resource only. FontManager owns both independent
    // variables and chooses an explicit story-library font over this fallback.
    const safeUrl=String(url).replace(/[\n\r"'\\]/g,'');
    const cssFile=safeUrl.includes('fonts.googleapis.com')||safeUrl.endsWith('.css');
    const legacyInUse=!MimaFontManager?.getSelected?.('story')||MimaFontManager?.getSelected?.('ui')===family||MimaFontManager?.fontReferencedByAppearance?.(family);
    const css=cssFile?(legacyInUse?`@import url('${safeUrl}');`:''):`@font-face{font-family:'${family}';src:url('${safeUrl}')${fmt?` format('${fmt}')`:''};font-display:swap;}`;
    if(tag.textContent!==css)tag.textContent=css;
    if(syncSelection)MimaFontManager?.applySelected?.();
}

// Expose inline handlers
Object.assign(window,{setAutoFontPreview,demoMimaFeedbackAnimation,setSessionListMode,mimaExpandAppearancePreview,mimaAppearanceFoldChanged,recheckCssRecovery,exitCssSafetyMode,setMimaFeedbackPreference,chooseMimaFeedbackSound,previewMimaFeedbackSound,resetMimaFeedbackSound,openMimaReleaseNotice,closeMimaReleaseNotice,setMimaReleaseNoticeOptOut,openGenerationTaskViewer,closeGenerationTaskViewer,copyGenerationTaskViewerText,downloadGenerationTaskViewerText,importCurrentSessionAsSettingTemplate,chooseIndependentTemplate,saveIndependentTemplate,copyIndependentTemplate,setIndependentTemplateDefault,deleteIndependentTemplate,setImmersiveReading,saveCurrentSettingTemplate,duplicateSettingTemplate,setDefaultSettingTemplate,deleteSettingTemplate,exportSettingTemplate,importSettingTemplate,refreshSettingTemplateChoices,renderSettingTemplatePreview,newSessionTemplateChoiceChanged,manualRollingSummary,mimaFilterLibrary,mimaToggleFavorite,goPhone,openDrawer,closeDrawer,openSettings,closeSettings,switchSettingsTab,choosePngResourceInspection,playInspectedPngInCompat,savePngSelectedResources,exportPngInspection,openNewSessionModal,closeNewSessionModal,createSession,deleteCurrentSession,exportCurrentSession,exportStoryTranscript,chooseSessionImport,toggleDirector,saveRoleMounts,mountMask,insertCharacterOpening,openMaskEditor,choosePersonaImport,exportMask,toggleWorldbookMount,openWorldbookEditor,addWorldbookEntry,removeWorldbookEntry,chooseWorldbookImport,exportWorldbook,togglePreset,openPresetEditor,toggleRegexPack,openRegexPackEditor,addRegexRule,removeRegexRule,testRegexDraft,chooseRegexImport,exportRegexPack,openCustomProtocolEditor,importExampleTagFormat,saveContextSettings,saveMemorySettings,saveCoreMemoryEdit,generateCoreMemory,generateFactMemories,loadMemoryModels,selectMemoryModel,startFactMemoryEdit,cancelFactMemoryEdit,saveFactMemoryEdit,toggleMergeFactSelection,previewFactMemoryMerge,cancelFactMemoryMerge,confirmFactMemoryMerge,undoFactMemoryMerge,clearCoreMemory,deleteFactMemory,clearAllFactMemories,revokeRollingMemory,restoreRollingMemory,discardMemoryCandidate,setCoreMemoryTarget,syncFactMemoryScope,stopMemorySummary,exportWholeLibrary,chooseLibraryImport,saveFullSettingsSnapshot,restoreSavedSettingsSnapshot,cleanupSettingsSnapshotStaging,cleanupSettingsJsonTemp,resumeSettingsJsonTemp,exportFullSettingsBackup,chooseFullSettingsImport,chooseFontImport,changeFont,deleteLocalFont,saveUrlFont,activateUrlFont,removeUrlFont,toggleSafeHtml,applyLegacyUrlFont,openCssPresetEditor,mimaLoadLargeCssForEdit,stopAtelierAndRestoreCss,applyCssPreset,unapplyCss,emergencyDisableCss,reenableCss,duplicateCssPreset,deleteCssPreset,chooseCssImport,exportCssPreset,copyDefaultCss,exportDefaultCss,forkDefaultCss,saveApiSettings,loadApiModels,testApiConnection,chooseApiImport,syncApiModelSelect,apiIdentityDraftChanged,syncTemperature,updateStoryTypography,resetStoryTypography,setAppearancePreviewSurface,setBuiltInTheme,setMimaColorMode,dismissGenerationPanel,previewFailedGenerationRaw,recoverFailedGenerationRaw,repairFailedGenerationHtml,retryFailedGeneration,retryGenerationReconciliation,resumeStoryStreamFollow,refreshPromptInspector,closeEditor,deleteStoryMessage,sendMsg,regenerateMsg,regenerateCurrentMsg,continueMsg,autoAdvance,restoreMessageVersion,stopGeneration,abandonUnknownGeneration,toggleGenerationPanelMinimize,restoreGenerationPanel,saveGenerationContextAndPreview,resumeGenerationAfterCapacityPreview});


window.MimaPlayTools?.register('native',{
 capture:()=>currentSessionId?{id:currentSessionId,epoch:nativePlayEpoch}:null,
 host:()=>qs('story-chat-box'),theaterIds:()=>currentSessionData?.theaterCardIds||[],
 isBusy:()=>generationOwners.has(currentSessionId),draft:()=>qs('story-input')?.value||'',
 context:()=>({user:currentUser()?.name||'你',char:currentChar()?.name||'角色'}),
 expand:body=>MimaCompatQuickReply.expand(String(body),{user:currentUser()?.name||'你',char:currentChar()?.name||'角色',input:qs('story-input')?.value||''}),
 fill:body=>{qs('story-input').value=body;autoResizeInput();r19ComposerInput();},
 send:(body,ticket,options={})=>{if(currentSessionId!==ticket.id||nativePlayEpoch!==ticket.epoch)throw Error('剧情已切换，未发送');return triggerChat(body,'send',{preserveComposer:true,expectedSessionId:ticket.id,onAccepted:options.onAccepted});},
 messages:async ticket=>{const r=await fetchStory(`/sessions/${encodeURIComponent(ticket.id)}/canonical-view`);if(!r.success)throw Error(r.msg);return r.data.messages.map(m=>({id:m.id,role:m.role,content:m.content}));},
 mount:async(ids,ticket)=>{if(currentSessionId!==ticket.id||nativePlayEpoch!==ticket.epoch)throw Error('剧情已切换');const saved=await patchCurrent({theaterCardIds:ids},true);if(!saved)throw Error('挂载未保存，原配置保留');refreshChatBox();},
 reload:()=>loadAll()
});

let assistantResourceEpoch=0,assistantResourceHead=0;
async function syncAssistantResources(target={}){
 const ticket=++assistantResourceEpoch,owner=currentSessionId,navigation=sessionNavigationEpoch;
 const resources=await fetchStory('/resources/display-snapshot');
 const fresh=owner?await fetchStory('/sessions/'+encodeURIComponent(owner)+'/canonical-view'):null;
 if(ticket!==assistantResourceEpoch)return {status:'SUPERSEDED'};
 if(!resources.success||!resources.data||resources.data.storeRevision<Number(target.storeRevision||0))
  throw Error(resources.msg||'资源已提交，尚未读取到提交版本');
 const state=resources.data;
 if(state.storeRevision<assistantResourceHead)return {status:'SUPERSEDED'};
 assistantResourceHead=state.storeRevision;
 r19AcceptRegexLibrary(state.regexPacks);
 presets=state.presets;regexPacks=state.regexPacks;
 replaceCssCatalog(state.cssPresets);
 if(owner===currentSessionId&&navigation===sessionNavigationEpoch){
  if(target.requireSession&&owner&&(!fresh?.success||fresh.data?.id!==owner||Number(fresh.data.recordRevision)<Number(currentSessionData?.recordRevision||0)))throw Error(fresh?.msg||'当前剧情尚未刷新到已提交版本');
  if(fresh?.success&&Number(fresh.data.recordRevision)>=Number(currentSessionData?.recordRevision||0))currentSessionData=fresh.data;
  if(owner){refreshHeader();refreshChatBox({scrollToBottom:false});}
 }
 await refreshSessionSummaryList();
 if(ticket!==assistantResourceEpoch)return {status:'SUPERSEDED'};
 if(isSettingsOpen())await renderSettings();
 window.MimaAssistantStudio?.syncCssCatalog?.();
 window.MimaNovelStudio?.syncCssCatalog?.(cssPresets);
 return applyCustomCss();
}
window.MimaTavernBridge={
    reloadDisplayPreferences:()=>applyMimaUiDensity({reload:true}),
    getSessionId:()=>currentSessionId,
    getCssTarget:()=>({id:currentSessionId,epoch:sessionNavigationEpoch}),
    applyCssPreset:applySavedCssResource,
    getSession:()=>currentSessionData?clone(currentSessionData):null,
    getPresets:()=>clone(presets),
    getRegexPacks:()=>clone(regexPacks),
    getCssPresets:()=>clone(cssPresets),
    getThemeSettings:()=>clone(MimaStandalone.getThemeSettings?.()||{theme:'default'}),
    setThemeSettings:async theme=>(await fetchStory('/theme','PATCH',typeof theme==='string'?{theme}:theme)).data,
    compileCustomCss:(preset,surface)=>compileCustomCss(preset,surface),
    patchCurrent:async patch=>patchCurrent(patch,true),
    syncResources:syncAssistantResources,
    reload:async()=>{await reloadCssLibrary();return await applyCustomCss();},
    openSettings:tab=>openSettings(tab),
    refreshChat:()=>refreshChatBox()
};

// Startup is a distinct read-only admission stage. On failure, never treat
// an unverified IndexedDB read or failed render as a new empty library.
// A manual repeat executes the SAME startup chain; it is not an automatic
// retry and never performs initialization writes or clears user data.
let mimaStartupPending=false, mimaStartupBound=false, mimaStartupReady=false;
function showMimaStartupFailure(stage,error){
    const issue={kind:'mima_startup_read_failure',stage,code:String(error?.code||error?.name||'E_STARTUP_UNKNOWN').slice(0,120),
        message:String(error?.message||error||'未知错误').slice(0,1600),occurredAt:new Date().toISOString(),
        pageVersion:'20261023-r19-startup-asset-1',failureHandlerWroteCanonicalState:false,
        storeScriptAvailable:typeof window.MimaLocalStore?.loadState==='function'};
    let panel=document.getElementById('mima-startup-failure');
    if(!panel){
        panel=document.createElement('section');panel.id='mima-startup-failure';
        panel.setAttribute('role','alert');
        panel.style.cssText='position:fixed;z-index:2147483646;inset:0;overflow:auto;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(15,16,24,.94);color:#f8f8fb;font:15px/1.65 system-ui,sans-serif';
        panel.innerHTML='<div style="width:min(520px,100%);padding:24px;background:#292c37;border:1px solid #71778d;border-radius:14px"><h2 style="font-size:20px;margin:0 0 12px">咪嘛馆暂时无法载入资料库</h2><p>咪嘛馆刚刚没能读到资料，先别担心，已有存档不会被当成空资料覆盖。<strong>如果只是页面资源没加载好，刷新一下就好啦。</strong>若刷新后还是失败，请先导出错误诊断，不要清除网站数据。</p><pre id="mima-startup-error" style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:30vh;overflow:auto"></pre><div style="display:flex;gap:12px;flex-wrap:wrap"><button type="button" id="mima-startup-export">导出错误诊断</button><button type="button" id="mima-startup-retry">再试一次读取</button><button type="button" id="mima-startup-reload">刷新页面（保留存档）</button></div></div>';
        document.body.appendChild(panel);
        panel.querySelector('#mima-startup-export').addEventListener('click',()=>{
            const payload=JSON.stringify(panel.mimaLastIssue,null,2);
            if(typeof window.MimaFileExport?.save==='function'){window.MimaFileExport.save('mima-startup-failure.json',payload,'application/json;charset=utf-8');return;}
            const file=new Blob([payload],{type:'application/json;charset=utf-8'}),url=URL.createObjectURL(file);
            const link=document.createElement('a');link.href=url;link.download='mima-startup-failure.json';document.body.append(link);link.click();link.remove();
            setTimeout(()=>URL.revokeObjectURL(url),1000);
        });
        panel.querySelector('#mima-startup-reload').addEventListener('click',()=>window.location.reload());
        panel.querySelector('#mima-startup-retry').addEventListener('click',()=>{
        if(typeof window.MimaStandalone?.init!=='function'||typeof window.MimaLocalStore?.loadState!=='function'){
                // A missing classic script cannot be restored by reading IndexedDB again.
                // User-initiated page reload re-fetches deployed scripts; no data reset.
                window.location.reload();return;
            }
            void mimaBoot();
        });
    }
    panel.mimaLastIssue=issue;
    panel.querySelector('#mima-startup-error').textContent=`阶段：${issue.stage}\n错误：${issue.code}\n${issue.message}`;
    panel.style.display='flex';
}
async function mimaBoot(){
    if(mimaStartupPending||mimaStartupReady)return;
    mimaStartupPending=true;
    let stage='init_local_state';
    try{
        // An absent script is an asset/deployment error, never missing user data.
        // Do not invoke a method on an undefined global and mislabel it as IDB corruption.
        if(typeof window.MimaLocalStore?.loadState!=='function'){
            const missing=new Error('E_STARTUP_STORE_SCRIPT_MISSING: 本地存储脚本未成功加载；请核对 local-store.js 请求和部署资源版本。原始资料库未读取、未清空。');
            missing.code='E_STARTUP_STORE_SCRIPT_MISSING';throw missing;
        }
        await MimaStandalone.init();
        cssCanonicalReady=true;
        if(!window.MimaCssMigrationReadOnly){await reconcileCssDisableIntents();await reconcileCssRecovery();}
        stage='bind_application';
        if(!mimaStartupBound){
            const inputIds=['story-input','session-file-input','png-inspector-input','persona-file-input','worldbook-file-input','regex-file-input','font-file-input','css-file-input','api-config-file-input','library-file-input','full-settings-file-input'];
            const missing=inputIds.filter(id=>!qs(id));
            if(missing.length)throw new Error('E_STARTUP_MISSING_CONTROLS: '+missing.join(','));
            applyStoryTypography();applyFontWeightPrefs();
            // The manager's init() owns the selected-font activation. Calling it
            // here as well used to start the same IDB/FontFace work twice on boot.
            restoreLegacyFont({syncSelection:false});
            // Font indexing is deliberately not awaited before input controls are bound.
            void MimaFontManager.init().then(records=>{fontRecords=records;}).catch(e=>console.warn('本地字体库启动失败',e));
            qs('story-input').addEventListener('input',()=>{r19ComposerInput();scheduleComposerResize();});
            qs('mima-compose-expanded-input')?.addEventListener('input',mimaExpandedComposerInput);
            qs('mima-compose-expanded-input')?.addEventListener('compositionend',mimaExpandedComposerInput);
            qs('mima-compose-expanded')?.addEventListener('keydown',event=>{
              if(event.key==='Escape'){event.preventDefault();event.stopPropagation();mimaCloseExpandedComposer(true);}
              if(event.key==='Tab'){
                const controls=[...qs('mima-compose-expanded').querySelectorAll('button,textarea')].filter(el=>!el.disabled);
                if(controls.length){
                  const current=controls.indexOf(document.activeElement);
                  if(event.shiftKey&&current===0){event.preventDefault();controls.at(-1).focus();}
                  else if(!event.shiftKey&&current===controls.length-1){event.preventDefault();controls[0].focus();}
                }
              }
            });
    qs('director-note').addEventListener('input',r19ComposerInput);
    window.MimaScrollState.subscribe(qs('story-chat-box'),()=>{if(r19ScrollTimer)clearTimeout(r19ScrollTimer);r19ScrollTimer=setTimeout(()=>{r19ScrollTimer=null;r19PersistReading();},320);});
    bindStoryStreamScroll();setupImmersiveReading();
    syncComposerContentState();
    qs('session-file-input').addEventListener('change',e=>importSessionFile(e.target.files?.[0]));
    qs('png-inspector-input').addEventListener('change',e=>inspectPngResources(e.target.files?.[0]));
    qs('persona-file-input').addEventListener('change',e=>importPersonaFile(e.target.files?.[0]));
    qs('worldbook-file-input').addEventListener('change',e=>importWorldbookFile(e.target.files?.[0]));
    qs('regex-file-input').addEventListener('change',e=>importRegexFile(e.target.files?.[0]));
    qs('font-file-input').addEventListener('change',e=>{const files=Array.from(e.target.files||[]);e.target.value='';void importFontFiles(files);});
    qs('css-file-input').addEventListener('change',e=>importCssFiles(e.target.files));
    qs('api-config-file-input').addEventListener('change',e=>importApiConfigFile(e.target.files?.[0]));
    qs('library-file-input').addEventListener('change',e=>importWholeLibrary(e.target.files?.[0]));
    qs('full-settings-file-input').addEventListener('change',e=>importFullSettingsFile(e.target.files?.[0]));
    qs('mima-feedback-sound-file').addEventListener('change',e=>importMimaFeedbackSound(e.target.files?.[0]));
            mimaStartupBound=true;
        }
        stage='load_library_and_session';
        await loadAll();
        mimaStartupReady=true;
        if(window.MimaCssMigrationReadOnly){
          let banner=document.getElementById('mima-css-migration-rescue');
          if(!banner){
            banner=document.createElement('section');banner.id='mima-css-migration-rescue';
            banner.setAttribute('role','alert');
            banner.style.cssText='position:fixed;z-index:2147483644;top:env(safe-area-inset-top,0px);left:8px;right:8px;max-width:650px;margin:auto;padding:9px 11px;background:#24282b;color:#fff;border:1px solid #84939b;border-radius:10px;font:13px/1.45 system-ui,sans-serif;box-shadow:0 2px 12px #0005';
            const description=document.createElement('span');description.textContent='CSS 库尚未迁移完成，已安全进入旧资料只读模式。可以查看剧情与导出备份，发送、修改和保存均已禁止，不会创建空库。';
            const exportButton=document.createElement('button');exportButton.type='button';exportButton.textContent='导出完整备份';exportButton.style.cssText='margin-left:8px;padding:4px 7px';exportButton.onclick=()=>void exportWholeLibrary();
            const retry=document.createElement('button');retry.type='button';retry.textContent='重新载入';retry.style.cssText='margin-left:5px;padding:4px 7px';retry.onclick=()=>location.reload();
            banner.append(description,exportButton,retry);document.body.append(banner);
          }
          banner.title=String(window.MimaCssMigrationIssue||'CSS 尚未迁移');
        }else document.getElementById('mima-css-migration-rescue')?.remove();
        if(window.MimaCssRecoveryBypass||cssRecoveryState.blocked.length)toast(cssRecoveryState.unsettled.length?'上次 CSS 应用中断，保存状态尚未确认；恢复记录已保留，可在外观页重新核对':cssRecoveryState.blocked.some(x=>x.status==='committed_visual_uncertain')?'上次 CSS 已保存，显示安全待确认；可在外观页主动重试':'上次 CSS 显示中断，故障候选保持隔离；可在外观页主动重试');
        // Resume only recorded deletions; imported orphan references require the explicit tools action.
        if(!window.MimaCssMigrationReadOnly)void window.MimaPlayTools?.recoverUnlinks().then(ok=>{if(ok===false)toast('小剧场挂载清理未完成，可在小剧场页重试；剧情原文保留。');}).catch(e=>{console.error('小剧场清理恢复失败',e);toast('小剧场挂载清理未完成，可在小剧场页重试；剧情原文保留。');});
        document.getElementById('mima-startup-failure')?.remove();
        if(!MimaStandalone.getApiConfig().apiBase)setTimeout(maybeOpenInitialApiSettings,250);
        setTimeout(maybeShowMimaReleaseNotice,350);
    }catch(e){
        console.error('咪嘛馆启动读取失败，保留原数据与原错误',{stage,error:e});
        showMimaStartupFailure(stage,e);
    }finally{mimaStartupPending=false;}
}
// Scripts above are synchronous and at the end of body. DOMContentLoaded does not
// wait for full image/asset load (the prior `load` listener delayed startup).
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mimaBoot,{once:true});
else queueMicrotask(mimaBoot);

window.addEventListener('storage',e=>{
 if(e.key===FONT_WEIGHT_KEY){applyFontWeightPrefs();updateFontApplicationStatus();}
 if(['mimamao_tavern_font_subsets_v1','mimamao_tavern_ui_font','mimamao_tavern_story_font'].includes(e.key)){
  // Cross-tab changes must recompute both the effective CSS family and
  // its scope-specific registered faces, without rewriting any preferences.
  void MimaFontManager.applySelected().then(()=>{
   if(settingsTab==='appearance'&&isSettingsOpen()){
    const u=qs('font-ui-select'),st=qs('font-story-select');
    if(u)u.value=MimaFontManager.getSelected('ui');if(st)st.value=MimaFontManager.getSelected('story');
    renderFontBundleStatus();
   }
   updateFontApplicationStatus();
  }).catch(error=>console.warn('跨标签字体设置刷新失败，原配置保留',error));
 }
});
