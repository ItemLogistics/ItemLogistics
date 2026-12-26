// The colour of a category. It stands in the style of a page, also on the public one, so only #rrggbb counts: any other text could be
// more than a colour there.

const COLOR = /^#[0-9a-f]{6}$/i;

export const isColor = (value: string): boolean => COLOR.test(value);

/** A stored colour for a page: null also for a value of before this rule, or of a restored backup, that is none. */
export const colorOrNone = (value: string | null | undefined): string | null => typeof value === 'string' && isColor(value) ? value : null;
