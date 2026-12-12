import assert from 'node:assert/strict';
import test from 'node:test';
import {page} from './page.mjs';

const recordsKey='cassie_records_v5',settingsKey='cassie_settings_v5',plansKey='cassie_plans_v5';

function tab(shared){
  const view=page();
  view.state.records=[];
  if(shared)view.app.localStorage=shared.app.localStorage;
  view.app.syncLedgerWhenIdle();
  return view;
}

function enterExpense({app,field},amount,note,id=null){
  app.openRecordForm(id);
  app.selectSpendingType('flexible');
  field('fAmt').value=String(amount);
  field('fNote').value=note;
}

function previewEmptyBackup({run}){
  run("pendingImport=parseBackup(backupEnvelope([],defaultSettings(),defaultPlans()),'empty.json');openImportPreview()");
}

test('两页同时填写，后保存的新支出保留另一页刚新增的记录，空闲后能读到合并结果',()=>{
  const first=tab(),second=tab(first);
  enterExpense(first,11,'早餐');
  enterExpense(second,22,'午饭');
  first.app.doSave();
  second.app.syncLedgerWhenIdle();
  assert.equal(second.state.records.length,0);
  assert.equal(second.field('fNote').value,'午饭');
  second.app.doSave();
  assert.deepEqual(JSON.parse(first.storage.get(recordsKey)).records.map(record=>record.amountCents),[1100,2200]);
  assert.equal(second.state.records.length,2);
  assert.equal(second.app.ledgerIsCurrent(),true);
  first.app.clearPendingUndos();
  first.app.syncLedgerWhenIdle();
  assert.equal(first.state.records.length,2);
  assert.equal(first.state.records[1].note,'午饭');
});

test('另一页修改或删除时拒绝过期编辑，保持弹窗与未保存输入',()=>{
  const first=tab();
  enterExpense(first,11,'早餐');first.app.doSave();
  const second=tab(first),id=first.state.records[0].id;
  enterExpense(second,55,'保留本页输入',id);
  enterExpense(first,33,'其他页面修改',id);first.app.doSave();
  second.app.doSave();
  assert.equal(first.saved().amountCents,3300);
  assert.match(second.run('persistentError'),/其他页面已更新账本/);
  assert.equal(second.field('fNote').value,'保留本页输入');
  assert.match(second.field('modals').innerHTML,/修改支出/);
  first.app.delRec(id);
  second.app.doSave();
  assert.deepEqual(JSON.parse(first.storage.get(recordsKey)).records,[]);
});

test('设置、计划、导出与恢复检查写前快照，确认保护备份后仍须防止覆盖新改动',()=>{
  const first=tab(),second=tab(first);
  first.run("prefs.beneficiaries[0].name='全家'");
  assert.equal(first.app.saveSettings(),true);
  assert.equal(second.app.saveSettings(),false);
  assert.equal(JSON.parse(first.storage.get(settingsKey)).beneficiaries[0].name,'全家');
  second.app.syncLedgerWhenIdle();
  first.run("decisions.noSpendDates=['2025-01-03']");
  assert.equal(first.app.saveDecisions(),true);
  assert.equal(second.app.saveDecisions(),false);
  assert.deepEqual(JSON.parse(first.storage.get(plansKey)).noSpendDates,['2025-01-03']);
  const downloads=[];
  second.app.downloadText=(data,name)=>{downloads.push({data:JSON.parse(data),name});return true;};
  second.app.startExport();
  assert.equal(downloads.length,0);
  second.app.syncLedgerWhenIdle();
  previewEmptyBackup(second);
  second.app.applyImport('full');
  assert.match(downloads[0].name,/导入前完整备份/);
  assert.deepEqual(downloads[0].data.plans.noSpendDates,['2025-01-03']);
  enterExpense(first,11,'临时记录');first.app.doSave();
  second.app.confirmBackupSaved();
  assert.equal(first.saved().note,'临时记录');
  assert.equal(second.run('pendingImport!==null'),true);
});

