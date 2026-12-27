// Deletes old versions of the generic package the test instance installs from (#100). ci.yml runs it after each
// successful publish; it needs nothing but Node:
//
//   FORGEJO_API=<server>/api/v1 OWNER=<owner> PACKAGE=itemlogistics SHA=<just published> \
//     RELEASE_TOKEN=<token> node .forgejo/scripts/prune-packages.mjs
//
// Optional: KEEP (newest versions kept, default 10, below 5 refused), DRY_RUN=1 (only lists), REQUEST_TIMEOUT and
// BUDGET (seconds per request and for the whole run, default 90 and 240).
//
// Kept, whatever their number: the newest KEEP versions by creation time, the version just published (SHA), and every
// version younger than two days. The version the test instance runs is not asked for: CI cannot reach it. Usually it is
// among the newest anyway, as its deployer (not in this repository) installs the newest green master commit, and the two days
// cover a deployer that lags for a while. They do not cover a master that stays red for more than KEEP commits and two
// days: then the running version can be deleted. That is harmless: the deployer only ever downloads the newest master
// commit, never the version it runs, and goes back to one of the last 5 releases on its own disk.
//
// Pruning is housekeeping: every error is a ::warning:: and the exit code is always 0, so it never fails CI or holds back
// the deploy. The API is slow (about 30 s a request); a run stops when its budget is used up and the next run goes on.
// The token is only ever sent as a header; neither it nor a response body is printed.
import { pathToFileURL } from 'node:url';

export const MIN_KEEP = 5;
export const MIN_AGE_MS = 2 * 24 * 60 * 60 * 1000;
const PAGE_SIZE = 50;
const MAX_PAGES = 100;

// The versions to delete, oldest first. `versions` are the API's package entries of one name.
export function choose(versions, { keep, sha, now }) {
    const time = (v) => Date.parse(v.created_at);
    const sorted = [...versions].sort((a, b) => (time(b) || 0) - (time(a) || 0) || (b.id ?? 0) - (a.id ?? 0));
    // A version listed twice (pages shifted by a publish in between) takes one KEEP place, not two.
    const seen = new Set();
    const distinct = sorted.filter((v) => !seen.has(v.version) && seen.add(v.version));
    return distinct.slice(keep).filter((v) => {
        const created = time(v);
        // No readable creation time: kept, its age is unknown.
        return v.version !== sha && Number.isFinite(created) && now - created >= MIN_AGE_MS;
    }).reverse();
}

