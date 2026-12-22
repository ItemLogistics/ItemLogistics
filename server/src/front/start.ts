// `server.mjs start` (#65 step 12): the server without .NET in front, one process with the public ports. It takes no
// arguments; everything comes from the environment and the database. The order of the start is below; each part stands
// at its place once it is built. Until then the command ends with 2, as a wrong use, and changes nothing.

/** Runs the server until a signal ends the process; it never returns. */
export async function startServer(_env: NodeJS.ProcessEnv): Promise<never> {
    // configuration (config.ts)
    // log file
    // web root, texts, guide and time zones
    // migrate
    // counter report
    // openParts (start-parts.ts), createApp with host and hosting: true, createFront (pipeline.ts)
    // static
    // https
    // acme
    // openListeners (hosting/listen.ts), ready, then parts.begin()
    // tunnel
    process.stderr.write('server.mjs start is not available yet\n');
    process.exit(2);
}
