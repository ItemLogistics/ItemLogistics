// The token of the unsafe requests, as SessionCsrf.cs checks it (#65 step 12, PR 12b-3).
import { closed, type Step } from './pipeline.ts';

/** Checks the token of a request that needs one, after checkVisitor. Not built yet: no request passes. */
export const checkToken: Step = () => closed();
