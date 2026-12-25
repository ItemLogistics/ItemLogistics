// The hand-written part of each module's screen (module-screen.ts), by the module's key: modules/<key>/panel.ts, the public
// API's in public-api/. A module has one when its manifest says panel: true (test/module-screen.test.ts). They are listed
// here and not in the manifests, so that a manifest stays free of code of a page.
import type { Html } from '../../pages/html.ts';
import { auditPanel } from '../audit/panel.ts';
import { costPanel } from '../cost/panel.ts';
import { emailPanel } from '../email/panel.ts';
import { forecastPanel } from '../forecast/panel.ts';
import { lookupPanel } from '../lookup/panel.ts';
import { maintenancePanel } from '../maintenance/panel.ts';
import { apiPanel } from '../public-api/panel.ts';
import { sdsPanel } from '../sds/panel.ts';
import { webhooksPanel } from '../webhooks/panel.ts';
import type { View } from './types.ts';

export const PANELS: ReadonlyMap<string, (v: View) => Html> = new Map([
    ['sds', sdsPanel], ['cost', costPanel], ['forecast', forecastPanel], ['webhooks', webhooksPanel], ['api', apiPanel],
    ['maintenance', maintenancePanel], ['email', emailPanel], ['lookup', lookupPanel], ['audit', auditPanel],
]);
