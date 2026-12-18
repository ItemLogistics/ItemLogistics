// n7/en-phone.mjs: English, 390 px, touch: the button and rows, the lock, a lost answer, a refused row on a long list,
// two tabs (D1) and a switch of the mode (D5), touch targets of at least 44 px, a long message on a low screen (#8).
import { ok, shared, port, H, O, dir, restart, db, id, item, openRecs, setting, diff, pushes, session, tools, signInAgain } from './common.mjs';
export async function run(){
const {browser,page,errs}=await session(0,{locale:'en-US',viewport:{width:390,height:844},hasTouch:true,isMobile:true}); const {w,scan,button,alert,row,count,book,to,note,inView}=tools(page);
await page.goto('/Terminal'); await w();
await page.tap('#term-list-btn'); await w(300);
await scan('PC-6A-3'); await scan('CBL-CONSOLE'); await row('Patch Cable').locator('[data-act=plus]').tap(); await w(200); await to('Anna');
ok((await button()).trim()==='Check out 3 to Anna'&&(await row('Patch Cable').innerText()).includes('Used up for Anna'),'English: button and rows',await button());
const small=await page.evaluate(()=>[...document.querySelectorAll('#term-list-box button, #term-list-btn')].filter(b=>b.offsetParent).map(b=>b.getBoundingClientRect()).filter(r=>r.height<44||r.width<44).length);
ok(small===0,'touch targets at least 44 px',small); ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no sideways scrolling at 390 px');
await page.screenshot({path:O+'n7-phone.png',fullPage:true});
const before=item('PC-6A-3').Quantity; await page.tap('#term-list-box [data-act=send]'); await w(1200);
ok(item('PC-6A-3').Quantity===before-2&&db("select Notes n from StockMovements where InventoryItemId=? order by Id desc limit 1",id('PC-6A-3'))[0].n==='Taken by Anna','consumable used up with a note');
ok(openRecs('CBL-CONSOLE','Anna').length===1&&(await alert()).includes('3 items checked out to Anna'),'checked out',await alert());
await scan('KIT-FIBER'); ok((await alert()).includes('Fiber Installation Kit is a kit.')&&await page.locator('#term-alert button',{hasText:'Open kit'}).count()===1,'English kit hint, with its button (#8: one line)',await alert());
// A and C in English
await page.route('**/api/scan/move',async r=>{ await new Promise(res=>setTimeout(res,2000)); await r.continue(); });
await scan('TL-LABEL'); await to('Slow'); await page.tap('#term-list-box [data-act=send]'); await w(300);
await scan('BAT-2032',300); ok((await alert()).endsWith('BAT-2032: A booking is being sent. Scan it again afterwards.')&&(await alert()).startsWith('Fiber Installation Kit is a kit.')&&await count()===1,'English: a scan during the send is refused by code (#8: listed after the kit)',await alert());
await w(2500); await page.unroute('**/api/scan/move'); ok((await alert()).includes('1 item checked out to Slow')&&await count()===0,'English: then booked',await alert());
let lost=true; await page.route('**/api/scan/move',async r=>{ if(!lost) return r.continue(); lost=false; await r.fetch(); await r.abort('connectionreset'); });
await scan('NB-15-WS'); await to('Lost EN'); await page.tap('#term-list-box [data-act=send]'); await w(1200);
ok((await note()).includes('“Discard” asks the server first: if it was saved, the list is emptied; if not, the list can be changed again.'),'English: the lock note',await note());
await page.reload(); await w(1200);
ok((await button()).trim()==='Send again'&&await count()===1&&(await note()).startsWith('This booking was still open when the page was closed.'),'English, phone: after a reload the open booking is back, locked',await note());
// R4-1 English: the same id under another account (another creation time, signed in as it in another tab) is refused
// with the owner named. Asking needs no token, so the page from before the new sign-in can ask.
const createdEN=db("select CreatedAt c from Users where Username='testadmin'")[0].c; db("update Users set CreatedAt='2020-01-01 00:00:00' where Username='testadmin'");
await signInAgain(page); await page.tap('#term-list-box [data-act=discard]'); await w(1000);
ok((await alert())==='This list belongs to another sign-in. Sign in as Test Admin to send or discard it.'&&(await button()).trim()==='Send again','R4-1 English: Discard from a page of another account',await alert());
db("update Users set CreatedAt=? where Username='testadmin'",createdEN);
await signInAgain(page); await page.tap('#term-list-box [data-act=discard]'); await w(1000); await page.unroute('**/api/scan/move');
ok((await alert()).includes('The booking had been saved after all. 1 item checked out to Lost EN')&&await count()===0&&openRecs('NB-15-WS','Lost EN').length===1,'English: Discard finds it saved',await alert());
await page.reload(); await w(1200); if(!await page.locator('#term-list').isVisible()){ await page.tap('#term-list-btn'); await w(300); } // the page of the sign-in that changes things now
for(const c of ['HDD-12TB-SAS','SSD-480-SATA','PSU-800','RAM-16-SO4','TL-OPM']) await scan(c,250); await w(500); await to('Beispiel AG'); await w(300);
await page.evaluate(i=>fetch('/api/inventory/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({itemId:i,checkedOutBy:'Someone',quantity:1})}),id('TL-OPM'));
await page.locator('#term-list-box [data-act=send]').scrollIntoViewIfNeeded(); await page.tap('#term-list-box [data-act=send]'); await w(1200);
const redRow=row('Optical Power Meter'); ok((await redRow.getAttribute('class')).includes('border-danger')&&await inView(redRow),'refused on a long list: the red row is scrolled into view',await page.evaluate(()=>scrollY));
ok((await note()).startsWith('Nothing was saved:'),'the reason is under the button too',await note()); await page.screenshot({path:O+'n7-phone-red.png'});
await redRow.locator('[data-act=remove]').tap(); await w(300); ok(!(await note()),'the reason goes with the change');
await page.tap('#term-list-box [data-act=clear]'); await w(300);
// D1, D5 in English on the phone
{
const DIS='#term-list-box [data-act=discard]', SEND='#term-list-box [data-act=send]', UNDO='#term-list-box [data-act=undo]';
const lock=async(code,who)=>{ await page.route('**/api/scan/move',r=>r.abort('connectionreset')); await scan(code); await to(who); await page.tap(SEND); await w(1000); await page.unroute('**/api/scan/move'); };
await lock('RAM-32-ECC','Two Tabs EN');
const tb=await page.context().newPage(); await tb.goto('/Terminal'); await tb.waitForTimeout(1200); await tb.tap(DIS); await tb.waitForTimeout(1000); await page.bringToFront(); await w(300);
ok((await alert())==='This list was discarded in another tab.'&&await count()===0&&await page.locator(UNDO).isVisible(),'D1 English, phone: discarded in another tab: said, emptied with Undo',await alert());
await tb.tap(SEND); await tb.waitForTimeout(1200); ok(openRecs('RAM-32-ECC','Two Tabs EN').length===1,'D1 English: the other tab sends it: booked once');
await lock('RAM-32-ECC','Sent EN'); await tb.reload(); await tb.waitForTimeout(1200); await tb.tap(SEND); await tb.waitForTimeout(1200); await page.bringToFront(); await w(300);
ok((await alert())==='This list was sent in another tab.'&&await count()===0&&!await page.locator(UNDO).isVisible()&&openRecs('RAM-32-ECC','Sent EN').length===1,'D1 English: sent in another tab: said, the list is empty',await alert());
await tb.close();
await lock('RAM-32-ECC','Gone EN');
await page.route('**/api/scan/move/*',async r=>{ await r.fetch(); await r.abort('connectionreset'); }); await page.tap(DIS); await w(1000); await page.unroute('**/api/scan/move/*');
await page.tap(SEND); await w(1200);
ok((await alert())==='This list was discarded, perhaps in another tab or on another device. Check before scanning it again.'&&await count()===0&&await page.locator(UNDO).isVisible()&&openRecs('RAM-32-ECC','Gone EN').length===0,'D1 English: the server says discarded: emptied with Undo, not offered again',await alert());
const small2=await page.evaluate(()=>[...document.querySelectorAll('#term-list-box button')].filter(b=>b.offsetParent).map(b=>b.getBoundingClientRect()).filter(r=>r.height<44||r.width<44).length);
ok(small2===0&&await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'D1 English: Undo and the note fit the phone, touch targets at least 44 px',small2);
await page.screenshot({path:O+'n7-phone-gone.png',fullPage:true});
await page.tap(UNDO); await w(300); await page.tap('#term-list-box [data-act=clear]'); await w(300);
const lookups=u=>u.pathname==='/api/scan'; await page.route(lookups,async r=>{ await new Promise(res=>setTimeout(res,1500)); await r.continue(); });
await scan('PSU-800',100); await page.tap('#term-list-btn'); await w(2000);
ok((await alert())==='PSU-800: The mode was switched before the answer came. Scan it again.'&&!await page.locator('#term-result').isVisible(),'D5 English: a scan whose answer came after the switch is named',await alert());
await page.unroute(lookups); await page.tap('#term-list-btn'); await w(300); ok(await count()===0,'D5 English: not in the list');
}
// 6: Playwright's Chromium sometimes gives the first page of a context no coarse pointer: a later page has it
let tp=null; for(let i=0;i<6&&!tp;i++){ const p=await page.context().newPage(); await p.goto('/Terminal'); await p.waitForTimeout(600); if(await p.evaluate(()=>matchMedia('(pointer: coarse)').matches)) tp=p; else await p.close(); }
ok(!!tp,'a page with a coarse pointer (touch)');
if(tp){ const pick=await tp.locator('#term-for button').boundingBox(); ok(pick&&pick.height>=44,'6: "Pick a client first" is at least 44 px high on touch',pick&&pick.height);
  const lang=await tp.evaluate(()=>[...document.querySelectorAll('#term-app a.small, #term-app .small a')].filter(a=>a.offsetParent).map(a=>Math.round(a.getBoundingClientRect().height)));
  await tp.goto('/'); await tp.waitForTimeout(800); const links=await tp.evaluate(()=>[...document.querySelectorAll('.btn-link:not(.client-pick-link)')].filter(b=>b.offsetParent).map(b=>getComputedStyle(b).minHeight+'/'+Math.round(b.getBoundingClientRect().height)));
  ok(links.length>0&&links.every(l=>l.startsWith('0px/'))&&lang.every(h=>h<44),'6: other text links keep their size (no minimum height; a name on two lines is taller)',links.join()+' | lang '+lang.join()); await tp.close(); }
// #8: many scans not taken on a low phone screen: the message scrolls in its box, the newest line shown, the rows stay below
await page.setViewportSize({width:360,height:640}); await w(300);
for(let i=1;i<=6;i++) await scan('XX-NIX-'+i,500); await w(500);
const box=await page.evaluate(()=>{const a=document.getElementById('term-alert'); return {h:a.getBoundingClientRect().height,end:a.scrollTop+a.clientHeight>=a.scrollHeight-1,text:a.innerText};});
ok(box.h<=6*16+1&&box.end&&box.text.includes('XX-NIX-1: No item found.')&&box.text.includes('XX-NIX-6: No item found.'),'#8: six unknown codes at 360x640: listed in a box at most 6rem high, scrolled to the newest',JSON.stringify(box).slice(0,160));
ok(!errs.length,'no script errors (en, phone)',errs.join(' | ')); await browser.close();
}
