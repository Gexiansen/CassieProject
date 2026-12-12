/* ============ 状态 ============ */
let prefs=readSettings();
refreshDerivedSettings(prefs);
let decisions=readPlans();
const loaded=readStoredData(prefs,decisions);
let upgradeRequired=loaded.needsUpgrade;
let storageLocked=loaded.locked||upgradeRequired;
let backupMeta=readBackupMeta();
const now=new Date();
function defaultFilters(){return {keyword:'',range:'all',start:'',end:''};}
let state={records:loaded.records,view:'month',tab:'home',filtersExpanded:false,collapsed:{},year:now.getFullYear(),month:now.getMonth(),calendarExpanded:!!window.matchMedia?.('(min-width: 900px)').matches,calendarAnchor:todayStr(),
  openYears:{[now.getFullYear()]:true},
  openMonths:{[now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')]:true},filters:defaultFilters(),planningView:'budget'};
const REVIEW_DRAFTS_KEY='cassie_review_drafts_v1';
// Keep the original v1 month map for reviews. Budget drafts are local too.
function readDrafts(){
  const parsed=JSON.parse(localStorage.getItem(REVIEW_DRAFTS_KEY)||'null');
  const result={version:1,drafts:{},budgets:{}};
  if(!parsed)return result;
  if(parsed.version!==1)throw new Error('草稿版本不受支持');
  for(const kind of ['drafts','budgets']){
    const fields=kind==='drafts'?['highlight','action']:['available','total'];
    for(const [month,draft] of Object.entries(parsed[kind]||{})){
      if(!validYearMonth(month)||!fields.every(field=>typeof draft?.[field]==='string'))throw new Error('草稿内容无效');
      result[kind][month]=draft;
    }
  }
  return result;
}
let drafts={version:1,drafts:{},budgets:{}},persistentError='';
const draftSnapshot={drafts:{},budgets:{}};
function reloadLocalDrafts(){
  try{
    drafts=readDrafts();
    for(const kind of ['drafts','budgets'])draftSnapshot[kind]={...drafts[kind]};
  }catch(error){persistentError='本地草稿读取失败：'+error.message;return false;}
  return true;
}
reloadLocalDrafts();
function resetAfterRestore(){
  clearPendingUndos();
  state.filters=defaultFilters();state.filtersExpanded=false;state.collapsed={};state.reviewGaps='';
  persistentError='';
  if(!reloadLocalDrafts())return;
  let changed=false;
  for(const kind of ['drafts','budgets']){
    for(const [key,draft] of Object.entries(drafts[kind])){drafts[kind][key]={...draft,detached:true};changed=true;}
  }
  if(changed){
    try{localStorage.setItem(REVIEW_DRAFTS_KEY,JSON.stringify(drafts));reloadLocalDrafts();}
    catch(error){persistentError='已恢复账本，但旧草稿未能隔离，请核对后再保存：'+error.message;}
  }
}
function persistentNoticeMarkup(){return persistentError?`<div class="persistent-notice" data-persistent-notice role="alert"><span>${esc(persistentError)}</span><button data-action="dismiss-persistent-notice" aria-label="关闭错误提示">关闭</button></div>`:'';}
function refreshPersistentNotice(){const markup=persistentNoticeMarkup();document.querySelectorAll('[data-persistent-notice]').forEach(node=>{if(markup)node.outerHTML=markup;else node.remove();});}
function setPersistentError(message){
  persistentError=String(message||'操作失败');
  refreshPersistentNotice();
  // Reporting a failed write must not recreate the field the user is typing in.
  const dialog=document.querySelector('#modals [role="dialog"]');
  const body=dialog?.querySelector('.record-save-foot')||dialog?.querySelector('.sheet-body');
  if(body&&!body.querySelector('[data-persistent-notice]'))body.insertAdjacentHTML('afterbegin',persistentNoticeMarkup());
  if(!document.querySelector('#app [data-persistent-notice]'))document.querySelector('#app main')?.insertAdjacentHTML('afterbegin',persistentNoticeMarkup());
}
function clearPersistentError(){persistentError='';refreshPersistentNotice();}
function checkedDrafts(kind,key){
  try{
    const current=readDrafts();
    if(!ledgerIsCurrent([PLANS_KEY])||JSON.stringify(current[kind][key])!==JSON.stringify(draftSnapshot[kind][key])){
      setPersistentError('其他页面修改了计划或当月草稿，本次未保存。请先复制当前输入，再刷新页面核对。');
      return null;
    }
    return current;
  }catch(error){setPersistentError('无法核对本地草稿：'+error.message);return null;}
}
function writeDraft(kind,key,value){
  if(value)drafts[kind][key]=value;else delete drafts[kind][key];
  const current=checkedDrafts(kind,key);if(!current)return false;
  try{
    if(value)current[kind][key]=value;else delete current[kind][key];
    localStorage.setItem(REVIEW_DRAFTS_KEY,JSON.stringify(current));
    if(value)draftSnapshot[kind][key]=value;else delete draftSnapshot[kind][key];
    return true;
  }catch(error){
    setPersistentError('本地草稿保存失败：'+error.message);
    return false;
  }
}
function draftStatus(kind,key){
  const draft=drafts[kind][key];
  if(draft?.detached)return `<button class="text-btn" data-action="recover-draft" data-value="${kind}">找回导入前草稿</button>`;
  return draft?'草稿 · 尚未正式保存':'';
}
function recoverDraft(kind){
  const key=monthKey(),draft=drafts[kind]?.[key];
  if(!draft?.detached)return;
  const value={...draft};delete value.detached;
  writeDraft(kind,key,value);render();
}
function budgetValues(budget){
  return {available:budget?.availableCents?(budget.availableCents/100).toFixed(2):'',total:budget?.totalCents?(budget.totalCents/100).toFixed(2):''};
}
function saveBudgetDraft(){
  const key=monthKey(),saved=budgetValues(decisions.budgets[key]);
  const draft={available:document.getElementById('budgetAvailable').value,total:document.getElementById('budgetTotal').value};
  writeDraft('budgets',key,draft.available===saved.available&&draft.total===saved.total?null:draft);
  document.getElementById('budgetDraftStatus').innerHTML=draftStatus('budgets',key);
}
function saveReviewDraft(){
  const highlight=document.getElementById('reviewHighlight'),action=document.getElementById('reviewAction');if(!highlight||!action)return;
  const key=monthKey(),saved=decisions.reviews[key]||{highlight:'',action:null},draft={highlight:highlight.value.slice(0,120),action:action.value.slice(0,40)};
  writeDraft('drafts',key,draft.highlight===(saved.highlight||'')&&draft.action===(saved.action?saved.action.text:'')?null:draft);
  document.getElementById('reviewDraftStatus').innerHTML=draftStatus('drafts',key)||(saved.updatedAt?'已保存':'');
}

/* ============ 计算辅助 ============ */
function inPeriod(r){const[y,m]=r.date.split('-').map(Number);return state.view==='year'?y===state.year:y===state.year&&m-1===state.month;}
function periodRecs(){const today=todayStr();return state.records.filter(record=>record.date<=today&&inPeriod(record));}
function sumType(recs){return recs.reduce((s,r)=>s+r.amountCents,0);}
function previousComparable(type,records=state.records,year=state.year,month=state.month,view=state.view,baseDate=todayStr()){
  const[baseYear,baseMonth,baseDay]=baseDate.split('-').map(Number);
  if(view==='year'){
    const previousYear=year-1,isCurrent=year===baseYear,cutoff=isCurrent?`${previousYear}-${String(baseMonth).padStart(2,'0')}-${String(baseDay).padStart(2,'0')}`:`${previousYear}-12-31`;
    const amountCents=records.filter(record=>record.date.slice(0,4)===String(previousYear)&&record.date<=cutoff).reduce((sum,record)=>sum+record.amountCents,0);
    return {amountCents,label:isCurrent?'上年同期':'上年'};
  }
  const previous=new Date(year,month-1,1),previousYear=previous.getFullYear(),previousMonth=previous.getMonth()+1,isCurrent=year===baseYear&&month===baseMonth-1,lastDay=new Date(previousYear,previousMonth,0).getDate(),cutoffDay=isCurrent?Math.min(baseDay,lastDay):lastDay;
  const prefix=`${previousYear}-${String(previousMonth).padStart(2,'0')}`,cutoff=`${prefix}-${String(cutoffDay).padStart(2,'0')}`;
  const amountCents=records.filter(record=>record.date.startsWith(prefix)&&record.date<=cutoff&&record.date<=baseDate).reduce((sum,record)=>sum+record.amountCents,0);
  return {amountCents,label:isCurrent?'上月同期':'上月'};
}
function filterDateBounds(range,today){
  const[y,m]=today.split('-').map(Number),lastDay=(year,month)=>String(new Date(year,month,0).getDate()).padStart(2,'0');
  if(range==='month')return [`${y}-${String(m).padStart(2,'0')}-01`,`${y}-${String(m).padStart(2,'0')}-${lastDay(y,m)}`];
  if(range==='lastMonth'){const d=new Date(y,m-2,1),ly=d.getFullYear(),lm=d.getMonth()+1;return[`${ly}-${String(lm).padStart(2,'0')}-01`,`${ly}-${String(lm).padStart(2,'0')}-${lastDay(ly,lm)}`];}
  if(range==='year')return[`${y}-01-01`,`${y}-12-31`];
  return ['', ''];
}
function hasActiveFilters(filters=state.filters){return Object.entries(filters).some(([key,value])=>key==='range'?value!=='all':value!=='');}
function filterRecords(records,filters,today=todayStr()){
  const keyword=filters.keyword.toLocaleLowerCase('zh-CN'),bounds=filterDateBounds(filters.range,today);
  const start=filters.range==='custom'?filters.start:bounds[0],end=filters.range==='custom'?filters.end:bounds[1];
  return records.filter(record=>{
    const spendingType=getSpendingType(record.spendingType),project=projectForId(record.projectId),beneficiary=BENEFICIARIES[record.beneficiaryId]||'',haystack=`${record.note} ${project?project.name:''} ${beneficiary} ${spendingType?spendingType.name:''}`.toLocaleLowerCase('zh-CN');
    if(keyword&&!haystack.includes(keyword))return false;
    if(start&&record.date<start||end&&record.date>end)return false;
    return true;
  });
}
function monthKey(year=state.year,month=state.month){return `${year}-${String(month+1).padStart(2,'0')}`;}
function previousMonthKey(value){const[y,m]=value.split('-').map(Number),date=new Date(y,m-2,1);return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}`;}
function projectForId(id,decisionData=decisions){return id?decisionData.projects.find(project=>project.id===id)||null:null;}
function projectAppliesOn(project,date){return !!(project&&project.status==='active'&&validDate(date)&&project.startDate<=date&&date<=project.endDate);}
function autoProjectForDate(date,decisionData=decisions){const result=resolveAutoProject(decisionData.projects,decisionData.currentProjectId,date);return result.projectId?projectForId(result.projectId,decisionData):null;}
function calculateProject(project,records=state.records){
  return calculateProjectMetrics(project,records);
}
function projectBudgetForMonth(value,decisionData=decisions){return decisionData.projects.filter(project=>project.status!=='archived'&&project.startDate.slice(0,7)===value).reduce((sum,project)=>sum+project.budgetCents,0);}
function calculateBudget(value,records=state.records,decisionData=decisions){
  const budget=decisionData.budgets[value]||null;let spentCents=0;
  const today=todayStr();
  records.forEach(record=>{if(record.date<=today&&record.date.slice(0,7)===value&&isOrdinarySpending(record))spentCents+=record.amountCents;});
  return {configured:!!(budget&&budget.totalCents!==null),budget,totalCents:budget?budget.totalCents:null,spentCents,remainingCents:budget&&budget.totalCents!==null?budget.totalCents-spentCents:null,percent:budget&&budget.totalCents?spentCents/budget.totalCents*100:null};
}
function budgetLevel(percent){return percent===null?'':percent>=100?'over':percent>=80?'warn':'';}
function monthsUntil(targetDate,baseDate=todayStr()){
  const[by,bm]=baseDate.slice(0,7).split('-').map(Number),[ty,tm]=targetDate.slice(0,7).split('-').map(Number);
  return Math.max(1,(ty-by)*12+tm-bm+1);
}
function calculateGoal(goal,baseDate=todayStr()){
  const savedCents=goal.contributions.reduce((sum,item)=>sum+item.amountCents,0),remainingCents=Math.max(0,goal.targetCents-savedCents);
  const percent=goal.targetCents?savedCents/goal.targetCents*100:0,months=monthsUntil(goal.targetDate,baseDate);
  return {savedCents,remainingCents,percent,recommendedCents:remainingCents?Math.ceil(remainingCents/months):0,months};
}
function calculateMonthReview(value,records=state.records,decisionData=decisions){
  const today=todayStr(),monthRecords=records.filter(record=>record.date.slice(0,7)===value&&record.date<=today),expenseCents=sumType(monthRecords),budget=decisionData.budgets[value]||null,availableCents=budget&&budget.availableCents!==null&&budget.availableCents!==undefined?budget.availableCents:null;
  let goalContributionCents=0,goalContributionCount=0;
  decisionData.goals.forEach(goal=>goal.contributions.forEach(item=>{if(item.date.slice(0,7)===value){goalContributionCents+=item.amountCents;goalContributionCount++;}}));
  const followReview=decisionData.reviews[previousMonthKey(value)]||null,followActions=followReview&&followReview.action?[followReview.action]:[];
  return {availableCents,availableSource:budget&&budget.availableCents?'plan':'none',expenseCents,balanceCents:availableCents===null?null:availableCents-expenseCents-goalContributionCents,budget:calculateBudget(value,records,decisionData),goalContributionCents,goalContributionCount,followActions,quality:monthRecordQuality(value,records,decisionData.noSpendDates||[],todayStr()),pace:monthProgress(value,todayStr())};
}
function reviewObservations(metrics,decisionData=decisions){
  const items=[];
  if(metrics.availableCents===null)items.push({warn:true,text:'本月没有设置可支配金额，暂时无法判断实际结余。'});
  else if(metrics.balanceCents<0)items.push({warn:true,text:`扣除支出和目标投入后，本月超出可支配金额 ¥${fmt(Math.abs(metrics.balanceCents))}。`});
  else items.push({warn:false,text:`扣除支出和目标投入后，本月剩余 ¥${fmt(metrics.balanceCents)}，占可支配金额的 ${(metrics.balanceCents/metrics.availableCents*100).toFixed(1)}%。`});
  if(!metrics.budget.configured)items.push({warn:true,text:'本月没有预算，无法判断支出是否符合月初计划。'});
  else if(metrics.budget.percent!==null&&metrics.budget.percent>100)items.push({warn:true,text:`日常预算已超出 ¥${fmt(Math.abs(metrics.budget.remainingCents))}；本月时间已过 ${metrics.pace.elapsedPercent.toFixed(1)}%。`});
  else if(metrics.budget.percent!==null){const paceGap=metrics.budget.percent-metrics.pace.elapsedPercent;items.push({warn:metrics.budget.percent>=80||paceGap>=10,text:`日常预算已用 ${metrics.budget.percent.toFixed(1)}%，本月时间已过 ${metrics.pace.elapsedPercent.toFixed(1)}%，剩余 ¥${fmt(Math.max(0,metrics.budget.remainingCents))}${paceGap>=10?'，支出速度偏快':''}。`});}
  if(metrics.quality.missingDays)items.push({warn:false,text:`本月已覆盖 ${metrics.quality.coveredDays}/${metrics.quality.reviewableDays} 天，仍有 ${metrics.quality.missingDays} 天没有记录或无支出确认。${metrics.quality.futureDays?`未来 ${metrics.quality.futureDays} 天不计入漏记。`:''}`});
  else if(metrics.quality.reviewableDays)items.push({warn:false,text:`本月已覆盖 ${metrics.quality.coveredDays}/${metrics.quality.reviewableDays} 天，未来 ${metrics.quality.futureDays} 天不计入漏记。`});
  if(metrics.quality.emptyNoteCount)items.push({warn:metrics.quality.emptyNoteCents>=10000,text:`有 ${metrics.quality.emptyNoteCount} 笔支出未填写备注，合计 ¥${fmt(metrics.quality.emptyNoteCents)}${metrics.quality.emptyNoteCents>=10000?'，建议补充以便月末复盘':''}。`});
  if(decisionData.goals.some(goal=>goal.status==='active'))items.push({warn:metrics.goalContributionCents===0,text:metrics.goalContributionCents?`本月完成 ${metrics.goalContributionCount} 次目标投入，共 ¥${fmt(metrics.goalContributionCents)}。`:'本月还没有目标投入记录。'});
  return items;
}
function calculateCashflow(records=state.records,decisionData=decisions,baseDate=todayStr()){
  const forecast=spendingForecast(records,decisionData.projects,baseDate),keys=forecast.keys,periods=forecast.periods.filter(item=>item.recordCount>0).map(item=>({key:item.key,recordCount:item.recordCount,expenseCents:item.totals.fixed+item.totals.flexible+item.totals.discretionary})),averageExpenseCents=forecast.ready?forecast.normalCents:0;
  const activeGoals=decisionData.goals.filter(goal=>goal.status==='active'),requiredGoalCents=activeGoals.reduce((sum,goal)=>sum+calculateGoal(goal,baseDate).recommendedCents,0);
  const projectBudgetCents=projectBudgetForMonth(baseDate.slice(0,7),decisionData),currentBudget=decisionData.budgets[baseDate.slice(0,7)]||null,hasDailyBudget=!!(currentBudget&&Number.isSafeInteger(currentBudget.totalCents)&&currentBudget.totalCents>0),availableCents=currentBudget&&currentBudget.availableCents!==null&&currentBudget.availableCents!==undefined?currentBudget.availableCents:null,dailyPlanCents=hasDailyBudget?currentBudget.totalCents:forecast.ready?averageExpenseCents:null,plannedExpenseCents=dailyPlanCents===null?null:dailyPlanCents+projectBudgetCents;
  const planBalanceCents=availableCents===null||plannedExpenseCents===null?null:availableCents-plannedExpenseCents-requiredGoalCents;
  return {keys,periods,sampleCount:forecast.sampleCount,availableCents,averageExpenseCents,activeGoalCount:activeGoals.length,requiredGoalCents,currentBudget,hasDailyBudget,projectBudgetCents,dailyPlanCents,plannedExpenseCents,planBalanceCents};
}
function cashflowObservations(metrics){
  const items=[];
  if(metrics.availableCents===null)items.push({warn:true,text:'请先填写本月可支配金额，才能判断计划后结余。'});
  if(metrics.dailyPlanCents===null)items.push({warn:true,text:'本月没有日常预算，历史支出也不足，暂时无法估算日常花费。'});
  else if(!metrics.hasDailyBudget&&metrics.sampleCount<3)items.push({warn:true,text:`历史支出不足 3 个完整月份，暂不使用低可信度样本估算。`});
  if(metrics.planBalanceCents!==null)items.push({warn:metrics.planBalanceCents<0,text:`按${metrics.hasDailyBudget?'本月日常预算':'最近三个月中位数'}${metrics.projectBudgetCents?'、当月专项预算':''}${metrics.activeGoalCount?'和目标建议投入':''}估算，计划后${metrics.planBalanceCents<0?'缺口':'结余'} ¥${fmt(Math.abs(metrics.planBalanceCents))}。`});
  return items;
}

/* ============ 图表(纯SVG) ============ */
function trendSummaryMarkup(trend){
  const stats=[];
  if(trend.completeMonthCount>=2&&trend.highestComplete)stats.push(`<div><span>最高完整月 · ${trend.highestComplete.month}月</span><b>¥${fmt(trend.highestComplete.amountCents)}</b></div>`);
  if(trend.latestComplete)stats.push(`<div><span>最近完整月 · ${trend.latestComplete.month}月</span><b>¥${fmt(trend.latestComplete.amountCents)}</b></div>`);
  if(trend.medianRecentCompleteCents!==null)stats.push(`<div><span>最近3个有记录的完整月</span><b>中位数 ¥${fmt(trend.medianRecentCompleteCents)}</b></div>`);
  const partial=trend.months.find(item=>item.partial),partialNote=partial?(partial.amountCents===null?`${partial.month}月截至${partial.asOfDay}日暂无记录。`:`浅色描边柱为${partial.month}月未完整数据，金额截至${partial.asOfDay}日。`):'';
  return `${stats.length?`<div class="trend-summary">${stats.join('')}</div>`:''}<p class="trend-note">“—”表示无数据，不按零支出计算。${partialNote}</p>`;
}
function trendSVG(trend){
  const values=trend.months.filter(item=>item.amountCents!==null).map(item=>item.amountCents),max=Math.max(1,...values),W=340,H=196,pL=42,pR=6,pT=12,pB=28,cw=W-pL-pR,ch=H-pT-pB,base=pT+ch,slot=cw/trend.months.length,barWidth=Math.min(20,Math.max(10,slot*.56)),Y=value=>base-value/max*ch;
  const grid=[max,Math.round(max/2),0].map(value=>{const y=Y(value);return `<line x1="${pL}" y1="${y}" x2="${W-pR}" y2="${y}" stroke="#efdee1" stroke-width="1"/><text x="${pL-5}" y="${y}" font-size="9" fill="#82636f" text-anchor="end" dominant-baseline="middle">${value?`¥${calendarAmountLabel(value)}`:'0'}</text>`;}).join('');
  const bars=trend.months.map((item,index)=>{const x=pL+slot*index+(slot-barWidth)/2,center=x+barWidth/2,label=`${item.month}月${item.amountCents===null?'无数据':`${item.partial?`截至${item.asOfDay}日`:''}支出 ${fmt(item.amountCents)} 元`}`;if(item.amountCents===null)return `<g><title>${esc(label)}</title><text x="${center}" y="${base-6}" font-size="11" fill="#b3939d" text-anchor="middle">—</text></g>`;const height=Math.max(3,base-Y(item.amountCents)),y=base-height,style=item.partial?'fill="#ffdbe2" stroke="#d64a75" stroke-width="1.5"':'fill="#e77991"';return `<rect x="${x}" y="${y}" width="${barWidth}" height="${height}" rx="4" ${style}><title>${esc(label)}</title></rect>`;}).join('');
  const labels=trend.months.map((item,index)=>`<text x="${pL+slot*index+slot/2}" y="${H-8}" font-size="9" fill="#82636f" text-anchor="middle">${item.month}月</text>`).join(''),description=`统计总支出，包含专项和专项突发。${trend.months.map(item=>`${item.month}月${item.amountCents===null?'无数据':`${item.partial?`截至${item.asOfDay}日`:''}${fmt(item.amountCents)}元`}`).join('；')}。`;
  return `<svg class="trend-chart" role="img" aria-labelledby="annualTrendTitle annualTrendDesc" viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMidYMid meet" focusable="false"><title id="annualTrendTitle">${trend.year}年总支出趋势</title><desc id="annualTrendDesc">${esc(description)}</desc>${grid}${bars}${labels}</svg>${trendSummaryMarkup(trend)}`;
}
/* ============ 渲染主界面 ============ */
const icons={
  home:'M3 10 12 3l9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM9 16h6',
  details:'M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21ZM9 8h6m-6 5h4',
  planning:'M21 12a9 9 0 1 1-9-9m4 9a4 4 0 1 1-4-4m0 4 6-6m0 0V2l-3 3v4h4l3-3Z',
  data:'M3.5 6a8.5 3.5 0 1 0 17 0 8.5 3.5 0 1 0-17 0m0 0v12c0 4.7 17 4.7 17 0V6M3.5 12c0 4.7 17 4.7 17 0',
  calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2Zm3-2v4m8-4v4M3 10h18m-13 5h1m4 0h3',
  add:'M12 5v14M5 12h14',right:'m9 6 6 6-6 6',left:'m15 6-6 6 6 6',down:'m6 9 6 6 6-6',
  wallet:'M20 8V5a1 1 0 0 0-1-1H6a3 3 0 0 0 0 6h15v10H6a3 3 0 0 1-3-3V7m18 6h-5v4h5',
  chart:'M10 3a9 9 0 1 0 11 11H10Zm4-1v8h8a9 9 0 0 0-8-8Z',
  history:'M3 11a9 9 0 1 1 2 7m-2-7V5m0 6h5m4-4v5l3 2',
  fixed:'M2 11 12 3l10 8M5 10v11h14V10m-9 11v-7h4v7',
  flexible:'M3 4h3l3 12h10l2-8H7M11 20a1 1 0 1 1-2 0 1 1 0 1 1 2 0m8 0a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  discretionary:'M5 8h14l2 13H3Zm4 2V6a3 3 0 0 1 6 0v4',
  exceptional:'m14 2-11 12h8l-1 8 11-13h-8Z',
  search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  filter:'M3 7h3m4 0h11m-18 10h10m4 0h4M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm7 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  bag:'M5 7h14q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V9q0-2 2-2Zm4 0V4h6v3m-8 0v14M17 7v14',
  trend:'M4 20V4m0 16h17M8 15l4-5 4 2 5-7m0 0h-5m5 0v5',
  export:'M12 16V3M7 8l5-5 5 5M4 13v7h16v-7',
  import:'M12 15V2m-5 8 5 5 5-5M4 15v6h16v-6',
  people:'M15 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM3 21a8 7 0 0 1 16 0M18 5q5 3 0 6m1 4q3 1 3 5',
  edit:'M4 16 17 3l4 4L8 20l-5 1Zm10-10 4 4M14 20h7',
};
function icon(name){
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
}
function renderHeader(backup){
  const nav=(id,title)=>`<button class="${state.tab===id?'on':''}" data-action="set-tab" data-value="${id}"${state.tab===id?' aria-current="page"':''}>${icon(id)}${title}</button>`;
  return `<header class="top"><div class="top-inner">
    <div class="logo"><img src="./icons/icon.svg?v=20261212-3" width="36" height="36" alt=""><h1>我的小账本</h1></div>
    <nav class="tabs" aria-label="主要导航">${nav('home','首页')}${nav('details','明细')}${nav('planning','计划')}</nav>
    <button class="data-button${backup.warn||storageLocked?' notify':''}" data-action="open-data-management" aria-label="数据与备份">${icon('data')}数据</button>
    <button class="record-fab" data-action="open-add" aria-label="记一笔">${icon('add')}记一笔</button>
  </div></header>`;
}
function render(){
  const backup=backupStatus();
  const showPlanningPeriod=state.tab==='planning'&&(state.planningView==='budget'||state.planningView==='summary');
  const current=monthKey()===todayStr().slice(0,7);
  const period=showPlanningPeriod?`<div class="compact-period"><button data-action="shift" data-value="-1" aria-label="上一月">${icon('left')}</button>
    <div class="period-label">${state.year} 年 ${state.month+1} 月</div><button data-action="shift" data-value="1" aria-label="下一月">${icon('right')}</button>
    ${current?'':'<button class="today" data-action="go-today">回本月</button>'}</div>`:'';
  const warning=storageLocked?`<button class="backup-notice locked" data-action="open-data-management"><span>${upgradeRequired?'检测到旧版账本，请先升级。':'本地数据异常，记账已暂停。'}</span>处理 ${icon('right')}</button>`:'';
  const content=state.tab==='home'?renderHome(backup,current):state.tab==='details'?renderDetails():renderPlanning(period);
  const active=document.activeElement,action=active?.dataset?.action;
  document.getElementById('app').innerHTML=`${renderHeader(backup)}<main class="page ${state.tab}"><button id="updateNotice" class="update-notice" hidden>新版已就绪 · 立即更新</button>${persistentNoticeMarkup()}${warning}${content}</main>`;
  syncUpdateUI();
  if(action&&!active.isConnected&&!active.closest('.overlay')){
    const same=[...document.querySelectorAll('#app [data-action]')].find(el=>el.dataset.action===action&&el.dataset.value===active.dataset.value);
    same?.focus({preventScroll:true});
  }
}

function renderHome(backup,current){
  const records=periodRecs(),previous=previousComparable('expense');
  const {expenseCents:total,availableCents:available,balanceCents:balance,budget}=calculateMonthReview(monthKey(),records);
  const change=records.length&&previous.amountCents>0?(total-previous.amountCents)/previous.amountCents*100:null;
  const [whole,cents]=fmt(total).split('.');
  const summary=`<section class="card-sum" aria-label="月度概览">
    <div class="summary-hero">
      <div class="month-nav"><button data-action="home-month" data-value="-1" aria-label="上一个月">${icon('left')}</button>
        <b>${state.year} 年 ${state.month+1} 月</b><button data-action="home-month" data-value="1" aria-label="下一个月">${icon('right')}</button>
        ${current?'':'<button class="back-today" data-action="go-today">回本月</button>'}</div>
      <div class="total-label">${current?'本月':'当月'}支出</div>
      <div class="total${whole.length>9?' long':whole.length>6?' medium':whole.length===6?' wide':''}"><span>¥</span>${whole}<small>.${cents}</small></div>
    </div>
    <div class="summary-metrics">
      ${balance===null?'':`<div class="balance" title="可支配金额扣除支出和目标投入后计算">${balance<0?'超出可支配':'剩余可支配'}<b>¥${fmt(Math.abs(balance))}</b></div>`}
      <div>${current?'本月':'当月'}可支配<b>${available===null?'未设置':`¥${fmt(available)}`}</b></div>
      <div class="comparison">较${previous.label}<b>${change===null?'暂无对比':`${change>0?'↑ ':change<0?'↓ ':''}${Math.abs(change).toFixed(1)}%`}</b></div>
    </div>
  </section>`;
  const notice=backup.warn&&!storageLocked?`<button class="backup-notice" data-action="open-data-management">${icon('data')}<span>${esc(backup.text)}</span>去备份 ${icon('right')}</button>`:'';
  const breakdown=spendingTypeBreakdown(records);
  return `<div class="dashboard">
    <div class="main-col">${summary}${renderBudgetCard(current,budget)}<div class="activity">${renderHomeProjectContext()}${renderRecent(records,current)}${notice}</div></div>
    <div class="side-col">${renderHomeCalendar()}${renderBreakdown(breakdown,records.length)}</div>
  </div>${state.records.length?renderOverview(records,breakdown):''}`;
}
function renderBudgetCard(current,metrics){
  const key=monthKey();
  const title=`<h3>${icon('wallet')}日常预算</h3>`;
  if(!metrics.configured)return `<section class="card budget-card unplanned"><div>${title}<p>设置${current?'本月':'当月'}预算，随时查看剩余额度</p></div>
    <button class="soft-btn" data-action="open-planning">设置预算 ${icon('right')}</button></section>`;
  const remaining=metrics.remainingCents,level=budgetLevel(metrics.percent),progress=current?monthProgress(key,todayStr()):null;
  const daysLeft=progress?progress.monthDays-progress.elapsedDays:0;
  const daily=daysLeft>0&&remaining>0?(remaining<daysLeft?0:Math.round(remaining/daysLeft)):null;
  const status=remaining<0?'已超出预算':remaining===0?'预算已用完':progress&&metrics.percent-progress.elapsedPercent>=10?'支出速度偏快':'节奏正常';
  return `<section class="card budget-card">
    <div class="section-head">${title}<button class="text-btn" data-action="open-planning">管理预算 ${icon('right')}</button></div>
    <div class="budget-head"><span>${remaining<0?'超出':'剩余'}<b class="${level}">¥${fmt(Math.abs(remaining))}</b></span>
      ${daily===null?'':`<span>明起日均可用${daily?'约 ¥'+fmt(daily):'不足 ¥0.01'}</span>`}</div>
    <div class="budget-progress"><div class="fill ${level}" style="width:${Math.min(100,metrics.percent)}%"></div></div>
    <div class="budget-caption"><span>已用 ¥${fmt(metrics.spentCents)}（${metrics.percent.toFixed(1)}%）</span><span>总额 ¥${fmt(metrics.totalCents)}</span></div>
    ${progress?`<div class="time-pace"><div class="time-progress" role="progressbar" aria-label="本月时间进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress.elapsedPercent.toFixed(1)}"><div class="fill" style="width:${progress.elapsedPercent}%"></div></div>
      <div class="budget-caption"><span>时间已过 ${progress.elapsedPercent.toFixed(0)}% · ${daysLeft?`剩余 ${daysLeft} 天`:'本月最后一天'}</span><span class="${status==='节奏正常'?'':'warn'}">${status}</span></div></div>`:''}</section>`;
}
function recordRow(record){
  const type=getSpendingType(record.spendingType),project=projectForId(record.projectId);
  const date=record.date===todayStr()?'今天':`${+record.date.slice(5,7)} 月 ${+record.date.slice(8)} 日`;
  const meta=[date,record.note&&type.name,BENEFICIARIES[record.beneficiaryId]||'未标注',project?.name].filter(Boolean).join(' · ');
  return `<button class="entry" data-action="open-record-actions" data-value="${record.id}">
    <span class="entry-icon ${record.spendingType}">${icon(record.spendingType)}</span>
    <span class="entry-label"><b>${esc(record.note||type.name)}</b><small>${esc(meta)}</small></span>
    <strong>-¥${fmt(record.amountCents)}</strong>${icon('right')}</button>`;
}
function latestFirst(a,b){return b.date.localeCompare(a.date)||b.updatedAt.localeCompare(a.updatedAt);}
function renderRecent(records,current){
  const rows=records.slice().sort(latestFirst).slice(0,5);
  const empty=`<div class="empty-start"><img src="./icons/journal.svg?v=20261212-3" alt="" width="134" height="92"><b>${current?'从第一笔支出开始':'当月还没有支出记录'}</b>
    ${current?'<p>点击「记一笔」，记下今天的花费</p>':'<button class="text-btn" data-action="go-today">回到本月</button>'}</div>`;
  return `<section class="card recent"><div class="section-head"><h3>${icon('history')}最近支出</h3>
    ${rows.length?`<button class="text-btn" data-action="month-details">查看全部 ${icon('right')}</button>`:''}</div>${rows.length?rows.map(recordRow).join(''):empty}</section>`;
}
function renderBreakdown(data,count){
  let offset=0;
  const slices=data.items.map(item=>{
    const start=offset;offset+=item.percent;
    return `var(--${item.id}) ${start}% ${offset}%`;
  });
  const chart=count?`conic-gradient(${slices.join(',')})`:'var(--line)';
  return `<section class="card structure"><h3>${icon('chart')}支出结构</h3>
    <div class="distribution"><div class="donut" style="background:${chart}"><div><b>${count}</b>笔支出</div></div>
    <div class="legend">${data.items.map(item=>`<div><i style="background:var(--${item.id})"></i>${item.name}<span>${count?item.percent.toFixed(1)+'%':'--'}</span><b>¥${fmt(item.amountCents)}</b></div>`).join('')}</div></div>
    ${count?`<div class="decision-summary"><div>基础生活支出<b>¥${fmt(data.baselineCents)}</b><span>固定必需＋弹性必需</span></div><div>可调整空间<b>¥${fmt(data.adjustableCents)}</b><span>仅计算可选消费</span></div></div>`:''}</section>`;
}

function renderBudgetPlanning(){
  const key=monthKey(),metrics=calculateBudget(key),budget=metrics.budget||{totalCents:null,availableCents:null},previous=decisions.budgets[previousMonthKey(key)],hasPlan=budget.totalCents!==null||(budget.availableCents!==null&&budget.availableCents!==undefined);
  const active=drafts.budgets[key],values=active&&!active.detached?active:budgetValues(budget);
  return `<div class="card"><h3>${icon('wallet')}制定月度计划 <span class="sub">${state.year}年${state.month+1}月</span></h3><p class="planning-note">可支配金额是当月能用于支出和目标投入的钱。</p>
    <div class="budget-form-row"><div class="name">本月可支配金额<span>用于判断计划后结余，选填</span></div><div class="money">¥<input id="budgetAvailable" type="number" inputmode="decimal" min="0.01" step="0.01" aria-label="本月可支配金额" placeholder="未设置" value="${esc(values.available)}"></div></div>
    <div class="budget-form-row"><div class="name">本月日常预算<span>不含正式专项和专项突发支出</span></div><div class="money">¥<input id="budgetTotal" type="number" inputmode="decimal" min="0.01" step="0.01" aria-label="本月日常预算" placeholder="未设置" value="${esc(values.total)}"></div></div><div id="budgetDraftStatus" class="draft-status" role="status">${draftStatus('budgets',key)}</div><div class="budget-actions">${previous&&(previous.totalCents||previous.availableCents)&&!hasPlan?`<button data-action="copy-previous-budget">复制上月计划</button>`:''}${hasPlan?`<button class="danger-outline" data-action="clear-budget">清除本月计划</button>`:''}<button class="primary" data-action="save-budget">保存月度计划</button></div></div>`;
}

function projectCardMarkup(project){
  const metrics=calculateProject(project),current=project.id===decisions.currentProjectId,level=budgetLevel(metrics.percent),budget=project.budgetCents?`<div class="budget-progress"><div class="fill ${level}" style="width:${Math.min(100,metrics.percent)}%"></div></div><div class="budget-caption"><span>已用 ¥${fmt(metrics.actualCents)}</span><span>预算 ¥${fmt(project.budgetCents)} · ${metrics.percent.toFixed(1)}%</span></div>`:`<div class="budget-caption"><span>已用 ¥${fmt(metrics.actualCents)}</span><span>未设置预算</span></div>`,stats=project.type==='travel'?`<div>记录<b>${metrics.items.length} 笔</b></div><div>人均<b>¥${fmt(metrics.perPersonCents)}</b></div><div>人均每天<b>¥${fmt(metrics.perPersonDayCents)}</b></div>`:`<div>记录<b>${metrics.items.length} 笔</b></div><div>周期<b>${metrics.days} 天</b></div><div>${project.budgetCents?'剩余':'预算'}<b>${project.budgetCents?`¥${fmt(Math.max(0,metrics.remainingCents))}`:'未设置'}</b></div>`;
  return `<div class="project-card ${current?'current':''}"><div class="goal-title"><div class="name">${esc(project.name)}${current?'<span class="project-current">当前</span>':''}<span class="meta">${project.startDate} 至 ${project.endDate} · ${PROJECT_STATUSES[project.status]}</span></div></div>${budget}<div class="project-stats">${stats}</div><div class="project-actions"><button class="primary" data-action="open-project" data-value="${project.id}">查看详情</button><button data-action="open-project-actions" data-value="${project.id}">管理</button></div></div>`;
}
function renderProjectsPlanning(){
  const projects=[...decisions.projects].filter(project=>project.status!=='archived'),active=projects.filter(project=>project.status==='active').sort((a,b)=>a.startDate.localeCompare(b.startDate)),completed=projects.filter(project=>project.status==='completed').sort((a,b)=>b.endDate.localeCompare(a.endDate));
  let h=`<div class="card"><h3>${icon('bag')}专项计划 <span class="sub">生活事件单独归集</span></h3><p class="planning-note">专项支出按固定、弹性、可选和突发属性复盘，不占用日常总预算。</p><div class="budget-actions"><button class="primary" data-action="open-project-form">＋ 新建专项</button></div></div>`;
  if(!projects.length)return h+`<div class="card"><div class="empty">还没有正式专项<br><span style="font-size:12px;font-weight:500">可以从下一次旅行、装修或节日计划开始</span></div></div>`;
  if(active.length)h+=`<div class="card"><h3>${icon('bag')}进行中的专项 <span class="sub">${active.length} 个</span></h3>${active.map(projectCardMarkup).join('')}</div>`;
  else h+=`<div class="card"><div class="empty" style="padding:14px 0">当前没有进行中的专项</div></div>`;
  if(completed.length)h+=`<details class="card analysis-card"><summary>已完成专项（${completed.length}）</summary>${completed.map(projectCardMarkup).join('')}</details>`;
  return h;
}

function goalCardMarkup(goal){
  const type=GOAL_TYPES[goal.type],metrics=calculateGoal(goal),level=metrics.percent>=100?'completed':goal.status,advice=goal.status==='completed'?'目标已完成，历史投入仍会保留。':goal.status==='paused'?'目标已暂停。':metrics.remainingCents===0?'目标金额已经达成，可以标记完成。':`距离目标月还有 ${metrics.months} 个月，建议每月投入 ¥${fmt(metrics.recommendedCents)}。`;
  return `<div class="goal-card"><div class="goal-title"><div class="name">${esc(goal.name)}<span class="meta">${type.name} · 目标日期 ${goal.targetDate}</span></div><span class="goal-status ${level}">${GOAL_STATUSES[goal.status]}</span></div><div class="goal-money"><span>已投入<b>¥${fmt(metrics.savedCents)}</b></span><span style="text-align:right">目标 ¥${fmt(goal.targetCents)}<br>还差 ¥${fmt(metrics.remainingCents)}</span></div><div class="budget-progress"><div class="fill ${metrics.percent>=100?'':'warn'}" style="width:${Math.min(100,metrics.percent)}%"></div></div><div class="budget-caption"><span>${goal.contributions.length} 次确认</span><span>${Math.min(999,metrics.percent).toFixed(1)}%</span></div><div class="goal-advice">${advice}</div><div class="goal-actions">${goal.status==='active'?`<button class="primary" data-action="open-contribution" data-value="${goal.id}">记录投入</button>`:''}<button data-action="open-goal-actions" data-value="${goal.id}">管理</button></div></div>`;
}
function renderGoalsPlanning(){
  const goals=[...decisions.goals],active=goals.filter(goal=>goal.status==='active').sort((a,b)=>a.targetDate.localeCompare(b.targetDate)),paused=goals.filter(goal=>goal.status==='paused').sort((a,b)=>a.targetDate.localeCompare(b.targetDate)),completed=goals.filter(goal=>goal.status==='completed').sort((a,b)=>b.targetDate.localeCompare(a.targetDate)),saved=goals.reduce((sum,goal)=>sum+calculateGoal(goal).savedCents,0),target=goals.reduce((sum,goal)=>sum+goal.targetCents,0);
  let h=`<div class="card"><h3>${icon('planning')}财务目标 <span class="sub">为未来留出资金</span></h3><div class="goal-summary"><div>进行中<b>${active.length} 个</b></div><div>累计投入<b>¥${fmt(saved)}</b></div><div>目标合计<b>¥${fmt(target)}</b></div></div><p class="planning-note">目标用于攒钱，实际发生旅行、装修等支出时请建立专项。目标投入不计入日常支出预算。</p><div class="budget-actions"><button class="primary" data-action="open-goal-form">＋ 新建财务目标</button></div></div>`;
  if(!goals.length)return h+`<div class="card"><div class="empty">还没有财务目标<br><span style="font-size:12px;font-weight:500">可以先从应急储备开始</span></div></div>`;
  if(active.length)h+=`<div class="card"><h3>${icon('planning')}进行中的目标 <span class="sub">${active.length} 个</span></h3>${active.map(goalCardMarkup).join('')}</div>`;
  if(paused.length)h+=`<details class="card analysis-card"><summary>已暂停目标（${paused.length}）</summary>${paused.map(goalCardMarkup).join('')}</details>`;
  if(completed.length)h+=`<details class="card analysis-card"><summary>已完成目标（${completed.length}）</summary>${completed.map(goalCardMarkup).join('')}</details>`;
  return h;
}

function reviewGapMarkup(quality){
  const key=monthKey(),open=state.reviewGaps===key;
  if(!quality.missingDays)return open?'<p class="review-complete" role="status">已核对所有日期</p>':'';
  const days=quality.missingDates.map(date=>{
    const day=dateFromString(date),label=day.toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'});
    return `<button data-action="open-calendar-day" data-value="${date}" aria-label="补记 ${label}">${day.getDate()} 日 <small>周${'日一二三四五六'[day.getDay()]}</small></button>`;
  }).join('');
  return `<div class="review-gaps"><button class="soft-btn" data-action="toggle-gaps" aria-expanded="${open}" aria-controls="gapDates">${open?'收起':'查看'}未记录的 ${quality.missingDays} 天 ${icon('down')}</button>
    <div id="gapDates"${open?'':' hidden'}><p class="planning-note">选择日期补记一笔，或确认当天无支出。</p><div class="gap-days">${days}</div></div></div>`;
}
function renderReviewQuality(metrics){
  const quality=metrics.quality,drivers=quality.topDrivers;
  const rows=drivers.length?drivers.map(item=>`<div class="bar-item"><div class="row"><span class="l">${esc(item.label)}<span class="cat"> · ${item.count}笔 · ${item.percent.toFixed(1)}％</span></span><span class="r">¥${fmt(item.amountCents)}</span></div><div class="track" aria-hidden="true"><div class="fill" style="width:${Math.min(100,item.percent)}%;background:#e77991"></div></div></div>`).join(''):'<div class="empty" style="padding:10px 0">还没有可分析的支出</div>';
  return `<div class="card"><h3>${icon('search')}本月支出线索 <span class="sub">按备注归并</span></h3><div class="review-summary review-quality-summary"><div>记录覆盖<b>${quality.coveredDays}/${quality.reviewableDays}天</b><small>${quality.spendDays}天支出 · ${quality.confirmedNoSpendDays}天确认无支出${quality.futureDays?` · 未来${quality.futureDays}天不计入`:''}</small></div><div>支出记录<b>${quality.recordCount}笔</b><small>合计 ¥${fmt(quality.expenseCents)}</small></div><div>空备注<b>${quality.emptyNoteCount}笔</b><small>合计 ¥${fmt(quality.emptyNoteCents)}</small></div></div>${reviewGapMarkup(quality)}<p class="planning-note">仅在分析中归并明显别名，原始备注不会被改写。</p>${rows}</div>`;
}

function renderReviewPlanning(){
  const key=monthKey(),today=new Date(),currentKey=monthKey(today.getFullYear(),today.getMonth()),label=`${state.year}年${state.month+1}月`;
  if(key>currentKey)return `<div class="card"><h3>${icon('details')}月度复盘 <span class="sub">${label}</span></h3><div class="empty">这个月还没有发生<br><span style="font-size:12px;font-weight:500">到当月再根据实际支出进行复盘</span></div></div>`;
  const metrics=calculateMonthReview(key),review=decisions.reviews[key]||{highlight:'',action:null},draft=drafts.drafts[key]?.detached?null:drafts.drafts[key],draftHighlight=draft?draft.highlight:review.highlight,draftAction=draft?draft.action:review.action?review.action.text:'',observations=reviewObservations(metrics);
  let h=`<div class="card"><h3>${icon('chart')}本月结果 <span class="sub">${label}</span></h3><div class="review-summary"><div>可支配<b>${metrics.availableCents===null?'未设置':`¥${fmt(metrics.availableCents)}`}</b></div><div>支出<b>¥${fmt(metrics.expenseCents)}</b></div><div>剩余<b class="${metrics.balanceCents!==null&&metrics.balanceCents<0?'negative':''}">${metrics.balanceCents===null?'—':`${metrics.balanceCents<0?'-':''}¥${fmt(Math.abs(metrics.balanceCents))}`}</b></div></div><p class="planning-note" style="margin:0">目标投入：¥${fmt(metrics.goalContributionCents)}，共 ${metrics.goalContributionCount} 次。</p></div>`;
  h+=renderReviewQuality(metrics);
  h+=`<div class="card"><h3>${icon('search')}系统观察 <span class="sub">根据当前本地数据</span></h3><div class="review-observations">${observations.map(item=>`<div class="review-observation ${item.warn?'warn':''}">${item.warn?'!':'✓'} ${item.text}</div>`).join('')}</div></div>`;
  const followMonth=previousMonthKey(key);
  h+=`<div class="card"><h3>${icon('history')}上月行动跟进 <span class="sub">来自 ${followMonth}</span></h3>`;
  if(!metrics.followActions.length)h+=`<div class="empty" style="padding:14px 0">上月没有设置行动事项</div>`;
  else h+=`<div class="follow-actions">${metrics.followActions.map(item=>`<button class="follow-action ${item.done?'done':''}" data-action="toggle-review-action" data-value="${followMonth}/${item.id}"><span class="check">${item.done?'✓':''}</span><span>${esc(item.text)}</span></button>`).join('')}</div>`;
  const firstAction=review.action;
  h+=`</div><div class="card review-form"><h3>${icon('edit')}本月一个结论 <span id="reviewDraftStatus" class="sub" role="status">${draftStatus('drafts',key)||(review.updatedAt?'已保存':'')}</span></h3><div class="field"><label for="reviewHighlight">最值得记住的发现</label><textarea id="reviewHighlight" maxlength="120" placeholder="例如：外卖是本月最容易失控的支出">${esc(draftHighlight)}</textarea></div><div class="field"><label for="reviewAction">下个月只做一件事</label><div class="action-input"><span>1</span><input id="reviewAction" class="review-action-input" data-id="${firstAction?firstAction.id:''}" type="text" maxlength="40" placeholder="例如：每周外卖不超过 2 次" value="${esc(draftAction)}"></div></div><div class="budget-actions"><button class="primary" data-action="save-review">保存月度结论</button></div></div>`;
  return h;
}

function renderHomeProjectContext(){
  const isCurrentMonth=monthKey()===todayStr().slice(0,7);
  if(!isCurrentMonth)return '';
  const today=todayStr(),resolution=resolveAutoProject(decisions.projects,decisions.currentProjectId,today),applicable=resolution.projectId?projectForId(resolution.projectId):null;
  if(applicable){
    const metrics=calculateProject(applicable),budget=applicable.budgetCents?`<div class="budget-progress"><div class="fill ${budgetLevel(metrics.percent)}" style="width:${Math.min(100,metrics.percent)}%"></div></div><div class="budget-caption"><span>已用 ¥${fmt(metrics.actualCents)}</span><span>预算 ${metrics.percent.toFixed(1)}％</span></div>`:`<div class="budget-caption"><span>已用 ¥${fmt(metrics.actualCents)}</span><span>未设置预算</span></div>`,sub=resolution.reason==='current'?'今天记账时自动带入':'今天唯一适用';
    return `<div class="card"><h3>${icon('bag')}今日专项 <span class="sub">${sub}</span></h3><div class="project-card current"><div class="goal-title"><div class="name">${esc(applicable.name)}<span class="project-current">今日</span><span class="meta">${applicable.startDate} 至 ${applicable.endDate}</span></div></div>${budget}<div class="budget-actions"><button data-action="open-project" data-value="${applicable.id}">查看专项</button></div></div></div>`;
  }
  if(resolution.reason==='ambiguous'){
    const names=resolution.candidateIds.map(id=>projectForId(id)?.name).filter(Boolean).join('、');
    return `<div class="card"><h3>${icon('bag')}今日有多个专项 <span class="sub">需要选择</span></h3><p class="planning-note">${names?`今天适用：${esc(names)}。`:''}记账时请手动选择要归入的专项。</p><div class="budget-actions"><button data-action="open-project-planning">查看专项</button></div></div>`;
  }
  const selected=projectForId(decisions.currentProjectId);
  if(!selected)return '';
  return `<div class="card"><h3>${icon('bag')}已选专项 <span class="sub">今天不适用</span></h3><p class="planning-note">“${esc(selected.name)}”不在今天的日期范围内，记账不会自动关联。</p><div class="budget-actions"><button data-action="open-project" data-value="${selected.id}">查看专项</button></div></div>`;
}

function renderCashflowPlanning(){
  const selected=monthKey(),current=todayStr().slice(0,7),baseDate=selected===current?todayStr():`${selected}-01`,metrics=calculateCashflow(state.records,decisions,baseDate),observations=cashflowObservations(metrics),periodLabel=metrics.periods.map(item=>item.key).reverse().join('、');
  const confidence=metrics.availableCents===null?'等待可支配金额':metrics.hasDailyBudget?'基于本月计划':metrics.sampleCount===3?'历史样本较完整':metrics.sampleCount?'历史样本较少':'等待支出数据';
  let h=`<div class="card"><h3>${icon('wallet')}计划后结余 <span class="sub">${confidence}</span></h3>`;
  if(metrics.planBalanceCents!==null)h+=`<div class="td-box"><div class="l">按当前预算、专项和目标估算</div><div class="n ${metrics.planBalanceCents<0?'ex-c':''}">${metrics.planBalanceCents<0?'-':''}¥${fmt(Math.abs(metrics.planBalanceCents))}</div><div class="planning-note" style="margin:4px 0 0">${metrics.planBalanceCents<0?'预计缺口':'预计结余'}</div></div>`;
  h+=`<div class="review-observations">${observations.map(item=>`<div class="review-observation ${item.warn?'warn':''}">${item.warn?'!':'✓'} ${item.text}</div>`).join('')}</div><details class="advanced-import"><summary>查看估算依据</summary><div class="cashflow-plan"><div>本月可支配金额<b>${metrics.availableCents===null?'未设置':`¥${fmt(metrics.availableCents)}`}</b></div><div>日常支出依据<b>${metrics.hasDailyBudget?`预算 ¥${fmt(metrics.currentBudget.totalCents)}`:metrics.sampleCount===3?`历史中位数 ¥${fmt(metrics.averageExpenseCents)}`:'暂无可靠依据'}</b></div><div>本月开始的专项预算<b>¥${fmt(metrics.projectBudgetCents)}</b></div><div>目标建议投入<b>¥${fmt(metrics.requiredGoalCents)}／月</b></div></div><p class="planning-note" style="margin:10px 0 0">${periodLabel?`支出样本：${periodLabel}。`:''}历史参考排除已关联专项和专项突发支出；该结果不读取账户余额。</p></details></div>`;
  return h;
}

function renderPlanning(period){
  const content=state.planningView==='projects'?renderProjectsPlanning():state.planningView==='goals'?renderGoalsPlanning():state.planningView==='summary'?renderReviewPlanning():renderBudgetPlanning()+renderCashflowPlanning();
  const tab=(value,label)=>`<button aria-pressed="${state.planningView===value}" class="${state.planningView===value?'on':''}" data-action="set-planning-view" data-value="${value}">${icon({budget:'wallet',projects:'bag',goals:'planning',summary:'details'}[value])}${label}</button>`;
  return `<div class="planning-seg" role="group" aria-label="计划类型">${tab('budget','预算')}${tab('projects','专项')}${tab('goals','目标')}${tab('summary','月结')}</div>${period}<div class="plan-content ${state.planningView}">${content}</div>`;
}

function renderDetails(){
  return renderList();
}

function renderOverview(recs,breakdown){
  const exp=recs;
  const isCurrentMonth=monthKey()===todayStr().slice(0,7);
  let h='<div class="observations">';
  const forecast=spendingForecast(state.records,decisions.projects,todayStr());
  if(isCurrentMonth){const nextLabel=forecast.nextMonth.replace('-','年')+'月';h+=`<div class="card"><h3>${icon('trend')}下月支出参考 <span class="sub">${nextLabel}</span></h3>${forecast.ready?`<div class="forecast-total"><span>常态支出参考</span><b>¥${fmt(forecast.normalCents)}</b></div><div class="forecast-parts"><span>固定必需 ¥${fmt(forecast.typical.fixed)}</span><span>弹性必需 ¥${fmt(forecast.typical.flexible)}</span><span>可选消费 ¥${fmt(forecast.typical.discretionary)}</span></div>${forecast.projectBudgetCents?`<p class="planning-note">另有已知专项预算 ¥${fmt(forecast.projectBudgetCents)}，未计入常态支出。</p>`:'<p class="planning-note">专项和突发支出不计入常态参考。</p>'}`:`<div class="empty" style="padding:12px 0">需要最近 3 个完整月的日常支出<br><span style="font-size:12px;font-weight:500">目前已有 ${forecast.sampleCount} 个月的记录</span></div>`}</div>`;}
  const budget=state.view==='month'?calculateBudget(monthKey()):null;
  let insight='继续记录一段时间后，这里会给出更有针对性的月度观察。',warn=false;
  if(breakdown.adjustableCents>0){insight=`本期可选消费 ¥${fmt(breakdown.adjustableCents)}，占支出的 ${(breakdown.adjustableCents/breakdown.totalCents*100).toFixed(1)}％，这是最明确的主动调整空间。`;}
  else if(breakdown.baselineCents>0)insight=`本期基础生活支出为 ¥${fmt(breakdown.baselineCents)}，暂未记录可选消费。`;
  if(budget&&budget.configured&&budget.percent!==null&&budget.percent>100){warn=true;insight=`日常预算已经超出 ¥${fmt(Math.abs(budget.remainingCents))}，应优先检查可选消费和偏高的弹性必需。`;}
  if(exp.length)h+=`<div class="card"><h3>${icon('chart')}本期观察</h3><div class="review-observation ${warn?'warn':''}"> ${insight}</div></div>`;
  let analysis='';const trend=annualSpendingTrend(state.records,state.year,todayStr());
  if(trend.dataMonthCount>=2)analysis+=`<h3>${icon('trend')}${state.year}年 总支出趋势 <span class="sub">含专项与突发</span></h3>${trendSVG(trend)}`;
  const beneficiaries=beneficiaryBreakdown(exp,prefs.beneficiaries);
  if(beneficiaries.items.length>=2){analysis+=`<h3 style="margin-top:${analysis?'18px':'0'}">${icon('people')}家庭支出去向 <span class="sub">按获益方</span></h3><p class="planning-note" style="margin:0 0 10px">表示支出用于谁，不代表由谁付款。</p>`;beneficiaries.items.forEach(item=>{analysis+=`<div class="bar-item"><div class="row"><span class="l">${esc(item.name)}<span class="cat"> · ${item.percent.toFixed(1)}％</span></span><span class="r">¥${fmt(item.amountCents)}</span></div><div class="track" aria-hidden="true"><div class="fill" style="width:${Math.min(100,item.percent)}%;background:${beneficiaryColor(item.id)}"></div></div></div>`;});}
  if(analysis)h+=`<details class="card analysis-card"><summary>${icon('trend')}查看更多分析</summary>${analysis}</details>`;
  return h+'</div>';
}

function dateFromString(value){const[y,m,d]=value.split('-').map(Number);return new Date(y,m-1,d);}
function dateString(date){return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;}
function mondayOfWeek(date){const result=new Date(date);result.setHours(0,0,0,0);result.setDate(result.getDate()-((result.getDay()+6)%7));return result;}
function renderHomeCalendar(){
  const anchor=dateFromString(state.calendarAnchor),today=todayStr(),noSpend=new Set(decisions.noSpendDates),totalsByMonth={};
  let start,count,title;
  if(state.calendarExpanded){
    const first=new Date(state.year,state.month,1),last=new Date(state.year,state.month+1,0);start=mondayOfWeek(first);const end=mondayOfWeek(last);end.setDate(end.getDate()+6);count=Math.round((end-start)/86400000)+1;title=`${state.year} 年 ${state.month+1} 月`;
  }else{
    start=mondayOfWeek(anchor);count=7;const end=new Date(start);end.setDate(end.getDate()+6);title=`${start.getMonth()+1} 月 ${start.getDate()} 日 至 ${end.getMonth()+1} 月 ${end.getDate()} 日`;
  }
  let cells='';
  for(let index=0;index<count;index++){
    const date=new Date(start);date.setDate(start.getDate()+index);const value=dateString(date),key=value.slice(0,7);
    if(!totalsByMonth[key])totalsByMonth[key]=calendarDayTotals(state.records,date.getFullYear(),date.getMonth());
    const amount=totalsByMonth[key][value]||0,future=value>today,confirmed=noSpend.has(value)&&!amount,otherMonth=state.calendarExpanded&&(date.getFullYear()!==state.year||date.getMonth()!==state.month);
    const status=amount?'recorded':future?'future':confirmed?'no-spend':'unrecorded',label=amount?calendarAmountLabel(amount):future?'':confirmed?'✓':value===today?'今天':'';
    cells+=`<button class="day ${status} ${value===today?'today':''} ${otherMonth?'other-month':''}" data-action="open-calendar-day" data-value="${value}"${value===today?' aria-current="date"':''} aria-label="${date.getMonth()+1}月${date.getDate()}日，${amount?`支出 ${fmt(amount)} 元`:confirmed?'已确认无支出':future?'未来日期':'无记录'}"><span class="dn">${date.getDate()}</span>${label?`<span class="amt">${label}</span>`:''}</button>`;
  }
  const expanded=state.calendarExpanded,weekStart=mondayOfWeek(dateFromString(today));
  const away=expanded?monthKey()!==today.slice(0,7):dateString(start)!==dateString(weekStart)||monthKey()!==today.slice(0,7);
  const step=expanded?'个月':'周';
  return `<section class="card calendar-card">
    <div class="section-head"><h3>${icon('calendar')}记账日历</h3>
      ${away?'<button class="text-btn" data-action="go-today">今天</button>':''}
      <div class="cal-switch">${[false,true].map(month=>`<button data-action="calendar-view" data-value="${month?'month':'week'}" aria-pressed="${month===expanded}">${month?'月':'周'}</button>`).join('')}</div>
    </div>
    <div class="cal-nav"><button data-action="calendar-shift" data-value="-1" aria-label="上一${step}">${icon('left')}</button>
      <b>${title}</b><button data-action="calendar-shift" data-value="1" aria-label="下一${step}">${icon('right')}</button></div>
    <div class="week">${Array.from('一二三四五六日',name=>`<div>${name}</div>`).join('')}</div>
    <div class="days">${cells}</div>
    <div class="cal-hint"><span><i class="recorded"></i>已记录</span><span><i class="no-spend"></i>无支出</span><span><i></i>无记录</span></div></section>`;
}

function renderFilterPanel(){
  const filters=state.filters,selected=value=>value===filters.range?' selected':'',active=hasActiveFilters();
  return `<section class="card filter-card"><div class="section-head"><h3>${icon('details')}支出明细</h3>
    ${active?'<button class="text-btn" data-action="clear-filters">清空筛选</button>':''}</div>
    <form id="filterForm">
    <div class="filter-search">
      <input id="filterKeyword" type="search" maxlength="40" placeholder="搜索备注、成员…" aria-label="搜索备注、获益方、专项或支出属性" value="${esc(filters.keyword)}">
      <button type="submit" data-action="apply-filters" aria-label="搜索">${icon('search')}</button>
      <button class="filter-toggle" type="button" data-action="toggle-filters" aria-expanded="${state.filtersExpanded}">${icon('filter')}日期</button>
    </div>
    <div class="filter-advanced ${state.filtersExpanded?'':'hidden'}"><div class="filter-grid">
      <div class="filter-field"><label for="filterRange">日期范围</label><select id="filterRange"><option value="all"${selected('all')}>全部日期</option><option value="month"${selected('month')}>本月</option><option value="lastMonth"${selected('lastMonth')}>上月</option><option value="year"${selected('year')}>今年</option><option value="custom"${selected('custom')}>自定义</option></select></div>
      <div class="filter-field wide custom-date-field ${filters.range==='custom'?'':'hidden'}"><label>自定义日期</label><div class="filter-dates"><input id="filterStart" type="date" aria-label="开始日期" value="${filters.start}"><input id="filterEnd" type="date" aria-label="结束日期" value="${filters.end}"></div></div>
    </div><button class="soft-btn" type="submit">应用筛选</button></div>
  </form></section>`;
}

function renderList(){
  if(!state.records.length)return `<section class="card"><h3>${icon('details')}支出明细</h3><div class="empty-start"><img src="./icons/journal.svg?v=20261212-3" alt="" width="134" height="92"><b>还没有支出记录</b><p>点击「记一笔」记录第一笔支出</p></div></section>`;
  const active=hasActiveFilters(),records=filterRecords(state.records,state.filters);
  let h=renderFilterPanel();
  if(active){
    const {range,start,end}=state.filters;
    const label=range==='custom'?`${start||'最早'} 至 ${end||'最新'}`:{month:'本月',lastMonth:'上月',year:'今年',all:'全部日期'}[range];
    h+=`<div class="filter-summary"><span>${label} · ${records.length} 笔</span><b>合计 ¥${fmt(sumType(records))}</b></div>`;
  }
  if(!records.length)return h+`<div class="card"><div class="empty">没有匹配的记录，请调整关键词或日期</div></div>`;

  const yMap={};
  records.forEach(r=>{const y=r.date.slice(0,4),ym=r.date.slice(0,7);
    if(!yMap[y])yMap[y]={year:y,exp:0,count:0,months:{}};
    yMap[y].exp+=r.amountCents;yMap[y].count++;
    if(!yMap[y].months[ym])yMap[y].months[ym]={ym,exp:0,items:[]};
    yMap[y].months[ym].exp+=r.amountCents;yMap[y].months[ym].items.push(r);});
  const groups=Object.values(yMap).map(g=>({...g,
    months:Object.values(g.months).map(m=>({...m,items:m.items.sort(latestFirst)})).sort((a,b)=>b.ym.localeCompare(a.ym))})).sort((a,b)=>b.year.localeCompare(a.year));
  groups.forEach(yg=>{
    const yo=active?!state.collapsed[yg.year]:!!state.openYears[yg.year];
    h+=`<section class="acc"><button class="acc-head" data-action="toggle-year" data-value="${yg.year}" aria-expanded="${yo}">${icon('down')}${yg.year} 年<small>${yg.count} 笔</small><b>¥${fmt(yg.exp)}</b></button>`;
    if(yo)yg.months.forEach(g=>{
      const mo=active?!state.collapsed[g.ym]:!!state.openMonths[g.ym];
      h+=`<button class="macc-head" data-action="toggle-month" data-value="${g.ym}" aria-expanded="${mo}">${icon('down')}${+g.ym.slice(5)} 月<small>${g.items.length} 笔</small><b>¥${fmt(g.exp)}</b></button>`;
      if(mo)h+=`<div class="items">${g.items.map(recordRow).join('')}</div>`;
    });
    h+='</section>';
  });
  return h;
}


/* ============ 交互 ============ */
function setTab(t){
  if(!['home','details','planning'].includes(t))return;
  state.tab=t;
  if(t!=='details')state.view='month';
  if(t==='home'&&state.calendarAnchor.slice(0,7)!==monthKey())alignCalendarToMonth();
  render();window.scrollTo(0,0);
}
function openPlanning(){state.planningView='budget';setTab('planning');}
function openProjectPlanning(){state.planningView='projects';setTab('planning');}
function setPlanningView(value){if(!['budget','projects','goals','summary'].includes(value))return;state.planningView=value;render();window.scrollTo(0,0);}
function shift(d){if(state.view==='year'){state.year+=d;render();return;}let m=state.month+d,y=state.year;if(m>11){m=0;y++;}if(m<0){m=11;y--;}state.month=m;state.year=y;render();}
function goToday(){const date=new Date();state.view='month';state.year=date.getFullYear();state.month=date.getMonth();state.calendarAnchor=todayStr();render();}
function shiftCalendar(direction){
  if(state.calendarExpanded){shiftHomeMonth(direction);return;}
  const date=dateFromString(state.calendarAnchor);date.setDate(date.getDate()+direction*7);
  state.calendarAnchor=dateString(date);state.year=date.getFullYear();state.month=date.getMonth();state.view='month';render();
}
function setCalendarView(view){state.calendarExpanded=view==='month';render();}
function alignCalendarToMonth(){
  const today=todayStr();
  state.calendarAnchor=monthKey()===today.slice(0,7)?today:monthKey()+'-01';
}
function shiftHomeMonth(direction){
  const next=new Date(state.year,state.month+direction,1);
  state.year=next.getFullYear();state.month=next.getMonth();
  alignCalendarToMonth();render();
}
function showMonthDetails(){
  state.filters={keyword:'',range:'custom',start:monthKey()+'-01',end:dateString(new Date(state.year,state.month+1,0))};
  state.collapsed={};state.filtersExpanded=false;setTab('details');
}
function togY(y){const map=hasActiveFilters()?state.collapsed:state.openYears;map[y]=!map[y];render();}
function togM(ym){const map=hasActiveFilters()?state.collapsed:state.openMonths;map[ym]=!map[ym];render();}
function applyFilters(){
  const keyword=document.getElementById('filterKeyword').value.trim().slice(0,40);
  const range=state.filtersExpanded?document.getElementById('filterRange').value:state.filters.range;
  let start=state.filtersExpanded?document.getElementById('filterStart').value:state.filters.start;
  let end=state.filtersExpanded?document.getElementById('filterEnd').value:state.filters.end;
  function invalid(message,field){document.getElementById(field).focus();toast(message);}
  if(range==='custom'){
    if(!start&&!end)return invalid('请至少选择一个自定义日期','filterStart');
    if(start&&!validDate(start)||end&&!validDate(end))return invalid('请输入正确的日期',start&&!validDate(start)?'filterStart':'filterEnd');
    if(start&&end&&start>end)return invalid('开始日期不能晚于结束日期','filterEnd');
  }else{start='';end='';}
  state.filters={keyword,range,start,end};state.filtersExpanded=false;state.collapsed={};render();
}
function toggleFilters(){
  const box=document.querySelector('.filter-advanced'),button=document.querySelector('[data-action="toggle-filters"]');
  state.filtersExpanded=!state.filtersExpanded;
  if(!state.filtersExpanded){
    document.getElementById('filterRange').value=state.filters.range;
    document.getElementById('filterStart').value=state.filters.start;
    document.getElementById('filterEnd').value=state.filters.end;
    syncCustomDateFields();
  }
  box?.classList.toggle('hidden',!state.filtersExpanded);
  button?.setAttribute('aria-expanded',String(state.filtersExpanded));
}
function syncCustomDateFields(){const range=document.getElementById('filterRange'),field=document.querySelector('.custom-date-field');if(field)field.classList.toggle('hidden',!range||range.value!=='custom');}
function clearFilters(){state.filters=defaultFilters();state.filtersExpanded=false;state.collapsed={};render();}
function readBudgetInput(element){
  const raw=element.value.trim();if(!raw)return null;
  if(!/^\d+(?:\.\d{1,2})?$/.test(raw))return false;
  const cents=Math.round(Number(raw)*100);return Number.isSafeInteger(cents)&&cents>0?cents:false;
}
function saveBudget(){
  const availableCents=readBudgetInput(document.getElementById('budgetAvailable')),totalCents=readBudgetInput(document.getElementById('budgetTotal'));
  if(availableCents===false){toast('可支配金额最多保留两位小数');return;}if(totalCents===false){toast('日常预算最多保留两位小数');return;}
  if(availableCents===null&&totalCents===null){toast('请至少填写可支配金额或日常预算');return;}
  const key=monthKey(),old=decisions.budgets[key],nowIso=new Date().toISOString();
  if(!checkedDrafts('budgets',key))return;
  decisions.budgets[key]={totalCents,availableCents,updatedAt:nowIso};
  if(!saveDecisions()){if(old)decisions.budgets[key]=old;else delete decisions.budgets[key];return;}
  if(drafts.budgets[key])writeDraft('budgets',key,null);
  render();toast('本月计划已保存');
}
function clearBudget(){
  const key=monthKey(),old=decisions.budgets[key];if(!old)return;
  if(!checkedDrafts('budgets',key))return;
  if(!confirm(`确定清除${state.year}年${state.month+1}月的可支配金额和日常预算吗？`))return;
  delete decisions.budgets[key];
  if(!saveDecisions()){if(old)decisions.budgets[key]=old;return;}
  if(drafts.budgets[key])writeDraft('budgets',key,null);
  render();toast('本月计划已清除');
}
function copyPreviousBudget(){
  const key=monthKey(),source=decisions.budgets[previousMonthKey(key)];if(!source){toast('上月没有可复制的预算');return;}
  if(!checkedDrafts('budgets',key))return;
  if(drafts.budgets[key]&&!confirm('复制上月计划会替换本月未保存的草稿，确定继续吗？'))return;
  const old=decisions.budgets[key];decisions.budgets[key]={totalCents:source.totalCents??null,availableCents:source.availableCents??null,updatedAt:new Date().toISOString()};
  if(!saveDecisions()){if(old)decisions.budgets[key]=old;else delete decisions.budgets[key];return;}
  if(drafts.budgets[key])writeDraft('budgets',key,null);
  render();toast('已复制上月计划');
}
function saveReview(){
  const today=new Date(),key=monthKey(),currentKey=monthKey(today.getFullYear(),today.getMonth());if(key>currentKey)return;
  const highlight=document.getElementById('reviewHighlight').value.trim().slice(0,120),old=decisions.reviews[key]||null,nowIso=new Date().toISOString(),input=document.getElementById('reviewAction'),text=input.value.trim().slice(0,40);
  const action=text?old&&old.action&&old.action.id===input.dataset.id?{...old.action,text}:{id:uuid(),text,done:false,createdAt:nowIso,completedAt:''}:null;
  if(!highlight&&!action){toast('请至少填写一项复盘内容');return;}
  if(!checkedDrafts('drafts',key))return;
  decisions.reviews[key]={highlight,action,updatedAt:nowIso};
  if(!saveDecisions()){if(old)decisions.reviews[key]=old;else delete decisions.reviews[key];return;}
  if(drafts.drafts[key])writeDraft('drafts',key,null);
  render();toast('本月复盘已保存');
}
function toggleReviewAction(value){
  const slash=value.indexOf('/'),month=value.slice(0,slash),id=value.slice(slash+1),review=decisions.reviews[month];if(!validYearMonth(month)||!review)return;
  if(!review.action||review.action.id!==id)return;
  const old=review.action,done=!old.done;review.action={...old,done,completedAt:done?new Date().toISOString():''};review.updatedAt=new Date().toISOString();
  if(!saveDecisions()){review.action=old;return;}
  render();toast(done?'行动已完成':'行动已恢复为待办');
}
let projectFormId=null;
function projectReferenceMarkup(type){
  const reference=recentProjectReference(type,decisions.projects,state.records);if(!reference)return '';
  const {project,metrics,topSpendingType}=reference,typeName=PROJECT_TYPES[type].name,budget=project.budgetCents?`¥${fmt(project.budgetCents)}`:'未设置';
  const detail=type==='travel'?`${metrics.people} 人 · 人均 ¥${fmt(metrics.perPersonCents)} · 人均每天 ¥${fmt(metrics.perPersonDayCents)}`:'';
  return `<div class="project-reference"><div class="project-reference-head"><span>最近一次${typeName}参考</span><b>${esc(project.name)}</b></div><div class="project-reference-stats"><div>实际支出<b>¥${fmt(metrics.actualCents)}</b></div><div>当时预算<b>${budget}</b></div><div>记录周期<b>${metrics.days} 天</b></div></div>${topSpendingType?`<p>主要属性：${esc(topSpendingType.name)} ¥${fmt(topSpendingType.amountCents)}${detail?` · ${detail}`:''}</p>`:''}<small>只作历史参考，不会自动填写本次预算。</small></div>`;
}
function renderProjectReference(type){const container=document.getElementById('projectHistoryReference');if(container)container.innerHTML=projectFormId?'':projectReferenceMarkup(type);}
function openProjectForm(id=null){
  const project=id?decisions.projects.find(item=>item.id===id):null;projectFormId=project?project.id:null;const options=Object.entries(PROJECT_TYPES).map(([key,item])=>`<option value="${key}"${project&&project.type===key?' selected':''}>${item.emoji} ${item.name}</option>`).join('');
  document.getElementById('modals').innerHTML=`<div class="overlay" data-action="close-overlay"><div class="sheet" role="dialog" aria-modal="true" aria-label="${project?'编辑专项计划':'新建专项计划'}"><div class="sheet-head"><div class="r1"><h3>${project?'编辑专项':'新建专项'}</h3><button class="x" data-action="close-modal" aria-label="关闭">✕</button></div></div><div class="sheet-body"><div class="field"><label for="projectName">专项名称</label><input id="projectName" type="text" maxlength="20" placeholder="如：2026 北京旅行" value="${project?esc(project.name):''}"></div><div class="field"><label for="projectType">专项类型</label><select id="projectType">${options}</select></div><div id="projectHistoryReference" aria-live="polite">${project?'':projectReferenceMarkup('travel')}</div><div class="field" id="projectPeopleField" style="display:${!project||project.type==='travel'?'block':'none'}"><label for="projectPeople">旅行参与人数</label><input id="projectPeople" type="number" inputmode="numeric" min="1" max="20" step="1" placeholder="1 至 20 人" value="${project&&project.type==='travel'&&project.people?project.people:''}"></div><div class="field"><label for="projectBudget">专项预算（元） <span style="color:#82636f;font-weight:500">（选填）</span></label><input id="projectBudget" type="number" inputmode="decimal" min="0.01" step="0.01" placeholder="暂不设置" value="${project&&project.budgetCents?(project.budgetCents/100).toFixed(2):''}"></div><div class="two"><div class="field"><label for="projectStart">开始日期</label><input id="projectStart" type="date" value="${project?project.startDate:todayStr()}"></div><div class="field"><label for="projectEnd">结束日期</label><input id="projectEnd" type="date" value="${project?project.endDate:todayStr()}"></div></div><p class="planning-note" style="margin:0">旅行专项需要参与人数计算人均费用；未设置预算时仍可归集实际支出。</p></div><div class="sheet-foot"><button class="save-btn e" data-action="save-project">保存专项计划</button></div></div></div>`;document.body.style.overflow='hidden';document.querySelector('#modals .x').focus({preventScroll:true});guardModalInputs(['projectName','projectType','projectPeople','projectBudget','projectStart','projectEnd']);
}
function saveProject(){
  const name=document.getElementById('projectName').value.trim().slice(0,20),type=document.getElementById('projectType').value,budgetInput=readBudgetInput(document.getElementById('projectBudget')),budgetCents=budgetInput===null?0:budgetInput,startDate=document.getElementById('projectStart').value,endDate=document.getElementById('projectEnd').value,peopleRaw=document.getElementById('projectPeople').value.trim(),people=type==='travel'&&peopleRaw?Number(peopleRaw):null;
  if(!name){toast('请填写专项名称');return;}if(!PROJECT_TYPES[type]){toast('请选择专项类型');return;}if(budgetCents===false){toast('请输入正确的专项预算');return;}if(!validDate(startDate)||!validDate(endDate)||startDate>endDate){toast('请输入正确的专项日期范围');return;}if(type==='travel'&&(people===null||!Number.isInteger(people)||people<1||people>20)){toast('旅行参与人数应为 1 至 20 人');return;}
  const index=projectFormId?decisions.projects.findIndex(item=>item.id===projectFormId):-1,old=index>=0?decisions.projects[index]:null,nowIso=new Date().toISOString(),next=old?{...old,name,type,budgetCents,startDate,endDate,people,updatedAt:nowIso}:{id:uuid(),name,type,budgetCents,startDate,endDate,people,status:'active',createdAt:nowIso,updatedAt:nowIso};
  const oldCurrent=decisions.currentProjectId,oldCurrentProject=projectForId(oldCurrent),currentExpired=!oldCurrentProject||oldCurrentProject.status!=='active'||oldCurrentProject.endDate<todayStr();
  if(index>=0)decisions.projects[index]=next;else decisions.projects.push(next);const madeCurrent=!old&&currentExpired&&next.status==='active';if(madeCurrent)decisions.currentProjectId=next.id;
  if(!saveDecisions()){if(index>=0)decisions.projects[index]=old;else decisions.projects.pop();decisions.currentProjectId=oldCurrent;return;}
  closeModals();render();toast(old?'专项计划已更新':madeCurrent?'专项计划已创建并设为当前':'专项计划已创建');
}
function setCurrentProject(id){
  const old=decisions.currentProjectId;if(id&&!decisions.projects.some(project=>project.id===id&&project.status==='active'))return;decisions.currentProjectId=id;
  if(!saveDecisions()){decisions.currentProjectId=old;return;}render();toast(id?'已设为当前专项':'已取消当前专项');
}
function setProjectStatus(value){
  const slash=value.lastIndexOf('/'),id=value.slice(0,slash),status=value.slice(slash+1),index=decisions.projects.findIndex(project=>project.id===id);if(index<0||!PROJECT_STATUSES[status])return;const old=decisions.projects[index],oldCurrent=decisions.currentProjectId;decisions.projects[index]={...old,status,updatedAt:new Date().toISOString()};if(status!=='active'&&oldCurrent===id)decisions.currentProjectId='';
  if(!saveDecisions()){decisions.projects[index]=old;decisions.currentProjectId=oldCurrent;return;}render();toast(status==='active'?'专项已重新启用':'专项已完成');
}
function projectHistoryComparisonMarkup(project){
  const references=projectHistoryReferences(project.type,decisions.projects,state.records,project.id,5);if(!references.length)return '';
  const rows=references.map(reference=>{const item=reference.project,metrics=reference.metrics,budget=item.budgetCents?`预算 ¥${fmt(item.budgetCents)} · ${metrics.percent.toFixed(1)}%`:'未设置预算',main=reference.topSpendingType?`主要属性 ${esc(reference.topSpendingType.name)} ¥${fmt(reference.topSpendingType.amountCents)}`:'暂无属性汇总',extra=item.type==='travel'?`${metrics.people} 人 · 人均 ¥${fmt(metrics.perPersonCents)} · 人均每天 ¥${fmt(metrics.perPersonDayCents)}`:`${metrics.days} 天 · ${metrics.items.length} 笔`;
    return `<div class="project-history-row"><div class="project-history-head"><div><b>${esc(item.name)}</b><span>${item.startDate} 至 ${item.endDate}</span></div><strong>¥${fmt(metrics.actualCents)}</strong></div><p>${budget}<br>${main}<br>${extra}</p></div>`;}).join('');
  return `<details class="project-history"><summary>对比最近 ${references.length} 次${PROJECT_TYPES[project.type].name}</summary><p class="planning-note">只比较已完成且包含支出的同类型专项。</p>${rows}</details>`;
}
function openProject(id){
  const project=decisions.projects.find(item=>item.id===id);if(!project)return;const metrics=calculateProject(project),breakdown=spendingTypeBreakdown(metrics.items),types=breakdown.items.filter(item=>item.amountCents>0).sort((a,b)=>b.amountCents-a.amountCents),items=[...metrics.items].sort(latestFirst),level=budgetLevel(metrics.percent);
  const stats=project.type==='travel'?`<div>天数<b>${metrics.days} 天</b></div><div>人均<b>¥${fmt(metrics.perPersonCents)}</b></div><div>人均每天<b>¥${fmt(metrics.perPersonDayCents)}</b></div>`:`<div>周期<b>${metrics.days} 天</b></div><div>记录<b>${metrics.items.length} 笔</b></div><div>${project.budgetCents?'剩余':'预算'}<b>${project.budgetCents?`¥${fmt(Math.max(0,metrics.remainingCents))}`:'未设置'}</b></div>`,budget=project.budgetCents?`<div class="budget-progress"><div class="fill ${level}" style="width:${Math.min(100,metrics.percent)}%"></div></div><div class="budget-caption"><span>预算 ¥${fmt(project.budgetCents)}</span><span>${metrics.percent.toFixed(1)}%</span></div>`:`<div class="budget-caption"><span>未设置专项预算</span><span>只统计实际支出</span></div>`;
  let h=`<div class="overlay" data-action="close-overlay"><div class="sheet" role="dialog" aria-modal="true" aria-label="专项详情" data-project="${project.id}"><div id="sheetUndo" class="undo-bar" aria-live="polite"></div><div class="sheet-head"><div class="r1"><div><h3>${esc(project.name)}</h3><p style="font-size:12px;color:#82636f;margin-top:3px">${project.startDate} 至 ${project.endDate} · ${PROJECT_STATUSES[project.status]}</p></div><button class="x" data-action="close-modal" aria-label="关闭">✕</button></div></div><div class="sheet-body"><div class="td-box"><div class="l">专项总花费</div><div class="n">¥${fmt(metrics.actualCents)}</div></div>${budget}<div class="project-stats">${stats}</div>${projectHistoryComparisonMarkup(project)}`;
  if(types.length){h+=`<div class="field"><label>支出属性构成</label>`;types.forEach(item=>{h+=`<div class="bar-item"><div class="row"><span class="l">${esc(item.name)}</span><span class="r">¥${fmt(item.amountCents)}</span></div><div class="track" aria-hidden="true"><div class="fill" style="width:${item.amountCents/metrics.actualCents*100}%;background:var(--${item.id})"></div></div></div>`;});h+=`</div>`;}
  h+=`<div class="field"><label>支出明细（${items.length}）</label>`;if(!items.length)h+=`<div class="empty" style="padding:14px 0">还没有关联支出</div>`;h+=items.map(recordRow).join('');h+=`</div></div></div></div>`;document.getElementById('modals').innerHTML=h;document.body.style.overflow='hidden';
}
function openProjectActions(id){
  const project=decisions.projects.find(item=>item.id===id);if(!project)return;const current=project.id===decisions.currentProjectId;
  document.getElementById('modals').innerHTML=`<div class="overlay" data-action="close-overlay"><div class="sheet" role="dialog" aria-modal="true" aria-label="管理专项"><div class="sheet-head"><div class="r1"><div><h3>${PROJECT_TYPES[project.type].emoji} ${esc(project.name)}</h3><p style="font-size:12px;color:#82636f;margin-top:3px">${PROJECT_STATUSES[project.status]}</p></div><button class="x" data-action="close-modal" aria-label="关闭">✕</button></div></div><div class="sheet-body"><div class="record-action-list"><button data-action="edit-project" data-value="${project.id}">编辑计划</button>${project.status==='active'?`<button data-action="set-current-project" data-value="${current?'':project.id}">${current?'取消当前专项':'设为当前专项'}</button><button data-action="set-project-status" data-value="${project.id}/completed">完成专项</button>`:`<button data-action="set-project-status" data-value="${project.id}/active">重新启用专项</button>`}</div></div></div></div>`;document.body.style.overflow='hidden';
}
let goalFormId=null;
function openGoalForm(id=null){
  const goal=id?decisions.goals.find(item=>item.id===id):null;goalFormId=goal?goal.id:null;
  const options=Object.entries(GOAL_TYPES).map(([key,item])=>`<option value="${key}"${goal&&goal.type===key?' selected':''}>${item.emoji} ${item.name}</option>`).join('');
  document.getElementById('modals').innerHTML=`<div class="overlay" data-action="close-overlay"><div class="sheet" role="dialog" aria-modal="true" aria-label="${goal?'编辑财务目标':'新建财务目标'}"><div class="sheet-head"><div class="r1"><h3>${goal?'编辑目标':'新建目标'}</h3><button class="x" data-action="close-modal" aria-label="关闭">✕</button></div></div><div class="sheet-body"><div class="field"><label for="goalName">目标名称</label><input id="goalName" type="text" maxlength="20" placeholder="如：家庭应急金" value="${goal?esc(goal.name):''}"></div><div class="field"><label for="goalType">目标类型</label><select id="goalType">${options}</select></div><div class="field"><label for="goalAmount">目标金额（元）</label><input id="goalAmount" type="number" inputmode="decimal" min="0.01" step="0.01" placeholder="0.00" value="${goal?(goal.targetCents/100).toFixed(2):''}"></div><div class="field"><label for="goalDate">目标日期</label><input id="goalDate" type="date"${goal?'':' min="'+todayStr()+'"'} value="${goal?goal.targetDate:''}"></div><p class="planning-note" style="margin:0">新目标日期不能早于今天；编辑已有历史目标时，可以保留原日期，保存前会再次确认。</p></div><div class="sheet-foot"><button class="save-btn e" data-action="save-goal">保存目标</button></div></div></div>`;
  document.body.style.overflow='hidden';document.querySelector('#modals .x').focus({preventScroll:true});guardModalInputs(['goalName','goalType','goalAmount','goalDate']);
}
function saveGoal(){
  const name=document.getElementById('goalName').value.trim().slice(0,20),type=document.getElementById('goalType').value,targetCents=readBudgetInput(document.getElementById('goalAmount')),targetDate=document.getElementById('goalDate').value;
  const existingGoal=goalFormId?decisions.goals.find(item=>item.id===goalFormId):null,today=todayStr();
  if(!name){toast('请填写目标名称');return;}if(!GOAL_TYPES[type]){toast('请选择目标类型');return;}if(targetCents===null||targetCents===false){toast('请输入正确的目标金额');return;}if(!validDate(targetDate)){toast('请选择正确的目标日期');return;}if(!existingGoal&&targetDate<today){toast('新目标日期不能早于今天');return;}if(existingGoal&&targetDate<today&&existingGoal.targetDate!==targetDate&&!confirm('目标日期早于今天，保存后只用于保留历史记录，仍要继续吗？'))return;
  const index=goalFormId?decisions.goals.findIndex(item=>item.id===goalFormId):-1,nowIso=new Date().toISOString(),old=index>=0?decisions.goals[index]:null;
  const next=old?{...old,name,type,targetCents,targetDate,updatedAt:nowIso}:{id:uuid(),name,type,targetCents,targetDate,status:'active',contributions:[],createdAt:nowIso,updatedAt:nowIso};
  if(index>=0)decisions.goals[index]=next;else decisions.goals.push(next);
  if(!saveDecisions()){if(index>=0)decisions.goals[index]=old;else decisions.goals.pop();return;}
  closeModals();render();toast(old?'目标已更新':'目标已创建');
}
function openGoalActions(id){
  const goal=decisions.goals.find(item=>item.id===id);if(!goal)return;const metrics=calculateGoal(goal),statusAction=goal.status==='completed'?`<button data-action="set-goal-status" data-value="${goal.id}/active">重新启用目标</button>`:goal.status==='paused'?`<button data-action="set-goal-status" data-value="${goal.id}/active">恢复目标</button>`:metrics.remainingCents===0?`<button data-action="set-goal-status" data-value="${goal.id}/completed">标记目标完成</button>`:`<button data-action="set-goal-status" data-value="${goal.id}/paused">暂停目标</button>`;
  document.getElementById('modals').innerHTML=`<div class="overlay" data-action="close-overlay"><div class="sheet" role="dialog" aria-modal="true" aria-label="管理财务目标"><div class="sheet-head"><div class="r1"><div><h3>${GOAL_TYPES[goal.type].emoji} ${esc(goal.name)}</h3><p style="font-size:12px;color:#82636f;margin-top:3px">${GOAL_STATUSES[goal.status]} · 已投入 ¥${fmt(metrics.savedCents)}</p></div><button class="x" data-action="close-modal" aria-label="关闭">✕</button></div></div><div class="sheet-body"><div class="record-action-list"><button data-action="edit-goal" data-value="${goal.id}">编辑目标</button>${goal.contributions.length?`<button data-action="open-contribution-history" data-value="${goal.id}">查看和纠正投入记录</button>`:''}${statusAction}</div></div></div></div>`;document.body.style.overflow='hidden';
}
let contributionForm={goalId:null,id:null};
function splitContributionValue(value){const slash=value.lastIndexOf('/');return slash>0?[value.slice(0,slash),value.slice(slash+1)]:[value,''];}
function openContribution(goalId,contributionId=null){
  const goal=decisions.goals.find(item=>item.id===goalId),contribution=goal&&contributionId?goal.contributions.find(item=>item.id===contributionId):null;if(!goal||contributionId&&!contribution||!contribution&&goal.status!=='active')return;
  contributionForm={goalId:goal.id,id:contribution?contribution.id:null};const metrics=calculateGoal(goal);
  document.getElementById('modals').innerHTML=`<div class="overlay" data-action="close-overlay"><div class="sheet" role="dialog" aria-modal="true" aria-label="${contribution?'编辑目标投入':'记录目标投入'}"><div class="sheet-head"><div class="r1"><div><h3>💰 ${contribution?'编辑目标投入':'记录目标投入'}</h3><p style="font-size:12px;color:#82636f;margin-top:3px">${esc(goal.name)} · 还差 ¥${fmt(metrics.remainingCents)}</p></div><button class="x" data-action="close-modal" aria-label="关闭">✕</button></div></div><div class="sheet-body"><div class="field"><label for="contributionAmount">本次已留出金额（元）</label><input id="contributionAmount" type="number" inputmode="decimal" min="0.01" step="0.01" placeholder="0.00" value="${contribution?(contribution.amountCents/100).toFixed(2):''}"></div><div class="two"><div class="field"><label for="contributionDate">投入日期</label><input id="contributionDate" type="date" value="${contribution?contribution.date:todayStr()}"></div><div class="field"><label for="contributionNote">备注</label><input id="contributionNote" type="text" maxlength="20" placeholder="选填" value="${contribution?esc(contribution.note):''}"></div></div><p class="planning-note" style="margin:0">${contribution?'修改后会同步更新目标进度和对应月份复盘。':'这是一条独立的目标投入确认，不会新增支出记录。'}</p></div><div class="sheet-foot"><button class="save-btn e" data-action="save-contribution">${contribution?'保存修改':'确认已投入'}</button></div></div></div>`;
  document.body.style.overflow='hidden';document.querySelector('#modals .x').focus({preventScroll:true});guardModalInputs(['contributionAmount','contributionDate','contributionNote']);
}
function saveContribution(){
  const index=decisions.goals.findIndex(item=>item.id===contributionForm.goalId);if(index<0)return;
  const existingIndex=contributionForm.id?decisions.goals[index].contributions.findIndex(item=>item.id===contributionForm.id):-1;if(contributionForm.id&&existingIndex<0||!contributionForm.id&&decisions.goals[index].status!=='active')return;
  const amountCents=readBudgetInput(document.getElementById('contributionAmount')),date=document.getElementById('contributionDate').value,note=document.getElementById('contributionNote').value.trim().slice(0,20);
  if(amountCents===null||amountCents===false){toast('请输入正确的投入金额');return;}if(!validDate(date)){toast('请选择正确的投入日期');return;}
  const old=decisions.goals[index],nowIso=new Date().toISOString(),contributions=[...old.contributions],existing=existingIndex>=0?contributions[existingIndex]:null,item=existing?{...existing,date,amountCents,note}:{id:uuid(),date,amountCents,note,createdAt:nowIso};
  if(existing)contributions[existingIndex]=item;else contributions.push(item);
  decisions.goals[index]={...old,contributions,updatedAt:nowIso};
  if(!saveDecisions()){decisions.goals[index]=old;return;}
  render();if(existing)openContributionHistory(old.id);else closeModals();toast(existing?'投入记录已更新':'目标投入已记录');
}
function openContributionHistory(goalId){
  const goal=decisions.goals.find(item=>item.id===goalId);if(!goal)return;const metrics=calculateGoal(goal),items=[...goal.contributions].sort((a,b)=>b.date.localeCompare(a.date)||b.createdAt.localeCompare(a.createdAt));
  const rows=items.map(item=>`<div class="contribution-row"><div class="info"><div class="date">${item.date}</div><div class="note">${item.note?esc(item.note):'无备注'}</div></div><div class="amount">¥${fmt(item.amountCents)}</div><button data-action="edit-contribution" data-value="${goal.id}/${item.id}" aria-label="编辑 ${item.date} 的投入">✎</button><button data-action="confirm-delete-contribution" data-value="${goal.id}/${item.id}" aria-label="撤销 ${item.date} 的投入">🗑</button></div>`).join('');
  document.getElementById('modals').innerHTML=`<div class="overlay" data-action="close-overlay"><div class="sheet" role="dialog" aria-modal="true" aria-label="目标投入明细"><div class="sheet-head"><div class="r1"><div><h3>📒 投入明细</h3><p style="font-size:12px;color:#82636f;margin-top:3px">${esc(goal.name)} · ${items.length} 次</p></div><button class="x" data-action="close-modal" aria-label="关闭">✕</button></div></div><div class="sheet-body"><div class="contribution-summary">累计已投入<b>¥${fmt(metrics.savedCents)}</b></div>${items.length?`<div class="contribution-list">${rows}</div>`:'<div class="empty" style="padding:14px 0">还没有投入记录</div>'}</div></div></div>`;
  document.body.style.overflow='hidden';
}
function confirmDeleteContribution(value){
  const[goalId,id]=splitContributionValue(value),goal=decisions.goals.find(item=>item.id===goalId),item=goal&&goal.contributions.find(entry=>entry.id===id);if(!goal||!item)return;
  document.getElementById('modals').innerHTML=`<div class="overlay" data-action="close-overlay"><div class="sheet" role="dialog" aria-modal="true" aria-label="确认撤销目标投入"><div class="sheet-head"><div class="r1"><h3>撤销这笔投入？</h3><button class="x" data-action="close-modal" aria-label="关闭">✕</button></div></div><div class="sheet-body"><p style="font-size:14px;color:#82636f;line-height:1.7">${esc(goal.name)}<br>${item.date} · ¥${fmt(item.amountCents)}${item.note?` · ${esc(item.note)}`:''}</p><p class="planning-note" style="margin:12px 0 0">撤销后会同步减少目标进度和对应月份的投入汇总。</p></div><div class="sheet-foot"><button class="danger-btn" data-action="delete-contribution" data-value="${goal.id}/${item.id}">确认撤销投入</button></div></div></div>`;
}
function deleteContribution(value){
  const[goalId,id]=splitContributionValue(value),index=decisions.goals.findIndex(item=>item.id===goalId);if(index<0)return;const old=decisions.goals[index],next=old.contributions.filter(item=>item.id!==id);if(next.length===old.contributions.length)return;
  decisions.goals[index]={...old,contributions:next,updatedAt:new Date().toISOString()};if(!saveDecisions()){decisions.goals[index]=old;return;}
  render();if(next.length)openContributionHistory(goalId);else closeModals();toast('投入记录已撤销');
}
function setGoalStatus(value){
  const slash=value.lastIndexOf('/'),id=value.slice(0,slash),status=value.slice(slash+1),index=decisions.goals.findIndex(item=>item.id===id);if(index<0||!GOAL_STATUSES[status])return;
  const old=decisions.goals[index];decisions.goals[index]={...old,status,updatedAt:new Date().toISOString()};
  if(!saveDecisions()){decisions.goals[index]=old;return;}
  render();toast(status==='paused'?'目标已暂停':status==='completed'?'目标已完成':'目标已重新启用');
}
// Only charge time to the undo action that is actually visible.
const pendingUndos=[];
let undoTimer=null,undoStarted=0;
function pauseUndo(){
  if(undoTimer===null)return;
  clearTimeout(undoTimer);undoTimer=null;
  pendingUndos.at(-1).remaining-=Date.now()-undoStarted;
}
function syncUndo(){
  const dialog=document.querySelector('#modals [role="dialog"]'),inline=dialog?.querySelector('#sheetUndo');
  const bar=document.getElementById('undoBar'),item=pendingUndos.at(-1);
  if(dialog&&!inline){pauseUndo();bar.innerHTML='';return;}
  if(inline)bar.innerHTML='';
  const target=inline||bar;
  if(!item){if(target.innerHTML)target.innerHTML='';return;}
  const view=item.outside?`<button data-action="view-saved" data-value="${item.record.date}">查看记录</button>`:'';
  const html=`<span>${esc(item.message)}</span>${view}<button id="toastUndo" data-action="undo-${item.type}">撤销</button>`;
  if(target.innerHTML!==html)target.innerHTML=html;
  if(undoTimer!==null)return;
  undoStarted=Date.now();
  undoTimer=setTimeout(()=>{undoTimer=null;pendingUndos.pop();syncUndo();setTimeout(syncLedgerWhenIdle,0);},Math.max(0,item.remaining));
}
function offerUndo(item){
  pauseUndo();
  pendingUndos.push({...item,remaining:item.type==='add'?5000:12000});
  syncUndo();
}
function removeUndos(matches){
  pauseUndo();
  for(let i=pendingUndos.length-1;i>=0;i--)if(matches(pendingUndos[i]))pendingUndos.splice(i,1);
  syncUndo();
}
function clearPendingUndos(){removeUndos(()=>true);}
function dismissAddedUndo(){removeUndos(item=>item.type==='add');}
// Recreate lists from live data, never from a saved copy of the old rows.
const recordTrail=[];
function rememberRecordParent(menuId){
  const sheet=document.querySelector('#modals .sheet');
  if(!sheet)return;
  const {day,project}=sheet.dataset;
  if(menuId||day||project)recordTrail.push({menuId,day,project,scrollTop:sheet.scrollTop});
}
function showParent({menuId,day,project,scrollTop}){
  modalDraftGuard=null;
  if(menuId)openRecordActions(menuId);
  else if(day)openDayDetails(day);
  else if(project)openProject(project);
  const sheet=document.querySelector('#modals .sheet');
  if(sheet)sheet.scrollTop=scrollTop;
}
function finishRecord(){
  if(recordTrail.at(-1)?.menuId)recordTrail.pop();
  if(recordTrail.length)showParent(recordTrail.pop());else closeModals();
}
function afterUndo(item,message){
  removeUndos(other=>other===item);
  const sheet=document.querySelector('#modals .sheet');
  render();
  if(sheet?.dataset.day||sheet?.dataset.project)showParent({...sheet.dataset,scrollTop:sheet.scrollTop});
  toast(message);
  setTimeout(syncLedgerWhenIdle,0);
}
function openRecordActions(id){
  const record=state.records.find(item=>item.id===id);if(!record)return;const spendingType=getSpendingType(record.spendingType),beneficiary=BENEFICIARIES[record.beneficiaryId]||'未标注';
  const content=`<div class="record-action-list"><button data-action="copy-record" data-value="${record.id}">复制为新记录</button><button data-action="edit-record" data-value="${record.id}">编辑这笔记录</button><button class="danger" data-action="delete-record" data-value="${record.id}">删除，可在 12 秒内撤销</button></div>`;
  document.getElementById('modals').innerHTML=`<div class="overlay" data-action="close-overlay"><div class="sheet" role="dialog" aria-modal="true" aria-label="管理记录"><div class="sheet-head"><div class="r1"><div><h3>${record.note?esc(record.note):esc(spendingType.name)}</h3><p style="font-size:12px;color:#82636f;margin-top:3px">${record.date} · ¥${fmt(record.amountCents)} · ${esc(spendingType.name)} · ${esc(beneficiary)}</p></div><button class="x" data-action="close-modal" aria-label="关闭">✕</button></div></div><div class="sheet-body">${content}</div></div></div>`;document.body.style.overflow='hidden';
}
function delRec(id){
  const index=state.records.findIndex(r=>r.id===id);if(index<0)return;
  const record=state.records[index];
  const next=state.records.filter(r=>r.id!==id);
  if(!persist(next))return;
  removeUndos(item=>item.record?.id===id);
  state.records=next;finishRecord();render();
  offerUndo({type:'delete',record,index,message:`已删除 ¥${fmt(record.amountCents)}`});
}
function undoDelete(){
  const item=pendingUndos.at(-1);if(item?.type!=='delete'||state.records.some(record=>record.id===item.record.id))return;
  const next=[...state.records];next.splice(Math.min(item.index,next.length),0,item.record);
  if(!persist(next,{undo:true}))return;
  state.records=next;
  if(decisions.noSpendDates.includes(item.record.date))persistNoSpendState(item.record.date,false);
  afterUndo(item,'已恢复记录');
}
function undoAdd(){
  const item=pendingUndos.at(-1);if(item?.type!=='add')return;
  const next=state.records.filter(record=>record.id!==item.record.id);
  if(next.length===state.records.length||!persist(next,{undo:true}))return;
  state.records=next;
  if(item.removedNoSpend&&!next.some(record=>record.date===item.record.date))persistNoSpendState(item.record.date,true);
  afterUndo(item,'已撤销刚才的记录');
}
function openCalendarDay(date){
  if(!validDate(date))return;
  if(state.records.some(record=>record.date===date))openDayDetails(date);
  else if(date>todayStr())toast('未来日期暂不记账');
  else openRecordForm(null,{date});
}
function openDayDetails(date){
  const records=state.records.filter(record=>record.date===date).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)),total=records.reduce((sum,record)=>sum+record.amountCents,0),label=dateFromString(date).toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'});
  const rows=records.map(recordRow).join('');
  document.getElementById('modals').innerHTML=`<div class="overlay" data-action="close-overlay"><div class="sheet" role="dialog" aria-modal="true" aria-label="当日支出" data-day="${date}"><div id="sheetUndo" class="undo-bar" aria-live="polite"></div><div class="sheet-head"><div class="r1"><div><h3>${icon('calendar')}${label}</h3><p style="font-size:12px;color:#82636f;margin-top:3px">${records.length} 笔支出</p></div><button class="x" data-action="close-modal" aria-label="关闭">✕</button></div></div><div class="sheet-body"><div class="day-sheet-total">当日支出<b>¥${fmt(total)}</b></div>${rows}</div>${date>todayStr()?'<p class="sheet-foot planning-note">未来日期仅供纠错，请点选记录修改日期。</p>':`<div class="sheet-foot"><button class="save-btn e" data-action="add-for-date" data-value="${date}">＋ 再记一笔</button></div>`}</div></div>`;document.body.style.overflow='hidden';document.querySelector('#modals .x').focus({preventScroll:true});
}
function persistNoSpendState(date,confirmed){
  const oldDates=decisions.noSpendDates,exists=oldDates.includes(date);if(exists===confirmed)return true;
  decisions.noSpendDates=confirmed?[...oldDates,date].sort():oldDates.filter(item=>item!==date);if(saveDecisions())return true;decisions.noSpendDates=oldDates;return false;
}
function toggleFormNoSpend(){
  const date=recordFormDate();if(!validDate(date)||date>todayStr())return;if(state.records.some(record=>record.date===date)){toast('这天已有支出，不能标记无支出');return;}
  const exists=decisions.noSpendDates.includes(date),amount=document.getElementById('fAmt'),note=document.getElementById('fNote'),hasDraft=!exists&&!!((amount&&amount.value.trim())||(note&&note.value.trim()));
  if(hasDraft&&!form.noSpendArmed){form.noSpendArmed=true;refreshNoSpendButton();toast('已填写内容，再次点击将放弃并确认无支出');return;}
  if(!persistNoSpendState(date,!exists))return;
  removeUndos(item=>item.date===date);
  selectSavedDate(date);
  if(exists){form.noSpendArmed=false;refreshNoSpendButton();toast('已取消无支出确认');}else finishRecord();
  render();
  offerUndo({type:'no-spend',date,wasConfirmed:exists,message:exists?'已取消无支出确认':`${Number(date.slice(8))} 日已确认无支出`});
}
function undoNoSpend(){
  const item=pendingUndos.at(-1);if(item?.type!=='no-spend')return;
  if(!persistNoSpendState(item.date,item.wasConfirmed))return;
  afterUndo(item,'已恢复无支出状态');
}
function selectSavedDate(date){
  if(state.tab!=='home'||recordTrail.some(view=>view.day))return;
  state.calendarAnchor=date;const selected=dateFromString(date);
  state.year=selected.getFullYear();state.month=selected.getMonth();
}

