// seal-pages.mjs: cases with seals (#460), for t-seals.mjs and t-seals-more.mjs, on top of the scan window and the Terminal of scan-view-pages.mjs.
// cases(port): the modules Seals and Installed Parts on, an item with numbered cases, one of parts, and what the tests ask about them.
import { ok, settled, until } from './lib.mjs'; import { begin, flat } from './scan-view-pages.mjs';

export async function cases(port, { on = true } = {}) {
  const t = await begin(port), { db, turn, add, post, page } = t;
  turn(on, 'seals'); turn(true, 'machines');
  await page.goto('/Inventory');
  const number = async (itemId, ...serials) => { for (const serialNumber of serials) await post('inventory/units/add', { itemId, serialNumber }); };
  const box = add('Seal Case', 'SEAL-CASE', 12), cable = add('Seal Cable', 'SEAL-CABLE', 9), loose = add('Seal Loose', 'SEAL-LOOSE', 3);
  await number(box, ...[1, 2, 3, 4, 5, 6, 7, 8].map(n => `SC-${n}`)); await number(cable, 'CB-1', 'CB-2', 'CB-3');
  const unit = serial => db('select Id from ItemUnits where SerialNumber=?', serial)[0].Id;
  let sent = 0;
  const put = (serial, no, by) => post('seals/put', { requestId: `put-${++sent}-${no}`, unitId: unit(serial), number: no, recordId: null }, by);
  /** The last seal of a case as it is stored, "A-1 on" or "A-1 Broken" */
  const seal = serial => { const row = db('select Number n, Outcome o from Seals where UnitId=? order by Id desc', unit(serial))[0]; return row ? `${row.n} ${row.o ?? 'on'}` : ''; };
  /** Where a piece is: in check there, with somebody, in a machine, or on the shelf */
  const where = serial => {
    const [open] = db('select r.CheckedOutBy b, r.Notes n, k.CheckoutRecordId c, l.Name p, coalesce(r.InstalledInUnitId, r.InstalledInClientMachineId) m from CheckoutRecords r left join CheckRecords k on k.CheckoutRecordId=r.Id left join Locations l on l.Id=k.LocationId where r.UnitId=? and r.CheckedInAt is null', unit(serial));
    return !open ? 'shelf' : (open.c ? `check ${open.p}` : open.m ? 'inside' : `out ${open.b}`) + (open.n ? ` (${open.n})` : '');
  };
  const lend = (serial, who = 'Miller', by) => t.lend(db('select InventoryItemId i from ItemUnits where SerialNumber=?', serial)[0].i, who, { unitId: unit(serial), recordId: 0 }, by);
  /** A part into a case, as "Scan several" books it */
  const install = async (part, into) => { const row = db('select InventoryItemId i from ItemUnits where SerialNumber=?', part)[0]; return post('scan/move', { requestId: `into-${++sent}`, intoUnitId: unit(into), rows: [{ itemId: row.i, quantity: 1, unitId: unit(part) }] }); };
  const place = name => { db('insert into Locations (Name) values (?)', name); const id = db('select Id from Locations where Name=?', name)[0].Id; db('insert into CheckPlaces (LocationId) values (?)', id); return id; };
  return { ...t, box, cable, loose, number, unit, put, seal, where, lend, install, place };
}
/** What a page has of the question about a seal, and its buttons */
export const question = (p, root = 'body') => {
  const box = p.locator(`${root} [data-seal-ask]`), now = () => box.innerText({ timeout: 2000 }).catch(() => null);
  // An answer counts from a moment after it came in, or a double click would give one: so it is pressed until something happens
  const press = async (answer, it = box.locator(`[data-seal-answer="${answer}"]`)) => { await it.waitFor(); const before = await now(); await until(async () => { await it.click({ timeout: 2000 }).catch(() => {}); return await now() !== before; }); await settled(p); };
  return { box, text: async () => flat(await box.innerText()), press, says: () => box.locator('[role=status]').innerText(),
    answers: async () => (await box.locator('[data-seal-answer]').evaluateAll(all => all.map(el => el.dataset.sealAnswer))).join(','), isOpen: () => box.isVisible(), open: () => box.waitFor() };
};
export { flat, ok, until, settled };
