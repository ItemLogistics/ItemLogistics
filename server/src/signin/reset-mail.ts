// The reset link and its mail (#65 step 8i), as the .NET app made them (AuthenticationService before):
//   - the link's start: the public base URL of Settings when one is set, else the request's own scheme, host and port
//     (net-uri.ts, as System.Uri wrote them) when the host names this computer (own-address.ts); else no link, and the
//     page shows the hint about the public base URL;
//   - the link: that start without its trailing slashes, then /Auth/ResetPassword?token=<code>;
//   - the mail in the visitor's language: the HTML below byte for byte (the name and the link encoded as
//     WebUtility.HtmlEncode does, net-html.ts), the text part made from it (stripHtml).
import { htmlEncodeNet, stripHtml } from '../lib/net-html.ts';
import { requestAuthority } from '../lib/net-uri.ts';
import { isThisComputer } from '../lib/own-address.ts';
import type { PageTexts } from '../pages/texts.ts';
import { isBlank } from './rules.ts';

/** The Settings key of the public base URL (ISettingsService.PublicBaseUrlSettingKey). */
export const PUBLIC_BASE_URL_KEY = 'app.publicBaseUrl';

/** The start of the link, or null when none is sent from this address. */
export function linkBase(configured: string | null | undefined, https: boolean, host: string, own: (host: string) => boolean = isThisComputer): string | null {
    if (!isBlank(configured)) return configured!;
    const authority = requestAuthority(https, host);
    return own(authority.host) ? authority.left : null;
}

export const resetLink = (base: string, raw: string): string => `${base.replace(/\/+$/, '')}/Auth/ResetPassword?token=${raw}`;

export interface ResetMail {
    readonly subject: string;
    readonly html: string;
    readonly text: string;
}

export function resetMail(t: PageTexts['t'], username: string, link: string): ResetMail {
    const href = htmlEncodeNet(link);
    const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:520px;margin:auto;color:#111;">
  <h2 style="font-weight:600;">${t('Reset your password')}</h2>
  <p>${t('We received a request to reset the password for your Inventory Store account ({0}).', htmlEncodeNet(username))} ${t('This link expires in 30 minutes.')}</p>
  <p style="margin:24px 0;"><a href="${href}"
     style="background:#2563eb;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;">${t('Reset password')}</a></p>
  <p>${t("If the button doesn't work, paste this link into your browser:")}</p>
  <p style="word-break:break-all;"><a href="${href}">${href}</a></p>
  <p style="color:#666;">${t("If you didn't request this, you can safely ignore this email -- your password won't change.")}</p>
</div>`;
    return { subject: t('Reset your password'), html, text: stripHtml(html) };
}
