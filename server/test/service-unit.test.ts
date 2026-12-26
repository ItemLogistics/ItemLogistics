// The unit of the package (linux/system/itemlogistics.service, #65 step 13) against the
// program it starts, which is the Node that runs these tests (the pin of .forgejo/scripts/fetch-node.sh): it takes away
// every NODE_* variable that this Node reads, and holds nothing but the settings written here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APP_RULES } from '../src/update/service.ts';
import { KINDS } from '../src/update/web-run.ts';

const repo = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const unit = repo('linux/system/itemlogistics.service');
/** The settings of a unit without comments, each as "[Section] Name=value" */
function settings(text: string): string[] {
    let section = '';
    return text.split('\n').flatMap((line) => {
        if (line.startsWith('[')) section = line;
        return line === '' || line.startsWith('#') || line.startsWith('[') ? [] : [`${section} ${line}`];
    });
}

/**
 * Names in the program that are no environment variables it reads: numbers and texts of its own, and the two that
 * `node --run` only sets. Each by its full name, so that a new one shows up here; only NODE_PERFORMANCE_*, the constants
 * of perf_hooks, goes by its beginning.
 */
const CONSTANTS = new Set([
    'NODE_BINDING_CONTEXT_AWARE_CPP', 'NODE_BINDING_CONTEXT_AWARE_INTERNAL', 'NODE_BINDING_EXTERNAL_REFERENCE',
    'NODE_BUILTIN_MODULE_CONTEXT_AWARE', 'NODE_CLUSTER', 'NODE_DEBUG_ENABLED', 'NODE_HANDLE', 'NODE_HANDLE_ACK',
    'NODE_HANDLE_NACK', 'NODE_MODULE_VERSION', 'NODE_OPENSSL_CONF_NAME', 'NODE_OPTH', 'NODE_RUN_PACKAGE_JSON_PATH',
    'NODE_RUN_SCRIPT_NAME', 'NODE_SEAL', 'NODE_SEA_BLOB', 'NODE_SEA_FUSE', 'NODE_SOCKET_ALL_CLOSED', 'NODE_SOCKET_COUNT',
    'NODE_SOCKET_GET_COUNT', 'NODE_SOCKET_NOTIFY_CLOSE', 'NODE_USE_V8_PLATFORM',
]);

test('the unit takes away every NODE_* variable the pinned Node reads', () => {
    assert.equal(process.version, `v${/^NODE_VERSION=(.*)$/m.exec(repo('.forgejo/scripts/fetch-node.sh'))?.[1]}`, 'the tests run on the pinned Node');
    const program = readFileSync(process.execPath).toString('latin1');
    const names = new Set([...program.matchAll(/(?<![A-Za-z0-9_])NODE_[A-Z0-9_]+(?![A-Za-z0-9_])/g)].map(([name]) => name));
    for (const name of ['NODE_OPTIONS', 'NODE_EXTRA_CA_CERTS', 'NODE_V8_COVERAGE']) assert.ok(names.has(name), `${name} was not found: the search is wrong`);
    const read = [...names].filter((name) => !CONSTANTS.has(name) && !name.startsWith('NODE_PERFORMANCE_')).sort();
    const taken = settings(unit).flatMap((line) => /UnsetEnvironment=(.*)$/.exec(line)?.[1]?.split(' ') ?? []);
    assert.deepEqual(taken, read, 'UnsetEnvironment= of the unit; a new name that is no variable goes into CONSTANTS here');
});

test('the unit of the test instance starts the same command, and takes away the same variables', () => {
    const theirs = settings(repo('.forgejo/deploy/inventar.service'));
    const part = (lines: string[], name: RegExp): string[] => lines.filter((line) => name.test(line)).map((line) => line.replaceAll('/srv/inventar/', '/opt/itemlogistics/'));
    for (const name of [/ ExecStart=/, / UnsetEnvironment=/, / (?:Type|NotifyAccess|Restart|RestartSec|SuccessExitStatus)=/, / Environment=UV_/])
        assert.deepEqual(part(theirs, name), part(settings(unit), name));
    // Its settings: those the server reads (front/config.ts), and none of its own time
    assert.deepEqual(part(theirs, / Environment=/).filter((line) => !line.includes('=UV_')), ['DATA=/var/lib/inventar', 'HOME=/var/lib/inventar', 'PROXY_PORT=5050',
        'PROXY_TRUSTED_PROXIES=127.0.0.1'].map((set) => `[Service] Environment=${set.startsWith('HOME') ? '' : 'ITEMLOGISTICS_'}${set}`));
});

