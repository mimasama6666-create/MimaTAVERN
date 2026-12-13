/* MimaTAVERN opt-in, read-only performance sampling. No storage, network,
 * content inspection, global API monkey-patching or automatic background work. */
(()=>{'use strict';
  let state=null,observer=null,taskObservers=[],frameRaf=0,inputRaf=0,inputTimes=[],runSequence=0;
  const now=()=>performance.now();
  const finite=n=>Number.isFinite(n)?Math.round(n*10)/10:0;
  function isVisible(){return document.visibilityState==='visible';}
  function visibleElapsed(s){return s.foregroundMs+(s.foregroundAt!==null?now()-s.foregroundAt:0);}
  function onVisibility(){if(!state)return;const s=state;
    if(!isVisible()&&s.foregroundAt!==null){s.foregroundMs+=now()-s.foregroundAt;s.foregroundAt=null;stopFrameSampling();}
    else if(isVisible()&&s.foregroundAt===null){s.foregroundAt=now();scheduleFrameSampling();}
  }
  const buckets=[16,25,33,50,75,100,150,250,500,1000,Infinity];
  const histogram=()=>({count:0,maxMs:0,bins:buckets.map(()=>0)});
  function sample(metric,ms){metric.count++;metric.maxMs=Math.max(metric.maxMs,ms);metric.bins[buckets.findIndex(limit=>ms<=limit)]++;}
  function percentile(metric,ratio){let n=0;for(let i=0;i<metric.bins.length;i++){n+=metric.bins[i];if(n>=Math.ceil(metric.count*ratio))return Number.isFinite(buckets[i])?buckets[i]:metric.maxMs;}return null;}
  function latency(metric){return {count:metric.count,maxMs:finite(metric.maxMs),p50UpperMs:metric.count?percentile(metric,.5):null,p95UpperMs:metric.count?percentile(metric,.95):null,histogram:metric.bins.slice(),bucketUpperMs:buckets.map(x=>Number.isFinite(x)?x:'above_1000')};}
  function onInput(){
    if(!state||state.endedISO||!isVisible())return;
    if(inputTimes.length<256)inputTimes.push(now());else state.inputOmitted++;
    if(!inputRaf)inputRaf=requestAnimationFrame(()=>{
      inputRaf=0;const s=state;if(!s||s.endedISO)return;
      const end=now();for(const at of inputTimes)sample(s.inputLatency,end-at);inputTimes=[];
    });
  }
  function stopFrameSampling(){if(frameRaf)cancelAnimationFrame(frameRaf);frameRaf=0;if(inputRaf)cancelAnimationFrame(inputRaf);inputRaf=0;inputTimes=[];}
  function scheduleFrameSampling(){stopFrameSampling();const s=state;if(!s||s.endedISO||!isVisible())return;let previous=0;
    function frame(t){frameRaf=0;if(state!==s||s.endedISO||!isVisible())return;
      if(previous){const delta=t-previous;sample(s.frameHistogram,delta);s.frames.measured++;s.frames.maxGapMs=Math.max(s.frames.maxGapMs,delta);
        if(delta>33)s.frames.over33++;if(delta>50)s.frames.over50++;if(delta>100)s.frames.over100++;}
      previous=t;frameRaf=requestAnimationFrame(frame);
    }
    frameRaf=requestAnimationFrame(frame);
  }
  function edgeUpdate({requests=0,changes=0,writes=0,duration=0}){
    const s=state;if(!s||s.endedISO||!isVisible())return;
    s.edges.refreshRequests+=requests;s.edges.stateChanges+=changes;s.edges.overlayWrites+=writes;
    if(duration>=0&&!requests){s.edges.flushes++;s.edges.maxFlushMs=Math.max(s.edges.maxFlushMs,duration);}
  }
  function tally(kind,duration=0,extra={}){
    const s=state;if(!s||s.endedISO||!isVisible())return;
    const k=['native_refresh','history_hydrate','history_suspend','history_update','compat_render','stream_dom_patch'].includes(kind)?kind:null;
    if(!k)return;
    const entry=s.operations[k];entry.count++;
    if(Number.isFinite(duration)&&duration>=0){entry.measured++;entry.totalMs+=duration;entry.maxMs=Math.max(entry.maxMs,duration);}
    if(k==='native_refresh'){entry.created+=Number(extra.created)||0;entry.reused+=Number(extra.reused)||0;entry.messagesMax=Math.max(entry.messagesMax,Number(extra.messages)||0);}
    if(k==='history_update'){entry.hydrated+=Number(extra.hydrated)||0;entry.suspended+=Number(extra.suspended)||0;}
  }
  const detailKinds=['css_apply_start','css_apply_success','css_apply_failed','css_apply_cancelled','css_apply_skipped','css_style_write',
    'css_resource_prepare','css_resource_ready','css_selector_compile','css_style_mount','css_canvas_settled','reading_paper',
    'font_idb_metadata','font_idb_binary','font_face_register','font_face_load_start','font_face_load_success','font_face_load_error'];
  function detail(kind,duration=0,extra={}){
    const s=state;if(!s||s.endedISO||!isVisible()||!detailKinds.includes(kind))return;
    const entry=s.phases[s.phase].events[kind];entry.count++;
    if(Number.isFinite(duration)&&duration>0){entry.totalMs+=duration;entry.maxMs=Math.max(entry.maxMs,duration);}
    if(Number.isFinite(extra.bytes))entry.bytes+=Math.max(0,extra.bytes);
  }
  function markIdle(){
    const s=state;if(!s||s.endedISO||s.phase==='idle')return false;
    s.phases.initialization.endedAtMs=visibleElapsed(s);
    s.phase='idle';s.phases.idle.startedAtMs=visibleElapsed(s);
    return true;
  }
  function armNextReload(){
    // Explicit one-shot request. Nothing starts in the background otherwise.
    try{sessionStorage.setItem('mima-perf-one-shot-start','1');return true;}catch(_){return false;}
  }
  function observeMutations(root,id){if(!root||typeof MutationObserver!=='function')return;
    const mo=new MutationObserver(records=>{const s=state;if(!s||!isVisible())return;
      const count=records.length;s.mutations[id].batches++;s.mutations[id].records+=count;
      // Count only mutation records; do not read descendant text or geometry.
      // A bounded traversal prevents the observer itself becoming a hot path.
      for(let i=0;i<Math.min(count,400);i++){const r=records[i];if(r.type==='characterData')s.mutations[id].textChanges++;
        else{s.mutations[id].added+=r.addedNodes.length;s.mutations[id].removed+=r.removedNodes.length;}}
      if(count>400)s.mutations[id].omittedRecords+=count-400;
    });
    mo.observe(root,{subtree:true,childList:true,characterData:true});taskObservers.push(mo);
  }
  function installObservers(){
    if(typeof PerformanceObserver==='function'){
      const supported=PerformanceObserver.supportedEntryTypes||[];
      for(const type of ['longtask','long-animation-frame']){
        if(!supported.includes(type))continue;
        try{const po=new PerformanceObserver(list=>{if(!state||!isVisible())return;for(const entry of list.getEntries()){
          // The browser's observer may include tasks before the current session.
          if(entry.startTime<state.startedAt)continue;
          const metric=type==='longtask'?state.longTasks:state.longFrames;
          metric.count++;metric.maxMs=Math.max(metric.maxMs,entry.duration);metric.totalMs+=entry.duration;
        }});po.observe({type,buffered:false});
          if(type==='longtask')observer=po;else taskObservers.push(po);
        }catch(_){}
      }
    }
    observeMutations(document.getElementById('story-chat-box'),'native');
    observeMutations(document.getElementById('compat-messages'),'compat');
    document.addEventListener('visibilitychange',onVisibility);
    document.getElementById('story-input')?.addEventListener('input',onInput,{passive:true});
  }
  function cleanup(){stopFrameSampling();observer?.disconnect();observer=null;
    for(const o of taskObservers)o.disconnect();taskObservers=[];
    document.removeEventListener('visibilitychange',onVisibility);
    document.getElementById('story-input')?.removeEventListener('input',onInput);
  }
  function create(){const operations={};for(const k of ['native_refresh','history_hydrate','history_suspend','history_update','compat_render','stream_dom_patch'])operations[k]={count:0,measured:0,totalMs:0,maxMs:0,created:0,reused:0,messagesMax:0,hydrated:0,suspended:0};
    const mut=()=>({batches:0,records:0,textChanges:0,added:0,removed:0,omittedRecords:0});
    const events=()=>Object.fromEntries(detailKinds.map(k=>[k,{count:0,totalMs:0,maxMs:0,bytes:0}]));
    return {recordingId:++runSequence,canvasStart:window.MimaThemeCanvas?.getStats?.()||null,canvasEnd:null,canvasTrace:null,startedAt:now(),startedISO:new Date().toISOString(),foregroundAt:isVisible()?now():null,foregroundMs:0,
      phase:'initialization',phases:{initialization:{startedAtMs:0,endedAtMs:null,events:events()},idle:{startedAtMs:null,endedAtMs:null,events:events()}},
      operations,mutations:{native:mut(),compat:mut()},frames:{measured:0,over33:0,over50:0,over100:0,maxGapMs:0},frameHistogram:histogram(),inputLatency:histogram(),inputOmitted:0,edges:{refreshRequests:0,stateChanges:0,overlayWrites:0,flushes:0,maxFlushMs:0},
      longTasks:{count:0,totalMs:0,maxMs:0},longFrames:{count:0,totalMs:0,maxMs:0},
      support:{longTasks:false,longAnimationFrames:false,heap:!!performance.memory},endedISO:null,stoppedDurationMs:null};
  }
  function start(){if(state&&state.endedISO)reset();if(state)return false;
    state=create();window.MimaThemeCanvas?.diagnosticTraceStart?.();installObservers();state.support.longTasks=!!observer;
    state.support.longAnimationFrames=typeof PerformanceObserver==='function'&&taskObservers.some(o=>o instanceof PerformanceObserver);
    scheduleFrameSampling();return true;
  }
  function stop(){if(!state||state.endedISO)return false;const s=state;
    s.stoppedDurationMs=visibleElapsed(s);s.endedISO=new Date().toISOString();
    if(s.foregroundAt!==null){s.foregroundMs=s.stoppedDurationMs;s.foregroundAt=null;}
    s.phases[s.phase].endedAtMs=s.stoppedDurationMs;
    s.canvasEnd=window.MimaThemeCanvas?.getStats?.()||null;s.canvasTrace=window.MimaThemeCanvas?.diagnosticTraceEnd?.()||null;
    cleanup();return true;
  }
  function reset(){if(state&&!state.endedISO)stop();state=null;return true;}
  function statsOf(entry){const e={count:entry.count};if(entry.measured)e.duration={totalMs:finite(entry.totalMs),maxMs:finite(entry.maxMs),avgMs:finite(entry.totalMs/entry.measured)};
    if(entry.created||entry.reused)e.nodes={created:entry.created,reused:entry.reused,messagesMax:entry.messagesMax};
    if(entry.hydrated||entry.suspended)e.messages={hydrated:entry.hydrated,suspended:entry.suspended};return e;}
  function targetLabel(el){return el.tagName.toLowerCase()+(el.id?'#'+el.id.slice(0,80):[...el.classList].slice(0,2).map(x=>'.'+x.slice(0,60)).join(''));}
  function paintedBox(el){
    const rect=el.getBoundingClientRect(),style=getComputedStyle(el);
    const width=Math.max(0,Math.min(innerWidth,rect.right)-Math.max(0,rect.left));
    const height=Math.max(0,Math.min(innerHeight,rect.bottom)-Math.max(0,rect.top));
    return {style,area:width*height,visible:width>0&&height>0&&style.display!=='none'&&style.visibility!=='hidden'&&Number(style.opacity)!==0};
  }
  function compositionSnapshot(){
    const masks=[],backdrops=[];let maskCount=0,backdropCount=0,maskMax=0,backdropMax=0;
    const elements=document.querySelectorAll('body,body *'),limit=Math.min(elements.length,12000);
    for(let i=0;i<limit;i++){
      const el=elements[i],s=getComputedStyle(el),mask=s.maskImage||s.webkitMaskImage||'none',backdrop=s.backdropFilter||s.webkitBackdropFilter||'none';
      if(mask==='none'&&backdrop==='none')continue;
      const box=paintedBox(el);if(!box.visible)continue;
      const row={target:targetLabel(el),visibleAreaPx:finite(box.area)};
      if(mask!=='none'){maskCount++;maskMax=Math.max(maskMax,box.area);masks.push(row);}
      if(backdrop!=='none'){backdropCount++;backdropMax=Math.max(backdropMax,box.area);backdrops.push(row);}
    }
    const largest=rows=>rows.sort((a,b)=>b.visibleAreaPx-a.visibleAreaPx).slice(0,30);
    return {mask:{count:maskCount,maxVisibleAreaPx:finite(maskMax),largest:largest(masks)},backdrop:{count:backdropCount,maxVisibleAreaPx:finite(backdropMax),largest:largest(backdrops)},scanned:limit,truncated:elements.length>limit};
  }
  function animationSnapshot(){
    if(typeof document.getAnimations!=='function')return {supported:false};
    const list=document.getAnimations(),sampled=list.slice(0,400),targets=[];let running=0,visibleTargets=0;
    for(const animation of sampled){
      if(animation.playState!=='running')continue;running++;
      const effect=animation.effect,el=effect?.target;if(!el?.isConnected)continue;
      const box=paintedBox(el);if(box.visible)visibleTargets++;
      const duration=effect.getTiming().duration;
      targets.push({animationName:animation.animationName||animation.transitionProperty||'script',target:targetLabel(el),visible:box.visible,
        visibleAreaPx:finite(box.area),durationMs:typeof duration==='number'?finite(duration):duration,
        properties:[...new Set(effect.getKeyframes().flatMap(f=>Object.keys(f)).filter(k=>!['offset','computedOffset','easing','composite'].includes(k)))].slice(0,20)});
    }
    targets.sort((a,b)=>b.visibleAreaPx-a.visibleAreaPx);
    return {supported:true,total:list.length,sampled:sampled.length,running,visibleTargets,targets:targets.slice(0,30),truncated:list.length>400||targets.length>30};
  }
  function snapshot(){const s=state;if(!s)return {status:'not_started'};
    const active=!s.endedISO,seconds=Math.max(.001,(active?visibleElapsed(s):s.stoppedDurationMs)/1000);
    const op=Object.fromEntries(Object.entries(s.operations).map(([k,v])=>[k,statsOf(v)]));
    const dom={nativeArticleCount:document.querySelectorAll('#story-chat-box > article.message').length,
      nativeLiveCount:document.querySelectorAll('#story-chat-box > article.message[data-mima-native-window="live"]').length,
      compatMessageCount:document.querySelectorAll('#compat-messages > .message').length,
      registeredFontFaces:document.fonts?.size??null,styleSheetCount:document.styleSheets.length};
    const memory=performance.memory?{usedJSHeapBytes:Number(performance.memory.usedJSHeapSize)||null,
      totalJSHeapBytes:Number(performance.memory.totalJSHeapSize)||null,source:'Chromium only; not device RAM'}:null;
    const signals=[];
    if(op.native_refresh.count>=10&&op.native_refresh.count/seconds>1)signals.push('原生剧情刷新频繁；检查生成中的刷新节奏与重新生成 HTML 的范围');
    if(op.stream_dom_patch.duration?.maxMs>50)signals.push('流式正文某次 DOM 更新超过 50ms；可能与 HTML 或大段文本重建有关');
    if(op.native_refresh.duration?.maxMs>50)signals.push('至少一次原生剧情刷新超过 50ms；需要结合具体消息体量确认耗时来源');
    if(op.history_hydrate.count>=30)signals.push('历史消息重新挂载较多；留意滚动边界抖动');
    if(s.frames.measured>=12&&s.frames.over100/s.frames.measured>.1)signals.push('采样期间检测到较多超过 100ms 的帧间隔；可能存在卡顿，但不等于 GPU 重绘次数');
    if(s.longTasks.count)signals.push('浏览器记录到主线程长任务，可能影响触控与滚动响应');
    if(!signals.length)signals.push('当前样本未达到内置提示阈值；不代表已经证明没有性能问题');
    return {diagnostic:'MimaTAVERN-performance-readonly-v2',build:document.querySelector('meta[name="mima-release"]')?.content||'unknown',active,
      startedAt:s.startedISO,endedAt:s.endedISO,foregroundSeconds:finite(seconds),
      visibilityNow:document.visibilityState,screen:{width:innerWidth,height:innerHeight,devicePixelRatio:devicePixelRatio||1},
      support:{...s.support,notes:'iOS Safari 通常不支持 JS heap / Long Tasks；缺失意味着无法观测，不能写成 0 负载'},
      operations:op,domMutations:s.mutations,frameIntervalSample:{...s.frames,...latency(s.frameHistogram),method:'continuous foreground RAF while explicitly recording'},
      inputToNextFrame:{...latency(s.inputLatency),omitted:s.inputOmitted,method:'input timestamp to next RAF; no text sampled'},native_polish_edge_update:{...s.edges,maxFlushMs:finite(s.edges.maxFlushMs)},composition:compositionSnapshot(),
      browserLongTasks:{count:s.longTasks.count,totalMs:finite(s.longTasks.totalMs),maxMs:finite(s.longTasks.maxMs)},
      browserLongAnimationFrames:{count:s.longFrames.count,totalMs:finite(s.longFrames.totalMs),maxMs:finite(s.longFrames.maxMs)},
      pageSnapshot:dom,memory,signals,
      stages:{current:s.phase,initialization:s.phases.initialization,idle:s.phases.idle,
        note:'仅记录开启后至人工切换阶段之间的实际操作；初始化阶段不自动推定字体已完成解码'},
      fonts:window.MimaFontManager?.runtimeMetrics?.()||null,cssAnimations:animationSnapshot(),themeCanvas:{before:s.canvasStart,after:active?window.MimaThemeCanvas?.getStats?.()||null:s.canvasEnd,trace:active?window.MimaThemeCanvas?.diagnosticTraceSnapshot?.()||null:s.canvasTrace},
      limitations:['不是电量或 CPU 使用率读数，无法归因到具体 CSS GPU 合成','DOM mutation 是内容变化计数，不是实际绘制次数','只观测主页面的原生与兼容剧情容器；iframe 和小手机内部变化不在统计中','记录仅保存在当前页面内存，刷新会清空；不会上传或写入任何剧情数据']};
  }
  window.MimaPerfDiagnostics=Object.freeze({start,stop,reset,snapshot,mark:tally,detail,edgeUpdate,markIdle,armNextReload,recordingId:()=>state?.recordingId??null,isRunning:()=>!!state&&!state.endedISO});
  // Only enabled by pressing the explicit 'record next startup' control.
  try{if(sessionStorage.getItem('mima-perf-one-shot-start')==='1'){
    sessionStorage.removeItem('mima-perf-one-shot-start');start();
  }}catch(_){}
})();
