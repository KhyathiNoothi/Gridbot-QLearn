import { spawn } from "node:child_process";

const isWin = process.platform === "win32";
const npmCmd = isWin ? "npm.cmd" : "npm";

const procs = [
  spawn(npmCmd, ["run", "dev:server"], { stdio: "inherit", shell: isWin }),
  spawn(npmCmd, ["run", "dev:client"], { stdio: "inherit", shell: isWin }),
];

function shutdown(code = 0) {
  for (const p of procs) {
    if (!p.killed) {
      p.kill();
    }
  }
  process.exit(code);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

for (const p of procs) {
  p.on("exit", (code) => {
    if (code && code !== 0) {
      shutdown(code);
    }
  });
}