test('the unit holds these settings and no others, in this order', () => {
    assert.deepEqual(settings(unit).filter((line) => !line.includes('UnsetEnvironment=')), [
        '[Unit] Description=ItemLogistics',
        '[Unit] Requires=itemlogistics-update-resume.service',
        '[Unit] After=network.target itemlogistics-update-resume.service',
        '[Unit] Wants=itemlogistics-update.path',
        '[Unit] StartLimitIntervalSec=0',
        '[Service] Type=notify',
        '[Service] NotifyAccess=all',
        '[Service] User=itemlogistics',
        '[Service] Group=itemlogistics',
        '[Service] WorkingDirectory=/opt/itemlogistics/current',
        '[Service] ExecStart=/opt/itemlogistics/current/node/node --disable-sigusr1 --use-system-ca --openssl-legacy-provider /opt/itemlogistics/current/node/server.mjs start',
        '[Service] Restart=always',
        '[Service] RestartSec=5',
        '[Service] SuccessExitStatus=SIGKILL',
        '[Service] TimeoutStartSec=15min',
        '[Service] StateDirectory=itemlogistics itemlogistics-update/inbox',
        '[Service] StateDirectoryMode=0750',
        '[Service] UMask=0027',
        '[Service] Environment=ITEMLOGISTICS_DATA=/var/lib/itemlogistics',
        '[Service] Environment=ITEMLOGISTICS_LOG_DIR=/var/lib/itemlogistics/logs',
        '[Service] Environment=UV_THREADPOOL_SIZE=8',
        '[Service] AmbientCapabilities=CAP_NET_BIND_SERVICE',
        '[Service] CapabilityBoundingSet=CAP_NET_BIND_SERVICE',
        // Their list is that of the updater, in the next test
        ...APP_RULES.map((rule) => `[Service] ${rule}`),
        '[Install] WantedBy=multi-user.target',
    ]);
});

test('what the updater runs beside the app has every rule of the unit against a program that was taken over', () => {
    const rules = settings(unit).filter((line) => /^\[Service\] (NoNewPrivileges|Protect|Private|Restrict(?!art)|LockPersonality|SystemCall)/.test(line));
    assert.deepEqual(APP_RULES.map((rule) => `[Service] ${rule}`), rules);
    // From NoNewPrivileges= on, the unit holds nothing but these rules, so that a new one of another kind shows up here
    const mine = settings(unit);
    assert.deepEqual(mine.slice(mine.indexOf('[Service] NoNewPrivileges=true'), mine.indexOf('[Install] WantedBy=multi-user.target')), rules);
});

test('a few quick restarts do not keep the app down: neither its unit nor the resume unit before it has a start limit', () => {
    for (const text of [unit, repo('linux/system/itemlogistics-update-resume.service')])
        assert.ok(settings(text).includes('[Unit] StartLimitIntervalSec=0'));
    assert.ok(settings(unit).includes('[Unit] Requires=itemlogistics-update-resume.service'));
});

test('the units of an update from the browser: fixed commands, no limit that ends the watching, nothing that starts for ever', () => {
    const update = 'ExecStart=/opt/itemlogistics/updater/node/node /opt/itemlogistics/updater/node/update.mjs';
    const service = settings(repo('linux/system/itemlogistics-update.service'));
    assert.deepEqual(service.filter((line) => /Exec|Environment|User=|Restart/.test(line)), [
        `[Service] ${update} run`,
        // systemd leaves out the rest after one that fails, so the one for an updater that does not start comes first
        // What rm leaves there, such as a folder, ends the watching
        "[Service] ExecStopPost=-/bin/sh -c '/usr/bin/rm -f /var/lib/itemlogistics-update/inbox/request "
            + "|| /usr/bin/systemctl stop --no-block itemlogistics-update.path'",
        `[Service] ${update.replace('ExecStart', 'ExecStopPost')} ended`,
    ]);
    for (const line of ['[Unit] StartLimitIntervalSec=0', '[Service] Type=oneshot', '[Service] SuccessExitStatus=1', '[Service] TimeoutStartSec=2h',
        '[Service] ProtectSystem=strict', '[Service] IPAddressDeny=any', '[Service] IPAddressAllow=localhost']) assert.ok(service.includes(line), line);
    // A start that a condition leaves out would leave the request there
    assert.deepEqual(service.filter((line) => /Condition|Assert/.test(line)), []);

    assert.deepEqual(settings(repo('linux/system/itemlogistics-update.path')), [
        '[Unit] Description=ItemLogistics: watch for a request from the browser',
        '[Unit] PartOf=itemlogistics.service',
        '[Unit] After=itemlogistics.service',
        '[Unit] ConditionPathExists=!/var/lib/itemlogistics-update/web-off',
        '[Unit] RequiresMountsFor=/var/lib/itemlogistics-update',
        // Every start of the app starts it: five within ten seconds would end the watching
        '[Unit] StartLimitIntervalSec=0',
        // Else it comes before paths.target, and that before every service: a circle at boot
        '[Unit] DefaultDependencies=no',
        '[Unit] Conflicts=shutdown.target',
        '[Unit] Before=shutdown.target',
        // Not PathExists=, which looks through a link; never a pattern
        '[Path] PathExistsGlob=/var/lib/itemlogistics-update/inbox/request',
        '[Path] Unit=itemlogistics-update.service',
    ]);
    for (const text of [service, settings(repo('linux/system/itemlogistics-update.path'))]) assert.ok(!text.some((line) => line.startsWith('[Install]')));
    // The run stops and starts the app: an app ordered after it would wait for the run that waits for the app
    assert.deepEqual(settings(unit).filter((line) => /(After|Before|Requires|BindsTo|PartOf)=.*itemlogistics-update\.(path|service)/.test(line)), []);
});

test('web-requests names the kinds of request this updater takes', () => {
    assert.deepEqual(repo('linux/system/web-requests').trimEnd().split('\n'), [...KINDS]);
});
