// The markup of the tab "Users" of the Settings page (#65 step 11d): the accounts by name, each with what an admin can do, and
// the two windows to add and to edit one, which settings-users.js fills. The protected account is shown as "System", without
// its name, its address and any button; the own account has only the button to edit it.
import type { ListedUser } from '../../accounts/users.ts';
import { attrs, html, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { state, tabHead, windowFoot, windowHead } from '../../pages/sheet.ts';
import type { PageTexts } from '../../pages/texts.ts';
import { utcTime } from '../../pages/utc-time.ts';
import { displayName, ROLES } from '../../signin/rules.ts';
import type { View } from './types.ts';

function roleName({ t }: PageTexts, role: number): string {
    switch (ROLES[role]) {
        case 'Admin': return t('Admin');
        case 'Manager': return t('Manager');
        case 'Viewer': return t('Viewer');
        case 'Staff': return t('Staff');
        default: return String(role);
    }
}

function actions({ ctx: { texts: { t } }, visitor, raw }: View, user: ListedUser): Html {
    if (user.locked) return html`
                            <span class="text-muted"><i class="bi bi-lock" aria-hidden="true"></i> ${t('Protected')}</span>`;
    const active = String(user.active);
    return html`
                            <button type="button" class="btn il-btn il-btn-quiet il-btn-sq js-edit-user"
                                    data-id="${user.id}"
                                    data-username="${user.username}"
                                    data-firstname="${user.firstName ?? ''}"
                                    data-lastname="${user.lastName ?? ''}"
                                    data-email="${user.email ?? ''}"
                                    data-role="${user.role}"
                                    data-active="${active}"
                                    title="${t('Edit')}"><i class="bi bi-pencil" aria-hidden="true"></i></button>${user.id === visitor.id ? '' : html`
                            <form method="post" action="/Settings?handler=ToggleSuspend" class="js-suspend-user" data-name="${user.username}"
                                  data-active="${active}">
                                <input type="hidden" name="userId" value="${user.id}" />
                                <input type="hidden" name="suspend" value="${active}" />
                                <button type="submit" class="btn il-btn il-btn-quiet il-btn-sq"
                                        title="${user.active ? t('Suspend') : t('Reactivate')}"><i class="bi ${user.active ? 'bi-pause-circle' : 'bi-play-circle'}" aria-hidden="true"></i></button>
                                ${tokenField(raw)}
                            </form>
                            <form method="post" action="/Settings?handler=DeleteUser" data-name="${user.username}"
                                  onsubmit="return confirm(t('Permanently delete {0}? This cannot be undone.', this.dataset.name))">
                                <input type="hidden" name="userId" value="${user.id}" />
                                <button type="submit" class="btn il-btn il-btn-quiet il-btn-risk il-btn-sq" title="${t('Delete')}"><i class="bi bi-trash" aria-hidden="true"></i></button>
                                ${tokenField(raw)}
                            </form>`}`;
}

function row(v: View, user: ListedUser): Html {
    const { texts } = v.ctx;
    const { t } = texts;
    const login = user.locked ? t('SYSTEM') : user.username;
    const name = user.locked ? t('SYSTEM USER') : displayName({ Username: user.username, FirstName: user.firstName, LastName: user.lastName });
    return html`
                    <tr${attrs({ class: user.active ? null : 'il-set-off' })}>
                        <td>
                            <span class="fw-semibold">${name}</span>${user.locked ? html`
                            <span class="il-st" title="${t('Protected system account')}"><i class="bi bi-lock" aria-hidden="true"></i>${t('System')}</span>` : ''}${name === login ? '' : html`
                            <small>${login}</small>`}${user.active ? '' : html`
                            <span class="d-block d-sm-none">${state(null, 'bi-pause-circle', t('Suspended'))}</span>`}
                        </td>
                        <td class="d-none d-md-table-cell">${(user.locked ? null : user.email) ?? '—'}</td>
                        <td>${roleName(texts, user.role)}</td>
                        <td class="d-none d-sm-table-cell">${user.active ? state('ok', 'bi-check-circle', t('Active')) : state(null, 'bi-pause-circle', t('Suspended'))}</td>
                        <td class="d-none d-md-table-cell">${utcTime(user.lastLogin, 'datetime', { empty: t('Never') })}</td>
                        <td class="il-set-acts">${actions(v, user)}
                        </td>
                    </tr>`;
}

const head = ({ t }: PageTexts): Html => html`${tabHead(t('User Accounts'), html`<button type="button" class="btn il-btn il-btn-go" data-bs-toggle="modal" data-bs-target="#addUserModal"><i class="bi bi-person-plus" aria-hidden="true"></i>${t('Add User')}</button>`)}
    <div class="il-sheet il-set-sheet">
        <div class="table-responsive">
            <table class="table">
                <thead>
                    <tr>
                        <th>${t('Username')}</th>
                        <th class="d-none d-md-table-cell">${t('Email')}</th>
                        <th>${t('Role')}</th>
                        <th class="d-none d-sm-table-cell">${t('Status')}</th>
                        <th class="d-none d-md-table-cell">${t('Last Login')}</th>
                        <th class="text-end">${t('Actions')}</th>
                    </tr>
                </thead>
                <tbody>`;

const roles = ({ t }: PageTexts): Html => html`
                                <option value="2">${t('Viewer')}</option>
                                <option value="3">${t('Staff')}</option>
                                <option value="1">${t('Manager')}</option>
                                <option value="0">${t('Admin')}</option>`;

const addWindow = (texts: PageTexts, raw: Uint8Array | null): Html => {
    const { t } = texts;
    return html`
    <div class="modal fade il-win" id="addUserModal" tabindex="-1" aria-labelledby="add-user-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'add-user-title', t('Add User'))}
                <form method="post" action="/Settings?handler=AddUser">
                    <div class="modal-body">
                        <div class="il-form">
                            <label for="add-user-first">${t('First Name')}</label>
                            <input name="Add.FirstName" id="add-user-first" class="form-control" autocomplete="off" />
                            <label for="add-user-last">${t('Last Name')}</label>
                            <input name="Add.LastName" id="add-user-last" class="form-control" autocomplete="off" />
                            <label for="add-user-name">${t('Username')} <span class="text-danger">*</span></label>
                            <input name="Add.Username" id="add-user-name" class="form-control" required minlength="3" maxlength="100" />
                            <label for="add-user-email">${t('Email')} <small>${t('(optional)')}</small></label>
                            <input name="Add.Email" id="add-user-email" class="form-control" type="email" />
                            <label for="add-user-password">${t('Password')} <span class="text-danger">*</span></label>
                            <input name="Add.Password" id="add-user-password" class="form-control" type="password" required minlength="8" />
                            <label for="add-user-role">${t('Role')}</label>
                            <select name="Add.Role" id="add-user-role" class="form-select">${roles(texts)}
                            </select>
                        </div>
                    </div>${windowFoot(texts, t('Create User'))}
                    ${tokenField(raw)}
                </form>
            </div>
        </div>
    </div>
`;
};

/** A field of the window that settings-users.js fills: editEmail is sent as Edit.Email. */
const typed = (field: string, type?: 'email'): Html => html`<input${attrs({ name: `Edit.${field}`, id: `edit${field}`, class: 'form-control', type })} />`;

// The box of the active state sends nothing without a tick: the hidden field before it says "false" then (users.ts editUser)
const editWindow = (texts: PageTexts, raw: Uint8Array | null): Html => {
    const { t } = texts;
    return html`
    <div class="modal fade il-win" id="editUserModal" tabindex="-1" aria-labelledby="edit-user-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'edit-user-title', html`${t('Edit User')} — <span id="editModalUsername"></span>`)}
                <form method="post" action="/Settings?handler=EditUser">
                    <input${attrs({ type: 'hidden', name: 'Edit.UserId', id: 'editUserId' })} />
                    <div class="modal-body"><div class="il-form">
                            <label for="editFirstName">${t('First Name')}</label>
                            ${typed('FirstName')}
                            <label for="editLastName">${t('Last Name')}</label>
                            ${typed('LastName')}
                            <label for="editEmail">${t('Email')} <small>${t('(optional)')}</small></label>
                            ${typed('Email', 'email')}
                            <label for="editRole">${t('Role')}</label>
                            <select name="Edit.Role" id="editRole" class="form-select">${roles(texts)}
                            </select>
                            <label for="edit-user-password">${t('New Password')} <small>${t('(leave blank to keep current)')}</small></label>
                            <input name="Edit.NewPassword" id="edit-user-password" class="form-control" type="password" minlength="8"
                                   placeholder="${t('Leave blank to keep unchanged')}" />
                            <div class="form-check il-full">
                                <input type="hidden" name="Edit.IsActive" value="false" />
                                <input class="form-check-input" type="checkbox" name="Edit.IsActive" id="editIsActive" value="true" />
                                <label class="form-check-label" for="editIsActive">${t('Active (uncheck to suspend)')}</label>
                            </div>
                    </div></div>${windowFoot(texts, t('Save Changes'))}
                    ${tokenField(raw)}
                </form>
            </div>
        </div>
    </div>
`;
};

/** The tab in pieces, a row each. */
export function* usersView(v: View, users: readonly ListedUser[]): Generator<Html> {
    const { texts } = v.ctx;
    yield head(texts);
    for (const user of users) yield row(v, user);
    yield html`
                </tbody>
            </table>
        </div>
    </div>
`;
    yield addWindow(texts, v.raw);
    yield editWindow(texts, v.raw);
}
