// Every ?handler= of the Settings page (#65 step 11): who may use it, the function that answers, and the module it belongs to,
// without which it is not there. SaveModule belongs to the module its form names and checks it itself (module-screen.ts). The
// page itself is no handler (index.ts). The names are compared ignoring case (pages/handlers.ts).
import { changePassword } from './account.ts';
import { addCategory, categoryItemsJson, deleteCategory, editCategory, setItemCategory } from './categories.ts';
import { addCondition, deleteCondition, editCondition } from './conditions.ts';
import { downloadBackup, restoreAnswer, restoreBackup } from './database.ts';
import { saveGeneral, saveInternet, savePublicBaseUrl } from './general.ts';
import { createLocation, deleteLocation, locationItemsJson, locationsJson, putLocation, renameLocation, setCheckPlace, setItemLocation } from './locations.ts';
import { saveModule } from './module-screen.ts';
import { toggleModule } from './modules.ts';
import { clearHttpsCert, saveHttps, saveLetsEncrypt } from './network-https.ts';
import { clearNtfyToken, saveNotifications } from './notifications.ts';
import { addNumberTemplate, deleteNumberTemplate, editNumberTemplate } from '../numbers/tab.ts';
import { savePublicViewSetting, togglePublicItem } from './public-view.ts';
import { addTag, deleteTag, editTag, setItemTag, tagItemsJson } from './tags.ts';
import type { Handler } from './types.ts';
import { addUser, deleteUser, editUser, toggleSuspend } from './users.ts';

const ADMIN = ['Admin'];
const WRITERS = ['Admin', 'Manager'];
/** Everybody the page is for */
export const READERS = ['Admin', 'Manager', 'Viewer'];

export const GET_HANDLERS: Readonly<Record<string, Handler>> = {
    CategoryItemsJson: { roles: WRITERS, run: categoryItemsJson },
    DownloadBackup: { roles: ADMIN, run: downloadBackup },
    LocationItemsJson: { roles: WRITERS, run: locationItemsJson },
    LocationsJson: { roles: READERS, run: locationsJson },
    RestoreAnswer: { roles: ADMIN, run: restoreAnswer },
    TagItemsJson: { roles: WRITERS, run: tagItemsJson },
};

export const POST_HANDLERS: Readonly<Record<string, Handler>> = {
    AddCategory: { roles: WRITERS, run: addCategory },
    AddCondition: { roles: WRITERS, run: addCondition },
    AddNumberTemplate: { roles: WRITERS, run: addNumberTemplate, module: 'numbers' },
    AddTag: { roles: WRITERS, run: addTag },
    AddUser: { roles: ADMIN, run: addUser },
    ChangePassword: { roles: READERS, run: changePassword },
    ClearHttpsCert: { roles: ADMIN, run: clearHttpsCert },
    ClearNtfyToken: { roles: ADMIN, run: clearNtfyToken },
    CreateLocation: { roles: WRITERS, run: createLocation },
    DeleteCategory: { roles: WRITERS, run: deleteCategory },
    DeleteCondition: { roles: WRITERS, run: deleteCondition },
    DeleteLocation: { roles: WRITERS, run: deleteLocation },
    DeleteNumberTemplate: { roles: WRITERS, run: deleteNumberTemplate, module: 'numbers' },
    DeleteTag: { roles: WRITERS, run: deleteTag },
    DeleteUser: { roles: ADMIN, run: deleteUser },
    EditCategory: { roles: WRITERS, run: editCategory },
    EditCondition: { roles: WRITERS, run: editCondition },
    EditNumberTemplate: { roles: WRITERS, run: editNumberTemplate, module: 'numbers' },
    EditTag: { roles: WRITERS, run: editTag },
    EditUser: { roles: ADMIN, run: editUser },
    PutLocation: { roles: WRITERS, run: putLocation },
    RenameLocation: { roles: WRITERS, run: renameLocation },
    RestoreBackup: { roles: ADMIN, run: restoreBackup, body: 'raw' },
    SaveGeneral: { roles: ADMIN, run: saveGeneral },
    SaveHttps: { roles: ADMIN, run: saveHttps, body: 'raw' },
    SaveInternet: { roles: ADMIN, run: saveInternet },
    SaveLetsEncrypt: { roles: ADMIN, run: saveLetsEncrypt },
    SaveModule: { roles: ADMIN, run: saveModule },
    SaveNotifications: { roles: ADMIN, run: saveNotifications },
    SavePublicBaseUrl: { roles: ADMIN, run: savePublicBaseUrl },
    SavePublicViewSetting: { roles: ADMIN, run: savePublicViewSetting },
    SetCheckPlace: { roles: WRITERS, run: setCheckPlace, refusal: 'json' },
    SetItemCategory: { roles: WRITERS, run: setItemCategory, refusal: 'json' },
    SetItemLocation: { roles: WRITERS, run: setItemLocation, refusal: 'json' },
    SetItemTag: { roles: WRITERS, run: setItemTag, refusal: 'json' },
    ToggleModule: { roles: ADMIN, run: toggleModule },
    TogglePublicItem: { roles: ADMIN, run: togglePublicItem, refusal: 'json' },
    ToggleSuspend: { roles: ADMIN, run: toggleSuspend },
};
