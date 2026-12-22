// Who the visitor is and whether the route is open to them (#65 step 12, PR 12b-3).
import { closed, type Step } from './pipeline.ts';

/** Checks the sign-in and the roles of the matched route and fills in call.user. Not built yet: no request passes. */
export const checkVisitor: Step = () => closed();
