// The user guide in both languages (#200), a file for each chapter. A chapter without a German text is null; it is shown in English.
import type { ChapterText, GuideText } from '../parts.ts';
import type { ChapterKey } from '../sections.ts';
import { start } from './en/start.ts';
import { start as startDe } from './de/start.ts';
import { overview } from './en/overview.ts';
import { overview as overviewDe } from './de/overview.ts';
import { scan } from './en/scan.ts';
import { scan as scanDe } from './de/scan.ts';
import { booking } from './en/booking.ts';
import { booking as bookingDe } from './de/booking.ts';
import { terminal } from './en/terminal.ts';
import { terminal as terminalDe } from './de/terminal.ts';
import { items } from './en/items.ts';
import { items as itemsDe } from './de/items.ts';
import { places } from './en/places.ts';
import { places as placesDe } from './de/places.ts';
import { kits } from './en/kits.ts';
import { kits as kitsDe } from './de/kits.ts';
import { numbers } from './en/numbers.ts';
import { numbers as numbersDe } from './de/numbers.ts';
import { reports } from './en/reports.ts';
import { reports as reportsDe } from './de/reports.ts';
import { modules } from './en/modules.ts';
import { modules as modulesDe } from './de/modules.ts';
import { people } from './en/people.ts';
import { people as peopleDe } from './de/people.ts';
import { connect } from './en/connect.ts';
import { connect as connectDe } from './de/connect.ts';
import { messages } from './en/messages.ts';
import { messages as messagesDe } from './de/messages.ts';
import { network } from './en/network.ts';
import { network as networkDe } from './de/network.ts';
import { server } from './en/server.ts';
import { server as serverDe } from './de/server.ts';

/** The sentence below the title of the guide. */
export const LEAD = {
    en: 'Everything you need to know about using ItemLogistics day to day.',
    de: 'Alles für die tägliche Arbeit mit ItemLogistics.',
} as const;

export const en: GuideText = { start, overview, scan, booking, terminal, items, places, kits, numbers, reports, modules, people, connect, messages, network, server };

export const de: { readonly [K in ChapterKey]: ChapterText<K> | null } = {
    start: startDe, overview: overviewDe, scan: scanDe, booking: bookingDe, terminal: terminalDe, items: itemsDe,
    places: placesDe, kits: kitsDe, numbers: numbersDe, reports: reportsDe, modules: modulesDe, people: peopleDe,
    connect: connectDe, messages: messagesDe, network: networkDe, server: serverDe,
};
