"""Fills an empty ItemLogistics database with demo data. Usage: seed.py <inventory.db>. The app must be stopped."""
import os, random, sqlite3, sys
from datetime import datetime, timedelta, timezone

random.seed(7)
db = sqlite3.connect(sys.argv[1])
db.execute("PRAGMA foreign_keys = ON")
if db.execute("SELECT count(*) FROM InventoryItems").fetchone()[0]:
    sys.exit("There are items in this database already, nothing changed.")
# DEMO_NOW: another day than today, in UTC, for the pictures of the user guide (guide-pictures.sh)
now = datetime.fromisoformat(os.environ["DEMO_NOW"]) if "DEMO_NOW" in os.environ else datetime.now(timezone.utc).replace(tzinfo=None)
ts = lambda d: d.strftime("%Y-%m-%d %H:%M:%S.%f") + "0"
day = lambda d: d.strftime("%Y-%m-%d")
ago = lambda days: min(now - timedelta(minutes=5), (now - timedelta(days=days)).replace(hour=random.randint(7, 15), minute=random.randint(0, 59), second=random.randint(0, 59)))
WHO = "demo"

def add(table, **v):
    if any(c[1] == "LocationRequired" for c in db.execute(f"PRAGMA table_info({table})")): v.setdefault("LocationRequired", 0)
    return db.execute(f"INSERT INTO {table} ({','.join(v)}) VALUES ({','.join('?' * len(v))})", list(v.values())).lastrowid

logs = []
def log(when, action, text, item=None, kind="InventoryItem"):
    logs.append((when, dict(Username=WHO, Action=action, EntityType=kind, EntityId=item, Details=text, Timestamp=ts(when))))

cats = {n: add("Categories", Name=n, Color=c) for n, c in [
    ("Network", "#0d6efd"), ("Server & Storage", "#6f42c1"), ("Components", "#fd7e14"), ("Client Devices", "#198754"),
    ("Tools", "#dc3545"), ("Cables", "#20c997"), ("Consumables", "#6c757d")]}
tags = {n: add("Tags", Name=n) for n in ["spare", "lab", "refurbished", "fiber", "customer loan"]}

