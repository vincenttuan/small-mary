// Manual, read-only controller. Never uses game pending commands or receipts.
export function createQuotaStatusController({ getSession, request, onChange }) {
  let session=null, generation=0, busy=false, snapshot=null, error='', initialized=false;
  const same=(a,b)=>a?.user===b?.user && a?.epoch===b?.epoch;
  const publish=()=>onChange({authorized:!!session?.user,canUpdate:!!session?.connected&&!!session?.endpoint&&!busy,busy,snapshot,error});
  function sync() {
    const next=getSession();
    const changed=!initialized||!same(session,next)||session?.connected!==next?.connected||session?.endpoint!==next?.endpoint;
    if(!same(session,next)){generation++;busy=false;snapshot=null;error='';}
    session=next;initialized=true;if(changed)publish();
  }
  async function update() {
    sync();if(busy||!session?.user||!session.connected||!session.endpoint)return;
    busy=true;error='';publish();const ticket=generation,actor=session;
    const current=()=>ticket===generation&&same(actor,getSession());
    try {
      const result=await request(actor,current);
      if(!current()){sync();return;}
      if(!result||!['ok','partial'].includes(result.status)||!Array.isArray(result.games))throw Error('暫時無法取得統計。');
      snapshot=result;
    } catch(e) {
      if(!current()){sync();return;}
      error=e?.reason==='google-urlfetch-daily'
        ?'Google 每日外連額度暫時受限，無法完成身分驗證及取得最新用量。'
        :'目前無法取得最新用量，請稍後手動更新。';
    } finally {if(current()){busy=false;publish();}}
  }
  return {sync,update};
}

const names={'small-mary':'小瑪莉','golden-poker-5pk':'金撲克 5PK','golden-poker-7pk':'金撲克 7PK'};
const n=value=>Number.isSafeInteger(value)?value.toLocaleString('zh-TW'):'尚無資料';
const time=value=>value?new Date(value).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false}):'尚無紀錄';
export function mountQuotaMonitor({container,button,getSession,request}) {
  const doc=container.ownerDocument,body=container.querySelector('[data-quota-body]'),message=container.querySelector('[data-quota-message]');
  const node=(tag,text)=>{const e=doc.createElement(tag);e.textContent=text;return e;};
  const controller=createQuotaStatusController({getSession,request,onChange:view=>{
    container.hidden=!view.authorized;button.disabled=!view.canUpdate;button.textContent=view.busy?'更新中…':'手動更新';
    const warning=view.error||(!view.busy&&!view.canUpdate?'小瑪莉監控連線尚未就緒，暫時無法更新。':'');
    message.textContent=warning+(warning&&view.snapshot?' 以下保留上次資料，並非即時狀態。':'');
    body.replaceChildren();
    if(!view.snapshot){body.append(node('p','尚未查詢；不會自動消耗外連額度。請按「手動更新」。'));return;}
    const s=view.snapshot,grid=doc.createElement('div');grid.className='quota-metrics';
    for(const [label,value] of [['公開每日上限','20,000 次'],['約近24小時已記錄',s.recordedTotal===null?'尚無資料':n(s.recordedTotal)+' 次'],
      ['參考剩餘（估算）',s.completeWindow&&Number.isSafeInteger(s.referenceRemaining)?n(s.referenceRemaining)+' 次':'尚無三款完整時間跨度的資料，無法估算'],
      ['Google 實際剩餘','未提供查詢']]){
      const card=doc.createElement('article');card.append(node('span',label),node('strong',value));grid.append(card);
    }
    body.append(grid,node('p','資料時間：'+time(s.asOf)+' · 來源：三款後端已記錄的外連嘗試（分鐘統計，邊界最多多含59秒）'));
    const list=doc.createElement('ul');list.className='quota-games';
    for(const game of s.games){
      const li=doc.createElement('li');li.append(node('strong',names[game.gameId]||'遊戲'),
        node('span',game.status==='ok'?n(game.recorded)+' 次':'尚無完整資料'),
        node('small','開始記錄：'+time(game.trackingSince)+'；最後記錄：'+time(game.lastRecordedAt)));list.append(li);
    }
    body.append(list,node('p','最近一次 Google 日額度耗盡回報：'+time(s.lastQuotaErrorAt)+'。此為歷史回報，不代表目前仍受限或已恢復。'));
    if(s.status==='partial')body.append(node('p','部分遊戲缺少資料；目前合計只包含可讀取的紀錄。'));
  }});
  button.addEventListener('click',()=>controller.update());controller.sync();return controller;
}
