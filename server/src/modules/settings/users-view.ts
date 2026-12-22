// The markup of the tab "Users" of the Settings page (#65 step 11d): the accounts by name, each with what an admin can do, and
// the two windows to add and to edit one, which settings-users.js fills. The protected account is shown as "System", without
// its name, its address and any button; the own account has only the button to edit it.
import type { ListedUser } from '../../accounts/users.ts';
import { html, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import type { PageTexts } from '../../pages/texts.ts';
import { utcTime } from '../../pages/utc-time.ts';
import { displayName, ROLES } from '../../signin/rules.ts';
import type { View } from './types.ts';

const BADGES: Readonly<Record<string, string>> = { Admin: 'bg-danger', Manager: 'bg-warning text-dark', Staff: 'bg-info text-dark' };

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
                                <span class="text-muted small"><i class="bi bi-lock-fill me-1"></i>${t('Protected')}</span>`;
    const active = String(user.active);
    return html`
                                <button class="btn btn-sm btn-outline-secondary me-1 js-edit-user"
                                        data-id="${user.id}"
                                        data-username="${user.username}"
                                        data-firstname="${user.firstName ?? ''}"
                                        data-lastname="${user.lastName ?? ''}"
                                        data-email="${user.email ?? ''}"
                                        data-role="${user.role}"
                                        data-active="${active}"
                                        title="${t('Edit')}">
                                    <i class="bi bi-pencil"></i>
                                </button>${user.id === visitor.id ? '' : html`
                                <form method="post" action="/Settings?handler=ToggleSuspend" class="d-inline me-1 js-suspend-user" data-name="${user.username}"
                                      data-active="${active}">
                                    <input type="hidden" name="userId" value="${user.id}" />
                                    <input type="hidden" name="suspend" value="${active}" />
                                    <button type="submit" class="btn btn-sm ${user.active ? 'btn-outline-warning' : 'btn-outline-success'}"
                                            title="${user.active ? t('Suspend') : t('Reactivate')}">
                                        <i class="bi ${user.active ? 'bi-pause-circle' : 'bi-play-circle'}"></i>
                                    </button>
                                    ${tokenField(raw)}
                                </form>
                                <form method="post" action="/Settings?handler=DeleteUser" class="d-inline" data-name="${user.username}"
                                      onsubmit="return confirm(t('Permanently delete {0}? This cannot be undone.', this.dataset.name))">
                                    <input type="hidden" name="userId" value="${user.id}" />
                                    <button type="submit" class="btn btn-sm btn-outline-danger" title="${t('Delete')}">
                                        <i class="bi bi-trash"></i>
                                    </button>
                                    ${tokenField(raw)}
                                </form>`}`;
}

function row(v: View, user: ListedUser): Html {
    const { texts } = v.ctx;
    const { t } = texts;
    const login = user.locked ? t('SYSTEM') : user.username;
    const name = user.locked ? t('SYSTEM USER') : displayName({ Username: user.username, FirstName: user.firstName, LastName: user.lastName });
    return html`
                        <tr class="${user.active ? '' : 'table-secondary text-muted'}">
                            <td>
                                <div class="fw-semibold">
                                    ${name}
                                    ${user.locked ? html`<span class="badge bg-dark ms-1" title="${t('Protected system account')}"><i class="bi bi-lock-fill me-1"></i>${t('System')}</span>` : ''}
                                </div>
                                ${name === login ? '' : html`<div class="text-muted small">${login}</div>`}
                            </td>
                            <td class="small d-none d-md-table-cell">${(user.locked ? null : user.email) ?? '—'}</td>
                            <td>
                                <span class="badge ${BADGES[ROLES[user.role] ?? ''] ?? 'bg-secondary'}">
                                    ${roleName(texts, user.role)}
                                </span>
                            </td>
                            <td class="d-none d-sm-table-cell">
                                ${user.active ? html`<span class="badge bg-success">${t('Active')}</span>` : html`<span class="badge bg-secondary">${t('Suspended')}</span>`}
                            </td>
                            <td class="small text-muted d-none d-md-table-cell">
                                ${utcTime(user.lastLogin, 'datetime', { empty: t('Never') })}
                            </td>
                            <td class="text-end text-nowrap">${actions(v, user)}
                            </td>
                        </tr>`;
}

const head = ({ t }: PageTexts): Html => html`
    <div class="d-flex justify-content-between align-items-center mb-3">
        <h5 class="mb-0">${t('User Accounts')}</h5>
        <button class="btn btn-primary btn-sm" data-bs-toggle="modal" data-bs-target="#addUserModal">
            <i class="bi bi-person-plus me-1"></i> ${t('Add User')}
        </button>
    </div>

    <div class="card">
        <div class="table-responsive">
            <table class="table table-hover align-middle mb-0">
                <thead class="table-light">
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
                                <option value="3">${t('Staff (Terminal)')}</option>
                                <option value="1">${t('Manager')}</option>
                                <option value="0">${t('Admin')}</option>`;

const addWindow = (texts: PageTexts, raw: Uint8Array | null): Html => {
    const { t } = texts;
    return html`
    <div class="modal fade" id="addUserModal" tabindex="-1">
        <div class="modal-dialog">
            <div class="modal-content">
                <div class="modal-header">
                    <h5 class="modal-title">${t('Add User')}</h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                </div>
                <form method="post" action="/Settings?handler=AddUser">
                    <div class="modal-body">
                        <div class="row g-2 mb-3">
                            <div class="col">
                                <label class="form-label">${t('First Name')}</label>
                                <input name="Add.FirstName" class="form-control" autocomplete="off" />
                            </div>
                            <div class="col">
                                <label class="form-label">${t('Last Name')}</label>
                                <input name="Add.LastName" class="form-control" autocomplete="off" />
                            </div>
                        </div>
                        <div class="mb-3">
                            <label class="form-label">${t('Username')} <span class="text-danger">*</span></label>
                            <input name="Add.Username" class="form-control" required minlength="3" maxlength="100" />
                        </div>
                        <div class="mb-3">
                            <label class="form-label">${t('Email')} <span class="text-muted small">${t('(optional)')}</span></label>
                            <input name="Add.Email" class="form-control" type="email" />
                        </div>
                        <div class="mb-3">
                            <label class="form-label">${t('Password')} <span class="text-danger">*</span></label>
                            <input name="Add.Password" class="form-control" type="password" required minlength="8" />
                        </div>
                        <div class="mb-3">
                            <label class="form-label">${t('Role')}</label>
                            <select name="Add.Role" class="form-select">${roles(texts)}
                            </select>
                        </div>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">${t('Cancel')}</button>
                        <button type="submit" class="btn btn-primary">${t('Create User')}</button>
                    </div>
                    ${tokenField(raw)}
                </form>
            </div>
        </div>
    </div>
`;
};

// The box of the active state sends nothing without a tick: the hidden field before it says "false" then (users.ts editUser)
const editWindow = (texts: PageTexts, raw: Uint8Array | null): Html => {
    const { t } = texts;
    return html`
    <div class="modal fade" id="editUserModal" tabindex="-1">
        <div class="modal-dialog">
            <div class="modal-content">
                <div class="modal-header">
                    <h5 class="modal-title">${t('Edit User')} — <span id="editModalUsername"></span></h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                </div>
                <form method="post" action="/Settings?handler=EditUser">
                    <input type="hidden" name="Edit.UserId" id="editUserId" />
                    <div class="modal-body">
                        <div class="row g-2 mb-3">
                            <div class="col">
                                <label class="form-label">${t('First Name')}</label>
                                <input name="Edit.FirstName" id="editFirstName" class="form-control" />
                            </div>
                            <div class="col">
                                <label class="form-label">${t('Last Name')}</label>
                                <input name="Edit.LastName" id="editLastName" class="form-control" />
                            </div>
                        </div>
                        <div class="mb-3">
                            <label class="form-label">${t('Email')} <span class="text-muted small">${t('(optional)')}</span></label>
                            <input name="Edit.Email" id="editEmail" class="form-control" type="email" />
                        </div>
                        <div class="mb-3">
                            <label class="form-label">${t('Role')}</label>
                            <select name="Edit.Role" id="editRole" class="form-select">${roles(texts)}
                            </select>
                        </div>
                        <div class="mb-3">
                            <label class="form-label">
                                ${t('New Password')}
                                <span class="text-muted small">${t('(leave blank to keep current)')}</span>
                            </label>
                            <input name="Edit.NewPassword" class="form-control" type="password" minlength="8"
                                   placeholder="${t('Leave blank to keep unchanged')}" />
                        </div>
                        <div class="form-check">
                            <input type="hidden" name="Edit.IsActive" value="false" />
                            <input name="Edit.IsActive" id="editIsActive" class="form-check-input" type="checkbox" value="true" />
                            <label class="form-check-label" for="editIsActive">${t('Active (uncheck to suspend)')}</label>
                        </div>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">${t('Cancel')}</button>
                        <button type="submit" class="btn btn-primary">${t('Save Changes')}</button>
                    </div>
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
