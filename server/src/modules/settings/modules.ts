// The tab "Modules" of the Settings page (#65 step 11): the list of the modules with their switches, or the screen of the
// module ?section= names (module-screen.ts); a section nobody knows, or of a module without a screen, shows nothing. The names
// of the sections are compared exactly.
//
// The handlers, for admins only (handlers.ts):
//   ToggleModule   key, enabled: the switch of a module, its key compared ignoring case. The email module only for those who
//                  may change the mail settings (accounts/protected.ts)
//   SaveModule     the form of a module's screen (module-screen.ts)
import { mayManageProtected } from '../../accounts/protected.ts';
import { setValue } from '../../lib/settings.ts';
import { attrs, html, join, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { hasScreen, type Module } from '../manifest.ts';
import { MODULES } from '../registry.ts';
import { done, failed, flag, forbidden } from './answer.ts';
import { moduleScreen, namedModule } from './module-screen.ts';
import type { Run, TabContent, View } from './types.ts';

/** The module whose screen ?section= names. */
const screenOf = (section: string): Module | undefined => MODULES.find((m) => m.key === section && hasScreen(m));

function configureLink({ ctx: { texts: { t } } }: View, module: Module, on: boolean): Html {
    if (!hasScreen(module)) return html``;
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
                            <div class="d-flex align-items-center justify-content-between flex-wrap gap-2">
                                <span class="text-muted small"><i class="bi bi-lock me-1"></i>${t('Managed by the system administrator')}</span>${on ? configureLink(v, module, on) : ''}
                            </div>` : html`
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
    body: (v) => {
        if (v.section === null) return moduleList(v);
        const module = screenOf(v.section);
        return module === undefined ? html`` : moduleScreen(v, module);
    },
    // Those of the screen, while its module is on
    scripts: ({ section, ctx }) => (section === null || ctx.modules[section] !== true ? [] : screenOf(section)?.scripts ?? []),
};

/** ModuleSwitch.ToStored: off is NULL, or "false" for a module that is on by default. */
const switchValue = (module: Module, on: boolean): string | null => (on ? 'true' : module.enabledByDefault ? 'false' : null);

export const toggleModule: Run = async ({ db, visitor, form, t, deps, write }) => {
    const module = namedModule(form);
    if (module === undefined) return failed('modules', t('Unknown module.'));
    if (module.key === 'email' && !mayManageProtected(db, visitor.id)) return forbidden();
    const on = flag(form, 'enabled') === true;
    await write((d) => setValue(d, `module.${module.key}.enabled`, switchValue(module, on), new Date(deps.now())));
    return done('modules', on ? t('{0} module enabled.', t(module.name)) : t('{0} module disabled.', t(module.name)));
};
