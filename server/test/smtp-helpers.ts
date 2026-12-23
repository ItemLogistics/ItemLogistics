// A fake SMTP server for the tests of the mail (#12): STARTTLS, TLS from the start or neither, a login, an
// answer of the test's choice for each command, and hanging or closing at a step. It keeps what it was told. Its
// certificates come from a throwaway CA (tls-helpers.ts), trusted in this process only while a test asks for it.
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { createSecureContext, getCACertificates, setDefaultCACertificates, TLSSocket } from 'node:tls';
import type { LookupFunction } from 'node:net';
import type { TestContext } from 'node:test';
import type { MailSettings, SmtpSettings } from '../src/notify/settings.ts';
import { oid, seq, set, utf8 } from '../src/tls/der.ts';
import { ipAddress } from '../src/tls/names.ts';
import { keyIdentifier, newSerial, pem, serverTbs, SERVER_LABEL, signCertificate } from '../src/tls/x509.ts';
import { setting } from './notify-helpers.ts';
import { issue, makeCa, newKey, type TestCa } from './tls-helpers.ts';

type T = { after(fn: () => Promise<void> | void): void };
/** The steps an answer can be set for: BODY is the answer after the mail itself. */
export type Step = 'greeting' | 'EHLO' | 'STARTTLS' | 'AUTH' | 'MAIL' | 'RCPT' | 'DATA' | 'BODY';
/** An answer line, or: say nothing more, or end the connection. */
export type Reaction = string | 'hang' | 'close';

export interface SmtpOptions {
    readonly security?: 'starttls' | 'tls' | 'none';
    /** The login it asks for; without one it offers none. */
    readonly login?: { user: string; password: string };
    readonly auth?: string;
    /** What it does at a step instead of the usual; a function gets the command line (or the mail). */
    readonly on?: Partial<Record<Step, Reaction | ((line: string) => Reaction | undefined)>>;
    readonly key?: string;
    readonly cert?: string;
    /** The address to listen on. */
    readonly address?: string;
    readonly extensions?: readonly string[];
}

export interface SmtpServer {
    readonly port: number;
    /** Every command line of every session, as it came; the login's secret lines too. */
    readonly commands: string[];
    /** The mails taken, and by whom and for whom. */
    readonly mails: { from: string; to: string; text: string; tls: boolean; sni: string | null }[];
    /** Connections, and login tries with the text decoded. */
    readonly seen: { connections: number; logins: string[] };
    on: NonNullable<SmtpOptions['on']>;
    login: SmtpOptions['login'];
    /** Says a line now, on the connection used last (after a step that hangs). */
    answer(line: string): void;
    close(): Promise<void>;
}

/** The name the client asked for in the TLS handshake (SNI), null without one. */
const socketName = (socket: TLSSocket): string | null => (socket as unknown as { servername?: string | false }).servername || null;
const base64 = (text: string): string => Buffer.from(text, 'base64').toString('utf8');

