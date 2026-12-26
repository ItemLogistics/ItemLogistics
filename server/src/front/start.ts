// `server.mjs start` (#65 step 12): the server, one process with the public ports. It takes no
// arguments; everything comes from the environment (config.ts) and the database. The order of the start is that of
// startServer below; a part that is not built yet has an empty place there.
//
//   node --disable-sigusr1 --use-system-ca --openssl-legacy-provider server.mjs start
//
// One JSON line per event on stdout; "event":"ready" with the ports when they are open. SIGTERM and SIGINT end it
// (stop.ts), also while it still starts. Exit codes: 0 stopped; 1 the database could not be brought up to date, a port
// could not be opened, an error nobody caught, or not stopped in time; 2 a wrong setting or missing translations.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createApp } from '../app.ts';
import { certificateIssued } from '../audit/events.ts';
import { cleanUpTimes, ConfigError, lookupSecond, notifyLimit, notifySecond, outbound } from '../config.ts';
import { openAcme } from '../hosting/acme/service.ts';
import { caForDevices, type ServedHttps } from '../hosting/ca-file.ts';
import { httpsAtStart, type Certificate } from '../hosting/certificate.ts';
import type { HostState } from '../hosting/host-state.ts';
import { openListeners } from '../hosting/listen.ts';
import { makeLocalKey } from '../hosting/local-status.ts';
import { openLogFile } from '../hosting/log-file.ts';
import { removeOldLogs } from '../hosting/old-logs.ts';
import { removeTunnelFiles, reportTunnelAddress } from '../hosting/old-tunnel-files.ts';
import { readyMessage } from '../hosting/ready.ts';
import { redirectToHttps } from '../hosting/redirects.ts';
import { HTTPS_OFF, loadHttpsSettings } from '../hosting/settings.ts';
import { certificatesHere } from '../hosting/root-certificates.ts';
import { updaterRoot, updaterState, type RequestKind, type UpdaterState } from '../hosting/updater.ts';
import type { AppInfo } from '../lib/app-info.ts';
import { ownTimeZones, type TimeZones } from '../lib/time-zones.ts';
import { errorText, log } from '../log.ts';
import { MODULES } from '../modules/registry.ts';
import { Uploads } from '../modules/updates/state.ts';
import { loadTexts, textsFolder, type Texts } from '../modules/texts/catalog.ts';
import { loadAssets, type Assets } from '../pages/assets.ts';
import { holdOpen } from '../lib/db-access.ts';
import { openParts } from '../start-parts.ts';
import { reportCounters } from '../stock/counter-check.ts';
import { filesOf, ownOldNames, ownSettings, type OwnSettings } from '../update/setting-names.ts';
import { apiDocsFolder, loadApiDocs, serveApiDocs, type ApiDocs } from './api-docs.ts';
import { cleanEnvironment, frontConfig, type FrontConfig } from './config.ts';
import { runMigrate } from './migrate.ts';
import { createFront } from './pipeline.ts';
import { loadStaticFiles, serveStatic, type StaticFiles } from './static.ts';
import { frontSteps } from './steps.ts';
import { crash, endProcess, stopServer } from './stop.ts';

const warn = log.bind(null, 'warn');

/** What the pages show of this server: its settings, and what its certificate lacks. */
export const hostOf = (app: AppInfo, served: Pick<Certificate, 'missingIssuer'> | null): HostState =>
    ({ app, missingIssuer: served?.missingIssuer ?? null });

interface Files {
    readonly texts: Texts; readonly assets: Assets; readonly zones: TimeZones;
    readonly statics: StaticFiles; readonly docs: ApiDocs;
}

/** The translations, without which nothing starts, and the files the pages show, each missing one with a warning. */
async function loadFiles(env: NodeJS.ProcessEnv, serverFolder: string, { webroot, development }: FrontConfig): Promise<Files> {
    const texts = loadTexts(textsFolder(env, serverFolder), MODULES);
    const statics = loadStaticFiles(webroot, warn, development);
    // Without the folder the line of loadStaticFiles says it all
    const assets = loadAssets(webroot, existsSync(webroot) ? warn : () => {});
    const docs = await loadApiDocs(apiDocsFolder(serverFolder), warn);
    const zones = ownTimeZones(serverFolder, warn);
    log('info', 'files loaded', { texts: texts.folder, webroot, statics: statics.names.length, docs: docs.files.size, zones: zones.options.length });
    return { texts, assets, zones, statics, docs };
}

function settings(env: NodeJS.ProcessEnv, serverFolder: string, own: OwnSettings) {
    return {
        config: frontConfig(env, serverFolder, undefined, own), cleanUp: cleanUpTimes(env), lookups: { second: lookupSecond(env) },
        notify: { second: notifySecond(env), limitMs: notifyLimit(env), outbound: outbound(env) },
    };
}

/** Ends the start: a wrong setting with 2, everything else with 1. */
function giveUp(message: string, error?: unknown): Promise<never> {
    log('error', message, error === undefined ? {} : { error: errorText(error) });
    endProcess(error instanceof ConfigError ? 2 : 1);
    return new Promise(() => {});
}

/** The first line: what the server runs with. No setting here is secret. */
function sayStart({ info, database, proxy, development }: FrontConfig, updates: UpdaterState): void {
    log('info', 'starting', {
        version: info.version, node: process.version, pid: process.pid, database, port: info.httpPort, development,
        proxy: proxy.enabled, redirectToTls: proxy.redirectToTls, trustedProxies: proxy.trusted.length, supervised: info.supervised, updates,
    });
}

