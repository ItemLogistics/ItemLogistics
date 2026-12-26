// The two units for requests from the browser (#103) in linux/system/install.sh: an update stops the watching before the
// switch and brings the new units once it is healthy, a way back leaves the old ones and starts the watching again, and
// one that was masked by hand stays masked. What systemd does with them is left to the scenarios web-* of
// docs/linux-tests.md. The layout after a first install: install.test.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ok, onServer, refused, snapshot, V1, V2 } from './install-helpers.mjs';

const WATCH = 'itemlogistics-update.path';
const WEB = [WATCH, 'itemlogistics-update.service'];
const unit = (t, name) => t.at(`etc/systemd/system/${name}`);
/** V1 installed, its units marked, the inbox watched, and a package V2 whose units differ. */
function installed(t) {
    ok(t.run(t.pkg(V1), ['--no-airgap']));
    for (const name of WEB) writeFileSync(unit(t, name), `# ${name} of V1\n`);
    writeFileSync(join(t.state, `active-${WATCH}`), '');
    t.clearCalls();
    const app = t.pkg(V2);
    for (const name of WEB) writeFileSync(join(app, 'system', name), `# ${name} of V2\n`);
    return app;
}
const about = (t) => t.calls().split('\n').filter((c) => /restart itemlogistics$|(stop|start).*update\.path|daemon-reload|^url/.test(c));

onServer('an update stops the watching before the switch, and brings the new units once it is healthy', (t) => {
    const app = installed(t);
    ok(t.run(app));
    for (const name of WEB) assert.equal(readFileSync(unit(t, name), 'utf8'), `# ${name} of V2\n`);
    assert.deepEqual(about(t).filter((c) => !c.startsWith('url')), [`systemctl stop ${WATCH}`, 'systemctl daemon-reload', 'systemctl restart itemlogistics',
        'systemctl daemon-reload', `systemctl start ${WATCH}`]);
    // Once more: nothing changes, nothing is read again
    t.clearCalls();
    const before = snapshot(t.root);
    ok(t.run(app));
    assert.equal(snapshot(t.root), before);
    assert.deepEqual(about(t).filter((c) => /reload|restart|stop/.test(c)), []);
});

onServer('an update that goes back leaves the units of the old release and starts the watching again, if it ran', (t) => {
    const app = installed(t);
    writeFileSync(join(t.state, `broken-${V2}`), '');
    assert.notEqual(t.run(app).status, 0);
    for (const name of WEB) assert.equal(readFileSync(unit(t, name), 'utf8'), `# ${name} of V1\n`);
    assert.equal(about(t).at(-1), `systemctl start --no-block ${WATCH}`);
    // It did not run: also after the way back it is not started here
    t.clearCalls();
    rmSync(join(t.state, `active-${WATCH}`));
    assert.notEqual(t.run(app).status, 0);
    assert.deepEqual(about(t).filter((c) => c.includes(WATCH)), []);
});

onServer('a unit masked by hand stays masked, through an update, a way back and a second run', (t) => {
    const app = installed(t);
    rmSync(unit(t, WATCH));
    symlinkSync('/dev/null', unit(t, WATCH));
    rmSync(join(t.state, `active-${WATCH}`));
    writeFileSync(join(t.state, `broken-${V2}`), '');
    assert.notEqual(t.run(app).status, 0);
    assert.equal(readlinkSync(unit(t, WATCH)), '/dev/null');
    rmSync(join(t.state, `broken-${V2}`));
    ok(t.run(app));
    ok(t.run(app));
    assert.equal(readlinkSync(unit(t, WATCH)), '/dev/null');
    assert.deepEqual(about(t).filter((c) => c.includes(WATCH)), []);
});

onServer('a package without the units or the list of requests is not whole', (t) => {
    for (const name of [...WEB, 'web-requests']) {
        const app = t.pkg(V1);
        rmSync(join(app, 'system', name));
        refused(t.run(app, ['--no-airgap']), new RegExp(`system/${name.replaceAll('.', '\\.')} is missing`));
        assert.equal(existsSync(unit(t, name)), false);
    }
});
