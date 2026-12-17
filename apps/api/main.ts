import { database } from "../../packages/db/client.js";
import express from "express";
import path from "node:path";
import { createApp } from "./app.js";
import { secret } from "./security.js";

const db = database();
const origin = new URL(process.env.APP_ORIGIN ?? "http://127.0.0.1:4310")
  .origin;
const setupToken = secret();
const app = createApp(db, origin, setupToken);
app.use(express.static("dist/web"));
app.get("/{*path}", (_req, res) =>
  res.sendFile(path.resolve("dist/web/index.html")),
);
const empty = (await db.user.count()) === 0;
const server = app.listen(4310, "127.0.0.1", () => {
  console.log("Dayframe is available at " + origin);
  if (empty)
    console.log(
      "Private owner setup link (use locally): " +
        origin +
        "/setup#" +
        setupToken,
    );
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    server.close(async () => {
      await db.$disconnect();
      process.exit(0);
    });
  });
