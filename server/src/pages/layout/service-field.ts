// The choice of what is agreed with a client (#461) at a checkout, right below the client: hidden until service-pick.js knows that the client has an
// entry, and not on the page at all while that module is off. The same as servicePick.html for the forms that a script makes.
import { html, type Html } from '../html.ts';
import type { PageContext } from '../context.ts';

export const serviceField = ({ services, texts: { t } }: PageContext, id: string, look: { readonly box: string; readonly label?: string; readonly select: string }): Html | '' => (services === null ? '' : html`
                      <div class="${look.box} d-none" data-service-pick><label class="${look.label ?? ''}" for="${id}">${services.one}</label><select id="${id}" class="${look.select}" autocomplete="off"><option value="" selected>${t('No entry')}</option></select></div>`);
