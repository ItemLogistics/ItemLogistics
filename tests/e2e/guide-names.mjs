// guide-names.mjs: the demo data for the pictures of the user guide (guide-pictures.mjs, #200). seed.py makes it in English and with more
// to do than a picture can show. tidy() leaves one or two rows of each kind; german() gives everything that is seen a German name.
// People and companies stay: all of them are invented. A text that seed.py no longer has stops the script, so nothing stays English unseen.
import { DatabaseSync } from 'node:sqlite';

const ITEMS = {
  'Switch 48 Port 1G PoE': 'Switch 48 Ports 1G PoE', 'Switch 24 Port 10G SFP+': 'Switch 24 Ports 10G SFP+',
  'WiFi 6 Access Point': 'WLAN-Access-Point', 'Firewall Appliance': 'Firewall', 'LTE Router': 'LTE-Router', 'Server 1U Dual Xeon': 'Server 1 HE Dual Xeon',
  'Server 2U Storage': 'Server 2 HE Storage', 'NAS 4 Bay': 'NAS mit 4 Schächten', 'Network Card 2x 10G SFP+': 'Netzwerkkarte 2x 10G SFP+', 'Power Supply 800 W': 'Netzteil 800 W',
  'Laptop 14 inch': 'Laptop 14 Zoll', 'Laptop 15 inch Workstation': 'Laptop 15 Zoll Workstation', 'Monitor 27 inch': 'Monitor 27 Zoll', 'Docking Station USB-C': 'Dockingstation USB-C',
  'Smartphone Test Device': 'Smartphone zum Testen', 'Conference Camera': 'Konferenzkamera', 'Fiber Splicer': 'Glasfaser-Spleißgerät', 'Cable Tester': 'Kabeltester',
  'Optical Power Meter': 'Optisches Leistungsmessgerät', 'Label Printer': 'Etikettendrucker', 'Cordless Screwdriver': 'Akkuschrauber', 'Serial Console Cable': 'Konsolenkabel seriell',
  'Patch Cable Cat6A 1 m': 'Patchkabel Cat6A 1 m', 'Patch Cable Cat6A 3 m': 'Patchkabel Cat6A 3 m', 'Patch Cable Cat6A 10 m': 'Patchkabel Cat6A 10 m',
  'Fiber Patch LC-LC OM4 2 m': 'Glasfaserkabel LC-LC OM4 2 m', 'Fiber Patch LC-LC OS2 5 m': 'Glasfaserkabel LC-LC OS2 5 m', 'RJ45 Plug Cat6A': 'RJ45-Stecker Cat6A',
  'Cage Nut Set M6': 'Käfigmuttern-Set M6', 'Cable Ties 200 mm': 'Kabelbinder 200 mm', 'Velcro Tape 10 m': 'Klettband 10 m', 'Thermal Paste 4 g': 'Wärmeleitpaste 4 g',
  'Isopropyl Alcohol 1 l': 'Isopropanol 1 l', 'Fiber Cleaning Wipes': 'Glasfaser-Reinigungstücher', 'Label Tape 12 mm': 'Schriftband 12 mm', 'Toner Black': 'Toner Schwarz',
  'CR2032 Battery': 'Batterie CR2032', 'AAA Battery': 'Batterie AAA', 'Workplace Kit': 'Kit Arbeitsplatz', 'Fiber Installation Kit': 'Kit Glasfasermontage',
};
const DESCRIPTIONS = { 'PoE, ceiling mount included': 'PoE, mit Deckenhalterung', 'RJ45 and coax, with remote unit': 'RJ45 und Koax, mit Gegenstück', 'Without disks': 'Ohne Festplatten' };
const CATEGORIES = { Network: 'Netzwerk', 'Server & Storage': 'Server und Speicher', Components: 'Komponenten', 'Client Devices': 'Arbeitsplatzgeräte', Tools: 'Werkzeug', Cables: 'Kabel', Consumables: 'Verbrauchsmaterial' };
const PLACES = { Shelf: 'Regal', Cabinet: 'Schrank', 'Rack Lab': 'Rack Labor', 'Storage Room': 'Lagerraum', Workbench: 'Werkbank', Returns: 'Rückgabe' };
const TAGS = { spare: 'Ersatz', lab: 'Labor', refurbished: 'gebraucht', fiber: 'Glasfaser', 'customer loan': 'Kundenleihgabe' };
const NOTES = { 'Until the line is installed': 'Bis die Leitung liegt' };
const CLIENTS = { 'Main office, two sites': 'Hauptsitz, zwei Standorte' };

