// Mail through Mailjet's Send API v3.1 (#65 step 6), as EmailSender.cs sent it until step 6c: POST https://api.mailjet.com/v3.1/send
// with Basic authentication (API key and secret key), User-Agent "InventoryStore/1.0 (email)", and the message
// {From {Email, Name}, To [{Email}], Subject, TextPart, HTMLPart} as System.Text.Json writes it; the sender's name is
// the address when it is blank.
import { toJson } from '../../../lib/dotnet-json.ts';
import type { Post } from '../../../lib/outbound/http.ts';
import { isBlank } from '../../render.ts';
import { fingerprint, ms, TIMEOUT_S } from '../../rules.ts';
import type { MailSettings } from '../../settings.ts';

export const MAILJET_URL = 'https://api.mailjet.com/v3.1/send';
export const MAIL_USER_AGENT = 'InventoryStore/1.0 (email)';

export interface Message {
    readonly to: string;
    readonly subject: string;
    readonly html: string;
    readonly text: string;
}

/** EmailSender.IsConfiguredAsync before 6c: key, secret key and sender address set. */
export const mailjetReady = (s: MailSettings): boolean => !isBlank(s.apiKey) && !isBlank(s.secretKey) && !isBlank(s.fromAddress);

export function mailjetPost(s: MailSettings, m: Message, second: number): Post {
    const from = s.fromAddress!;
    const body = toJson({
        Messages: [{
            From: { Email: from, Name: isBlank(s.fromName) ? from : s.fromName }, To: [{ Email: m.to }],
            Subject: m.subject, TextPart: m.text, HTMLPart: m.html,
        }],
    }, 'default');
    return {
        url: MAILJET_URL,
        headers: {
            Authorization: `Basic ${Buffer.from(`${s.apiKey}:${s.secretKey}`, 'utf8').toString('base64')}`,
            'User-Agent': MAIL_USER_AGENT, 'Content-Type': 'application/json; charset=utf-8',
        },
        body, timeoutMs: ms(TIMEOUT_S.mail, second), readBody: true,
    };
}

export const mailjetFingerprint = (s: MailSettings): string => fingerprint([s.transport], [s.apiKey, s.secretKey]);

/**
 * EmailSender.ExtractError before 6c: Mailjet's error message at the root, else the first error of the first message with the
 * field it names. message null: nothing usable (not JSON, another shape), for which .NET gives its general hint.
 */
export function mailjetError(body: string): { message: string | null; field: string | null } {
    const none = { message: null, field: null };
    const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
    // JsonElement.GetString(): a string or null; any other kind throws, which ExtractError catches
    const asString = (v: unknown): string | null => {
        if (v === null || typeof v === 'string') return v;
        throw new Error('not a string');
    };
    try {
        const root: unknown = JSON.parse(body);
        if (!isObject(root)) return none;
        if (Object.hasOwn(root, 'ErrorMessage')) return { message: asString(root['ErrorMessage']) ?? '', field: null };
        const messages = root['Messages'];
        if (!Array.isArray(messages) || messages.length === 0) return none;
        if (!isObject(messages[0])) return none;
        const errors = messages[0]['Errors'];
        if (!Array.isArray(errors) || errors.length === 0) return none;
        const first: unknown = errors[0];
        if (!isObject(first)) return none;
        const message = Object.hasOwn(first, 'ErrorMessage') ? asString(first['ErrorMessage']) : null;
        const related = first['ErrorRelatedTo'];
        const field = Array.isArray(related) && related.length > 0 ? asString(related[0]) : null;
        return message === null || message === '' ? none : { message, field };
    } catch {
        return none;
    }
}
