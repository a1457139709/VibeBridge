const childProcess = require('node:child_process');
const { existsSync } = require('node:fs');
const { promisify } = require('node:util');

const { execFile } = childProcess;
const chooseProgram = program =>
  program === '/bin/ps' && existsSync(process.env.FAILING_INSPECTION_FILE) ? '/usr/bin/false' : program;
childProcess.execFile = (program, ...rest) => execFile(chooseProgram(program), ...rest);
childProcess.execFile[promisify.custom] = (program, ...rest) => promisify(execFile)(chooseProgram(program), ...rest);
