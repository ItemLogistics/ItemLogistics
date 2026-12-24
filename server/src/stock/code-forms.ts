// The two forms of one product code (#10): a UPC-A is the EAN-13 with a zero in front, and scanners give the same label in
// either form. This is the one place that knows it, for the scan, the SKU of a status, the serial numbers and the
// searches. A code counts as it is first; its other form only where that finds nothing, or behind it in a search.

/** Whether a code is an EAN-13, EAN-8 or UPC-A with its check digit: the number of a product, which every piece of it has. */
export function isProductCode(code: string): boolean {
    if (!/^(\d{8}|\d{12}|\d{13})$/.test(code)) return false;
    // From the right, the check digit first: every second digit counts three times
    const sum = [...code].reverse().reduce((total, digit, i) => total + Number(digit) * (i % 2 === 0 ? 1 : 3), 0);
    return sum % 10 === 0;
}

/** A code as it is, then its other form if it has one: a UPC-A as an EAN-13, or an EAN-13 with a zero in front as a UPC-A. */
export function codeForms(code: string): string[] {
    if (!isProductCode(code)) return [code];
    if (code.length === 12) return [code, `0${code}`];
    return code.length === 13 && code.startsWith('0') ? [code, code.slice(1)] : [code];
}

/**
 * The form that stands in both: a UPC-A for an EAN-13 with a zero in front, else the text as it is. A search that looks for it as a
 * part of a text finds either form, so it never says that nobody has a code that is there.
 */
export const inBoth = (code: string): string => codeForms(code).find((form) => form.length === 12) ?? code;

/** What is found with a code as it is; only if that is nothing, what is found with its other form. */
export function inEitherForm<T>(code: string, find: (form: string) => T[]): T[] {
    for (const form of codeForms(code)) {
        const found = find(form);
        if (found.length > 0) return found;
    }
    return [];
}
