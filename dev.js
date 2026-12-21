// Run it on your own computer without Vercel:  node dev.js   (Node 18 or newer, no packages needed)
// Players: http://<this-computer-ip>:3000/      Host / projector: http://<ip>:3000/#admin
// Data is kept in memory only (or in Upstash Redis if its env vars are set).
"use strict";
const http = require("http"), fs = require("fs"), path = require("path"), os = require("os");
const api = require("./api/index.js");
const PORT = +process.env.PORT || 3000, PUB = path.join(__dirname, "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png",
  ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".json": "application/json" };

http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split("?")[0]);
  if (p.startsWith("/api/")) return api(req, res);
  const file = path.normalize(path.join(PUB, p === "/" ? "index.html" : p));
  if (!file.startsWith(PUB + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.statusCode = 404; return res.end("not found"); }
  const st = fs.statSync(file);
  res.setHeader("Content-Type", TYPES[path.extname(file)] || "application/octet-stream");
  res.setHeader("ETag", `"${st.size}-${st.mtimeMs}"`);   // like Vercel: open pages notice a new version
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(file).pipe(res);
}).listen(PORT, "0.0.0.0", () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === "IPv4" && !i.internal).map(i => i.address);
  for (const ip of ips.length ? ips : ["127.0.0.1"]) console.log(`Players: http://${ip}:${PORT}/    Host: http://${ip}:${PORT}/#admin`);
});
