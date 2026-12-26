// The name, the main colour and the mark of the app, the cat in the crate (docs/brand.md): the one place for the paths of
// the mark in a page. It is written into the page, so nothing is loaded for it. Its two colours are the CSS variables
// --brand-crate and --brand-cat (css/site.css has them for the light and the dark theme, css/frame.css for the top bar, and
// css/accents.css the crate in the colour the visitor's account chose); a page
// without that style sheet sets them itself or gets those for light ground. The mark always stands beside the name or a text,
// so a screen reader skips it.
import { html, type Html } from './html.ts';

export const APP_NAME = 'ItemLogistics';

/** Who holds the copyright of the app, as in LICENSE: the line at the foot of the pages. */
export const COPYRIGHT_HOLDER = 'LevelXStudios';

/** Petrol: the bar of a phone's browser and of the installed app. */
export const THEME_COLOR = '#0f5561';

/** Its grid is 14 x 14 cells, so at a multiple of 14 px every edge is on a pixel. */
export type MarkSize = 28 | 42 | 56 | 84 | 112;

export const mark = (size: MarkSize): Html => html`<svg class="brand-mark" width="${size}" height="${size}" viewBox="4 4 56 56" aria-hidden="true" focusable="false"><path fill="var(--brand-crate, #0f5561)" fill-rule="evenodd" d="M4 36H60V44H56V60H8V44H4ZM24 48V52H40V48Z"/><path fill="var(--brand-cat, #a8763e)" fill-rule="evenodd" d="M12 32V4H16L24 12H40L48 4H52V32ZM20 20V24H24V20ZM40 20V24H44V20Z"/></svg>`;
