// What hosting-seed.mjs writes for the front door records, beside the rows of seed-contract.mjs.

// Accounts whose names show how the frame writes a name: first and last name, or the login name when both are empty.
// createdAt, as it is stored: the account key in the frame counts its ticks (100 ns).
const T = '2026-01-01 00:00:00';
export const NAME_USERS = [
    { username: 'h-apostrophe', first: "O'NEIL", last: 'mcdonald', createdAt: T },
    { username: 'h-particles', first: 'van der', last: 'berg', createdAt: '2026-01-02 03:04:05.1234567' },
    { username: 'h-sharp-s', first: 'ß', last: 'STRAẞE großmann', createdAt: '2026-01-02 03:04:05.5' },
    { username: 'h-digits', first: '3com', last: '2ND x4y', createdAt: '2026-01-02T03:04:05Z' },
    { username: 'h-two-letters', first: 'DJ', last: 'IJ nj', createdAt: '2026-01-02T03:04:05.123+02:00' },
    { username: 'h-umlauts', first: 'ÄRGER', last: 'élan ØRSTED', createdAt: T },
    { username: 'h-digraph', first: 'ǆungla', last: 'ﬁn ŉa', createdAt: T },
    { username: 'h-joined', first: 'anna-lena', last: 'smith_jones a.b.', createdAt: T },
    { username: 'h-quotes', first: '"x"', last: "l’été d'arc", createdAt: T },
    { username: 'h-turkish', first: 'İpek', last: 'ılgaz IŞIK', createdAt: T },
    { username: 'h-greek', first: 'ΟΔΥΣΣΕΥΣ', last: 'σας', createdAt: T },
    { username: 'h-other-scripts', first: 'иван', last: '李 小龙', createdAt: T },
    { username: 'h-spaces', first: '  max ', last: ' von   x ', createdAt: T },
    { username: 'h-markup', first: '<b>a</b>', last: '&amp; "c"', createdAt: T },
    { username: 'H-Login.name', first: '', last: '', createdAt: T },
    { username: 'h-only-last', first: null, last: 'MÜLLER', createdAt: T },
];

// Numbers of consumables with characters an address escapes
export const ODD_SKUS = ['H/1', 'H%2F1', 'H%1', 'Ä-1', 'H 1', 'H+1'];
