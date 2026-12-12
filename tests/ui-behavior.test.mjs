import assert from 'node:assert/strict';
import test from 'node:test';
import {page} from './page.mjs';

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

function updatePage(){
  const worker={},requests=[];
  const serviceWorker={addEventListener(type,fn){worker[type]=fn;}};
  const view=page(serviceWorker);
  const controller={postMessage:message=>requests.push(message)};
  serviceWorker.controller=controller;
  worker.controllerchange();
  assert.deepEqual(requests,['ledger-version']);
  const report=(version='20260101-2',source=controller)=>worker.message({source,data:{type:'ledger-version',version}});
  const click=id=>view.events.click({target:{closest:()=>view.field(id)}});
  return {...view,report,click};
}

test('首次接管和同版本消息不刷新，只有当前控制器报告新版才刷新一次',()=>{
  const {report,reloads}=updatePage();
  assert.equal(reloads(),0);
  report('20260101-1');
  report('20260101-2',{});
  assert.equal(reloads(),0);
  report();
  report();
  assert.equal(reloads(),1);
});

for(const activity of ['填表','可撤销','同月翻周']){
  test(activity+'时保留现场并提供手动更新',()=>{
    const {app,field,report,reloads,click}=updatePage();
    if(activity==='填表'){
      app.openRecordForm('sample');
      field('fNote').value='未保存的备注';
    }else if(activity==='可撤销')app.delRec('sample');
    else app.shiftCalendar(Number(app.todayStr().slice(-2))>7?-1:1);
    report();
    assert.equal(reloads(),0);
    if(activity==='填表'){
      assert.equal(field('fNote').value,'未保存的备注');
      app.closeModals();
    }
    assert.equal(field('updateNotice').hidden,false);
    if(activity==='可撤销'){
      app.confirm=()=>false;
      click('updateNotice');
      assert.equal(reloads(),0);
      app.confirm=()=>true;
    }
    click('updateNotice');
    assert.equal(reloads(),1);
  });
}

test('后台收到新版本，恢复前台后在空闲首页应用',()=>{
  const {app,events,report,reloads}=updatePage();
  app.document.visibilityState='hidden';
  report();
  assert.equal(reloads(),0);
  app.document.visibilityState='visible';
  events.visibilitychange();
  assert.equal(reloads(),1);
});

test('手动检查更新区分离线与检查失败，并允许重试',async()=>{
  const {app,field,click}=updatePage();
  app.openDataManagement();
  app.navigator.onLine=false;
  click('checkUpdate');
  assert.match(field('updateStatus').textContent,/离线/);
  app.navigator.onLine=true;
  app.navigator.serviceWorker.register=async()=>({async update(){throw new Error('network error');}});
  click('checkUpdate');
  await new Promise(setImmediate);
  assert.match(field('updateStatus').textContent,/重试/);
  assert.equal(field('checkUpdate').disabled,false);
});

test('日期筛选收起后丢弃未应用的日期，校验错误保持面板展开',()=>{
  const {app,field,state}=page();
  app.setTab('details');
  app.toggleFilters();
  field('filterRange').value='custom';
  field('filterKeyword').value='房租';
  app.applyFilters();
  assert.match(field('toastMsg').textContent,/至少选择/);
  assert.equal(state.filtersExpanded,true);
  app.toggleFilters();
  assert.equal(field('filterRange').value,'all');
  app.applyFilters();
  assert.equal(state.filters.keyword,'房租');
  assert.match(field('app').innerHTML,/全部日期 · 1 笔/);
  app.toggleFilters();
  field('filterRange').value='custom';
  field('filterStart').value='2025-11-30';
  field('filterEnd').value='2025-11-01';
  app.applyFilters();
  assert.match(field('toastMsg').textContent,/开始日期不能晚于结束日期/);
  assert.equal(state.filters.range,'all');
});

test('已存在的未来账目可纠错，不计入首页、预算和两处月结，编辑不能再次写入未来',()=>{
  const {app,field,state,storage}=page();
  app.todayStr=()=>'2025-11-02';
  state.year=2025;state.month=10;state.calendarAnchor=app.todayStr();state.calendarExpanded=true;
  app.render();
  assert.match(field('app').innerHTML,/11月3日，支出 100.00 元/);
  assert.equal(app.periodRecs().length,0);
  const review=app.calculateMonthReview('2025-11');
  assert.equal(review.budget.spentCents,0);
  assert.equal(review.expenseCents,0);
  assert.equal(review.quality.expenseCents,0);
  app.openCalendarDay('2025-11-03');
  assert.match(field('modals').innerHTML,/未来日期仅供纠错/);
  assert.doesNotMatch(field('modals').innerHTML,/add-for-date/);
  app.openRecordForm('sample');
  app.doSave();
  assert.equal(storage.has('cassie_records_v5'),false);
  field('fDate').value=app.todayStr();
  app.doSave();
  assert.equal(app.calculateMonthReview('2025-11').quality.expenseCents,10000);
});

