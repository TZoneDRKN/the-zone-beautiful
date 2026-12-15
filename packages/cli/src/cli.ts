import { runCli } from "./runner.js";

const exitCode = await runCli(process.argv.slice(2), {
  cwd: process.cwd(),
  stdin: process.stdin,
  stdout(msg) {
    process.stdout.write(msg);
  },
  stderr(msg) {
    process.stderr.write(msg);
  }
});

process.exitCode = exitCode;
