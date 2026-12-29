// keys.mjs: keys with the times a scanner sends them at, and clicks with those of a hand, for t-today.mjs, t-late2.mjs and the parts of
// t-n7.mjs and t-item-view.mjs.
// A scanner's keys carry the time the scanner sent them, 4 ms apart, as the page reads them (event.timeStamp). Typed
// one by one through the browser's remote protocol, a busy test machine could put more than 50 ms between them, and
// the page would rightly take the first keys as typed by a person (#68). So the keys go out with fixed time stamps.
// Nobody scans twice within a quarter of a second: keys less than 200 ms after the last one would go on with its code
// (scan-keys.js), so the next scan starts 250 ms after it at the earliest, also when the answer came sooner.
const cdps=new WeakMap(), lastKey=new WeakMap();
const keyOf=c=>/[a-z]/i.test(c)?{code:'Key'+c.toUpperCase(),vk:c.toUpperCase().charCodeAt(0)}:/[0-9]/.test(c)?{code:'Digit'+c,vk:c.charCodeAt(0)}:c==='-'?{code:'Minus',vk:189}:c==='.'?{code:'Period',vk:190}:c===' '?{code:'Space',vk:32}:c==='/'?{code:'Slash',vk:191}:null;
// withShift: as a real scanner in keyboard mode does it, with the Shift key held around each capital letter
export async function scanKeys(page,code,gap=4,withShift=false){
  await page.waitForTimeout(Math.max(0,(lastKey.get(page)??0)+250-Date.now()));
  const t0=Date.now(); await sendKeys(page,[...code,'Enter'].map((key,i)=>[key,t0+2*i*gap,withShift&&/^[A-Z]$/.test(key)]),gap);
}
async function cdpOf(page){ if(!cdps.has(page)) cdps.set(page,await page.context().newCDPSession(page)); return cdps.get(page); }
// clickAt(page, [x, y], at, count): a click at that place and time (Date.now()); count: 2 for the second one of a double click
export async function clickAt(page,[x,y],at,count=1){
  const cdp=await cdpOf(page);
  for(const [type,buttons] of [['mousePressed',1],['mouseReleased',0]]) await cdp.send('Input.dispatchMouseEvent',{type,x,y,button:'left',buttons,clickCount:count,timestamp:at/1000});
}
// sendKeys(page, [[key, its time in ms (Date.now()), with Shift], ...], held): the keys at their times, each held down for `held` ms
const SHIFT={key:'Shift',code:'ShiftLeft',windowsVirtualKeyCode:16,nativeVirtualKeyCode:16};
export async function sendKeys(page,keys,held=4){
  const cdp=await cdpOf(page), sent=[];
  for(const [c,at,withShift] of keys){
    const k=c==='Enter'?{code:'Enter',vk:13}:keyOf(c); if(!k) throw new Error('scanKeys: no key for '+JSON.stringify(c));
    const base={key:c,code:k.code,windowsVirtualKeyCode:k.vk,nativeVirtualKeyCode:k.vk,...(withShift?{modifiers:8}:{})}, text=c==='Enter'?'\r':c;
    if(withShift) sent.push(cdp.send('Input.dispatchKeyEvent',{type:'rawKeyDown',...SHIFT,modifiers:8,timestamp:at/1000}));
    sent.push(cdp.send('Input.dispatchKeyEvent',{type:'keyDown',text,unmodifiedText:text,...base,timestamp:at/1000}));
    sent.push(cdp.send('Input.dispatchKeyEvent',{type:'keyUp',...base,timestamp:(at+held)/1000}));
    if(withShift) sent.push(cdp.send('Input.dispatchKeyEvent',{type:'keyUp',...SHIFT,timestamp:(at+held)/1000}));
  }
  await Promise.all(sent); lastKey.set(page,Math.max(Date.now(),keys.at(-1)[1]+2*held));
}