R, C = 1, 0
# type, name, quantity, minimum, SKU, location, category, unit cost, tags, description, scan warning, expires in days
ITEMS = [
 (R, "SFP 1G LX", 10, 3, "SFP-1G-LX", "Shelf A1", "Network", 18.5, ["fiber"], "Single mode, 10 km, LC duplex", None, None),
 (R, "SFP+ 10G SR", 16, 4, "SFP-10G-SR", "Shelf A1", "Network", 32, ["fiber"], "Multi mode, 300 m, LC duplex", None, None),
 (R, "QSFP28 100G SR4", 4, 1, "QSFP28-SR4", "Shelf A1", "Network", 145, ["fiber"], "Multi mode, MPO-12", None, None),
 (R, "Switch 48 Port 1G PoE", 3, 1, "SW-48G-POE", "Shelf A2", "Network", 890, ["spare"], "48x RJ45 PoE+, 4x SFP+", None, None),
 (R, "Switch 24 Port 10G SFP+", 2, 1, "SW-24-10G", "Shelf A2", "Network", 1650, ["lab"], "24x SFP+, 2x QSFP28", None, None),
 (R, "WiFi 6 Access Point", 8, 2, "AP-WIFI6", "Shelf A3", "Network", 139, [], "PoE, ceiling mount included", None, None),
 (R, "Firewall Appliance", 2, 1, "FW-DESK", "Shelf A3", "Network", 540, ["spare"], "Desktop model, 8x RJ45", None, None),
 (R, "LTE Router", 4, 1, "RT-LTE", "Shelf A3", "Network", 210, ["customer loan"], "For temporary sites, SIM card inside", None, None),
 (R, "Server 1U Dual Xeon", 3, 0, "SRV-1U-X2", "Rack Lab", "Server & Storage", 2400, ["lab", "refurbished"], "2x Xeon Silver, no disks", "Two people to lift", None),
 (R, "Server 2U Storage", 1, 0, "SRV-2U-ST", "Rack Lab", "Server & Storage", 3100, ["lab"], "12x 3.5 inch bays", "Two people to lift", None),
 (R, "NAS 4 Bay", 2, 0, "NAS-4B", "Shelf B1", "Server & Storage", 480, ["customer loan"], "Without disks", None, None),
 (R, "HDD 4 TB SATA", 14, 4, "HDD-4TB", "Shelf B1", "Components", 98, [], "3.5 inch, 7200 rpm", None, None),
 (R, "HDD 12 TB SAS", 8, 2, "HDD-12TB-SAS", "Shelf B1", "Components", 235, [], "3.5 inch, 12 Gb/s", None, None),
 (R, "SSD 1 TB NVMe", 12, 4, "SSD-1TB-NVME", "Shelf B2", "Components", 79, [], "M.2 2280, PCIe 4.0", None, None),
 (R, "SSD 480 GB SATA", 9, 3, "SSD-480-SATA", "Shelf B2", "Components", 45, ["refurbished"], "2.5 inch", None, None),
 (R, "RAM 16 GB DDR4 SO-DIMM", 18, 6, "RAM-16-SO4", "Shelf B2", "Components", 38, [], "3200 MHz", "Wear ESD wrist strap", None),
 (R, "RAM 32 GB DDR4 ECC", 24, 8, "RAM-32-ECC", "Shelf B2", "Components", 74, [], "RDIMM, 3200 MHz", "Wear ESD wrist strap", None),
 (R, "CPU Xeon Silver 4314", 4, 1, "CPU-X4314", "Shelf B3", "Components", 610, [], "16 cores, 2.4 GHz", "Wear ESD wrist strap", None),
 (R, "Network Card 2x 10G SFP+", 6, 2, "NIC-2X10G", "Shelf B3", "Components", 119, [], "PCIe x8, low profile bracket included", None, None),
 (R, "Power Supply 800 W", 5, 2, "PSU-800", "Shelf B3", "Components", 165, ["spare"], "Hot swap, for 1U and 2U servers", None, None),
 (R, "Laptop 14 inch", 12, 2, "NB-14", "Cabinet C1", "Client Devices", 1150, [], "Core i5, 16 GB RAM, 512 GB SSD", None, None),
 (R, "Laptop 15 inch Workstation", 3, 1, "NB-15-WS", "Cabinet C1", "Client Devices", 2350, [], "Core i9, 64 GB RAM, RTX", None, None),
 (R, "Monitor 27 inch", 9, 2, "MON-27", "Storage Room", "Client Devices", 289, [], "QHD, USB-C with 90 W charging", None, None),
 (R, "Docking Station USB-C", 10, 3, "DOCK-USBC", "Cabinet C1", "Client Devices", 168, [], "2x DisplayPort, 1x HDMI, RJ45", None, None),
 (R, "Smartphone Test Device", 4, 0, "PHONE-TEST", "Cabinet C2", "Client Devices", 420, ["lab"], "2x Android, 2x iOS", None, None),
 (R, "Conference Camera", 2, 0, "CAM-CONF", "Cabinet C2", "Client Devices", 690, ["customer loan"], "With tripod and 5 m USB cable", None, None),
 (R, "Fiber Splicer", 1, 0, "TL-SPLICER", "Cabinet C3", "Tools", 3900, ["fiber"], "Core alignment, with cleaver", "Use safety glasses", None),
 (R, "Cable Tester", 3, 1, "TL-CABLE", "Cabinet C3", "Tools", 340, [], "RJ45 and coax, with remote unit", None, None),
 (R, "Optical Power Meter", 2, 0, "TL-OPM", "Cabinet C3", "Tools", 260, ["fiber"], "850 to 1625 nm", None, None),
 (R, "Label Printer", 2, 0, "TL-LABEL", "Workbench", "Tools", 125, [], "For 12 and 24 mm tape", None, None),
 (R, "Cordless Screwdriver", 4, 1, "TL-SCREW", "Workbench", "Tools", 89, [], "With bit set", None, None),
 (R, "Serial Console Cable", 6, 2, "CBL-CONSOLE", "Workbench", "Cables", 14, [], "USB-C to RJ45", None, None),
 (C, "Patch Cable Cat6A 1 m", 85, 30, "PC-6A-1", "Shelf D1", "Cables", 2.4, [], "Grey", None, None),
 (C, "Patch Cable Cat6A 3 m", 24, 30, "PC-6A-3", "Shelf D1", "Cables", 3.6, [], "Grey", None, None),
 (C, "Patch Cable Cat6A 10 m", 18, 10, "PC-6A-10", "Shelf D1", "Cables", 8.9, [], "Grey", None, None),
 (C, "Fiber Patch LC-LC OM4 2 m", 32, 12, "FP-OM4-2", "Shelf D2", "Cables", 6.5, ["fiber"], "Duplex, violet", None, None),
 (C, "Fiber Patch LC-LC OS2 5 m", 9, 10, "FP-OS2-5", "Shelf D2", "Cables", 7.8, ["fiber"], "Duplex, yellow", None, None),
 (C, "RJ45 Plug Cat6A", 140, 50, "RJ45-6A", "Shelf D3", "Consumables", 0.9, [], "Field assembly, tool-less", None, None),
 (C, "Cage Nut Set M6", 260, 80, "CN-M6", "Shelf D3", "Consumables", 0.35, [], "Nut, screw and washer", None, None),
 (C, "Cable Ties 200 mm", 900, 200, "CT-200", "Shelf D3", "Consumables", 0.02, [], "Black, UV resistant", None, None),
 (C, "Velcro Tape 10 m", 6, 4, "VT-10", "Shelf D3", "Consumables", 7.2, [], "Roll, 20 mm wide", None, None),
 (C, "Thermal Paste 4 g", 7, 3, "TP-4G", "Workbench", "Consumables", 6.9, [], "Syringe", None, 24),
 (C, "Isopropyl Alcohol 1 l", 5, 2, "IPA-1L", "Workbench", "Consumables", 9.5, [], "99.9 %", "Flammable, keep away from heat", 150),
 (C, "Fiber Cleaning Wipes", 3, 4, "FCW-100", "Cabinet C3", "Consumables", 12, ["fiber"], "Box of 100", None, 12),
 (C, "Label Tape 12 mm", 8, 4, "LT-12", "Workbench", "Consumables", 11.5, [], "Black on white, 8 m", None, None),
 (C, "Toner Black", 2, 2, "TN-BK", "Storage Room", "Consumables", 78, [], "For the office printer", None, -9),
 (C, "CR2032 Battery", 22, 10, "BAT-2032", "Workbench", "Consumables", 0.8, [], "Mainboard battery", None, 400),
 (C, "AAA Battery", 12, 16, "BAT-AAA", "Workbench", "Consumables", 0.45, [], None, None, 600),
]
item = {}
for (t, name, qty, low, sku, loc, cat, cost, tg, desc, warn, exp) in ITEMS:
    created = ago(random.randint(150, 320))
    i = add("InventoryItems", Name=name, Quantity=qty, Description=desc, Location=loc, SKU=sku, MinimumQuantity=low, ScanWarning=warn,
            ExpiryDate=day(now + timedelta(days=exp)) if exp is not None else None, CategoryId=cats[cat], IsPublic=0, IsMetadataMatched=0,
            CreatedAt=ts(created), UpdatedAt=ts(created), CreatedByUserId=1, ItemType=t, **({"CheckedOutCount": 0, "LostCount": 0, "OutForMaintenanceCount": 0} if t == R else {}))
    item[sku] = dict(id=i, name=name, type=t, out=0, lost=0, maint=0, qty=qty)
    for g in tg:
        add("InventoryItemTags", InventoryItemId=i, TagId=tags[g])
    add("ItemCosts", InventoryItemId=i, UnitCost=f"{cost:.2f}", PurchaseDate=day(created), UsefulLifeMonths=48 if t == R else None, UpdatedAt=ts(created))
    log(created, "Created", f"Created {'Reusable' if t == R else 'Consumable'} item '{name}'", i)

