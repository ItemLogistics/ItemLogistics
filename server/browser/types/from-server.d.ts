// The names on window whose values the server writes. The scripts only read them.

/** The translations of the page's language by their English text, from /i18n/<code>.js; there is none for English. */
declare var I18N: Readonly<Record<string, string>> | undefined;

// The others come from the block "app-config" of the page; app-config.js puts them on window.

/** The time zone all times are shown in, an IANA id; "" is the zone of the visitor's own device. Every page has it. */
declare var APP_TZ: string;
/** Whether the visitor may change items and stock (Admin and Manager); not there without a sign-in and on the Terminal. */
declare var canManage: boolean | undefined;
/** The modules that are on, by their key; not there without a sign-in. */
declare var modules: Readonly<Record<string, boolean>> | undefined;
/** The currency of the cost module, such as "$"; not there without a sign-in and on the Terminal. */
declare var costCurrency: string | undefined;
/** What the additional number of a piece is called (#457); only while its module is on. */
declare var assetNumberName: string | undefined;
/** What the contracts of the clients are called (#461): all of them, such as in the menu, and a single one. Only there while the module is on. */
declare var serviceNames: { readonly all: string; readonly one: string };
