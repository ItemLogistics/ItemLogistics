// The intended changes of the front door (#65 step 12): where the Node front answers otherwise than the .NET server,
// from which expected/hosting.json and the header records were made. Used only with APP_FRONT=node. The form of an entry
// is described in lib/hosting-changes.mjs, the rules in hosting.md. A pull request that brings a
// change adds its entry at the end.
export default [
    {
        id: 'no-server-header', issue: 65, step: 12,
        summary: 'The front sends no Server header',
        drops: ['server'],
    },
];