test('异常账本恢复前下载原始三个 v5 键并显式确认，文件生成失败时不写入',()=>{
  const view=tab(),{app,run,storage,field}=view;
  const raw={ [settingsKey]:JSON.stringify(app.defaultSettings()),[plansKey]:JSON.stringify(app.defaultPlans()),[recordsKey]:'{"schemaVersion":5,"records":[' };
  for(const [key,value] of Object.entries(raw))storage.set(key,value);
  storage.set('cassie_records_v4','legacy');
  app.syncLedgerWhenIdle();
  assert.equal(run('storageLocked&&!upgradeRequired'),true);
  previewEmptyBackup(view);
  assert.match(field('modals').innerHTML,/原始数据/);
  app.downloadText=()=>false;
  app.applyImport('full');
  assert.equal(run('pendingImport.protected'),false);
  assert.equal(storage.get(recordsKey),raw[recordsKey]);
  const downloads=[];
  app.downloadText=(data,name)=>{downloads.push({data:JSON.parse(data),name});return true;};
  app.applyImport('full');
  assert.match(downloads[0].name,/账本原始数据/);
  assert.deepEqual(downloads[0].data.raw,raw);
  assert.match(field('modals').innerHTML,/已保存，继续恢复/);
  assert.equal(storage.get(recordsKey),raw[recordsKey]);
  app.confirmBackupSaved();
  assert.equal(run('storageLocked'),false);
  assert.equal(app.ledgerIsCurrent(),true);
  assert.deepEqual(JSON.parse(storage.get(recordsKey)).records,[]);
  assert.equal(storage.get('cassie_records_v4'),'legacy');
});

test('完整恢复中途失败时还原原始数据与写入快照，允许安全重试',()=>{
  const {app,storage,run}=tab();
  const setItem=app.localStorage.setItem;
  app.localStorage.setItem=(key,value)=>{
    if(key===plansKey)throw new Error('quota exceeded');
    setItem(key,value);
  };
  assert.equal(app.persistFullRestore([],app.defaultSettings(),app.defaultPlans()),false);
  assert.equal(storage.size,0);
  assert.match(run('persistentError'),/完整恢复失败/);
  assert.equal(app.ledgerIsCurrent(),true);
  app.localStorage.setItem=setItem;
  assert.equal(app.persistFullRestore([],app.defaultSettings(),app.defaultPlans()),true);
  assert.equal(app.ledgerIsCurrent(),true);
});

test('恢复失败回滚不覆盖后来写入的内容，旧页面无法再直接写入',()=>{
  const {app,storage,run}=tab();
  const setItem=app.localStorage.setItem;
  app.localStorage.setItem=(key,value)=>{
    if(key===plansKey){
      storage.set(recordsKey,'另一页面写入的内容');
      throw new Error('quota exceeded');
    }
    setItem(key,value);
  };
  assert.equal(app.persistFullRestore([],app.defaultSettings(),app.defaultPlans()),false);
  assert.equal(storage.get(recordsKey),'另一页面写入的内容');
  assert.equal(storage.has(settingsKey),false);
  assert.match(run('persistentError'),/回滚未完成/);
  assert.equal(app.ledgerIsCurrent(),false);
  assert.equal(app.persist([]),false);
  assert.equal(storage.get(recordsKey),'另一页面写入的内容');
});

test('另一页只追加新支出时，可撤销非末尾的删除和刚才的新增',()=>{
  const first=tab();
  for(const [amount,note] of [[11,'早餐'],[22,'午饭']]){
    enterExpense(first,amount,note);first.app.doSave();
  }
  const second=tab(first);
  first.app.delRec(first.state.records[0].id);
  second.app.syncLedgerWhenIdle();
  enterExpense(second,33,'晚饭');second.app.doSave();
  first.app.undoDelete();
  const notes=()=>JSON.parse(first.storage.get(recordsKey)).records.map(record=>record.note);
  assert.deepEqual(notes(),['早餐','午饭','晚饭']);
  second.app.clearPendingUndos();
  second.app.syncLedgerWhenIdle();
  enterExpense(first,44,'点心');first.app.doSave();
  second.app.syncLedgerWhenIdle();
  enterExpense(second,55,'牛奶');second.app.doSave();
  first.app.undoAdd();
  assert.deepEqual(notes(),['早餐','午饭','晚饭','牛奶']);
});

test('其他页面有同月预算或月结草稿时，不能直接保存覆盖，当前输入仍在',()=>{
  const first=tab(),second=tab(first);
  for(const [index,view] of [first,second].entries()){
    const {app,field,state}=view;
    state.year=2025;state.month=9;
    field('budgetTotal').value=index?'4200':'5000';
    app.saveBudgetDraft();
    field('reviewHighlight').value=index?'出行':'饮食';
    app.saveReviewDraft();
  }
  second.app.saveBudget();
  second.app.saveReview();
  assert.match(second.run('persistentError'),/当月草稿/);
  assert.equal(first.storage.has(plansKey),false);
  assert.equal(second.field('budgetTotal').value,'4200');
  assert.equal(second.field('reviewHighlight').value,'出行');
  const current=JSON.parse(first.storage.get('cassie_review_drafts_v1'));
  assert.equal(current.budgets['2025-10'].total,'5000');
  assert.equal(current.drafts['2025-10'].highlight,'饮食');
  first.app.saveBudget();first.app.saveReview();
  const plans=JSON.parse(first.storage.get(plansKey));
  assert.equal(plans.budgets['2025-10'].totalCents,500000);
  assert.equal(plans.reviews['2025-10'].highlight,'饮食');
});
