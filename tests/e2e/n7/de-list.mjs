// n7/de-list.mjs: German, desktop, Admin. The list mode, booking out, back and onto a shelf, a refused row, the lock
// while a booking is on its way, a lost answer, Discard, a restart, the open booking kept on the device (reload, new tab,
// sign-in ended, signing out, 30 days). Returns the session and the helpers the other German parts go on with.
import { ok, shared, port, H, O, dir, restart, db, id, item, openRecs, setting, diff, pushes, allPushed, session, tools, hold, settled, until } from './common.mjs';
export async function run(){
const {browser,page,errs}=await session(0,{locale:'de-DE',viewport:{width:1100,height:1300}}); const T=tools(page), {w,pause,scan,list,button,alert,row,count,book,to,WHO,JOB,scanInto,note,inView}=T; let said;
await page.goto('/Terminal'); await w();
ok((await page.innerText('#term-list-btn')).trim()==='Mehrere scannen'&&!await page.locator('#term-list').isVisible(),'one new button, the list is hidden');
await scan('SFP-1G-LX'); ok(await page.locator('#term-result').isVisible(),'without it: the item card as before');
await page.click('#term-list-btn'); await w(); ok(await page.locator('#term-list').isVisible()&&!await page.locator('#term-result').isVisible()&&(await page.innerText('#term-list-btn')).trim()==='Einzeln scannen','list mode on');

// five out in one step, to a client scanned by number, with a job number, the same SKU twice counts 2
const five=['HDD-12TB-SAS','SSD-480-SATA','NIC-2X10G','PSU-800','TL-SCREW'];
for(const c of five) await scan(c);
// The highlight goes after 1.5 s, so the page itself watches for it
const lit=page.waitForFunction(()=>{const r=document.querySelector('#term-list-box [data-i]'); return r&&r.hasAttribute('data-again')?r.innerText:null;},null,{polling:50,timeout:20000}).then(t=>t.jsonValue(),()=>'');
await scan('NIC-2X10G'); const again=await lit; ok(again.includes('Network Card'),'scanned again: its row is on top and highlighted',again.slice(0,40));
const top=page.locator('#term-list-box [data-i]').first();
ok(await until(async()=>await top.getAttribute('data-again')===null),'the highlight goes away');
ok(await count()===5&&await row('Network Card').locator('input[type=number]').inputValue()==='2','5 rows, the second scan raised the quantity',await count());
ok((await list()).includes('Nicht ausgeliehen. Lagerort scannen'),'without a target the rows say what is missing');
ok((await button()).trim()==='Lagerort scannen oder eintragen, wer es bekommt'&&await page.locator('#term-list-box [data-act=send]').isDisabled(),'not out and nowhere to go: the button asks for a target',await button());
ok(!await page.locator('#term-for').isVisible(),'list mode: no For bar besides "Wohin"');
await scan('K-100'); ok(await page.inputValue(WHO)==='Muster GmbH'&&!await page.locator('#term-for').isVisible()&&(await button()).trim()==='6 an Muster GmbH ausleihen','client scanned: "Wohin" and the button say who',await button());
await scan('LOC00015'); ok((await button()).trim().endsWith('in Workbench einräumen'),'a shelf instead',await button());
await page.click('#term-list-box [data-act=unplace]'); await w();
ok(await page.inputValue(WHO)==='Muster GmbH'&&(await button()).trim()==='6 an Muster GmbH ausleihen','shelf removed: back to the picked client',await button());
ok((await row('PSU').innerText()).includes('Ausleihen an Muster GmbH'),'each row says what it means');
await page.fill('#term-list-box input[maxlength="50"]','J-77'); await page.screenshot({path:O+'n7-out.png',fullPage:true});
const p0=pushes.length; said=await book();
const out=five.map(s=>openRecs(s,'Muster GmbH')[0]);
ok(out.every(r=>r&&r.ClientId===1&&r.JobNumber==='J-77')&&out[2].Quantity===2,'all five booked to the client with the job number',JSON.stringify(out.map(r=>r&&[r.Quantity,r.JobNumber])));
ok(said.includes('6 Artikel an Muster GmbH ausgeliehen')&&await count()===0,'done, list empty',said);
await allPushed(); ok(pushes.length-p0===1&&pushes.at(-1).title==='6 Items Checked Out'&&pushes.at(-1).body.split('\n').length===5,'one push for the batch, its title counts pieces like the lines',JSON.stringify(pushes.slice(p0)));
await to(''); ok(!(await list()).includes('Muster GmbH')&&await page.inputValue(WHO)==='','"Wohin" emptied: the list goes nowhere');
await page.click('#term-list-btn'); await w(); ok((await page.innerText('#term-for')).includes('Zuerst Kunde wählen'),'and the client is no longer picked',await page.innerText('#term-for')); await page.click('#term-list-btn'); await w();

// the same five back in one step
for(const c of five) await scan(c); await scan('NIC-2X10G'); await w();
ok((await button()).trim()==='6 zurückgeben'&&(await row('PSU').innerText()).includes('Rückgabe von Muster GmbH'),'"Return 6"',await button());
const p1=pushes.length; await book(); ok(five.every(s=>openRecs(s,'Muster GmbH').length===0),'all five back'); await allPushed(); ok(pushes.length-p1===1&&pushes.at(-1).title==='6 Items Returned','one push for the returns',JSON.stringify(pushes.slice(p1)));

// moved onto a shelf, warnings on the rows
const moved=['TL-SPLICER','RAM-16-SO4','HDD-12TB-SAS','SSD-480-SATA','PSU-800'];
for(const c of moved) await scan(c); await w(); await scan('LOC00015');
const splicer=await row('Fiber Splicer').innerText(); ok(splicer.includes('Use safety glasses')&&splicer.includes('Wartung überfällig'),'scan warning and maintenance on the row',splicer);
ok((await row('RAM 16').innerText()).includes('Wear ESD wrist strap'),'PPE warning on the row'); ok((await button()).trim()==='5 in Workbench einräumen'&&(await row('RAM 16').innerText()).includes('Alle 18 werden umgelagert'),'"Put 5 on Workbench"',await button());
await page.screenshot({path:O+'n7-move.png',fullPage:true}); await book(); ok(moved.every(s=>item(s).Location==='Workbench'),'all five moved',moved.map(s=>item(s).Location).join());
await scan('TL-SPLICER'); await scan('SFP-1G-LX'); await scan('LOC00015');
ok((await button()).trim()==='1 in Workbench einräumen'&&(await row('Fiber Splicer').innerText()).includes('ist schon hier'),'already there: not counted as a move',await button());
// 10: Empty the list can be undone
await page.click('#term-list-box [data-act=clear]'); await w();
ok(await count()===0&&(await list()).includes('Die Liste wurde geleert.'),'emptied, with an undo');
await page.click('#term-list-box [data-act=undo]'); await w(); ok(await count()===2,'undo brings both rows back',await count());
// 10: leaving the page with rows asks first
let asked=''; page.once('dialog',d=>d.dismiss().then(()=>{asked=d.type();},()=>{}));
await page.evaluate(()=>{setTimeout(()=>location.reload());}); await until(()=>asked); await w();
ok(asked==='beforeunload'&&await count()===2,'reload with rows: the browser asks, the list stays',asked);
await page.click('#term-list-box [data-act=clear]'); await w(); ok(await count()===0,'list empty again'); await page.click('#term-list-box [data-act=unplace]'); await w();

// a scanner typing into "Wohin" or the job number: the field keeps what it had, the code is a scan
await page.click(WHO); await page.keyboard.type('Anna Test',{delay:90}); await w(); await scanInto(WHO,'HDD-12TB-SAS');
ok(await page.inputValue(WHO)==='Anna Test'&&await count()===1&&(await button()).trim()==='1 an Anna Test ausleihen','scan into "Wohin": name kept, item in the list',await page.inputValue(WHO)+' | '+await button());
ok(await page.evaluate(()=>document.activeElement.tagName)!=='INPUT','the cursor left the field');
await page.click(JOB); await page.keyboard.type('J-1',{delay:90}); await pause(100); await scanInto(JOB,'PSU-800');
ok(await page.inputValue(JOB)==='J-1'&&await count()===2,'scan into the job number: J-1 kept, item in the list',await page.inputValue(JOB));
await page.fill(WHO,''); await page.click(WHO); await page.keyboard.type('K-100',{delay:90}); await page.keyboard.press('Enter'); await w();
ok(await page.inputValue(WHO)==='Muster GmbH'&&await page.evaluate(()=>document.activeElement.tagName)!=='INPUT','customer number + Enter: client chosen, the cursor left the field',await page.inputValue(WHO));
await scan('TL-SCREW'); ok(await page.inputValue(WHO)==='Muster GmbH'&&await count()===3,'the next scan goes into the list',await page.inputValue(WHO));
await page.click('#term-list-btn'); await w(); await page.click('#term-list-btn'); await w();    // now "Wohin" is filled from the picked client
await scanInto(WHO,'CBL-CONSOLE'); ok(await page.inputValue(WHO)==='Muster GmbH'&&await count()===4&&(await button()).includes('an Muster GmbH'),'scan into "Wohin" filled from the picked client: the client stays',await button());
await page.click(WHO); await page.keyboard.type('xy',{delay:90}); await scanInto(WHO,'LOC00015'); await pause(500); await w();    // longer than the field waits before it looks for matches
ok(!await page.locator('#term-list-box .client-list').isVisible(),'no client matches left open');
ok((await button()).trim().endsWith('in Workbench einräumen'),'shelf label scanned into "Wohin": the shelf',await button());
await page.click('#term-list-box [data-act=unplace]'); await w(); await page.click('#term-list-box [data-act=clear]'); await page.fill(JOB,''); await to(''); await w();

// one bad row saves nothing and shows why
for(const c of ['CAM-CONF','TL-OPM','TL-LABEL']) await scan(c); await w(); await to('Anna Test');
ok((await button()).trim()==='3 an Anna Test ausleihen','typed name',await button());
await page.evaluate(()=>fetch('/api/inventory/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({itemId:26,checkedOutBy:'Jemand',quantity:2})}));
await book(); const red=row('Conference Camera');
ok((await red.getAttribute('class')).includes('border-danger')&&(await red.innerText()).includes('Nur 0 verfügbar'),'the row turns red with its reason',await red.innerText());
ok((await alert()).startsWith('Nichts gespeichert')&&openRecs('TL-OPM','Anna Test').length===0&&openRecs('TL-LABEL','Anna Test').length===0,'nothing saved',await alert()); await page.screenshot({path:O+'n7-red.png',fullPage:true});
ok((await note()).startsWith('Nichts gespeichert: Nur 0 verfügbar')&&await inView(red),'the reason under the button too, the red row in view',await note());
await red.locator('[data-act=remove]').click(); await w(); await book(); ok(openRecs('TL-OPM','Anna Test').length===1&&openRecs('TL-LABEL','Anna Test').length===1,'without it, the rest is booked');

// A: while the booking is on its way, the list cannot change: a scan, an edit and typing say so, nothing is lost
const slow=await hold(page,'**/api/scan/move');
const aaa=item('BAT-AAA').Quantity;
await scan('SSD-1TB-NVME'); await to('Langsam'); await page.click('#term-list-box [data-act=send]'); await slow.come;
await scan('BAT-AAA'); await scan('PSU-800'); const two=await alert();
ok(two.includes('BAT-AAA: Eine Buchung wird gerade gesendet. Danach erneut scannen.')&&two.includes('PSU-800: Eine Buchung wird gerade gesendet. Danach erneut scannen.')&&await count()===1,'5: scans during the send are refused by code, several in one alert',two);
await page.locator('#term-list-box [data-act=plus]').click(); ok(await row('SSD 1').locator('input[type=number]').inputValue()==='1'&&(await alert()).includes('Eine Buchung wird gerade gesendet'),'an edit during the send too');
await page.click(WHO); await page.keyboard.type('zz',{delay:30}); ok(await page.inputValue(WHO)==='Langsam','"Wohin" cannot be changed during the send',await page.inputValue(WHO)); await page.evaluate(()=>document.activeElement.blur());
slow.go(); said=await w(); await slow.off();
ok(said.includes('1 Artikel an Langsam ausgeliehen')&&await count()===0&&openRecs('SSD-1TB-NVME','Langsam').length===1&&item('BAT-AAA').Quantity===aaa,'answered: what was sent is booked, the refused scan was not taken',said);

// the same request twice books once: a lost answer, then a double tap
let lose=true; await page.route('**/api/scan/move',async r=>{ if(!lose) return r.continue(); lose=false; await r.fetch(); await r.abort('connectionreset'); });
await scan('SSD-1TB-NVME'); await to('Verloren'); await book();
ok((await alert()).includes('Keine Antwort vom Server')&&await count()===1,'lost answer: it may have been saved, the list stays',await alert()); ok(openRecs('SSD-1TB-NVME','Verloren').length===1,'it was saved');
ok((await button()).trim()==='Erneut senden'&&await page.locator('#term-list-box [data-act=discard]').isVisible()&&(await note()).includes('„Erneut senden“ bucht sie nur einmal. „Verwerfen“ fragt zuerst beim Server nach'),'locked: send again or discard, the note says what each does',await note());
await scan('HDD-12TB-SAS'); ok(await count()===1&&(await alert())==='HDD-12TB-SAS: Die offene Buchung muss zuerst erneut gesendet oder verworfen werden. Danach erneut scannen.','5: a scan meanwhile names its code and says to scan it again',await alert());
await page.locator('#term-list-box [data-act=plus]').click(); await w(); ok(await row('SSD 1').locator('input[type=number]').inputValue()==='1'&&(await alert()).includes('Die offene Buchung'),'nor is an edit');
await page.screenshot({path:O+'n7-locked.png',fullPage:true}); await page.click(WHO); await page.keyboard.type('zz',{delay:60}); ok(await page.inputValue(WHO)==='Verloren','"Wohin" cannot be changed',await page.inputValue(WHO)); await page.evaluate(()=>document.activeElement.blur());
said=await book(); ok(said.includes('1 Artikel an Verloren ausgeliehen')&&openRecs('SSD-1TB-NVME','Verloren').length===1,'sent again: answered, booked once',said); await page.unroute('**/api/scan/move');
// C: Discard asks the server first. Saved: shown as booked, the list is emptied
const DISCARD='#term-list-box [data-act=discard]';
lose=true; await page.route('**/api/scan/move',async r=>{ if(!lose) return r.continue(); lose=false; await r.fetch(); await r.abort('connectionreset'); });
await scan('SSD-1TB-NVME'); await to('Verworfen'); await book(); ok((await button()).trim()==='Erneut senden','lost again: locked');
await page.click(DISCARD); said=await w(); await page.unroute('**/api/scan/move');
ok(said.includes('Die Buchung war doch gespeichert worden. 1 Artikel an Verworfen ausgeliehen')&&await count()===0&&!await page.locator(DISCARD).isVisible(),'discard of a saved booking: shown as booked, the list emptied',said);
ok(openRecs('SSD-1TB-NVME','Verworfen').length===1,'booked once');
// Not saved (the request never reached the server): the list is locked, the server cannot be asked: it stays locked
await page.route('**/api/scan/move',r=>r.abort('connectionreset'));
await scan('SSD-1TB-NVME'); await to('Nie'); await book(); ok((await button()).trim()==='Erneut senden'&&openRecs('SSD-1TB-NVME','Nie').length===0,'lost before the server: locked, nothing saved');
await page.route('**/api/scan/move/*',r=>r.abort('connectionrefused'));
await page.click(DISCARD); await w();
ok((await button()).trim()==='Erneut senden'&&await page.locator(DISCARD).isVisible()&&(await alert()).includes('Ob die Buchung gespeichert wurde, lässt sich gerade nicht prüfen, daher bleibt die Liste gesperrt.'),'server not reachable: Discard keeps it locked and says so',await alert());
await scan('HDD-12TB-SAS'); ok(await count()===1&&(await alert()).includes('Die offene Buchung'),'still locked for scans');
await page.unroute('**/api/scan/move/*'); await page.click(DISCARD); await w();
ok((await button()).trim()==='1 an Nie ausleihen'&&!await page.locator(DISCARD).isVisible()&&await count()===1,'not saved: Discard unlocks, the list stays',await button());
ok((await alert())==='Nicht gespeichert. Die Liste lässt sich wieder ändern.'&&(await page.getAttribute('#term-alert','class')).includes('alert-info'),'3: the "No answer" alert is replaced',await alert());
await page.unroute('**/api/scan/move');
await scan('HDD-12TB-SAS'); ok(await count()===2,'scans go into the list again');
await page.click('#term-list-box [data-act=clear]'); await w(); ok(openRecs('SSD-1TB-NVME','Nie').length===0,'nothing booked for it');
// asking is for the own requests only, with the roles of the booking
const asks=await page.evaluate(async()=>{const id='ask-'+Date.now(); await fetch('/api/scan/move',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:id,rows:[{itemId:14,quantity:1}],to:'Gefragt'})});
  return [await (await fetch('/api/scan/move/'+id)).json(), await (await fetch('/api/scan/move/nie-gesendet')).json(), id];});
