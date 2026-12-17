// Attaches files to the draft Forgejo release of a tag (.forgejo/workflows/release.yml). No dependencies.
//
//   FORGEJO_API=<server>/api/v1/repos/<owner>/<repo> FORGEJO_TOKEN=<token> \
//     node .forgejo/scripts/publish-release.mjs <tag> <file>...
//
// Makes a draft release for <tag>, or takes the draft a former run left and replaces its files of the same name. A
// release that is no longer a draft is never changed: the run fails. The draft stays unpublished until the maintainer
// has checked it and added the signature (docs/offline-updates.md, section 3.4).
import { openAsBlob, statSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function publishDraft({ api, token, tag, files, log = () => {} }) {
    const call = async (method, path, body) => {
        const headers = { Authorization: `token ${token}`, Accept: 'application/json' };
        if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
        const response = await fetch(`${api}${path}`, {
            method, headers, body: body instanceof FormData || !body ? body : JSON.stringify(body),
        });
        const text = await response.text();
        if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status} ${text.slice(0, 200)}`);
        return text ? JSON.parse(text) : null;
    };

    // The list shows drafts to a token with write access; a tag has at most one release.
    let release = null;
    for (let page = 1; !release && page <= 100; page++) {
        const list = await call('GET', `/releases?limit=50&page=${page}`);
        if (!Array.isArray(list) || list.length === 0) break;
        release = list.find((r) => r.tag_name === tag) ?? null;
    }
    if (release && !release.draft) throw new Error(`the release of ${tag} is already published; it is not changed`);
    if (!release) {
        const version = tag.replace(/^v/, '');
        release = await call('POST', '/releases', {
            tag_name: tag, name: `ItemLogistics ${version}`, draft: true, prerelease: false,
            body: `Linux server package ${version} (x86-64), built by the release workflow from ${tag}.\n\n`
                + 'Draft: the manifest is not signed yet. Sign it offline (docs/offline-updates.md, section 3.4), '
                + 'attach the .sig.json, then publish.',
        });
        log(`made the draft release ${release.id} for ${tag}`);
    } else {
        log(`using the draft release ${release.id} for ${tag}`);
    }

    const names = files.map((file) => basename(file));
    for (const asset of await call('GET', `/releases/${release.id}/assets`) ?? []) {
        if (names.includes(asset.name)) {
            await call('DELETE', `/releases/${release.id}/assets/${asset.id}`);
            log(`removed the old ${asset.name}`);
        }
    }
    for (const file of files) {
        const form = new FormData();
        form.append('attachment', await openAsBlob(file), basename(file));
        await call('POST', `/releases/${release.id}/assets?name=${encodeURIComponent(basename(file))}`, form);
        log(`attached ${basename(file)}`);
    }

    // What the release holds now, by name and size.
    const held = new Map((await call('GET', `/releases/${release.id}/assets`) ?? []).map((a) => [a.name, a.size]));
    for (const file of files) {
        const size = statSync(file).size;
        if (held.get(basename(file)) !== size) {
            throw new Error(`${basename(file)} is not on the release with its ${size} bytes (found ${held.get(basename(file))})`);
        }
    }
    return release;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const [tag, ...files] = process.argv.slice(2);
    const { FORGEJO_API: api, FORGEJO_TOKEN: token } = process.env;
    if (!tag || files.length === 0 || !api || !token) {
        console.error('usage: FORGEJO_API=... FORGEJO_TOKEN=... publish-release.mjs <tag> <file>...');
        process.exit(2);
    }
    try {
        await publishDraft({ api, token, tag, files, log: (line) => console.log(`[release] ${line}`) });
    } catch (error) {
        console.error(`publish-release: ${error.message}`);
        process.exit(1);
    }
}