export async function smtpServer(t: T, options: SmtpOptions = {}): Promise<SmtpServer> {
    const security = options.security ?? 'none';
    const context = options.cert === undefined ? undefined : createSecureContext({ key: options.key, cert: options.cert });
    const sockets = new Set<Socket>();
    const state: Omit<SmtpServer, 'port' | 'close' | 'answer'> = { commands: [], mails: [], seen: { connections: 0, logins: [] }, on: options.on ?? {}, login: options.login };

    let answer = (_line: string): void => {};
    const talk = (plain: Socket): void => {
        let socket: Socket = plain;
        answer = (line) => void socket.write(`${line}\r\n`);
        let tls = false;
        let buffer = '';
        let from = '', to = '';
        let next: ((line: string) => void) | null = null; // the lines of a login, or of the mail
        const react = (step: Step, line: string, usual: string, then?: () => void): void => {
            const set = state.on[step];
            const own = typeof set === 'function' ? set(line) : set;
            if (own === 'hang') return;
            if (own === 'close') return void socket.destroy();
            socket.write(`${own ?? usual}\r\n`);
            if (own === undefined) then?.();
        };
        const secure = (first: boolean): void => {
            plain.removeAllListeners('data');
            const wrapped = new TLSSocket(plain, { isServer: true, secureContext: context });
            wrapped.on('error', () => plain.destroy());
            socket = wrapped;
            tls = true;
            buffer = '';
            listen();
            if (first) wrapped.once('secure', () => react('greeting', '', '220 fake ESMTP'));
        };
        const login = (method: string, rest: string): void => {
            const check = (user: string, password: string): void => {
                state.seen.logins.push(`${user}:${password}`);
                const ok = state.login !== undefined && user === state.login.user && password === state.login.password;
                react('AUTH', `${user}:${password}`, ok ? '235 ok' : '535 5.7.8 Authentication failed');
            };
            if (method === 'PLAIN') {
                const [, user = '', password = ''] = base64(rest).split('\0');
                return check(user, password);
            }
            socket.write('334 VXNlcm5hbWU6\r\n');
            next = (user) => {
                socket.write('334 UGFzc3dvcmQ6\r\n');
                next = (password) => {
                    next = null;
                    check(base64(user), base64(password));
                };
            };
        };
        const command = (line: string): void => {
            state.commands.push(line);
            if (next !== null) return next(line);
            const verb = line.split(/[ :]/)[0]!.toUpperCase();
            switch (verb) {
                case 'EHLO': {
                    const lines = ['fake', ...(security === 'starttls' && !tls ? ['STARTTLS'] : []),
                        ...(state.login === undefined ? [] : [`AUTH ${options.auth ?? 'PLAIN LOGIN'}`]), ...(options.extensions ?? [])];
                    return react('EHLO', line, lines.map((l, i) => `250${i === lines.length - 1 ? ' ' : '-'}${l}`).join('\r\n'));
                }
                case 'STARTTLS':
                    if (context === undefined || security !== 'starttls') return react('STARTTLS', line, '502 5.5.1 no');
                    return react('STARTTLS', line, '220 go', () => secure(false));
                case 'AUTH':
                    return login(line.split(' ')[1]!.toUpperCase(), line.split(' ')[2] ?? '');
                case 'MAIL':
                    [from, to] = ['', ''];
                    return react('MAIL', line, '250 ok', () => void (from = /<(.*?)>/.exec(line)![1]!));
                case 'RCPT':
                    return react('RCPT', line, from === '' ? '503 5.5.1 no sender' : '250 ok', () => void (to = from === '' ? '' : /<(.*?)>/.exec(line)![1]!));
                case 'DATA': {
                    if (to === '' && state.on.DATA === undefined) return void socket.write('554 5.5.1 no valid recipients\r\n');
                    const body: string[] = [];
                    return react('DATA', line, '354 go', () => {
                        next = (text) => {
                            state.commands.pop();
                            if (text !== '.') return void body.push(text.replace(/^\./, ''));
                            next = null;
                            const mail = body.join('\n');
                            react('BODY', mail, '250 taken', () => void state.mails.push({ from, to, text: mail, tls, sni: socket instanceof TLSSocket ? socketName(socket) : null }));
                        };
                    });
                }
                case 'QUIT':
                    return void socket.end('221 bye\r\n');
                default:
                    socket.write('250 ok\r\n');
            }
        };
        const listen = (): void => {
            socket.on('data', (chunk: Buffer) => {
                buffer += chunk.toString('utf8');
                for (let i = buffer.indexOf('\r\n'); i >= 0; i = buffer.indexOf('\r\n')) {
                    const line = buffer.slice(0, i);
                    buffer = buffer.slice(i + 2);
                    command(line);
                }
            });
        };
        if (security === 'tls') return secure(true);
        listen();
        react('greeting', '', '220 fake ESMTP');
    };

    const server = createServer((socket) => {
        state.seen.connections += 1;
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
        socket.on('error', () => {});
        talk(socket);
    });
    await new Promise<void>((resolve) => server.listen(0, options.address ?? '127.0.0.1', resolve));
    const close = (): Promise<void> => new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
    });
    t.after(close);
    return Object.assign(state, { port: (server.address() as AddressInfo).port, close, answer: (line: string) => answer(line) });
}

/** Notes every timer set from now until stop(), so that a test runs a time limit by hand instead of waiting for it; they run as usual. */
export function noteTimers(t: TestContext): { readonly set: { readonly delay: number; readonly run: () => void }[]; stop(): void } {
    const real = globalThis.setTimeout;
    const set: { delay: number; run: () => void }[] = [];
    const { mock } = t.mock.method(globalThis, 'setTimeout', ((run: () => void, delay = 0) => {
        set.push({ delay, run });
        return real(run, delay);
    }) as typeof setTimeout);
    return { set, stop: () => mock.restore() };
}

