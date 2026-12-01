// Live test for the Kawaii Manga source: runs the REAL source.js against the
// public API with a Node stand-in for the app's JS bridge (http + cryptoOp +
// aesGcmDecrypt), exactly like the QuickJS runtime the app ships.
//
// The API answers `browser_required` when the request carries a Sec-Fetch-Mode
// header, so the harness talks HTTPS directly (node:https) exactly like the
// app's Cronet/plain transport does for API calls.
const crypto = require("crypto");
const https = require("https");
const path = require("path");
const zlib = require("zlib");
const { createSource } = require(path.join(__dirname, "..", "..", "sources", "kawaii", "source.js"));

function hexToBytes(hex) {
  const out = Buffer.alloc(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

function request(url, method, headers) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method, headers }, (res) => {
      const chunks = [];
      res.on("data", (d) => chunks.push(d));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        let body = raw;
        if ((res.headers["content-encoding"] || "") === "gzip") body = zlib.gunzipSync(raw);
        resolve({
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          headers: res.headers,
          body: body.toString("utf8"),
        });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

const api = {
  http: async (url, opts) => request(url, (opts && opts.method) || "GET", (opts && opts.headers) || {}),
  cryptoOp: async (op, dataHex) => {
    if (op !== "sha256") return "";
    return crypto.createHash("sha256").update(hexToBytes(dataHex)).digest("hex");
  },
  aesGcmDecrypt: async (blob, keyHex) => {
    const parts = String(blob).split(":");
    if (parts.length < 2) return null;
    const iv = hexToBytes(parts[0]);
    const ct = parts.length === 2 ? hexToBytes(parts[1]) : hexToBytes(parts[1]);
    const decipher = crypto.createDecipheriv("aes-256-gcm", hexToBytes(keyHex), iv);
    if (parts.length === 3) decipher.setAuthTag(hexToBytes(parts[2]));
    return JSON.parse(Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8"));
  },
};

const src = createSource(api, { base_url: "https://kawaiimanga.org" });

function assert(ok, message) {
  console.log(ok ? "ok  :" : "FAIL:", message);
  if (!ok) process.exitCode = 1;
}

(async () => {
  const home = await src.getHomepageManga({ page: 1 });
  console.log("home:", home.length, home.slice(0, 3).map((x) => x.title).join(" | "));
  assert(home.length > 0, "homepage returns manga cards");

  const detail = await src.getMangaDetails({ url: "https://kawaiimanga.org/manga/return-of-the-scandal-maker" });
  console.log("detail:", detail.title, "| chapters:", detail.chapters.length);
  assert(detail.title === "Return of the Scandal Maker", "details load");
  assert(detail.chapters.length === 41, "all chapters load");

  const ch41 = detail.chapters.find((c) => c.number === "41");
  const pages = await src.getChapterPages({ url: ch41.url });
  console.log("ch41 pages:", pages.length);
  assert(pages.length === 43, "chapter 41 returns its 43 pages");
  assert(pages.every((u) => u.includes("manga-cdn.kawaii-anime.com")), "pages point at the CDN");
  assert(pages.every((u) => u.includes("md5=") && u.includes("expires=")), "pages are signed");
  assert(new Set(pages.map((u) => u.split("?")[0])).size === pages.length, "no repeated page image");
  assert(!pages.some((u) => u.includes("/_shared/")), "no promo card in the page list");

  const first = await request(pages[0], "GET", { "User-Agent": "Mozilla/5.0" });
  console.log("first image:", first.status, first.headers["content-type"]);
  assert(first.status === 200 && String(first.headers["content-type"]).includes("image/webp"), "first page image downloads");

  const ch1 = detail.chapters.find((c) => c.number === "1");
  const pages1 = await src.getChapterPages({ url: ch1.url });
  console.log("ch1 pages:", pages1.length);
  assert(pages1.length > 0, "chapter 1 returns pages");
  assert(!pages1.some((u) => u.includes("/_shared/")), "chapter 1 promo cards are dropped");

  console.log(process.exitCode ? "\nRESULT: FAIL" : "\nRESULT: PASS");
})().catch((e) => {
  console.error("THROW:", e.stack || e.message);
  process.exit(1);
});
