// A push to ntfy (#65 step 6), as NtfyService.cs sent it until step 6c: POST <ntfy.server>/<ntfy.topic> (the topic as it is
// written), the text as text/plain in UTF-8, the headers Title (encoded as in a mail when it is not plain ASCII, which a header
// cannot hold; ntfy reads that since 2.4.0), Priority and Tags, and "Authorization: Bearer <token>"
// when a token is set. The server, topic and token are read at each send.
import { hostOf, type Post } from '../../lib/outbound/http.ts';
import { isBlank, type Push } from '../render.ts';
import { fingerprint, sendMs } from '../rules.ts';
import type { NtfySettings } from '../settings.ts';

/** The one ntfy target. */
export const NTFY_TARGET = 'ntfy';

const titleHeader = (title: string): string => (/^[\x20-\x7e]*$/.test(title) ? title : `=?UTF-8?B?${Buffer.from(title, 'utf8').toString('base64')}?=`);

export function ntfyPost(s: NtfySettings, push: Push, second: number, limitMs?: number): Post {
    const headers: Record<string, string> = {
        'Content-Type': 'text/plain; charset=utf-8', Title: titleHeader(push.title), Priority: push.priority, Tags: push.tags,
    };
    if (!isBlank(s.token)) headers['Authorization'] = `Bearer ${s.token}`;
    return { url: `${s.server}/${s.topic ?? ''}`, headers, body: push.body, timeoutMs: sendMs('ntfy', second, limitMs) };
}

/** The target in a log line: the server's host, never the topic (on a public server it is the access control). */
export const ntfyName = (s: NtfySettings): string => `ntfy (${hostOf(`${s.server}/`)})`;

/** A target paused by a rejected token opens again when the server, topic or token changes. */
export const ntfyFingerprint = (s: NtfySettings): string => fingerprint([s.server], [s.topic, s.token]);
