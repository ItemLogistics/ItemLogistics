// The first run (#65 step 12): while there is no account, every request goes to the setup page, after the sign-in and
// the token were checked. The setup itself, the files its page loads, the two app
// manifests, the offline page (the service worker keeps it), the certificate for the devices (hosting/ca-routes.ts) and
// /health are left alone.
import { scalar } from '../db/sqlite.ts';
import type { DbAccess } from '../lib/db-access.ts';
import { equalsIgnoreCase } from '../lib/dotnet-case.ts';
import { closed, type Step } from './pipeline.ts';
import { decodedPath, empty } from './visitor.ts';

const STARTS = ['/Auth/Setup', '/css', '/js', '/lib', '/i18n/', '/fonts/'];
const PATHS = ['/manifest.webmanifest', '/terminal.webmanifest', '/Offline', '/health', '/ca.crt', '/ca.pem', '/ca-new.crt'];

const isOpen = (path: string): boolean => STARTS.some((start) => equalsIgnoreCase(path.slice(0, start.length), start))
    || PATHS.some((open) => equalsIgnoreCase(path, open)) || equalsIgnoreCase(path.slice(-4), '.ico');

/** Whether there is an account. Asked at every request and never kept: a restored backup may have none. */
export const hasAccount = (db: DbAccess): boolean => db.read((d) => Number(scalar(d, 'SELECT EXISTS (SELECT 1 FROM Users)')) === 1);

/** Sends the request to the setup page while there is no account. */
export const checkFirstRun: Step = (call, parts) => {
    if (isOpen(decodedPath(call.path))) return null;
    if (parts.db === null) return closed();
    return hasAccount(parts.db) ? null : empty(302, { Location: '/Auth/Setup' });
};
