// 只顯示已驗證的 7PK 開發者工作區。權限與數字仍由 7PK 伺服器獨立驗證。
// 監控台以專案 ID 選擇連線，計分端指令使用遊戲代號。
const game='golden-poker-7pk';
export function rateCommand(revision,challenge){
 const base={game:'7pk',requestId:crypto.randomUUID()};
 return revision===undefined?{...base,action:'syncRates'}:{...base,action:'setRates',revision,challenge};
}
const points=[10000000,50000000,200000000,2000000000];
const names=['1,000 萬','5,000 萬','2 億','20 億'];
const defaults=[10,20,50,80];
export const validCurve=a=>Array.isArray(a)&&a.length===4&&[0,1,2,3].every(i=>Number.isInteger(a[i])&&a[i]>=0&&a[i]<=100&&(!i||a[i]>=a[i-1]));
export function previewRate(credits,curve){
 if(credits<points[0])return 0;
 for(let i=1;i<4;i++)if(credits<points[i])return (curve[i-1]*100+Math.floor((credits-points[i-1])*(curve[i]-curve[i-1])*100/(points[i]-points[i-1])))/100;
 return curve[3];
}
export function mountPokerRates({root,dialog,getSession,request}){
 const find=id=>dialog.querySelector('#rate-'+id);
 let shown=null,current=null,operation=null,epoch=0,confirmed=null;
 const open=root.querySelector('button'),message=root.querySelector('[role=status]');
 const inputs=[...dialog.querySelectorAll('input[data-tier]')];
 const values=()=>inputs.map(i=>i.value===''?NaN:Number(i.value));
 function status(text){message.textContent=text;message.hidden=!text;}
 function setCurve(curve){inputs.forEach((input,i)=>input.value=curve[i]);change();}
 function change(){
  confirmed=null;
  const amt=find('sample').valueAsNumber,curve=values(),valid=validCurve(curve);
  find('confirm').hidden=true;find('save').hidden=false;
  find('save').disabled=!valid||!!operation||curve.join()===shown?.challenge.join();
  find('preview').textContent=!valid?'請輸入 0～100 的整數，比例不可隨積分降低。':
   !Number.isSafeInteger(amt)||amt<0?'請輸入有效的試算積分。':'試算強制未中獎率 '+previewRate(amt,curve).toFixed(2)+'%';
 }
 function sync(){
  const s=getSession();
  if(!s||!s.user||s.game!==game){
   epoch++;operation=null;shown=null;current=null;root.hidden=true;
   if(dialog.open)dialog.close();status('');return;
  }
  const config=s.config??{revision:0,challenge:defaults};
  const valid=validCurve(config.challenge)&&Number.isSafeInteger(config.revision)&&config.revision>=0;
  if(current&&s.user!==current.user){epoch++;operation=null;shown=null;status('');if(dialog.open)dialog.close();}
  current=s;root.hidden=false;
  if(shown&&valid&&config.revision!==shown.revision&&dialog.open&&!operation){
   dialog.close();status('其他視窗已更新設定，請重新開啟調整。');
  }
  if(valid&&(!shown||config.revision>=shown.revision)){
   shown=config;
   root.querySelector('.rate-table').textContent=names.map((n,i)=>n+' '+config.challenge[i]+'%').join('　·　');
   root.querySelector('.rate-version').textContent='規則 v'+config.revision;
  }
  if(!valid)status('設定格式不正確，請同步設定。');
  open.disabled=!s.ready||!!operation||!valid;
  root.querySelector('[data-sync]').disabled=!s.ready||!!operation;
 }
 function reset(){current=null;epoch++;operation=null;shown=null;root.hidden=true;status('');if(dialog.open)dialog.close();}
 async function submit(command){
  const s=getSession();
  if(!s?.ready||s.game!==game||s.user!==current?.user||operation)return;
  const id=++epoch;
  const isCurrent=()=>{const live=getSession();return id===epoch&&live?.game===game&&live.user===s.user&&live.generation===s.generation;};
  operation=command;status('正在確認 7PK 設定…');sync();find('confirm').disabled=true;find('cancel').disabled=true;
  try{
   const next=await request(s,command,isCurrent);
   if(!isCurrent())return;
   if(!validCurve(next?.challenge)||!Number.isSafeInteger(next.revision))throw Error('未收到有效回覆');
   if(!shown||next.revision>=shown.revision){
    shown=next;
    root.querySelector('.rate-table').textContent=names.map((n,i)=>n+' '+next.challenge[i]+'%').join('　·　');
    root.querySelector('.rate-version').textContent='規則 v'+next.revision;
   }
   status(command.action==='setRates'?'已儲存，下一局起生效。':'已同步伺服器設定。');
  }catch(e){
   if(isCurrent())status(e.code==='permission-denied'?'只有 7PK 開發者可儲存。':'尚未確認公開版本，請按「同步設定」核對。'+(e.code==='conflict'?'有其他人同時變更設定。':''));
  }finally{
   if(id===epoch){operation=null;find('confirm').disabled=false;find('cancel').disabled=false;if(dialog.open)dialog.close();sync();}
  }
 }
 open.onclick=()=>{
  if(!shown||operation||open.disabled)return;
  status('');find('cancel').disabled=false;find('confirm').disabled=false;
  setCurve(shown.challenge);dialog.showModal();
 };
 root.querySelector('[data-sync]').onclick=()=>submit(rateCommand());
 find('cancel').onclick=()=>dialog.close();
 dialog.addEventListener('cancel',e=>{if(operation)e.preventDefault();});
 dialog.addEventListener('input',change);
 find('restore').onclick=()=>setCurve(defaults);
 find('save').onclick=()=>{
  const challenge=values();
  if(!validCurve(challenge)||!shown||operation||!current?.ready)return;
  confirmed=rateCommand(shown.revision,challenge);
  find('preview').textContent='確認套用至所有 7PK 新局？ '+challenge.join('% → ')+'%';
  find('save').hidden=true;find('confirm').hidden=false;
 };
 find('confirm').onclick=()=>{
  if(!confirmed||confirmed.revision!==shown?.revision||confirmed.challenge.join()!==values().join()||operation)return;
  find('preview').textContent='正在儲存並同步，請稍候…';
  void submit(confirmed);
 };
 return {sync,reset,get busy(){return !!operation;}};
}
