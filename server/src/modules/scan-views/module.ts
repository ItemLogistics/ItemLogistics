import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

/** Views of the scan window and the Terminal, each for one thing to do (#462). What a scan means in each: js/scan-views.ts, and on the server stock/scan-view.ts */
export const scanViews = {
    key: 'scan-views', name: N('Scan Views'), icon: 'bi-upc-scan', enabledByDefault: false,
    description: N('Separate views for scanning, each for one task, such as checking out.'),
    texts: { de },
} as const satisfies Module;
