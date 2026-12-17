// Make Homebrew's matching PG18 extension available to the embedded distribution.
import { existsSync } from "node:fs";
import { readlink, symlink, rename, readdir } from "node:fs/promises";
import path from "node:path";
async function linkExtension(source, destination) {
  if ((await readlink(destination).catch(() => null)) === source) return;
  const temporary = destination + ".link-" + process.pid;
  await symlink(source, temporary);
  await rename(temporary, destination);
}
export async function prepareVector() {
  if (process.platform !== "darwin") return;
  const prefix = process.arch === "arm64" ? "/opt/homebrew" : "/usr/local";
  const source = prefix + "/opt/pgvector";
  const native = path.resolve(
    "node_modules/@embedded-postgres/darwin-" + process.arch + "/native",
  );
  if (
    !existsSync(source + "/lib/postgresql@18/vector.dylib") ||
    !existsSync(native)
  )
    return;
  const share = source + "/share/postgresql@18/extension";
  await linkExtension(
    source + "/lib/postgresql@18/vector.dylib",
    native + "/lib/postgresql/vector.dylib",
  );
  for (const name of await readdir(share))
    if (/^vector(?:\.control|--[\d.\-]+\.sql)$/.test(name))
      await linkExtension(
        share + "/" + name,
        native + "/share/postgresql/extension/" + name,
      );
}
