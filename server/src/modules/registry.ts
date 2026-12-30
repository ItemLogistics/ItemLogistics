// The modules of the app (#65 step 8) in the order of the Settings page, each from its manifest (modules/<key>/module.ts, the
// public API's in public-api/), and whether a module is on. The frame of every page tells its scripts which are on
// (window.modules) and shows a few fields only when one is.
import type { Db } from '../db/db.ts';
import { setting } from '../lib/settings.ts';
import { assetNumber } from './asset-number/module.ts';
import { audit } from './audit/module.ts';
import { cost } from './cost/module.ts';
import { email } from './email/module.ts';
import { forecast } from './forecast/module.ts';
import { jobs } from './jobs/module.ts';
import { kits } from './kits/module.ts';
import { labels } from './labels/module.ts';
import { lookup } from './lookup/module.ts';
import { machines } from './machines/module.ts';
import { maintenance } from './maintenance/module.ts';
import type { Module } from './manifest.ts';
import { numbers } from './numbers/module.ts';
import { orders } from './orders/module.ts';
import { api } from './public-api/module.ts';
import { reports } from './reports/module.ts';
import { scanViews } from './scan-views/module.ts';
import { sds } from './sds/module.ts';
import { seals } from './seals/module.ts';
import { search } from './search/module.ts';
import { services } from './services/module.ts';
import { software } from './software/module.ts';
import { webhooks } from './webhooks/module.ts';

export const MODULES: readonly Module[] = [sds, cost, forecast, webhooks, api, kits, jobs, orders, services, software, numbers, assetNumber, maintenance, machines, seals, scanViews, email, lookup, reports, labels, search, audit];

/**
 * A module that is off by default is on only with "true", one that is on by default is off only with "false", or with a row that has no
 * value: so a module that is off by default is switched off (settings/modules.ts), and it stays off when a later release has it on.
 */
function switched(db: Db, { key, enabledByDefault }: Module): boolean {
    const stored = setting(db, `module.${key}.enabled`);
    return enabledByDefault ? stored !== 'false' && stored !== null : stored === 'true';
}

/** Every module and whether it is on, in the registry's order (GetEnabledMapAsync): one read of AppSettings each. */
export type ModuleMap = Readonly<Record<string, boolean>>;

export function enabledMap(db: Db): ModuleMap {
    return Object.fromEntries(MODULES.map((m) => [m.key, switched(db, m)]));
}

/**
 * Whether a module is on: how a service or a page asks. An unknown key is off; keys are compared ignoring case. The routes
 * and handlers that belong to a module do not ask: lib/module-guard.ts does it before them.
 */
export function isOn(db: Db, key: string): boolean {
    const module = MODULES.find((m) => m.key === key.toLowerCase());
    return module !== undefined && switched(db, module);
}
