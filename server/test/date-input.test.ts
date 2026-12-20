// DateInput.Parse ported (src/lib/date-input.ts) on the rows of tests/fixtures/date-input.json, which the xUnit theory
// in TextsTests.cs reads too. A row with an offset depends on the time zone of the process, so each zone runs in a child
// process with its TZ, and only the rows without a zone and those of that zone count.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

interface Row {
    text: string | null;
    date: string | null;
    zone?: string;
}

const { rows } = JSON.parse(readFileSync(new URL('../../tests/fixtures/date-input.json', import.meta.url), 'utf8')) as { rows: Row[] };
const port = new URL('../src/lib/date-input.ts', import.meta.url).href;

/** The port's answers for the texts, in a process running in a time zone. */
function answersIn(zone: string, texts: (string | null)[]): (string | null)[] {
    const script = `import(${JSON.stringify(port)}).then((m) => process.stdout.write(JSON.stringify(${JSON.stringify(texts)}.map(m.parseDateInput))));`;
    return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, TZ: zone } }).toString());
}

test('the fixture has the rows of the old xUnit theories and offset rows for both zones', () => {
    assert.ok(rows.some((r) => r.text === '6. 5. 2026' && r.date === '2026-05-06'));
    assert.ok(rows.some((r) => r.text === null && r.date === null));
    for (const zone of ['UTC', 'America/New_York']) assert.ok(rows.filter((r) => r.zone === zone).length >= 20, zone);
});

for (const zone of ['UTC', 'America/New_York']) {
    test(`each row means its date in ${zone}`, () => {
        const mine = rows.filter((r) => r.zone === undefined || r.zone === zone);
        const answers = answersIn(zone, mine.map((r) => r.text));
        const wrong = mine.flatMap((r, i) => (answers[i] === r.date ? [] : [`${JSON.stringify(r.text)}: ${answers[i]} instead of ${r.date}`]));
        assert.deepEqual(wrong, []);
    });
}

test('an offset gives the date of that moment in the server\'s zone', () => {
    const [utc] = answersIn('UTC', ['2026-06-30T23:00:00-04:00']);
    const [newYork] = answersIn('America/New_York', ['2026-06-30T23:00:00-04:00']);
    const [tokyo] = answersIn('Asia/Tokyo', ['2026-06-30T23:00:00-04:00']);
    assert.deepEqual([utc, newYork, tokyo], ['2026-07-01', '2026-06-30', '2026-07-01']);
});
