// What is refused because of the parts in a machine (#11, machines.ts): a machine with something inside is not deleted, not
// written off and keeps its number, or its parts would be in nothing.
import { Refused, type StockChange } from './change.ts';
import type { MachineRef } from './dto.ts';
import { countsIn, machineOf } from './machines.ts';

/** Refuses while something is in the machine; the lost parts only count when nothing else is left, as they cannot be taken out. */
export function refuseFilled({ db, t }: StockChange, ref: MachineRef): void {
    const { installed, lost, text } = countsIn(db, ref);
    if (installed + lost === 0) return;
    const name = machineOf(db, ref)?.text ?? text;
    if (installed === 1) throw new Refused(t('{0} part is still installed in {1}. Take it out first.', installed, name));
    if (installed > 1) throw new Refused(t('{0} parts are still installed in {1}. Take them out first.', installed, name));
    if (lost === 1) throw new Refused(t('{0} lost part is still listed in {1}. Mark it as found and take it out, or write it off.', lost, name));
    throw new Refused(t('{0} lost parts are still listed in {1}. Mark them as found and take them out, or write them off.', lost, name));
}