ok(asks[0].booked===true&&asks[0].result.rows===1&&asks[1].booked===false,'GET says booked with the saved answer, and not booked for an unknown id',JSON.stringify(asks));
const lateSend=await page.evaluate(async()=>{const r=await fetch('/api/scan/move',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:'nie-gesendet',rows:[{itemId:14,quantity:1}],to:'Zu spät'})}); return r.status+' '+await r.text();});
ok(lateSend.startsWith('400')&&lateSend.includes('Diese Liste wurde verworfen.')&&!lateSend.includes('nichts gespeichert')&&openRecs('SSD-1TB-NVME','Zu spät').length===0,'1: a request that arrives after "not booked" books nothing',lateSend);

// R4-2: the answer of Discard is lost after the server marked the list: Send again is refused once, said once; then it is a new booking
await page.route('**/api/scan/move',r=>r.abort('connectionreset'));
await scan('SSD-1TB-NVME'); await to('Markiert'); await book(); await page.unroute('**/api/scan/move');
await page.route('**/api/scan/move/*',async r=>{ await r.fetch(); await r.abort('connectionreset'); });
await page.click(DISCARD); await w(); await page.unroute('**/api/scan/move/*');
ok((await button()).trim()==='Erneut senden'&&(await alert()).includes('lässt sich gerade nicht prüfen'),'R4-2: the answer of Discard is lost: still locked',await alert());
await book(); const refusedAll=await alert();
const GONE='Diese Liste wurde verworfen, vielleicht in einem anderen Tab oder auf einem anderen Gerät. Vor dem erneuten Scannen prüfen.';
ok(refusedAll===GONE&&(await note())===GONE&&await count()===0&&await page.locator('#term-list-box [data-act=undo]').isVisible()&&await page.locator('#term-list-box [data-act=send]').isDisabled()&&!await page.locator(DISCARD).isVisible()&&openRecs('SSD-1TB-NVME','Markiert').length===0,
  'D1: the server says "discarded": not offered again, the list is emptied with Undo, said in the alert and under the button',refusedAll+' | '+await note());
