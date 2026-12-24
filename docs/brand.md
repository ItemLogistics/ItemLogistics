# Logo, name and colours

The logo of ItemLogistics is a cat in a crate.

<picture>
<source media="(prefers-color-scheme: dark)" srcset="images/lockup-dark.svg">
<img src="images/lockup-light.svg" alt="The logo: a cat in a crate, and beside it the word ItemLogistics" width="376" height="64">
</picture>

## Files

There are four versions and no others.

| Version | Use | Files |
|---|---|---|
| Light | on white and other light ground | [mark.svg](images/mark.svg), [lockup-light.svg](images/lockup-light.svg) with the name |
| Dark | on ink and other dark ground | [mark-dark.svg](images/mark-dark.svg), [lockup-dark.svg](images/lockup-dark.svg) |
| Black | print, labels, stamps | [mark-mono.svg](images/mark-mono.svg), [lockup-mono.svg](images/lockup-mono.svg) |
| Tile | browser tab and icon of the app, never the mark on its own there | [favicon.svg](favicon.svg), `server/wwwroot/favicon*`, `server/wwwroot/img/icon-*.png` |

The lettering is drawn, no font is needed. In the app the mark comes from one place, `server/src/pages/brand.ts`, and its
colours from `server/wwwroot/css/site.css` and `accents.css`.

The PNG and ICO files are made from the tile (`rsvg-convert`, `magick`) and kept in the repository. A new icon gets a new
address by itself, as the pages and the manifests add its version, so phones that have the app take it over.
`apple-touch-icon.png` fills the whole square, because iOS rounds it. The two `icon-maskable` files keep the mark inside the
circle Android may cut out.

## Size and space

- The mark is drawn on a grid of 14 x 14 cells. At 14, 28, 42, 56, 84 or 112 px every edge is on a pixel.
- The smallest sizes: the tile 16 px, the mark 14 px, the logo with the name 20 px high.
- On a label printer with 203 dpi the mark is 42 dots wide, about 5 mm.
- Keep a quarter of the mark's height free on every side.

## Name

ItemLogistics is one word with two capitals. "Item" is never set apart by colour, weight or a space. German compounds have a
hyphen: ItemLogistics-Konto.

## Colours

| Colour | Value | Use | Contrast |
|---|---|---|---|
| Petrol | `#0F5561` | leads: buttons, links, icons | 8.4 with white, 7.8 on paper |
| Petrol, pointed at | `#0B4550` | a button or link under the pointer | 10.6 with white |
| Petrol, dark theme | `#1F7A8A` | buttons in the dark theme | 5.0 with white |
| Petrol, light | `#7DBBC6` | links and icons in the dark theme; the crate of the dark version | 7.2 on ink |
| Ink | `#1E2530` | top bar, text; cards and windows in the dark theme | 14.2 with paper |
| Ink, dark theme | `#10141A` | top bar in the dark theme | 18.5 with white |
| Paper | `#F4F6F9` | the ground of a page | |
| White | `#FFFFFF` | the crate on the petrol tile | 8.4 on petrol |
| Kraft | `#A8763E` | the cat on light ground, areas only | 3.6 on paper |
| Kraft, light | `#D9A76C` | the cat on dark ground | 7.1 on ink |
| Kraft, tile | `#E0B27C` | the cat on the petrol tile | 4.3 on petrol |
| Kraft as text | `#7D5526` | the only kraft for letters on light ground | 6.6 with white |

Text needs a contrast of 4.5, icons and borders need 3. `server/test/brand.test.ts` checks the colours of the style sheet.

### The accent colour of an account

Petrol leads. Under "My Account" everybody can choose another main colour for the own screen. There are seven, each with the
lightness of petrol and another hue, so that everything stays as easy to read. They are in `server/wwwroot/css/accents.css`.

| Colour | Main colour, light theme, tile | Main colour, dark theme | Links and icons, dark theme | White on the first | White on the second | The third on ink |
|---|---|---|---|---|---|---|
| Petrol | `#0F5561` | `#1F7A8A` | `#7DBBC6` | 8.4 | 5.0 | 7.2 |
| Blue | `#234B85` | `#396EBC` | `#85B1F1` | 8.7 | 5.1 | 7.0 |
| Violet | `#553D7A` | `#7D5EB0` | `#B9A1E4` | 9.0 | 5.1 | 6.8 |
| Berry | `#733153` | `#A8507D` | `#DF95B8` | 9.2 | 5.1 | 6.7 |
| Copper | `#723A1A` | `#A55A30` | `#DE9E7E` | 9.0 | 5.1 | 6.8 |
| Green | `#245832` | `#3A7E4B` | `#8ABE94` | 8.3 | 4.9 | 7.2 |
| Slate | `#434C59` | `#626F7F` | `#A6B0BE` | 8.7 | 5.1 | 7.0 |

The crate of the mark changes with it: the main colour of the light theme on light ground, the colour of the links in the dark theme
on dark ground, so also in the top bar. The tile in the browser tab has the main colour of the light theme as its ground
(`favicon-<colour>.svg`, the drawing of `favicon.svg`). The cat keeps its kraft.

Everything that is not the screen of a signed-in person stays petrol: the pages before the sign-in, the public page, mails, documents, print,
and the icons and the bar of the installed app, as a device keeps those it was installed with.

Kraft belongs to the logo only. It is never a state, a badge, an alert or a button, as it would be taken for a warning. Green,
yellow, red and light blue stay the colours of the states. Print and labels are black.

## Not allowed

- a crate in any other colour than those above, another cat, gradients, shadows, an outline
- turning, stretching or animating the mark
- the petrol mark on dark ground: that is what the dark version is for
- the cat on working screens, in messages or errors. It is at home in the top bar, on the sign-in and setup pages, on the page
  "not found" and in an empty inventory.