test('普通提示不会挤掉撤销，连续删除可从最近一次依次恢复',()=>{
  const {app,field,state}=page();
  state.records.push({...state.records[0],id:'second',amountCents:3600});
  app.delRec('sample');
  app.openCalendarDay('2999-01-01');
  assert.match(field('toastMsg').textContent,/未来日期/);
  assert.match(field('undoBar').innerHTML,/undo-delete/);
  app.delRec('second');
  assert.match(field('undoBar').innerHTML,/36.00/);
  app.undoDelete();
  assert.equal(state.records[0].id,'second');
  assert.match(field('undoBar').innerHTML,/100.00/);
  app.undoDelete();
  assert.equal(state.records.length,2);
  assert.equal(state.records[0].id,'sample');
  assert.equal(app.hasUndo(),false);
});

test('月结逐日核对只列已过去且未记录的日期，确认及撤销实时更新',()=>{
  const {app,field,run,state}=page();
  app.todayStr=()=>'2025-11-04';
  Object.assign(state,{year:2025,month:10,tab:'planning',planningView:'summary',reviewGaps:'2025-11'});
  run("decisions.noSpendDates=['2025-11-01']");
  const gaps=()=>[...app.calculateMonthReview('2025-11').quality.missingDates];
  assert.deepEqual(gaps(),['2025-11-02','2025-11-04']);
  assert.match(app.renderReviewQuality(app.calculateMonthReview('2025-11')),/收起未记录的 2 天/);
  field('fDate').value='2025-11-02';
  field('fAmt').value='';field('fNote').value='';
  app.openCalendarDay('2025-11-02');app.toggleFormNoSpend();
  assert.deepEqual(gaps(),['2025-11-04']);
  assert.equal(state.planningView,'summary');
  app.undoNoSpend();
  assert.deepEqual(gaps(),['2025-11-02','2025-11-04']);
  assert.equal(app.calculateMonthReview('2024-02').quality.missingDates.at(-1),'2024-02-29');
});

test('按月保留预算草稿，正式保存前不参与统计，失败后仍能继续输入',()=>{
  const {app,field,run,state,storage}=page();
  state.year=2025;state.month=10;
  app.setTab('planning');
  field('budgetAvailable').value='10000';
  field('budgetTotal').value='5200';
  const write=app.localStorage.setItem;
  app.localStorage.setItem=()=>{throw new Error('quota exceeded');};
  app.saveBudgetDraft();
  assert.match(run('persistentError'),/草稿保存失败/);
  assert.match(app.renderBudgetPlanning(),/value="5200"/);
  app.localStorage.setItem=write;
  field('budgetTotal').value='5100';
  app.saveBudgetDraft();
  app.shift(-1);
  assert.doesNotMatch(field('app').innerHTML,/value="5100"/);
  app.reloadLocalDrafts();app.shift(1);
  assert.match(field('app').innerHTML,/value="5100"/);
  assert.equal(app.calculateBudget('2025-11').configured,false);
  app.saveBudget();
  assert.equal(app.calculateBudget('2025-11').totalCents,510000);
  assert.deepEqual(JSON.parse(storage.get('cassie_review_drafts_v1')).budgets,{});
});

test('恢复后优先展示备份中的正式月结，原草稿需要主动找回，清空旧撤销机会',()=>{
  const {app,field,run,state,storage}=page();
  state.year=2025;state.month=10;
  storage.set('cassie_review_drafts_v1',JSON.stringify({version:1,drafts:{'2025-11':{highlight:'旧草稿',action:'买菜'}}}));
  app.reloadLocalDrafts();
  assert.match(app.renderReviewPlanning(),/旧草稿/);
  app.delRec('sample');
  run("decisions.reviews['2025-11']={highlight:'正式结论',action:null}");
  app.resetAfterRestore();app.reloadLocalDrafts();
  assert.equal(app.hasUndo(),false);
  assert.match(app.renderReviewPlanning(),/正式结论/);
  assert.doesNotMatch(app.renderReviewPlanning(),/旧草稿/);
  assert.match(app.renderReviewPlanning(),/找回导入前草稿/);
  app.recoverDraft('drafts');
  assert.match(app.renderReviewPlanning(),/旧草稿/);
  assert.equal(run("decisions.reviews['2025-11'].highlight"),'正式结论');
  assert.equal(field('undoBar').innerHTML,'');
});
