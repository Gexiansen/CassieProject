const SCHEMA_VERSION=5;
const BACKUP_VERSION=5;
const RECORDS_KEY='cassie_records_v5';
const SETTINGS_KEY='cassie_settings_v5';
const PLANS_KEY='cassie_plans_v5';
const META_KEY='cassie_backup_meta_v5';
const LEGACY_KEYS=['cassie_records_v4','cassie_settings_v4','cassie_plans_v4','cassie_backup_meta_v4','myBudgetBook_v2','myBudgetBook_v1','myBudgetBook_meta_v1','myBudgetBook_prefs_v1','myBudgetBook_decisions_v1'];
let recoveryError='',recoveryDownloaded=false,storageReadError='';

// Keep the exact values read by this page. A clock timestamp alone can be
// repeated by another tab or restored from a backup.
const LEDGER_KEYS=[RECORDS_KEY,SETTINGS_KEY,PLANS_KEY];
const ledgerSnapshot=new Map();
function readLedgerValue(key){
  const raw=localStorage.getItem(key);
  ledgerSnapshot.set(key,raw);
  return raw;
}
function writeLedgerValue(key,value,snapshot=ledgerSnapshot){
  const raw=JSON.stringify(value);
  localStorage.setItem(key,raw);
  snapshot.set(key,raw);
}
function ledgerIsCurrent(keys=LEDGER_KEYS){
  return keys.every(key=>!ledgerSnapshot.has(key)||localStorage.getItem(key)===ledgerSnapshot.get(key));
}
function reportLedgerConflict(){
  reportStorageError('其他页面已更新账本，本次操作未执行。请先复制未保存的内容，再关闭弹窗或刷新页面，核对最新数据后重试。');
  return false;
}
function requireCurrentLedger(){
  try{
    if(ledgerIsCurrent())return true;
    return reportLedgerConflict();
  }catch(error){reportStorageError('无法核对本地账本，已暂停操作：'+error.message);}
  return false;
}

function uuid(){
  if(globalThis.crypto&&typeof globalThis.crypto.randomUUID==='function')return globalThis.crypto.randomUUID();
  const bytes=new Uint8Array(16);
  if(globalThis.crypto&&typeof globalThis.crypto.getRandomValues==='function')globalThis.crypto.getRandomValues(bytes);
  else for(let i=0;i<bytes.length;i++)bytes[i]=Math.floor(Math.random()*256);
  bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const hex=[...bytes].map(b=>b.toString(16).padStart(2,'0'));
  return hex.slice(0,4).join('')+'-'+hex.slice(4,6).join('')+'-'+hex.slice(6,8).join('')+'-'+hex.slice(8,10).join('')+'-'+hex.slice(10).join('');
}
function validDate(value){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const parts=value.split('-').map(Number),date=new Date(parts[0],parts[1]-1,parts[2]);
  return date.getFullYear()===parts[0]&&date.getMonth()===parts[1]-1&&date.getDate()===parts[2];
}
function validYearMonth(value){if(!/^\d{4}-\d{2}$/.test(value))return false;const parts=value.split('-').map(Number);return parts[0]>=2000&&parts[0]<=2100&&parts[1]>=1&&parts[1]<=12;}
function validId(value){return typeof value==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(value);}
function validIso(value){return typeof value==='string'&&Number.isFinite(Date.parse(value));}
function cleanText(value,max){return typeof value==='string'?value.trim().slice(0,max):'';}
function captureReadError(label,error){storageReadError=label+'读取异常：'+error.message;recoveryError=storageReadError;}
function reportStorageError(message){if(typeof setPersistentError==='function')setPersistentError(message);else toast(message);}

