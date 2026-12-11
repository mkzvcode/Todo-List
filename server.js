import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
const assets = {
  "/": ["index.html", "text/html"],
  "/index.html": ["index.html", "text/html"],
  "/app.js": ["app.js", "text/javascript"],
  "/store.js": ["store.js", "text/javascript"],
  "/style.css": ["style.css", "text/css"],
  "/fonts/manrope-cyrillic-500-normal.woff2": [
    "fonts/manrope-cyrillic-500-normal.woff2",
    "font/woff2",
  ],
  "/fonts/manrope-latin-500-normal.woff2": [
    "fonts/manrope-latin-500-normal.woff2",
    "font/woff2",
  ],
};
// Read-only compatibility bridge; new tasks never use this database.
let legacy;
const dbPath = process.env.DATABASE_PATH || "./data/tasks.db";
if (existsSync(dbPath)) {
  try {
    legacy = new DatabaseSync(dbPath, { readOnly: true });
  } catch {
    console.error("Legacy migration unavailable");
  }
}
export const server = createServer((req, res) => {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  };
  try {
    if (req.method !== "GET") {
      res.writeHead(405, headers);
      return res.end();
    }
    const path = new URL(req.url, "http://localhost").pathname;
    if (path === "/api/legacy") {
      let tasks = [];
      const ws = /(?:^|;\s*)vt_session=([a-f0-9]{64})(?:;|$)/.exec(
        req.headers.cookie || "",
      )?.[1];
      if (ws && legacy) {
        try {
          tasks = legacy
            .prepare(
              "SELECT id,title,status FROM tasks WHERE workspace_id=? AND deleted_at IS NULL ORDER BY created_at,id",
            )
            .all(ws)
            .map((t) => ({
              id: t.id,
              text: t.title,
              completed: t.status === "completed",
            }));
        } catch {
          res.writeHead(503, {
            ...headers,
            "Content-Type": "application/json",
          });
          return res.end('{"error":"migration unavailable"}');
        }
      }
      res.writeHead(200, {
        ...headers,
        "Content-Type": "application/json; charset=utf-8",
      });
      return res.end(JSON.stringify({ tasks }));
    }
    if (!Object.hasOwn(assets, path)) {
      res.writeHead(404, headers);
      return res.end("Not found");
    }
    const [file, type] = assets[path];
    res.writeHead(200, {
      ...headers,
      "Content-Type": type + "; charset=utf-8",
    });
    res.end(readFileSync(new URL(file, import.meta.url)));
  } catch {
    if (!res.headersSent) res.writeHead(500, headers);
    res.end("Server error");
  }
});
if (process.env.NODE_ENV !== "test")
  server.listen(Number(process.env.PORT || 3000), "0.0.0.0", () =>
    console.log("To-Do ready"),
  );