ok((await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('it-scan-open-')))).length===0,'D1: and nothing is kept for it any more');
await pause(10500); ok(await page.locator('#term-list-box [data-act=undo]').isVisible(),'D1: its Undo stays (a tab that is not looked at), not only 10 seconds');
await page.click('#term-list-box [data-act=undo]'); await w();
ok(await count()===1&&(await button()).trim()==='1 an Markiert ausleihen'&&!(await note()),'D1: Undo brings it back as a new list, to check and send by hand',await button());
said=await book(); ok(said.includes('1 Artikel an Markiert ausgeliehen')&&openRecs('SSD-1TB-NVME','Markiert').length===1,'D1: sent by hand: booked once',said);
ok(await page.locator('#term-list-box [data-act=send]').isDisabled()&&await count()===0,'and the list is empty again');
shared.askId=asks[2];

// B: the answer is lost behind a proxy (502) after the save, the app restarts, Send again books once and shows the saved answer
await page.route('**/api/scan/move',async r=>{ await r.fetch(); await r.fulfill({status:502,body:'proxy: upstream restarting'}); });
await scan('CBL-CONSOLE'); await to('Neustart'); await book(); await page.unroute('**/api/scan/move');
ok((await button()).trim()==='Erneut senden'&&openRecs('CBL-CONSOLE','Neustart').length===1,'502 after the save: locked',await button());
await allPushed(); restart(); const p2=pushes.length;
said=await book();
ok(said.includes('1 Artikel an Neustart ausgeliehen')&&await count()===0&&openRecs('CBL-CONSOLE','Neustart').length===1,'after a restart, Send again: the saved answer, booked once',said);
await allPushed(); ok(pushes.length===p2,'and no second push',JSON.stringify(pushes.slice(p2)));
// the same after a restart, but with Discard
await page.route('**/api/scan/move',async r=>{ await r.fetch(); await r.fulfill({status:502,body:'proxy: upstream restarting'}); });
await scan('CBL-CONSOLE'); await to('Neustart Zwei'); await book(); await page.unroute('**/api/scan/move'); restart();
await page.click(DISCARD); said=await w();
ok(said.includes('Die Buchung war doch gespeichert worden')&&await count()===0&&openRecs('CBL-CONSOLE','Neustart Zwei').length===1,'after a restart, Discard finds it saved',said);
await scan('SSD-1TB-NVME'); await to('Doppelt'); await page.locator('#term-list-box [data-act=send]').dblclick(); await w(); ok(openRecs('SSD-1TB-NVME','Doppelt').length===1,'double tap: booked once');
const twice=await page.evaluate(async()=>{const b=JSON.stringify({requestId:'same-'+Date.now(),rows:[{itemId:14,quantity:1}],to:'Parallel'}); const r=await Promise.all([1,2,3].map(()=>fetch('/api/scan/move',{method:'POST',headers:{'Content-Type':'application/json'},body:b}))); return r.map(x=>x.status);});
ok(twice.every(s=>s===200)&&openRecs('SSD-1TB-NVME','Parallel').length===1,'three at the same time: booked once',twice.join());

