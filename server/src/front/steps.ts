// The steps of the front in one table (#65 step 12), in the order in which pipeline.ts runs them. A step that is not
// built yet stands here as `none`, which leaves every request to the next one.
import { challengeAnswer } from '../hosting/acme/challenges.ts';
import { FORWARDED } from '../routes/forwarded.ts';
import { HOSTING } from '../routes/hosting.ts';
import { redirectToTls, requestAddress } from './addresses.ts';
import { checkFirstRun } from './first-run.ts';
import { bodyLimits, withBodyLimits } from './limits.ts';
import { matcher } from './match.ts';
import { closed, type Step, type Steps } from './pipeline.ts';
import { checkToken } from './token.ts';
import { checkVisitor, chooseLanguage, visitorHeaders } from './visitor.ts';

const none: Step = () => null;

/** The HTTP-01 answer of Let's Encrypt, before everything else. */
const challenge: Step = (call) => {
    const answer = challengeAnswer(call.path);
    return answer === null ? null : new Response(answer, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};

/** A body the token step has read is whole and was held to its limits there; every other one is read by the app. */
const limits: Steps['limits'] = (call, body, send) => {
    if (call.match?.kind !== 'route') return closed();
    if (body === null || body instanceof Uint8Array) return send(body);
    return withBodyLimits(call.request, bodyLimits(call.match.entry, call.query, call.user === null ? null : [call.user.role]), send);
};

/**
 * The steps of the running server; statics and docs answer from the files start.ts has read. matcher refuses a table
 * with the same route twice, so the start ends then.
 */
export const frontSteps = ({ statics, docs }: Pick<Steps, 'statics' | 'docs'>): Steps => ({
    challenge,
    address: requestAddress,
    tlsRedirect: redirectToTls,
    portRedirect: none, // 12d: port 80 to the HTTPS port
    statics,
    language: chooseLanguage,
    match: matcher([...FORWARDED, ...HOSTING]),
    visitor: checkVisitor,
    token: checkToken,
    docs,
    firstRun: checkFirstRun,
    visitorHeaders,
    limits,
});
