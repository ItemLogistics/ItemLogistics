// scan-parts-data.mjs: devices and parts for the tests of the scan view Parts (#462), t-scan-views-parts.mjs and t-scan-views-sides.mjs. A server, which can have software;
// laptops, which cannot; RAM and cards with a number, SSDs without, and paste that is used up. A client's machine, CM-9.
import { AT } from './scan-view-pages.mjs';
export async function partsData({ db, add, page, post, check, client }) {
  db("insert into Categories (Name, LocationRequired, HasSoftware) values ('View Servers', 0, 1)");
  const server = add('Server', 'PV-SRV', 2), laptop = add('Laptop', 'PV-LAP', 6), ram = add('RAM', 'PV-RAM', 12), ssd = add('SSD', 'PV-SSD', 60), card = add('Card', 'PV-CRD', 4), paste = add('Paste', 'PV-PST', 90, 0);
  db("update InventoryItems set CategoryId=(select Id from Categories where Name='View Servers') where Id=?", server);
  await page.goto('/'); const units = {}, unit = sn => units[sn];
  for (const [item, name, n] of [[server, 'PS', 2], [laptop, 'PL', 5], [ram, 'PR', 8], [card, 'PC', 2]]) for (let i = 1; i <= n; i++) units[`${name}-${i}`] = (await post('inventory/units/add', { itemId: item, serialNumber: `${name}-${i}` })).id;
  const desk = (await post('machines/client/add', { clientId: client.Miller, name: 'Front Desk', number: 'CM-9' })).id;
  /** What is in a device: "RAM PR-1, SSD 2" */
  const inside = sn => db(`select i.Name n, u.SerialNumber s, r.Quantity q from CheckoutRecords r join InventoryItems i on i.Id=r.InventoryItemId left join ItemUnits u on u.Id=r.UnitId where r.CheckedInAt is null and ${sn === 'CM-9' ? 'r.InstalledInClientMachineId' : 'r.InstalledInUnitId'}=? order by i.Name, u.SerialNumber`, sn === 'CM-9' ? desk : units[sn]).map(r => `${r.n} ${r.s ?? r.q}`).join(', ');
  const move = (rows, to) => post('scan/move', { requestId: crypto.randomUUID(), rows: rows.map(([itemId, what]) => ({ itemId, quantity: typeof what === 'number' ? what : 1, recordId: null, moveAll: false, ...typeof what === 'string' && { unitId: units[what] } })), locationId: null, check: null, to: null, clientId: null, jobNumber: null, ...to });
  /** install('PL-1', [ram, 'PR-1'], [ssd, 3]) */
  const install = (into, ...rows) => { const comesBack = rows.at(-1) === 'back'; return move(rows.filter(row => row !== 'back'), { ...into === 'CM-9' ? { intoClientMachineId: desk } : { intoUnitId: units[into] }, ...comesBack && { comesBack } }); };
  const recordOf = sn => db('select Id from CheckoutRecords where UnitId=? and CheckedInAt is null', units[sn])[0].Id, takeOut = sn => post('inventory/checkin', { recordId: recordOf(sn), notes: null });
  const intoCheck = (itemId, sn) => move([[itemId, sn]], { locationId: check, check: true });
  /** A part that is lost while it is in a device */
  const lose = async (into, itemId, sn) => { await install(into, [itemId, sn]); await post('inventory/lost', { recordId: recordOf(sn), notes: null }); };
  /** Everything is on the shelf again; what is in a part comes out first */
  const clean = async () => { const of = more => db(`select Id from CheckoutRecords where InventoryItemId in (?, ?, ?, ?, ?) and ${more} order by Id desc`, server, laptop, ram, ssd, card);
    for (const { Id } of of('IsLost=1')) await post('inventory/found', { recordId: Id, notes: null });
    for (const { Id } of of('CheckedInAt is null')) await post('inventory/checkin', { recordId: Id, notes: null }); };
  const ask = on => db("insert or replace into AppSettings (Key, Value, UpdatedAt) values ('module.machines.ask', ?, ?)", String(on), AT);
  return { server, laptop, ram, ssd, card, unit, inside, install, takeOut, intoCheck, lose, clean, ask };
}
