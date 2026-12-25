// Port 80 beside HTTPS (#65 step 12, PR 12d): it only leads to the HTTPS port, with the same address, and
// gives the devices the certificate they need for that one (#103).
import { shownPath } from '../front/match.ts';
import type { Step } from '../front/pipeline.ts';

/** The plain port that is opened beside the HTTPS port */
export const REDIRECT_PORT = 80;

/** What Let's Encrypt asks for on port 80, with and without a name behind it */
const CHALLENGE = /^\/\.well-known\/acme-challenge(?:\/|$)/i;

/** The certificates for the devices (ca-routes.ts): they get it before they trust HTTPS */
const CA_FILES = /^\/ca(?:\.crt|\.pem|-new\.crt)$/i;

/**
 * Sends what came over the plain port `from` to the HTTPS port; /health too, and only the challenges of Let's Encrypt and
 * the certificate for the devices are left to the next steps. httpsPort null: HTTPS is off, and nothing is sent anywhere.
 */
export const redirectToHttps = (httpsPort: number | null, from = REDIRECT_PORT): Step => ({ address, env, path, query }) => {
    if (httpsPort === null || address.scheme === 'https' || env.incoming.socket.localPort !== from) return null;
    const shown = shownPath(path);
    if (CHALLENGE.test(shown) || CA_FILES.test(shown)) return null;
    const name = address.host.replace(/:\d+$/, '');
    const port = httpsPort === 443 ? '' : `:${httpsPort}`;
    return new Response(null, { status: 302, headers: { Location: `https://${name}${port}${shown}${query}`, 'Content-Length': '0' } });
};
