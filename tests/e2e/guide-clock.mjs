// guide-clock.mjs: a fixed day for the pictures of the user guide (guide-pictures.sh, #200), so that a picture made again shows the
// same dates. The clock starts at GUIDE_NOW and runs on from there. Loaded into the app with NODE_OPTIONS=--import, and
// given to every page of the browser by guide-pictures.mjs.
export function startClockAt(start) {
  const Real = Date, ahead = Real.parse(start) - Real.now(), now = () => Real.now() + ahead;
  globalThis.Date = new Proxy(Real, {
    construct: (_, args, target) => Reflect.construct(Real, args.length ? args : [now()], target),
    apply: () => new Real(now()).toString(),
    get: (_, key) => (key === 'now' ? now : Reflect.get(Real, key)),
  });
}
if (globalThis.process?.env.GUIDE_NOW) startClockAt(process.env.GUIDE_NOW);
