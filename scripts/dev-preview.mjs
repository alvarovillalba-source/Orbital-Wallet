import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const viteBin = path.join(projectRoot, "node_modules", "vite", "bin", "vite.js");
const localEnvironment = { ...process.env, ORBITAL_LOCAL_TOTP_BYPASS: "true" };
const builder = spawn(process.execPath, [viteBin, "build", "--watch"], {
  cwd: projectRoot,
  env: localEnvironment,
  stdio: ["inherit", "pipe", "inherit"],
});

let preview;
let buildOutput = "";
let shuttingDown = false;
let buildNumber = 0;

async function publishBuildAndStartPreview() {
  try {
    const dist = path.join(projectRoot, "dist");
    const indexPath = path.join(dist, "index.html");
    const versionPath = path.join(dist, "dev-build-version.json");
    const reloadClient = `<script>(()=>{let version="";const check=async()=>{try{const response=await fetch("/dev-build-version.json?time="+Date.now(),{cache:"no-store"});if(!response.ok)return;const result=await response.json();if(version&&result.version!==version){location.reload();return}version=result.version}catch{}};check();setInterval(check,1200)})()</script>`;
    const html = await readFile(indexPath, "utf8");
    await writeFile(indexPath, html.replace("</body>", `${reloadClient}</body>`));
    await writeFile(versionPath, JSON.stringify({ version: `${Date.now()}-${++buildNumber}` }));
  } catch (error) {
    console.error("No se pudo preparar la recarga automática:", error.message);
    stop(1);
    return;
  }

  if (!preview) {
    preview = spawn(process.execPath, [viteBin, "preview", "--host", "127.0.0.1", "--port", "5173", "--strictPort"], {
      cwd: projectRoot,
      env: localEnvironment,
      stdio: "inherit",
    });
    preview.on("error", (error) => {
      console.error("No se pudo iniciar la vista previa:", error.message);
      stop(1);
    });
    preview.on("exit", (code) => {
      if (!shuttingDown) stop(code || 0);
    });
  }
}

function stop(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  preview?.kill("SIGTERM");
  builder.kill("SIGTERM");
  process.exitCode = code;
}

builder.stdout.on("data", (chunk) => {
  const output = chunk.toString();
  process.stdout.write(output);
  buildOutput += output;
  const lines = buildOutput.split(/\r?\n/);
  buildOutput = lines.pop() || "";
  for (const line of lines) {
    if (/built in\s+[\d.]+\s*(?:ms|s)/i.test(line)) {
      void publishBuildAndStartPreview();
    }
  }
});

builder.on("error", (error) => {
  console.error("No se pudo iniciar la compilación automática:", error.message);
  stop(1);
});
builder.on("exit", (code) => {
  if (!shuttingDown) stop(code || 0);
});

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
