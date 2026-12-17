import { runChecksAndReportFailures, staticChecks } from './static-checks.mjs';

if ((await runChecksAndReportFailures(['check:staged-size'])) || (await runChecksAndReportFailures(staticChecks))) {
  process.exitCode = 1;
}