function defaultSettings(){return {schemaVersion:SCHEMA_VERSION,updatedAt:'',defaultBeneficiaryId:'family',beneficiaries:defaultBeneficiaries()};}
function normalizeSettings(source){
  if(!source||typeof source!=='object'||source.schemaVersion!==SCHEMA_VERSION)throw new Error('设置版本不受支持');
  const beneficiaries=[],beneficiaryIds=new Set(),names=new Set();
  if(!Array.isArray(source.beneficiaries)||!source.beneficiaries.length)throw new Error('获益方不能为空');
  source.beneficiaries.forEach(raw=>{
    if(!raw||!validId(raw.id)||beneficiaryIds.has(raw.id))throw new Error('获益方 ID 无效或重复');
    const name=cleanText(raw.name,6);if(!name||names.has(name))throw new Error('获益方名称无效或重复');
    const kind=raw.id==='family'?'shared':'member';
    if(raw.id==='family'&&(raw.kind!=='shared'||raw.active===false))throw new Error('共同获益方不能停用');
    beneficiaries.push({id:raw.id,name,kind,active:raw.id==='family'?true:raw.active!==false});beneficiaryIds.add(raw.id);names.add(name);
  });
  if(!beneficiaryIds.has('family'))throw new Error('缺少共同获益方');
  if(beneficiaries.filter(item=>item.active).length>8)throw new Error('启用的获益方不能超过 8 个');
  const defaultBeneficiaryId=beneficiaries.some(item=>item.id===source.defaultBeneficiaryId&&item.active)?source.defaultBeneficiaryId:'family';
  return {schemaVersion:SCHEMA_VERSION,updatedAt:validIso(source.updatedAt)?new Date(source.updatedAt).toISOString():'',defaultBeneficiaryId,beneficiaries};
}
function readSettings(){
  const raw=readLedgerValue(SETTINGS_KEY);if(raw===null)return defaultSettings();
  try{return normalizeSettings(JSON.parse(raw));}catch(error){captureReadError('设置数据',error);return defaultSettings();}
}
function saveSettings(){
  if(storageLocked){toast('请先处理数据救援，再调整设置');return false;}
  if(!requireCurrentLedger())return false;
  let previousRaw=null;
  try{
    previousRaw=localStorage.getItem(SETTINGS_KEY);
    const candidate={...prefs,schemaVersion:SCHEMA_VERSION,updatedAt:new Date().toISOString()},normalized=normalizeSettings(candidate);
    writeLedgerValue(SETTINGS_KEY,normalized);
    prefs=normalized;refreshDerivedSettings(prefs);return true;
  }catch(error){
    try{prefs=previousRaw===null?defaultSettings():normalizeSettings(JSON.parse(previousRaw));refreshDerivedSettings(prefs);}catch(restoreError){}
    reportStorageError('设置保存失败：'+error.message);return false;
  }
}