// 2: the open booking is kept on the device: a reload, a new tab. Never sent by itself.
// watch(): answers the next question of the page; type: which it was, once it is answered. asked(): waits for it
const watch=(accept)=>{const box={type:''}; const h=d=>{(accept?d.accept():d.dismiss()).then(()=>{box.type=d.type();},()=>{});}; page.once('dialog',h); box.off=()=>page.off('dialog',h); box.asked=()=>until(()=>box.type); return box;};
const keptKeys=()=>page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('it-scan-open-')));
const losing=()=>page.route('**/api/scan/move',async r=>{ if(!lose) return r.continue(); lose=false; await r.fetch(); await r.abort('connectionreset'); });
lose=true; await losing();
await scan('CBL-CONSOLE'); await to('Neu geladen'); await page.fill(JOB,'J-5'); await book(); await page.unroute('**/api/scan/move');
ok((await button()).trim()==='Erneut senden'&&(await keptKeys()).length===1,'lost: locked and kept on the device',await keptKeys());
const d2=watch();
const sent=[]; const spy=r=>{ if(r.url().includes('/api/scan/move')) sent.push(r.method()); }; page.on('request',spy);
await page.reload(); await w(); d2.off();
ok(!d2.type,'reload with an open booking: the browser does not ask',d2.type);
ok(await page.locator('#term-list').isVisible()&&(await button()).trim()==='Erneut senden'&&await page.locator(DISCARD).isVisible()&&await count()===1&&await page.inputValue(WHO)==='Neu geladen'&&await page.inputValue(JOB)==='J-5',
  'after the reload: "Mehrere scannen", locked, with its row, "Wohin" and the job number',(await button())+' | '+await page.inputValue(WHO)+' | '+await page.inputValue(JOB));
