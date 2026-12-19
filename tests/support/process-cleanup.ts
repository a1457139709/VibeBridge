import { findErrorCode } from '../../app/packages/kit/caught-error';

export function killUnlessExited(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL');
  } catch (error) {
    if (findErrorCode(error) !== 'ESRCH') throw error;
  }
}
