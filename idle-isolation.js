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
const report={schema:'mima-canvas-isolation-v3',overlay:'canvas-probe2',build:document.querySelector('meta[name="mima-release"]')?.content||'unknown',startedAt:new Date().toISOString(),durationMs:duration,settleMs:settle,viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio},userAgent:navigator.userAgent,phases:[],notes:['只隔离主题画布的更新调度，保留已提交画面、毛玻璃、动画、边缘、正文与所有设置；A/B/A/B/A','记录每阶段样式目录失效来源、样式表标识、调用栈及实际耗时；不采集 CSS 内容、剧情或密钥','测试不等于正式修复']};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const stats=arr=>{const sorted=arr.slice().sort((a,b)=>a-b);const round=n=>Math.round(n*10)/10;return{count:arr.length,mean:arr.length?round(arr.reduce((a,b)=>a+b,0)/arr.length):null,p95:arr.length?round(sorted[Math.ceil(arr.length*.95)-1]):null,max:arr.length?round(sorted[sorted.length-1]):null,over100:arr.filter(x=>x>100).length}};
const snapshot=()=>({visibility:document.visibilityState,storyArticles:story.querySelectorAll('article').length,storyBackdrop:getComputedStyle(story).backdropFilter||getComputedStyle(story).webkitBackdropFilter,edgeOverlays:document.querySelectorAll('.mima-scroll-edge-overlay').length,guards:window.MimaStoryDisplay?.layoutStats?.(),theme:window.MimaThemeCanvas?.getStats?.()});
const canvas=window.MimaThemeCanvas;
if(!canvas?.diagnosticPause)throw Error('诊断模块版本不一致');
let invalidated=false;const visibility=()=>{if(document.hidden){invalidated=true;cancelled=true}};document.addEventListener('visibilitychange',visibility);window.addEventListener('pagehide',visibility);
const sessionAtStart=typeof currentSessionId==='undefined'?null:currentSessionId;
const invalid=()=>cancelled||invalidated||document.hidden||(typeof currentSessionId!=='undefined'&&currentSessionId!==sessionAtStart)||(typeof currentGenerationOwner==='function'&&currentGenerationOwner())||(typeof isSettingsOpen==='function'&&isSettingsOpen());
const control=document.createElement('button');control.type='button';control.textContent='正在诊断 · 取消';control.setAttribute('style','position:fixed;top:calc(env(safe-area-inset-top, 0px) + 8px);right:8px;z-index:2147483647;padding:6px 10px;border:1px solid #aaa;border-radius:8px;background:#fff;color:#222;font:12px system-ui;');control.onclick=()=>{cancelled=true;control.disabled=true;control.textContent='正在恢复…'};document.body.append(control);

async function measure(name,intervention={},withRaf=true){
 await sleep(settle);if(invalid())throw Error('采样取消或剧情环境已变化');
 const before=snapshot(),frames=[],timers=[],started=performance.now();canvas.diagnosticTraceStart();let prevFrame=null,lastTimer=started,raf=0,timer=0;
 const frame=t=>{if(prevFrame!==null)frames.push(t-prevFrame);prevFrame=t;raf=requestAnimationFrame(frame)};
 const tick=()=>{const t=performance.now();timers.push(t-lastTimer);lastTimer=t;timer=setTimeout(tick,50)};
 if(withRaf)raf=requestAnimationFrame(frame);timer=setTimeout(tick,50);
 try{for(let n=0;n<duration/250;n++){await sleep(250);if(invalid())throw Error('采样取消或剧情环境已变化')}}finally{cancelAnimationFrame(raf);clearTimeout(timer)}
 const elapsed=performance.now()-started;const trace=canvas.diagnosticTraceEnd();
 if(invalid())throw Error('采样取消或剧情环境已变化');
 report.phases.push({name,intervention,withRaf,elapsedMs:Math.round(elapsed),rafPerSecond:Math.round(frames.length/elapsed*10000)/10,frame:stats(frames),timerInterval:stats(timers),timerTargetMs:50,before,after:snapshot(),trace});
}
try{
 await measure('A0-canvas-active');
 try{await measure('B0-canvas-paused',canvas.diagnosticPause())}finally{canvas.diagnosticResume()}
 await measure('A1-canvas-restored');
 try{await measure('B1-canvas-paused',canvas.diagnosticPause())}finally{canvas.diagnosticResume()}
 await measure('A2-canvas-restored');
 report.completed=true;
}catch(e){report.completed=false;report.error=String(e.message||e)}
finally{canvas.diagnosticTraceEnd();canvas.diagnosticResume();document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',visibility);control.remove();running=false;report.endedAt=new Date().toISOString();result=report;}
return report;
}
function download(){if(!result)return false;const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='MimaTAVERN-canvas-isolation.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);return true;}
window.MimaIdleIsolation=Object.freeze({run,download,isRunning:()=>running,hasResult:()=>!!result,getResult:()=>result});
})();
