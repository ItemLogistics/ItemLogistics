// .NET's WebUtility.HtmlEncode and the text part of a mail as the .NET EmailSender made it (#65 step 8i, the reset mail).
//   - htmlEncodeNet: & < > " ' as &amp; &lt; &gt; &quot; &#39;, U+00A0 to U+00FF and every character beyond U+FFFF as a
//     decimal entity (&#160;, &#128512;), a lone surrogate as U+FFFD; the rest as it is.
//   - htmlDecodeNet: what that encoder writes back, and every decimal or hexadecimal entity of a character (not of a
//     surrogate, not beyond U+10FFFF); a named entity other than those four stays as it is (the mail's texts have none).
//   - stripHtml: EmailSender.StripHtml, every tag a space, decoded, white space (.NET's \s) collapsed to one space, trimmed.
import { NET_SPACE, trimNet } from '../signin/rules.ts';

export function htmlEncodeNet(text: string): string {
    let out = '';
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (code === 0x26) out += '&amp;';
        else if (code === 0x3c) out += '&lt;';
        else if (code === 0x3e) out += '&gt;';
        else if (code === 0x22) out += '&quot;';
        else if (code === 0x27) out += '&#39;';
        else if (code >= 0xa0 && code <= 0xff) out += `&#${code};`;
        else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length && text.charCodeAt(i + 1) >= 0xdc00 && text.charCodeAt(i + 1) <= 0xdfff) {
            out += `&#${text.codePointAt(i)};`;
            i++;
        } else if (code >= 0xd800 && code <= 0xdfff) out += '\ufffd';
        else out += text[i];
    }
    return out;
}

const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"' };

export function htmlDecodeNet(text: string): string {
    return text.replace(/&(#[0-9]+|#[xX][0-9A-Fa-f]+|amp|lt|gt|quot);/g, (whole, name: string) => {
        if (!name.startsWith('#')) return NAMED[name]!;
        const hex = name[1] === 'x' || name[1] === 'X';
        const digits = name.slice(hex ? 2 : 1);
        if (digits.length > 8) return whole;
        const code = parseInt(digits, hex ? 16 : 10);
        return code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? whole : String.fromCodePoint(code);
    });
}

const SPACES = new RegExp(`[${NET_SPACE}]+`, 'g');

export const stripHtml = (html: string): string =>
    trimNet(htmlDecodeNet(html.replace(/<[^>]+>/g, ' ')).replace(SPACES, ' '));
