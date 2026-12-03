import { reportFailedChecks, staticChecks } from './static-checks.mjs';

if ((await reportFailedChecks(['check:staged-size'])) || (await reportFailedChecks(staticChecks))) {
  process.exitCode = 1;
}
