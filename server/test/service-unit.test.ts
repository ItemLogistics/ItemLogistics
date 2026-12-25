// The unit of the package (linux/system/itemlogistics.service, #65 step 13) against the
// program it starts, which is the Node that runs these tests (the pin of .forgejo/scripts/fetch-node.sh): it takes away
// every NODE_* variable that this Node reads, and is otherwise the unit of the last release with the .NET app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APP_RULES } from '../src/update/service.ts';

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

test('it differs from the unit of the .NET app only in how the server is started and stopped', () => {
    const old = settings(repo('tests/fixtures/itemlogistics-dotnet.service'));
    const mine = settings(unit);
    assert.deepEqual(old.filter((line) => !mine.includes(line)), ['[Service] ExecStart=/opt/itemlogistics/current/InventoryStore.App']);
    assert.deepEqual(mine.filter((line) => !old.includes(line) && !line.includes('UnsetEnvironment=')), [
        '[Unit] StartLimitIntervalSec=0',
        '[Service] NotifyAccess=all',
        '[Service] ExecStart=/opt/itemlogistics/current/node/node --disable-sigusr1 --use-system-ca --openssl-legacy-provider /opt/itemlogistics/current/node/server.mjs start',
        '[Service] SuccessExitStatus=SIGKILL',
        '[Service] Environment=UV_THREADPOOL_SIZE=8',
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
