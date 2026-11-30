/**
 * 🧬 MimaTAVERN Regex Engine
 * Additive sidecar: safe JavaScript RegExp replacement only. No eval / no executable code.
 */
(() => {
  'use strict';

  const PHASES = new Set(['display','prompt','input','output']);
  const FLAG_ORDER = ['d','g','i','m','s','u','v','y'];
  const nowIso = () => new Date().toISOString();
  const makeId = prefix => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2,9)}`;
  const arr = v => Array.isArray(v) ? v : [];
  const text = v => String(v ?? '');

  function normalizeFlags(value='g') {
    const raw = String(value || 'g').toLowerCase();
    const unique = [...new Set(raw.split('').filter(ch => FLAG_ORDER.includes(ch)))];
    return FLAG_ORDER.filter(ch => unique.includes(ch)).join('') || 'g';
  }

  function normalizeRule(rule={}) {
    return {
      id: rule.id || makeId('regexrule'),
      name: String(rule.name || '未命名规则').trim() || '未命名规则',
      pattern: text(rule.pattern),
      replacement: text(rule.replacement),
      flags: normalizeFlags(rule.flags),
      phase: PHASES.has(rule.phase) ? rule.phase : 'display',
      priority: Number.isFinite(Number(rule.priority)) ? Number(rule.priority) : 50,
      enabled: rule.enabled !== false,
      description: String(rule.description || '').trim()
    };
  }

  function stableRuleId(pack,rule){
    const seed=String(pack.id||pack.name||'')+'|'+String(rule.pattern||'')+'|'+String(rule.replacement||'');
    let hash=2166136261;for(const ch of seed){hash^=ch.charCodeAt(0);hash=Math.imul(hash,16777619);}
    return (hash>>>0).toString(16);
  }
  // Compatibility signatures belong to the explicitly imported resource.
  // Core code carries no identities or rule data for any external package.
  const ruleIdentityCache=new WeakMap();
  function decoderRuleIdentity(rule){
    if(ruleIdentityCache.has(rule))return ruleIdentityCache.get(rule);
    const value=JSON.stringify([rule.phase||'display',normalizeFlags(rule.flags),String(rule.pattern||''),String(rule.replacement??'')]);
    const id=window.MimaSHA256.create().update(new TextEncoder().encode(value)).hex();ruleIdentityCache.set(rule,id);return id;
  }
  const protocolFilterCache=new WeakMap();
  function protocolDisplayPacks(packs,resource){
    let cache=protocolFilterCache.get(resource);
    if(!cache){
      const families=new Map();
      // Every suppression digest is supplied by the user's selected protocol.
      // A pack name or ID alone is never evidence to discard a display rule.
      for(const row of arr(resource.compatibilityDecoders)){
        if(typeof row?.identity!=='string'||!row.identity)continue;
        const valid=arr(row.ruleDigests).filter(digest=>typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest));
        if(!valid.length)continue;
        const known=families.get(row.identity)||new Set();
        for(const digest of valid)known.add(digest);
        families.set(row.identity,known);
      }
      cache={families,packs:new WeakMap()};protocolFilterCache.set(resource,cache);
    }
    if(!cache.families.size)return packs;
    return packs.map(pack=>{
      if(cache.packs.has(pack))return cache.packs.get(pack);
      const rules=arr(pack.rules),signatures=new Set(rules.map(decoderRuleIdentity)),proved=[];
      for(const [identity,known] of cache.families){
        if(!known.size)continue;
        let count=0;for(const digest of known)if(signatures.has(digest))count++;
        // A renamed original has full content proof; a known/edited decoder
        // must still have substantial matching content. Never suppress a lone
        // matching rule in an ordinary unrelated pack.
        if(count===known.size||(known.size>=8&&count>=Math.ceil(known.size*.8)))proved.push(known);
      }
      const retained=proved.length?rules.filter(rule=>(rule.phase||'display')!=='display'||!proved.some(known=>known.has(decoderRuleIdentity(rule)))):rules;
      const result=retained.length===rules.length?pack:{...pack,rules:retained};cache.packs.set(pack,result);return result;
    });
  }
  function stableProtocolIdentity(pack){
    if(pack.protocolIdentity)return String(pack.protocolIdentity);
    return String(pack.id||'');
  }
  function compatibilityProof(pack,resource){
    if(protocolDisplayPacks([pack],resource)[0]!==pack)return true;
    // Older saved contracts carry the verified decoder role but predate
    // per-rule digest declarations. Honor that stored provenance for history
    // association only; never discard any rules from such a package.
    const declared=new Set([...arr(resource.compatibilityPackIds),...arr(resource.compatibilityDecoders).map(row=>row?.identity)].filter(id=>typeof id==='string'&&id));
    return pack.protocolRole==='compatibility-decoder'&&[pack.protocolIdentity,pack.id].some(id=>typeof id==='string'&&declared.has(id))&&
      !arr(resource.compatibilityDecoders).some(row=>arr(row?.ruleDigests).length);
  }
  function normalizePack(pack={}) {
    const createdAt = pack.createdAt || pack.updatedAt || (pack.id ? '' : nowIso());
    const protocolIdentity=stableProtocolIdentity(pack);
    const protocolRole=pack.protocolRole==='compatibility-decoder'?'compatibility-decoder':null;
    return {
      id: pack.id || makeId('regexp'),
      protocolIdentity,
      ...(protocolRole?{protocolRole}:{}),
      name: String(pack.name || '未命名正则包').trim() || '未命名正则包',
      description: String(pack.description || '').trim(),
      priority: Number.isFinite(Number(pack.priority)) ? Number(pack.priority) : 50,
      enabled: pack.enabled !== false,
      rules: arr(pack.rules).map((rule,index)=>normalizeRule({...rule,id:rule.id || `legacy_rule_${index}_${stableRuleId(pack,rule)}`})),
      displayStyles:arr(pack.displayStyles).slice(),
      ...(pack.compactContract!=null?{compactContract:pack.compactContract}:{}),
      ...(pack.protocolResource!=null?{protocolResource:pack.protocolResource}:{}),
      createdAt,
      updatedAt: pack.updatedAt || createdAt
    };
  }

  function compileRule(rule) {
    const r = normalizeRule(rule);
    if (!r.pattern) return { ok:false, rule:r, error:'pattern 为空' };
    try { return { ok:true, rule:r, regex:new RegExp(r.pattern,r.flags) }; }
    catch (e) { return { ok:false, rule:r, error:e?.message || String(e) }; }
  }

  function validatePack(pack) {
    const normalized = normalizePack(pack);
    const invalid = [];
    normalized.rules.forEach((rule,index) => {
      const result = compileRule(rule);
      if (!result.ok) invalid.push({ index, id:rule.id, name:rule.name, error:result.error });
    });
    return { ok:invalid.length===0, pack:normalized, invalid };
  }

  function applicable(packs,phase){return arr(packs).some(p=>p&&p.enabled!==false&&arr(p.rules).some(r=>r&&r.enabled!==false&&(r.phase||'display')===phase));}
  // Synchronous evaluation is forbidden for user-supplied expressions: a
  // RegExp has no built-in deadline and can freeze the UI before a timer fires.
  function apply(input,packs=[],phase='display',diagnostics=null) {
    if(applicable(packs,phase)){
      const e=new Error('原生正则需要隔离执行；请使用 applyAsync（原文未修改）');e.code='E_REGEX_ASYNC_REQUIRED';throw e;
    }
    return text(input);
  }
  // Compare immutable execution fields once per resource read. No display
  // stylesheet, descriptions, disabled rules or unused phases cross to Worker.
  const projected=new WeakMap(),previousByPack=new Map();
  let executionRevision=0;
  function executionPack(pack,phase) {
    let phases=projected.get(pack);
    if(!phases){phases=new Map();projected.set(pack,phases);}
    if(phases.has(phase))return phases.get(phase);
    const rules=arr(pack.rules).filter(rule=>rule?.enabled!==false&&(rule.phase||'display')===phase)
      .map(({id,name,priority,pattern,replacement,flags})=>({id,name,priority,pattern:text(pattern),replacement:text(replacement),flags:normalizeFlags(flags)}))
      .sort((a,b)=>Number(a.priority??50)-Number(b.priority??50));
    const key=JSON.stringify([pack.id,phase]);
    const previous=previousByPack.get(key);
    const same=previous&&previous.name===pack.name&&previous.priority===pack.priority&&previous.rules.length===rules.length&&
      previous.rules.every((rule,i)=>Object.keys(rule).every(k=>rule[k]===rules[i][k]));
    const row=same?previous:{id:pack.id,name:pack.name,priority:pack.priority,rules,revision:++executionRevision};
    previousByPack.delete(key);previousByPack.set(key,row);
    while(previousByPack.size>256)previousByPack.delete(previousByPack.keys().next().value);
    phases.set(phase,row);
    return row;
  }
  function executionPlan(packs,phase){
    const projected=packs.filter(pack=>pack&&pack.enabled!==false)
      .map(pack=>executionPack(pack,phase)).filter(pack=>pack.rules.length)
      .sort((a,b)=>Number(a.priority??50)-Number(b.priority??50));
    return {key:phase+':'+projected.map(pack=>pack.revision).join(','),packs:projected};
  }
  const idleWorkers=[];
  const regexError=(code,message,details={})=>Object.assign(new Error(message),{code,...details});
  function acquireWorker(){
    if(typeof Worker!=='function')throw regexError('E_REGEX_ISOLATION_UNAVAILABLE','此环境没有可终止的正则 Worker，原文保留');
    if(window.location?.protocol==='file:')throw regexError('E_REGEX_WORKER_ORIGIN','请通过 HTTP/HTTPS 打开咪嘛馆，以加载隔离正则线程');
    return idleWorkers.pop()||{worker:new Worker(new URL('./regex-native-worker.js?v=20261127-r28',document.baseURI),{name:'mima-native-regex'}),configurations:new Set(),sequence:0};
  }
  function releaseWorker(lease,healthy){
    if(!lease)return;
    lease.worker.onmessage=null;lease.worker.onerror=null;
    if(healthy&&idleWorkers.length<2)idleWorkers.push(lease);else lease.worker.terminate();
  }
  function workerCall(lease,packet,options){
    const budgetMs=Math.max(100,Math.min(8000,Number(options.budgetMs)||5000));
    return new Promise((resolve,reject)=>{
      let done=false;const id=++lease.sequence;let timer;
      const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);options.signal?.removeEventListener('abort',abort);lease.worker.onmessage=null;lease.worker.onerror=null;error?reject(error):resolve(value);};
      const abort=()=>finish(regexError('E_REGEX_ABORTED','正则操作已取消；原文保留'));
      lease.worker.onmessage=event=>{const r=event.data;if(r?.id!==id)return;if(!r.ok)return finish(regexError('E_REGEX_WORKER_FAILED',r.error||'正则线程执行失败'));
        if(packet.type==='configure')return finish(null,r);
        if(typeof r.output!=='string'||!Array.isArray(r.diagnostics))return finish(regexError('E_REGEX_BATCH_MALFORMED','正则线程返回不完整'));
        if(r.diagnostics.length){const e=regexError('E_REGEX_RULE_FAILED',r.diagnostics.map(d=>`${d.packName||'正则包'} / ${d.ruleName||'规则'}：${d.error}`).join('；'),{diagnostics:r.diagnostics});return finish(e);}
        finish(null,{output:r.output,diagnostics:r.diagnostics,trace:r.trace||[],matchedPack:r.matchedPack,missingFields:r.missingFields||[]});};
      lease.worker.onerror=event=>finish(regexError('E_REGEX_WORKER_FAILED','正则线程异常：'+(event.message||'未知错误')));
      timer=setTimeout(()=>finish(regexError('E_REGEX_BUDGET',`此条消息的正则执行超过 ${budgetMs} 毫秒；已停止该任务，原文完整保留`)),budgetMs);
      if(options.signal?.aborted){abort();return;}options.signal?.addEventListener('abort',abort,{once:true});
      try{lease.worker.postMessage({...packet,id});}catch(e){finish(regexError('E_REGEX_WORKER_FAILED','正则线程无法接收资料：'+e.message));}
    });
  }
  async function applyBatchAsync(entries,packs=[],options={}){
    const list=arr(entries).map(e=>({input:text(e.input),phase:e.phase||'display'}));
    if(!list.length)return [];
    const plans=new Map([...new Set(list.map(e=>e.phase))].map(p=>[p,executionPlan(packs,p)]));
    const results=new Array(list.length);
    let cursor=0;
    async function runLane(){
      let lease=null;
      try{
        while(cursor<list.length){
          if(options.signal?.aborted)throw regexError('E_REGEX_ABORTED','正则操作已取消；原文保留');
          const index=cursor++,item=list[index],plan=plans.get(item.phase);
          let result;
          try{
            if(!plan.packs.length&&!options.protocol?.length)result={output:item.input,diagnostics:[],matchedPack:false,missingFields:[]};
            else {
              lease||=acquireWorker();
              if(!lease.configurations.has(plan.key)){
                const receipt=await workerCall(lease,{type:'configure',key:plan.key,packs:plan.packs},options);
                lease.configurations=new Set(receipt.keys);
              }
              result=await workerCall(lease,{type:'run',key:plan.key,input:item.input,
                tracePackId:options.tracePackId,protocol:options.protocol,trace:options.trace===true,phase:item.phase},options);
            }
          }catch(error){
            releaseWorker(lease,false);lease=null;
            if(error.code==='E_REGEX_ABORTED'||options.settleIndividually!==true)throw error;
            result={error:{code:error.code||'E_REGEX_WORKER_FAILED',message:error.message,diagnostics:error.diagnostics||[]}};
          }
          results[index]=result;
          if(options.settleIndividually===true)options.onSettled?.(index,result);
        }
      }finally{releaseWorker(lease,true);}
    }
    const parallel=options.settleIndividually===true&&list.length>1;
    if(parallel)await Promise.all([runLane(),runLane()]);
    else await runLane();
    return results;
  }
  function disposeWorkers(){while(idleWorkers.length)idleWorkers.pop().worker.terminate();}
  window.addEventListener?.('pagehide',disposeWorkers);
  async function applyAsync(input,packs=[],phase='display',diagnostics=null,options={}){
    const [result]=await applyBatchAsync([{input,phase}],packs,options);
    if(Array.isArray(diagnostics))diagnostics.push(...result.diagnostics);
    if(Array.isArray(options.traceRecords))options.traceRecords.push(...result.trace||[]);
    return result.output;
  }
  window.MimaRegexEngine = { PHASES:[...PHASES], normalizeFlags, normalizeRule, normalizePack, protocolDisplayPacks, compatibilityProof, compileRule, validatePack, apply, applyAsync, applyBatchAsync, executionKey:(packs,phase='display')=>executionPlan(packs,phase).key };
})();
