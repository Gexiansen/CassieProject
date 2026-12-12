import assert from 'node:assert/strict';
import {access,readFile} from 'node:fs/promises';
import vm from 'node:vm';

const listeners={},deleted=[],opened=[],cachedShell=[],cachePuts=[];
const cachedIndex={source:'cached-index'},cachedAsset={source:'cached-asset'};
let fetchImpl=async()=>({ok:true,clone(){return this;}});
const context=vm.createContext({
  URL,
  self:{
    addEventListener:(type,handler)=>{listeners[type]=handler;},
    skipWaiting:async()=>{},
    clients:{claim:async()=>{}},
    location:{origin:'https://example.test'},
  },
  caches:{
    open:async name=>{opened.push(name);return {addAll:async files=>cachedShell.push(...files),put:async(key,value)=>{cachePuts.push({key,value});}};},
    keys:async()=>['cassie-account-v2','cassie-account-v3','cassie-account-v4-20260719-6','cassie-account-v5-20260722-1','cassie-account-v5-20260724-1','cassie-account-v5-20260725-1','cassie-account-v5-20260729-1','cassie-account-v5-20260729-2','cassie-account-v5-20260730-1','cassie-account-v5-20260730-2','cassie-account-v5-20260731-1','cassie-account-v5-20260801-2','cassie-account-v5-20260807-1','cassie-account-v5-20260812-1'],
    delete:async name=>{deleted.push(name);return true;},
    match:async request=>request==='./index.html'?cachedIndex:String(request.url||request).endsWith('/styles.css')?cachedAsset:null,
  },
  fetch:(...args)=>fetchImpl(...args),
});
vm.runInContext(await readFile(new URL('../docs/sw.js',import.meta.url),'utf8'),context);
let installPromise;
listeners.install({waitUntil:promise=>{installPromise=promise;}});
await installPromise;
assert.deepEqual(opened,['cassie-account-v5-20261212-1']);
assert.equal(cachedShell.includes('./styles.css'),true);
assert.equal(cachedShell.includes('./js/model.js'),true);
assert.equal(cachedShell.includes('./js/storage.js'),true);
assert.equal(cachedShell.includes('./js/app.js'),true);
assert.equal(cachedShell.includes('./icons/sky.svg'),true);
assert.equal(cachedShell.includes('./icons/journal.svg'),true);
for(const entry of cachedShell){
  const relative=entry==='./'?'index.html':entry.replace(/^\.\//,'');
  await access(new URL('../docs/'+relative,import.meta.url));
}
let activatePromise;
listeners.activate({waitUntil:promise=>{activatePromise=promise;}});
await activatePromise;
assert.deepEqual(deleted,['cassie-account-v2','cassie-account-v3','cassie-account-v4-20260719-6','cassie-account-v5-20260722-1','cassie-account-v5-20260724-1','cassie-account-v5-20260725-1','cassie-account-v5-20260729-1','cassie-account-v5-20260729-2','cassie-account-v5-20260730-1','cassie-account-v5-20260730-2','cassie-account-v5-20260731-1','cassie-account-v5-20260801-2','cassie-account-v5-20260807-1','cassie-account-v5-20260812-1']);

const appSource=await readFile(new URL('../docs/js/app.js',import.meta.url),'utf8');
const stylesSource=await readFile(new URL('../docs/styles.css',import.meta.url),'utf8');
assert.equal(appSource.indexOf('data-action="import-trigger"')<appSource.indexOf('data-action="export"'),true);
assert.match(appSource,/record-overlay/);
assert.match(appSource,/setRecordNoteSearchMode/);
assert.match(appSource,/visualViewport/);
assert.match(appSource,/enterkeyhint="done"/);
assert.match(appSource,/RECORD_KEYBOARD_OPEN_GAP=140,RECORD_KEYBOARD_CLOSE_GAP=80/);
assert.match(appSource,/note===document\.activeElement\)note\.blur\(\)/);
assert.match(appSource,/aria-current="page"/);
assert.match(appSource,/showPlanningPeriod=state\.tab==='planning'&&\(state\.planningView==='budget'\|\|state\.planningView==='summary'\)/);
assert.match(appSource,/time-pace/);
assert.match(appSource,/monthProgress\(key,todayStr\(\)\)/);
assert.match(appSource,/annualSpendingTrend\(state\.records,state\.year,todayStr\(\)\)/);
assert.match(appSource,/role="img" aria-labelledby="annualTrendTitle annualTrendDesc"/);
assert.match(appSource,/Math\.min\(100,item\.percent\)/);
assert.match(appSource,/beneficiaryColor\(item\.id\)/);
assert.doesNotMatch(appSource,/item\.amountCents\/max\*100/);
assert.doesNotMatch(appSource,/data-action="set-view"/);
assert.match(appSource,/REVIEW_DRAFTS_KEY='cassie_review_drafts_v1'/);
assert.match(appSource,/function requestCloseModals/);
assert.match(stylesSource,/\.time-pace/);
assert.match(appSource,/function openBackupSavedConfirmation/);
assert.match(appSource,/function setPersistentError/);
assert.match(appSource,/data-persistent-notice/);
assert.match(appSource,/function clearBudget\(\)/);
assert.match(appSource,/data-action="clear-budget"/);
assert.match(appSource,/新目标日期不能早于今天/);
assert.match(appSource,/function renderReviewQuality\(metrics\)/);
assert.match(appSource,/monthRecordQuality\(value,records,decisionData\.noSpendDates\|\|\[\],todayStr\(\)\)/);
assert.match(appSource,/recordTypeHint/);
assert.match(appSource,/function renderRecordNoteHint\(\)/);
assert.match(appSource,/function renderRecordNoteSuggestions\(\)/);
assert.match(appSource,/function applyNoteSuggestion\(value\)/);
assert.match(appSource,/data-action="select-note-suggestion"/);
assert.match(appSource,/function autoProjectForDate\(date,decisionData=decisions\)/);
assert.match(appSource,/resolveAutoProject\(decisionData\.projects,decisionData\.currentProjectId,date\)/);
assert.match(appSource,/const oldCurrent=decisions\.currentProjectId,oldCurrentProject=projectForId\(oldCurrent\),currentExpired=/);
assert.match(appSource,/多个进行中的专项，请手动选择/);
assert.match(appSource,/建议统一为/);
assert.match(appSource,/多人共同受益时选“共同”/);
assert.match(appSource,/closest\('\[data-action="select-quick-scene"\]'\)\)event\.preventDefault\(\)/);
assert.match(appSource,/closest\('\[data-action="select-note-suggestion"\]'\)\)event\.preventDefault\(\)/);
assert.match(appSource,/function startExport\(\)\{[\s\S]*closeModals\(\);render\(\);toast\('备份文件已生成'\)/);
assert.match(appSource,/aria-pressed=/);
assert.doesNotMatch(appSource,/☁️/);
assert.match(stylesSource,/\.record-sheet\.note-search-mode/);
assert.match(stylesSource,/\.tabs\{position:fixed/);
assert.match(stylesSource,/grid-template-columns:repeat\(3,1fr\)/);
assert.match(stylesSource,/\.record-fab\{position:fixed/);
assert.match(stylesSource,/body\.modal-open \.record-fab/);
assert.doesNotMatch(stylesSource,/\.fab\{/);
assert.doesNotMatch(appSource,/record-nav/);
assert.match(appSource,/class="record-fab" data-action="open-add" aria-label="记一笔"/);
assert.match(appSource,/classList\.toggle\('modal-open',hasModal\)/);
assert.match(stylesSource,/\.custom-date-field\.hidden\{display:none;\}/);
assert.match(stylesSource,/\.persistent-notice\{/);
assert.match(stylesSource,/\.record-type-hint\{/);
assert.match(stylesSource,/\.record-note-hint\{/);
assert.match(stylesSource,/\.record-note-suggestions\{/);
assert.match(stylesSource,/\.review-summary small\{/);
assert.doesNotMatch(stylesSource,/color:#94a3b8/);
const trendHelper=appSource.slice(appSource.indexOf('function trendSummaryMarkup'),appSource.indexOf('/* ============ 渲染主界面'));
const trendContext=vm.createContext({Math,fmt:value=>(value/100).toFixed(2),calendarAmountLabel:value=>String(value),esc:value=>String(value)});
vm.runInContext(trendHelper,trendContext);
trendContext.trend={year:2026,months:[{month:1,amountCents:1000,partial:false,asOfDay:null},{month:2,amountCents:null,partial:false,asOfDay:null},{month:3,amountCents:2000,partial:true,asOfDay:12}],dataMonthCount:2,completeMonthCount:1,highestComplete:{month:1,amountCents:1000},latestComplete:{month:1,amountCents:1000},medianRecentCompleteCents:null};
const trendMarkup=vm.runInContext('trendSVG(trend)',trendContext);
assert.match(trendMarkup,/role="img"/);
assert.match(trendMarkup,/<title id="annualTrendTitle">2026年总支出趋势<\/title>/);
assert.match(trendMarkup,/2月无数据/);
assert.match(trendMarkup,/浅色描边柱为3月未完整数据，金额截至12日/);
assert.doesNotMatch(trendMarkup,/4月/);
const keyboardHelper=appSource.slice(appSource.indexOf('function recordKeyboardViewportState'),appSource.indexOf('function syncRecordViewport'));
const keyboardContext=vm.createContext({});
vm.runInContext(`const RECORD_KEYBOARD_OPEN_GAP=140,RECORD_KEYBOARD_CLOSE_GAP=80;${keyboardHelper}`,keyboardContext);
assert.deepEqual({...vm.runInContext('recordKeyboardViewportState(844,540,false)',keyboardContext)},{keyboardSeen:true,keyboardClosed:false});
assert.deepEqual({...vm.runInContext('recordKeyboardViewportState(844,720,true)',keyboardContext)},{keyboardSeen:true,keyboardClosed:false});
assert.deepEqual({...vm.runInContext('recordKeyboardViewportState(844,790,true)',keyboardContext)},{keyboardSeen:true,keyboardClosed:true});
assert.deepEqual({...vm.runInContext('recordKeyboardViewportState(844,800,false)',keyboardContext)},{keyboardSeen:false,keyboardClosed:false});

fetchImpl=async()=>{throw new Error('offline');};
let navigationResponse;
listeners.fetch({
  request:{method:'GET',url:'https://example.test/',mode:'navigate'},
  respondWith:promise=>{navigationResponse=promise;},
});
assert.equal(await navigationResponse,cachedIndex);

let assetResponse;
listeners.fetch({
  request:{method:'GET',url:'https://example.test/styles.css',mode:'no-cors'},
  respondWith:promise=>{assetResponse=promise;},
});
assert.equal(await assetResponse,cachedAsset);

const freshIndex={ok:true,clone(){return this;}};
fetchImpl=async()=>freshIndex;
listeners.fetch({
  request:{method:'GET',url:'https://example.test/',mode:'navigate'},
  respondWith:promise=>{navigationResponse=promise;},
});
assert.equal(await navigationResponse,freshIndex);
await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(cachePuts.some(item=>item.key==='./index.html'&&item.value===freshIndex),true);
console.log('PWA shell validation passed');
