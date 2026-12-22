// n7/common.mjs: what the parts of t-n7.mjs share: the database, the settings, the ntfy stub that collects the pushes,
// a signed-in session per role and the helpers of the Terminal's list.
import { open, ok, out, PASS, watchCalls, settled, until } from '../lib.mjs'; import { DatabaseSync } from 'node:sqlite'; import http from 'node:http';
import { execFileSync } from 'node:child_process'; import { readlinkSync, readFileSync } from 'node:fs';
export { ok, settled, until };
export const port=+process.argv[2], H=new URL('..',import.meta.url).pathname, dir=H+`.data/${port}/`, O=out(port);
// The worktree of the running app, for a restart: its process runs in <worktree>/src/InventoryStore.App
export const WT=readlinkSync(`/proc/${readFileSync(H+`.data/pid-${port}`,'utf8').trim()}/cwd`).replace(/\/src\/InventoryStore\.App$/,'');
// the id of a list asked about in the German part, asked again by other users in the rights part
export const shared={askId:''};
export const restart=()=>execFileSync(H+'app.sh',['start',WT,String(port)],{stdio:'ignore'});
export const db=(sql,...a)=>{const d=new DatabaseSync(dir+'inventory-dev.db',{timeout:20000}); try{return d.prepare(sql).all(...a);}finally{d.close();}};
export const id=sku=>db('select Id from InventoryItems where SKU=?',sku)[0].Id; 
export const item=sku=>db('select * from InventoryItems where SKU=?',sku)[0];
export const openRecs=(sku,who)=>db('select * from CheckoutRecords where InventoryItemId=? and CheckedInAt is null and IsLost=0'+(who?' and CheckedOutBy=?':''),...(who?[id(sku),who]:[id(sku)]));
export const setting=(k,v)=>{db('delete from AppSettings where Key=?',k); if(v!==null) db("insert into AppSettings(Key,Value,UpdatedAt) values(?,?,'2026-01-01 00:00:00')",k,v);};
export const diff=()=>db(`select i.Id from InventoryItems i where ItemType=1 and CheckedOutCount<>(select coalesce(sum(Quantity),0) from CheckoutRecords r where r.InventoryItemId=i.Id and CheckedInAt is null and IsLost=0)`);
// ntfy on this machine: what the app pushes
export const pushes=[]
export const ntfy=http.createServer((q,s)=>{let b=''; q.on('data',c=>b+=c); q.on('end',()=>{pushes.push({title:q.headers.title,body:b}); s.end('{}');});});
await new Promise(r=>ntfy.listen(0,'127.0.0.1',r)); // a free port, so that runs side by side never meet
// allPushed(): waits until every notification has been sent, so that pushes holds all there will be (a push is there before its row is done)
const queued=()=>db(`select (select coalesce(max(Id),0) from Notifications)>coalesce((select cast(Value as integer) from NodeState where Key='notify.expanded-to'),0)
  or exists(select 1 from NotificationDeliveries where State in ('pending','sending')) q`)[0].q;
export const allPushed=()=>until(()=>!queued());
setting('ntfy.server','http://127.0.0.1:'+ntfy.address().port); setting('ntfy.topic','n7'); setting('ntfy.notify.checkout','true'); setting('ntfy.notify.checkin','true');
db("update Clients set Number='K-100' where Id=1");

export async function session(role,ctx){ db(`update Users set Role=${role} where Username='testadmin'`); const s=await open(port,{onContext:watchCalls,...ctx}); const errs=[]; s.page.on('pageerror',e=>errs.push(e.message)); s.page.on('console',m=>{if(m.type()==='error'&&!/ERR_(PROXY|TUNNEL|INTERNET|CONNECTION)|Failed to load resource/.test(m.text()))errs.push(m.text())}); s.errs=errs; return s; }
// The test admin signs in anew in another tab of the page's browser (#65 step 5: a new sign-in, whose token the page's
// own form tokens are not; reload the page before it changes anything)
export async function signInAgain(page){ const p=await page.context().newPage(); await p.goto('/Auth/Login'); await p.fill('#username','testadmin'); await p.fill('#password',PASS);
  await Promise.all([p.waitForURL(u=>!u.pathname.startsWith('/Auth/')),p.click('#login-btn')]); await p.close(); }
