/* MimaTAVERN native generation diagnostics: isolated from every canonical store.
   Automatic Prompt assembly, Memory and generation never consume this database.
   Only an explicitly confirmed manual recovery may copy a retained reply back.
   Failed writes are reported, never used to classify a model reply as successful. */
(()=>{'use strict';
 const DB='MimaTAVERN_Native_Diagnostics_V1',STORE='entries',CANDIDATES='full_candidates',META='entry_meta_v1',MAINT='diagnostic_meta_state_v1',REQUESTS='request_payloads_v1';
 const LIMIT_COUNT=30,LIMIT_DAYS=14,LIMIT_BYTES=24*1024*1024,MAX_REQUEST_CHARS=4*1024*1024,MAX_BAD_REPLY_CHARS=128*1024;
 let dbPromise=null,queue=Promise.resolve(),lastError='';
 const pickString=(s,max)=>String(s??'').slice(0,max);
 const bodyKey=id=>id+':body';
 function notice(e){lastError=`${e?.name||'StorageError'}：${e?.message||String(e)}`;console.error('咪嘛馆诊断日志无法持久化（未改写剧情数据库）',e);}
 function open(){
   if(!('indexedDB' in window))return Promise.reject(new Error('当前浏览器不支持 IndexedDB，无法保留诊断日志'));
   if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{
     const r=indexedDB.open(DB,5);
     r.onupgradeneeded=(upgrade)=>{
       const db=r.result,st=db.objectStoreNames.contains(STORE)?r.transaction.objectStore(STORE):db.createObjectStore(STORE,{keyPath:'id'});
       // Upgrade the existing diagnostic store in place. IndexedDB builds this
       // index for legacy rows without copying them into application memory.
       if(!st.indexNames.contains('sessionId'))st.createIndex('sessionId','sessionId',{unique:false});
       if(!st.indexNames.contains('traceId'))st.createIndex('traceId','traceId',{unique:false});
       if(!db.objectStoreNames.contains(CANDIDATES))db.createObjectStore(CANDIDATES,{keyPath:'id'});
       if(!db.objectStoreNames.contains(REQUESTS))db.createObjectStore(REQUESTS,{keyPath:'id'});
       const meta=db.objectStoreNames.contains(META)?r.transaction.objectStore(META):db.createObjectStore(META,{keyPath:'id'});
       if(!meta.indexNames.contains('createdAtMs'))meta.createIndex('createdAtMs','createdAtMs');
       if(!meta.indexNames.contains('sessionId'))meta.createIndex('sessionId','sessionId');
       if(!meta.indexNames.contains('generation'))meta.createIndex('generation',['sessionId','generationId','generationAttempt','action']);
       if(!db.objectStoreNames.contains(MAINT))db.createObjectStore(MAINT,{keyPath:'id'});
       // Brand-new installations have no legacy rows to migrate.
       if(upgrade.oldVersion===0)r.transaction.objectStore(MAINT).put({id:'migration',entriesDone:true,candidatesDone:true,entryKey:null,candidateKey:null});
     };
     r.onerror=()=>reject(r.error||new Error('诊断数据库打开失败'));
     r.onsuccess=()=>{const db=r.result;db.onversionchange=()=>{db.close();dbPromise=null};resolve(db);};
     r.onblocked=()=>reject(new Error('其他标签正在升级诊断日志数据库'));
   }).catch(e=>{dbPromise=null;throw e});
   return dbPromise;
 }
 function waitRequest(req){return new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error||new Error('诊断存储请求失败'))})}
 // Metadata is the only input to routine pruning and list rendering. A legacy
 // full row is materialized only once in a bounded, resumable migration batch.
 function transact(job){const next=queue.then(job).then(value=>{lastError='';return value});queue=next.catch(notice);return next;}
 function finished(tx){return new Promise((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||new Error('诊断日志事务已中止'));tx.onerror=event=>reject(event.target?.error||tx.error||new Error('诊断日志事务失败'));});}
 function roughSize(row){try{return JSON.stringify(row).length*2+(Number(row?.requestArchive?.blob?.size)||0)}catch(_){return null;}}
 function metadata(row,prior=null){
   const stateBytes=roughSize(row);
   return {id:String(row.id),sessionId:String(row.sessionId||''),traceId:String(row.traceId||''),
     action:String(row.action||''),turnId:String(row.turnId||''),requestId:String(row.requestId||''),
     generationId:String(row.generationId||''),generationAttempt:Number(row.generationAttempt)||0,
     createdAt:String(row.createdAt||''),createdAtMs:Number.isFinite(Number(row.createdAtMs))&&Number(row.createdAtMs)>0?Number(row.createdAtMs):null,
     status:String(row.status||''),requestOperation:String(row.requestOperation||row.requestAudit?.operation||''),model:String(row.model||''),phase:String(row.phase||''),
     estimatedInputTokens:row.estimatedInputTokens??row.requestTokenEstimate?.inputTokens??row.requestAudit?.tokenEstimate?.inputTokens??null,
     finishKind:String(row.finishKind||''),finishReason:String(row.finishReason||''),
     errorCode:String(row.error?.code||''),httpStatus:Number(row.transport?.httpStatus||row.error?.status)||0,
     requestSent:row.requestSent!==false,requestSerialized:row.requestSerialized===true||!!row.request,fetchInvoked:row.fetchInvoked===true,requestDispatchAttempted:row.requestDispatchAttempted===true,responseReceived:!!row.transport?.responseReceivedAt,manualRecovery:!!row.manualRecovery,
     entryBytes:stateBytes===null?null:stateBytes+(row.requestPayloadBytes||0),candidateBytes:prior?.candidateBytes??0,
     hasCandidate:prior?.hasCandidate===true,settledAt:row.settledAt||null,committedQuota:row.committedQuota===true,
     revision:(Number(prior?.revision)||0)+1};
 }
 const BATCH=6;
 // The checkpoint and metadata rows are updated in the very same transaction;
 // refreshing mid-upgrade repeats at most the unfinished batch, never clears data.
 async function migrationStep(){
   const db=await open(),tx=db.transaction([STORE,CANDIDATES,META,MAINT],'readwrite');
   const entries=tx.objectStore(STORE),candidates=tx.objectStore(CANDIDATES),meta=tx.objectStore(META),control=tx.objectStore(MAINT);
   const saved=await waitRequest(control.get('migration'));
   const state=saved||{id:'migration',entriesDone:false,candidatesDone:false,entryKey:null,candidateKey:null};
   if(!state.entriesDone){
     const range=state.entryKey==null?null:IDBKeyRange.lowerBound(state.entryKey,true);
     const keys=await waitRequest(entries.getAllKeys(range,BATCH));
     for(const id of keys){
       const existing=await waitRequest(meta.get(id));
       if(!existing){const row=await waitRequest(entries.get(id));if(row){
         const candidate=await waitRequest(candidates.get(id));
         const m=metadata(row);if(candidate){m.hasCandidate=true;m.candidateBytes=roughSize(candidate);}meta.put(m);
       }}
     }
     if(keys.length)state.entryKey=keys[keys.length-1];
     if(keys.length<BATCH)state.entriesDone=true;
   }else if(!state.candidatesDone){
     // Check orphan candidates by primary KEY only. Orphans are preserved
     // during migration; subsequent maintenance may discard only verified orphans.
     const range=state.candidateKey==null?null:IDBKeyRange.lowerBound(state.candidateKey,true);
     const keys=await waitRequest(candidates.getAllKeys(range,BATCH));
     for(const id of keys){
       const m=await waitRequest(meta.get(id));
       if(m&&!m.hasCandidate){const c=await waitRequest(candidates.get(id));
         if(c){m.hasCandidate=true;m.candidateBytes=roughSize(c);m.revision++;meta.put(m);}}
       else if(!m){
         const parent=await waitRequest(entries.get(id));
         if(!parent){const c=await waitRequest(candidates.get(id));if(c){
           // A legacy orphan has no verified generation identity. Preserve the
           // bytes until their own 14-day expiry; never attach them to a new turn.
           const at=Date.parse(c.storedAt||'');
           meta.put({id:String(id),sessionId:'',createdAtMs:Number.isFinite(at)?at:Date.now(),
             status:'orphan',orphan:true,entryBytes:0,candidateBytes:roughSize(c),hasCandidate:true,revision:1});
         }}
       }
     }
     if(keys.length)state.candidateKey=keys[keys.length-1];
     if(keys.length<BATCH)state.candidatesDone=true;
   }
   control.put(state);await finished(tx);
   return state.entriesDone&&state.candidatesDone;
 }
 // Strictly no destructive prune while the legacy metadata view is incomplete.
 async function migrated(){
   const db=await open(),tx=db.transaction(MAINT,'readonly');
   const state=await waitRequest(tx.objectStore(MAINT).get('migration'));
   return state?.entriesDone===true&&state?.candidatesDone===true;
 }
 async function ensureMigrated(){
   // Each IndexedDB transaction yields control back to the browser. No onupgrade
   // cursor clones a multi-megabyte Prompt into a single JavaScript array.
   while(!(await migrated()))await migrationStep();
 }
 async function prune(){
   if(!(await migrated()))return false;
   const db=await open(),tx=db.transaction(META,'readonly');
   const rows=await waitRequest(tx.objectStore(META).getAll());
   if(rows.some(m=>!Number.isSafeInteger(m.entryBytes)||m.entryBytes<0||!Number.isFinite(m.createdAtMs)||m.createdAtMs<=0||
     (m.hasCandidate&&(!Number.isSafeInteger(m.candidateBytes)||m.candidateBytes<0))))
     throw Error('E_DIAGNOSTIC_METADATA_INCOMPLETE: 已停止自动清理，原始记录未变更');
   rows.sort((a,b)=>b.createdAtMs-a.createdAtMs||String(b.id).localeCompare(String(a.id)));
   const cutoff=Date.now()-LIMIT_DAYS*86400000,deletes=[];let kept=0,bytes=0,pinned=0;
   for(const m of rows){
     const size=m.entryBytes+(m.hasCandidate?m.candidateBytes:0);
     const active=['preparing','requesting','provider_returned'].includes(m.status)&&m.createdAtMs>=Date.now()-12*3600000;
     const expired=m.createdAtMs<cutoff;
     if(m.orphan&&!expired){pinned++;continue;}
     const pinnedCandidate=m.hasCandidate&&m.committedQuota!==true;
     if(expired||(!pinnedCandidate&&!active&&(kept>=LIMIT_COUNT||bytes+size>LIMIT_BYTES))){deletes.push(m);continue;}
     kept++;bytes+=size;if(pinnedCandidate)pinned++;
   }
   // Re-check revision and candidate ownership in the WRITE transaction. A
   // second tab that retained a reply after the read can never lose it here.
   for(let i=0;i<deletes.length;i+=BATCH){
     const part=deletes.slice(i,i+BATCH),t=db.transaction([STORE,CANDIDATES,META,REQUESTS],'readwrite');
     const ms=t.objectStore(META),es=t.objectStore(STORE),cs=t.objectStore(CANDIDATES),ps=t.objectStore(REQUESTS);
     for(const old of part){const live=await waitRequest(ms.get(old.id));
       if(!live||live.revision!==old.revision||live.hasCandidate!==old.hasCandidate)continue;
       es.delete(old.id);cs.delete(old.id);ps.delete(old.id);ps.delete(bodyKey(old.id));ms.delete(old.id);
     }
     await finished(t);
   }
   if(bytes>LIMIT_BYTES)console.warn('E_DIAGNOSTIC_SOFT_LIMIT: 完整恢复原文优先保留',{bytes,limit:LIMIT_BYTES,pinned});
   return true;
 }
 // A new generation never initiates a V3 full-Prompt migration. Migration
 // runs on explicit diagnostic access, in short resumable batches. A migrated
 // database retains the normal soft cleanup schedule using metadata only.
 function scheduleMaintenance(){
   Promise.resolve().then(async()=>{if(await migrated())await prune();}).catch(notice);
 }
 function issueId(){return 'd_'+Date.now().toString(36)+'_'+(window.crypto?.randomUUID?.()||Math.random().toString(36).slice(2));}
 function compactRegexTrace(input){
   const rows=Array.isArray(input)?input:[];
   return {records:rows.slice(0,128).map(row=>({packId:pickString(row.packId,120),ruleId:pickString(row.ruleId,120),
     phase:pickString(row.phase,20),changed:row.changed===true,beforeChars:Number(row.beforeChars)||0,afterChars:Number(row.afterChars)||0,
     ...(row.error?{error:pickString(row.error,500)}:{}),
     ...(row.change?{change:{start:Number(row.change.start)||0,removedChars:String(row.change.removed??'').length,insertedChars:String(row.change.inserted??'').length}}:{})})),
     totalRules:rows.length,retainedRules:Math.min(rows.length,128),fullTextStored:false};
 }
 function begin({sessionId,action,turnId,attemptId,traceId,compatLockOwned=false}={}){
   if(!sessionId)return null;
   const id=issueId(),row={id,sessionId:String(sessionId),turnId:pickString(turnId,100),action:pickString(action,40),createdAt:new Date().toISOString(),createdAtMs:Date.now(),status:'preparing',model:'',requestId:'',messageCount:0,request:null,requestTruncated:false,rawRejectedReply:'',rejectedReplyTruncated:false,error:null,finishKind:'',finishReason:'',settledAt:null};
   row.traceId=pickString(traceId,120);row.replyCaptureVersion=1;if(attemptId)row.attemptId=pickString(attemptId,120);
   if(compatLockOwned)row.compatLockOwned=true;
   void transact(async()=>{const db=await open(),tx=db.transaction([STORE,META],'readwrite');tx.objectStore(STORE).put(row);tx.objectStore(META).put(metadata(row));await finished(tx);}).then(scheduleMaintenance).catch(()=>{});
   return id;
 }
 async function prepareRequestPayload(id,data){
   const request=data.request||{},serialized=typeof data.serializedRequest==='string'?data.serializedRequest:JSON.stringify(request);
   const original=new Blob([serialized],{type:'application/json'});
   const gzip=serialized.length>MAX_REQUEST_CHARS&&typeof CompressionStream==='function'&&typeof DecompressionStream==='function';
   // An ordinary body is an exact serialized string. Large ones use encoded
   // bytes to preserve gzip without relying on an IDB Blob side file. Some
   // WebKit stores reject that side file even though IDB otherwise works.
   const binary=gzip?await new Response(original.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
     :serialized.length>MAX_REQUEST_CHARS?await original.arrayBuffer():null;
   const storedBody=binary?{id:bodyKey(id),binary}:{id:bodyKey(id),raw:serialized};
   const requestAudit=data.requestAudit||null;
   const messageSources=[];
   const sourceKeys=['kind','sourceId','messageId','resourceId','name','section','path','slot','declaredRole','originalRole','depth','position','storyPlacement','actualStoryPlacement','injectionPosition','priority','positionAdaptation','authorVariables','authorityVersion','enabled','inputProjection','contentSha256'];
   if(Array.isArray(data.messageSources))for(const source of data.messageSources){
     messageSources.push(Object.fromEntries(sourceKeys.filter(key=>Object.hasOwn(source||{},key)).map(key=>[key,source[key]])));
   }
   const body=Array.isArray(request.messages)?request:JSON.parse(serialized);
   const requestTokenEstimate=requestAudit?.tokenEstimate||window.MimaStandalone?.estimateRequestTokens?.(body)||null;
   const requestArchive={encoding:gzip?'gzip':'utf8',rawChars:serialized.length,rawBytes:original.size,storedBytes:binary?.byteLength??original.size};
   const proof={id,requestAudit,messageSources,requestTokenEstimate,requestArchive};
   const proofBytes=roughSize(proof);
   if(proofBytes===null)throw Error('E_DIAGNOSTIC_PAYLOAD_SIZE');
   return {proof,storedBody,bytes:proofBytes+(binary?.byteLength??serialized.length*2)};
 }
 function sameRequestOwner(row,data){
   const trace=data.traceId||data.ownerTraceId;
   const attempt=Number(data.generationAttempt||data.attempt)||0;
   return !(trace&&row.traceId&&String(trace)!==row.traceId||
     data.sessionId&&String(data.sessionId)!==row.sessionId||
     data.generationId&&row.generationId&&String(data.generationId)!==row.generationId||
     attempt&&row.generationAttempt&&attempt!==row.generationAttempt||
     data.requestId&&row.requestId&&String(data.requestId)!==row.requestId);
 }
 function event(id,data={}){
   if(!id||!data||!['generation_prepared','dispatch_attempt','request','fetch_invoked','transport_response','provider_result','settlement','manual_recovery','timing','preflight_failure','transformation_provenance','protocol_boundary'].includes(data.type))return Promise.resolve();
   return transact(async()=>{
     // Compression has to finish before the native write transaction begins.
     const payload=data.type==='request'?await prepareRequestPayload(id,data):null;
     const finishedReply=(data.type==='settlement'&&data.status==='committed'||data.type==='manual_recovery')?data.committedReply:null;
     const db=await open(),tx=db.transaction(payload?[STORE,META,REQUESTS]:finishedReply?[STORE,META,CANDIDATES]:[STORE,META],'readwrite');
     const done=finished(tx);
     const st=tx.objectStore(STORE),ms=tx.objectStore(META);
     try{
       const row=await waitRequest(st.get(id));
       // A deleted entry or a different request owner cannot be updated.
       if(!row){await done;return;}
       if(!sameRequestOwner(row,data))throw Error('E_DIAGNOSTIC_REQUEST_IDENTITY_MISMATCH');
       if(row.settledAt&&['request','provider_result','settlement','preflight_failure'].includes(data.type)){
         await done;return;
       }
       if(data.type==='generation_prepared'){
         // Write correlation before fetch. Even when the later request-logging
         // transaction fails, verified primary fragments can still be found.
         row.generationId=pickString(data.generationId,120);
         row.generationAttempt=Number(data.generationAttempt)||null;
         row.model=pickString(data.model||row.model,160);
         row.ownerTraceId=pickString(data.ownerTraceId,120);
         if(data.protocolRef)row.protocolRef=pickString(data.protocolRef,96);
         if(data.replyBoundaryContract)row.replyBoundaryContract=data.replyBoundaryContract;
         if(data.requestPurity)row.requestPurity=data.requestPurity;
         if(data.inputRegexTrace?.length){const compact=compactRegexTrace(data.inputRegexTrace);row.inputRegexTrace=compact.records;row.inputRegexTraceSummary={totalRules:compact.totalRules,retainedRules:compact.retainedRules,fullTextStored:false};}
       }else if(data.type==='dispatch_attempt'){
         row.generationId=pickString(data.generationId||row.generationId,120);
         row.generationAttempt=Number(data.generationAttempt)||row.generationAttempt||null;
         row.model=pickString(data.model||row.model,160);
         row.requestDispatchAttempted=true;
       }else if(data.type==='fetch_invoked'){
         // This is a local transport invocation attempt, not proof the provider received bytes.
         row.fetchInvoked=true;row.requestDispatchAttempted=true;
       }else if(data.type==='preflight_failure'){
         row.status=data.aborted===true?'aborted':'rejected';row.phase='preflight';row.requestSent=false;row.settledAt=new Date().toISOString();
         row.model=pickString(data.model,160);row.endpointOrigin=pickString(data.endpointOrigin,260);
         row.configuredWindow=Number(data.configuredWindow)||0;row.sourceCount=Number(data.sourceCount)||0;
         row.preparationElapsedMs=Number(data.preparationElapsedMs)||0;
         row.error={code:pickString(data.code,120),message:pickString(data.message,3000),details:pickString(data.details,6000),status:0};
       }else if(payload){
         const proof=payload.proof,requestSha=proof.requestAudit?.bodySha256||null;
         if(row.requestPayloadBytes||row.request||row.requestArchive){
           if(requestSha&&requestSha===(row.requestBodySha256||row.requestAudit?.bodySha256)){
             await done;return;
           }
           throw Error('E_DIAGNOSTIC_REQUEST_IMMUTABLE');
         }
         const req=data.request||{};
         const old=await waitRequest(ms.get(id));
         row.requestedModel=pickString(req.model,240);
         row.requestMeta={model:req.model,requestedModel:row.requestedModel,
           max_tokens:Number.isSafeInteger(req.max_tokens)&&req.max_tokens>=0?req.max_tokens:null,
           top_p:Number.isFinite(req.top_p)&&req.top_p>=0&&req.top_p<=1?req.top_p:null,
           reasoning_effort:['low','medium','high'].includes(req.reasoning_effort)?req.reasoning_effort:null,
           temperature:Number.isFinite(req.temperature)?req.temperature:null,
           stream:req.stream===true,
           gemini_thoughts:req.extra_body?.google?.thinking_config?.include_thoughts===true};
         row.requestBodySha256=requestSha;
         row.requestPayloadBytes=payload.bytes;
         row.requestOperation=proof.requestAudit?.operation||'';
         row.estimatedInputTokens=proof.requestTokenEstimate?.inputTokens??null;
         if(proof.requestAudit?.summary)row.requestPurity=proof.requestAudit.summary;
         row.requestTruncated=false;
         row.requestChars=proof.requestArchive.rawChars;
         row.messageCount=Array.isArray(req.messages)?req.messages.length:proof.requestAudit?.messageCount??0;
         row.model=req.model||row.model;row.requestId=pickString(data.requestId,120);
         row.endpointOrigin=pickString(data.endpointOrigin,260);row.status='requesting';
         row.requestSerialized=true;
         row.requestEvidenceState=row.requestChars>MAX_REQUEST_CHARS?'archived_complete':'complete';
         // Keep legacy conservative transport semantics for retry/recovery.
         row.requestSent=true;
         row.requestBytes=Number(data.requestBytes)||proof.requestArchive.rawBytes;
         row.preparationElapsedMs=Number.isFinite(data.preparationElapsedMs)?data.preparationElapsedMs:null;
         row.serializationElapsedMs=Number(data.serializationElapsedMs)||0;
         row.generationId=pickString(data.generationId||row.generationId,120);
         row.generationAttempt=Number(data.generationAttempt)||row.generationAttempt||null;
         // Body, immutable source proof, entry and index share this commit.
         const archive=tx.objectStore(REQUESTS);
         archive.add(proof);archive.add(payload.storedBody);
         st.put(row);ms.put(metadata(row,old));await done;
         return;
       }else if(data.type==='timing'){
         row.timings=Array.isArray(row.timings)?row.timings:[];
         row.timings.push({phase:pickString(data.phase,80),requestId:pickString(data.requestId||row.requestId,120),
           generationId:pickString(data.generationId||row.generationId,120),
           generationAttempt:Number(data.attempt)||row.generationAttempt||null,
           elapsedAfterPreparedMs:Number.isFinite(data.elapsedAfterPreparedMs)?Number(data.elapsedAfterPreparedMs):null,
           elapsedFromTransportMs:Number.isFinite(data.elapsedFromTransportMs)?Number(data.elapsedFromTransportMs):null,
           preparationElapsedMs:Number.isFinite(data.preparationElapsedMs)?Number(data.preparationElapsedMs):null,
           serializationElapsedMs:Number.isFinite(data.serializationElapsedMs)?Number(data.serializationElapsedMs):null,
           httpStatus:Number(data.httpStatus)||0,requestBytes:Number(data.requestBytes)||0,
           receivedChars:Number(data.receivedChars)||0,receivedBytes:Number(data.receivedBytes)||0,
           eventCount:Number(data.eventCount)||0,badEvents:Number(data.badEvents)||0,readCount:Number(data.readCount)||0,
           lastReadAt:Number(data.lastReadAt)||0,lastDeltaAt:Number(data.lastDeltaAt)||0,
           transportStage:pickString(data.transportStage,40),signalAborted:data.signalAborted===true,
           visibility:pickString(data.visibility,30),errorName:pickString(data.errorName,60),
           errorMessage:pickString(data.errorMessage,160),
           chars:Number(data.chars)||0,messageCount:Number(data.messageCount)||0,
           recordedAt:new Date().toISOString()});
         row.timings=row.timings.slice(-48);
       }else if(data.type==='transformation_provenance'){
         // Hash-only provenance, never copy private raw text into a metadata row.
         row.transformations=Array.isArray(row.transformations)?row.transformations:[];
         row.transformations.push({generationId:pickString(data.generationId,120),attempt:Number(data.attempt)||null,
           raw:data.raw,canonical:data.canonical,display:data.display,
           regexVersions:data.regexVersions,admissionStage:pickString(data.admissionStage,120),contractMode:pickString(data.contractMode,80),recordedAt:new Date().toISOString()});
         row.transformations=row.transformations.slice(-12);
       }else if(data.type==='transport_response'){
         row.requestDispatchAttempted=true;row.requestSent=true;row.fetchInvoked=true;
         row.transport={requestStartedAt:pickString(data.requestStartedAt,50),responseReceivedAt:pickString(data.responseReceivedAt,50),fetchElapsedMs:Number(data.fetchElapsedMs)||0,httpStatus:Number(data.httpStatus)||0,
           providerRequestId:pickString(data.providerRequestId,200),cfRay:pickString(data.cfRay,200)};
       }else if(data.type==='provider_result'){
         row.responseDeclaredModel=pickString(data.responseDeclaredModel,240)||null;
         row.responseDeclaredModels=Array.isArray(data.responseDeclaredModels)?[...new Set(data.responseDeclaredModels.filter(x=>typeof x==='string').map(x=>pickString(x,240)))]:[];
         row.responseModelConflict=data.responseModelConflict===true;
         row.responseModelEvidence=['sse_payload','json_payload'].includes(data.responseModelEvidence)?data.responseModelEvidence:'unreported';
         row.responseModelHeaderHint=data.responseModelHeaderHint?Object.fromEntries(['x-model','x-model-id','x-upstream-model','x-provider-model'].filter(k=>typeof data.responseModelHeaderHint[k]==='string').map(k=>[k,pickString(data.responseModelHeaderHint[k],240)])):null;
         const input=window.MimaStandalone?.extractUsageMetrics?.({usage:data.usage})?.inputTokens,estimate=row.estimatedInputTokens;
         row.providerUsageTelemetry=Number.isFinite(input)&&estimate>=1024&&Math.abs(input-estimate)>1000&&(input<estimate*.1||input>estimate*10)?'suspicious':'unremarkable';

         row.finishKind=pickString(data.finishKind,50);row.finishReason=pickString(data.finishReason,120);row.responseChars=Number(data.responseChars)||0;row.status='provider_returned';
         if(data.usage)row.providerUsage=data.usage;
         if(data.localCompletion!==undefined)row.localCompletion=data.localCompletion===true;
       }else if(data.type==='protocol_boundary'){
         row.protocolBoundary={protocolRef:pickString(data.protocolRef,96),acceptedChars:Number(data.acceptedChars)||0,
           tailChars:Number(data.tailChars)||0,localCompletion:data.localCompletion===true,
           status:pickString(data.status,60),source:pickString(data.source,40),terminal:pickString(data.terminal,400),
           kind:pickString(data.kind,40),prefixProjectionChars:Number(data.prefixProjectionChars)||0,acceptedStart:Number(data.acceptedStart)||0,acceptedEnd:Number(data.acceptedEnd)||0,end:Number(data.end)};
       }else if(data.type==='manual_recovery'){
         // Keep the original rejection, finish flag and retained evidence intact.
         row.manualRecovery={restoredAt:row.manualRecovery?.restoredAt||new Date().toISOString(),messageId:pickString(data.messageId,120),action:pickString(data.action,40)};
         if(finishedReply){row.committedReply=finishedReply.locator;row.committedQuota=false;}
       }else if(data.type==='settlement'){
         row.status=['committed','rejected','aborted','conflict'].includes(data.status)?data.status:'rejected';
         if(data.localCompletion!==undefined)row.localCompletion=data.localCompletion===true;
         row.settledAt=new Date().toISOString();row.finishKind=pickString(data.finishKind||row.finishKind,50);row.finishReason=pickString(data.finishReason||row.finishReason,120);
         if(row.status!=='committed'){
           const raw=String(data.rawRejectedReply??'');row.rawRejectedReply=raw.slice(0,MAX_BAD_REPLY_CHARS);row.rejectedReplyTruncated=raw.length>MAX_BAD_REPLY_CHARS||data.rawLimited===true;
           row.error={code:pickString(data.code,120),message:pickString(data.message,3000),details:pickString(data.details,6000),status:Number(data.httpStatus)||0};
         }else if(finishedReply){row.committedReply=finishedReply.locator;row.committedQuota=!finishedReply.pinProvider;}
       }
       const old=await waitRequest(ms.get(id));
       const meta=metadata(row,old);
       if(finishedReply){
         const {locator,body,useStream}=finishedReply,cs=tx.objectStore(CANDIDATES);
         const prior=await waitRequest(cs.get(id));
         if(locator.diagnosticId!==row.id||locator.sessionId!==row.sessionId||locator.action!==row.action||
           (locator.attemptId ? locator.attemptId!==row.attemptId||locator.generationId!==row.turnId :
           locator.generationId!==row.generationId||locator.attempt!==row.generationAttempt))
           throw Error('E_DIAGNOSTIC_RESULT_IDENTITY');
         const saved={...prior,id,committed:body,storedAt:prior?.storedAt||row.settledAt};
         if(useStream&&prior?.completeRaw){delete saved.raw;saved.providerSource='generation_stream';}
         cs.put(saved);meta.hasCandidate=true;meta.candidateBytes=roughSize(saved);
       }
       st.put(row);ms.put(meta);
       await done;
     }catch(error){
       try{tx.abort();}catch(_){/* The browser already closed this transaction. */}
       await done.catch(()=>{});
       throw error;
     }
   });
 }
 // Never join UI events using the legacy page-local turnId. Exact traceId
 // joins are required; unmatched or ambiguous events cannot modify history.
 function uiTiming({sessionId,traceId,phase,elapsedSinceUiSubmitMs,paintDurationMs,paintCount,chars,maxPaintDurationMs,totalPaintDurationMs,lastVisibility,receivedChars,regexParsedChars,htmlSanitizedChars,htmlCachedChars,stableHtmlNodes,fullDomPatches}={}){
   if(!sessionId||!/^gen_[a-f0-9-]{20,80}$/i.test(String(traceId||''))||!/^ui_(first_visible|last_visible|final_stable)$/.test(String(phase||'')))return Promise.resolve();
   return transact(async()=>{
     const db=await open(),tx=db.transaction([STORE,META],'readwrite'),st=tx.objectStore(STORE),ms=tx.objectStore(META);
     // Version 3 indexes all old and new trace IDs. Query *keys*, never clone
     // all diagnostic entries (which can include multi-megabyte Prompts).
     if(!st.indexNames.contains('traceId'))throw Error('E_DIAGNOSTIC_TRACE_INDEX_MISSING');
     const keys=await waitRequest(st.index('traceId').getAllKeys(IDBKeyRange.only(String(traceId)),2));
     if(keys.length>1)throw Error('E_DIAGNOSTIC_TRACE_COLLISION');
     if(keys.length===1){
       const latest=await waitRequest(st.get(keys[0]));
       // Verify BOTH identities after key lookup. Late events must not be
       // written to a new request, nor to a record that has been deleted.
       if(latest&&latest.sessionId===String(sessionId)&&latest.traceId===String(traceId)){
         latest.uiTimings=latest.uiTimings&&typeof latest.uiTimings==='object'?latest.uiTimings:{};
         latest.uiTimings[phase]={elapsedSinceUiSubmitMs:Number(elapsedSinceUiSubmitMs)||0,paintDurationMs:Number(paintDurationMs)||0,
           paintCount:Number(paintCount)||0,chars:Number(chars)||0,
           maxPaintDurationMs:Number(maxPaintDurationMs)||0,totalPaintDurationMs:Number(totalPaintDurationMs)||0,
           lastVisibility:['visible','hidden','prerender','unknown'].includes(lastVisibility)?lastVisibility:'unknown',
           receivedChars:Number(receivedChars)||0,
           regexParsedChars:Number(regexParsedChars)||0,htmlSanitizedChars:Number(htmlSanitizedChars)||0,
           htmlCachedChars:Number(htmlCachedChars)||0,stableHtmlNodes:Number(stableHtmlNodes)||0,
           fullDomPatches:Number(fullDomPatches)||0,
           recordedAt:new Date().toISOString(),generationId:latest.generationId||''};
         st.put(latest);const old=await waitRequest(ms.get(latest.id));ms.put(metadata(latest,old));
       }
     }
     await finished(tx);
   });
 }
 function withRecordedPresetPositions(row){
   const {requestAudit:audit,messageSources:sources,requestBodySha256:sentHash}=row;
   if(!Array.isArray(sources)||!Array.isArray(audit?.rows)||!audit.bodySha256||
      sentHash&&audit.bodySha256!==sentHash)return row;
   let result=null;
   for(const proof of audit.rows){
     if(proof?.category!=='preset'||proof.role!=='system'||proof.verification!=='verified'||
        proof.sourceMatch!=='matched'||!proof.injectionPosition||
        window.MimaLocalStore?.presetInjectionPosition(proof)!==proof.injectionPosition)continue;
     const source=sources[proof.index];
     if(source?.kind!=='preset'||Object.hasOwn(source,'injectionPosition')||!proof.sourceId||
        source.sourceId!==proof.sourceId||!proof.contentSha256||source.contentSha256!==proof.contentSha256)continue;
     result??=sources.slice();
     result[proof.index]={...source,injectionPosition:proof.injectionPosition};
   }
   // Repair only the read view, so inspection and JSON export agree while the
   // immutable audit, request bytes and saved historical records stay intact.
   return result?{...row,messageSources:result}:row;
 }
 async function getForDisplay(id){
   await queue;const db=await open(),tx=db.transaction([STORE,REQUESTS],'readonly'),done=finished(tx);
   try{
     const row=await waitRequest(tx.objectStore(STORE).get(String(id)));
     const payload=row?.requestPayloadBytes?await waitRequest(tx.objectStore(REQUESTS).get(row.id)):null;
     await done;
     if(!row)return null;
     if(row.requestPayloadBytes&&!payload)return {...row,requestArchiveMissing:true};
     return withRecordedPresetPositions(payload?{...row,requestAudit:payload.requestAudit,messageSources:payload.messageSources,
       requestTokenEstimate:payload.requestTokenEstimate,requestArchive:payload.requestArchive}:row);
   }catch(error){await done.catch(()=>{});throw error;}
 }
 async function get(id){
   const row=await getForDisplay(id);
   if(row?.requestPayloadBytes&&row.requestChars<=MAX_REQUEST_CHARS&&row.requestArchive)
     row.request=(await readRequestBody(row)).body;
   return row;
 }
 async function getForRecovery(id){
   await queue;
   const db=await open(),tx=db.transaction(STORE,'readonly');
   return (await waitRequest(tx.objectStore(STORE).get(String(id))))||null;
 }
 // A format-rejected full Provider reply must never depend on the 128 KiB
 // diagnostic preview or automatic 14-day pruning. Keep the original immutable
 // bytes under diagnosticId, outside canonical History/Memory, before admission.
 async function retainCandidate(id,raw,canonical=null){
   if(!id||typeof raw!=='string'||!raw.length)throw Error('E_CANDIDATE_SOURCE_INVALID');
   const digest=async value=>(await window.MimaRequestHash.digestText(value)).sha256;
   const rawDigest=await digest(raw),canonicalDigest=typeof canonical==='string'?await digest(canonical):null;
   return transact(async()=>{const db=await open(),tx=db.transaction([STORE,CANDIDATES,META],'readwrite');
     const st=tx.objectStore(CANDIDATES),es=tx.objectStore(STORE),ms=tx.objectStore(META);
     const row=await waitRequest(es.get(id));if(!row)throw Error('E_DIAGNOSTIC_PARENT_MISSING');
     const old=await waitRequest(st.get(id));if(old&&old.rawDigest!==rawDigest)throw Error('E_CANDIDATE_IMMUTABLE_CONFLICT');
     const candidate=old||{id,raw,rawChars:raw.length,rawDigest,canonicalDigest,storedAt:new Date().toISOString(),completeRaw:true};
     if(!old)st.add(candidate);
     const prior=await waitRequest(ms.get(id));const m=metadata(row,prior);m.hasCandidate=true;m.candidateBytes=roughSize(candidate);ms.put(m);
     await finished(tx);return {id,rawChars:raw.length,rawDigest,completeRaw:true};
   });
 }
 async function discardCandidate(id){return transact(async()=>{
   const db=await open(),tx=db.transaction([STORE,CANDIDATES,META],'readwrite'),es=tx.objectStore(STORE),ms=tx.objectStore(META);
   tx.objectStore(CANDIDATES).delete(id);const row=await waitRequest(es.get(id));
   if(row){const old=await waitRequest(ms.get(id));const m=metadata(row,old);m.hasCandidate=false;m.candidateBytes=0;ms.put(m);}
   await finished(tx);
 });}
 async function fullCandidate(id){await queue;const db=await open(),tx=db.transaction(CANDIDATES,'readonly');return (await waitRequest(tx.objectStore(CANDIDATES).get(String(id))))||null;}
 async function recoverySource(record){
   const saved=await fullCandidate(record.id);
   if(saved?.completeRaw){
     const raw=saved.providerSource==='generation_stream'?(await window.MimaLocalStore.generationRead({
       sessionId:record.sessionId,generationId:record.generationId,attempt:record.generationAttempt})).text:saved.raw;
     if(typeof raw!=='string'||raw.length!==saved.rawChars||!saved.rawDigest||
        (await window.MimaRequestHash.digestText(raw)).sha256!==saved.rawDigest)
       throw Error('失败回复原文完整性校验失败，已保留诊断与归档');
     return {id:record.id,raw,rawChars:saved.rawChars,complete:true,digest:saved.rawDigest,source:'full_candidate'};
   }
   const raw=String(record.rawRejectedReply||'');
   const legacyLimited=String(record.action||'').startsWith('compat_')&&raw.length===24000&&!record.replyCaptureVersion;
   let ledgerReadError='';
   if(record.phase!=='preflight'&&!String(record.action||'').startsWith('compat_')&&record.generationId&&Number.isInteger(record.generationAttempt)&&window.MimaLocalStore?.generationRead){
     try{
     // A missing diagnostic 'request' event does not mean fetch never ran. Use
     // the independently committed generation identity and stream receipt.
     // Never borrow fragments from a different owner, or mix conflicting text.
     const read=await window.MimaLocalStore.generationRead({sessionId:record.sessionId,generationId:record.generationId,attempt:record.generationAttempt});
     const receipt=read.receipt;
     const ownerMatches=!record.traceId||!receipt?.ownerId||receipt.ownerId===record.traceId;
     const dispatched=receipt?.requestDispatchAttempted===true||record.requestDispatchAttempted===true||record.requestSent===true||!!record.transport?.responseReceivedAt;
     if(dispatched&&ownerMatches&&read.complete&&read.text?.trim()&&read.text.length>=raw.length&&(!raw||record.rejectedReplyTruncated||read.text.length>raw.length)){
       let matches=read.text.startsWith(raw),prefixObserved=false,prefix='';
       if(!matches){
         // Some older continuation previews include the supplied assistant
         // prefix, unlike the transport ledger. Use its immutable proof when
         // possible. Only that legacy mismatch can need archived prefix text.
         const proof=record.requestPayloadBytes?await getForDisplay(record.id):record;
         const tail=proof?.requestAudit?.rows?.at(-1);
         if(tail?.role==='assistant'&&tail.prefix===true&&tail.contentSha256&&Number.isSafeInteger(tail.chars)&&tail.chars>0&&raw.length>=tail.chars){
           const source=raw.slice(0,tail.chars);
           if((await window.MimaRequestHash.digestText(source)).sha256===tail.contentSha256)prefix=source;
         }else if(!tail||tail.role==='assistant'&&tail.prefix===true){
           const request=proof?.request||(proof?.requestArchive?(await readRequestBody(proof)).body:null);
           const last=request?.messages?.at(-1);
           if(last?.role==='assistant'&&last.prefix===true)prefix=String(last.content||'');
         }
         if(prefix&&raw.startsWith(prefix)){matches=read.text.startsWith(raw.slice(prefix.length));prefixObserved=matches&&raw.length>prefix.length;}
         else if(prefix&&prefix.startsWith(raw))matches=true;
       }
       if(matches){
         const expected=Math.max(prefixObserved?0:Number(record.responseChars)||0,...(record.timings||[]).map(t=>Math.max(0,(Number(t.receivedChars)||0)-(prefixObserved&&['first_visible_delta','last_delta','stream_finish'].includes(t.phase)?prefix.length:0),Number(t.chars)||0)));
         // Contiguous local fragments are not proof the provider completed.
         const complete=record.finishKind==='complete'&&expected>0&&read.text.length>=expected;
         return {id:record.id,raw:read.text,rawChars:read.text.length,complete,digest:null,source:'stream_fragments'};
       }
     }
     }catch(error){ledgerReadError=String(error?.message||error);console.warn('独立流式账本读取失败，保留现有诊断原文',{diagnosticId:record.id,error});}
   }
   return {id:record.id,raw,rawChars:raw.length,complete:!!raw&&!record.rejectedReplyTruncated&&!legacyLimited,digest:null,source:'diagnostic_preview',...(ledgerReadError?{ledgerReadError}:{})};
 }
 // A committed record has its own formal text. Provider text may include
 // rejected overflow or a continuation prefix, so unverified fragments are
 // never substituted for formal History bytes.
 async function committedText(record){
   const locator=record.committedReply,entry=locator&&await fullCandidate(record.id);
   const body=entry?.committed;
   if(!body)return null;
   let raw=body.raw;
   if(raw===null)raw=(await recoverySource(record)).raw;
   const content=body.content===null?raw:body.content;
   const digest=async value=>(await window.MimaRequestHash.digestText(value)).sha256;
   if(typeof raw!=='string'||typeof content!=='string'||!content.trim()||await digest(raw)!==locator.rawSha256||
      (content===raw?locator.rawSha256:await digest(content))!==locator.contentSha256)throw Error('正式正文归档校验失败；已保留原记录。');
   return {...body.message,rawContent:raw,content};
 }
 async function commitReply(id,{locator,message,providerRaw=null,useStream=false,pinProvider=false,finishKind,finishReason,localCompletion}){
   const raw=String(message.rawContent??message.content),content=String(message.content);
   const {rawContent:_raw,content:_content,...identity}=message;
   const body={message:identity,raw:providerRaw===raw?null:raw,content:content===raw?null:content};
   await event(id,{type:'settlement',status:'committed',finishKind,finishReason,localCompletion,committedReply:{locator,body,useStream,pinProvider}});
 }
 async function commitManualReply(id,{locator,message,providerRaw=null}){
   const raw=String(message.rawContent??message.content),content=String(message.content);
   const {rawContent:_raw,content:_content,...identity}=message;
   const body={message:identity,raw:providerRaw===raw?null:raw,content:content===raw?null:content};
   await event(id,{type:'manual_recovery',messageId:locator.messageId,action:locator.action,
     committedReply:{locator,body,useStream:false,pinProvider:true}});
 }
 async function candidatePreview(id){const record=await getForRecovery(id);if(!record)throw Error('诊断记录不存在');return recoverySource(record);
 }
 async function recoveryCandidate(id,{allowPartial=false,allowUnsettled=false}={}){
   const row=await getForRecovery(id),bad=message=>{throw Object.assign(new Error(message),{code:'E_REPLY_RECOVERY_UNAVAILABLE'});};
   if(!row)bad('诊断记录已清理，无法恢复。');
   if(!['rejected','aborted','conflict'].includes(row.status)&&!(allowUnsettled===true&&['requesting','provider_returned'].includes(row.status)&&(row.generationId&&Number.isInteger(row.generationAttempt)||row.compatLockOwned===true&&row.attemptId&&String(row.action).startsWith('compat_'))))bad('本记录没有可核对的恢复任务状态或原尝试身份。');
   const candidate=await recoverySource(row);
   if(!candidate.raw.trim())bad('这条日志没有收到可恢复的正文；不会重新请求模型。');
   if(!candidate.complete&&!allowPartial)bad('当前仅保留了部分正文，可在手动恢复时确认恢复现有片段；不会补造缺失文字。');
   row.rawRejectedReply=candidate.raw;row.rejectedReplyTruncated=!candidate.complete;
   row.fullCandidateVerified=candidate.source==='full_candidate';row.recoverySource=candidate.source;row.recoveryIsPartial=!candidate.complete;
   return row;
 }
 // Metadata-only identity lookup; never opens an entries cursor for each
 // failed stream and never promotes a still-running generation to a failure.
 async function findGeneration({sessionId,generationId,attempt,action,statuses=null}={}){
   if(!sessionId||!generationId||!Number.isSafeInteger(Number(attempt))||!action)return null;
   await queue;const db=await open();
   const query=async()=>{const tx=db.transaction(META,'readonly'),index=tx.objectStore(META).index('generation');
     const rows=await waitRequest(index.getAll(IDBKeyRange.only([String(sessionId),String(generationId),Number(attempt),String(action)])));
     return rows.filter(x=>!statuses||statuses.includes(x.status)).sort((a,b)=>b.createdAtMs-a.createdAtMs)[0]||null;};
   let found=await query();if(!found&&!(await migrated())){await ensureMigrated();found=await query();}
   return found;
 }
 function findFailedGeneration(identity){return findGeneration({...identity,statuses:['rejected','aborted','conflict']});}
 async function listSummaries({sessionId=null,errorsOnly=false,cursor=0,limit=20}={}){
   await queue;await ensureMigrated();try{await prune();}catch(error){notice(error);}
   const db=await open(),tx=db.transaction(META,'readonly'),meta=tx.objectStore(META);
   const rows=await waitRequest(sessionId?meta.index('sessionId').getAll(IDBKeyRange.only(String(sessionId))):meta.getAll());
   const matches=rows.filter(r=>!r.orphan&&(!errorsOnly||['rejected','aborted','conflict'].includes(r.status)))
     .sort((a,b)=>b.createdAtMs-a.createdAtMs||String(b.id).localeCompare(String(a.id)));
   const start=Number.isSafeInteger(Number(cursor))?Math.max(0,Number(cursor)):0;
   const count=Math.max(1,Math.min(50,Number(limit)||20));
   return {items:matches.slice(start,start+count),nextCursor:start+count<matches.length?start+count:null,total:matches.length};
 }
 // Legacy API is intentionally retained for callers explicitly requesting
 // full records, never used to populate the interactive diagnostics page.
 async function list({sessionId=null,errorsOnly=false}={}){
   const out=await listSummaries({sessionId,errorsOnly,limit:50}),rows=[];let page=out;
   for(;;){for(const item of page.items){const row=await get(item.id);if(row)rows.push(row);}
     if(page.nextCursor==null)break;
     page=await listSummaries({sessionId,errorsOnly,cursor:page.nextCursor,limit:50});
   }
   return rows;
 }
 function remove(id){return transact(async()=>{const db=await open(),tx=db.transaction([STORE,CANDIDATES,META,REQUESTS],'readwrite');
   for(const name of [STORE,CANDIDATES,META,REQUESTS])tx.objectStore(name).delete(id);
   tx.objectStore(REQUESTS).delete(bodyKey(id));await finished(tx);
 });}
 function clearSession(sessionId){return transact(async()=>{
   await ensureMigrated();const db=await open(),tx=db.transaction(META,'readonly');
   const rows=await waitRequest(tx.objectStore(META).index('sessionId').getAllKeys(IDBKeyRange.only(String(sessionId))));
   for(let i=0;i<rows.length;i+=BATCH){const t=db.transaction([STORE,CANDIDATES,META,REQUESTS],'readwrite');
     for(const id of rows.slice(i,i+BATCH)){const live=await waitRequest(t.objectStore(META).get(id));
       if(live?.sessionId!==String(sessionId))continue;
       for(const name of [STORE,CANDIDATES,META,REQUESTS])t.objectStore(name).delete(id);
       t.objectStore(REQUESTS).delete(bodyKey(id));
     }await finished(t);
   }
 });}
 function clearAll(){return transact(async()=>{const db=await open(),tx=db.transaction([STORE,CANDIDATES,META,REQUESTS,MAINT],'readwrite');
   for(const name of [STORE,CANDIDATES,META,REQUESTS])tx.objectStore(name).clear();
   tx.objectStore(MAINT).put({id:'migration',entriesDone:true,candidatesDone:true,entryKey:null,candidateKey:null});await finished(tx);
 });}
 function status(){return {error:lastError,limitCount:LIMIT_COUNT,limitDays:LIMIT_DAYS,limitBytes:LIMIT_BYTES,database:DB};}
 async function readArchiveBlob(saved,blob){
   if(saved.encoding==='gzip'){
     if(typeof DecompressionStream!=='function')throw Error('当前浏览器不能展开压缩请求；原始归档仍保留');
     return new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text();
   }
   if(saved.encoding==='utf8')return blob.text();
   throw Error('请求归档编码无法识别');
 }
 async function readRequestBody(recordOrId){
   const row=typeof recordOrId==='object'?recordOrId:await getForDisplay(recordOrId);
   if(!row)throw Error('原请求记录已不存在');
   if(row.requestArchiveMissing)throw Error('诊断状态仍在，但请求归档缺失');
   const sentHash=row.requestBodySha256||null,archiveHash=row.requestAudit?.bodySha256||null;
   if(sentHash&&archiveHash&&sentHash!==archiveHash)
     throw Error('实际发送 SHA-256 与请求归档凭据冲突；未采用请求正文');
   const expected=sentHash||archiveHash;
   let raw;
   const saved=row.requestArchive;
   if(row.requestPayloadBytes){
     const db=await open(),tx=db.transaction(REQUESTS,'readonly');
     const body=await waitRequest(tx.objectStore(REQUESTS).get(bodyKey(row.id)));
     if(!body||!saved)throw Error('请求归档缺失，未采用不完整正文');
     if(typeof body.raw==='string')raw=body.raw;
     else if(body.binary instanceof ArrayBuffer)raw=await readArchiveBlob(saved,new Blob([body.binary]));
     else throw Error('请求归档编码无法识别');
   }else if(saved?.blob)raw=await readArchiveBlob(saved,saved.blob);
   else if(row.request)raw=JSON.stringify(row.request);
   else throw Error(row.requestTruncated?'旧版请求只保留摘要，完整原文未留存':'本记录没有完整请求正文');
   const hashed=await window.MimaRequestHash.digestText(raw),digest=hashed.sha256;
   if(saved&&(raw.length!==saved.rawChars||hashed.bytes!==saved.rawBytes))
     throw Error('请求归档长度校验失败；未采用不完整正文');
   if(expected&&expected!==digest)throw Error('请求归档 SHA-256 与实际发送记录不同；未冒充可核对正文');
   return {raw,body:JSON.parse(raw),sha256:digest,verified:!!expected,bytes:hashed.bytes};
 }
 window.MimaDiagnosticJournal=Object.freeze({begin,event,uiTiming,get,getForDisplay,getForRecovery,readRequestBody,findGeneration,findFailedGeneration,recoveryCandidate,retainCandidate,discardCandidate,fullCandidate,commitReply,commitManualReply,committedText,candidatePreview,listSummaries,list,remove,clearSession,clearAll,status});
})();
