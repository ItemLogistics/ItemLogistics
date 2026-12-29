/** Puts what is agreed with a client into box. The page has it only while there are any entries. */
declare function clientServices(box: HTMLElement, id: number, mayAdd: boolean): Promise<void>;
