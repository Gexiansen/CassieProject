import assert from 'node:assert/strict';
import test from 'node:test';
import {page} from './page.mjs';

function dashboard(today='2024-02-26'){
  const {app,state,run,field}=page();
  app.todayStr=()=>today;
  state.year=2024;
  state.month=1;
  state.calendarAnchor=today;
  const record=state.records[0];
  state.records=[{...record,date:'2024-02-01'}];
  const plans=run('decisions');
  const html=()=>{app.render();return field('app').innerHTML;};
  return {app,state,plans,html};
}

test('首页可支配余额扣除全部支出和当月目标投入，日均只看日常预算和剩余完整天数',()=>{
  const {state,plans,html}=dashboard();
  plans.budgets['2024-02']={availableCents:100000,totalCents:20000};
  state.records.push({...state.records[0],id:'repair',spendingType:'exceptional',amountCents:20000});
  plans.goals.push({contributions:[{date:'2024-02-01',amountCents:5000},{date:'2024-01-31',amountCents:2000}]});
  const result=html();
  assert.match(result,/剩余可支配<b>¥650\.00/);
  assert.match(result,/本月可支配<b>¥1,000\.00/);
  assert.match(result,/剩余 3 天/);
  assert.match(result,/明起日均可用约 ¥33\.33/);
});

test('未设置、用完、超支和不足一分时均不显示误导性的日均金额',()=>{
  const {plans,html}=dashboard();
  assert.match(html(),/本月可支配<b>未设置/);
  assert.doesNotMatch(html(),/剩余可支配|明起日均/);
  const budget=plans.budgets['2024-02']={availableCents:8000,totalCents:10000};
  assert.match(html(),/超出可支配<b>¥20\.00/);
  assert.match(html(),/预算已用完/);
  assert.doesNotMatch(html(),/明起日均/);
  budget.totalCents=9000;
  assert.match(html(),/已超出预算/);
  assert.doesNotMatch(html(),/明起日均/);
  budget.totalCents=10002;
  assert.match(html(),/明起日均可用不足 ¥0\.01/);
});

test('闰年最后一天与历史月份保留余额，隐藏日均参考',()=>{
  const {app,plans,html}=dashboard('2024-02-29');
  plans.budgets['2024-02']={availableCents:10000,totalCents:20000};
  assert.match(html(),/本月最后一天/);
  assert.match(html(),/剩余可支配<b>¥0\.00/);
  assert.doesNotMatch(html(),/明起日均|Infinity|NaN/);
  app.todayStr=()=>'2024-03-01';
  assert.match(html(),/当月可支配<b>¥100\.00/);
  assert.doesNotMatch(html(),/明起日均|本月最后一天/);
});
