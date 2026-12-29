// Where an installed part is (#11), as a person reads it: the one text for it. The pages make the same from the member installed of
// an answer; tests/fixtures/installed-texts.json has the cases of both.
import type { Translate } from '../modules/texts/catalog.ts';
import { holderIn, type OrderRef } from './check-places.ts';
import type { Whereabouts } from './machines.ts';
import { placeText } from './place-tree.ts';

/** The member installed of an answer (machine-status.ts): the machine of a record, and where that is. What has no value is left out. */
export type Installed = {
    /** An own machine; itemId only while it is there and has its number */
    readonly unitId?: number;
    readonly itemId?: number;
    readonly clientMachineId?: number;
    /** Laptop T14 (S/N 5CG123) */
    readonly machine: string;
    /** The machines that one is in, the nearest first, up to the first lost one */
    readonly in: readonly string[];
    /** Of the last of them all */
    readonly state: Whereabouts['state'];
    readonly holder?: string;
    readonly client?: { readonly id: number; readonly name: string };
    readonly location?: string;
    readonly locationIn?: readonly string[];
    /** The prepared order it is set aside in (#454), while its state is check */
    readonly order?: OrderRef;
    /** It stays with the client who has the machine (stays in machines.ts). */
    readonly stays: boolean;
    /** It is expected back from that client (comesBack in machines.ts). */
    readonly comesBack?: true;
};

/** The names of a machine and of those it is in */
export type MachineNames = Pick<Installed, 'machine' | 'in'>;

/** Laptop T14 (S/N 5CG123), in Rack (S/N R1) */
export const namesText = (t: Translate, at: MachineNames): string => [at.machine, ...at.in].reduceRight((outer, inner) => t('{0}, in {1}', inner, outer));

/** Of a part that is lost: only which machine it was in. */
export const lastInstalledText = (t: Translate, at: MachineNames): string => t('Last installed in {0}', namesText(t, at));

/** Who has the machine, or where it stands, for a list with the machine in a column of its own; '' when nothing says so. */
export function withText(t: Translate, at: Omit<Installed, 'stays'>): string {
    const place = at.location === undefined ? null : placeText(t, at.location, (at.locationIn ?? []).map((name) => ({ name })));
    switch (at.state) {
        case 'lost': return t('Lost');
        case 'maintenance': return t('In maintenance');
        case 'check': return at.order === undefined ? holderIn(t)(place, '') : t('In prepared order {0}', at.order.id);
        case 'out': return at.client?.name ?? at.holder ?? '';
        case 'free': return place ?? '';
    }
}

/** lost: the part itself is. */
export const whereText = (t: Translate, at: Omit<Installed, 'stays'>, lost = false): string =>
    (lost ? lastInstalledText(t, at) : placeOf(t, at) + (at.comesBack === true ? ` · ${t('Expected back')}` : ''));

function placeOf(t: Translate, at: Omit<Installed, 'stays'>): string {
    const machine = namesText(t, at);
    const place = at.location === undefined ? null : placeText(t, at.location, (at.locationIn ?? []).map((name) => ({ name })));
    switch (at.state) {
        case 'lost': return t('Installed in {0} (lost)', machine);
        case 'maintenance': return t('Installed in {0}, in maintenance', machine);
        case 'check':
            if (at.order !== undefined) return t('Installed in {0}, in prepared order {1}', machine, at.order.id);
            return place === null ? t('Installed in {0}, in check', machine) : t('Installed in {0}, in check at {1}', machine, place);
        case 'out':
            if (at.client !== undefined) return t('Installed in {0}, with client {1}', machine, at.client.name);
            return at.holder === undefined ? t('Installed in {0}', machine) : t('Installed in {0}, with {1}', machine, at.holder);
        case 'free': return place === null ? t('Installed in {0}', machine) : t('Installed in {0}, {1}', machine, place);
    }
}
