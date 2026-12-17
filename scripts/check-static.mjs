import { runChecksAndReportFailures, staticChecks } from './static-checks.mjs';

if (await runChecksAndReportFailures(staticChecks)) process.exitCode = 1;
