// n7/de-tabs.mjs: German, desktop, Admin, on from de-list: two tabs of one account (R4-3, D1), and a list belongs to the
// account it was made for (R4-1, D4).
import { ok, shared, port, H, dir, restart, db, id, item, openRecs, setting, diff, pushes, session, tools } from './common.mjs';
export async function run(S){
const {browser,page,errs,w,scan,list,button,alert,row,count,book,to,WHO,JOB,scanInto,note,inView,DISCARD,keptKeys,watch,losing,armLose}=S;
// R4-3: two tabs of the same account keep one open booking each; the oldest opens first and says how many more wait
{
const tabB=await page.context().newPage(); const B=tools(tabB); await tabB.goto('/Terminal'); await B.w(1000); if(!await tabB.locator('#term-list').isVisible()){ await tabB.click('#term-list-btn'); await B.w(300); }
await page.route('**/api/scan/move',r=>r.abort('connectionreset'));
await scan('RAM-32-ECC'); await to('Tab Eins'); await book();
await tabB.route('**/api/scan/move',r=>r.abort('connectionreset'));
await B.scan('HDD-4TB'); await B.to('Tab Zwei'); await B.book(); await page.unroute('**/api/scan/move'); await tabB.unroute('**/api/scan/move');
const both=await page.evaluate(()=>Object.entries(localStorage).filter(([k])=>k.startsWith('it-scan-open-')).map(([k,v])=>JSON.parse(v).map(b=>b.to||b.body.to)));
ok(both.length===1&&both[0].join()==='Tab Eins,Tab Zwei','R4-3: one key for the account, one booking per tab, the second did not replace the first',JSON.stringify(both));
await tabB.close(); await page.reload(); await w(1200);
ok((await button()).trim()==='Erneut senden'&&await page.inputValue(WHO)==='Tab Eins'&&(await alert())==='1 weitere offene Buchung wartet auf diesem Gerät. Diese erneut senden oder verwerfen, die nächste erscheint, wenn das Terminal wieder geöffnet wird.'&&(await page.getAttribute('#term-alert','class')).includes('alert-info'),'R4-3: the oldest opens, and the Terminal says one more is waiting',await alert());
await book(); ok(openRecs('RAM-32-ECC','Tab Eins').length===1,'R4-3: the first booked');
await page.reload(); await w(1200);
ok((await button()).trim()==='Erneut senden'&&await page.inputValue(WHO)==='Tab Zwei'&&!(await alert()),'R4-3: then the second opens, nothing more waits',await alert());
await book(); ok(openRecs('HDD-4TB','Tab Zwei').length===1&&(await keptKeys()).length===0,'R4-3: the second booked, nothing kept any more');
}

// D1: two tabs hold the same open booking: what one learns, the other hears at once and drops its copy
{
const tb=await page.context().newPage(); const B=tools(tb); const berrs=[]; tb.on('pageerror',e=>berrs.push(e.message));
const UNDO='#term-list-box [data-act=undo]';
await page.route('**/api/scan/move',r=>r.abort('connectionreset')); await scan('RAM-32-ECC'); await to('Zwei Tabs'); await book(); await page.unroute('**/api/scan/move');
await tb.goto('/Terminal'); await B.w(1200);
ok((await B.button()).trim()==='Erneut senden'&&await tb.inputValue(B.WHO)==='Zwei Tabs','D1: tab B opens the same open booking');
await tb.click(DISCARD); await B.w(1000); await page.bringToFront(); await w(300);
ok((await B.alert())==='Nicht gespeichert. Die Liste lässt sich wieder ändern.'&&(await alert())==='Diese Liste wurde in einem anderen Tab verworfen.'&&(await page.getAttribute('#term-alert','class')).includes('alert-info')
  &&await count()===0&&await page.locator(UNDO).isVisible()&&!await page.locator(DISCARD).isVisible()&&await page.locator('#term-list-box [data-act=send]').isDisabled()&&(await keptKeys()).length===0,
  'D1: discarded in tab B: tab A says so, its copy is gone, with Undo',await alert());
await B.book(); ok(openRecs('RAM-32-ECC','Zwei Tabs').length===1,'D1: tab B sends it: booked once');
await page.click(UNDO); await w(300); ok(await count()===1&&(await button()).trim()==='1 an Zwei Tabs ausleihen','D1: Undo in tab A brings it back as a new list, not sent',await button());
ok(openRecs('RAM-32-ECC','Zwei Tabs').length===1,'D1: so it stays booked once'); await page.click('#term-list-box [data-act=clear]'); await w(200);
// sent in tab B: tab A says so, the list is empty, no Undo
await page.route('**/api/scan/move',r=>r.abort('connectionreset')); await scan('HDD-4TB'); await to('Gesendet Tab'); await book(); await page.unroute('**/api/scan/move');
await tb.reload(); await B.w(1200); ok((await B.button()).trim()==='Erneut senden'&&await tb.inputValue(B.WHO)==='Gesendet Tab','D1: tab B opens the next one');
await B.book(); await page.bringToFront(); await w(300);
ok(openRecs('HDD-4TB','Gesendet Tab').length===1&&(await alert())==='Diese Liste wurde in einem anderen Tab gesendet.'&&await count()===0&&!await page.locator(UNDO).isVisible()&&(await button()).trim()==='Ersten Artikel scannen'&&(await keptKeys()).length===0,
  'D1: sent in tab B: tab A says so and is empty, booked once',await alert());
// several tabs answered at once: the one whose own question was on its way follows the other's news
await page.route('**/api/scan/move',r=>r.abort('connectionreset')); await scan('HDD-4TB'); await to('Gleichzeitig'); await book(); await page.unroute('**/api/scan/move');
await tb.reload(); await B.w(1200);
await page.route('**/api/scan/move/*',async r=>{ await new Promise(res=>setTimeout(res,1500)); await r.abort('connectionreset'); });
await page.click(DISCARD); await w(200); await tb.click(DISCARD); await B.w(1800); await page.unroute('**/api/scan/move/*');
ok((await alert())==='Diese Liste wurde in einem anderen Tab verworfen.'&&await count()===0&&await page.locator(UNDO).isVisible()&&!await page.locator(DISCARD).isVisible(),'D1: tab A\'s own Discard got no answer, tab B\'s did: tab A follows tab B',await alert());
await tb.click('#term-list-box [data-act=clear]'); await page.click(UNDO); await w(200); await page.click('#term-list-box [data-act=clear]'); await w(200);
ok(openRecs('HDD-4TB','Gleichzeitig').length===0&&!berrs.length,'D1: nothing booked for it, no script errors in tab B',berrs.join(' | ')); await tb.close();
}

// R4-1: a list belongs to the account it was made for
{
const PASS='Local-Test-Only-42!', OTHER='Diese Liste gehört zu einer anderen Anmeldung. Zum Senden oder Verwerfen als Test Admin anmelden.';
const signIn=async(p,user)=>{ await p.goto('/Auth/Login'); await p.locator('input[type=text],input:not([type])').first().fill(user); await p.locator('input[type=password]').first().fill(PASS);
  await Promise.all([p.waitForNavigation(),p.locator('input[type=password]').first().press('Enter')]); };
await page.goto('/Settings?tab=users');
await page.evaluate(async PASS=>{const body=new URLSearchParams({'add.Username':'other2','add.Password':PASS,'add.Role':'Staff','add.FirstName':'Zweite',__RequestVerificationToken:document.querySelector('input[name=__RequestVerificationToken]').value});
  await fetch('/Settings?handler=AddUser',{method:'POST',body});},PASS);
await page.goto('/Terminal'); await w(); if(!await page.locator('#term-list').isVisible()){ await page.click('#term-list-btn'); await w(300); }
const mineKey=await page.getAttribute('#term-list-box','data-account');
armLose(); await losing(); await scan('SFP-10G-SR'); await to('Fremd'); await book(); await page.unroute('**/api/scan/move');
const mine=await keptKeys();
ok((await button()).trim()==='Erneut senden'&&mine.length===1&&mine[0]==='it-scan-open-'+mineKey&&openRecs('SFP-10G-SR','Fremd').length===1,'R4-1: saved, answer lost: locked, kept under the account key',mine.join()+' '+mineKey);
// another account's lists on this device: never shown; one older than 30 days is removed
await page.evaluate(()=>{const b=(id,at)=>({at,n:1,target:null,body:{requestId:id,rows:[]},rows:[{item:{id:14,name:'Fremdes Gerät'},quantity:1}]});
  localStorage.setItem('it-scan-open-998-x',JSON.stringify([b('fresh',Date.now()-864e5)])); localStorage.setItem('it-scan-open-999-x',JSON.stringify([b('old',Date.now()-31*864e5)]));});
// the session ends without signing out; someone else signs in on this device in a new tab
await page.context().clearCookies();
const other=await page.context().newPage(); const oerrs=[]; other.on('pageerror',e=>oerrs.push(e.message)); await signIn(other,'other2'); await other.goto('/Terminal'); await other.waitForTimeout(1200);
const otherKey=await other.getAttribute('#term-list-box','data-account');
const left=await keptKeys();
ok(otherKey&&otherKey!==mineKey&&!await other.locator('#term-list').isVisible()&&!await other.locator('#term-alert').isVisible()&&left.includes(mine[0])&&left.includes('it-scan-open-998-x')&&!left.includes('it-scan-open-999-x'),
  'R4-1: the other account sees no list and no note; the kept lists of others stay, one older than 30 days is removed',otherKey+' | '+left.join());
await page.evaluate(()=>localStorage.removeItem('it-scan-open-998-x'));
// back in the old tab, now with the other account's cookie. Its page holds the token of the old sign-in (#65 step 5): a
// changing request is refused before the server looks at the list (400), so the page says it is out of date; asking
// (Discard) needs no token, and the server names the owner.
const STALE='Diese Seite ist nicht mehr aktuell. Neu laden und noch einmal versuchen.', GONE='Die Anmeldung ist abgelaufen. In einem neuen Tab erneut anmelden, die Liste bleibt hier erhalten.';
const fresh=async()=>{ const p=await page.context().newPage(); await signIn(p,'testadmin'); await p.close(); };
const marks=db('select count(*) n from ScanRequests')[0].n;
await page.click(DISCARD); await w(1000);
ok((await alert())===OTHER&&(await button()).trim()==='Erneut senden','R4-1: Discard under another account: refused with the owner named, still locked',await alert());
await book(); const sentOther=await alert();
ok([OTHER,STALE].some(m=>sentOther.includes(m))&&(await button()).trim()==='Erneut senden'&&openRecs('SFP-10G-SR','Fremd').length===1&&db('select count(*) n from ScanRequests')[0].n===marks&&JSON.stringify(await keptKeys())===JSON.stringify([mine[0]]),
  'R4-1: Send again too: still booked once, nothing marked, the kept list untouched',sentOther);
const api=await other.evaluate(async k=>{const b=JSON.stringify({requestId:'fremd-'+Date.now(),rows:[{itemId:14,quantity:1}],to:'Fremd API'});
  const r=await fetch('/api/scan/move',{method:'POST',headers:{'Content-Type':'application/json','X-Scan-Account':k},body:b}); const g=await fetch('/api/scan/move/nie-'+Date.now(),{headers:{'X-Scan-Account':k}}); return r.status+' '+g.status;},mineKey);
ok(api==='409 409'&&openRecs('SFP-10G-SR','Fremd API').length===0&&db('select count(*) n from ScanRequests')[0].n===marks,'R4-1: the server refuses a list of another account with 409 and books or marks nothing',api);
await other.context().clearCookies(); await signIn(other,'testadmin'); await other.close();
// signed in as the owner again, in another tab: a new sign-in, so the old tab is reloaded first
await page.reload(); await w(1200);
const back=(await button()).trim()==='Erneut senden'; ok(back,'R4-1: signed in as its owner again: the reloaded Terminal has the list back, locked');
if(back){ await book(); ok((await alert()).includes('1 Artikel an Fremd ausgeliehen')&&openRecs('SFP-10G-SR','Fremd').length===1&&(await keptKeys()).length===0,'R4-1: signed in as its owner again: Send again gives the saved answer, booked once',await alert()); }
if(!await page.locator('#term-list').isVisible()){ await page.click('#term-list-btn'); await w(300); }
// a new account with the same numeric id (a restore, a new database) is another account: here by another creation time.
// The sign-in was made for the account as it was, so it no longer counts either.
armLose(); await losing(); await scan('SFP-10G-SR'); await to('Neu angelegt'); await book(); await page.unroute('**/api/scan/move');
const created=db("select CreatedAt c from Users where Username='testadmin'")[0].c;
db("update Users set CreatedAt='2020-01-01 00:00:00' where Username='testadmin'");
await book(); ok((await alert()).startsWith(GONE)&&(await button()).trim()==='Erneut senden'&&openRecs('SFP-10G-SR','Neu angelegt').length===1,'R4-1: same id, made at another moment: its sign-in no longer counts, the list stays, booked once',await alert());
await fresh(); await page.reload(); await w(1200);
ok(!await page.locator('#term-list').isVisible()&&!await page.locator('#term-alert').isVisible()&&(await page.getAttribute('#term-list-box','data-account'))!==mineKey&&(await keptKeys()).join()===mine[0],'R4-1: signed in as that account, its Terminal never shows the old list',await page.getAttribute('#term-list-box','data-account'));
db("update Users set CreatedAt=? where Username='testadmin'",created); await fresh(); await page.reload(); await w(1200);
ok((await button()).trim()==='Erneut senden'&&await page.inputValue(WHO)==='Neu angelegt','R4-1: the account itself again (signed in again): the list is back');
await book(); ok(openRecs('SFP-10G-SR','Neu angelegt').length===1&&(await keptKeys()).length===0,'R4-1: and booked once');
ok(!oerrs.length,'no script errors in the other tab',oerrs.join(' | '));
await page.goto('/Terminal'); await w(); if(!await page.locator('#term-list').isVisible()){ await page.click('#term-list-btn'); await w(300); }

// D6: a Viewer signs in in another tab: the old tab names the owner (as for any other account), not "no permission"
await page.goto('/Settings?tab=users');
await page.evaluate(async PASS=>{const body=new URLSearchParams({'add.Username':'viewer3','add.Password':PASS,'add.Role':'Viewer','add.FirstName':'Sieht',__RequestVerificationToken:document.querySelector('input[name=__RequestVerificationToken]').value});
  await fetch('/Settings?handler=AddUser',{method:'POST',body});},PASS);
await page.goto('/Terminal'); await w(); if(!await page.locator('#term-list').isVisible()){ await page.click('#term-list-btn'); await w(300); }
await page.route('**/api/scan/move',r=>r.abort('connectionreset')); await scan('SFP-10G-SR'); await to('Betrachter'); await book(); await page.unroute('**/api/scan/move');
await page.context().clearCookies();
const viewer=await page.context().newPage(); const verrs=[]; viewer.on('pageerror',e=>verrs.push(e.message)); await signIn(viewer,'viewer3');
await page.bringToFront(); await page.click(DISCARD); await w(1000); const vd=await alert(); await book(); const vs=await alert();
ok(vd===OTHER&&vs===OTHER&&(await button()).trim()==='Erneut senden'&&openRecs('SFP-10G-SR','Betrachter').length===0,'D6: a Viewer signed in in another tab: Discard and Send again name the owner, still locked',vd+' | '+vs);
const vapi=await viewer.evaluate(async k=>{const b=JSON.stringify({requestId:'v-'+Date.now(),rows:[{itemId:14,quantity:1}],to:'Betrachter API'}), j={'Content-Type':'application/json'};
  const s=async(u,o)=>(await fetch(u,o)).status;
  return [await s('/api/scan/move',{method:'POST',headers:{...j,'X-Scan-Account':k},body:b}), await s('/api/scan/move',{method:'POST',headers:j,body:b}), await s('/api/scan/move/x-1'), await s('/api/scan/move/x-1',{headers:{'X-Scan-Account':k}})].join(' ');},mineKey);
ok(vapi==='409 403 403 409'&&openRecs('SFP-10G-SR','Betrachter API').length===0,'D6: the server: another account\'s page 409 before the role; the Viewer\'s own requests 403 as before',vapi);
await viewer.context().clearCookies(); await signIn(viewer,'testadmin'); await viewer.close();
await page.click(DISCARD); await w(1000); ok((await alert())==='Nicht gespeichert. Die Liste lässt sich wieder ändern.','D6: signed in as the owner again: Discard works'); await page.click('#term-list-box [data-act=clear]'); await w(200);
ok(!verrs.length,'no script errors in the Viewer tab',verrs.join(' | '));

// D2-D4: signing out. A Terminal tab that shows no list, while another one locks one.
const t1=await page.context().newPage(); const t1errs=[]; t1.on('pageerror',e=>t1errs.push(e.message)); await t1.goto('/Terminal'); await t1.waitForTimeout(1000);
await page.bringToFront();
await page.route('**/api/scan/move',r=>r.abort('connectionreset')); await scan('SFP-1G-LX'); await to('Abmelden Offline'); await book(); await page.unroute('**/api/scan/move');
ok((await keptKeys()).length===1,'D2: locked and kept');
// D2: no connection: the sign-out is held back, nothing is forgotten, also not when the page goes afterwards
await page.context().setOffline(true); const dOff=watch(); await page.click('form[data-forget] button[type=submit]'); await w(800); dOff.off(); await page.context().setOffline(false);
const offline=page.url().endsWith('/Terminal')&&!dOff.type&&await page.evaluate(()=>!window.signingOut());
await page.route('**/health',r=>r.abort('connectionrefused')); const dH=watch(); await page.click('form[data-forget] button[type=submit]'); await w(1500); dH.off(); await page.unroute('**/health');
ok(offline&&page.url().endsWith('/Terminal')&&!dH.type&&await page.evaluate(()=>!window.signingOut())&&(await keptKeys()).length===1,'D2: offline, and with /health failing: still on the Terminal, nothing asked, nothing forgotten',dOff.type+' '+dH.type);
const dGo=watch(); const closing=await page.context().newPage(); await closing.goto('/Terminal'); await closing.waitForTimeout(1000); await closing.route('**/health',r=>r.abort('connectionrefused'));
await closing.click('form[data-forget] button[type=submit]'); await closing.waitForTimeout(1200); await closing.close({runBeforeUnload:true}); await w(800); dGo.off();
ok((await keptKeys()).length===1,'D2: a tab whose sign-out was held back is closed: the booking is still kept (probe8)',JSON.stringify(await keptKeys()));
await page.reload(); await w(1200); ok((await button()).trim()==='Erneut senden'&&await page.inputValue(WHO)==='Abmelden Offline','D2: it reopens');
// D3: signing out on another page: no question, nothing forgotten
const dash=await page.context().newPage(); const dd=[]; dash.on('dialog',d=>{dd.push(d.type()); d.accept().catch(()=>{});}); await dash.goto('/'); await dash.waitForTimeout(500);
const dashForget=await dash.locator('form[data-forget]').count();
await Promise.all([dash.waitForNavigation(),dash.locator('form[action*="Logout"] button[type=submit]').first().evaluate(b=>b.click())]); await dash.waitForTimeout(500);
ok(dash.url().includes('/Auth/Login')&&!dd.length&&(await keptKeys()).length===1&&dashForget===0,'D3: signed out on the Dashboard: no question, the booking stays kept',dash.url()+' '+dd.join());
await signIn(dash,'testadmin'); await dash.close();
await t1.reload(); await t1.waitForTimeout(1000); // its sign-out form holds the token of the sign-in D3 ended
// D4: the Terminal tab without a list asks too, because signing out there forgets every kept booking of the account
await t1.bringToFront(); let q=[]; const ask=d=>{q.push(d.type()); (q.length<3?d.dismiss():d.accept()).catch(()=>{});}; t1.on('dialog',ask);
await t1.click('form[data-forget] button[type=submit]'); await t1.waitForTimeout(1200);
ok(q.join()==='beforeunload'&&t1.url().endsWith('/Terminal')&&(await keptKeys()).length===1,'D4: the Terminal tab without a list asks; Cancel: it stays, the booking is kept',q.join());
await t1.focus('form[data-forget] button[type=submit]'); await t1.keyboard.press('Enter'); await t1.waitForTimeout(1200);
ok(q.join()==='beforeunload,beforeunload'&&t1.url().endsWith('/Terminal')&&(await keptKeys()).length===1,'D4: right after Cancel, Logout by keyboard asks again at once (not 15 s later)',q.join());
await Promise.all([t1.waitForNavigation({timeout:5000}),t1.click('form[data-forget] button[type=submit]')]); await t1.waitForTimeout(500); t1.off('dialog',ask);
ok(q.length===3&&t1.url().includes('/Auth/Login')&&(await t1.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('it-scan-open-')))).length===0,'D4: and by tap at once too: Leave signs out and forgets the kept booking',q.join()+' '+t1.url());
ok(!t1errs.length,'no script errors in the Terminal tab without a list',t1errs.join(' | ')); await t1.close();
// the tab with the list still holds it in the page: leaving it asks, as the device keeps it no more
await page.bringToFront(); const dLeft=watch(true); await signIn(page,'testadmin'); await w(800); dLeft.off();
ok(dLeft.type==='beforeunload','D4: the other tab, whose list is no longer kept, asks before it goes',dLeft.type);
await page.goto('/Terminal'); await w(); if(!await page.locator('#term-list').isVisible()){ await page.click('#term-list-btn'); await w(300); }
}
}
