/* MimaTAVERN REPAIR9 temporary diagnostic. Run on the existing story page,
 * not a separate HTML page. No network, storage, prompt or draft inspection.
 * Temporary visual changes are restored in finally; reload is emergency reset. */
(()=>{
let running=false,result=null,cancelled=false;
async function run(){
'use strict';
if(running)throw Error('已有采样正在运行');
const story=document.getElementById('story-chat-box');
if(!story||!window.MimaNativePolish||!window.MimaInteraction)throw Error('请在 REPAIR9 剧情页面运行');
if(document.hidden||window.MimaPerfDiagnostics?.isRunning())throw Error('请保持剧情页面前台并先停止内置性能记录');
if(typeof currentGenerationOwner==='function'&&currentGenerationOwner())throw Error('请先结束生成任务');
running=true;cancelled=false;result=null;
const duration=4000, settle=1000;
const report={schema:'mima-idle-isolation-v2',overlay:'probe1',build:document.querySelector('meta[name="mima-release"]')?.content||'unknown',startedAt:new Date().toISOString(),durationMs:duration,settleMs:settle,viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio},userAgent:navigator.userAgent,phases:[],notes:['静置 A/B/A; 每次变更均恢复；计时器与RAF并行；无内容与密钥采集','暂停只涉及采样开始时正在运行的无限动画；关闭背景滤镜不涉及普通filter或原始CSS文件','受热/调度时间漂移仍可能影响结果；非GPU/CPU归因证明']};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const stats=arr=>{const sorted=arr.slice().sort((a,b)=>a-b);const round=n=>Math.round(n*10)/10;return{count:arr.length,mean:arr.length?round(arr.reduce((a,b)=>a+b,0)/arr.length):null,p95:arr.length?round(sorted[Math.ceil(arr.length*.95)-1]):null,max:arr.length?round(sorted[sorted.length-1]):null,over100:arr.filter(x=>x>100).length}};
const snapshot=()=>({visibility:document.visibilityState,storyArticles:story.querySelectorAll('article').length,storyBackdrop:getComputedStyle(story).backdropFilter||getComputedStyle(story).webkitBackdropFilter,edgeOverlays:document.querySelectorAll('.mima-scroll-edge-overlay').length,guards:window.MimaStoryDisplay?.layoutStats?.(),theme:window.MimaThemeCanvas?.getStats?.()});
let backdropUndo=null,animationUndo=null,edgeUndo=null;
const backdropValue=el=>{const s=getComputedStyle(el);return s.backdropFilter||s.webkitBackdropFilter||'none'};
function restoreBackdrop(){if(!backdropUndo)return;const undo=backdropUndo;backdropUndo=null;undo.sheet.remove();for(const x of undo.inline){for(const [key,value,priority] of x.props){if(value)x.el.style.setProperty(key,value,priority);else x.el.style.removeProperty(key)}if(!x.hadStyle&&!x.el.getAttribute('style'))x.el.removeAttribute('style')}}
function disableBackdrop(){const nodes=[document.body,...document.body.querySelectorAll('*')];const targets=nodes.slice(0,12000).filter(el=>backdropValue(el)!=='none');const sheet=document.createElement('style');const strong=':is(#mima-probe-unmatched,*)'.repeat(12);sheet.textContent=[strong,strong+'::before',strong+'::after'].join(',')+'{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}';backdropUndo={sheet,inline:[]};document.head.append(sheet);for(const el of targets){if(backdropValue(el)==='none')continue;const props=['backdrop-filter','-webkit-backdrop-filter'];backdropUndo.inline.push({el,hadStyle:el.hasAttribute('style'),props:props.map(key=>[key,el.style.getPropertyValue(key),el.style.getPropertyPriority(key)])});for(const key of props)el.style.setProperty(key,'none','important')}return {targets:targets.length,remaining:targets.filter(el=>backdropValue(el)!=='none').length,scanTruncated:nodes.length>12000,storyBackdropAfter:backdropValue(story)};}

function restoreAnimations(){const undo=animationUndo;animationUndo=null;for(const a of undo||[]){if(a.playState==='paused')a.play()}}
function disableAnimations(){animationUndo=[];for(const a of document.getAnimations?.()||[]){if(a.playState==='running'&&a.effect?.getComputedTiming?.().endTime===Infinity){a.pause();animationUndo.push(a)}}return {changed:animationUndo.length};}
function restoreEdge(){const undo=edgeUndo;edgeUndo=null;if(undo)window.MimaNativePolish.applyPreferences(undo)}
function disableEdge(){const pref=window.MimaInteraction.getPreferences();if(!pref.scrollEdgeEnabled)return {changed:false};edgeUndo={...pref};window.MimaNativePolish.applyPreferences({...pref,scrollEdgeEnabled:false});return {changed:true};}
let invalidated=false;const visibility=()=>{if(document.hidden){invalidated=true;cancelled=true}};document.addEventListener('visibilitychange',visibility);window.addEventListener('pagehide',visibility);
const sessionAtStart=typeof currentSessionId==='undefined'?null:currentSessionId;
const invalid=()=>cancelled||invalidated||document.hidden||(typeof currentSessionId!=='undefined'&&currentSessionId!==sessionAtStart)||(typeof currentGenerationOwner==='function'&&currentGenerationOwner())||(typeof isSettingsOpen==='function'&&isSettingsOpen());
const control=document.createElement('button');control.type='button';control.textContent='正在诊断 · 取消';control.setAttribute('style','position:fixed;top:calc(env(safe-area-inset-top, 0px) + 8px);right:8px;z-index:2147483647;padding:6px 10px;border:1px solid #aaa;border-radius:8px;background:#fff;color:#222;font:12px system-ui;');control.onclick=()=>{cancelled=true;control.disabled=true;control.textContent='正在恢复…'};document.body.append(control);

async function measure(name,intervention={},withRaf=true){
 await sleep(settle);if(invalid())throw Error('采样取消或剧情环境已变化');
 const before=snapshot(),frames=[],timers=[],started=performance.now();let prevFrame=null,lastTimer=started,raf=0,timer=0;
 const frame=t=>{if(prevFrame!==null)frames.push(t-prevFrame);prevFrame=t;raf=requestAnimationFrame(frame)};
 const tick=()=>{const t=performance.now();timers.push(t-lastTimer);lastTimer=t;timer=setTimeout(tick,50)};
 if(withRaf)raf=requestAnimationFrame(frame);timer=setTimeout(tick,50);
 try{for(let n=0;n<duration/250;n++){await sleep(250);if(invalid())throw Error('采样取消或剧情环境已变化')}}finally{cancelAnimationFrame(raf);clearTimeout(timer)}
 const elapsed=performance.now()-started;
 if(invalid())throw Error('采样取消或剧情环境已变化');
 report.phases.push({name,intervention,withRaf,elapsedMs:Math.round(elapsed),rafPerSecond:Math.round(frames.length/elapsed*10000)/10,frame:stats(frames),timerInterval:stats(timers),timerTargetMs:50,before,after:snapshot()});
}
try{
 await measure('T0-timer-only',{},false);
 await measure('A0-original');
 try{await measure('B-backdrop-off',disableBackdrop())}finally{restoreBackdrop()}
 await measure('A1-restored');
 try{await measure('C-infinite-animations-paused',disableAnimations())}finally{restoreAnimations()}
 await measure('A2-restored');
 try{await measure('D-edge-off',disableEdge())}finally{restoreEdge()}
 await measure('A3-restored');
 report.completed=true;
}catch(e){report.completed=false;report.error=String(e.message||e)}
finally{restoreBackdrop();restoreAnimations();restoreEdge();document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',visibility);control.remove();running=false;report.endedAt=new Date().toISOString();result=report;}
return report;
}
function download(){if(!result)return false;const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='MimaTAVERN-idle-isolation.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);return true;}
window.MimaIdleIsolation=Object.freeze({run,download,isRunning:()=>running,hasResult:()=>!!result,getResult:()=>result});
})();
