import assert from 'node:assert/strict';
import {access,readFile} from 'node:fs/promises';
import vm from 'node:vm';

const scope='https://example.test/CassieProject/',version='20261212-3';
const cacheName='cassie-account-v5-'+version;
const legacyNames=[
  'cassie-account-v2','cassie-account-v3','cassie-account-v4-20260719-6',
  ...['20260722-1','20260724-1','20260725-1','20260729-1','20260729-2','20260730-1',
    '20260730-2','20260731-1','20260801-2','20260807-1','20260812-1','20261212-1','20261212-2'].map(id=>'cassie-account-v5-'+id),
];
const released=path=>new URL(path+'?v='+version,scope).href;
const indexURL=released('index.html');
const assets=['styles.css','js/model.js','js/storage.js','js/app.js','manifest.webmanifest',
  'icons/icon.svg','icons/icon-192.png','icons/icon-512.png','icons/sky.svg','icons/journal.svg'];
const readDoc=path=>readFile(new URL('../docs/'+path,import.meta.url),'utf8');
const html=await readDoc('index.html'),appSource=await readDoc('js/app.js'),stylesSource=await readDoc('styles.css');
const manifest=JSON.parse(await readDoc('manifest.webmanifest'));
assert.ok(html.includes(`<meta name="app-version" content="${version}">`));
assert.equal(manifest.start_url,'./');
assert.equal(manifest.scope,'./');
for(const file of ['index.html',...assets])await access(new URL('../docs/'+file,import.meta.url));

const listeners={},deleted=[],opened=[],cachedShell=[],cachePuts=[],messages=[];
const cachedIndex=new Response(html),cachedAsset=new Response('cached stylesheet');
const staleHTML=html.replaceAll(version,'20261212-2');
let skipCount=0,claimCount=0,installedIndex=cachedIndex;
let fetchImpl=async()=>{throw new Error('offline');};
const cache={
  addAll:async requests=>cachedShell.push(...requests),
  match:async request=>{
    const url=request.url||request;
    if(url===indexURL)return installedIndex;
    if(url===released('styles.css'))return cachedAsset;
  },
  put:async(key,value)=>{cachePuts.push({key,value});},
};
const context=vm.createContext({
  URL,Request,AbortController,setTimeout,clearTimeout,
  self:{
    registration:{scope},
    addEventListener:(type,handler)=>{listeners[type]=handler;},
    skipWaiting:async()=>{skipCount++;},
    clients:{claim:async()=>{claimCount++;}},
    location:{origin:new URL(scope).origin},
  },
  caches:{
    open:async name=>{opened.push(name);return cache;},
    keys:async()=>[...legacyNames,cacheName,'other-app-v3','cassie-account-notes'],
    delete:async name=>{deleted.push(name);return true;},
  },
  fetch:(...args)=>fetchImpl(...args),
});
vm.runInContext(await readDoc('sw.js'),context);
function lifecycle(type){
  let pending;
  listeners[type]({waitUntil:promise=>{pending=promise;}});
  assert.ok(pending);
  return pending;
}
installedIndex=new Response(staleHTML);
await assert.rejects(lifecycle('install'),/账本入口与离线版本不一致/);
assert.equal(skipCount,0);
installedIndex=cachedIndex;
cachedShell.length=0;
await lifecycle('install');
assert.equal(skipCount,1);
assert.deepEqual(opened,[cacheName,cacheName]);
assert.deepEqual(cachedShell.map(request=>request.url).sort(),[indexURL,...assets.map(released)].sort());
assert.ok(cachedShell.every(request=>request.cache==='reload'));
await lifecycle('activate');
assert.deepEqual(deleted,legacyNames);
assert.equal(claimCount,1);

const source={postMessage:message=>messages.push({...message})};
listeners.message({data:'unrelated',source});
listeners.message({data:'ledger-version',source});
assert.deepEqual(messages,[{type:'ledger-version',version}]);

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

function dispatch(path,mode='navigate',method='GET'){
  let result;
  const request={method,url:new URL(path,scope).href,mode};
  listeners.fetch({request,respondWith:promise=>{result=promise;}});
  return result;
}
assert.equal(await dispatch('./'),cachedIndex);
assert.equal(await dispatch(released('styles.css'),'no-cors'),cachedAsset);
for(const response of [new Response(html,{status:503}),new Response(staleHTML)]){
  fetchImpl=async()=>response;
  assert.equal(await dispatch('index.html?from=home'),cachedIndex);
}
// Simulate the navigation deadline without waiting for a real network timeout.
let timedOut;
context.setTimeout=callback=>callback();
fetchImpl=async(request,{signal})=>{
  timedOut=signal.aborted;
  signal.throwIfAborted();
  return new Response(html);
};
assert.equal(await dispatch('./'),cachedIndex);
assert.equal(timedOut,true);
context.setTimeout=setTimeout;
assert.equal(cachePuts.length,0);

const freshIndex=new Response(html+'<!-- fresh -->');
let navigationOptions;
fetchImpl=async(request,options)=>{navigationOptions=options;return freshIndex;};
assert.equal(await dispatch('./'),freshIndex);
assert.equal(navigationOptions.cache,'no-store');
assert.equal(cachePuts.length,1);
assert.equal(cachePuts[0].key,indexURL);
assert.equal(await cachePuts[0].value.text(),await freshIndex.text());

const script=new Response('new script');
let missOptions;
fetchImpl=async(request,options)=>{missOptions=options;return script;};
assert.equal(await dispatch(released('js/app.js'),'no-cors'),script);
assert.equal(missOptions.cache,'reload');
assert.ok(opened.every(name=>name===cacheName));
assert.equal(dispatch('./','navigate','POST'),undefined);
assert.equal(dispatch('../another-app/'),undefined);
assert.equal(dispatch('other.html'),undefined);
assert.equal(dispatch('styles.css?v=20261212-2','no-cors'),undefined);
assert.equal(dispatch('https://cdn.example.test/styles.css','no-cors'),undefined);

// A stale reference in any of these files would bypass the worker's exact URL match.
const references=[
  ...Array.from((html+appSource).matchAll(/(?:src|href)="(\.\/[^"]+)"/g),match=>match[1]),
  ...Array.from(stylesSource.matchAll(/url\(["']?(\.\/[^"')]+)/g),match=>match[1]),
  ...manifest.icons.map(icon=>icon.src),
];
assert.deepEqual(new Set(references.map(path=>new URL(path,scope).href)),new Set(assets.map(released)));
console.log('PWA shell validation passed');
