import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

/** A mail about an event, on or off for the whole site */
const event = <K extends string, D extends boolean>(key: K, label: string, byDefault: D) =>
    ({ type: 'switch', key, label, default: byDefault, off: 'false' }) as const;

// What a person turned off for itself (email.off.<user id>, notify/mail-options.ts) is no setting of the module
export const email = {
    key: 'email', name: N('Email Delivery'), icon: 'bi-envelope', enabledByDefault: false,
    description: N('Sends emails through your own mail server or your provider\'s: password reset links, notifications and the summary.'),
    own: {
        // The mail server (mail-config.ts). A default is what the card proposes: whether mail is set up depends on what is stored
        host: { type: 'text', key: 'module.email.smtpHost', label: N('Server'), default: '', max: 253 },
        port: { type: 'number', key: 'module.email.smtpPort', label: N('Port'), default: 587, min: 1, max: 65_535 },
        security: {
            type: 'choice', key: 'module.email.smtpSecurity', label: N('Encryption'), default: 'starttls',
            options: [
                { value: 'starttls', label: N('STARTTLS (port 587)') }, { value: 'tls', label: N('TLS (port 465)') },
                { value: 'none', label: N('None, only for a relay in your own network') },
            ],
        },
        user: { type: 'text', key: 'module.email.smtpUser', label: N('User name (optional)'), default: '', max: 320, hint: N('Leave the user name empty for a server without a login.') },
        password: {
            type: 'secret', key: 'module.email.smtpPassword', label: N('Password'), max: 1_024,
            hint: N('The password is stored as plain text and is part of every backup. Use an account that can only send.'),
        },
        fromAddress: { type: 'text', key: 'module.email.fromAddress', label: N('From address'), default: '', max: 1_024 },
        fromName: { type: 'text', key: 'module.email.fromName', label: N('From name'), default: '', max: 1_024 },

        // The mail notifications (notify/mail-options.ts, notify/mail-people.ts)
        // The names of the ticked roles, separated by commas; max is all four of them
        roles: { type: 'text', key: 'email.roles', label: N('Send to'), default: '', max: 26 },
        recipients: { type: 'text', key: 'email.recipients', label: N('More addresses'), default: '', max: 8_000, hint: N('Separate several addresses with commas.') },
        checkout: event('email.notify.checkout', N('Item checked out'), false),
        checkin: event('email.notify.checkin', N('Item returned (checked in)'), false),
        lost: event('email.notify.lost', N('Item marked lost'), true),
        lowstock: event('email.notify.lowstock', N('Low stock alert (after consume)'), true),
        login: event('email.notify.login', N('User login'), false),
        software: event('email.notify.software', N('Software or licence due'), true),
        summary: {
            type: 'choice', key: 'email.summary.mode', label: N('Summary'), default: 'off',
            options: [{ value: 'off', label: N('Off') }, { value: 'daily', label: N('Daily at 07:00') }, { value: 'weekly', label: N('Mondays at 07:00') }],
            hint: N('Lists low stock, due maintenance and expiring items. Without anything to report no email is sent.'),
        },
        // No field: the mails are in the language of whoever saved last. The codes are those of texts/catalog.ts
        language: { type: 'choice', key: 'email.language', label: 'Language', default: 'en', options: [{ value: 'en', label: 'English' }, { value: 'de', label: 'Deutsch' }] },
    },
    panel: true, // the mail server, whose markup names its script, and the mail notifications
    scripts: ['/js/mail-notify.js'],
    connections: [{ name: N('Email Delivery'), servers: N('the mail server entered there'), hosts: [] }],
    texts: { de },
} as const satisfies Module;
