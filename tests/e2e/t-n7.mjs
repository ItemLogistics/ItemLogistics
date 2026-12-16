// t-n7.mjs <port>: #7 Scan several in the Terminal, every "Done when" point as a user does it. The parts are in n7/ and
// run in this order on one database: German on a desktop (de-list, de-tabs, de-more), English on a phone, rights.
import { ok, diff, ntfy } from './n7/common.mjs'; import { summary } from './lib.mjs';
import * as deList from './n7/de-list.mjs'; import * as deTabs from './n7/de-tabs.mjs'; import * as deMore from './n7/de-more.mjs';
import * as enPhone from './n7/en-phone.mjs'; import * as rights from './n7/rights.mjs';
const de = await deList.run(); await deTabs.run(de); await deMore.run(de);
await enPhone.run();
await rights.run();
ok(diff().length===0,'counters match the records at the end',JSON.stringify(diff()));
ntfy.close(); summary();
