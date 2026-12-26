/** Sends the item that is shown out for maintenance. */
declare function handleMaintenanceOut(): Promise<void>;
declare function handleMaintenanceReturn(): Promise<void>;
/** Looks for the vendor that is typed. */
declare function onMaintVendorInput(): void;
declare function selectMaintVendor(id: number, name: string): void;
/** Adds the vendor that was typed and chooses it. */
declare function quickCreateMaintVendor(name: string): void;
