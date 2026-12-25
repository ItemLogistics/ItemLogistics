// What a module says about itself (#65 step 15): modules/<key>/module.ts holds its name, its icon, its settings with the keys
// of AppSettings, their defaults and limits, its connections and its tables, as plain data; registry.ts lists the modules in
// their order. read() is the one way to a setting's value. A stored value outside the limits is read as it is: they are for
// the forms.
//
// Not in here: the routes of a module (routes/table.ts has the module of each), and rows of tables of its own (webhook
// endpoints, API keys, number templates, vendors). Neither this file nor a manifest imports Hono or code of a page, as the
// contract test loads the registry without node_modules.
import type { Db } from '../db/sqlite.ts';
import { tryParseInt } from '../lib/dotnet-number.ts';
import { setting as stored } from '../lib/settings.ts';
import type { AssetPath } from '../pages/assets.ts';

interface Base {
    /** The whole key in AppSettings */
    readonly key: string;
    /** Label and hint in English, without markup; the page shows them through t() */
    readonly label: string;
    readonly hint?: string;
    /** The key of another module that has to be on: else the form neither shows nor changes it, and it has no effect */
    readonly needs?: string;
}
export interface Switch extends Base {
    readonly type: 'switch';
    readonly default: boolean;
    /** What is stored for off; on is "true" */
    readonly off: 'false' | null;
}
export interface Text extends Base {
    readonly type: 'text';
    readonly default: string;
    /** The most characters */
    readonly max: number;
}
export interface Whole extends Base {
    readonly type: 'number';
    readonly default: number;
    readonly min: number;
    readonly max: number;
}
export interface Choice extends Base {
    readonly type: 'choice';
    readonly default: string;
    /** count: the number for {0} in the label */
    readonly options: readonly { readonly value: string; readonly label: string; readonly count?: number }[];
}
/** Never shown, so it has no default: a page only learns whether there is one */
export interface Secret extends Base {
    readonly type: 'secret';
    readonly max: number;
}
export type Setting = Switch | Text | Whole | Choice | Secret;
/** What a generated form can hold */
export type FormSetting = Exclude<Setting, Secret>;

/** Another server the module contacts, a row of the card "Connections to the internet" (settings/internet-list.ts). */
export interface Connection {
    readonly name: string;
    /** The servers as the card shows them */
    readonly servers: string;
    /** Their host names; empty when a person enters the address, or for the picture servers */
    readonly hosts: readonly string[];
    /** The switch in form for this one alone; without it the module's own switch */
    readonly switch?: string;
}

export interface Link {
    readonly label: string;
    readonly href: string;
    /** Its class of the Bootstrap icons */
    readonly icon: string;
    /** The key of another module that has to be on */
    readonly needs?: string;
}

export interface Module {
    readonly key: string;
    /** Name and description in English; the page shows them through t() */
    readonly name: string;
    readonly description: string;
    /** Its class of the Bootstrap icons */
    readonly icon: string;
    /** Whether it is on before anybody switched it */
    readonly enabledByDefault: boolean;
    /** The settings of the form on its screen (settings/module-screen.ts), by the name of the field; "key" is taken */
    readonly form?: Readonly<Record<string, FormSetting>>;
    /** The settings that a hand-written part or another page edits */
    readonly own?: Readonly<Record<string, Setting>>;
    /** Whether its screen has a hand-written part (settings/panels.ts) */
    readonly panel?: true;
    readonly links?: readonly Link[];
    /** The scripts of its screen, loaded while it is on */
    readonly scripts?: readonly AssetPath[];
    readonly connections?: readonly Connection[];
    /** The tables only this module gives a meaning; others may read them. They are made in db/migrations, as all are. */
    readonly tables?: readonly string[];
    /** The translations of the texts only its folder uses, by language: its de.json. texts/catalog.ts joins them with the others. */
    readonly texts?: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

/** A text kept in English, to be translated when it is shown (pages/texts.ts N) */
export const N = (text: string): string => text;

/** Whether the list of the modules has a button to the module's own screen (?tab=modules&section=<key>) */
export const hasScreen = (module: Module): boolean => module.form !== undefined || module.panel === true || module.links !== undefined;

export type Value<S extends Setting> =
    S extends Switch ? boolean
        : S extends Whole ? number
            : S extends Choice ? S['options'][number]['value']
                : S extends Text ? string
                    : string | null;

function valueOf(text: string | null, setting: Setting): boolean | number | string | null {
    switch (setting.type) {
        case 'switch': return setting.default ? text !== 'false' : text === 'true';
        case 'text': return text ?? setting.default;
        case 'number': {
            const number = tryParseInt(text);
            return number !== null && number >= setting.min ? number : setting.default;
        }
        case 'choice': return text !== null && isOption(setting, text) ? text : setting.default;
        case 'secret': return text;
    }
}

/**
 * The value of a setting, or its default when there is none or no valid one: a switch counts only as "true" or "false", a
 * number has to be a whole one of at least min, a choice one of its options. A text is the stored one, also an empty one. A
 * secret: the text, or null.
 */
export const read = <S extends Setting>(db: Db, setting: S): Value<S> => valueOf(readStored(db, setting), setting) as Value<S>;

/** The text as it is stored, null without one: for what has to tell a missing value from the default. */
export const readStored = (db: Db, setting: Setting): string | null => stored(db, setting.key) ?? null;

export const isOption = (setting: Choice, text: string): boolean => setting.options.some((option) => option.value === text);

/** What a switch is stored as. */
export const switchText = (setting: Switch, on: boolean): string | null => (on ? 'true' : setting.off);
