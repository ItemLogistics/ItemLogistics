// The modules of the app (#65 step 8), as ModuleRegistry.cs lists them: key, order and whether a module is on before
// anybody switched it (the online lookup and the reports). The frame of every page tells its scripts which are on (window.modules)
// and shows a few fields only when one is. test/module-registry.test.ts reads ModuleRegistry.cs and fails on another
// key, order or default.
import type { Db } from '../db/sqlite.ts';
import { moduleOn } from '../lib/settings.ts';

export interface Module {
    readonly key: string;
    readonly enabledByDefault: boolean;
}

export const MODULES: readonly Module[] = [
    { key: 'sds', enabledByDefault: false },
    { key: 'cost', enabledByDefault: false },
    { key: 'forecast', enabledByDefault: false },
    { key: 'webhooks', enabledByDefault: false },
    { key: 'api', enabledByDefault: false },
    { key: 'kits', enabledByDefault: false },
    { key: 'jobs', enabledByDefault: false },
    { key: 'numbers', enabledByDefault: false },
    { key: 'maintenance', enabledByDefault: false },
    { key: 'email', enabledByDefault: false },
    { key: 'lookup', enabledByDefault: true },
    { key: 'reports', enabledByDefault: true },
];

/** Every module and whether it is on, in the registry's order (GetEnabledMapAsync): one read of AppSettings each. */
export type ModuleMap = Readonly<Record<string, boolean>>;

export function enabledMap(db: Db): ModuleMap {
    return Object.fromEntries(MODULES.map((m) => [m.key, moduleOn(db, m.key, m.enabledByDefault)]));
}

/** IsEnabledAsync: an unknown key is off. Keys are compared ignoring case, as the registry does. */
export function isOn(db: Db, key: string): boolean {
    const module = MODULES.find((m) => m.key === key.toLowerCase());
    return module !== undefined && moduleOn(db, module.key, module.enabledByDefault);
}
