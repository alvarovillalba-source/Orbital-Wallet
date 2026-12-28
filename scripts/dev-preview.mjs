import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const viteBin = path.join(projectRoot, "node_modules", "vite", "bin", "vite.js");
const server = spawn(process.execPath, [viteBin, "--host", "127.0.0.1", "--port", "5173", "--strictPort"], {
  cwd: projectRoot,
  env: { ...process.env, ORBITAL_LOCAL_TOTP_BYPASS: "true" },
  stdio: "inherit",
});

let shuttingDown = false;

function stop(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  server.kill("SIGTERM");
  process.exitCode = code;
}

server.on("error", (error) => {
  console.error("No se pudo iniciar el servidor local:", error.message);
  stop(1);
});
server.on("exit", (code) => {
  if (!shuttingDown) process.exitCode = code || 0;
});

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