/** A certificate and its key as PEM for the names, from the CA given (or a new one). */
export function certificate(names: string[], options: { ca?: TestCa; now?: Date; days?: number } = {}): { ca: TestCa; key: string; cert: string } {
    const ca = options.ca ?? makeCa({ domains: names, now: options.now });
    const leaf = issue(ca, { dns: names, ips: [], now: options.now, days: options.days });
    return { ca, key: leaf.key.export({ type: 'pkcs8', format: 'pem' }) as string, cert: pem('CERTIFICATE', leaf.cert) };
}

/** A self-signed certificate for one IP address (the local CA issues none for 127.0.0.0/8). */
export function addressCertificate(address: string): { cert: string; key: string } {
    const { privateKey, publicKey } = newKey();
    const ip = ipAddress(address);
    const subject = seq(set(seq(oid('2.5.4.3'), utf8(SERVER_LABEL))));
    const now = new Date();
    const plan = serverTbs({ publicKey, dns: [], ips: [ip], days: 30, now, serial: newSerial(), issuer: {
        subject, keyId: keyIdentifier(publicKey.export({ type: 'spki', format: 'der' })), notBefore: now, notAfter: new Date(now.getTime() + 365 * 86_400_000),
        dns: [], ranges: [{ address: ip, mask: Buffer.alloc(ip.length, 0xff) }] } });
    return { cert: pem('CERTIFICATE', signCertificate(plan.tbs, privateKey)), key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string };
}

/** Trusts certificates until the test ends, as a CA in the system store is trusted after a restart. */
export function trust(t: T, ...certs: (string | Buffer)[]): void {
    const before = getCACertificates('default');
    setDefaultCACertificates([...before, ...certs.map((c) => (typeof c === 'string' ? c : pem('CERTIFICATE', c)))]);
    t.after(() => setDefaultCACertificates(before));
}

/** A mail as it was sent, taken apart: the subject and the two texts, decoded. */
export function readMail(raw: string): { subject: string; text: string; html: string } {
    const quoted = (s: string): Buffer => Buffer.from(s.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))), 'latin1');
    const unfolded = raw.slice(0, raw.indexOf('\n\n')).replace(/\n[ \t]+/g, ' ');
    const subject = /^Subject: (.*)$/m.exec(unfolded)![1]!.replace(/\?= =\?/g, '?==?').replace(/=\?UTF-8\?([QB])\?(.*?)\?=/gi, (_, how: string, word: string) =>
        (how.toUpperCase() === 'B' ? Buffer.from(word, 'base64') : quoted(word.replaceAll('_', ' '))).toString('utf8'));
    const part = (type: string): string => {
        const found = raw.split(/^--[^\n]+\n?/m).find((p) => p.startsWith(`Content-Type: ${type}`))!;
        const [head, body] = [found.slice(0, found.indexOf('\n\n')), found.slice(found.indexOf('\n\n') + 2).replace(/\n$/, '')];
        return /quoted-printable/.test(head) ? quoted(body).toString('utf8') : /base64/.test(head) ? Buffer.from(body, 'base64').toString('utf8') : body;
    };
    return { subject, text: part('text/plain'), html: part('text/html') };
}

/** A lookup that answers every name with these addresses. */
export const lookupOf = (...addresses: string[]): LookupFunction => (_name, options, done) => {
    const all = addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
    if ((options as { all?: boolean }).all) setImmediate(() => done(null, all));
    else setImmediate(() => done(null, all[0]!.address, all[0]!.family));
};

export const NO_SMTP: SmtpSettings = { host: null, port: null, security: null, user: null, password: null };

export const smtpSettings = (smtp: Partial<SmtpSettings>, more: Partial<MailSettings> = {}): MailSettings => ({
    fromAddress: 'store@example.test', fromName: null,
    smtp: { host: '127.0.0.1', port: 25, security: 'none', user: null, password: null, ...smtp }, ...more,
});

/** Stores the settings of a mail server on 127.0.0.1, with the email module on. */
export function smtpOn(file: string, smtp: Partial<Record<'host' | 'port' | 'security' | 'user' | 'password', string>>): void {
    for (const [key, value] of [['enabled', 'true'], ['fromAddress', 'store@example.test'], ['smtpHost', smtp.host ?? '127.0.0.1'],
        ['smtpPort', smtp.port ?? '25'], ['smtpSecurity', smtp.security ?? 'none'], ['smtpUser', smtp.user ?? null], ['smtpPassword', smtp.password ?? null]] as const)
        setting(file, `module.email.${key}`, value);
}
