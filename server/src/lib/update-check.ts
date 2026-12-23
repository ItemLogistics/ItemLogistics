// The update check (#65 step 11; Services/UpdateCheckService.cs before). No package names a repository
// (.forgejo/scripts/disable-update-check.sh), so nobody is asked: the answer is the one of an app without a repository.
//   POST /api/updates/check   any signed-in visitor; 403 while the switch "privacy.updates" is off
// The pages ask the two questions below: the tab "App Info" shows its button, and the tab "General" says under the switch that
// this version does not use it.
import type { Hono } from 'hono';
import type { Db } from '../db/sqlite.ts';
import type { Texts } from '../modules/texts/catalog.ts';
import { language } from '../visitor.ts';
import { jsonError, ok } from './answers.ts';
import type { AppInfo } from './app-info.ts';
import type { DbAccess } from './db-access.ts';
import { refused, SIGNED_IN } from './guard.ts';
import { switchOn } from './settings.ts';

export const UPDATE_CHECK_PATH = '/api/updates/check';
/** The switch of the update check on the tab "General" (InternetSwitches.Updates) */
export const UPDATES_KEY = 'privacy.updates';

/** Whether the app names a repository to ask at all. */
export const updatesConfigured = (app: AppInfo): boolean => app.repository !== '';
/** Whether a visitor may ask for a newer version. */
export const updatesAllowed = (db: Db, app: AppInfo): boolean => updatesConfigured(app) && switchOn(db, UPDATES_KEY);

export function registerUpdateCheck(app: Hono, db: DbAccess | null, texts: Texts, info: AppInfo): void {
    app.post(UPDATE_CHECK_PATH, (c) => {
        const no = refused(c, db, SIGNED_IN);
        if (no !== null) return no;
        const t = texts.translator(language(c));
        if (!db!.read((d) => switchOn(d, UPDATES_KEY))) return jsonError(c, 403, t('The update check is turned off.'));
        return ok(c, { hasUpdate: false, latestVersion: null, releaseUrl: null, currentVersion: info.version });
    });
}
