// The intended changes: recorded answers of today's server (expected/) that are known bugs, with the answer the new
// server (#65) gives instead. Only CONTRACT_TARGET=next uses them; the default run compares with expected/ as it is.
// The fields, the patterns and the matchers are described in lib/changes.mjs, the rules in README.md ("Intended
// changes"). An entry is added or changed only in a reviewed pull request that names its issue and, for a change a
// user can see, the decision. Only answers that are decided go in here: a text or a status nobody has decided yet
// stays out, or is at most a 'may' entry that pins only what is decided.
import reports from './changes-reports.mjs';

export default [
    // Step 9: reports (changes-reports.mjs)
    ...reports,
];
