import { prepareVector } from "./embedded-vector.mjs";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";

process.umask(0o077);
if (existsSync(".env")) process.loadEnvFile(".env");
process.env.APP_ORIGIN = "http://127.0.0.1:5173";
let cluster;
const children = new Set();
function run(command, args) {
  const child = spawn(path.resolve("node_modules/.bin", command), args, {
    stdio: "inherit",
    env: process.env,
  });
  children.add(child);
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      children.delete(child);
      if (code === 0 || signal === "SIGTERM") resolve();
      else reject(new Error(command + " exited with code " + code));
    });
  });
}
let stopping = false;
async function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  if (cluster) await cluster.stop();
  process.exit(code);
}
process.on("SIGTERM", () => stop(0));
process.on("SIGINT", () => stop(0));
try {
  if (!process.env.DATABASE_URL) {
    await prepareVector();
    const dir = path.resolve(".local");
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const creds = path.join(dir, "db-password");
    if (!existsSync(creds))
      await writeFile(creds, randomBytes(32).toString("hex"), {
        flag: "wx",
        mode: 0o600,
      });
    const password = await readFile(creds, "utf8");
    const dataDir = path.join(dir, "postgres");
    cluster = new EmbeddedPostgres({
      databaseDir: dataDir,
      user: "dayframe",
      password,
      port: 54389,
      authMethod: "scram-sha-256",
      postgresFlags: ["-h", "127.0.0.1", "-k", dir],
      onLog: (msg) => {
        if (/FATAL|PANIC/.test(msg)) console.error(msg);
      },
    });
    if (!existsSync(path.join(dataDir, "PG_VERSION")))
      await cluster.initialise();
    await cluster.start();
    process.env.DATABASE_URL =
      "postgresql://dayframe:" + password + "@127.0.0.1:54389/postgres";
  }
  await run("prisma", ["generate"]);
  await run("prisma", ["migrate", "deploy"]);
  await Promise.race([run("tsx", ["apps/api/main.ts"]), run("vite", [])]);
  await stop(0);
} catch (err) {
  console.error(
    err?.message ??
      "Local database could not start. Check the data directory and ports.",
  );
  await stop(1);
}
