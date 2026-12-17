// The sign-in pages besides /Auth/Login (in smoke) and the language switch. /Auth/Setup only redirects once the first
// admin exists; /Auth/ForgotPassword only while email delivery is set up (it is not in a contract run).
export default [
    { name: 'forgot-password', module: 'email', path: '/Auth/ForgotPassword' },
    { name: 'reset-password', path: '/Auth/ResetPassword' },
    { name: 'reset-password-token', path: '/Auth/ResetPassword?token=not-a-real-token' },
    { name: 'setup', path: '/Auth/Setup' },
    // The language cookie is never kept by the harness, so these change nothing for the later cases.
    { name: 'language', path: '/language/de?returnUrl=/Settings', route: '/language/{code}' },
    { name: 'language-unknown', path: '/language/xx?returnUrl=/Inventory', route: '/language/{code}' },
    { name: 'language-foreign-return', path: '/language/en?returnUrl=//example.test/', route: '/language/{code}' },
];