function defaultPlans(){return {schemaVersion:SCHEMA_VERSION,updatedAt:'',budgets:{},projects:[],currentProjectId:'',goals:[],reviews:{},noSpendDates:[]};}
function normalizePlans(source){
  if(!source||typeof source!=='object'||source.schemaVersion!==SCHEMA_VERSION)throw new Error('规划版本不受支持');
  const plans=defaultPlans();plans.updatedAt=validIso(source.updatedAt)?new Date(source.updatedAt).toISOString():'';
  const budgets=source.budgets&&typeof source.budgets==='object'?source.budgets:{};
  Object.entries(budgets).forEach(([month,raw])=>{
    if(!validYearMonth(month)||!raw||typeof raw!=='object')throw new Error('月度预算无效');
    const totalCents=raw.totalCents===null||raw.totalCents===undefined?null:raw.totalCents,availableCents=raw.availableCents===null||raw.availableCents===undefined?null:raw.availableCents;
    if(totalCents!==null&&(!Number.isSafeInteger(totalCents)||totalCents<=0))throw new Error('日常预算金额无效');
    if(availableCents!==null&&(!Number.isSafeInteger(availableCents)||availableCents<=0))throw new Error('可支配金额无效');
    if(totalCents!==null||availableCents!==null)plans.budgets[month]={totalCents,availableCents,updatedAt:validIso(raw.updatedAt)?new Date(raw.updatedAt).toISOString():''};
  });
  const projectIds=new Set();
  (Array.isArray(source.projects)?source.projects:[]).forEach(raw=>{
    if(!raw||!validId(raw.id)||projectIds.has(raw.id)||!PROJECT_TYPES[raw.type]||!PROJECT_STATUSES[raw.status]||!validDate(String(raw.startDate||''))||!validDate(String(raw.endDate||''))||raw.startDate>raw.endDate)throw new Error('专项数据无效');
    const name=cleanText(raw.name,20),budgetCents=raw.budgetCents;if(!name||!Number.isSafeInteger(budgetCents)||budgetCents<0)throw new Error('专项名称或预算无效');
    const people=raw.type==='travel'&&Number.isInteger(raw.people)&&raw.people>=1&&raw.people<=20?raw.people:null;
    if(raw.type==='travel'&&people===null)throw new Error('旅行人数无效');
    plans.projects.push({id:raw.id,name,type:raw.type,budgetCents,startDate:raw.startDate,endDate:raw.endDate,people,status:raw.status,createdAt:validIso(raw.createdAt)?new Date(raw.createdAt).toISOString():'',updatedAt:validIso(raw.updatedAt)?new Date(raw.updatedAt).toISOString():''});projectIds.add(raw.id);
  });
  if(validId(source.currentProjectId)&&plans.projects.some(item=>item.id===source.currentProjectId&&item.status==='active'))plans.currentProjectId=source.currentProjectId;
  const goalIds=new Set();
  (Array.isArray(source.goals)?source.goals:[]).forEach(raw=>{
    if(!raw||!validId(raw.id)||goalIds.has(raw.id)||!GOAL_TYPES[raw.type]||!GOAL_STATUSES[raw.status]||!Number.isSafeInteger(raw.targetCents)||raw.targetCents<=0||!validDate(String(raw.targetDate||'')))throw new Error('目标数据无效');
    const name=cleanText(raw.name,20);if(!name)throw new Error('目标名称无效');
    const contributionIds=new Set(),contributions=[];
    (Array.isArray(raw.contributions)?raw.contributions:[]).forEach(item=>{
      if(!item||!validId(item.id)||contributionIds.has(item.id)||!validDate(String(item.date||''))||!Number.isSafeInteger(item.amountCents)||item.amountCents<=0)throw new Error('目标投入无效');
      contributions.push({id:item.id,date:item.date,amountCents:item.amountCents,note:cleanText(item.note,20),createdAt:validIso(item.createdAt)?new Date(item.createdAt).toISOString():''});contributionIds.add(item.id);
    });
    plans.goals.push({id:raw.id,name,type:raw.type,targetCents:raw.targetCents,targetDate:raw.targetDate,status:raw.status,contributions,createdAt:validIso(raw.createdAt)?new Date(raw.createdAt).toISOString():'',updatedAt:validIso(raw.updatedAt)?new Date(raw.updatedAt).toISOString():''});goalIds.add(raw.id);
  });
  const reviews=source.reviews&&typeof source.reviews==='object'?source.reviews:{};
  Object.entries(reviews).forEach(([month,raw])=>{
    if(!validYearMonth(month)||!raw||typeof raw!=='object')throw new Error('月结数据无效');
    let action=null;
    if(raw.action!==null&&raw.action!==undefined){
      const item=raw.action;if(!item||!validId(item.id)||!cleanText(item.text,40))throw new Error('月结行动无效');
      action={id:item.id,text:cleanText(item.text,40),done:item.done===true,createdAt:validIso(item.createdAt)?new Date(item.createdAt).toISOString():'',completedAt:item.done===true&&validIso(item.completedAt)?new Date(item.completedAt).toISOString():''};
    }
    const highlight=cleanText(raw.highlight,120);if(highlight||action)plans.reviews[month]={highlight,action,updatedAt:validIso(raw.updatedAt)?new Date(raw.updatedAt).toISOString():''};
  });
  const noSpendDates=new Set();
  (Array.isArray(source.noSpendDates)?source.noSpendDates:[]).forEach(value=>{if(!validDate(String(value||'')))throw new Error('无支出日期无效');noSpendDates.add(String(value));});
  plans.noSpendDates=[...noSpendDates].sort();
  return plans;
}
function readPlans(){
  const raw=readLedgerValue(PLANS_KEY);if(raw===null)return defaultPlans();
  try{return normalizePlans(JSON.parse(raw));}catch(error){captureReadError('规划数据',error);return defaultPlans();}
}
function saveDecisions(){
  if(storageLocked){toast('请先处理数据救援，再调整规划');return false;}
  if(!requireCurrentLedger())return false;
  let previousRaw=null;
  try{
    previousRaw=localStorage.getItem(PLANS_KEY);
    const candidate={...decisions,schemaVersion:SCHEMA_VERSION,updatedAt:new Date().toISOString()},normalized=normalizePlans(candidate);
    writeLedgerValue(PLANS_KEY,normalized);
    decisions=normalized;return true;
  }catch(error){
    try{decisions=previousRaw===null?defaultPlans():normalizePlans(JSON.parse(previousRaw));}catch(restoreError){}
    reportStorageError('规划数据保存失败：'+error.message);return false;
  }
}

