/** The view Parts; described at the top of its script. */
declare var scanParts: (several: ScanSwitchList, tiles: HTMLElement[], on: ScanPartsHandlers) => ScanParts;
/** The device that is set there. is: what the server said about it, null until it is read; isOld: that is to be asked again */
interface ScanDevice { machine: ScanMachine; is: FoundItem | ClientMachine | null; isOld?: boolean }
/** A line of the list of parts. under: the machine it is in, which for a part of a part is that part */
interface ScanPartLine { part: MachinePart; under: string; depth: number }