ok((await note()).startsWith('Diese Buchung war noch offen, als die Seite geschlossen wurde. Keine Antwort vom Server.'),'a short note says so',await note()); await page.screenshot({path:O+'n7-reopened.png',fullPage:true});
await scan('HDD-12TB-SAS'); ok(await count()===1&&(await alert()).startsWith('HDD-12TB-SAS: Die offene Buchung'),'still locked after the reload',await alert());
const tab=await page.context().newPage(); await tab.goto('/Terminal'); await settled(tab);
ok((await tab.innerText('#term-list-box [data-act=send]')).trim()==='Erneut senden','a new tab (the old one closed) opens it locked too'); await tab.close();
await pause(500); ok(sent.length===0,'not sent by itself',sent.join()); page.off('request',spy);
said=await book(); ok(said.includes('1 Artikel an Neu geladen ausgeliehen')&&openRecs('CBL-CONSOLE','Neu geladen').length===1&&(await keptKeys()).length===0,'Send again: booked once, nothing kept any more',said);

// 4: the session ended: Send again and Discard say so, the list stays; signing in again in the same tab keeps it
lose=true; await losing();
await scan('SSD-1TB-NVME'); await to('Abgelaufen'); await book(); await page.unroute('**/api/scan/move');
const cookies=await page.context().cookies(); await page.context().clearCookies();
const SIGNED='Die Anmeldung ist abgelaufen. In einem neuen Tab erneut anmelden, die Liste bleibt hier erhalten.';
await book(); let so=await alert();
ok(so.startsWith(SIGNED)&&!so.includes('nichts gespeichert')&&await page.locator('#term-alert a[target=_blank]').count()===1&&(await button()).trim()==='Erneut senden','4: Send again signed out: says so, sign in in a new tab, still locked',so);
await page.click(DISCARD); await w(); so=await alert();
ok(so.startsWith(SIGNED)&&!so.includes('Ob die Buchung')&&(await button()).trim()==='Erneut senden','4: Discard signed out: the same',so);
const d3=watch();
await page.goto('/Auth/Login?ReturnUrl=%2FTerminal'); await page.locator('input[type=text],input:not([type])').first().fill('testadmin'); await page.locator('input[type=password]').first().fill('Local-Test-Only-42!');
await Promise.all([page.waitForNavigation(),page.locator('input[type=password]').first().press('Enter')]); await w(); d3.off();
ok(!d3.type&&page.url().endsWith('/Terminal')&&(await button()).trim()==='Erneut senden'&&await page.inputValue(WHO)==='Abgelaufen','signed in again in the same tab: the list is still there, locked',d3.type+' '+page.url());
said=await book(); ok(said.includes('1 Artikel an Abgelaufen ausgeliehen')&&openRecs('SSD-1TB-NVME','Abgelaufen').length===1,'and Send again books it once',said);