clients = [add("Clients", FirstName=f, LastName=l, Email=e, Notes=n, CreatedAt=ts(ago(200)), UpdatedAt=ts(ago(200))) for f, l, e, n in [
    ("Muster GmbH", None, "it@muster.example", "Main office, two sites"), ("Beispiel AG", None, "support@beispiel.example", None),
    ("Praxis Dr. Probe", None, "praxis@probe.example", "Visits only before 8:00"), ("Stadtwerke Demo", None, "noc@demo.example", "Fiber customer")]]
vendors = [add("Vendors", Name=n, Email=e, Notes=x, CreatedAt=ts(ago(200)), UpdatedAt=ts(ago(200))) for n, e, x in [
    ("Measuring Service Nord", "service@nord.example", "Calibration of fiber tools"), ("Device Repair Center", "repair@center.example", "Laptops and monitors")]]

suffix = lambda job: f" (job {job})" if job else ""
def checkout(sku, who, n, out_days, back_days=None, client=None, job=None, lost=False, notes=None, kit=None, quiet=False):
    it = item[sku]
    start = ago(out_days)
    back = max(ago(back_days), start + timedelta(hours=1)) if back_days is not None else None
    add("CheckoutRecords", InventoryItemId=it["id"], CheckedOutBy=who, Quantity=n, CheckedOutAt=ts(start), CheckedInAt=ts(back) if back else None,
        IsLost=int(lost), Notes=notes, ClientId=client, JobNumber=job, KitCheckoutId=kit)
    if lost: it["lost"] += n
    elif not back: it["out"] += n
    if quiet: return
    log(start, "CheckOut", f"'{who}' checked out {n}x '{it['name']}'" + suffix(job), it["id"])
    if back: log(back, "CheckIn", f"'{who}' checked in {n}x '{it['name']}'", it["id"])
    if lost: log(start + timedelta(days=3), "Lost", f"{n}x '{it['name']}' marked as lost (checked out by '{who}')", it["id"])

