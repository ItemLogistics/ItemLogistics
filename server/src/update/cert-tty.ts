// Passphrases for the certificate tool (docs/https-local-ca.md): read from the terminal only (/dev/tty, without echo),
// never from the command line or the environment, where other users or logs could see them. Without a terminal there
// is no passphrase, and the commands that need one refuse.
import { openSync } from 'node:fs';
import { ReadStream, WriteStream } from 'node:tty';

/** Asks for a secret; null when there is no terminal or the answer was cancelled (Ctrl-C, Ctrl-D). */
export type Prompt = (question: string) => Promise<string | null>;

/** The real terminal: /dev/tty in raw mode, nothing echoed, Backspace honoured, Enter ends the answer. */
export const terminalPrompt: Prompt = (question) => new Promise((resolve) => {
    let fd: number;
    try {
        fd = openSync('/dev/tty', 'r+');
    } catch {
        resolve(null);
        return;
    }
    const input = new ReadStream(fd);
    const output = new WriteStream(fd);
    let answer = '';
    const done = (value: string | null): void => {
        input.setRawMode(false);
        input.pause();
        output.write('\n');
        input.destroy();
        resolve(value);
    };
    output.write(question);
    input.setRawMode(true);
    input.setEncoding('utf8');
    input.on('data', (chunk: string) => {
        for (const c of chunk) {
            if (c === '\r' || c === '\n') return done(answer);
            if (c === '\u0003' || c === '\u0004') return done(null);
            if (c === '\u007f' || c === '\b') answer = answer.slice(0, -1);
            else if (c >= ' ') answer += c;
        }
    });
    input.on('error', () => done(null));
});

export const MIN_PASSPHRASE = 12;

/** A new passphrase, asked twice; null without a terminal. Refuses one that is short or typed differently. */
export async function newPassphrase(prompt: Prompt, what: string): Promise<string | null> {
    const first = await prompt(`Passphrase for ${what} (at least ${MIN_PASSPHRASE} characters): `);
    if (first === null) return null;
    if ([...first].length < MIN_PASSPHRASE) throw new PassphraseRefused(`the passphrase has fewer than ${MIN_PASSPHRASE} characters`);
    const second = await prompt('The same passphrase again: ');
    if (second === null) return null;
    if (second !== first) throw new PassphraseRefused('the two passphrases differ');
    return first;
}

export class PassphraseRefused extends Error {}
