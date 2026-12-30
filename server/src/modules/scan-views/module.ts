import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

/** Views of the scan window and the Terminal, each for one thing to do (#462). What a scan means in each: js/scan-views.ts, and on the server stock/scan-view.ts */
export const scanViews = {
    key: 'scan-views', name: N('Scan Views'), icon: 'bi-upc-scan', enabledByDefault: false,
    description: N('Separate views for scanning, each for one task, such as checking out.'),
    form: {
        returns: {
            type: 'choice', key: 'module.scan-views.returns', label: N('What happens to returned items'), default: 'ask',
            options: [
                { value: 'ask', label: N('Ask each time') },
                { value: 'stock', label: N('Back in stock') },
                { value: 'check', label: N('Needs a check') },
            ],
            hint: N('Only preselects in the view Check In. Each row can be changed.'),
        },
    },
    texts: { de },
} as const satisfies Module;