// 2: signing out forgets it (the browser asks first)
lose=true; await losing();
await scan('SSD-1TB-NVME'); await to('Abmelden'); await book(); await page.unroute('**/api/scan/move');
const d6=watch(false);
await page.click('form[data-forget] button[type=submit]'); await d6.asked(); await w(); d6.off();
ok(d6.type==='beforeunload'&&page.url().endsWith('/Terminal')&&(await keptKeys()).length===1&&(await button()).trim()==='Erneut senden','R4-6: signing out asks first; Cancel: the page stays, the booking is still kept on the device',d6.type+' '+JSON.stringify(await keptKeys()));
await page.mouse.click(600,5); const d7=watch(); await page.reload(); await w(); d7.off();
ok(!d7.type&&(await keptKeys()).length===1&&(await button()).trim()==='Erneut senden'&&await page.inputValue(WHO)==='Abmelden','R4-6: used again, then reloaded: nothing forgotten, the booking reopens',d7.type);
const d4=watch(true);
await Promise.all([page.waitForNavigation(),page.click('form[data-forget] button[type=submit]')]); await d4.asked();
d4.off(); ok(d4.type==='beforeunload'&&(await keptKeys()).length===0,'signing out: the browser asks, then the open booking is forgotten when the page leaves',d4.type);
await page.locator('input[type=text],input:not([type])').first().fill('testadmin'); await page.locator('input[type=password]').first().fill('Local-Test-Only-42!');
await Promise.all([page.waitForNavigation(),page.locator('input[type=password]').first().press('Enter')]); await w();
ok(page.url().endsWith('/Terminal')&&!await page.locator('#term-list').isVisible(),'signed in again: no open booking',page.url());

