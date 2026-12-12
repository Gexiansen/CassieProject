import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const scripts=await Promise.all(['model','storage','app'].map(async name=>
  new vm.Script(await readFile(new URL(`../docs/js/${name}.js`,import.meta.url),'utf8'),{filename:name+'.js'})));

// Keep each case in a fresh page with in-memory storage. Only the fields used by
// the handlers are simulated; assertions inspect their markup and saved records.
function page(){
  const elements=new Map(),storage=new Map();
  function field(id){
    if(!elements.has(id))elements.set(id,{
      value:'',dataset:{},style:{setProperty(){}},classList:{add(){},remove(){},toggle(){}},
      setAttribute(){},addEventListener(){},focus(){},querySelector(){return null;},querySelectorAll(){return [];},
    });
    return elements.get(id);
  }
  const app=vm.createContext({
    document:{body:field('body'),getElementById:field,addEventListener(){},
      querySelector:selector=>selector==='#modals .x'?field('close'):null,querySelectorAll:()=>[]},
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    window:{addEventListener(){},scrollTo(){}},navigator:{},MutationObserver:class{observe(){}},
    setTimeout(){},clearTimeout(){},
  });
  for(const script of scripts)script.runInContext(app);
  const {state,prefs,form}=vm.runInContext('({state,prefs,form})',app);
  prefs.beneficiaries.find(member=>member.id==='wife').active=false;
  const stamp='2025-11-03T00:00:00.000Z';
  state.records=[{id:'sample',date:'2025-11-03',spendingType:'fixed',amountCents:10000,
    beneficiaryId:'wife',note:'房租',projectId:'',createdAt:stamp,updatedAt:stamp}];
  field('fDate').value='2025-11-03';
  field('fAmt').value='100';
  field('fNote').value='房租';
  return {app,field,state,form,saved:()=>JSON.parse(storage.get('cassie_records_v5')).records[0]};
}

test('筛选后可独立折叠月和年，清空后恢复筛选前的展开状态',()=>{
  const {app,field,state}=page();
  state.openYears={'2025':true};
  state.openMonths={};
  app.setTab('details');
  const shows=action=>field('app').innerHTML.includes(`data-action="${action}"`);
  field('filterKeyword').value='房租';
  field('filterRange').value='all';
  app.applyFilters();
  assert.equal(shows('open-record-actions'),true);
  app.togM('2025-11');
  assert.equal(shows('open-record-actions'),false);
  assert.equal(shows('toggle-month'),true);
  app.togM('2025-11');
  assert.equal(shows('open-record-actions'),true);
  app.togY('2025');
  assert.equal(shows('toggle-month'),false);
  app.clearFilters();
  assert.equal(shows('toggle-month'),true);
  assert.equal(shows('open-record-actions'),false);
});

test('仅修改备注保留原获益方，选择器标明该成员已停用',()=>{
  const {app,field,saved}=page();
  app.openRecordForm('sample');
  const choices=field('recordContext').innerHTML;
  field('fNote').value='租房';
  app.doSave();
  assert.equal(saved().note,'租房');
  assert.equal(saved().beneficiaryId,'wife');
  assert.match(choices,/已停用/);
});

test('编辑允许改选在用成员，新增拒绝停用成员',()=>{
  const {app,field,form,saved}=page();
  app.openRecordForm('sample');
  app.selectRecordContext('son');
  app.doSave();
  assert.equal(saved().beneficiaryId,'son');
  app.openRecordForm();
  assert.doesNotMatch(field('recordContext').innerHTML,/data-value="wife"/);
  app.selectRecordContext('wife');
  assert.equal(form.beneficiaryId,'family');
});

test('从最近支出打开闰月明细，保留月末并排除相邻月份和原筛选条件',()=>{
  const {app,field,state}=page();
  state.year=2024;state.month=0;state.calendarAnchor='2024-01-31';
  state.filters.keyword='无关关键词';
  state.records=['2024-01-31','2024-02-01','2024-02-29','2024-03-01'].map(date=>({
    ...state.records[0],id:date,date,note:'备注'+date,
  }));
  app.shiftHomeMonth(1);
  assert.equal(state.calendarAnchor,'2024-02-01');
  assert.match(field('app').innerHTML,/data-action="month-details"/);
  app.showMonthDetails();
  assert.equal(state.tab,'details');
  assert.equal(state.filters.keyword,'');
  assert.equal(state.filters.end,'2024-02-29');
  const html=field('app').innerHTML;
  assert.match(html,/备注2024-02-01/);
  assert.match(html,/备注2024-02-29/);
  assert.doesNotMatch(html,/备注2024-0[13]/);
});

test('跨年周历展示相邻月份金额，空月份不把缺失记录当成支出下降',()=>{
  const {app,state,field}=page();
  state.year=2025;state.month=11;state.calendarAnchor='2025-12-30';
  state.records[0].date='2025-12-31';
  app.setCalendarView('week');
  assert.equal((field('app').innerHTML.match(/data-action="open-calendar-day"/g)||[]).length,7);
  app.shiftHomeMonth(1);
  assert.equal(state.calendarAnchor,'2026-01-01');
  const html=field('app').innerHTML;
  assert.match(html,/12月31日，支出 100.00 元/);
  assert.match(html,/暂无对比/);
  assert.doesNotMatch(html,/data-action="month-details"/);
  app.goToday();
  assert.equal(state.calendarAnchor,app.todayStr());
});
