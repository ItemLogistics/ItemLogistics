// The tab "Modules" of the Settings page (#65 step 11), a 1:1 port of its part of Index.cshtml: the list of the modules with
// their switches, or the section of ?section= (module-sections.ts, module-webhooks.ts, module-api.ts); a section nobody knows
// shows nothing. The names of the sections are compared exactly.
//
// The handlers, for admins only (handlers.ts). Each saves in one transaction:
//   ToggleModule           key, enabled: the switch of a module, its key compared ignoring case. The email module only for
//                          those who may change the mail settings (accounts/protected.ts)
//   SaveCostSettings       currency: trimmed, "$" when it is empty; shown as entered, always as text
//   SaveForecastSettings   windowDays: 30 when it is no number above 0
//   SaveKitsSettings       reconcileEnabled ("true" or NULL), mode ("remain", else "used")
// The last three answer 404 while their module is off (#85), before anything of the form counts.
import { mayManageProtected } from '../../accounts/protected.ts';
import type { Db } from '../../db/sqlite.ts';
import { empty } from '../../lib/answers.ts';
import { equalsIgnoreCase, trimNet } from '../../lib/dotnet-case.ts';
import { setValue } from '../../lib/settings.ts';
import { attrs, html, join, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { isOn, MODULES, type Module } from '../registry.ts';
import { done, failed, flag, forbidden, number, textOrNull } from './answer.ts';
import { apiSection } from './module-api.ts';
import { costSection, DEFAULT_WINDOW_DAYS, emailSection, forecastSection, kitsSection, maintenanceSection, sdsSection } from './module-sections.ts';
import { webhooksSection } from './module-webhooks.ts';
import type { Run, Script, TabContent, View } from './types.ts';

const SECTIONS: ReadonlyMap<string, (v: View) => Html> = new Map([
    ['sds', sdsSection], ['cost', costSection], ['maintenance', maintenanceSection], ['forecast', forecastSection],
    ['kits', kitsSection], ['email', emailSection], ['webhooks', webhooksSection], ['api', apiSection],
]);
/** The script of a section, loaded while its module is on. The email section names its own in its markup. */
const SCRIPTS: ReadonlyMap<string, Script> = new Map([
    ['sds', '/js/settings-modules.js'], ['cost', '/js/settings-modules.js'], ['forecast', '/js/settings-modules.js'],
    ['webhooks', '/js/settings-webhooks.js'], ['api', '/js/settings-apikeys.js'],
]);

function configureLink({ ctx: { texts: { t } } }: View, module: Module, on: boolean): Html {
    if (!module.configure) return html``;
    return on ? html`
                                        <a href="/Settings?tab=modules&amp;section=${module.key}" class="btn btn-sm btn-outline-secondary" title="${t('Configure')}" aria-label="${t('Configure {0}', t(module.name))}">
                                            <i class="bi bi-gear"></i>
                                        </a>` : html`
                                        <span class="text-muted small">${t('Enable to configure')}</span>`;
}

function moduleCard(v: View, module: Module, mayManageMail: boolean): Html {
    const { ctx: { texts: { t }, modules }, raw } = v;
    const on = modules[module.key] === true;
    return html`
        <div class="col-12 col-md-6 col-xl-4">
            <div class="card h-100">
                <div class="card-body">
                    <div class="d-flex align-items-start gap-3">
                        <i class="bi ${module.icon} fs-4 text-secondary mt-1"></i>
                        <div class="flex-grow-1">
                            <div class="fw-semibold">${t(module.name)}</div>
                            <p class="text-muted small mb-2">${t(module.description)}</p>${module.key === 'email' && !mayManageMail ? html`
                            <span class="text-muted small"><i class="bi bi-lock me-1"></i>${t('Managed by the system administrator')}</span>` : html`
                            <div class="d-flex align-items-center justify-content-between flex-wrap gap-2">
                                <form method="post" action="/Settings?handler=ToggleModule">
                                    <input type="hidden" name="key" value="${module.key}" />
                                    <input type="hidden" name="enabled" value="${on ? 'false' : 'true'}" />
                                    <div class="form-check form-switch mb-0">
                                        <input class="form-check-input" type="checkbox" role="switch"${attrs({ checked: on })} onchange="this.form.submit()" />
                                        <label class="form-check-label">${on ? t('Enabled') : t('Disabled')}</label>
                                    </div>
                                ${tokenField(raw)}</form>${configureLink(v, module, on)}
                            </div>`}
                        </div>
                    </div>
                </div>
            </div>
        </div>`;
}

function moduleList(v: View): Html {
    const { t } = v.ctx.texts;
    const mayManageMail = mayManageProtected(v.db, v.visitor.id);
    return html`
    <p class="text-muted mb-3" style="max-width: 720px;">
        ${t("Optional add-ons. Turn one on to reveal its features; while it is off it stays out of everyone's way.")}
    </p>
    <div class="row g-3" style="max-width: 1140px;">${join(MODULES.map((module) => moduleCard(v, module, mayManageMail)))}
    </div>`;
}

export const modulesTab: TabContent = {
    body: (v) => (v.section === null ? moduleList(v) : SECTIONS.get(v.section)?.(v) ?? html``),
    scripts: ({ section, ctx }) => {
        const script = section === null || ctx.modules[section] !== true ? undefined : SCRIPTS.get(section);
        return script === undefined ? [] : [script];
    },
};

/** ModuleSwitch.ToStored: off is NULL, or "false" for a module that is on by default. */
const switchValue = (module: Module, on: boolean): string | null => (on ? 'true' : module.enabledByDefault ? 'false' : null);

export const toggleModule: Run = async ({ db, visitor, form, t, deps, write }) => {
    const key = textOrNull(form, 'key');
    const module = key === null ? undefined : MODULES.find((m) => equalsIgnoreCase(m.key, key));
    if (module === undefined) return failed('modules', t('Unknown module.'));
    if (module.key === 'email' && !mayManageProtected(db, visitor.id)) return forbidden();
    const on = flag(form, 'enabled') === true;
    await write((d) => setValue(d, `module.${module.key}.enabled`, switchValue(module, on), new Date(deps.now())));
    return done('modules', on ? t('{0} module enabled.', t(module.name)) : t('{0} module disabled.', t(module.name)));
};

/** The form of a module's section: 404 while the module is off. */
const whileOn = (on: (db: Db) => boolean, save: Run): Run => (r) => (on(r.db) ? save(r) : empty(r.c, 404));

export const saveCostSettings = whileOn((db) => isOn(db, 'cost'), async ({ form, t, deps, write }) => {
    const currency = trimNet(textOrNull(form, 'currency') ?? '$');
    await write((d) => setValue(d, 'module.cost.currency', currency, new Date(deps.now())));
    return done('modules', t('Currency saved.'), 'cost');
});

export const saveForecastSettings = whileOn((db) => isOn(db, 'forecast'), async ({ form, t, deps, write }) => {
    const days = number(form, 'windowDays') ?? 0;
    await write((d) => setValue(d, 'module.forecast.windowdays', String(days > 0 ? days : DEFAULT_WINDOW_DAYS), new Date(deps.now())));
    return done('modules', t('Forecast window saved.'), 'forecast');
});

export const saveKitsSettings = whileOn((db) => isOn(db, 'kits'), async ({ form, t, deps, write }) => {
    const reconcile = flag(form, 'reconcileEnabled') === true;
    const mode = textOrNull(form, 'mode') === 'remain' ? 'remain' : 'used';
    await write((d) => {
        const now = new Date(deps.now());
        setValue(d, 'module.kits.reconcile', reconcile ? 'true' : null, now);
        setValue(d, 'module.kits.reconcile.mode', mode, now);
    });
    return done('modules', t('Kit settings saved.'), 'kits');
});
