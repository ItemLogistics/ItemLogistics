// wait-for-day.mjs: waits for the next day of the site when this one ends within 10 minutes. The fixtures have items that expire
// relative to the day of the seed, so a run that crosses midnight in Berlin would see one more of them as soon to expire.
import { setTimeout as sleep } from 'node:timers/promises';
import { dayEndsWithin } from './lib/report-fixtures.mjs';

const MINUTE = 60e3;
if (dayEndsWithin(10 * MINUTE)) {
    console.log("The contract test waits for midnight in Berlin (at most 10 minutes): its fixtures belong to one day.");
    while (dayEndsWithin(10 * MINUTE)) await sleep(5e3);
}