/** One warning while a setting is set under its old name too: the new one counts. The old line can go, but a way back needs it. */
function sayOldNames(env: NodeJS.ProcessEnv, own: OwnSettings): void {
    const { beside } = ownOldNames(env, own);
    if (beside.length === 0) return;
    const files = filesOf(own);
    const names = beside.map((name) => (files.has(name) ? `${name} in ${files.get(name)}` : name)).join(', ');
    warn('settings are set under their old names too: the new names count. A release from before the change reads only the old ones: '
        + 'their lines can go once nobody wants to go back to one', { event: 'old-names', names });
}

/**
 * Runs the server until a signal ends the process; it never returns. entry: the server file, main.ts or server.mjs.
 * steps: those of the front, own: what sets the settings of this service; the tests set their own.
 */
export async function startServer(env: NodeJS.ProcessEnv, entry: string, steps: typeof frontSteps = frontSteps, own = ownSettings()): Promise<never> {
    process.on('uncaughtException', (error, origin) => crash(error, origin, log));
    // Until the ports are open, a signal ends the start, with the migrate process it may have
    const starting = new AbortController();
    let stop = (reason: string): void => {
        log('info', 'stopping before the start was done', { reason });
        starting.abort();
        endProcess(0);
    };
    for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => stop(signal));

    const serverFolder = dirname(entry);
    const removed = cleanEnvironment(env);
    let set: ReturnType<typeof settings>;
    try {
        set = settings(env, serverFolder, own);
    } catch (error) {
        return giveUp('a setting is wrong', error);
    }
    const { config, cleanUp, notify, lookups } = set;
    // Taken out of the environment before any other program is started
    const ready = readyMessage(env, log);
    const logFile = openLogFile({ env, dataDir: config.dataDir });
    const root = updaterRoot(env);
    const updates = (kind?: RequestKind): UpdaterState => updaterState({ version: config.info.version, entry }, root, kind);
    sayStart(config, updates());
    if (removed.length > 0) warn('NODE_* variables are set for the server; no program it starts gets them', { names: removed.join(', ') });
    sayOldNames(env, own);
    removeOldLogs(logFile, log);

    let files: Files;
    try {
        files = await loadFiles(env, serverFolder, config);
        mkdirSync(config.dataDir, { recursive: true });
    } catch (error) {
        return giveUp('the server cannot start', error);
    }
    const failed = await runMigrate({ entry, db: config.database, log, signal: starting.signal });
    if (starting.signal.aborted) return new Promise(() => {});
    if (failed !== null) return giveUp(`the database could not be set up, so the server does not start: ${failed}`);
    reportCounters(config.database, log);
    makeLocalKey(config.dataDir, log);
    removeTunnelFiles(config.dataDir, log);
    reportTunnelAddress(config.database, log);

    const uploads = new Uploads({ root, here: updates, log });
    await uploads.begin();

    const parts = openParts({ db: config.database, version: config.info.version, env, texts: files.texts, log, cleanUp, notify, lookups });
    const closeDatabase = holdOpen(config.database, log);
    // Behind a proxy, which has the certificate, the settings are not even read
    const https = config.proxy.enabled ? HTTPS_OFF : loadHttpsSettings(config.database, log);
    const acme = await openAcme(https, {
        dataDir: config.dataDir, env, version: config.info.version, outbound: notify.outbound, log, issued: certificateIssued(parts.db),
    });
    const tls = acme?.tls ?? await httpsAtStart(https, config.dataDir, log);
    const served: ServedHttps | null = tls === null ? null : { mode: acme === null ? 'manual' : 'letsencrypt', chain: acme?.chain ?? (() => tls.chain) };
    const key = randomBytes(32).toString('base64url');
    const app = createApp(key, files.texts, log, {
        sessions: parts.sessions, notify: parts.notify, db: parts.db, outbound: parts.outbound, assets: files.assets,
        zones: files.zones, signin: { failures: parts.failures },
        host: { ...hostOf(config.info, tls), https: served, ca: caForDevices(config.dataDir, served), updates, uploads,
            ...certificatesHere(uploads.l.statusFile, updates, served) },
    });
    const front = createFront({
        info: config.info, sessions: parts.sessions, db: parts.db, texts: files.texts, log, proxy: config.proxy, commit: config.commit,
        app: (request, bindings) => app.fetch(request, bindings), key,
    }, steps({
        portRedirect: redirectToHttps(tls?.port ?? null), statics: serveStatic(files.statics),
        docs: parts.db === null ? () => null : serveApiDocs(files.docs, parts.db),
    }));
    let listeners;
    try {
        listeners = await openListeners(front, { httpPort: config.info.httpPort, tls }, log);
    } catch (error) {
        return giveUp('cannot listen', error);
    }
    const running = { listeners, parts, closeDatabase };
    let stopping = false;
    stop = (reason) => {
        if (stopping) return;
        stopping = true;
        acme?.stop();
        void stopServer(running, reason, log);
    };
    if (!await ready()) return giveUp('the server ends');
    log('info', 'ready', { event: 'ready', port: listeners.httpPort, https: listeners.httpsPort, pid: process.pid });
    parts.begin();
    void acme?.begin(listeners);
    return new Promise(() => {});
}
