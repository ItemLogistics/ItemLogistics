// Phase B, the CSV downloads of the Reports page and the history of a client over the rows of lib/report-fixtures.mjs
// (#65 step 9), byte for byte (bytes, lib/csv-records.mjs): the four files with the filters of the page, for the admin in
// both languages (a role changes no file), and the client's history as JSON and as a file with every show it takes. The
// job file counts the minutes of what is still out up to now, which maskColumns masks. Every case only reads.
import { JOB, R, URL_SIGNS, setUpReports } from '../lib/report-fixtures.mjs';

const LANGS = ['de', 'en'], q = encodeURIComponent;
const file = (name, path, more = {}) => LANGS.map(lang => ({ name: `rc-${name}-${lang}`, method: 'GET', path, lang, bytes: true, ...more }));
const exportOf = (handler, name, asks, more) => Object.entries(asks)
    .flatMap(([key, ask]) => file(`${name}-${key}`, `/Reports?${[`handler=${handler}`, ask].filter(Boolean).join('&')}`, more));
const HISTORY = `/api/clients/${R.client.history}/history`;

export const setUp = setUpReports;

export default [
    ...exportOf('ExportCsv', 'inventory', { all: '' }),
    ...exportOf('ExportCheckoutsCsv', 'checkouts', {
        out: '', all: 'show=All&from=', returned: 'show=Returned&from=', 'returned-recent': 'show=Returned', lost: 'show=Lost&from=',
        'written-off': 'show=WrittenOff&from=', client: `show=Returned&client=${R.client.history}&from=`, text: 'q=drill',
        'text-signs': `q=${q(URL_SIGNS)}`, 'from-to': 'show=Returned&from=2026-05-03&to=2026-05-08', overdue: 'overdue=true',
        nothing: 'q=nothing+at+all',
    }),
    ...exportOf('ExportJobsCsv', 'jobs', {
        all: '', reusable: 'show=Reusable', used: 'show=Used', out: 'show=Out', returned: 'show=Returned', lost: 'show=Lost',
        'written-off': 'show=WrittenOff', client: 'client=zoe',
        job: `job=${JOB.spreadsheet}`, unused: `job=${JOB.unused}`, gone: `job=${JOB.gone}`, hostile: `job=${q(JOB.hostile)}`,
        item: 'item=drill', nothing: 'job=Q-00',
    }, { maskColumns: ['MinutesOut'] }),
    ...exportOf('ExportLostCsv', 'lost', {
        all: '', 'written-off': 'show=writtenoff', 'written-off-march': 'show=writtenoff&from=2026-03-29&to=2026-03-29',
        'written-off-october': 'show=writtenoff&from=2026-10-25&to=2026-10-25',
    }),
    ...LANGS.map(lang => ({ name: `rc-history-json-${lang}`, method: 'GET', path: HISTORY, lang, route: '/api/clients/{id:int}/history' })),
    ...Object.entries({
        all: '', 'show-all': '?show=All', out: '?show=Out', returned: '?show=Returned', lost: '?show=Lost', 'written-off': '?show=WrittenOff',
        used: '?show=Used', number: '?show=1', lower: '?show=returned', unknown: '?show=foo', 'number-unknown': '?show=7',
        list: '?show=Out,Lost', 'list-returned': '?show=Returned,Lost', twice: '?show=Out&show=Lost', empty: '?show=',
    }).flatMap(([key, ask]) => file(`history-${key}`, `${HISTORY}.csv${ask}`, { route: '/api/clients/{id:int}/history.csv' })),
];