function normalizeRecord(raw,settings=prefs,plans=decisions){
  if(!raw||typeof raw!=='object')throw new Error('记录不是对象');
  if(!validId(raw.id))throw new Error('记录 ID 无效');
  const date=String(raw.date||'');if(!validDate(date))throw new Error('日期无效');
  if(!Number.isSafeInteger(raw.amountCents)||raw.amountCents<=0)throw new Error('金额无效');
  if(!SPENDING_TYPES[raw.spendingType])throw new Error('支出属性无效');
  if(!settings.beneficiaries.some(item=>item.id===raw.beneficiaryId))throw new Error('获益方引用无效');
  const projectId=raw.projectId||'';if(projectId&&!plans.projects.some(item=>item.id===projectId))throw new Error('专项引用无效');
  const createdAt=validIso(raw.createdAt)?new Date(raw.createdAt).toISOString():'';if(!createdAt)throw new Error('创建时间无效');
  const updatedAt=validIso(raw.updatedAt)?new Date(raw.updatedAt).toISOString():'';if(!updatedAt)throw new Error('更新时间无效');
  return {id:raw.id,date,amountCents:raw.amountCents,spendingType:raw.spendingType,beneficiaryId:raw.beneficiaryId,projectId,note:cleanText(String(raw.note||'').replace(/\s+/g,' '),40),createdAt,updatedAt};
}
function normalizeRecords(input,settings=prefs,plans=decisions){
  if(!Array.isArray(input))throw new Error('账本记录不是数组');
  const records=[],errors=[],ids=new Set();
  input.forEach((raw,index)=>{try{const record=normalizeRecord(raw,settings,plans);if(ids.has(record.id))throw new Error('记录 ID 重复');ids.add(record.id);records.push(record);}catch(error){errors.push('第 '+(index+1)+' 条：'+error.message);}});
  return {records,errors};
}
function recordsEnvelope(records){return {schemaVersion:SCHEMA_VERSION,updatedAt:new Date().toISOString(),records};}
function hasLegacyData(){return LEGACY_KEYS.some(key=>localStorage.getItem(key)!==null);}
function readStoredData(settings=prefs,plans=decisions){
  const raw=readLedgerValue(RECORDS_KEY);
  if(raw===null)return {records:[],notice:storageReadError,locked:!!storageReadError,needsUpgrade:!storageReadError&&!ledgerSnapshot.get(SETTINGS_KEY)&&!ledgerSnapshot.get(PLANS_KEY)&&hasLegacyData()};
  try{
    const parsed=JSON.parse(raw);if(!parsed||parsed.schemaVersion!==SCHEMA_VERSION)throw new Error('账目版本不受支持');
    const result=normalizeRecords(parsed.records,settings,plans);
    if(result.errors.length){captureReadError('账目数据',new Error(result.errors[0]));return {records:result.records,notice:'发现异常记录，保存功能已暂停',locked:true,needsUpgrade:false};}
    return {records:result.records,notice:storageReadError,locked:!!storageReadError,needsUpgrade:false};
  }catch(error){captureReadError('账目数据',error);return {records:[],notice:'账本数据读取异常，原始内容已保留',locked:true,needsUpgrade:false};}
}
// A verified, unchanged prefix lets us keep remote appends when adding a
// record or undoing our own change. Stale edits and deletions still stop.
function mergeConcurrentAppend(next,raw,undo){
  const base=state.records;
  if(!raw||(!undo&&(next.length!==base.length+1||!base.every((item,i)=>item===next[i]))))return null;
  const stored=JSON.parse(raw);
  if(stored?.schemaVersion!==SCHEMA_VERSION||!Array.isArray(stored.records)||stored.records.length<=base.length)return null;
  const {records,errors}=normalizeRecords(stored.records);
  if(errors.length||!base.every((item,i)=>Object.keys(records[i]).every(key=>item[key]===records[i][key])))return null;
  if(undo){
    const ids=new Set(next.map(record=>record.id)),remote=records.slice(base.length);
    return remote.some(record=>ids.has(record.id))?null:[...next,...remote];
  }
  const addition=next[base.length];
  if(records.some(item=>item.id===addition.id))return null;
  return [...records,addition];
}
function persist(records,{undo=false}={}){
  if(storageLocked){toast('请先处理数据救援，再继续记账');return false;}
  try{
    const raw=localStorage.getItem(RECORDS_KEY);
    let next=records;
    if(ledgerSnapshot.has(RECORDS_KEY)&&raw!==ledgerSnapshot.get(RECORDS_KEY)){
      next=mergeConcurrentAppend(records,raw,undo);
      if(!next)return reportLedgerConflict();
    }
    if(!ledgerIsCurrent([SETTINGS_KEY,PLANS_KEY])||localStorage.getItem(RECORDS_KEY)!==raw)return reportLedgerConflict();
    writeLedgerValue(RECORDS_KEY,recordsEnvelope(next));
    if(next!==records){
      records.length=0;
      for(const item of next)records.push(item);
    }
    return true;
  }catch(error){reportStorageError('保存失败：'+error.message);return false;}
}
function persistFullRestore(records,settings,plans,force=false){
  if(storageLocked&&!force){toast('请先处理数据救援，再继续记账');return false;}
  if(!requireCurrentLedger())return false;
  const writes=[[RECORDS_KEY,recordsEnvelope(records)],[SETTINGS_KEY,settings],[PLANS_KEY,plans]];
  const previous=new Map(),written=new Map();
  try{
    for(const [key,value] of writes){
      const before=localStorage.getItem(key);
      if(ledgerSnapshot.has(key)&&ledgerSnapshot.get(key)!==before)throw new Error('其他页面已更新账本，请刷新核对');
      writeLedgerValue(key,value,written);
      previous.set(key,before);
    }
    for(const [key,raw] of written)ledgerSnapshot.set(key,raw);
    return true;
  }catch(error){
    let restored=true;
    for(const [key,value] of previous){
      try{
        if(localStorage.getItem(key)!==written.get(key)){restored=false;continue;}
        if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);
      }catch(rollbackError){restored=false;}
    }
    if(!restored){reportStorageError('完整恢复失败，且本地回滚未完成，请保留恢复前备份并刷新核对');return false;}
    reportStorageError('完整恢复失败：'+error.message);return false;
  }
}
function readBackupMeta(){try{const raw=localStorage.getItem(META_KEY);return raw?JSON.parse(raw):{};}catch(error){return {};}}
function backupEnvelope(records,settings,plans){return {appName:'CassieProject',backupVersion:BACKUP_VERSION,schemaVersion:SCHEMA_VERSION,exportedAt:new Date().toISOString(),summary:{recordCount:records.length,expenseCents:records.reduce((sum,item)=>sum+item.amountCents,0)},records:recordsEnvelope(records),settings,plans};}
function hasCustomSettings(settings=prefs){const comparable={...settings,updatedAt:''};return JSON.stringify(comparable)!==JSON.stringify(defaultSettings());}
function hasDecisionData(planData=decisions){return Object.keys(planData.budgets).length>0||planData.goals.length>0||Object.keys(planData.reviews).length>0||planData.projects.length>0||planData.noSpendDates.length>0;}
function backupStatus(){
  const hasSettings=hasCustomSettings(),hasPlans=hasDecisionData();
  if(!state.records.length&&!hasSettings&&!hasPlans)return {warn:false,text:'数据只保存在当前浏览器。开始记账后请定期导出 JSON 备份。'};
  if(!backupMeta.lastBackupAt)return {warn:true,text:'当前有 '+state.records.length+' 笔记录'+(hasSettings||hasPlans?'和配置数据':'')+'尚未备份，建议现在导出。'};
  const days=Math.max(0,Math.floor((Date.now()-Date.parse(backupMeta.lastBackupAt))/86400000));
  const added=Math.max(0,state.records.length-(backupMeta.recordCount||0)),settingsChanged=!!prefs.updatedAt&&prefs.updatedAt!==backupMeta.settingsUpdatedAt,plansChanged=!!decisions.updatedAt&&decisions.updatedAt!==backupMeta.plansUpdatedAt,warn=days>=14||added>=30||settingsChanged||plansChanged;
  const date=new Date(backupMeta.lastBackupAt).toLocaleDateString('zh-CN');
  return {warn,text:'上次完整备份：'+date+(added?'，之后新增 '+added+' 笔':'')+(settingsChanged?'，家庭成员设置有变更':'')+(plansChanged?'，规划数据有变更':'')+(warn?'，建议重新导出。':'。')};
}