PEOPLE = ["Anna Berger", "Jonas Keller", "Mia Vogt", "Tim Lorenz", "Lena Hartmann", "Paul Winter"]
JOBS = [("J-2026-101", clients[0]), ("J-2026-114", clients[1]), ("J-2026-120", clients[3]), ("J-2026-131", clients[2]), ("J-2026-138", clients[0])]

# Finished loans of the last months.
for _ in range(70):
    sku = random.choice([s for s, v in item.items() if v["type"] == R and v["qty"] > 1])
    start = random.randint(12, 120)
    job, client = random.choice(JOBS) if random.random() < 0.45 else (None, None)
    checkout(sku, random.choice(PEOPLE), random.randint(1, max(1, min(4, item[sku]["qty"] // 3))), start, max(1, start - random.randint(1, 10)), client, job)

# What is out right now.
checkout("NB-14", "Anna Berger", 1, 41, notes="Home office")
checkout("NB-14", "Jonas Keller", 1, 3)
checkout("NB-15-WS", "Mia Vogt", 1, 18, notes="CAD project")
checkout("DOCK-USBC", "Anna Berger", 1, 41)
checkout("MON-27", "Anna Berger", 2, 41)
checkout("SFP-1G-LX", "Tim Lorenz", 4, 6, client=clients[3], job="J-2026-120")
checkout("SFP-10G-SR", "Tim Lorenz", 6, 6, client=clients[3], job="J-2026-120")
checkout("SW-24-10G", "Tim Lorenz", 1, 6, client=clients[3], job="J-2026-120")
checkout("AP-WIFI6", "Lena Hartmann", 5, 2, client=clients[0], job="J-2026-138")
checkout("AP-WIFI6", "Paul Winter", 1, 12, client=clients[2], job="J-2026-131")
checkout("RT-LTE", "Paul Winter", 1, 25, client=clients[2], job="J-2026-131", notes="Until the line is installed")
checkout("NAS-4B", "Jonas Keller", 1, 9, client=clients[1], job="J-2026-114")
checkout("HDD-4TB", "Jonas Keller", 4, 9, client=clients[1], job="J-2026-114")
checkout("RAM-32-ECC", "Laptop and Server Lab", 8, 15, notes="Installed in test server")
checkout("SSD-1TB-NVME", "Laptop and Server Lab", 2, 15, notes="Installed in test server")
checkout("TL-CABLE", "Lena Hartmann", 1, 2)
checkout("PHONE-TEST", "Mia Vogt", 2, 1)
checkout("CBL-CONSOLE", "Tim Lorenz", 1, 60, lost=True, notes="Left at the customer")
checkout("TL-SCREW", "Paul Winter", 1, 33, lost=True)
checkout("SFP-10G-SR", "Lena Hartmann", 1, 48, lost=True)

# Consumption over four months, with restocks, so reports and the forecast have something to show.
USE = {"PC-6A-1": 5, "PC-6A-3": 4, "PC-6A-10": 2, "FP-OM4-2": 3, "FP-OS2-5": 2, "RJ45-6A": 14, "CN-M6": 24, "CT-200": 60, "VT-10": 1, "TP-4G": 1,
       "IPA-1L": 1, "FCW-100": 1, "LT-12": 1, "TN-BK": 1, "BAT-2032": 2, "BAT-AAA": 4}
def move(sku, kind, n, when, job=None, notes=None):
    it = item[sku]
    add("StockMovements", InventoryItemId=it["id"], ChangeType=kind, Quantity=n, Timestamp=ts(when), Username=WHO, Notes=notes, JobNumber=job)
    verb = "Consumed" if kind == "Consume" else "Restocked"
    log(when, kind, f"{verb} {n}x '{it['name']}'" + suffix(job) + (f": {notes}" if notes else ""), it["id"])
for sku, n in USE.items():
    for d in sorted(random.sample(range(1, 118), 12 if n > 1 else 5), reverse=True):
        job = random.choice(JOBS)[0] if random.random() < 0.5 else None
        move(sku, "Consume", max(1, round(n * random.uniform(0.5, 1.5))), ago(d), job)
    move(sku, "Restock", n * 12, ago(random.randint(50, 80)), notes="Regular order")

# Kits
def kit(name, sku, loc, cat, parts, desc):
    c = ago(90)
    k = add("InventoryItems", Name=name, Quantity=0, Description=desc, Location=loc, SKU=sku, MinimumQuantity=0, CategoryId=cats[cat], IsPublic=0,
            IsMetadataMatched=0, CreatedAt=ts(c), UpdatedAt=ts(c), CreatedByUserId=1, ItemType=2, AllowPartial=0)
    for s, n in parts: add("KitComponents", KitItemId=k, ComponentItemId=item[s]["id"], Quantity=n)
    log(c, "Created", f"Created Kit item '{name}'", k)
    return k
work = kit("Workplace Kit", "KIT-WORK", "Cabinet C1", "Client Devices", [("NB-14", 1), ("DOCK-USBC", 1), ("MON-27", 1), ("PC-6A-3", 1)], "Everything for a new colleague")
kit("Fiber Installation Kit", "KIT-FIBER", "Cabinet C3", "Tools", [("TL-SPLICER", 1), ("TL-OPM", 1), ("FP-OS2-5", 2), ("FCW-100", 1)], "For fiber jobs at the customer")
start = ago(5)
kc = add("KitCheckouts", KitItemId=work, CheckedOutBy="Lena Hartmann", Quantity=1, CheckedOutAt=ts(start), IsLost=0, Notes="First day", NeedsReconciliation=0)
for s in ("NB-14", "DOCK-USBC", "MON-27"): checkout(s, "Lena Hartmann", 1, 5, kit=kc, quiet=True)
add("KitConsumableAllocations", KitCheckoutId=kc, ConsumableItemId=item["PC-6A-3"]["id"], AllocatedQuantity=1, UsedQuantity=0)
log(start, "KitCheckOut", "'Lena Hartmann' checked out 1x kit 'Workplace Kit'", work, "Kit")

# Maintenance: one overdue, one due soon, two fine, one away
for sku, last, months in [("TL-SPLICER", 400, 12), ("TL-OPM", 358, 12), ("TL-CABLE", 120, 12), ("FW-DESK", 30, 6)]:
    add("MaintenanceSchedules", InventoryItemId=item[sku]["id"], LastMaintainedDate=day(now - timedelta(days=last)), IntervalValue=months, IntervalUnit=1,
        Notes="Calibration" if sku.startswith("TL") else "Firmware and battery check", UpdatedAt=ts(ago(30)))
add("MaintenanceVisits", InventoryItemId=item["NB-14"]["id"], Quantity=1, VendorId=vendors[1], OutForMaintenanceAt=ts(ago(8)), Notes="Broken display")
item["NB-14"]["maint"] = 1
log(ago(8), "MaintenanceOut", "Sent 1x 'Laptop 14 inch' out for maintenance to 'Device Repair Center'", item["NB-14"]["id"])

for v in item.values():
    if v["type"] == R:
        assert v["out"] + v["lost"] + v["maint"] <= v["qty"], v
        db.execute("UPDATE InventoryItems SET CheckedOutCount=?, LostCount=?, OutForMaintenanceCount=? WHERE Id=?", (v["out"], v["lost"], v["maint"], v["id"]))
for _, entry in sorted(logs, key=lambda x: x[0]): add("ActivityLogs", **entry)
for key, value in {"module.cost.currency": "€", **{f"module.{m}.enabled": "true" for m in ("cost", "forecast", "kits", "jobs", "maintenance")}}.items():
    if not db.execute("SELECT 1 FROM AppSettings WHERE Key=?", (key,)).fetchone(): add("AppSettings", Key=key, Value=value, UpdatedAt=ts(now))
# A location row for every location in use, as the app makes one when an item is saved (the ids by name, as before)
db.execute("INSERT INTO Locations (Name) SELECT DISTINCT Location FROM InventoryItems WHERE TRIM(Location) <> '' "
           "AND Location NOT IN (SELECT Name FROM Locations) ORDER BY Location")
assert not db.execute("PRAGMA foreign_key_check").fetchall()
db.commit()
for t in ("InventoryItems", "CheckoutRecords", "StockMovements", "ActivityLogs", "Clients"): print(t, db.execute(f"SELECT count(*) FROM {t}").fetchone()[0])
