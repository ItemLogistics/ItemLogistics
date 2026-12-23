// The screen of a module in the tab "Modules" of the Settings page (#65 step 15d), made from its manifest: the way back to the
// list, and while the module is off only a line that says so. Else a card with its name, its description, the form of its
// settings and its links, then its hand-written part (panels.ts).
//
// The form is saved by one handler for all modules, SaveModule, for admins (handlers.ts). The field "key" names the module:
//   no such module, or one without a form   the red message
//   the module is off                       an empty 404, as for a route of the module (lib/module-guard.ts)
//   a value outside the limits              the red message with the label of the field, and nothing is saved
// All values are saved in one transaction. A switch that was not sent is off, an empty text is the default.
import { equalsIgnoreCase, trimNet } from '../../lib/dotnet-case.ts';
import { moduleRefused } from '../../lib/module-guard.ts';
import { setValue } from '../../lib/settings.ts';
import { attrs, html, join, localUrl, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import type { Form } from '../../signin/logout.ts';
import { isOption, read, switchText, type Choice, type FormSetting, type Module } from '../manifest.ts';
import { MODULES } from '../registry.ts';
import type { Translate } from '../texts/catalog.ts';
import { done, failed, flag, number, textOrNull } from './answer.ts';
import { PANELS } from './panels.ts';
import type { Run, View } from './types.ts';

/** The module the field "key" of a form names, in any case. */
export function namedModule(form: Form): Module | undefined {
    const key = textOrNull(form, 'key');
    return key === null ? undefined : MODULES.find((m) => equalsIgnoreCase(m.key, key));
}

const hint = ({ ctx: { texts: { t } } }: View, id: string, setting: FormSetting): Html =>
    (setting.hint === undefined ? html`` : html`
                    <div id="${id}-hint" class="form-text">${t(setting.hint)}</div>`);

const described = (id: string, setting: FormSetting): Html => attrs({ 'aria-describedby': setting.hint === undefined ? null : `${id}-hint` });

function options(v: View, id: string, name: string, setting: Choice): Html {
    const { t } = v.ctx.texts;
    const chosen = read(v.db, setting);
    return html`
                <div class="mb-3" role="radiogroup" aria-labelledby="${id}-label"${described(id, setting)}>
                    <div class="form-label" id="${id}-label">${t(setting.label)}</div>${join(setting.options.map(({ value, label }) => html`
                    <div class="form-check">
                        <input class="form-check-input" type="radio" name="${name}" id="${id}-${value}" value="${value}"${attrs({ checked: value === chosen })} />
                        <label class="form-check-label" for="${id}-${value}">${t(label)}</label>
                    </div>`))}${hint(v, id, setting)}
                </div>`;
}

function field(v: View, module: Module, name: string, setting: FormSetting): Html {
    const { t } = v.ctx.texts;
    const id = `${module.key}-${name}`;
    switch (setting.type) {
        case 'switch': return html`
                <div class="form-check form-switch mb-3">
                    <input class="form-check-input" type="checkbox" role="switch" id="${id}" name="${name}" value="true"${attrs({ checked: read(v.db, setting) })}${described(id, setting)} />
                    <label class="form-check-label" for="${id}">${t(setting.label)}</label>${hint(v, id, setting)}
                </div>`;
        case 'choice': return options(v, id, name, setting);
        case 'text': return html`
                <div class="mb-3">
                    <label class="form-label" for="${id}">${t(setting.label)}</label>
                    <input type="text" class="form-control" style="max-width: 240px;" id="${id}" name="${name}" value="${read(v.db, setting)}" maxlength="${setting.max}"${described(id, setting)} />${hint(v, id, setting)}
                </div>`;
        case 'number': return html`
                <div class="mb-3">
                    <label class="form-label" for="${id}">${t(setting.label)}</label>
                    <input type="number" class="form-control" style="max-width: 240px;" id="${id}" name="${name}" value="${read(v.db, setting)}" min="${setting.min}" max="${setting.max}" required${described(id, setting)} />${hint(v, id, setting)}
                </div>`;
    }
}

const settingsForm = (v: View, module: Module, form: NonNullable<Module['form']>): Html => html`
            <form method="post" action="/Settings?handler=SaveModule">
                <input type="hidden" name="key" value="${module.key}" />${join(Object.entries(form).map(([name, setting]) => field(v, module, name, setting)))}
                <button type="submit" class="btn btn-primary">${v.ctx.texts.t('Save')}</button>
            ${tokenField(v.raw)}</form>`;

function links({ ctx: { texts: { t }, modules } }: View, module: Module): Html {
    const shown = (module.links ?? []).filter(({ needs }) => needs === undefined || modules[needs] === true);
    return shown.length === 0 ? html`` : html`
            <div class="d-flex flex-wrap gap-2${module.form === undefined ? '' : ' mt-3'}">${join(shown.map(({ href, icon, label }) => html`
                <a href="${localUrl(href)}" class="btn btn-sm btn-outline-secondary"><i class="bi ${icon} me-1"></i>${t(label)}</a>`))}
            </div>`;
}

const card = (v: View, module: Module): Html => {
    const { t } = v.ctx.texts;
    return html`
    <div class="card mb-3" style="max-width: 720px;">
        <div class="card-header fw-semibold"><i class="bi ${module.icon} me-2"></i>${t(module.name)}</div>
        <div class="card-body">
            <p class="text-muted small">${t(module.description)}</p>${module.form === undefined ? '' : settingsForm(v, module, module.form)}${links(v, module)}
        </div>
    </div>`;
};

/** The whole screen of a module that has one (manifest.ts hasScreen). */
export function moduleScreen(v: View, module: Module): Html {
    const { t, THtml } = v.ctx.texts;
    return html`
    <div class="mb-3">
        <a href="/Settings?tab=modules" class="text-decoration-none small"><i class="bi bi-arrow-left me-1"></i>${t('Modules')}</a>
    </div>${v.ctx.modules[module.key] === true ? html`${module.form === undefined && module.links === undefined ? '' : card(v, module)}${PANELS.get(module.key)?.(v) ?? ''}` : html`
    <div class="alert alert-warning" style="max-width: 1080px;">
        ${t('The {0} module is disabled.', t(module.name))} ${THtml('<a href="/Settings?tab=modules">Enable it</a> to configure.')}
    </div>`}`;
}

/** What is stored for the field of a setting, or why it is refused. */
function entered(form: Form, name: string, setting: FormSetting, t: Translate): { readonly value: string | null } | { readonly wrong: string } {
    switch (setting.type) {
        case 'switch': return { value: switchText(setting, flag(form, name) === true) };
        case 'text': {
            const text = trimNet(textOrNull(form, name) ?? setting.default);
            return text.length <= setting.max ? { value: text } : { wrong: t("'{0}': at most {1} characters. Nothing was saved.", t(setting.label), setting.max) };
        }
        case 'number': {
            const value = number(form, name);
            return value !== null && value >= setting.min && value <= setting.max ? { value: String(value) }
                : { wrong: t("'{0}': enter a whole number from {1} to {2}. Nothing was saved.", t(setting.label), setting.min, setting.max) };
        }
        case 'choice': {
            const value = textOrNull(form, name);
            return value !== null && isOption(setting, value) ? { value } : { wrong: t("'{0}': choose one of the options. Nothing was saved.", t(setting.label)) };
        }
    }
}

export const saveModule: Run = async ({ c, form, t, deps, write }) => {
    const module = namedModule(form);
    if (module?.form === undefined) return failed('modules', t('Unknown module.'));
    const off = moduleRefused(c, deps.db, module.key);
    if (off !== null) return off;
    const rows: [key: string, value: string | null][] = [];
    for (const [name, setting] of Object.entries(module.form)) {
        const answer = entered(form, name, setting, t);
        if ('wrong' in answer) return failed('modules', answer.wrong, module.key);
        rows.push([setting.key, answer.value]);
    }
    await write((d) => {
        const now = new Date(deps.now());
        for (const [key, value] of rows) setValue(d, key, value, now);
    });
    return done('modules', t('Settings saved.'), module.key);
};
