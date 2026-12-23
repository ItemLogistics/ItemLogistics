// Why a tunnel does not run, as the page shows it: the text is made for each reader, in the language of the reader. The
// log has the English one.
import { format } from '../../lib/texts.ts';
import type { Translate } from '../../modules/texts/catalog.ts';

export const english: Translate = (text, ...values) => (values.length === 0 ? text : format(text, ...values));

export class TunnelError extends Error {
    readonly text: (t: Translate) => string;
    constructor(text: (t: Translate) => string) {
        super(text(english));
        this.text = text;
    }
}

/** The text of an error for a reader; one of the system or of a program stays as it is. */
export const errorFor = (error: unknown, t: Translate): string =>
    error instanceof TunnelError ? error.text(t) : error instanceof Error ? error.message : String(error);
