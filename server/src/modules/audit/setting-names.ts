// What the audit history (#236) calls a setting: a module by its name on the page of the modules, a setting of a module by the name
// of the module and the label of its field, and a request to the updater by what it is. Any other one, also of a module that is no
// longer there, keeps its key.
import { SERVER_REQUEST } from '../../audit/setting-values.ts';
import type { PageTexts } from '../../pages/texts.ts';
import { email } from '../email/module.ts';
import type { Module, Setting } from '../manifest.ts';
import { MODULES } from '../registry.ts';

const SWITCHES: ReadonlyMap<string, Module> = new Map(MODULES.map((module) => [`module.${module.key}.enabled`, module]));
const SETTINGS: ReadonlyMap<string, { readonly module: Module; readonly setting: Setting }> = new Map(MODULES
    .flatMap((module) => [...Object.values(module.form ?? {}), ...Object.values(module.own ?? {})].map((setting) => [setting.key, { module, setting }] as const))
    // The language of the mails has no field, so its label is on no page
    .filter(([key]) => key !== email.own.language.key));

export function settingName({ t }: PageTexts, key: string): { readonly kind: string; readonly name: string } {
    const switched = SWITCHES.get(key), known = SETTINGS.get(key);
    if (switched !== undefined) return { kind: t('Module'), name: t(switched.name) };
    if (key === SERVER_REQUEST) return { kind: t('Setting'), name: t('Request to the server from the browser') };
    return { kind: t('Setting'), name: known === undefined ? key : `${t(known.module.name)}: ${t(known.setting.label)}` };
}

/** What a switch without a value or with an empty text means: a module as registry.ts reads it; null for a setting that is none. */
const emptied = (key: string, value: unknown): boolean | null => {
    const setting = SETTINGS.get(key)?.setting, module = SWITCHES.get(key);
    return module !== undefined ? value === '' && module.enabledByDefault : setting?.type === 'switch' ? setting.default : null;
};

/** The stored value of a switch as "on" or "off", also of one that was emptied; null for any other setting or value. */
export function switchText({ t }: PageTexts, key: string | null, value: unknown): string | null {
    const whenEmpty = key === null ? null : emptied(key, value);
    if (whenEmpty === null) return null;
    const on = value === 'true' ? true : value === 'false' ? false : value === null || value === '' ? whenEmpty : null;
    return on === null ? null : on ? t('on') : t('off');
}