// clock: the time the budget is counted by, in ms; the tests move their own.
export async function prune({
    api, owner, pkg, token, sha = '', keep = 10, dryRun = false,
    requestTimeoutMs = 90_000, budgetMs = 240_000, now = Date.now(), clock = Date.now, log = console.log, warn,
}) {
    warn ??= (line) => log(`::warning::${line}`);
    if (!Number.isInteger(keep) || keep < MIN_KEEP) {
        warn(`prune: KEEP must be a whole number of at least ${MIN_KEEP}, not '${keep}'; nothing deleted`);
        return { deleted: [], failed: [], refused: true };
    }
    const started = clock();
    const left = () => budgetMs - (clock() - started);
    const call = async (method, path) => {
        const ms = Math.min(requestTimeoutMs, left());
        if (ms <= 0) throw new Error('the time budget is used up');
        let response;
        try {
            response = await fetch(`${api}${path}`, {
                method, headers: { Authorization: `token ${token}`, Accept: 'application/json' },
                signal: AbortSignal.timeout(ms),
            });
        } catch (error) {
            // Only a system error code such as ECONNREFUSED is shown, never the error's own text.
            const code = /^[A-Z][A-Z0-9_]{1,40}$/.test(error.cause?.code ?? '') ? ` (${error.cause.code})` : '';
            const reason = error.name === 'TimeoutError'
                ? `no answer within ${Number((ms / 1000).toFixed(1))} s` : `request failed${code}`;
            throw new Error(`${method} ${path}: ${reason}`);
        }
        const text = await response.text().catch(() => '');
        return { status: response.status, ok: response.ok, text };
    };

    const base = `/packages/${encodeURIComponent(owner)}`;
    const versions = [];
    try {
        for (let page = 1; page <= MAX_PAGES; page++) {
            const path = `${base}?type=generic&q=${encodeURIComponent(pkg)}&limit=${PAGE_SIZE}&page=${page}`;
            const answer = await call('GET', path);
            if (!answer.ok) throw new Error(`GET ${path}: HTTP ${answer.status}`);
            let list;
            try { list = JSON.parse(answer.text); } catch { throw new Error(`GET ${path}: the answer is not JSON`); }
            if (!Array.isArray(list)) throw new Error(`GET ${path}: the answer is not a list`);
            // q matches parts of names too: only this exact package counts.
            versions.push(...list.filter((p) => p && p.type === 'generic' && p.name === pkg && typeof p.version === 'string'));
            if (list.length < PAGE_SIZE) break;
            if (page === MAX_PAGES) throw new Error(`more than ${MAX_PAGES} pages of packages`);
        }
    } catch (error) {
        // A partial list could hide the newest versions: nothing is deleted.
        warn(`prune: listing ${pkg} failed, nothing deleted: ${error.message}`);
        return { deleted: [], failed: [], listed: false };
    }

    const doomed = choose(versions, { keep, sha, now });
    const count = new Set(versions.map((v) => v.version)).size;
    log(`[prune] ${pkg}: ${count} versions, keeping ${count - doomed.length}, deleting ${doomed.length}`);
    const deleted = [];
    const failed = [];
    for (const v of doomed) {
        if (dryRun) { log(`[prune] would delete ${v.version} (${v.created_at})`); continue; }
        if (left() <= 0) break;
        const path = `${base}/generic/${encodeURIComponent(pkg)}/${encodeURIComponent(v.version)}`;
        try {
            const answer = await call('DELETE', path);
            // 404: already gone, for example removed by hand meanwhile.
            if (answer.ok || answer.status === 404) { deleted.push(v.version); log(`[prune] deleted ${v.version}`); }
            else { failed.push(v.version); warn(`prune: DELETE ${path}: HTTP ${answer.status}`); }
        } catch (error) {
            failed.push(v.version);
            warn(`prune: ${error.message}`);
        }
    }
    const rest = dryRun ? 0 : doomed.length - deleted.length - failed.length;
    if (rest > 0) warn(`prune: time budget used up, ${rest} old versions left for the next run`);
    return { deleted, failed, listed: true };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const env = process.env;
    const token = env.RELEASE_TOKEN ?? '';
    // Belt and braces: whatever is printed, never the token.
    const clean = (line) => (token ? String(line).split(token).join('***') : String(line));
    const seconds = (name, fallback) => {
        const value = Number(env[name] ?? fallback);
        return Number.isFinite(value) && value > 0 ? value * 1000 : fallback * 1000;
    };
    try {
        const missing = ['FORGEJO_API', 'OWNER', 'PACKAGE', 'RELEASE_TOKEN'].filter((name) => !env[name]);
        if (missing.length > 0) {
            console.log(`::warning::prune: ${missing.join(', ')} not set; nothing deleted`);
        } else {
            await prune({
                api: env.FORGEJO_API.replace(/\/+$/, ''), owner: env.OWNER, pkg: env.PACKAGE, token, sha: env.SHA ?? '',
                keep: env.KEEP === undefined || env.KEEP === '' ? 10 : Number(env.KEEP), dryRun: env.DRY_RUN === '1',
                requestTimeoutMs: seconds('REQUEST_TIMEOUT', 90), budgetMs: seconds('BUDGET', 240),
                log: (line) => console.log(clean(line)),
            });
        }
    } catch (error) {
        console.log(clean(`::warning::prune: ${error?.message ?? error}`));
    }
    process.exit(0);
}
