/** MimaTAVERN v1.3.0 Novel Studio UI. */
(() => {
  'use strict';
  const root=window;
  const $=id=>document.getElementById(id),arr=v=>Array.isArray(v)?v:[];
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
  let expandedDetails=new Map(),chapterSearch='',lastRenderedProject='',lastRenderedChapter='',pendingEditors=new Map();
  // Array tuple keys are unambiguous even for restored IDs containing ':' or 'director'.
  const draftEditorKey=(projectId,chapterId)=>JSON.stringify(['chapter',projectId,chapterId]);
  const directorEditorKey=projectId=>JSON.stringify(['director',projectId]);
  const detailsKey=(projectId,stateKey)=>JSON.stringify([projectId,stateKey]);
  let novelMemoryTask=null;
  let novelCssEpoch=0,novelCssCurrent=null,novelCssLoading=null,novelCssLease=null,novelCssTask=null,novelCssOwner=null;
  let novelCssSelectionTail=Promise.resolve();
  let viewEpoch=0,novelRunController=null;
  const projectSettingQueues=new Map();
  // Serialise PATCHes only within the same novel: unrelated novels must remain navigable.
  const chapterSelectionQueues=new Map();
  let summaries=[],project=null,assets={presets:[],worldbooks:[],cssPresets:[],themeSettings:{theme:'default'}},mobileTab='reader',busy=false,progressState=null,promptInspector=null;
  const notify=msg=>typeof root.toast==='function'?root.toast(msg):console.info('[Novel Studio]',msg);
  async function route(path,method='GET',body=null,progress=null){
    const r=await root.MimaStandalone.handle(path,method,body,novelRunController?.signal||null,progress);
    if(!r?.success){const err=new Error(r?.msg||'操作失败');Object.assign(err,{code:r?.code||'E_NOVEL_ROUTE',status:r?.status||0,hint:r?.hint||'',details:r?.details||''});throw err;}
    return r.data;
  }
  function describeNovelError(e,stage){
    const parts=[`【${stage}】${e?.message||String(e)}`,`code: ${e?.code||'E_NOVEL_UNKNOWN'}`];
    if(e?.status)parts.push(`HTTP ${e.status}`);if(e?.hint)parts.push(`提示：${e.hint}`);if(e?.details)parts.push(`详情：${e.details}`);
    return `传输诊断\n${parts.join('\n')}`;
  }
  function reportNovelError(e,stage){console.error('[Novel Studio]',stage,e);alert(describeNovelError(e,stage));}
  function draftById(id){return project?.drafts?.find(d=>d.id===id)||null;}

  function activeChapter(){return project&&root.MimaNovelEngine.getChapter(project,project.activeChapterId)}
  function chapterText(c=activeChapter()){return root.MimaNovelEngine.getChapterText(c||{})}
  function latestDraft(){if(!project)return null;return arr(project.drafts).filter(d=>d.chapterId===project.activeChapterId&&!['rejected','accepted'].includes(d.status)).sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)))[0]||null}
  function captureView(){return {projectId:project?.id??null,chapterId:project?.activeChapterId??null,epoch:viewEpoch};}
  function mayApplyResponse(view){return !!view&&view.epoch===viewEpoch&&project?.id===view.projectId&&project?.activeChapterId===view.chapterId;}
  function applyProjectResponse(view,saved,{renderNow=true}={}){
    if(!mayApplyResponse(view))return false;
    project=saved;if(renderNow)render();return true;
  }
  function clearLoadError(){$('novel-load-error')?.remove();}
  function showLoadError(e,targetId){
    clearLoadError();const box=$('novel-studio-root');if(!box)return;
    const banner=document.createElement('section');banner.id='novel-load-error';banner.className='novel-settings-card';banner.setAttribute('role','alert');
    const detail=document.createElement('p');detail.textContent=`读取小说失败，当前项目、章节和编辑草稿已保留。${e.code||'E_NOVEL_READ'}：${e.message}`;
    const retry=document.createElement('button');retry.className='ghost-btn';retry.textContent='重新读取';retry.onclick=()=>refresh(targetId);
    banner.append(detail,retry);box.before(banner);console.error('[Novel Studio] verified read failed',e);
  }
  function checkedProject(value,id){
    if(!value||value.id!==id||!Array.isArray(value.chapters)||!Array.isArray(value.chapterOrder))throw Object.assign(new Error('项目详情未通过校验，未替换当前小说'),{code:'E_NOVEL_READ_UNVERIFIED'});
    return value;
  }
  async function refresh(projectId=project?.id){
    const epoch=++viewEpoch;
    try{
      const nextSummaries=await route('/novels');
      const nextAssets=await route('/novel-assets');
      if(!Array.isArray(nextSummaries)||nextSummaries.some(p=>!p||typeof p.id!=='string')||!nextAssets||!['presets','worldbooks','cssPresets'].every(k=>Array.isArray(nextAssets[k])))throw Object.assign(new Error('小说列表或素材读取未确认'),{code:'E_NOVEL_READ_UNVERIFIED'});
      // A verified list without the requested id proves it is gone. A failed
      // detail read does not: commit all three views only after it succeeds.
      const targetId=nextSummaries.some(p=>p.id===projectId)?projectId:nextSummaries[0]?.id||null;
      const nextProject=targetId?checkedProject(await route(`/novels/${encodeURIComponent(targetId)}`),targetId):null;
      if(epoch!==viewEpoch)return project;
      summaries=nextSummaries;assets=nextAssets;project=nextProject;promptInspector=null;clearLoadError();render();return project;
    }catch(e){if(epoch===viewEpoch)showLoadError(e,projectId);return project;}
  }
  async function open(projectId=null){root.MimaWritingWorkspace?.showMode('novel');$('novel-modal')?.classList.remove('hidden');mobileTab='reader';return refresh(projectId||project?.id||null);}
  function releaseNovelCssForRescue(){
    // Invalidate any awaiting body/decode/compile continuation as well as the mounted lease.
    ++novelCssEpoch;novelCssLoading=null;novelCssCurrent=null;novelCssOwner=null;
    const tag=$('novel-project-custom-css');if(tag)tag.textContent='';
    novelCssLease?.release?.();novelCssLease=null;
  }
  function close(){novelRunController?.abort();root.MimaWritingWorkspace?.stopAll();++viewEpoch;releaseNovelCssForRescue();$('novel-modal')?.classList.add('hidden');root.MimaFontManager?.releaseUsage?.('novel-reader')}
  async function createProject(){
    const title=prompt('小说项目名称','未命名小说');if(title===null)return;
    const epoch=++viewEpoch,created=await route('/novels','POST',{title});
    const nextSummaries=await route('/novels');
    if(epoch!==viewEpoch){notify('新小说项目已保存，可在项目列表重新打开');return}
    project=created;summaries=nextSummaries;promptInspector=null;render();
  }
  function chooseTxt(){$('novel-file-input').value='';$('novel-file-input').click()}
  async function decodeTxtFile(file){const buf=await file.arrayBuffer(),u8=new Uint8Array(buf);if(u8[0]===0xff&&u8[1]===0xfe)return{encoding:'utf-16le',text:new TextDecoder('utf-16le').decode(buf)};if(u8[0]===0xef&&u8[1]===0xbb&&u8[2]===0xbf)return{encoding:'utf-8',text:new TextDecoder('utf-8').decode(buf)};try{return{encoding:'utf-8',text:new TextDecoder('utf-8',{fatal:true}).decode(buf)}}catch(_){}try{return{encoding:'gb18030',text:new TextDecoder('gb18030',{fatal:true}).decode(buf)}}catch(_){}return{encoding:'utf-8-lossy',text:new TextDecoder('utf-8').decode(buf)};}
  async function importTxt(file){if(!file)return;const epoch=++viewEpoch;busy=true;render();try{const decoded=await decodeTxtFile(file);const saved=await route('/novels/import','POST',{title:file.name.replace(/\.[^.]+$/,''),sourceName:file.name,sourceEncoding:decoded.encoding,text:decoded.text});const nextSummaries=await route('/novels');if(epoch===viewEpoch){project=saved;summaries=nextSummaries;promptInspector=null;}notify(`已识别 ${saved.chapterOrder.length} 个篇章 · ${decoded.encoding}`);}catch(e){reportNovelError(e,'导入 TXT')}finally{busy=false;render()}}
  async function reparseChapters(){if(!project||busy)return;
    if(!confirm('从原始 TXT 重新识别章节？仅限未人工编辑、未生成续写的原始项目，不会改动最初导入的 TXT。'))return;
    const view=captureView();try{const saved=await route(`/novels/${encodeURIComponent(view.projectId)}/reparse`,'POST',{});applyProjectResponse(view,saved);notify(`现已识别 ${saved.chapterOrder.length} 个篇章`);}catch(e){reportNovelError(e,'重新识别章节')}
  }

  async function patchProject(patch){
    if(!project)return;const view=captureView();
    const saved=await route(`/novels/${encodeURIComponent(view.projectId)}`,'PATCH',patch);
    applyProjectResponse(view,saved);
    const nextSummaries=await route('/novels');if(mayApplyResponse(view))summaries=nextSummaries;
  }
  function stillViewing(projectId,chapterId,epoch){return mayApplyResponse({projectId,chapterId,epoch});}
  async function selectProject(id){const epoch=++viewEpoch;try{const loaded=checkedProject(await route(`/novels/${encodeURIComponent(id)}`),id);if(epoch!==viewEpoch)return;project=loaded;mobileTab='reader';promptInspector=null;clearLoadError();render();}catch(e){if(epoch===viewEpoch)showLoadError(e,id);}}
  async function selectChapter(id){
    if(!project)return;
    const projectId=project.id,epoch=++viewEpoch;mobileTab='reader';
    const run=async()=>{
      // A queued selection superseded by subsequent navigation must not write an obsolete target.
      if(epoch!==viewEpoch||project?.id!==projectId)return;
      const saved=await route(`/novels/${encodeURIComponent(projectId)}`,'PATCH',{activeChapterId:id});
      if(epoch!==viewEpoch||project?.id!==projectId)return;
      project=saved;render();
    };
    const preceding=chapterSelectionQueues.get(projectId)||Promise.resolve();
    const task=preceding.then(run,run).catch(e=>{
      // A failed PATCH is not a successful chapter change. Report it, even if the user moved on.
      if(epoch===viewEpoch&&project?.id===projectId)reportNovelError(e,'切换小说章节');
      else notify(`小说 ${projectId} 的章节切换失败：${e?.message||String(e)}（当前阅读位置未改变）`);
    });
    chapterSelectionQueues.set(projectId,task);
    void task.finally(()=>{
      // A completed earlier task must not delete a newer queued selection for this novel.
      if(chapterSelectionQueues.get(projectId)===task)chapterSelectionQueues.delete(projectId);
    });
    return task;
  }
  async function saveChapter(){
    const c=activeChapter(),ta=$('novel-chapter-editor');if(!c||!ta)return;
    const view=captureView(),submitted=ta.value,chapterKey=draftEditorKey(view.projectId,c.id);
    const saved=await route(`/novels/${encodeURIComponent(view.projectId)}/chapters/${encodeURIComponent(c.id)}`,'PATCH',{action:'replace_text',content:submitted});
    if(pendingEditors.get(chapterKey)===submitted)pendingEditors.delete(chapterKey);
    if(mayApplyResponse(view)){
      if($('novel-chapter-editor')===ta&&ta.value===submitted){ta.dataset.dirty='0';pendingEditors.delete(chapterKey)}
      else if($('novel-chapter-editor')===ta)pendingEditors.set(chapterKey,ta.value);
      applyProjectResponse(view,saved);
    }
    notify('正文已保存；相关剧情档案已标记需要更新');
  }
  async function chapterAction(action,payload={}){
    const c=activeChapter();if(!c)return;const view=captureView();
    try{const saved=await route(`/novels/${encodeURIComponent(view.projectId)}/chapters/${encodeURIComponent(c.id)}`,'PATCH',{action,...payload});applyProjectResponse(view,saved)}catch(e){alert(e.message)}
  }
  async function renameChapter(){const c=activeChapter(),title=prompt('章节标题',c?.title||'');if(title!==null)await chapterAction('rename',{title})}
  async function splitChapter(){const ta=$('novel-chapter-editor');let at=ta&&ta.selectionStart>0&&ta.selectionStart<ta.value.length?ta.selectionStart:null;
    if(at===null){const text=chapterText(),answer=prompt(`请先展开「编辑本章合并正文」，将光标停在分章位置；或输入拆分字符位置（1-${Math.max(1,text.length-1)}）`,String(Math.max(1,Math.floor(text.length/2))));if(answer===null)return;at=Number(answer)}
    if(Number.isInteger(at)&&at>0)await chapterAction('split',{index:at});
  }
  async function saveSegment(id){const input=[...($('novel-studio-root')?.querySelectorAll('[data-novel-segment-editor]')||[])].find(el=>el.dataset.novelSegmentId===id),c=activeChapter();if(!input||!c)return;
    const view=captureView(),content=input.value;try{const saved=await route(`/novels/${encodeURIComponent(view.projectId)}/chapters/${encodeURIComponent(c.id)}`,'PATCH',{action:'edit_segment',segmentId:id,content});applyProjectResponse(view,saved);notify('片段已保存，相关剧情档案需要更新')}catch(e){reportNovelError(e,'保存续写/原文片段')}
  }

  async function moveChapter(delta){const c=activeChapter();if(!c)return;const i=project.chapterOrder.indexOf(c.id),to=Math.max(0,Math.min(project.chapterOrder.length-1,i+Number(delta||0)));if(to===i)return;await chapterAction('move',{toIndex:to})}
  async function deleteChapter(){if(confirm('删除当前章节？此操作不会修改最初导入的 source snapshot，但会让后续剧情档案失效。'))await chapterAction('delete')}
  async function deleteProject(){if(!project||!confirm(`删除小说项目「${project.title}」？`))return;const id=project.id,epoch=++viewEpoch;const receipt=await route(`/novels/${encodeURIComponent(id)}`,'DELETE');if(receipt?.deleted!==true||(receipt.id!==undefined&&receipt.id!==id))throw Error('项目未确认删除，已保留当前列表');if(epoch!==viewEpoch||project?.id!==id)return;project=null;clearLoadError();render();await refresh(null)}
  async function previewPrompt(action='current',draftId=null){if(!project)return;const view=captureView(),directorNote=$('novel-director-note')?.value||'';try{const result=await route(`/novels/${encodeURIComponent(view.projectId)}/prompt-preview`,'POST',{directorNote,chapterId:project.activeChapterId,newChapter:action==='new',...(draftId?{draftId}:{})});if(mayApplyResponse(view)){promptInspector=result;mobileTab='memory';render();root.MimaWritingWorkspace?.showRequest(result.requestBody,'小说 · '+result.mode+' · 最多 '+result.maximumRequests+' 次请求')}}catch(e){alert(`Prompt 预览失败：${e.message}`)}}
  function generationProgress(ev){progressState=ev||{};renderDraftArea()}
  async function continueNovel(mode='current'){
    if(!project||busy)return;
    const projectId=project.id,chapterId=project.activeChapterId,epoch=viewEpoch;
    const directorNote=$('novel-director-note')?.value||'',rawMinimum=$('novel-minimum')?.value;
    const minimumChars=rawMinimum===''||rawMinimum===undefined?project.generationSettings.minimumChars:Math.max(0,Number(rawMinimum)||0);
    novelRunController=new AbortController();busy=true;progressState={phase:'requesting',percent:2,detail:'正在准备续写…'};render();
    try{
      // The backend creates a candidate chapter and its Generation together;
      // never issue a separate irreversible 'new chapter' POST first.
      const res=await route(`/novels/${encodeURIComponent(projectId)}/continue`,'POST',{chapterId,directorNote,minimumChars,newChapter:mode==='new'},ev=>{if(stillViewing(projectId,chapterId,epoch))generationProgress(ev)});
      if(stillViewing(projectId,chapterId,epoch)){const saved=res.project||await route(`/novels/${encodeURIComponent(projectId)}`);if(stillViewing(projectId,chapterId,epoch))project=saved;}
      notify(res.interrupted?'生成中断；保留收到的 Draft 和错误详情':'Draft 已生成；确认后采纳进入正文');
    }catch(e){
      if(stillViewing(projectId,chapterId,epoch)){try{const updated=await route(`/novels/${encodeURIComponent(projectId)}`);if(stillViewing(projectId,chapterId,epoch))project=updated}catch(_){}}
      reportNovelError(e,mode==='new'?'新篇章续写':'本章续写');
    }finally{novelRunController=null;busy=false;progressState=null;render()}
  }

  async function continueDraft(id=null){const d=id?draftById(id):latestDraft();if(!d||busy)return;
    const projectId=project.id,chapterId=project.activeChapterId,epoch=viewEpoch;
    const directorNote=$('novel-director-note')?.value||'',minimumChars=$('novel-minimum')?.value;
    novelRunController=new AbortController();busy=true;progressState={phase:'requesting',percent:2,detail:'继续同一个 Generation…'};render();
    try{const res=await route(`/novels/${encodeURIComponent(projectId)}/drafts/${encodeURIComponent(d.id)}/continue`,'POST',{directorNote,minimumChars:minimumChars===''?project.generationSettings.minimumChars:Number(minimumChars)},ev=>{if(stillViewing(projectId,chapterId,epoch))generationProgress(ev)});if(stillViewing(projectId,chapterId,epoch))project=res.project;notify(res.interrupted?'仍有传输中断，已保留 Draft':'本次 Draft 已继续补写')}
    catch(e){reportNovelError(e,'继续补写')}finally{novelRunController=null;busy=false;progressState=null;render()}
  }
  async function editDraft(id=null){const d=id?draftById(id):latestDraft();if(!d||['accepted','rejected'].includes(d.status))return;const next=prompt('编辑这一条 Draft',d.content);if(next===null)return;const view=captureView();try{const saved=await route(`/novels/${encodeURIComponent(view.projectId)}/drafts/${encodeURIComponent(d.id)}`,'PATCH',{content:next});applyProjectResponse(view,saved)}catch(e){reportNovelError(e,'编辑 Draft')}}
  async function rejectDraft(id=null){const d=id?draftById(id):latestDraft();if(!d||['accepted','rejected'].includes(d.status))return;if(confirm('丢弃本条 Draft？正文和已归档续写不受影响。')){const view=captureView();const saved=await route(`/novels/${encodeURIComponent(view.projectId)}/drafts/${encodeURIComponent(d.id)}`,'DELETE');applyProjectResponse(view,saved)}}
  async function regenerateDraft(id=null){const d=id?draftById(id):latestDraft();if(!d||busy||['accepted','rejected'].includes(d.status))return;
    const projectId=project.id,chapterId=project.activeChapterId,epoch=viewEpoch;const directorNote=$('novel-director-note')?.value||'';novelRunController=new AbortController();busy=true;render();try{const res=await route(`/novels/${encodeURIComponent(projectId)}/drafts/${encodeURIComponent(d.id)}/regenerate`,'POST',{directorNote},ev=>{if(stillViewing(projectId,chapterId,epoch))generationProgress(ev)});if(stillViewing(projectId,chapterId,epoch))project=res.project;}catch(e){reportNovelError(e,'重写 Draft')}finally{novelRunController=null;busy=false;render()}
  }
  async function acceptDraft(id=null){const d=id?draftById(id):latestDraft();if(!d||busy||['accepted','rejected'].includes(d.status))return;const projectId=project.id,chapterId=project.activeChapterId,epoch=viewEpoch;novelRunController=new AbortController();busy=true;render();try{const saved=await route(`/novels/${encodeURIComponent(projectId)}/drafts/${encodeURIComponent(d.id)}/accept`,'POST',{},ev=>{if(stillViewing(projectId,chapterId,epoch))generationProgress(ev)});if(stillViewing(projectId,chapterId,epoch)){project=saved;if(saved?.memoryStatus?.status==='degraded'){notify('正文已成功采纳并保存，但剧情档案分析失败；原文安全保留，可在「剧情档案」单独重建。');alert('正文已保存，不需要重复采纳。\n剧情档案更新失败：'+(saved.memoryStatus.error||'未知错误')+'\n请前往「剧情档案」重试分析。');}else{notify(saved?.memoryStatus?.status==='fresh'?'正文已采纳，剧情档案同步成功':'正文已采纳并保存；剧情档案状态：'+(saved?.memoryStatus?.status||'待检查'));}}}catch(e){reportNovelError(e,'采纳 Draft')}finally{novelRunController=null;busy=false;render()}}

  function novelMemoryProgress(ev){
    if(!novelMemoryTask)return;
    const previous=Number(novelMemoryTask.progress?.percent)||0;
    novelMemoryTask.progress={...novelMemoryTask.progress,...ev,percent:Math.max(previous,Number(ev?.percent)||0)};
    const node=mayApplyResponse(novelMemoryTask.view)?$('novel-memory-progress'):null;if(node)node.textContent=novelMemoryTask.progress.detail||'正在总结章节…';
  }
  async function runNovelMemory(kind){
    if(!project||busy)return;
    const view=captureView(),projectId=view.projectId,chapterId=view.chapterId;
    const task={projectId,kind,view,progress:{percent:3,detail:'正在准备章节材料…'}};
    novelRunController=new AbortController();busy=true;novelMemoryTask=task;render();
    try{
      const routePath=kind==='chapter'?`/novels/${encodeURIComponent(projectId)}/memory/chapter/${encodeURIComponent(chapterId)}`:`/novels/${encodeURIComponent(projectId)}/memory/rebuild`;
      const saved=await route(routePath,'POST',{},novelMemoryProgress);
      // Preserve project selection when user has browsed elsewhere during the task.
      applyProjectResponse(task.view,saved,{renderNow:false});
      notify(kind==='chapter'?`已保存章节档案 · ${projectId}`:`已保存重建的剧情档案 · ${projectId}`);
    }catch(e){reportNovelError(e,kind==='chapter'?'总结章节':'重建剧情档案')}
    finally{novelRunController=null;if(novelMemoryTask===task)novelMemoryTask=null;busy=false;render()}
  }
  async function analyzeCurrent(){return runNovelMemory('chapter')}
  async function rebuildMemory(){if(!project||busy||!confirm('重新分析全部章节？不会更改正文。'))return;return runNovelMemory('rebuild')}
  async function resetModelSettings(){await patchProject({modelSettings:{model:'',temperature:null,sendTemperature:null,streaming:null,maxTokens:0,outputLimitMode:'inherit',sendTopP:null,topP:null}});notify('小说模型设置已恢复继承主 API')}
  async function testNovelConnection(){if(!project||busy)return;const view=captureView();busy=true;render();try{const r=await route(`/novels/${encodeURIComponent(view.projectId)}/test-connection`,'POST');notify(`小说连接通过 · ${r.model}`);alert(`连接测试通过：${r.model}。\n总结（非流式）：${r.summary_nonstream?.chars||0} 字符\n续写（${r.streamSetting?'流式':'非流式'}）：${r.continuation?.chars||0} 字符。`)}catch(e){reportNovelError(e,'测试小说模型连接')}finally{busy=false;render()}}

  async function setTheme(theme){const saved=await route('/theme','PATCH',{theme});assets.themeSettings={...assets.themeSettings,...saved};root.MimaThemeEngine?.apply?.(saved);render()}
  async function setProjectValue(path,value){if(!project)return;
    if(path==='appearance.customCssId')return applyCssPreset(value);
    if(path==='appearance.customCssEnabled')return applyCssPreset(project.appearance?.customCssId,{enabled:!!value});
    const view=captureView(),source=project;const patch={};if(path.startsWith('model.'))patch.modelSettings={[path.slice(6)]:value};else if(path.startsWith('generation.'))patch.generationSettings={[path.slice(11)]:value};else if(path.startsWith('appearance.'))patch.appearance={[path.slice(11)]:value};const previous=projectSettingQueues.get(view.projectId)||Promise.resolve();const task=previous.catch(()=>{}).then(()=>route(`/novels/${encodeURIComponent(view.projectId)}`,'PATCH',patch));projectSettingQueues.set(view.projectId,task);const saved=await task;
    if(!mayApplyResponse(view))return;project=saved;root.MimaWritingWorkspace?.updateStatus('小说设置已保存');
    // Do not replace the editor DOM on input blur: the click that follows may be cancelled, losing the Director Note.
    if(path.startsWith('appearance.'))applyProjectAppearance();
  }
  function formatMemoryObject(value){if(typeof value==='string')return value;if(!value||typeof value!=='object')return String(value??'');const from=value.from||value.a||value.source||'',to=value.to||value.b||value.target||'';const primary=value.name||value.character||value.characterName||(from&&to?`${from} → ${to}`:value.id||'');const identity=new Set(['id','name','character','characterName','from','to','a','b','source','target']);const details=Object.entries(value).filter(([k,v])=>!identity.has(k)&&v!==''&&v!==null&&v!==undefined).map(([,v])=>Array.isArray(v)?v.join('、'):typeof v==='object'?Object.values(v).filter(x=>typeof x==='string'||typeof x==='number'||typeof x==='boolean').join(' · '):String(v)).filter(Boolean);return primary?`${primary}${details.length?`：${details.join(' · ')}`:''}`:details.join(' · ')}
  function proseHtml(text){return String(text||'').split(/\n{2,}/).map(p=>`<p>${esc(p).replace(/\n/g,'<br>')}</p>`).join('')||'<p class="novel-empty-prose">这一章还没有正文。</p>'}
  function chapterListHtml(){if(!project)return'';return project.chapterOrder.map((id,i)=>{const c=project.chapters.find(x=>x.id===id);if(!c)return'';const stale=c.summaryStatus==='stale'||(c.summarySourceRevision&&root.MimaNovelMemory?.isSummaryStale?.(c));return`<button data-title="${esc(c.title.toLocaleLowerCase())}" class="novel-chapter-item ${id===project.activeChapterId?'active':''}" data-novel-action="selectChapter" data-novel-id="${esc(id)}"><span>${i+1}</span><strong>${esc(c.title)}</strong>${stale?'<em>需要更新</em>':''}</button>`}).join('')}
  function projectListHtml(){return summaries.map(x=>`<button class="novel-project-item ${project?.id===x.id?'active':''}" data-novel-action="selectProject" data-novel-id="${esc(x.id)}"><strong>${esc(x.title)}</strong><span>${x.chapterCount} 章 · ${esc(x.memoryStatus)}</span></button>`).join('')||'<div class="novel-empty">还没有小说项目</div>'}
  function memoryCards(){if(!project)return'';const s=root.MimaNovelMemory?.deriveFromChapters?.(project,project.activeChapterId)||project.narrativeState||{};const list=(label,key)=>arr(s[key]).length?`<section class="novel-memory-card"><h4>${label}</h4>${arr(s[key]).map(x=>`<p>${esc(formatMemoryObject(x))}</p>`).join('')}</section>`:'';return`<section class="novel-memory-card novel-memory-overview"><h4>故事概括</h4><p>${esc(s.storyOverview||'尚未建立')}</p></section><section class="novel-memory-card"><h4>当前剧情</h4><p>${esc(s.currentSituation||'尚未建立')}</p></section>${list('人物状态','characterStates')}${list('人物关系','relationships')}${list('时间线','timeline')}${list('进行中的剧情线','openThreads')}${list('伏笔','foreshadowing')}${list('已揭示事实','revealedFacts')}${list('地点','locations')}`}
  function promptInspectorHtml(){if(!promptInspector)return'';return`<section class="novel-prompt-inspector"><h3>Prompt Inspector</h3><div class="novel-stat-grid"><span>估算输入 ${promptInspector.estimatedInputTokens} tokens</span><span>Memory ${esc(promptInspector.memoryStatus)}</span><span>Worldbook ${promptInspector.selectedWorldbookEntries?.length||0}</span></div><details><summary>组装区段</summary><pre class="prompt-pre">${esc(JSON.stringify(promptInspector.sections,null,2))}</pre></details><details><summary>最终消息预览</summary><pre class="prompt-pre">${esc(JSON.stringify(promptInspector.messagePreview,null,2))}</pre></details></section>`}
  function renderChapterArchive(chapter){
    const segments=arr(chapter?.segments);if(!segments.length)return'<div class="novel-empty-prose">这一章还没有正文，可直接开启续写。</div>';
    return segments.map((segment,i)=>{
      const kind=segment.kind==='source'?'原始 TXT':segment.kind==='ai_accepted'?'已采纳续写':'人工正文';
      const content=segment.content||'',size=root.MimaNovelEngine.countVisibleChars(content);
      return `<details data-state-key="segment:${esc(segment.id)}" class="novel-text-unit" ${segment.kind==='source'&&size<350?'open':''}><summary><span>${esc(kind)} · ${i+1}</span><small>${size} 字 · 点击展开/折叠</small></summary><div class="novel-text-unit-body"><article class="novel-prose-view">${proseHtml(content)}</article><details class="novel-unit-edit"><summary>编辑本段（保留分段归档）</summary><textarea class="field textarea novel-editor" data-novel-segment-editor data-novel-segment-id="${esc(segment.id)}">${esc(content)}</textarea><button class="primary-btn" data-novel-action="saveSegment" data-novel-id="${esc(segment.id)}">保存本段</button></details></div></details>`;
    }).join('');
  }
  function renderDraftArea(){const box=$('novel-draft-area');if(!box||!project)return;
    const drafts=arr(project.drafts).filter(d=>d.chapterId===project.activeChapterId).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
    const live=progressState?.novelDraftText||'';
    box.innerHTML=`${live?`<section class="novel-draft"><div class="novel-draft-head"><strong>正在生成本轮续写</strong><span>${root.MimaNovelEngine.countVisibleChars(live)} 字</span></div><div class="novel-draft-prose">${proseHtml(live)}</div></section>`:''}`+
      (drafts.length?`<section class="novel-draft-history"><h3>续写记录 · ${drafts.length} 条</h3>${drafts.map((d,i)=>{
        const archive=['accepted','rejected'].includes(d.status),size=root.MimaNovelEngine.countVisibleChars(d.content||'');
        return `<details data-state-key="draft:${esc(d.id)}" class="novel-draft-record" ${!archive&&i===0?'open':''}><summary><strong>第 ${drafts.length-i} 次续写</strong><span>${esc(d.metadata?.requiresRebase?'合并后需重写':d.status==='generating'&&!busy?'上次请求状态未知（可查看本机已收草稿）':d.status)} · ${size} 字</span></summary><div class="novel-draft-record-body">${archive?'<p class="row-sub">已归档。已采纳正文在上方按段落查看，废弃草稿不会影响正文。</p>':`<div class="novel-draft-prose">${proseHtml(d.content)}</div><div class="novel-draft-actions"><button class="ghost-btn" data-novel-action="previewDraft" data-novel-id="${esc(d.id)}">补写请求预览</button>${!d.metadata?.requiresRebase&&(['interrupted','incomplete'].includes(d.status)||(d.status==='generating'&&!busy))?`<button class="ghost-btn" data-novel-action="continueDraft" data-novel-id="${esc(d.id)}">手动继续补写（可能计费）</button>`:''}<button class="ghost-btn" data-novel-action="editDraft" data-novel-id="${esc(d.id)}">编辑</button><button class="ghost-btn" data-novel-action="regenerateDraft" data-novel-id="${esc(d.id)}">↻ 重写</button><button class="danger-btn" data-novel-action="rejectDraft" data-novel-id="${esc(d.id)}">删除</button><button class="primary-btn" ${d.metadata?.requiresRebase||d.status==='generating'?'disabled title="续写尚未完成或输入依据已改变，不能采纳；请先手动完成或编辑"':''} data-novel-action="acceptDraft" data-novel-id="${esc(d.id)}">✓ 采纳</button></div>`}</div></details>`;
      }).join('')}</section>`:'');
  }
  function canDiscardEmptyAutoChapter(){
    const c=activeChapter();if(!c?.autoCreatedRunId||busy||c.revision!==1||c.updatedAt!==c.createdAt||
      c.title!==c.autoCreatedInitialTitle||c.segments?.length)return false;
    const drafts=(project.drafts||[]).filter(d=>d.chapterId===c.id),runs=(project.generations||[]).filter(g=>g.chapterId===c.id);
    return drafts.length===1&&runs.length===1&&drafts[0].generationId===runs[0].id&&
      runs[0].runIdentity===c.autoCreatedRunId&&!String(drafts[0].content||'').length;
  }
  async function discardEmptyAutoChapter(){
    if(!project||!canDiscardEmptyAutoChapter())return;
    if(!confirm('这是一次未完成的自动新篇章，尚未收到任何正文。若其它标签页仍在生成，撤销后其迟到结果将不能写入。确认安全撤销这个空章吗？'))return;
    const id=project.id,chapterId=project.activeChapterId,epoch=viewEpoch;
    try{const saved=await route(`/novels/${encodeURIComponent(id)}/chapters/${encodeURIComponent(chapterId)}/discard-empty-auto`,'POST',{});
      if(stillViewing(id,chapterId,epoch)){project=saved;render()}
      notify('已安全撤销未完成的自动空篇章；原正文及其他 Draft 未改动');
    }catch(e){reportNovelError(e,'撤销自动空篇章')}
  }
  function readerHtml(){const c=activeChapter(),body=chapterText(c);if(!c)return'<div class="novel-empty"><p>导入 TXT 开始阅读和续写，或创建空白小说。</p><div class="toolbar"><button class="primary-btn" onclick="MimaNovelStudio.chooseTxt()">导入 TXT</button><button class="ghost-btn" onclick="MimaNovelStudio.createProject()">新建小说</button></div></div>';return `<div class="novel-reader-head"><div><button class="tool-mini novel-quick-chapters" onclick="MimaNovelStudio.setTab('chapters')">☷ 章节目录 · ${project.chapterOrder.length}</button><h2>${esc(c.title)}</h2><small>${root.MimaNovelEngine.countVisibleChars(body)} 字 · ${c.segments.length} 段归档</small></div><div class="toolbar"><button class="tool-mini" onclick="MimaNovelStudio.renameChapter()">改名</button><button class="tool-mini" onclick="MimaNovelStudio.splitChapter()">拆章</button><button class="tool-mini" onclick="MimaNovelStudio.moveChapter(-1)">↑ 上移</button><button class="tool-mini" onclick="MimaNovelStudio.moveChapter(1)">↓ 下移</button><button class="tool-mini" onclick="MimaNovelStudio.chapterAction('merge_next')">并下章</button><button class="tool-mini danger" onclick="MimaNovelStudio.deleteChapter()">删除</button></div></div><article class="novel-continuous-prose novel-prose-view">${proseHtml(body)}</article><details class="novel-archive-tools" data-state-key="archive:${esc(c.id)}"><summary>分段归档与编辑 · ${c.segments.length} 段</summary><div class="novel-chapter-archive" data-novel-archive-mount></div></details><details class="novel-editor-details"><summary>编辑本章合并正文（会合并归档片段）</summary><textarea id="novel-chapter-editor" class="field textarea novel-editor">${esc(body)}</textarea><button class="primary-btn" onclick="MimaNovelStudio.saveChapter()">保存整章</button></details><div id="novel-draft-area"></div>${canDiscardEmptyAutoChapter()?'<div class="novel-auto-chapter-recovery"><p class="row-sub">这是上次请求留下的自动空篇章，尚未收到可保存正文。不会自动发起收费重试。</p><button class="ghost-btn" onclick="MimaNovelStudio.discardEmptyAutoChapter()">撤销未完成的空篇章</button></div>':''}<section class="novel-director-box"><p class="row-sub">本轮最多 ${1+Number(project.generationSettings?.maxAppendAttempts||0)} 次请求；采纳后${project.generationSettings?.autoAnalyzeOnAccept?'另发 1 次档案分析请求':'手动分析档案'}。${busy?'<button class="danger-btn" onclick="MimaNovelStudio.stopGeneration()">停止生成</button>':''}</p><label>续写要求（可选）</label><textarea id="novel-director-note" class="field textarea" placeholder="例如：这一段重点写争执；暂时不要揭露凶手身份。"></textarea><div class="novel-generate-row"><label>最低字数 <input id="novel-minimum" class="field" type="number" min="0" value="${Number(project.generationSettings?.minimumChars)||0}" onchange="MimaNovelStudio.setProjectValue('generation.minimumChars',Number(this.value))"></label><div class="novel-generation-actions"><button class="primary-btn novel-continue-btn" ${busy?'disabled':''} onclick="MimaNovelStudio.continueNovel('current')">✒ 续写本章</button><button class="ghost-btn" ${busy?'disabled':''} onclick="MimaNovelStudio.continueNovel('new')">＋ 新篇章续写</button><button class="tool-mini" onclick="MimaNovelStudio.previewPrompt()">本章请求</button><button class="tool-mini" onclick="MimaNovelStudio.previewPrompt('new')">新章请求</button></div></div></section>`;}

  async function reviewLegacyItem(field,index){
    if(!project)return;
    const chapter=activeChapter();
    if(!chapter)return;
    if(!confirm(`请核对正文：此条旧档案是否在「${chapter.title}」结束前已发生？确认后仅从此章开始参与续写；改章或重新分析会使核查失效。`))return;
    const view=captureView();try{const saved=await route(`/novels/${encodeURIComponent(view.projectId)}/memory/legacy-review`,'POST',{field,index,chapterId:chapter.id});applyProjectResponse(view,saved);notify('已将该条旧记忆绑定当前章节（不更改原始档案）')}
    catch(e){reportNovelError(e,'核查旧剧情记忆')}
  }
  function legacyArchiveHtml(status){
    const cp=project?.legacyNarrativeCheckpoint;
    if(!cp||!['needs_review','invalidated','out_of_scope'].includes(status))return '';
    const fields=[['storyOverview','故事概括'],['currentSituation','当前情况'],['characterStates','人物状态'],['relationships','人物关系'],['timeline','时间线'],['openThreads','线索'],['foreshadowing','伏笔'],['revealedFacts','已揭示事实'],['locations','地点']];
    const canReview=status==='needs_review'&&activeChapter()?.summaryStatus==='fresh'&&!root.MimaNovelMemory.isSummaryStale(activeChapter());
    const rows=fields.flatMap(([key,label])=>{
      const v=cp.state?.[key],values=Array.isArray(v)?v:v?[v]:[];
      return values.map((item,i)=>`<div class="novel-memory-legacy-item"><strong>${esc(label)}</strong><p>${esc(formatMemoryObject(item))}</p>${canReview?`<button class="tool-mini" onclick="MimaNovelStudio.reviewLegacyItem('${key}',${i})">确认已在当前章发生</button>`:''}</div>`);
    });
    return rows.length?`<details class="novel-memory-card"><summary>未核查旧剧情档案（${rows.length} 条，原文保留但默认不参与续写）</summary><p class="row-sub">此区域只展示原有资料，不自动认定为小说事实。逐条对照正文后才能手动授权；已失效的档案应重建。</p>${rows.join('')}</details>`:'';
  }
  function memoryHtml(){if(!project)return'<div class="novel-empty">没有项目</div>';const c=activeChapter(),status=project.memoryStatus?.status||'missing',legacy=root.MimaNovelMemory?.legacyCheckpointStatus?.(project,project.activeChapterId)||'none';const novelProgress=novelMemoryTask?.projectId===project.id?`<section class="novel-memory-card" id="novel-memory-progress" role="status">${esc(novelMemoryTask.progress?.detail||'正在总结章节…')}</section>`:'';const legacyNote=legacy==='verified_legacy'?'旧版人物、关系与剧情线已按原章节来源快照挂载；建议重新分析全部章节以迁移为逐章档案。':legacy==='needs_review'?'旧版人物与关系资料来源不完整，暂列待核查；续写时以实际正文为准。':legacy==='invalidated'?'旧版剧情档案所依赖的章节已修改，旧事实已从续写上下文撤回；可重新分析章节恢复。':'';return`<div class="novel-inspector-head"><div><span class="eyebrow">NARRATIVE DOSSIER</span><h3>剧情档案</h3></div><span class="tag novel-memory-status ${status}">${esc(status)}</span></div>${legacyNote?`<section class="novel-memory-card"><small>${esc(legacyNote)}</small></section>`:''}${novelProgress}<div class="toolbar"><button class="ghost-btn" onclick="MimaNovelStudio.analyzeCurrent()">分析当前章</button><button class="ghost-btn" onclick="MimaNovelStudio.rebuildMemory()">重建全部</button></div>${c?`<section class="novel-memory-card"><h4>${esc(c.title)} · 章节概括</h4><p>${esc(c.summary?.overview||'尚未分析')}</p>${c.summaryStatus==='stale'?'<small>当前摘要来自旧正文，需要更新。</small>':''}</section>`:''}${legacyArchiveHtml(legacy)}${memoryCards()}${promptInspectorHtml()}`}
  function optionChecks(items,ids,kind){return arr(items).map(x=>`<label class="novel-check"><input type="checkbox" ${ids.includes(x.id)?'checked':''} data-novel-mount data-novel-kind="${esc(kind)}" data-novel-id="${esc(x.id)}"><span>${esc(x.name)}</span></label>`).join('')||'<p class="row-sub">暂无可用项目</p>'}
  function settingsHtml(){if(!project)return'<div class="novel-empty">没有项目</div>';const m=project.modelSettings||{},g=project.generationSettings||{},a=project.appearance||{},themes=root.MimaThemeEngine?.getBuiltins?.()||[];return`<div class="novel-settings"><section class="novel-settings-card"><h3>项目</h3><label>项目标题<input class="field" value="${esc(project.title)}" onchange="MimaNovelStudio.patchProject({title:this.value})"></label></section><section class="novel-settings-card"><h3>连接与模型</h3><p class="row-sub">沿用主 API 连接，以下设置仅用于本小说。</p><button class="ghost-btn" onclick="MimaWritingWorkspace.novelModels()">刷新模型列表</button><select id="novel-model-list" class="field" onchange="MimaNovelStudio.setProjectValue('model.model',this.value)"><option value="">继承主 API 模型</option>${m.model?`<option selected value="${esc(m.model)}">${esc(m.model)}</option>`:''}</select><label>Model Override<input class="field" value="${esc(m.model||'')}" onchange="MimaNovelStudio.setProjectValue('model.model',this.value)"></label><label>Temperature<input class="field" type="number" min="0.1" max="2" step="0.05" value="${m.temperature??''}" placeholder="继承主 API" onchange="MimaNovelStudio.setProjectValue('model.temperature',this.value===''?null:Number(this.value))"></label><label>Temperature 参数策略<select class="field" onchange="MimaNovelStudio.setProjectValue('model.sendTemperature',this.value==='inherit'?null:this.value==='yes')"><option value="inherit" ${m.sendTemperature===null?'selected':''}>跟随主 API</option><option value="yes" ${m.sendTemperature===true?'selected':''}>发送</option><option value="no" ${m.sendTemperature===false?'selected':''}>不发送</option></select></label><label>输出上限策略<select class="field" onchange="MimaNovelStudio.setProjectValue('model.outputLimitMode',this.value)"><option value="inherit" ${m.outputLimitMode==='inherit'?'selected':''}>继承主 API</option><option value="none" ${m.outputLimitMode==='none'?'selected':''}>不发送限制</option><option value="custom" ${m.outputLimitMode==='custom'?'selected':''}>自定义</option></select></label><label>最大输出 Tokens<input class="field" type="number" min="0" value="${Number(m.maxTokens)||0}" onchange="MimaNovelStudio.setProjectValue('model.maxTokens',Number(this.value))"></label><label>Streaming 传输<select class="field" onchange="MimaNovelStudio.setProjectValue('model.streaming',this.value==='inherit'?null:this.value==='yes')"><option value="inherit" ${m.streaming===null?'selected':''}>跟随主 API</option><option value="yes" ${m.streaming===true?'selected':''}>开启 SSE</option><option value="no" ${m.streaming===false?'selected':''}>关闭流式</option></select></label><label>整份请求上下文字符上限（包含预设、世界书和正文）<input class="field" type="number" min="4000" step="1000" value="${g.contextBudgetChars||48000}" onchange="MimaNovelStudio.setProjectValue('generation.contextBudgetChars',Number(this.value))"></label><p class="row-sub">会优先保留完整规则、世界书和剧情档案；如果固定内容已超预算，会拒绝发送并说明实际字符数。这个数字是字符估算，不是模型的精确 Token 上限。</p><label class="novel-check"><input type="checkbox" ${g.autoAnalyzeOnAccept?'checked':''} onchange="MimaNovelStudio.setProjectValue('generation.autoAnalyzeOnAccept',this.checked)">采纳后分析剧情档案（额外 1 次请求）</label><p class="row-sub">自动补写 0 = 单次生成。旧项目保留原设置；每次补写都会另行调用 API。</p><label>自动补写上限<input class="field" type="number" min="0" max="8" value="${Number(g.maxAppendAttempts)||0}" onchange="MimaNovelStudio.setProjectValue('generation.maxAppendAttempts',Number(this.value))"></label><button class="ghost-btn" onclick="MimaNovelStudio.previewPrompt()">🔬 Prompt 预览</button><button class="ghost-btn" onclick="MimaNovelStudio.testNovelConnection()">◎ 测试小说模型连接（2 次小请求）</button><button class="tool-mini" onclick="MimaNovelStudio.resetModelSettings()">↻ 跟随主 API 配置</button></section><section class="novel-settings-card"><h3>小说宏身份（仅本小说使用）</h3><p class="row-sub">有 {{user}} 或 {{char}} 时，选择对应面具名称再发送；不继承当前剧情记录，未选择则中止请求并提示。</p><label>小说中的 User 面具<select class="field" onchange="MimaNovelStudio.patchProject({macroUserMaskId:this.value})"><option value="">未指定</option>${arr(assets.masks).map(x=>`<option value="${esc(x.id)}" ${project.macroUserMaskId===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select></label><label>小说中的 Char 面具<select class="field" onchange="MimaNovelStudio.patchProject({macroCharMaskId:this.value})"><option value="">未指定</option>${arr(assets.masks).map(x=>`<option value="${esc(x.id)}" ${project.macroCharMaskId===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select></label></section><section class="novel-settings-card"><h3>挂载 Preset</h3>${optionChecks(assets.presets,project.presetIds,'preset')}</section><section class="novel-settings-card"><h3>挂载 Worldbook</h3>${optionChecks(assets.worldbooks,project.worldbookIds,'worldbook')}</section><section class="novel-settings-card"><h3>主题</h3><div class="novel-theme-grid">${themes.map(t=>`<button class="novel-theme-card ${assets.themeSettings?.theme===t.id?'active':''}" data-theme-choice="${esc(t.id)}" data-novel-action="setTheme" data-novel-id="${esc(t.id)}"><strong>${esc(t.name)}</strong><span>${esc(t.description)}</span></button>`).join('')}</div></section><section class="novel-settings-card"><h3>阅读排版</h3><label>字体族<input class="field" value="${esc(a.fontFamily||'')}" placeholder="留空则继承咪嘛馆剧情字体" onchange="MimaNovelStudio.setProjectValue('appearance.fontFamily',this.value)"></label><label>字号<input class="field" type="number" min="12" max="30" value="${a.fontSize||17}" onchange="MimaNovelStudio.setProjectValue('appearance.fontSize',Number(this.value))"></label><label>行高<input class="field" type="number" min="1.2" max="2.8" step=".05" value="${a.lineHeight||1.9}" onchange="MimaNovelStudio.setProjectValue('appearance.lineHeight',Number(this.value))"></label><label>段距<input class="field" type="number" min="0" max="3" step=".1" value="${a.paragraphGap||1}" onchange="MimaNovelStudio.setProjectValue('appearance.paragraphGap',Number(this.value))"></label><label>首行缩进<input class="field" type="number" min="0" max="4" step=".25" value="${a.firstLineIndent??2}" onchange="MimaNovelStudio.setProjectValue('appearance.firstLineIndent',Number(this.value))"></label><label>正文宽度<input class="field" type="number" min="420" max="1200" value="${a.maxWidth||760}" onchange="MimaNovelStudio.setProjectValue('appearance.maxWidth',Number(this.value))"></label><label>Novel CSS<select class="field" onchange="MimaNovelStudio.setProjectValue('appearance.customCssId',this.value||null)"><option value="">不挂载</option>${arr(assets.cssPresets).filter(x=>x.scope==='novel'||x.surface==='novel').map(x=>`<option value="${esc(x.id)}" ${a.customCssId===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select></label><label class="novel-check"><input type="checkbox" ${a.customCssEnabled!==false?'checked':''} onchange="MimaNovelStudio.setProjectValue('appearance.customCssEnabled',this.checked)"> 启用项目 CSS</label></section><section class="novel-settings-card"><h3>导出 / 项目</h3><div class="toolbar"><button class="ghost-btn" onclick="MimaNovelStudio.exportProject('txt')">导出 TXT</button><button class="ghost-btn" onclick="MimaNovelStudio.exportProject('json')">导出 JSON</button><button class="danger-btn" onclick="MimaNovelStudio.deleteProject()">删除项目</button></div></section></div>`}
  async function toggleMount(kind,id,on){const key=kind==='preset'?'presetIds':'worldbookIds',next=new Set(project[key]);on?next.add(id):next.delete(id);await patchProject({[key]:[...next]})}
  function applyProjectAppearance(){if(!project){root.MimaFontManager?.releaseUsage?.('novel-reader');return;}const a=project.appearance||{},el=$('novel-studio-root');if(!el)return;
    if($('novel-modal')?.classList.contains('hidden'))root.MimaFontManager?.releaseUsage?.('novel-reader');
    else root.MimaFontManager?.useFamily?.('novel-reader',a.fontFamily||'').catch(error=>console.warn('[Novel Studio] 阅读字体未能加载，原文件和选择保留',error));
    if(novelCssOwner&&novelCssOwner!==project.id)releaseNovelCssForRescue();
    const inheritedFont='var(--font-story,var(--font-ui))';el.style.setProperty('--novel-reader-font',a.fontFamily||inheritedFont);el.style.setProperty('--novel-reader-size',`calc(${a.fontSize||17}px * var(--mima-component-unit,1))`);el.style.setProperty('--novel-reader-line-height',String(a.lineHeight||1.9));el.style.setProperty('--novel-reader-letter-spacing',`${a.letterSpacing||0}em`);el.style.setProperty('--novel-reader-paragraph-gap',`${a.paragraphGap||1}em`);el.style.setProperty('--novel-reader-indent',`${a.firstLineIndent??2}em`);el.style.setProperty('--novel-reader-max-width',`calc(${a.maxWidth||760}px * var(--mima-component-unit,1))`);let style=$('novel-project-custom-css');if(!style){style=document.createElement('style');style.id='novel-project-custom-css';document.head.appendChild(style);}
    if(new URLSearchParams(location.search).get('noCss')==='1'||root.MimaCssRecoveryBypass===true||a.customCssEnabled===false||!a.customCssId){
      ++novelCssEpoch;novelCssLoading=null;novelCssCurrent=null;style.textContent='';novelCssLease?.release();novelCssLease=null;return Promise.resolve({status:'CLEARED'});
    }
    const meta=assets.cssPresets.find(x=>x.id===a.customCssId);
    if(!meta||!(meta.scope==='novel'||meta.surface==='novel')){++novelCssEpoch;style.textContent='';novelCssLease?.release();novelCssLease=null;return Promise.resolve({status:'FAILED',error:'小说外观不存在或已改变作用域'});}
    const key=novelCssKey(project.id,meta);
    if(novelCssCurrent===key)return Promise.resolve({status:'APPLIED'});
    if(novelCssLoading===key)return novelCssTask;
    const epoch=++novelCssEpoch,owner=project.id,bodyId=meta.id;novelCssLoading=key;
    const task=(async()=>{let prepared=null;const previousCss=style.textContent;
      try{
        const full=await route(`/css-presets/${encodeURIComponent(bodyId)}/content`);
        if(novelCssEpoch!==epoch||project?.id!==owner)return {status:'STALE'};
        if(!(full.scope==='novel'||full.surface==='novel'))throw Error('此样式不属于小说');
        prepared=await root.MimaCssResources.prepare(full.css);
        const compiled=root.MimaTavernBridge.compileCustomCss({...full,css:prepared.css},'novel');
        if(novelCssEpoch!==epoch||project?.id!==owner||project.appearance?.customCssId!==bodyId)return {status:'STALE'};
        style.textContent=compiled;root.MimaUiDensity?.projectTag(style);
        await new Promise(resolve=>requestAnimationFrame(resolve));
        if(novelCssEpoch!==epoch||project?.id!==owner)return {status:'STALE'};
        if(getComputedStyle(el).display==='none'){style.textContent=previousCss;throw Error('新样式隐藏了小说界面，已保留原外观');}
        prepared.accept();novelCssLease?.release();novelCssLease=prepared;prepared=null;novelCssCurrent=key;novelCssOwner=owner;return {status:'APPLIED',id:bodyId,projectId:owner};
      }catch(error){if(novelCssEpoch===epoch){style.textContent=previousCss;notify('小说外观尚未应用：'+error.message);}return {status:'FAILED',error:error.message};}
      finally{prepared?.discard();if(novelCssEpoch===epoch)novelCssLoading=null;}
    })();novelCssTask=task;return task;
  }
  const novelCssKey=(projectId,preset)=>JSON.stringify([projectId,preset.id,preset.contentHash,preset.contentRevision]);
  function applyCssPreset(id,options={}){
    const requestedView=project?captureView():null;
    const run=()=>selectNovelCss(id,options,requestedView);
    const task=novelCssSelectionTail.then(run,run);
    novelCssSelectionTail=task.catch(()=>{});
    return task;
  }
  async function selectNovelCss(id,{enabled=true}={},requestedView){
    if(!project&&!requestedView){await open();if(!project)return {status:'NEEDS_TARGET'};}
    const view=requestedView||captureView();
    if(!mayApplyResponse(view))return {status:'STALE'};
    const rootEl=$('novel-studio-root'),style=$('novel-project-custom-css');
    const previous=style.textContent;
    const epoch=++novelCssEpoch;
    novelCssLoading=null;
    let prepared=null,painted=false,committed=false;
    const owns=()=>mayApplyResponse(view)&&novelCssEpoch===epoch;
    try{
      const fresh=checkedProject(await route(`/novels/${encodeURIComponent(view.projectId)}`),view.projectId);
      const css=id?await route(`/css-presets/${encodeURIComponent(id)}/content`):null;
      if(css&&!(css.scope==='novel'||css.surface==='novel'))throw Error('这份外观不属于小说');
      let candidate='';
      if(css&&enabled){
        if(root.MimaCssRecoveryBypass===true||new URLSearchParams(location.search).get('noCss')==='1')throw Error('当前停用了自定义外观');
        prepared=await root.MimaCssResources.prepare(css.css);
        candidate=root.MimaTavernBridge.compileCustomCss({...css,css:prepared.css},'novel');
      }
      if(!owns())return {status:'STALE'};
      style.textContent=candidate;root.MimaUiDensity?.projectTag(style);painted=true;
      const computed=getComputedStyle(rootEl);
      if(computed.display==='none'||computed.visibility==='hidden'||Number(computed.opacity)<.01)
        throw Error('此样式使小说主界面不可见');
      const saved=await route(`/novels/${encodeURIComponent(view.projectId)}/css-selection`,'POST',{
        cssId:id||null,enabled,expectedRevision:fresh.recordRevision,identity:css?root.MimaStandalone.cssSelectionIdentity(css):null
      });
      committed=true;
      if(!owns())return {status:'SAVED',projectId:view.projectId};
      project=saved;
      prepared?.accept();novelCssLease?.release();novelCssLease=prepared;prepared=null;
      novelCssCurrent=css&&enabled?novelCssKey(view.projectId,css):null;
      novelCssOwner=view.projectId;
      render();
      return {status:'APPLIED',projectId:view.projectId,id:id||null};
    }catch(error){
      if(painted&&owns()){style.textContent=previous;root.MimaUiDensity?.projectTag(style);}
      if(owns())render();
      notify('小说外观未应用：'+error.message);
      return {status:committed?'SAVED':'FAILED',error:error.message};
    }finally{prepared?.discard();}
  }
  function syncCssCatalog(rows){
    assets.cssPresets=rows;
    if(!$('novel-modal')?.classList.contains('hidden'))return applyProjectAppearance();
  }

  function render(){const box=$('novel-studio-root');if(!box)return;const oldReadingTop=box.querySelector('.novel-reader')?.scrollTop||0,sameReading=lastRenderedProject===project?.id&&lastRenderedChapter===project?.activeChapterId;
    if(lastRenderedProject===project?.id){
      box.querySelectorAll('details[data-state-key]').forEach(el=>expandedDetails.set(detailsKey(lastRenderedProject,el.dataset.stateKey),el.open));
      const ta=$('novel-chapter-editor');if(ta?.dataset.dirty==='1')pendingEditors.set(draftEditorKey(lastRenderedProject,lastRenderedChapter),ta.value);
      const note=$('novel-director-note');if(note?.dataset.dirty==='1')pendingEditors.set(directorEditorKey(lastRenderedProject),note.value);
    }
    box.innerHTML=`<div class="novel-mobile-tabs"><button class="${mobileTab==='chapters'?'active':''}" onclick="MimaNovelStudio.setTab('chapters')">章节</button><button class="${mobileTab==='reader'?'active':''}" onclick="MimaNovelStudio.setTab('reader')">正文</button><button class="${mobileTab==='memory'?'active':''}" onclick="MimaNovelStudio.setTab('memory')">剧情档案</button><button class="${mobileTab==='settings'?'active':''}" onclick="MimaNovelStudio.setTab('settings')">设置</button></div><aside class="novel-sidebar ${mobileTab==='chapters'?'mobile-visible':''}"><div class="novel-sidebar-actions"><button class="primary-btn" onclick="MimaNovelStudio.chooseTxt()">⇧ 导入 TXT</button><button class="ghost-btn" onclick="MimaNovelStudio.createProject()">＋ 空白项目</button></div><div class="novel-project-list">${projectListHtml()}</div>${project?`<div class="novel-chapter-list"><div class="novel-section-label">章节 · ${project.chapterOrder.length}</div><input type="search" class="field" placeholder="搜索章节" value="${esc(chapterSearch)}" oninput="MimaNovelStudio.filterChapters(this.value)">${project.createdFrom==='txt_import'?'<button class="tool-mini novel-reparse" onclick="MimaNovelStudio.reparseChapters()">↻ 重识别 TXT 章节</button>':''}${chapterListHtml()}</div>`:''}</aside><main class="novel-reader ${mobileTab==='reader'?'mobile-visible':''}">${readerHtml()}</main><aside class="novel-inspector ${mobileTab==='memory'||mobileTab==='settings'?'mobile-visible':''}"><div class="novel-inspector-tabs"><button class="${mobileTab!=='settings'?'active':''}" onclick="MimaNovelStudio.setTab('memory')">剧情档案</button><button class="${mobileTab==='settings'?'active':''}" onclick="MimaNovelStudio.setTab('settings')">设置</button></div>${mobileTab==='settings'?settingsHtml():memoryHtml()}</aside>`;applyProjectAppearance();renderDraftArea();lastRenderedProject=project?.id||'';lastRenderedChapter=project?.activeChapterId||'';
    box.querySelectorAll('details[data-state-key]').forEach(el=>{const key=detailsKey(lastRenderedProject,el.dataset.stateKey);if(expandedDetails.has(key))el.open=expandedDetails.get(key)});
    const archive=box.querySelector('.novel-archive-tools'),mount=box.querySelector('[data-novel-archive-mount]');
    const hydrate=()=>{if(archive?.open&&mount&&!mount.dataset.loaded){mount.innerHTML=renderChapterArchive(activeChapter());mount.dataset.loaded='1';mount.querySelectorAll('details[data-state-key]').forEach(el=>{const key=detailsKey(project.id,el.dataset.stateKey);if(expandedDetails.has(key))el.open=expandedDetails.get(key);});}};
    archive?.addEventListener('toggle',hydrate);hydrate();if(sameReading&&box.querySelector('.novel-reader'))box.querySelector('.novel-reader').scrollTop=oldReadingTop;
    const editor=$('novel-chapter-editor'),note=$('novel-director-note');const savedEditor=pendingEditors.get(draftEditorKey(lastRenderedProject,lastRenderedChapter));if(editor){if(savedEditor!==undefined){editor.value=savedEditor;editor.dataset.dirty='1';}editor.addEventListener('input',()=>{editor.dataset.dirty='1';pendingEditors.set(draftEditorKey(lastRenderedProject,lastRenderedChapter),editor.value);});}
    const savedNote=pendingEditors.get(directorEditorKey(lastRenderedProject));if(note){if(savedNote!==undefined){note.value=savedNote;note.dataset.dirty='1';}note.addEventListener('input',()=>{note.dataset.dirty='1';pendingEditors.set(directorEditorKey(lastRenderedProject),note.value);});}
    filterChapters(chapterSearch);
  }
  function filterChapters(query){chapterSearch=String(query||'').toLocaleLowerCase();const box=$('novel-studio-root');box?.querySelectorAll('.novel-chapter-item').forEach(el=>{el.hidden=!!chapterSearch&&!el.dataset.title.includes(chapterSearch)})}
  function stopGeneration(){novelRunController?.abort();notify('已请求停止，正在保存已收到的草稿');}
  function setTab(tab){mobileTab=['chapters','reader','memory','settings'].includes(tab)?tab:'reader';render()}
  function download(name,text,type='text/plain;charset=utf-8'){const blob=new Blob([text],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
  async function exportProject(kind){if(!project)return;const data=await route(`/novels/${encodeURIComponent(project.id)}/export/${kind}`);if(kind==='txt')download(data.name,data.text);else download(data.name,JSON.stringify(data.project,null,2),'application/json')}
  root.MimaNovelStudio={stopGeneration,getCurrentProject:()=>project?structuredClone(project):null,applyCssPreset,syncCssCatalog,getCssTarget:()=>project?{id:project.id,epoch:viewEpoch}:null,open,close,releaseNovelCssForRescue,refresh,createProject,chooseTxt,importTxt,reparseChapters,selectProject,selectChapter,discardEmptyAutoChapter,saveChapter,saveSegment,patchProject,chapterAction,renameChapter,splitChapter,moveChapter,deleteChapter,deleteProject,previewPrompt,continueNovel,continueDraft,testNovelConnection,resetModelSettings,editDraft,rejectDraft,regenerateDraft,acceptDraft,analyzeCurrent,rebuildMemory,setTheme,setProjectValue,toggleMount,setTab,filterChapters,reviewLegacyItem,exportProject,renderChapterArchive,formatMemoryObject,decodeTxtFile};
  // Dynamic IDs remain data, never inserted into JavaScript or event-handler source.
  async function previewDraft(id){return previewPrompt('append',id);}
  const delegated={previewDraft,selectProject,selectChapter,saveSegment,continueDraft,editDraft,regenerateDraft,rejectDraft,acceptDraft,setTheme};
  document.addEventListener('click',event=>{
    const button=event.target.closest?.('[data-novel-action]');
    if(!button?.closest('#novel-studio-root')||button.disabled)return;
    const action=button.dataset.novelAction,fn=Object.prototype.hasOwnProperty.call(delegated,action)?delegated[action]:null;
    if(!fn)return;
    Promise.resolve().then(()=>fn(button.dataset.novelId)).catch(e=>reportNovelError(e,'小说操作'));
  });
  document.addEventListener('change',event=>{
    const input=event.target.closest?.('[data-novel-mount]');
    if(!input?.closest('#novel-studio-root'))return;
    Promise.resolve().then(()=>toggleMount(input.dataset.novelKind,input.dataset.novelId,input.checked)).catch(e=>reportNovelError(e,'挂载小说素材'));
  });
  window.addEventListener('DOMContentLoaded',()=>{$('novel-file-input')?.addEventListener('change',e=>importTxt(e.target.files?.[0]));});
})();