// 2: kept for more than 30 days: removed with a note, not sent
await page.click('#term-list-btn'); await w();
lose=true; await losing();
await scan('SSD-1TB-NVME'); await to('Alt'); await book(); await page.unroute('**/api/scan/move');
await page.evaluate(()=>{const k=Object.keys(localStorage).find(k=>k.startsWith('it-scan-open-')); const v=JSON.parse(localStorage.getItem(k)); v.forEach(b=>b.at-=31*864e5); localStorage.setItem(k,JSON.stringify(v));});
const sent2=[]; const spy2=r=>{ if(r.url().includes('/api/scan/move')) sent2.push(r.method()); }; page.on('request',spy2);
const d5=watch(); await page.reload(); await w(); page.off('request',spy2); d5.off();
const old=await alert();
ok(old.startsWith('Eine offene Buchung, älter als 30 Tage, wurde von diesem Gerät entfernt: ')&&old.endsWith('. Prüfen, ob sie gespeichert wurde.')&&!await page.locator('#term-list').isVisible()&&(await keptKeys()).length===0&&sent2.length===0,'older than 30 days: removed with a note, nothing sent',old);
await page.click('#term-list-btn'); await w();

const armLose=()=>{lose=true;};
return {browser,page,errs,...T,DISCARD,keptKeys,watch,losing,armLose};
}
