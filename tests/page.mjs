import {readFile} from 'node:fs/promises';
import {webcrypto as crypto} from 'node:crypto';
import vm from 'node:vm';

const scripts=await Promise.all(['model','storage','app'].map(async name=>
  new vm.Script(await readFile(new URL(`../docs/js/${name}.js`,import.meta.url),'utf8'),{filename:name+'.js'})));

// Keep each case in a fresh page with in-memory storage. Only the fields used by
// the handlers are simulated; assertions inspect their markup and saved records.
export function page(serviceWorker){
  const elements=new Map(),storage=new Map(),events={};
  let reloads=0;
  function field(id){
    if(id==='checkUpdate'&&!field('modals').innerHTML?.includes('id="checkUpdate"'))return null;
    if(!elements.has(id))elements.set(id,{
      value:'',dataset:{},style:{setProperty(){}},classList:{add(){},remove(){},toggle(){}},
      setAttribute(){},addEventListener(){},focus(){},querySelector(){return null;},querySelectorAll(){return [];},
    });
    return elements.get(id);
  }
  const app=vm.createContext({
    document:{body:field('body'),getElementById:field,visibilityState:'visible',
      addEventListener(type,fn){events[type]=fn;},querySelectorAll:()=>[],
      querySelector(selector){
        if(selector==='meta[name="app-version"]')return {content:'20260101-1'};
        if(selector==='#modals [role="dialog"]'&&field('modals').innerHTML?.includes('role="dialog"'))return field('modals');
        return selector==='#modals .x'?field('close'):null;
      }},
    crypto,localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
    window:{addEventListener(){},scrollTo(){},scrollY:0},navigator:serviceWorker?{serviceWorker,onLine:true}:{},
    URLSearchParams,location:{protocol:'https:',reload(){reloads++;}},MutationObserver:class{observe(){}},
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
  return {app,field,state,form,events,storage,run:code=>vm.runInContext(code,app),reloads:()=>reloads,saved:()=>JSON.parse(storage.get('cassie_records_v5')).records[0]};
}