/* ============ 记账弹窗 ============ */
const QUICK_SCENE_LIMIT=6;
const RECORD_KEYBOARD_OPEN_GAP=140,RECORD_KEYBOARD_CLOSE_GAP=80;
let renderedQuickScenes=[],renderedNoteSuggestions=[];
let recordViewportBaseline=0,recordKeyboardSeen=false;
let form={id:null,date:'',spendingType:'',beneficiaryId:'family',projectId:'',projectTouched:false,projectPickerOpen:false,quickExpanded:false,noSpendArmed:false};
function todayStr(){const d=new Date();return`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
function recordFormDate(){const input=document.getElementById('fDate');return input?input.value:form.date||todayStr();}
function recordDateLabel(value){const date=dateFromString(value),week=['星期日','星期一','星期二','星期三','星期四','星期五','星期六'][date.getDay()];return`${value===todayStr()?'今天 · ':''}${date.getMonth()+1}月${date.getDate()}日 · ${week}`;}
function quickSceneVisible(scene){
  const beneficiary=prefs.beneficiaries.find(item=>item.id===scene.beneficiaryId&&item.active);if(!SPENDING_TYPES[scene.spendingType]||!beneficiary)return false;
  if(!scene.projectId)return true;const project=projectForId(scene.projectId);return projectAppliesOn(project,recordFormDate());
}
function renderRecordContext(){
  const container=document.getElementById('recordContext'),items=prefs.beneficiaries.filter(item=>item.active||(form.id&&item.id===form.beneficiaryId)),columns=items.length<=4?items.length:items.length<=6?3:items.length<=8?4:3;container.style.setProperty('--context-count',String(columns));container.className=`record-context count-${items.length}`;container.innerHTML=items.map(item=>`<button class="${form.beneficiaryId===item.id?'on':''}" aria-pressed="${form.beneficiaryId===item.id}" data-action="select-record-context" data-value="${item.id}" title="${esc(item.name)}"${item.active?'':' disabled'}>${esc(item.name)}${item.active?'':'<small>已停用</small>'}</button>`).join('');
}
function selectRecordContext(value){
  if(!prefs.beneficiaries.some(item=>item.id===value&&item.active))return;form.beneficiaryId=value;renderRecordContext();renderRecordSearchSummary();renderQuickChoices();syncRecordSaveButton();
}
function availableRecordProjects(){return decisions.projects.filter(project=>project.status==='active'||project.id===form.projectId);}
function renderRecordProject(){
  const container=document.getElementById('recordProject');if(!container)return;const projects=availableRecordProjects(),selected=projectForId(form.projectId),autoResolution=resolveAutoProject(decisions.projects,decisions.currentProjectId,recordFormDate()),hint=!selected&&autoResolution.reason==='ambiguous'?'<p class="planning-note record-project-hint">此日期有多个进行中的专项，请手动选择。</p>':'';
  if(!projects.length&&!selected){container.innerHTML='';return;}
  container.innerHTML=`<div class="record-project-row"><button class="record-project-chip ${selected?'on':''}" data-action="toggle-project-picker" aria-expanded="${form.projectPickerOpen}">${selected?`专项：${esc(selected.name)}`:'选择专项'}</button>${selected?`<button class="record-project-clear" data-action="select-record-project" data-value="" aria-label="取消关联 ${esc(selected.name)}">×</button>`:''}</div>${hint}<div class="record-project-picker ${form.projectPickerOpen?'':'hidden'}"><button class="${form.projectId?'':'on'}" data-action="select-record-project" data-value="">不关联专项</button>${projects.map(project=>`<button class="${form.projectId===project.id?'on':''}" data-action="select-record-project" data-value="${project.id}">${esc(project.name)}${project.id===decisions.currentProjectId?' · 当前':''}</button>`).join('')}</div>`;
}
function toggleProjectPicker(){form.projectPickerOpen=!form.projectPickerOpen;renderRecordProject();}
function selectRecordProject(value){
  if(value&&!availableRecordProjects().some(project=>project.id===value))return;form.projectId=value;form.projectTouched=true;form.projectPickerOpen=false;renderRecordProject();renderRecordSearchSummary();renderQuickChoices();syncRecordSaveButton();
}
function renderRecordSearchSummary(){
  document.getElementById('recordSceneFeedback').textContent='';
  const summary=document.getElementById('recordSearchSummary');if(!summary)return;const beneficiary=BENEFICIARIES[form.beneficiaryId]||'未标注',spendingType=getSpendingType(form.spendingType),project=projectForId(form.projectId);summary.textContent=[beneficiary,spendingType?spendingType.name:'未选属性',project?project.name:'无专项'].join(' · ');
}
function recordKeyboardViewportState(baseline,height,seen){
  const keyboardGap=Math.max(0,baseline-height),keyboardSeen=seen||keyboardGap>=RECORD_KEYBOARD_OPEN_GAP;return{keyboardSeen,keyboardClosed:seen&&keyboardGap<=RECORD_KEYBOARD_CLOSE_GAP};
}
function syncRecordViewport(){
  const overlay=document.querySelector('.record-overlay');if(!overlay)return;const viewport=window.visualViewport,height=viewport?viewport.height:window.innerHeight,top=viewport?viewport.offsetTop:0,sheet=overlay.querySelector('.record-sheet');overlay.style.setProperty('--record-viewport-height',`${Math.round(height)}px`);overlay.style.setProperty('--record-viewport-top',`${Math.round(top)}px`);
  // Let short screens scroll the form and suggestions together, keeping Save outside.
  const sticky=sheet.querySelector('.record-sticky'),footer=sheet.querySelector('.record-save-foot');
  sheet.classList.toggle('compact',sheet.clientHeight-sticky.offsetHeight-footer.offsetHeight<100);
  const input=document.activeElement;
  if(input?.id==='fAmt'||input?.id==='fNote'){
    const body=sheet.querySelector('.record-content'),bounds=body.getBoundingClientRect(),field=input.getBoundingClientRect();
    if(field.bottom>bounds.bottom)body.scrollTop+=field.bottom-bounds.bottom+12;
    else if(field.top<bounds.top)body.scrollTop-=bounds.top-field.top+12;
  }
  if(!sheet.classList.contains('note-search-mode')){
    if(document.activeElement?.id!=='fAmt')recordViewportBaseline=height;
    recordKeyboardSeen=false;return;
  }
  const keyboardState=recordKeyboardViewportState(recordViewportBaseline,height,recordKeyboardSeen);recordKeyboardSeen=keyboardState.keyboardSeen;
  if(keyboardState.keyboardClosed){recordKeyboardSeen=false;const note=document.getElementById('fNote');if(note===document.activeElement)note.blur();setRecordNoteSearchMode(false);}
}
function setRecordNoteSearchMode(active){
  const sheet=document.querySelector('.record-sheet');if(!sheet)return;if(active&&!sheet.classList.contains('note-search-mode'))recordKeyboardSeen=false;sheet.classList.toggle('note-search-mode',active);if(active){form.projectPickerOpen=false;renderRecordProject();renderRecordSearchSummary();const scrollBody=sheet.querySelector('.record-scroll-body');if(scrollBody)scrollBody.scrollTop=0;}else recordKeyboardSeen=false;syncRecordViewport();
}
function openRecordForm(id=null,preset=null){
  if(storageLocked){toast(upgradeRequired?'请先导入转换后的 v5 完整备份':'请先处理数据救援');return;}
  if(!id)dismissAddedUndo();
  const record=id?state.records.find(r=>r.id===id):null;
  const source=record||preset;
  form.id=record?record.id:null;
  const sourceDate=source&&validDate(source.date||'')?source.date:todayStr(),sourceProject=source&&projectForId(source.projectId),autoProject=!record&&!sourceProject?autoProjectForDate(sourceDate):null,sourceBeneficiary=prefs.beneficiaries.find(item=>item.id===(source&&source.beneficiaryId)&&(record||item.active)),defaultBeneficiary=prefs.beneficiaries.find(item=>item.id===prefs.defaultBeneficiaryId&&item.active)||prefs.beneficiaries.find(item=>item.id==='family');
  form.date=sourceDate;form.projectId=sourceProject?sourceProject.id:autoProject?autoProject.id:'';form.beneficiaryId=sourceBeneficiary?sourceBeneficiary.id:defaultBeneficiary.id;form.spendingType=source&&SPENDING_TYPES[source.spendingType]?source.spendingType:'';form.projectTouched=false;form.projectPickerOpen=false;form.quickExpanded=false;form.noSpendArmed=false;
  const hasDateRecords=state.records.some(item=>item.date===sourceDate),confirmedNoSpend=decisions.noSpendDates.includes(sourceDate),noSpendAction=!record&&!hasDateRecords?`<button class="record-no-spend ${confirmedNoSpend?'on':''}" id="noSpendButton" data-action="toggle-form-no-spend">${confirmedNoSpend?'取消确认':'✓ 无支出'}</button>`:'',dateMarkup=record?`<div class="record-date-edit"><label for="fDate">日期</label><input id="fDate" type="date" max="${todayStr()}" value="${sourceDate}"></div>`:`<div class="record-date-tag">${recordDateLabel(sourceDate)}</div>`;
  const h=`<div class="overlay record-overlay" data-action="close-overlay"><div class="sheet record-sheet" role="dialog" aria-modal="true" aria-label="${record?'修改记录':'新增记录'}">
    <div class="record-content"><div class="record-sticky"><div class="sheet-head"><div class="r1"><div><h3>${record?'修改支出':'快速记账'}</h3>${record?'':dateMarkup}</div><div class="record-head-actions">${noSpendAction}<button class="x" data-action="close-modal" aria-label="关闭">✕</button></div></div></div>
    <div class="record-sticky-body">${record?dateMarkup:''}
      <div class="field record-context-field"><label>获益方 <span class="field-help">多人共同受益时选“共同”</span></label><div class="record-context" id="recordContext"></div></div>
      <div class="field record-type-field"><label>支出属性 <span class="field-help">必选</span></label><div class="spending-type-choices" id="spendingTypeChoices"></div><div class="record-type-hint" id="recordTypeHint" role="status"></div></div>
      <div class="record-search-summary" id="recordSearchSummary" role="status"></div>
      <div class="record-main"><div class="field"><label for="fAmt">金额</label><div class="amount-box e"><span class="y">¥</span><input id="fAmt" type="number" inputmode="decimal" step="0.01" min="0.01" placeholder="0.00" value="${source&&source.amountCents?(source.amountCents/100).toFixed(2):''}"></div></div><div class="field"><label for="fNote">备注／搜索</label><input id="fNote" type="text" maxlength="40" enterkeyhint="done" placeholder="例如午餐" value="${source?esc(source.note||''):''}"><div class="record-note-hint" id="recordNoteHint" role="status"></div><div class="record-note-suggestions" id="recordNoteSuggestions" role="listbox" aria-label="历史备注建议" hidden></div></div></div>
      <div id="recordProject"></div></div></div>
    <div class="sheet-body record-scroll-body">
      <div class="field" id="quickField"><label>沿用上次的记账方式</label><div class="quick-picks" id="quickPicks"></div><button class="quick-picks-more" id="quickPicksMore" data-action="toggle-quick-scenes"></button></div>
    </div></div><div class="sheet-foot record-save-foot"><div class="record-scene-feedback" id="recordSceneFeedback" role="status"></div><button class="save-btn e" id="recordSaveButton" data-action="save-record"></button></div>
  </div></div>`;
  document.getElementById('modals').innerHTML=h;document.body.style.overflow='hidden';recordViewportBaseline=0;recordKeyboardSeen=false;
  renderRecordContext();renderRecordProject();renderRecordSearchSummary();renderSpendingTypeChoices();renderSpendingTypeHint();renderRecordNoteHint();renderRecordNoteSuggestions();renderQuickChoices();syncRecordSaveButton();refreshNoSpendButton();syncRecordViewport();document.querySelector('#modals .x').focus({preventScroll:true});const initialRecordDraft=recordDraftSnapshot();modalDraftGuard=()=>recordDraftSnapshot()!==initialRecordDraft;
}
function renderQuickChoices(){
  const input=document.getElementById('fNote'),query=input?input.value:'',all=rankQuickRecordScenes(quickRecordScenes(state.records).filter(quickSceneVisible),query,form.beneficiaryId,form.projectId),values=form.quickExpanded?all:all.slice(0,QUICK_SCENE_LIMIT);
  renderedQuickScenes=all;
  const field=document.getElementById('quickField');
  if(!values.length){if(query.trim()){field.hidden=false;document.getElementById('quickPicks').innerHTML=`<div class="quick-empty">没有历史匹配，将把“${esc(query.trim())}”作为新备注保存</div>`;document.getElementById('quickPicksMore').style.display='none';}else field.hidden=true;return;}
  field.hidden=false;
  document.getElementById('quickPicks').innerHTML=values.map(scene=>{const index=all.indexOf(scene),spendingType=getSpendingType(scene.spendingType),project=projectForId(scene.projectId),beneficiary=BENEFICIARIES[scene.beneficiaryId]||'未标注',title=scene.note||spendingType.name,detail=[spendingType.name,project&&project.name,beneficiary].filter(Boolean).join(' · ');return`<button data-action="select-quick-scene" data-value="${index}" title="${esc(title+' · '+detail)}"><span class="quick-count ${scene.count===1?'single':''}" aria-label="使用 ${scene.count} 次">${scene.count}</span><b>${esc(title)}</b><span class="quick-detail">${esc(detail)}</span></button>`;}).join('');
  const more=document.getElementById('quickPicksMore');more.style.display=all.length>QUICK_SCENE_LIMIT?'block':'none';more.textContent=form.quickExpanded?'收起快捷记录':`展开更多（${all.length-QUICK_SCENE_LIMIT}）`;
}
function renderRecordNoteSuggestions(){
  const container=document.getElementById('recordNoteSuggestions'),input=document.getElementById('fNote');if(!container||!input)return;const query=input.value.trim(),normalizedQuery=normalizeQuickQuery(query);renderedNoteSuggestions=normalizedQuery?noteSuggestions(state.records,query,4).filter(item=>normalizeQuickQuery(item.note)!==normalizedQuery).slice(0,3):[];
  if(!renderedNoteSuggestions.length){container.hidden=true;container.innerHTML='';return;}
  container.hidden=false;container.innerHTML=`<span class="record-note-suggestion-title">只填备注</span>${renderedNoteSuggestions.map((item,index)=>`<button type="button" role="option" data-action="select-note-suggestion" data-value="${index}" aria-label="只填备注 ${esc(item.note)}，${item.count} 次" title="${esc(item.note)}">${esc(item.note)}<span>${item.count}</span></button>`).join('')}`;
}
function applyNoteSuggestion(value){
  const item=renderedNoteSuggestions[Number(value)],input=document.getElementById('fNote');if(!item||!input)return;input.value=item.note;renderRecordNoteHint();renderRecordNoteSuggestions();renderQuickChoices();syncRecordSaveButton();}
function toggleQuickScenes(){form.quickExpanded=!form.quickExpanded;renderQuickChoices();}
function applyQuickScene(value){
  const scene=renderedQuickScenes[Number(value)];if(!scene||!quickSceneVisible(scene)){toast('这条快捷记录当前不可用');renderQuickChoices();return;}
  const changed=form.beneficiaryId!==scene.beneficiaryId||form.spendingType!==scene.spendingType||form.projectId!==scene.projectId;
  form.spendingType=scene.spendingType;form.beneficiaryId=scene.beneficiaryId;form.projectId=scene.projectId;form.projectTouched=true;
  const note=document.getElementById('fNote');if(note)note.value=scene.note;
  renderRecordContext();renderRecordProject();renderRecordSearchSummary();renderSpendingTypeChoices();renderSpendingTypeHint();renderRecordNoteHint();renderRecordNoteSuggestions();renderQuickChoices();syncRecordSaveButton();
  if(changed)document.getElementById('recordSceneFeedback').textContent='已沿用「'+document.getElementById('recordSearchSummary').textContent+'」';
  if(note)note.blur();setRecordNoteSearchMode(false);
}
function renderSpendingTypeChoices(){
  const container=document.getElementById('spendingTypeChoices');if(!container)return;container.innerHTML=SPENDING_TYPE_IDS.map(id=>{const item=SPENDING_TYPES[id],on=form.spendingType===id;return`<button class="${on?'on':''}" aria-pressed="${on}" aria-label="${item.name}：${item.description}，例如${item.examples}" title="${item.description}，例如${item.examples}" style="--type-color:var(--${id})" data-action="select-spending-type" data-value="${id}">${icon(id)}<b>${item.name}</b></button>`;}).join('');
}
function renderSpendingTypeHint(){
  const container=document.getElementById('recordTypeHint');if(!container)return;const item=getSpendingType(form.spendingType);container.textContent=item?`${item.name}：${item.description}。例如：${item.examples}。`:'选择一项，查看适用场景和示例。';
}
function renderRecordNoteHint(){
  const container=document.getElementById('recordNoteHint'),input=document.getElementById('fNote');if(!container||!input)return;const raw=input.value.trim().replace(/\s+/g,' '),label=noteAnalysisLabel(raw);container.textContent=raw&&label!==raw?`建议统一为“${label}”，只用于月结归并，原备注会保留。`:'';
}
function refreshProjectForDate(){
  const date=recordFormDate();form.date=date;refreshNoSpendButton();if(form.id||form.projectTouched){renderQuickChoices();syncRecordSaveButton();return;}
  const autoProject=autoProjectForDate(date);
  form.projectId=autoProject?autoProject.id:'';renderRecordProject();renderRecordSearchSummary();renderQuickChoices();syncRecordSaveButton();
}
function refreshNoSpendButton(){const button=document.getElementById('noSpendButton');if(!button)return;const date=recordFormDate(),confirmed=decisions.noSpendDates.includes(date);button.classList.toggle('on',confirmed);button.classList.toggle('armed',form.noSpendArmed);button.setAttribute('aria-pressed',String(confirmed));button.textContent=confirmed?'取消确认':form.noSpendArmed?'再次确认':'✓ 无支出';}
function selectSpendingType(value){if(!SPENDING_TYPES[value])return;form.spendingType=value;renderSpendingTypeChoices();renderSpendingTypeHint();renderRecordSearchSummary();syncRecordSaveButton();}
function parsedRecordAmount(){
  const input=document.getElementById('fAmt');if(!input)return null;const raw=input.value.trim();if(!/^\d+(?:\.\d{1,2})?$/.test(raw))return null;const cents=Math.round(Number(raw)*100);return Number.isSafeInteger(cents)&&cents>0?cents:null;
}
function syncRecordSaveButton(){
  const button=document.getElementById('recordSaveButton');if(!button)return;
  const input=document.getElementById('fAmt'),cents=parsedRecordAmount();
  const invalid=cents===null&&!!(input.value||input.validity?.badInput);
  input.setAttribute('aria-invalid',String(invalid));
  const date=form.id&&document.getElementById('fDate'),invalidDate=date&&(!validDate(date.value)||date.value>todayStr());
  if(date)date.setAttribute('aria-invalid',String(invalidDate));
  const target=cents===null?'fAmt':!SPENDING_TYPES[form.spendingType]?'spendingTypeChoices':invalidDate?'fDate':'';
  button.dataset.target=target;
  if(target==='fAmt')button.textContent=invalid?'请输入正数，最多两位小数':'输入金额';
  else if(target==='spendingTypeChoices')button.textContent='选择支出属性';
  else if(target==='fDate')button.textContent='选择今天或更早的日期';
  else button.textContent=`${form.id?'保存修改':'保存支出'} ¥${fmt(cents)}`;
  return target;
}
function handleRecordSave(){
  const target=syncRecordSaveButton();
  if(!target){doSave();return;}
  setRecordNoteSearchMode(false);
  const field=document.getElementById(target);
  const control=target==='spendingTypeChoices'?field.querySelector('button'):field;
  control.focus({preventScroll:true});
  field.scrollIntoView({block:'nearest'});
}
function readAmount(){
  const amountCents=parsedRecordAmount();
  if(amountCents===null){toast('请输入正数，最多两位小数');return false;}
  return amountCents;
}
function doSave(){
  const amountCents=readAmount();if(amountCents===false)return;
  const date=recordFormDate();form.date=date;
  if(!validDate(date)||date>todayStr()){toast(date>todayStr()?'不能记录未来支出':'请输入正确的日期');return;}
  const note=document.getElementById('fNote').value.trim().replace(/\s+/g,' ').slice(0,40);
  const projectId=projectForId(form.projectId)?form.projectId:'';
  const nowIso=new Date().toISOString(),old=form.id?state.records.find(r=>r.id===form.id):null;
  if(!SPENDING_TYPES[form.spendingType]){toast('请选择支出属性');return;}
  const record={id:old?old.id:uuid(),date,spendingType:form.spendingType,amountCents,note,projectId,beneficiaryId:form.beneficiaryId,
    createdAt:old?old.createdAt:nowIso,updatedAt:nowIso};
  const next=old?state.records.map(r=>r.id===old.id?record:r):[...state.records,record];
  if(!persist(next))return;
  state.records=next;
  const removedNoSpend=decisions.noSpendDates.includes(date);if(removedNoSpend){const oldDates=decisions.noSpendDates;decisions.noSpendDates=oldDates.filter(item=>item!==date);if(!saveDecisions())decisions.noSpendDates=oldDates;}
  state.openYears[date.slice(0,4)]=true;state.openMonths[date.slice(0,7)]=true;
  selectSavedDate(date);
  removeUndos(item=>item.date===date||item.record?.id===record.id);
  finishRecord();render();
  if(old){toast('修改已保存');return;}
  const outside=state.tab==='details'&&!filterRecords([record],state.filters).length;
  offerUndo({type:'add',record,removedNoSpend,outside,message:outside?'已记录到今天':`已记录 ¥${fmt(record.amountCents)}`});
}
function copyRecord(id){
  const record=state.records.find(item=>item.id===id);
  // A copy is a new expense. Resolve its project the same way as any entry for today.
  if(record)openRecordForm(null,{...record,date:todayStr(),projectId:''});
}
let modalReturnFocus=null;
let modalDraftGuard=null;
function modalInputSnapshot(ids){return JSON.stringify(ids.map(id=>{const element=document.getElementById(id);return element?element.value:null;}));}
function guardModalInputs(ids){const initial=modalInputSnapshot(ids);modalDraftGuard=()=>modalInputSnapshot(ids)!==initial;}
function recordDraftSnapshot(){
  const amount=document.getElementById('fAmt'),note=document.getElementById('fNote');
  return JSON.stringify({date:recordFormDate(),spendingType:form.spendingType,beneficiaryId:form.beneficiaryId,projectId:form.projectId,amount:amount?amount.value:'',note:note?note.value:''});
}
function requestCloseModals(){
  if(modalDraftGuard&&modalDraftGuard()&&!confirm('放弃未保存的内容？'))return false;
  if(recordTrail.length){showParent(recordTrail.pop());return true;}
  closeModals();return true;
}
function requestModalTransition(next){if(modalDraftGuard&&modalDraftGuard()&&!confirm('放弃未保存的内容？'))return false;modalDraftGuard=null;next();return true;}
function syncModalState(){
  const modals=document.getElementById('modals'),app=document.getElementById('app'),dialog=modals.querySelector('[role="dialog"]'),hasModal=!!dialog;
  app.inert=hasModal;document.body.classList.toggle('modal-open',hasModal);document.body.style.overflow=hasModal?'hidden':'';
  syncUndo();
  if(hasModal){
    if(recordTrail.length){
      const back=dialog.querySelector('.x');
      if(back&&!back.classList.contains('back')){back.classList.add('back');back.setAttribute('aria-label','返回上一级');back.textContent='‹';}
    }
    if(!modalReturnFocus&&document.activeElement instanceof HTMLElement&&!modals.contains(document.activeElement))modalReturnFocus=document.activeElement;
    if(!dialog.contains(document.activeElement)){const initial=dialog.querySelector('.x,button,input,select,textarea');if(initial)initial.focus({preventScroll:true});}
  }
}
function closeModals(){
  recordTrail.length=0;
  const previous=modalReturnFocus,action=previous&&previous.dataset?previous.dataset.action:'',value=previous&&previous.dataset?previous.dataset.value:'';
  modalDraftGuard=null;
  document.getElementById('modals').innerHTML='';syncModalState();
  const restore=()=>{const replacement=action?[...document.querySelectorAll(`[data-action="${action}"]`)].find(item=>(item.dataset.value||'')===(value||'')):null,target=replacement||previous;if(target&&document.contains(target))target.focus({preventScroll:true});};
  restore();setTimeout(restore,0);
  modalReturnFocus=null;
  syncUpdateUI();
  setTimeout(syncLedgerWhenIdle,0);
}

/* ============ 家庭成员管理 ============ */
let beneficiaryEditorId='';
function cloneSettings(){return JSON.parse(JSON.stringify(prefs));}
function persistBeneficiaryChange(previous,message){if(!saveSettings()){prefs=previous;refreshDerivedSettings(prefs);return false;}modalDraftGuard=null;render();openBeneficiaryManager();toast(message);return true;}
function openBeneficiaryManager(){
  const active=prefs.beneficiaries.filter(item=>item.active),inactive=prefs.beneficiaries.filter(item=>!item.active),rows=active.map((item,index)=>`<div class="category-manage-sub"><span class="name">${esc(item.name)}<span class="meta">${item.id===prefs.defaultBeneficiaryId?'默认获益方':item.kind==='shared'?'家庭共同':'家庭成员'}</span></span><div class="category-manage-actions"><button data-action="move-beneficiary" data-value="${item.id}/-1"${index===0?' disabled':''} aria-label="上移 ${esc(item.name)}">↑</button><button data-action="move-beneficiary" data-value="${item.id}/1"${index===active.length-1?' disabled':''} aria-label="下移 ${esc(item.name)}">↓</button>${item.id===prefs.defaultBeneficiaryId?'':`<button data-action="set-default-beneficiary" data-value="${item.id}">设为默认</button>`}<button data-action="open-beneficiary-name" data-value="${item.id}">改名</button>${item.kind==='shared'?'':`<button data-action="toggle-beneficiary" data-value="${item.id}">停用</button>`}</div></div>`).join('');
  const inactiveRows=inactive.length?`<div class="inactive-list"><div class="planning-note" style="margin:0 0 4px">已停用成员</div>${inactive.map(item=>`<div class="inactive-row"><span>${esc(item.name)}</span><button data-action="toggle-beneficiary" data-value="${item.id}">恢复</button></div>`).join('')}</div>`:'';
  document.getElementById('modals').innerHTML=`<div class="overlay" data-action="close-overlay"><div class="sheet" role="dialog" aria-modal="true" aria-label="家庭成员管理"><div class="sheet-head"><div class="r1"><div><h3>家庭成员</h3><p style="font-size:12px;color:#82636f;margin-top:3px">顺序会同步到快速记账；最多启用 8 个获益方</p></div><button class="x" data-action="close-modal" aria-label="关闭">✕</button></div></div><div class="sheet-body"><section class="category-manage-group"><div class="category-manage-subs">${rows}</div><button class="category-manage-add" data-action="open-beneficiary-name" data-value="">＋ 新增家庭成员</button></section>${inactiveRows}<p class="planning-note" style="margin:12px 0 0">“共同”不能停用；停用成员仍保留在历史账目和完整备份中。</p></div></div></div>`;document.body.style.overflow='hidden';document.querySelector('#modals .x').focus({preventScroll:true});
}
function openBeneficiaryNameForm(id=''){const member=id?prefs.beneficiaries.find(item=>item.id===id):null;if(id&&!member)return;beneficiaryEditorId=id;const title=member?'修改成员名称':'新增家庭成员';document.getElementById('modals').innerHTML=`<div class="overlay" data-action="close-overlay"><div class="sheet" role="dialog" aria-modal="true" aria-label="${title}"><div class="sheet-head"><div class="r1"><h3>${title}</h3><button class="x back" data-action="open-beneficiary-manager" aria-label="返回家庭成员">‹</button></div></div><div class="sheet-body"><div class="field"><label for="beneficiaryName">成员名称</label><input id="beneficiaryName" type="text" maxlength="6" value="${member?esc(member.name):''}" placeholder="1 至 6 个字"></div></div><div class="sheet-foot"><button class="save-btn e" data-action="save-beneficiary-name">保存</button></div></div></div>`;document.body.style.overflow='hidden';document.getElementById('beneficiaryName').focus({preventScroll:true});guardModalInputs(['beneficiaryName']);}
function saveBeneficiaryName(){const name=document.getElementById('beneficiaryName').value.trim().slice(0,6);if(!name){toast('请输入成员名称');return;}if(prefs.beneficiaries.some(item=>item.id!==beneficiaryEditorId&&item.name===name)){toast('成员名称不能重复');return;}const previous=cloneSettings();if(beneficiaryEditorId){const member=prefs.beneficiaries.find(item=>item.id===beneficiaryEditorId);if(!member)return;member.name=name;}else{if(prefs.beneficiaries.filter(item=>item.active).length>=8){toast('最多启用 8 个获益方');return;}prefs.beneficiaries.push({id:uuid(),name,kind:'member',active:true});}beneficiaryEditorId='';persistBeneficiaryChange(previous,'家庭成员已保存');}
function moveBeneficiary(value){const slash=value.lastIndexOf('/'),id=value.slice(0,slash),direction=Number(value.slice(slash+1)),active=prefs.beneficiaries.filter(item=>item.active),member=prefs.beneficiaries.find(item=>item.id===id),position=active.indexOf(member),target=active[position+direction];if(!member||!target)return;const previous=cloneSettings(),from=prefs.beneficiaries.indexOf(member),to=prefs.beneficiaries.indexOf(target);prefs.beneficiaries.splice(from,1);prefs.beneficiaries.splice(to,0,member);persistBeneficiaryChange(previous,'成员顺序已更新');}
function toggleBeneficiary(id){const member=prefs.beneficiaries.find(item=>item.id===id);if(!member||member.kind==='shared')return;if(!member.active&&prefs.beneficiaries.filter(item=>item.active).length>=8){toast('最多启用 8 个获益方');return;}const previous=cloneSettings();member.active=!member.active;if(!member.active&&prefs.defaultBeneficiaryId===id)prefs.defaultBeneficiaryId='family';persistBeneficiaryChange(previous,member.active?'成员已恢复':'成员已停用');}
function setDefaultBeneficiary(id){if(!prefs.beneficiaries.some(item=>item.id===id&&item.active))return;const previous=cloneSettings();prefs.defaultBeneficiaryId=id;persistBeneficiaryChange(previous,'默认获益方已更新');}

/* ============ 备份 ============ */
function syncLedgerWhenIdle(){
  if(document.visibilityState==='hidden'||document.querySelector('#modals [role="dialog"]')||hasUndo())return;
  if(document.querySelector('.page input:focus,.page textarea:focus,.page select:focus')||
    [...document.querySelectorAll('.page input,.page textarea')].some(field=>field.defaultValue!==field.value)||
    [...document.querySelectorAll('.page option')].some(option=>option.selected!==option.defaultSelected))return;
  try{
    const meta=readBackupMeta();
    if(ledgerIsCurrent()){
      if(JSON.stringify(meta)!==JSON.stringify(backupMeta)){backupMeta=meta;render();}
      return;
    }
    storageReadError='';recoveryError='';recoveryDownloaded=false;
    prefs=readSettings();refreshDerivedSettings(prefs);
    decisions=readPlans();
    const latest=readStoredData(prefs,decisions);
    state.records=latest.records;upgradeRequired=latest.needsUpgrade;
    storageLocked=latest.locked||upgradeRequired;backupMeta=meta;pendingImport=null;
    reloadLocalDrafts();
    render();
  }catch(error){setPersistentError('读取其他页面的改动失败，请刷新页面：'+error.message);}
}
window.addEventListener('storage',event=>{
  if(event.key===null||LEDGER_KEYS.includes(event.key)||event.key===META_KEY)syncLedgerWhenIdle();
});
window.addEventListener('focus',syncLedgerWhenIdle);
window.addEventListener('pageshow',syncLedgerWhenIdle);
document.addEventListener('visibilitychange',syncLedgerWhenIdle);

function openDataManagement(){
  const backup=backupStatus(),upgrade=`<div class="rescue">检测到 schema v4 或更早版本的本地数据。v5 不会读取、覆盖或删除旧数据；可以导入转换后的 v5 备份，也可以保留旧数据并从空白 v5 账本开始。</div>`;document.getElementById('modals').innerHTML=`<div class="overlay" data-action="close-overlay"><div class="sheet" role="dialog" aria-modal="true" aria-label="数据管理"><div class="sheet-head"><div class="r1"><div><h3>数据管理</h3><p style="font-size:12px;color:#82636f;margin-top:3px">账目、家庭设置和规划都保存在当前浏览器</p></div><button class="x" data-action="close-modal" aria-label="关闭">✕</button></div></div><div class="sheet-body">${persistentNoticeMarkup()}${upgradeRequired?upgrade:storageLocked?'':`<p class="backup-status ${backup.warn?'warn':''}">${esc(backup.text)}</p>`}${storageLocked&&!upgradeRequired?`<div class="rescue">检测到数据异常：${esc(recoveryError)}。为避免覆盖原始内容，新增、编辑和删除已暂停。</div>`:''}<div class="backup"><button data-action="import-trigger">${icon('import')}导入 v5 备份</button>${!storageLocked?`<button data-action="export">${icon('export')}导出完整备份</button>`:''}${storageLocked&&!upgradeRequired?`<button data-action="open-recovery">数据救援</button>`:''}${upgradeRequired?`<button data-action="open-start-fresh">开始空白 v5 账本</button>`:''}${!storageLocked?`<button class="family-settings" data-action="open-beneficiary-manager">${icon('people')}家庭成员 ${icon('right')}</button>`:''}</div>${updatePanel()}</div></div></div>`;document.body.style.overflow='hidden';
  syncUpdateUI();
}
function openStartFresh(){document.getElementById('modals').innerHTML=`<div class="overlay" data-action="close-overlay"><div class="sheet" role="dialog" aria-modal="true" aria-label="开始空白 v5 账本"><div class="sheet-head"><div class="r1"><div><h3>开始空白 v5 账本</h3><p style="font-size:12px;color:#82636f;margin-top:3px">旧版本地数据会原样保留</p></div><button class="x back" data-action="open-data-management" aria-label="返回数据管理">‹</button></div></div><div class="sheet-body"><div class="rescue">新账本会从 0 笔支出和默认家庭设置开始。应用不会删除旧数据，但 v5 页面之后只读取新存储。</div><p style="font-size:13px;color:#82636f;line-height:1.7">如果还要保留历史账目，请先退出并使用一次性转换工具；确认不需要后再继续。</p></div><div class="sheet-foot"><button class="save-btn e" data-action="confirm-start-fresh">确认开始空白账本</button></div></div></div>`;document.body.style.overflow='hidden';document.querySelector('#modals .x').focus({preventScroll:true});}
function finishRestore(records,settings,plans,message){
  state.records=records;prefs=settings;decisions=plans;refreshDerivedSettings(prefs);
  pendingImport=null;storageLocked=false;upgradeRequired=false;storageReadError='';recoveryError='';recoveryDownloaded=false;backupMeta={};
  resetAfterRestore();
  try{localStorage.removeItem(META_KEY);}catch(error){setPersistentError('账本已恢复，但旧备份时间清除失败：'+error.message);}
  closeModals();render();toast(message);
}
function confirmStartFresh(){
  const settings=defaultSettings(),plans=defaultPlans();
  if(!upgradeRequired||!persistFullRestore([],settings,plans,true))return;
  finishRestore([],settings,plans,'空白 v5 账本已启用');
}
function downloadText(content,filename){
  try{
    const blob=new Blob([content],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download=filename;
    try{a.click();}finally{setTimeout(()=>URL.revokeObjectURL(url),0);}
    return true;
  }catch(error){setPersistentError('文件生成失败，请重试：'+error.message);return false;}
}
function exportData(prefix='完整账本备份',showToast=true){
  if(storageLocked||!requireCurrentLedger())return false;
  if(!downloadText(JSON.stringify(backupEnvelope(state.records,prefs,decisions),null,2),`${prefix}_${todayStr()}.json`))return false;
  if(showToast)toast('备份文件已生成');
  return true;
}
function openBackupSavedConfirmation(){
  const artifact=storageLocked?'账本原始数据':'导入前完整备份';
  document.getElementById('modals').innerHTML=`<div class="overlay" data-action="close-overlay"><div class="sheet" role="dialog" aria-modal="true" aria-label="确认备份已保存"><div class="sheet-head"><div class="r1"><div><h3>确认备份已保存</h3><p style="font-size:12px;color:#82636f;margin-top:3px">恢复前保护当前账本</p></div><button class="x back" data-action="open-import-preview" aria-label="返回导入预览">‹</button></div></div><div class="sheet-body"><p style="font-size:14px;color:#82636f;line-height:1.7">已生成「${artifact}」文件。请先在手机「文件」或浏览器下载记录中确认文件真实存在，再继续。</p><div class="rescue" style="margin-top:12px">确认后会立即用待导入文件完整替换当前账本。</div></div><div class="sheet-foot"><button class="save-btn e" data-action="confirm-backup-saved">已保存，继续恢复</button></div></div></div>`;
  document.body.style.overflow='hidden';
}
function startExport(){
  if(!exportData('完整账本备份',false))return;
  const meta={lastBackupAt:new Date().toISOString(),recordCount:state.records.length,settingsUpdatedAt:prefs.updatedAt,plansUpdatedAt:decisions.updatedAt};
  try{localStorage.setItem(META_KEY,JSON.stringify(meta));backupMeta=meta;}
  catch(error){closeModals();setPersistentError('备份已生成，但备份时间记录失败：'+error.message);return;}
  closeModals();render();toast('备份文件已生成');
}
function returnToImportPreview(){openImportPreview();}
function confirmBackupSaved(){
  applyImport('full',true);
}
function openRecovery(){
  document.getElementById('modals').innerHTML=`<div class="overlay" data-action="close-overlay"><div class="sheet" role="dialog" aria-modal="true" aria-label="数据救援"><div class="sheet-head"><div class="r1"><h3>数据救援</h3><button class="x" data-action="close-modal" aria-label="关闭">✕</button></div></div><div class="sheet-body"><div class="rescue">检测结果：${esc(recoveryError)}。当前成功读取 ${state.records.length} 笔有效记录。</div><p style="font-size:13px;color:#82636f;line-height:1.7">请先下载账目、家庭设置和规划的原始数据。此文件用于排查和救援，不能直接作为完整备份导入。确认已保存后，再用有效记录重建账本。</p></div><div class="sheet-foot"><div class="backup"><button data-action="download-recovery">⬇️ 下载原始数据</button><button data-action="accept-recovery">保留有效记录</button></div></div></div></div>`;
  document.body.style.overflow='hidden';
}
function downloadRecovery(showToast=true){
  if(!storageLocked||upgradeRequired||!requireCurrentLedger())return false;
  // Preserve all three v5 strings, including malformed JSON and valid related data.
  const rescue={schemaVersion:SCHEMA_VERSION,exportedAt:new Date().toISOString(),raw:Object.fromEntries(ledgerSnapshot)};
  recoveryDownloaded=downloadText(JSON.stringify(rescue,null,2),`账本原始数据_${todayStr()}.json`);
  if(recoveryDownloaded&&showToast)toast('请确认原始数据文件已保存');
  return recoveryDownloaded;
}
function acceptRecovery(){
  if(!recoveryDownloaded){toast('请先下载原始数据');return;}
  if(!confirm('请确认原始数据文件已经保存。继续将仅保留有效记录，替换本机异常账本。'))return;
  if(!persistFullRestore(state.records,prefs,decisions,true))return;
  finishRestore(state.records,prefs,decisions,'已用有效记录重建账本');
}
let pendingImport=null;
function parseBackup(parsed,name=''){
  if(!parsed||typeof parsed!=='object'||parsed.backupVersion!==BACKUP_VERSION||parsed.schemaVersion!==SCHEMA_VERSION)throw new Error('只支持完整备份 v5；旧备份请先使用一次性转换工具');
  const settings=normalizeSettings(parsed.settings),plans=normalizePlans(parsed.plans);
  if(!parsed.records||parsed.records.schemaVersion!==SCHEMA_VERSION||!Array.isArray(parsed.records.records))throw new Error('备份中的账目对象无效');
  const result=normalizeRecords(parsed.records.records,settings,plans);if(result.errors.length)throw new Error(`${result.errors[0]}，共 ${result.errors.length} 条异常`);
  const expenseCents=result.records.reduce((sum,item)=>sum+item.amountCents,0),summary=parsed.summary||{};
  if(summary.recordCount!==result.records.length||summary.expenseCents!==expenseCents)throw new Error('备份摘要与账目数据不一致');
  return {records:result.records,settings,plans,source:{name,format:'完整备份 v5',exportedAt:parsed.exportedAt||''}};
}
document.getElementById('importFile').addEventListener('change',function(e){
  const file=e.target.files[0];if(!file)return;const reader=new FileReader();
  reader.onload=ev=>{try{
    pendingImport=parseBackup(JSON.parse(ev.target.result),file.name);openImportPreview();
  }catch(error){setPersistentError('导入失败：'+error.message);}};
  reader.readAsText(file);e.target.value='';
});
function openImportPreview(){
  pendingImport.protected=false;
  const records=pendingImport.records,dates=records.map(r=>r.date).sort(),span=dates.length?`${dates[0]} 至 ${dates[dates.length-1]}`:'无记录';
  const expense=sumType(records);
  const exportedAt=pendingImport.source.exportedAt&&Number.isFinite(Date.parse(pendingImport.source.exportedAt))?new Date(pendingImport.source.exportedAt).toLocaleString('zh-CN'):'未提供';
  const settings=pendingImport.settings,plans=pendingImport.plans;
  document.getElementById('modals').innerHTML=`<div class="overlay" data-action="close-overlay"><div class="sheet" role="dialog" aria-modal="true" aria-label="确认导入"><div class="sheet-head"><div class="r1"><h3>确认完整恢复</h3><button class="x" data-action="close-modal" aria-label="关闭">✕</button></div></div><div class="sheet-body"><p style="font-size:13px;color:#82636f;line-height:1.7">文件：${esc(pendingImport.source.name)}<br>格式：${pendingImport.source.format}<br>导出时间：${exportedAt}<br>日期范围：${span}</p><div class="summary-grid"><div>支出记录<b>${records.length} 笔</b></div><div>支出合计<b>¥${fmt(expense)}</b></div><div>家庭成员<b>${settings.beneficiaries.length} 个</b></div><div>支出属性<b>4 种</b></div><div>正式专项<b>${plans.projects.length} 个</b></div><div>财务目标<b>${plans.goals.length} 个</b></div></div><p style="font-size:12px;color:#82636f;line-height:1.6;margin-top:12px">恢复会完整替换当前 v5 账目、家庭设置和规划。${storageLocked&&!upgradeRequired?'当前账本有异常，恢复前会先下载账本原始数据。此文件仅供救援，不能直接导入。请确认文件已保存后再继续。':upgradeRequired?'旧版账本会原样保留。':'当前已有 v5 数据时，会先生成保护备份，并在你确认文件已保存后继续。'}</p></div><div class="sheet-foot"><button class="save-btn e" data-action="apply-import" data-value="full">确认完整恢复</button></div></div></div>`;
  document.body.style.overflow='hidden';
}
function applyImport(mode,backupConfirmed=false){
  if(!pendingImport||mode!=='full'||!requireCurrentLedger())return;
  const rescue=storageLocked&&!upgradeRequired;
  if((rescue||state.records.length||hasCustomSettings()||hasDecisionData())&&(!backupConfirmed||!pendingImport.protected)){
    pendingImport.protected=rescue?downloadRecovery(false):exportData('导入前完整备份',false);
    if(pendingImport.protected)openBackupSavedConfirmation();
    return;
  }
  if(!persistFullRestore(pendingImport.records,pendingImport.settings,pendingImport.plans,true))return;
  finishRestore(pendingImport.records,pendingImport.settings,pendingImport.plans,`完整恢复成功，共 ${pendingImport.records.length} 笔`);
}
let toastTimer;
function hideToast(){clearTimeout(toastTimer);document.getElementById('toast').classList.remove('show');}
function toast(msg){
  hideToast();document.getElementById('toastMsg').textContent=msg;
  document.getElementById('toast').classList.add('show');
  toastTimer=setTimeout(hideToast,2200);
}
const ledgerWrites=new Set([
  'save-record','delete-record','toggle-form-no-spend','undo-add','undo-delete','undo-no-spend',
  'save-budget','clear-budget','copy-previous-budget','save-review','toggle-review-action',
  'save-project','set-current-project','set-project-status','save-goal','set-goal-status',
  'save-contribution','delete-contribution','save-beneficiary-name','move-beneficiary',
  'toggle-beneficiary','set-default-beneficiary','apply-import','confirm-backup-saved',
  'accept-recovery','confirm-start-fresh'
]);

document.addEventListener('click',event=>{
  const el=event.target.closest('[data-action]');if(!el)return;
  const action=el.dataset.action,value=el.dataset.value,hadModal=!!document.querySelector('#modals [role="dialog"]');
  if(action==='close-overlay'&&event.target!==el)return;
  const actions={
    'set-tab':()=>setTab(value),'shift':()=>shift(Number(value)),'go-today':goToday,'open-planning':openPlanning,'open-project-planning':openProjectPlanning,
    'open-project-form':()=>openProjectForm(),'edit-project':()=>openProjectForm(value),'save-project':saveProject,'open-project':()=>openProject(value),'open-project-actions':()=>openProjectActions(value),'set-current-project':()=>{closeModals();setCurrentProject(value);},'set-project-status':()=>{closeModals();setProjectStatus(value);},
    'set-planning-view':()=>setPlanningView(value),'open-goal-form':()=>openGoalForm(),'edit-goal':()=>openGoalForm(value),'save-goal':saveGoal,'open-goal-actions':()=>openGoalActions(value),
    'open-contribution':()=>openContribution(value),'open-contribution-history':()=>openContributionHistory(value),'edit-contribution':()=>{const ids=splitContributionValue(value);openContribution(ids[0],ids[1]);},
    'save-contribution':saveContribution,'confirm-delete-contribution':()=>confirmDeleteContribution(value),'delete-contribution':()=>deleteContribution(value),'set-goal-status':()=>{closeModals();setGoalStatus(value);},
    'save-review':saveReview,'toggle-review-action':()=>toggleReviewAction(value),
    'calendar-shift':()=>shiftCalendar(Number(value)),'calendar-view':()=>setCalendarView(value),'home-month':()=>shiftHomeMonth(Number(value)),'month-details':showMonthDetails,'open-calendar-day':()=>openCalendarDay(value),
    'toggle-year':()=>togY(value),'toggle-month':()=>togM(value),
    'toggle-filters':toggleFilters,'clear-filters':clearFilters,'save-budget':saveBudget,'clear-budget':clearBudget,'copy-previous-budget':copyPreviousBudget,
    'open-add':()=>openRecordForm(),'add-for-date':()=>openRecordForm(null,{date:value}),'open-record-actions':()=>openRecordActions(value),'edit-record':()=>openRecordForm(value),'copy-record':()=>copyRecord(value),'delete-record':()=>delRec(value),
    'undo-delete':undoDelete,'undo-add':undoAdd,'undo-no-spend':undoNoSpend,'close-modal':requestCloseModals,'close-overlay':requestCloseModals,
    'select-record-context':()=>selectRecordContext(value),'select-record-project':()=>selectRecordProject(value||''),'toggle-project-picker':toggleProjectPicker,'select-spending-type':()=>selectSpendingType(value),'select-quick-scene':()=>applyQuickScene(value),'select-note-suggestion':()=>applyNoteSuggestion(value),'toggle-quick-scenes':toggleQuickScenes,
    'toggle-form-no-spend':toggleFormNoSpend,'save-record':handleRecordSave,
    'view-saved':()=>openDayDetails(value),'recover-draft':()=>recoverDraft(value),
    'toggle-gaps':()=>{state.reviewGaps=state.reviewGaps===monthKey()?'':monthKey();render();},
    'check-update':checkForUpdate,'apply-update':applyUpdate,
    'open-data-management':openDataManagement,'open-start-fresh':openStartFresh,'confirm-start-fresh':confirmStartFresh,
    'open-beneficiary-manager':()=>requestModalTransition(openBeneficiaryManager),'open-beneficiary-name':()=>openBeneficiaryNameForm(value),'save-beneficiary-name':saveBeneficiaryName,'move-beneficiary':()=>moveBeneficiary(value),'toggle-beneficiary':()=>toggleBeneficiary(value),'set-default-beneficiary':()=>setDefaultBeneficiary(value),
    'export':startExport,'confirm-backup-saved':confirmBackupSaved,'open-import-preview':()=>requestModalTransition(returnToImportPreview),'import-trigger':()=>document.getElementById('importFile').click(),
    'apply-import':()=>applyImport(value),'open-recovery':openRecovery,'download-recovery':()=>downloadRecovery(),
    'accept-recovery':acceptRecovery,'dismiss-persistent-notice':clearPersistentError
  };
  if(!actions[action])return;
  if(document.querySelector('.toast.show'))hideToast();
  if(hadModal&&(action==='open-record-actions'||action==='add-for-date'))rememberRecordParent();
  if(!storageLocked&&(action==='edit-record'||action==='copy-record'))rememberRecordParent(value);
  const focused=document.activeElement===el;
  if(navigator.locks&&ledgerWrites.has(action)&&!(action==='save-record'&&syncRecordSaveButton())){
    // Read and write the ledger in one turn of this origin's lock. A double
    // tap may have already closed the original dialog by the time we run.
    navigator.locks.request('cassie-ledger-v5-write',()=>{
      if(el.isConnected&&el.dataset.action===action)actions[action]();
    }).catch(error=>setPersistentError('操作未完成，请核对后重试：'+error.message));
    return;
  }
  actions[action]();
  if(!hadModal&&document.querySelector('#modals [role="dialog"]'))modalReturnFocus=el;
  if(hadModal&&focused&&!el.isConnected&&action.startsWith('select-')){
    const next=[...document.querySelectorAll('#modals [data-action]')].find(item=>item.dataset.action===action&&item.dataset.value===value);
    next?.focus({preventScroll:true});
  }
});
document.addEventListener('input',event=>{if(event.target.id==='budgetAvailable'||event.target.id==='budgetTotal')saveBudgetDraft();});
document.addEventListener('submit',event=>{if(event.target.id==='filterForm'){event.preventDefault();applyFilters();}});
document.addEventListener('change',event=>{if(event.target.id==='fDate')refreshProjectForDate();if(event.target.id==='filterRange')syncCustomDateFields();if(event.target.id==='projectType'){const field=document.getElementById('projectPeopleField');if(field)field.style.display=event.target.value==='travel'?'block':'none';renderProjectReference(event.target.value);}});
document.addEventListener('input',event=>{if(event.target.id==='reviewHighlight'||event.target.id==='reviewAction')saveReviewDraft();if(event.target.id==='fAmt'||event.target.id==='fNote'){if(form.noSpendArmed){form.noSpendArmed=false;refreshNoSpendButton();}if(event.target.id==='fNote'){form.quickExpanded=false;renderRecordNoteHint();renderRecordNoteSuggestions();renderQuickChoices();}syncRecordSaveButton();}});
document.addEventListener('pointerdown',event=>{if(document.activeElement&&document.activeElement.id==='fNote'&&event.target.closest('[data-action="select-quick-scene"]'))event.preventDefault();});
document.addEventListener('pointerdown',event=>{if(document.activeElement&&document.activeElement.id==='fNote'&&event.target.closest('[data-action="select-note-suggestion"]'))event.preventDefault();});
document.addEventListener('pointerdown',event=>{
  if(document.activeElement?.id==='fNote'&&event.target.closest('#recordSaveButton, #quickPicksMore, #modals .x'))event.preventDefault();
});
document.addEventListener('focusin',event=>{if(event.target.id==='fNote'&&window.matchMedia('(pointer:coarse), (max-width:639px)').matches)setRecordNoteSearchMode(true);});
document.addEventListener('focusout',event=>{if(event.target.id==='fNote')setRecordNoteSearchMode(false);});
new MutationObserver(syncModalState).observe(document.getElementById('modals'),{childList:true,subtree:true});
document.addEventListener('keydown',event=>{
  const dialog=document.querySelector('#modals [role="dialog"]');if(!dialog)return;
  if(event.isComposing||event.keyCode===229)return;
  if(event.target.id==='fNote'&&event.key==='Enter'){event.preventDefault();event.target.blur();return;}
  if(event.key==='Escape'){requestCloseModals();return;}
  if(event.key!=='Tab')return;
  const focusable=[...dialog.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])')].filter(item=>item.getClientRects().length);
  if(!focusable.length)return;
  const first=focusable[0],last=focusable[focusable.length-1];
  if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
  else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
});
window.addEventListener('resize',syncRecordViewport);
if(window.visualViewport){window.visualViewport.addEventListener('resize',syncRecordViewport);window.visualViewport.addEventListener('scroll',syncRecordViewport);}
/* ============ 离线更新 ============ */
const APP_VERSION=document.querySelector('meta[name="app-version"]')?.content;
const canUpdate='serviceWorker' in navigator&&location.protocol!=='file:'&&!new URLSearchParams(location.search).has('no-sw');
let registration,checking=false,readyVersion='',updateStatus='',reloading=false;
function updatePanel(){
  return `<div class="app-version"><div>账本版本 ${esc(APP_VERSION||'本地')}<small id="updateStatus" role="status"></small></div>
    ${canUpdate?'<button class="soft-btn" id="checkUpdate" data-action="check-update">检查更新</button>':''}</div>`;
}
function syncUpdateUI(){
  if(!canUpdate)return;
  const panel=document.getElementById('checkUpdate'),notice=document.getElementById('updateNotice');
  if(panel){
    document.getElementById('updateStatus').textContent=readyVersion?'新版已下载，可以离线使用':updateStatus;
    panel.dataset.action=readyVersion?'apply-update':'check-update';
    panel.disabled=checking&&!readyVersion;
    panel.textContent=readyVersion?'立即更新':checking?'检查中…':'检查更新';
  }
  if(notice){
    notice.hidden=!readyVersion||!!panel;
    if(notice.hidden)delete notice.dataset.action;
    else notice.dataset.action='apply-update';
  }
}
function hasUndo(){return pendingUndos.length>0;}
function applyUpdate(){
  if(!readyVersion||reloading)return;
  const changed=[...document.querySelectorAll('.page input,.page textarea')].some(field=>field.defaultValue!==field.value)
    ||[...document.querySelectorAll('.page option')].some(option=>option.selected!==option.defaultSelected);
  if((changed||hasUndo())&&!confirm('更新会刷新页面，未保存的输入和撤销机会将丢失。确定立即更新？'))return;
  reloading=true;
  location.reload();
}
function requestWorkerVersion(){
  navigator.serviceWorker.controller?.postMessage('ledger-version');
}
function receiveWorkerVersion(event){
  const message=event.data;
  if(event.source!==navigator.serviceWorker.controller||message?.type!=='ledger-version'||!/^\d{8}-\d+$/.test(message.version))return;
  if(message.version.localeCompare(APP_VERSION,'en',{numeric:true})<=0||readyVersion===message.version)return;
  readyVersion=message.version;
  syncUpdateUI();
  applyWhenIdle();
}
function applyWhenIdle(){
  // A background update must never dismiss a form, interrupt undo or reset an active view.
  if(document.visibilityState==='visible'&&state.tab==='home'&&state.calendarAnchor===todayStr()&&monthKey()===todayStr().slice(0,7)&&window.scrollY<10&&
    !document.querySelector('#modals [role="dialog"]')&&!hasUndo()&&!persistentError&&!storageLocked)applyUpdate();
}
async function checkForUpdate(){
  if(readyVersion){applyWhenIdle();return;}
  if(checking||reloading)return;
  checking=true;
  updateStatus='正在检查新版本…';
  syncUpdateUI();
  try{
    requestWorkerVersion();
    if(!navigator.onLine){updateStatus='当前离线，联网后可检查更新';return;}
    if(!registration)registration=await navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'});
    if(!registration.installing)await registration.update();
    const worker=registration.installing||registration.waiting;
    if(worker){
      updateStatus='正在下载新版…';
      syncUpdateUI();
      await new Promise((resolve,reject)=>{
        function onChange(){
          if(worker.state==='activated'||worker.state==='redundant'){
            worker.removeEventListener('statechange',onChange);
            if(worker.state==='activated')resolve();
            else reject(new Error('安装失败'));
          }
        }
        worker.addEventListener('statechange',onChange);
        onChange();
      });
    }
    requestWorkerVersion();
    updateStatus='已是最新版本';
  }catch{
    updateStatus='更新未完成，请稍后重试';
  }finally{
    checking=false;
    syncUpdateUI();
  }
}
if(canUpdate){
  navigator.serviceWorker.addEventListener('controllerchange',requestWorkerVersion);
  navigator.serviceWorker.addEventListener('message',receiveWorkerVersion);
  window.addEventListener('load',checkForUpdate);
  window.addEventListener('online',checkForUpdate);
  window.addEventListener('focus',checkForUpdate);
  window.addEventListener('pageshow',event=>{if(event.persisted)checkForUpdate();});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')checkForUpdate();});
}

render();
if(loaded.notice)setTimeout(()=>toast(loaded.notice),0);
