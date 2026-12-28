// The colour of a category or of a condition (#455). It stands in the style of a page, also on the public one, so only #rrggbb counts: any other text could be
// more than a colour there.

const COLOR = /^#[0-9a-f]{6}$/i;

export const isColor = (value: string): boolean => COLOR.test(value);

/** A stored colour for a page: null also for a value of before this rule, or of a restored backup, that is none. */
export const colorOrNone = (value: string | null | undefined): string | null => typeof value === 'string' && isColor(value) ? value : null;

const N = (text: string): string => text;

/** The colours to choose from (modules/settings/color-field.ts), each with its name. A tag has one of them by its name, so their order stays; browser/tag-input.ts has the same. */
export const PALETTE: readonly (readonly [color: string, name: string])[] = [
    ['#0d6efd', N('Blue')], ['#198754', N('Green')], ['#dc3545', N('Red')], ['#ffc107', N('Yellow')], ['#fd7e14', N('Orange')], ['#6f42c1', N('Violet')],
    ['#d63384', N('Pink')], ['#0dcaf0', N('Light blue')], ['#20c997', N('Turquoise')], ['#6c757d', N('Grey')], ['#212529', N('Black')],
];

/** The colour of the palette a text names, null for any other text: a condition has none but these. */
export const paletteColor = (value: string | null | undefined): string | null => PALETTE.find(([color]) => color === value)?.[0] ?? null;
