// The list of the tabs beside a page with many of them (#199), in groups with or without a title; the tab shown is marked.
// Up to 899px a select takes its place (frame.css). The page puts both first into its .page-layout, before .page-content.
import { attrs, html, join, localUrl, type Html } from './html.ts';

export interface SideLink {
    readonly href: string;
    /** The name of a Bootstrap icon, with "bi-" */
    readonly icon: string;
    readonly label: string;
    /** The tab the page shows */
    readonly active: boolean;
}

export interface SideGroup {
    readonly title: string | null;
    readonly links: readonly SideLink[];
}

/** label: what the tabs belong to, for screen readers. reports.js reads the marked choice of the select. */
export const sideList = (label: string, groups: readonly SideGroup[]): Html => html`
<select class="form-select page-sidenav-select no-print" aria-label="${label}" onchange="location.href=this.value">${join(groups.flatMap(({ links }) => links).map((link) => html`
    <option value="${localUrl(link.href)}"${attrs({ selected: link.active ? 'selected' : null })}>${link.label}</option>`))}
</select>
<nav class="page-sidenav il-side no-print" aria-label="${label}">${join(groups.map(({ title, links }) => html`${title === null ? '' : html`
    <div class="page-sidenav-section">${title}</div>`}${join(links.map((link) => html`
    <a href="${localUrl(link.href)}" class="nav-link il-line${link.active ? ' active' : ''}"${attrs({ 'aria-current': link.active ? 'page' : null })}><i class="bi ${link.icon}" aria-hidden="true"></i><span>${link.label}</span></a>`))}`))}
</nav>`;
