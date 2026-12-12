import assert from 'node:assert/strict';
import test from 'node:test';
import {page} from './page.mjs';

function entryPage(){
  const view=page(),{app,field}=view;
  app.todayStr=()=>'2026-07-22';
  const sheet=field('recordSheet'),query=app.document.querySelector;
  app.document.querySelector=selector=>selector==='.record-sheet'?sheet:query(selector);
  sheet.classList.toggle=(name,on)=>{if(name==='note-search-mode')sheet.search=on;};
  sheet.classList.contains=name=>name==='note-search-mode'&&sheet.search;
  field('spendingTypeChoices').querySelector=selector=>selector==='button'?field('firstChoice'):null;
  field('fNote').blur=()=>app.setRecordNoteSearchMode(false);
  for(const id of ['fAmt','fDate','spendingTypeChoices','firstChoice']){
    const element=field(id);
    element.focus=()=>{sheet.focused=id;};
    element.scrollIntoView=()=>{sheet.scrolled=id;};
  }
  return {...view,sheet,button:field('recordSaveButton')};
}

test('先写备注也能用底部按钮定位金额和属性，补齐后才保存',()=>{
  const {app,field,button,sheet,state,storage,events}=entryPage();
  button.dataset.action='save-record';
  const tap=()=>events.click({target:{closest:()=>button}});
  state.records=[];
  field('fDate').value=app.todayStr();
  field('fNote').value='午饭';
  field('fAmt').value='';
  app.openRecordForm();
  assert.equal(button.textContent,'输入金额');
  for(const value of ['','0','-1','1.235']){
    field('fAmt').value=value;
    app.setRecordNoteSearchMode(true);
    tap();
    assert.equal(sheet.search,false);
    assert.equal(sheet.focused,'fAmt');
    assert.equal(sheet.scrolled,'fAmt');
    assert.equal(button.textContent,value?'请输入正数，最多两位小数':'输入金额');
  }
  field('fAmt').value='18.01';
  app.setRecordNoteSearchMode(true);
  tap();
  assert.equal(button.textContent,'选择支出属性');
  assert.equal(sheet.search,false);
  assert.equal(sheet.focused,'firstChoice');
  assert.equal(sheet.scrolled,'spendingTypeChoices');
  app.selectSpendingType('flexible');
  assert.equal(button.textContent,'保存支出 ¥18.01');
  assert.equal(storage.has('cassie_records_v5'),false);
  tap();
  assert.equal(state.records.length,1);
  assert.equal(state.records[0].amountCents,1801);
  assert.equal(state.records[0].note,'午饭');
});

test('只填备注保留选择，沿用记账方式提示新归属并保留金额和日期',()=>{
  const {app,field,state,form,storage}=entryPage();
  Object.assign(state.records[0],{beneficiaryId:'family',spendingType:'discretionary',note:'咖啡饮料'});
  field('fAmt').value='15';
  field('fNote').value='咖';
  app.openRecordForm();
  app.selectRecordContext('son');
  app.selectSpendingType('flexible');
  assert.match(field('modals').innerHTML,/沿用上次的记账方式/);
  assert.match(field('recordNoteSuggestions').innerHTML,/只填备注/);
  app.applyNoteSuggestion('0');
  assert.equal(field('fNote').value,'咖啡饮料');
  assert.equal(form.beneficiaryId,'son');
  assert.equal(form.spendingType,'flexible');
  app.applyQuickScene('0');
  assert.equal(form.beneficiaryId,'family');
  assert.equal(form.spendingType,'discretionary');
  assert.match(field('recordSceneFeedback').textContent,/共同 · 可选消费/);
  assert.equal(field('fAmt').value,'15');
  assert.equal(form.date,app.todayStr());
  assert.equal(storage.has('cassie_records_v5'),false);
  app.selectRecordContext('son');
  assert.equal(field('recordSceneFeedback').textContent,'');
});

test('复制时按今天重新匹配专项，原账编辑保留历史归属',()=>{
  const {app,field,state,form,run}=entryPage();
  const old={id:'old',name:'北京游',status:'completed',startDate:'2025-11-01',endDate:'2025-11-05'};
  const projects=run('decisions.projects');
  projects.push(old);
  state.records[0].projectId=old.id;
  app.openRecordForm('sample');
  assert.equal(form.projectId,'old');
  field('fDate').value=app.todayStr();
  app.copyRecord('sample');
  assert.equal(form.date,app.todayStr());
  assert.equal(form.id,null);
  assert.equal(form.projectId,'');
  old.status='active';
  app.copyRecord('sample');
  assert.equal(form.projectId,'');
  projects.push({...old,id:'current',startDate:app.todayStr(),endDate:app.todayStr()});
  app.copyRecord('sample');
  assert.equal(form.projectId,'current');
  assert.equal(state.records[0].projectId,'old');
});

test('编辑时日期为空或晚于今天均先引导纠正，修正后可保存',()=>{
  const {app,field,button,sheet,storage,saved}=entryPage();
  app.openRecordForm('sample');
  assert.match(field('modals').innerHTML,/type="date" max="2026-07-22"/);
  for(const date of ['','2026-07-23']){
    field('fDate').value=date;
    app.refreshProjectForDate();
    assert.equal(button.textContent,'选择今天或更早的日期');
    app.handleRecordSave();
    assert.equal(sheet.focused,'fDate');
    assert.equal(storage.has('cassie_records_v5'),false);
  }
  field('fDate').value=app.todayStr();
  app.refreshProjectForDate();
  assert.equal(button.textContent,'保存修改 ¥100.00');
  app.handleRecordSave();
  assert.equal(saved().date,app.todayStr());
});
