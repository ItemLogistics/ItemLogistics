// Phase B, the days of the reports in other time zones (#65 step 9): which rows fall into a period from a day to the same
// day, in zones whose clocks change around midnight. The zone is set through the General settings page, as the server
// keeps the zone it read; so the area also records that save for ids spelled in other ways (a Windows id, lower case), and
// puts the zone of the seed back the same way.
//
// Each day has rows of its own, one minute before and one minute after its first midnight and the next one: a row of the
// activity log, a write-off and a returned checkout, named "<zone>-<day>-before" and "-after" by the midnight. The records
// mask the times, so they show which rows fall into the day, not the instants (MIDNIGHTS, checked in
// report-fixtures.test.mjs).
import { REPORT_FINGERPRINT } from '../cases/fingerprints.mjs';
import { SEED_TIME, USERS } from '../lib/fixtures.mjs';
import { W } from '../lib/write-fixtures.mjs';
import { setUpReports } from '../lib/report-fixtures.mjs';

// The zones and their days, each day with the UTC instants of its midnight and of the next one. No id: no zone is set, the
// process zone counts, which is UTC in a run (run.sh).
export const ZONES = [
    { name: 'unset', id: '', days: { '2026-06-20': ['2026-06-20 00:00:00', '2026-06-21 00:00:00'] } },
    // Clocks forward and back during the day
    { name: 'berlin', id: 'Europe/Berlin', days: {
        '2026-03-29': ['2026-03-28 23:00:00', '2026-03-29 22:00:00'], '2026-10-25': ['2026-10-24 22:00:00', '2026-10-25 23:00:00'] } },
    { name: 'new-york', id: 'America/New_York', days: {
        '2026-03-08': ['2026-03-08 05:00:00', '2026-03-09 04:00:00'], '2026-05-04': ['2026-05-04 04:00:00', '2026-05-05 04:00:00'],
        '2026-11-01': ['2026-11-01 04:00:00', '2026-11-02 05:00:00'] } },
    // September 6 starts at 1:00; the clocks go back at the end of April 4
    { name: 'santiago', id: 'America/Santiago', days: {
        '2026-04-05': ['2026-04-05 04:00:00', '2026-04-06 04:00:00'], '2026-09-06': ['2026-09-06 04:00:00', '2026-09-07 03:00:00'] } },
    // March 29 starts at 1:00; October 25 has midnight twice, the first one counts
    { name: 'azores', id: 'Atlantic/Azores', days: {
        '2026-03-29': ['2026-03-29 01:00:00', '2026-03-30 00:00:00'], '2026-10-25': ['2026-10-25 00:00:00', '2026-10-26 01:00:00'] } },
    { name: 'kolkata', id: 'Asia/Kolkata', days: { '2026-05-20': ['2026-05-19 18:30:00', '2026-05-20 18:30:00'] } },
];
const shift = (instant, minutes) => new Date(Date.parse(`${instant.replace(' ', 'T')}Z`) + minutes * 60e3).toISOString().slice(0, 19).replace('T', ' ');

// zoneRows(): the rows of ZONES for the tables of the reports, on the seed's drill and crate, which no report counts anew
export function zoneRows() {
    const rows = { ActivityLogs: [], CheckoutRecords: [] };
    const checkout = (CheckedOutBy, CheckedInAt, more = {}) => rows.CheckoutRecords.push({
        InventoryItemId: W.item.drill, CheckedOutBy, Quantity: 1, CheckedOutAt: '2026-01-05 08:00:00', CheckedInAt, IsLost: 0, ...more,
    });
    for (const { name, days } of ZONES)
        for (const [day, midnights] of Object.entries(days))
            midnights.forEach((midnight, i) => [[-1, 'before'], [1, 'after']].forEach(([minutes, side]) => {
                const label = `${name}-${day.slice(5).replace('-', '')}-${i ? 'next-' : ''}${side}`, at = shift(midnight, minutes);
                rows.ActivityLogs.push({
                    UserId: null, Username: USERS.admin.username, Action: 'Updated', EntityType: 'InventoryItem', EntityId: W.item.crate,
                    Details: label, Timestamp: at,
                });
                checkout(label, at);
                checkout(label, '2026-01-06 08:00:00', { IsLost: 1, WrittenOffAt: at, WrittenOffBy: USERS.admin.username });
            }));
    return rows;
}

export const setUp = ({ dataDir }) => setUpReports({ dataDir }, {
    more: zoneRows(),
    // The save keeps the row but stamps it; the settings area after this one records it with the seed's time
    restore: db => db.prepare("UPDATE AppSettings SET Value = 'Europe/Berlin', UpdatedAt = ? WHERE Key = 'general.timezone'").run(SEED_TIME),
});

const save = (name, timeZoneId, more = {}) =>
    ({ name: `rz-save-${name}`, path: '/Settings?handler=SaveGeneral', owner: '/Settings', form: { timeZoneId }, ...more });
const read = (zone, day, after) => [['activity', 'tab=activity'], ['written-off', 'tab=lost&show=writtenoff'], ['checkouts', 'tab=checkout&show=Returned']]
    .map(([name, query]) => ({
        name: `rz-${zone}-${day.slice(5).replace('-', '')}-${name}`, method: 'GET', path: `/Reports?${query}&from=${day}&to=${day}`,
        fingerprint: REPORT_FINGERPRINT, after,
    }));

export default [
    ...ZONES.flatMap(({ name, id, days }) =>
        [save(name, id), ...Object.keys(days).flatMap(day => read(name, day, `rz-save-${name}`))]),
    // Other spellings of Berlin: whatever the page answers, then the day the reports see
    save('windows-id', 'W. Europe Standard Time'),
    ...read('berlin', '2026-03-29', 'rz-save-windows-id').slice(0, 1).map(c => ({ ...c, name: 'rz-windows-id-activity' })),
    save('unset-again', '', { lang: 'de' }),
    save('lower-case-id', 'europe/berlin'),
    ...read('berlin', '2026-03-29', 'rz-save-lower-case-id').slice(0, 1).map(c => ({ ...c, name: 'rz-lower-case-id-activity' })),
    save('back', 'Europe/Berlin', { lang: 'de', after: 'rz-save-unset', cleanup: true }),
];