// A scanner's keys carry the time the scanner sent them, 4 ms apart, as the page reads them (event.timeStamp). Typed
// one by one through the browser's remote protocol, a busy test machine could put more than 50 ms between them, and
// the page would rightly take the first keys as typed by a person (#68). So the keys go out with fixed time stamps.
// Nobody scans twice within a quarter of a second: keys less than 200 ms after the last one would go on with its code
// (scan-keys.js), so the next scan starts 250 ms after it at the earliest, also when the answer came sooner.
const cdps=new WeakMap(), lastKey=new WeakMap();
const keyOf=c=>/[a-z]/i.test(c)?{code:'Key'+c.toUpperCase(),vk:c.toUpperCase().charCodeAt(0)}:/[0-9]/.test(c)?{code:'Digit'+c,vk:c.charCodeAt(0)}:c==='-'?{code:'Minus',vk:189}:c==='.'?{code:'Period',vk:190}:c===' '?{code:'Space',vk:32}:c==='/'?{code:'Slash',vk:191}:null;
export async function scanKeys(page,code,gap=4){
  if(!cdps.has(page)) cdps.set(page,await page.context().newCDPSession(page));
  await page.waitForTimeout(Math.max(0,(lastKey.get(page)??0)+250-Date.now()));
  const cdp=cdps.get(page); const t0=Date.now()/1000; let i=0; const sent=[];
  const at=()=>t0+(i++)*gap/1000;
  for(const c of code){
    const k=keyOf(c); if(!k) throw new Error('scanKeys: no key for '+JSON.stringify(c));
    const base={key:c,code:k.code,windowsVirtualKeyCode:k.vk,nativeVirtualKeyCode:k.vk};
    sent.push(cdp.send('Input.dispatchKeyEvent',{type:'keyDown',text:c,unmodifiedText:c,...base,timestamp:at()}));
    sent.push(cdp.send('Input.dispatchKeyEvent',{type:'keyUp',...base,timestamp:at()}));
  }
  const enter={key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13};
  sent.push(cdp.send('Input.dispatchKeyEvent',{type:'keyDown',text:'\r',unmodifiedText:'\r',...enter,timestamp:at()}));
  sent.push(cdp.send('Input.dispatchKeyEvent',{type:'keyUp',...enter,timestamp:at()}));
  await Promise.all(sent); lastKey.set(page,Math.max(Date.now(),at()*1000));
}
// hold(page, what, then): requests to `what` wait in the browser until go(), then go on (or whatever `then` does with them).
// come: the first one is there (or 20 s are over, and the checks after it fail). off(): later ones are not held.
export async function hold(page,what,then=r=>r.continue()){
  let go, there; const gate=new Promise(r=>{go=r;}), come=new Promise(r=>{there=r; setTimeout(r,20000).unref();}), on=async r=>{ there(); await gate; await then(r); };
  await page.route(what,on); return {go,come,off:()=>page.unroute(what,on)};
}
export const tools=page=>{
  // w(): waits until every answer is there and shown (settled in lib.mjs), and returns the message that stands there then.
  // Not for a booking the test holds back: that one may stay open. pause(): a fixed time, only to see that nothing happens in it.
  const SEND='/api/scan/move', w=(except='')=>settled(page,{except,text:'#term-alert'}), pause=ms=>page.waitForTimeout(ms);
  const blur=()=>page.evaluate(()=>document.activeElement&&document.activeElement.blur());
  // A USB scanner types the code and Enter, while no field has the cursor. keys() does not wait for the answer.
  const keys=async code=>{await blur(); await scanKeys(page,code);}, scan=async code=>{await keys(code); return w(SEND);};
  const list=()=>page.innerText('#term-list-box'); const button=()=>page.innerText('#term-list-box [data-act=send]'); const alert=async()=>(await page.locator('#term-alert').isVisible())?(await page.innerText('#term-alert')).trim():'';
  const row=name=>page.locator('#term-list-box [data-i]',{hasText:name}); const count=()=>page.locator('#term-list-box [data-i]').count();
  // book(): sends the list and returns the message about its answer
  const book=async()=>{await page.click('#term-list-box [data-act=send]'); return w();};
  // heard(text): waits for news from another tab, which come without a call of this page, and returns the message
  const heard=async text=>{await until(async()=>await alert()===text); return alert();};
  const WHO='#term-list-box .position-relative > input[type=text]', JOB='#term-list-box input[maxlength="50"]';
  // A name typed into "Where to": its matches are shown, then the cursor leaves the field
  const to=async v=>{await page.fill(WHO,v); if(v) await page.locator('#term-list-box .client-list').waitFor({timeout:20000}).catch(()=>{}); await blur(); await w();};
  // the scanner types while a field has the cursor
  const scanInto=async(sel,code)=>{await page.focus(sel); await scanKeys(page,code); return w();};
  const note=async()=>{const n=page.locator('#term-list-box [data-note]'); return (await n.isVisible())?(await n.innerText()).trim():'';};
  // inView(loc): the page scrolls to it smoothly, so this waits until it is there
  const inView=loc=>until(()=>loc.evaluate(e=>{const r=e.getBoundingClientRect(); return r.top>=0&&r.bottom<=innerHeight;}));
  // The list mode on, if it is not yet
  const listOn=async()=>{ if(!await page.locator('#term-list').isVisible()) await page.click('#term-list-btn'); };
  return {w,pause,keys,scan,list,button,alert,heard,row,count,book,to,WHO,JOB,scanInto,note,inView,listOn};
};