function change(port, work) {
  const db = new DatabaseSync(new URL(`./.data/${+port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  const run = (sql, ...values) => { if (!db.prepare(sql).run(...values).changes) throw new Error(`guide-names.mjs: no such demo data: ${values.join(', ')} (${sql})`); };
  try { db.exec('BEGIN'); work(run, (sql, ...values) => db.prepare(sql).get(...values).Id); db.exec('COMMIT'); } finally { db.close(); }
}

/** One item is overdue, one is in check and one is low; what is out for a few days stays. */
export const tidy = port => change(port, (run, id) => {
  const today = process.env.GUIDE_NOW.slice(0, 10), item = sku => id('SELECT Id FROM InventoryItems WHERE SKU = ?', sku);
  run(`UPDATE CheckoutRecords SET CheckedInAt = strftime('%Y-%m-%d %H:%M:%f', CheckedOutAt, '+2 days') || '0000' WHERE CheckedInAt IS NULL AND IsLost = 0 AND CheckedOutAt < date(?, '-7 days')
    AND InventoryItemId <> ?`, today, item('RT-LTE'));
  run('UPDATE CheckoutRecords SET CheckedOutBy = ? WHERE CheckedInAt IS NULL AND IsLost = 0 AND InventoryItemId = ?', 'In check: Returns', item('TL-CABLE'));
  run('INSERT INTO Locations (Name) VALUES (?)', 'Returns');
  const place = id('SELECT Id FROM Locations WHERE Name = ?', 'Returns');
  run('INSERT INTO CheckPlaces (LocationId) VALUES (?)', place);
  run('INSERT INTO CheckRecords (CheckoutRecordId, LocationId) SELECT Id, ? FROM CheckoutRecords WHERE CheckedOutBy = ?', place, 'In check: Returns');
  run(`UPDATE InventoryItems SET CheckedOutCount = (SELECT coalesce(sum(Quantity), 0) FROM CheckoutRecords WHERE InventoryItemId = InventoryItems.Id AND CheckedInAt IS NULL AND IsLost = 0) WHERE ItemType = 1`);
  // Low is counted by what is available, as the app does it (src/stock/items.ts)
  run(`UPDATE InventoryItems SET MinimumQuantity = 0 WHERE SKU <> ? AND Quantity - coalesce(CheckedOutCount, 0) - coalesce(LostCount, 0) - coalesce(OutForMaintenanceCount, 0) <= MinimumQuantity`, 'BAT-AAA');
  run('UPDATE InventoryItems SET ExpiryDate = date(ExpiryDate, ?) WHERE ExpiryDate IS NOT NULL', '+1 year');
  run('UPDATE MaintenanceSchedules SET LastMaintainedDate = date(?, ?)', today, '-40 days');
});

export const german = port => change(port, run => {
  for (const [en, de] of Object.entries(ITEMS)) run('UPDATE InventoryItems SET Name = ? WHERE Name = ?', de, en);
  for (const [en, de] of Object.entries(DESCRIPTIONS)) run('UPDATE InventoryItems SET Description = ? WHERE Description = ?', de, en);
  for (const [en, de] of Object.entries(CATEGORIES)) run('UPDATE Categories SET Name = ? WHERE Name = ?', de, en);
  for (const [en, de] of Object.entries(TAGS)) run('UPDATE Tags SET Name = ? WHERE Name = ?', de, en);
  for (const [en, de] of Object.entries(PLACES)) {
    run('UPDATE Locations SET Name = replace(Name, ?, ?) WHERE instr(Name, ?) = 1', en, de, en);
    if (en !== 'Returns') run('UPDATE InventoryItems SET Location = replace(Location, ?, ?) WHERE instr(Location, ?) = 1', en, de, en);
  }
  for (const [en, de] of Object.entries(NOTES)) run('UPDATE CheckoutRecords SET Notes = ? WHERE Notes = ?', de, en);
  for (const [en, de] of Object.entries(CLIENTS)) run('UPDATE Clients SET Notes = ? WHERE Notes = ?', de, en);
  run('UPDATE CheckoutRecords SET CheckedOutBy = ? WHERE CheckedOutBy = ?', 'In check: Rückgabe', 'In check: Returns');
});
