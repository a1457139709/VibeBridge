const childProcess = require('node:child_process');
const { existsSync, rmSync } = require('node:fs');
const { promisify } = require('node:util');

const { execFile } = childProcess;
const chooseProgram = program =>
  program === '/bin/ps' && existsSync(process.env.FAILING_INSPECTION_FILE) ? '/usr/bin/false' : program;
const isOwnerInspection = (program, args) => program === '/bin/ps' && args.includes('-Eww');
childProcess.execFile = (program, ...rest) => execFile(chooseProgram(program), ...rest);
childProcess.execFile[promisify.custom] = (program, args, ...rest) => {
  const resultPromise = promisify(execFile)(chooseProgram(program), args, ...rest);
  if (isOwnerInspection(program, args) && existsSync(process.env.SUSPENDED_INSPECTION_FILE)) {
    rmSync(process.env.SUSPENDED_INSPECTION_FILE);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100);
  }
  return resultPromise;
};
