import { reportFailedChecks, staticChecks } from './static-checks.mjs';

if (await reportFailedChecks(staticChecks)) process.exitCode = 1;
