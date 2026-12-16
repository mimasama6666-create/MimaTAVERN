/* Versioned, non-destructive memory graph. Source authority is derived, never an editable cursor. */
(function(root){
'use strict';
const list=v=>Array.isArray(v)?v:[];
const copy=v=>JSON.parse(JSON.stringify(v));
const fp=rows=>root.MimaStandalone.memorySourceFingerprint(rows,rows.length);
const number=(v,min,max,fallback)=>Number.isSafeInteger(Number(v))&&Number(v)>=min&&Number(v)<=max?Number(v):fallback;
function policy(v={}){
 return {mode:['notice','confirm','auto'].includes(v?.mode)?v.mode:'legacy',
 targetChars:number(v?.targetChars,100,250000,1500),mergeTokens:number(v?.mergeTokens,100,100000000,10000),
 mergeMode:['notice','confirm','auto'].includes(v?.mergeMode)?v.mergeMode:'notice',
 mergeTargetChars:number(v?.mergeTargetChars,100,250000,3000),keepSegments:number(v?.keepSegments,0,100,2),
 maxRequests:number(v?.maxRequests,1,20,3),rawPreferred:v?.rawPreferred===true,model:String(v?.model||'')};
}
function empty(){return {schemaVersion:1,graphRevision:0,nodes:[],activeNodeIds:[],operationReceipts:[],legacyMigrated:false};}
function validate(g){
 if(!g||g.schemaVersion!==1||!Number.isSafeInteger(g.graphRevision)||g.graphRevision<0||!Array.isArray(g.nodes)||!Array.isArray(g.activeNodeIds)||!Array.isArray(g.operationReceipts))throw new Error('E_STORY_MEMORY_GRAPH_INVALID');
 const ids=new Set();
 for(const n of g.nodes){
  if(!n||typeof n.id!=='string'||!n.id||ids.has(n.id)||!Number.isInteger(n.level)||n.level<0||!Number.isSafeInteger(n.revision)||n.revision<1||typeof n.text!=='string'||!n.text.trim()||!n.range||typeof n.range.firstId!=='string'||typeof n.range.lastId!=='string'||typeof n.range.fingerprint!=='string'||!Number.isSafeInteger(n.range.count)||n.range.count<1||!Array.isArray(n.childIds)||!Array.isArray(n.childRevisions)||n.childIds.length!==n.childRevisions.length)throw new Error('E_STORY_MEMORY_NODE_INVALID');
  ids.add(n.id);
 }
 const table=new Map(g.nodes.map(n=>[n.id,n]));
 for(const n of g.nodes)for(const id of n.childIds)if(!table.has(id)||table.get(id).level>=n.level)throw new Error('E_STORY_MEMORY_DEPENDENCY');
 if(new Set(g.activeNodeIds).size!==g.activeNodeIds.length||g.activeNodeIds.some(id=>!ids.has(id)))throw new Error('E_STORY_MEMORY_ACTIVE_INVALID');
 return g;
}
function graph(s){return s.storyMemoryV2?validate(s.storyMemoryV2):empty();}
function ranges(s){
 const rows=s.messages||[],out=[];let curr=null,round=0;
 // Director records remain attached to their neighboring raw range, but never
 // count as player rounds. Opening is a separate, non-player unit.
 for(let i=0;i<rows.length;i++){if(rows[i].role==='user'){if(curr)out.push(curr);curr={start:i,end:i+1,round:++round};}else if(curr)curr.end=i+1;else curr={start:i,end:i+1,round:0};}
 if(curr)out.push(curr);
 return out;
}
function range(s,start,end){const r=s.messages.slice(start,end);if(!r.length)throw new Error('E_STORY_MEMORY_EMPTY_RANGE');return {firstId:r[0].id,lastId:r.at(-1).id,count:r.length,fingerprint:fp(r),start,end};}
function locate(s,r,index){const start=index.get(r.firstId),end=start+r.count;if(!Number.isInteger(start)||end>s.messages.length||s.messages[end-1]?.id!==r.lastId)return null;const rows=s.messages.slice(start,end);return fp(rows)===r.fingerprint?{start,end}:null;}
function view(s,g=graph(s)){
 const index=new Map(s.messages.map((m,i)=>[m.id,i])),table=new Map(g.nodes.map(n=>[n.id,n])),cache=new Map(),boundaries=new Set([0,...ranges(s).map(r=>r.end)]);
 function proof(n,allowDisabled=false){
  if(!allowDisabled&&cache.has(n.id))return cache.get(n.id);
  let at=n.disabled&&!allowDisabled||n.sessionId!==s.id?null:locate(s,n.range,index);
  if(at&&(!boundaries.has(at.start)||!boundaries.has(at.end)))at=null;
  if(at&&n.childIds.length){
   const child=n.childIds.map(id=>table.get(id)),bounds=child.map(c=>proof(c));
   if(child.some((c,i)=>c.revision!==n.childRevisions[i])||bounds.some(x=>!x)||bounds[0].start!==at.start||bounds.at(-1).end!==at.end||bounds.some((b,i)=>i&&bounds[i-1].end!==b.start))at=null;
  }
  if(!allowDisabled)cache.set(n.id,at);return at;
 }
 const valid=[],stale=[];for(const id of g.activeNodeIds){const n=table.get(id),p=proof(n);if(p)valid.push({...n,...p});else stale.push(id);}
 valid.sort((a,b)=>a.start-b.start);
 if(valid.some((n,i)=>i&&valid[i-1].end>n.start))throw new Error('E_STORY_MEMORY_ACTIVE_OVERLAP');
 let frontier=0;const prefix=[];for(const n of valid){if(n.start!==frontier)break;prefix.push(n);frontier=n.end;}
 return {valid,stale,prefix,frontier,tokenEstimate:valid.reduce((n,x)=>n+root.MimaContextBudget.estimate(x.text)+8,0),proof};
}
function migrate(s,legacyValid){
 const g=copy(graph(s));if(g.legacyMigrated)return g;
 g.legacyMigrated=true;g.graphRevision++;
 const end=s.rollingSourceCount,legacy=String(s.rollingSummary||s.summary||s.longSummary||'');
 // An unproven or half-turn legacy summary stays in its original archive;
 // it is never granted coverage or silently converted into a verified node.
 if(legacyValid&&legacy&&ranges(s).some(r=>r.end===end)&&end<s.messages.length){
  const n={id:'legacy:'+s.id,sessionId:s.id,level:0,revision:1,text:legacy,range:range(s,0,end),childIds:[],childRevisions:[],createdAt:s.updatedAt||s.createdAt||'',verification:'legacy_source_verified',legacy:true,targetChars:legacy.length,modelIdentity:null};
  g.nodes.push(n);g.activeNodeIds.push(n.id);
 }
 return g;
}
function eligibleEnd(s,keep,protectedId){
 const groups=ranges(s),users=groups.filter(g=>g.round>0);
 // A pending player input cannot displace a completed protected round.
 const last=users.at(-1);
 if(last&&!s.messages.slice(last.start,last.end).some(m=>m.role==='assistant'&&String(m.content||'').trim()))users.pop();
 let max=users.length>keep?users[users.length-keep].start:0;
 const at=s.messages.findIndex(m=>m.id===protectedId);if(at>=0){const group=groups.find(g=>g.start<=at&&at<g.end);if(group)max=Math.min(max,group.start);}
 return max;
}
function nextBatch(s,start,max,batch){
 const units=ranges(s).filter(r=>r.start>=start&&r.end<=max);let turns=0,end=start;
 for(const r of units){end=r.end;if(r.round)turns++;if(turns===batch)return {start,end,rounds:turns};}
 return null;
}
function mergeCandidate(s,p=policy(s.promptSettings?.storyMemoryPolicy),maxEnd=Infinity){
 const v=view(s),eligible=v.prefix.filter(n=>n.end<=maxEnd);
 if(eligible.reduce((t,n)=>t+root.MimaContextBudget.estimate(n.text)+8,0)<p.mergeTokens)return null;
 const recentLeaves=eligible.filter(n=>n.level===0).slice(-p.keepSegments);const cutoff=p.keepSegments&&recentLeaves.length?recentLeaves[0].start:Infinity;
 const nodes=eligible.filter(n=>n.end<=cutoff);if(nodes.length<2)return null;
 return {type:'merge',childIds:nodes.map(x=>x.id),start:nodes[0].start,end:nodes.at(-1).end};
}
function canRestore(s,g,n,v=view(s,g)){
 if(g.activeNodeIds.includes(n.id))return false;
 const bounds=v.proof(n,true);
 return !!bounds&&!v.valid.some(a=>a.start<bounds.end&&a.end>bounds.start);
}
function edit(s,action,id,text){
 const g=copy(graph(s)),n=g.nodes.find(x=>x.id===id);if(!n)throw new Error('E_STORY_MEMORY_NODE_MISSING');
 if(action==='edit'){if(!String(text||'').trim())throw new Error('E_STORY_MEMORY_EMPTY');n.versions=[...(n.versions||[]),{revision:n.revision,text:n.text,verification:n.verification,savedAt:new Date().toISOString()}];n.text=String(text);n.revision++;n.verification='human_edited';}
 else if(action==='delete'){g.activeNodeIds=g.activeNodeIds.filter(x=>x!==id);n.disabled=true;n.revision++;}
 else if(action==='undo'){if(!g.activeNodeIds.includes(id)||!n.childIds.length)throw new Error('E_STORY_MEMORY_UNDO_INVALID');const v=view(s,g);if(!n.childIds.every(x=>v.proof(g.nodes.find(y=>y.id===x))))throw new Error('E_STORY_MEMORY_UNDO_STALE');g.activeNodeIds=g.activeNodeIds.flatMap(x=>x===id?n.childIds:[x]);}
 else if(action==='restore'){if(!canRestore(s,g,n))throw new Error('原文已改变或已有活动摘要覆盖该范围，无法恢复。');if(n.disabled){n.disabled=false;n.revision++;}if(!view(s,g).proof(n))throw new Error('E_STORY_MEMORY_SOURCE_STALE');if(!g.activeNodeIds.includes(id))g.activeNodeIds.push(id);}
 else throw new Error('E_STORY_MEMORY_ACTION');
 g.graphRevision++;view(s,g);return g;
}
root.MimaStoryMemory={policy,empty,validate,graph,ranges,range,view,migrate,eligibleEnd,nextBatch,mergeCandidate,canRestore,edit};
})(globalThis);
