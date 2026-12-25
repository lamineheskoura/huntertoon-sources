// Live test for the vortexscans (Vortex Scans / vortexscans.org) English
// manhwa source: runs the REAL source.js against the live API with a Node
// stand-in for the app's JS bridge.
const path = require("path");
const { createSource } = require(path.join(__dirname, "..", "..", "sources", "vortexscans", "source.js"));

const calls = [];
const api = {
  http: async (url, opts) => {
    calls.push({ url, headers: (opts && opts.headers) || {} });
    const res = await fetch(url, {
      method: (opts && opts.method) || "GET",
      headers: (opts && opts.headers) || {},
      redirect: "follow",
      signal: AbortSignal.timeout(40000),
    });
    const buf = Buffer.from(await res.arrayBuffer());
    let body;
    try {
      body = new TextDecoder("utf-8", { fatal: true }).decode(buf);
    } catch (e) {
      body = buf.toString("latin1");
    }
    return {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText,
      headers: Object.fromEntries(res.headers),
      body,
    };
  },
  now: () => Date.now(),
};

const src = createSource(api, { base_url: "https://vortexscans.org", user_agent: "HunterToonTest/1.0" });

function assert(ok, message) {
  console.log(ok ? "ok  :" : "FAIL:", message);
  if (!ok) process.exitCode = 1;
}

(async () => {
  // --- home ---
  const home = await src.getHomepageManga({ page: 1 });
  console.log("home:", home.length, home.slice(0, 3).map((x) => x.title).join(" | "));
  assert(home.length > 0, "homepage returns cards");
  assert(home.every((x) => x.title && x.coverUrl && x.detailUrl), "cards carry title, cover and detail url");
  assert(home.every((x) => /^https:\/\/vortexscans\.org\/series\/[^/]+$/.test(x.detailUrl)), "detail urls are /series/<slug>");
  assert(home.every((x) => /^https:\/\//.test(x.coverUrl)), "cover urls are absolute https");
  assert(home.every((x) => x.contentType === "manga"), "cards use manga content type");
  assert(new Set(home.map((x) => x.detailUrl)).size === home.length, "homepage has no duplicate cards");

  const home2 = await src.getHomepageManga({ page: 2 });
  console.log("home page 2:", home2.length);
  assert(home2.length > 0, "catalog paginates");
  assert(home2[0].detailUrl !== home[0].detailUrl, "page 2 is not a repeat of page 1");
  const farHome = await src.getHomepageManga({ page: 999 });
  console.log("home page 999:", farHome.length);
  assert(farHome.length === 0, "out-of-range catalog page returns empty (no duplicate scroll)");

  // --- search ---
  const search = await src.search({ query: "solo leveling", page: 1 });
  console.log("search 'solo leveling':", search.length, search.slice(0, 3).map((x) => x.title).join(" | "));
  assert(search.length > 0, "search returns results");
  assert(search.some((x) => x.title === "Solo Leveling"), "search finds Solo Leveling");
  assert(search.every((x) => x.contentType === "manga"), "search returns comic series only");
  const search2 = await src.search({ query: "re", page: 2 });
  console.log("search 're' page 2:", search2.length);
  assert(search2.length > 0, "search paginates");
  assert(search2[0].detailUrl !== search[0].detailUrl, "search page 2 is not a repeat of page 1");
  assert((await src.search({ query: "   ", page: 1 })).length === 0, "blank search returns empty");

  // --- taxonomy ---
  const tax = await src.getGenresAndTypes();
  console.log("genres:", tax.genres.length, tax.genres.slice(0, 8).join(", "), "| types:", tax.types.join(", "));
  assert(tax.genres.length === 54, "the site's 54 genres are offered");
  assert(tax.genres.indexOf("Action") >= 0 && tax.genres.indexOf("Fantasy") >= 0, "main genres are offered");
  assert(tax.types.join(",") === "ONGOING,COMPLETED,HIATUS", "status types are offered");

  // --- genre / status filters ---
  const fantasy = await src.getFilteredManga({ genre: "Fantasy", page: 1 });
  console.log("genre Fantasy:", fantasy.length, fantasy.slice(0, 3).map((x) => x.title).join(" | "));
  assert(fantasy.length > 0, "genre filter returns results");
  const unknownGenre = await src.getFilteredManga({ genre: "Not A Genre", page: 1 });
  assert(unknownGenre.length === 0, "unknown genre filter returns empty");
  const completed = await src.getFilteredManga({ type: "COMPLETED", page: 1 });
  console.log("type COMPLETED:", completed.length, completed.slice(0, 3).map((x) => x.title).join(" | "));
  assert(completed.length > 0, "status filter returns results");
  // The app's category chips send status names as genre.
  const statusAsGenre = await src.getFilteredManga({ genre: "COMPLETED", page: 1 });
  console.log("genre COMPLETED:", statusAsGenre.length);
  assert(statusAsGenre.length > 0, "status name in genre routes to the status filter");
  assert(statusAsGenre.map((x) => x.detailUrl).join() === completed.map((x) => x.detailUrl).join(), "status-as-genre matches type filter");
  assert((await src.getFilteredManga({ genre: "ongoing", page: 1 })).length > 0, "status-as-genre is case-insensitive");
  const badType = await src.getFilteredManga({ type: "NOT-A-STATUS", page: 1 });
  assert(badType.length === 0, "unknown status filter returns empty");
  const combo = await src.getFilteredManga({ genre: "Fantasy", type: "COMPLETED", page: 1 });
  console.log("genre + status:", combo.length);
  assert(combo.length > 0, "genre + status combination works");
  const farFiltered = await src.getFilteredManga({ type: "COMPLETED", page: 999 });
  assert(farFiltered.length === 0, "out-of-range filtered page returns empty");

  // --- detail + full chapter list ---
  const detailUrl = (search.find((x) => x.title === "Solo Leveling") || home[0]).detailUrl;
  const detail = await src.getMangaDetails({ url: detailUrl });
  console.log(
    "detail:", detail.title,
    "| genres:", detail.genres.join(", "),
    "| chapters:", detail.chapters.length,
    "| cover:", detail.coverUrl.slice(0, 70)
  );
  assert(detail.title === "Solo Leveling", "detail title matches");
  assert(detail.description.length > 0, "detail description is not empty");
  assert(detail.genres.length > 0, "detail genres are listed");
  assert(detail.chapters.length === 201, "all 201 chapters are listed in one call");
  assert(detail.chapters[0].number === "200", "chapters come newest first");
  assert(detail.chapters[detail.chapters.length - 1].number === "0", "oldest chapter is last");
  assert(detail.chapters.every((c) => /^https:\/\/vortexscans\.org\/series\/solo-leveling\/chapter-\d+$/.test(c.url)), "chapter urls point at the reader");
  assert(detail.chapters.every((c) => c.title && c.date.length > 0), "chapters carry a title and a date");
  assert(detail.hasMoreChapters === false, "chapter list is complete in one call");
  assert(detail.contentType === "manga", "detail content type is manga");

  // --- reader pages + image download ---
  const latest = detail.chapters[0];
  const pages = await src.getChapterPages({ url: latest.url });
  console.log("chapter pages:", pages.length, pages[0], "...", pages[pages.length - 1]);
  assert(pages.length > 0, "reader pages load");
  assert(pages.every((u) => /^https:\/\//.test(u)), "page urls are absolute https");
  assert(new Set(pages).size === pages.length, "page urls are unique");
  assert(pages.every((u) => u.indexOf("storage.vortexscans.org") > 0), "pages come from the storage host");

  const content = await src.getChapterContent({ url: latest.url });
  assert(content.kind === "image" && content.imageUrls.length === pages.length, "chapter content wraps the pages");

  const headers = src.getImageHeaders({ url: pages[0] });
  assert(headers["User-Agent"] === "HunterToonTest/1.0" && !!headers["Referer"], "image headers use config user_agent and referer");
  const img = await fetch(pages[0], { headers, signal: AbortSignal.timeout(30000) });
  console.log("first page image:", img.status, img.headers.get("content-type"));
  assert(img.status === 200 && /^image\//.test(img.headers.get("content-type") || ""), "page image downloads");
  if (img.body) await img.body.cancel();

  const cover = await fetch(detail.coverUrl, { headers, signal: AbortSignal.timeout(30000) }).catch((e) => ({ status: 0, headers: { get: () => String(e.message) } }));
  console.log("cover image:", cover.status, cover.headers.get("content-type"));
  assert(cover.status === 200, "cover image downloads with the image headers");
  if (cover.body) await cover.body.cancel();

  const oldest = detail.chapters[detail.chapters.length - 1];
  const oldestPages = await src.getChapterPages({ url: oldest.url });
  console.log("oldest chapter pages:", oldestPages.length);
  assert(oldestPages.length > 0, "oldest chapter reader loads");

  // --- locked chapter (paid) ---
  let lockedInfo = null;
  for (const card of home.concat(completed)) {
    const d = await src.getMangaDetails({ url: card.detailUrl });
    const locked = d.chapters.find((c) => c.isLocked);
    if (locked) { lockedInfo = { card, locked }; break; }
  }
  if (lockedInfo) {
    console.log("locked chapter:", lockedInfo.locked.number, "in", lockedInfo.card.title);
    const lockedPages = await src.getChapterPages({ url: lockedInfo.locked.url });
    assert(lockedPages.length === 0, "locked chapter exposes no pages");
  } else {
    console.log("no locked chapter in the sampled series (nothing to assert)");
  }

  // --- request policy ---
  assert(calls.length > 0, "requests were made");
  assert(calls.every((c) => c.url.indexOf("https://api.vortexscans.org/") === 0 || /^https:\/\/vortexscans\.org\/series\/[^/]+\/[^/]+$/.test(c.url)), "requests go to the public API host or the public chapter page");
  assert(calls.every((c) => c.url.indexOf("/api/query") > 0 || c.url.indexOf("/api/post") > 0 || c.url.indexOf("/api/chapters") > 0 || c.url.indexOf("/api/genres") > 0 || /^https:\/\/vortexscans\.org\/series\/[^/]+\/[^/]+$/.test(c.url)), "only known API paths and chapter pages are requested");
  assert(calls.every((c) => c.url.indexOf("/api/chapter?") === -1), "the auth-gated /api/chapter endpoint is not used");
  assert(calls.every((c) => !/[?&]searchTerm=/.test(c.url) || c.url.indexOf("/api/query") > 0), "search hits the query endpoint");
  assert(calls.some((c) => c.url.indexOf("/api/query") > 0 && /seriesType=MANHWA%2CMANGA/.test(c.url)), "lists ask the API for comic series only");

  // --- no fixed user agent (use config.user_agent only when non-empty) ---
  let noUaRequestHeaders = null;
  const noUa = createSource(
    {
      http: async (url, opts) => {
        noUaRequestHeaders = (opts && opts.headers) || {};
        return { ok: true, status: 200, headers: {}, body: JSON.stringify({ posts: [] }) };
      },
    },
    { base_url: "https://vortexscans.org" }
  );
  await noUa.getHomepageManga({ page: 1 });
  assert(!!noUaRequestHeaders && !("User-Agent" in noUaRequestHeaders), "no hardcoded User-Agent is sent without config.user_agent");
  assert(!("User-Agent" in noUa.getImageHeaders({ url: "https://storage.vortexscans.org/x.webp" })), "image headers omit User-Agent without config.user_agent");

  // --- fail closed: a broken origin must not look like an empty source ---
  const brokenApi = {
    http: async (url) => ({ ok: false, status: 429, statusText: "Too Many Requests", headers: {}, body: "" }),
  };
  const broken = createSource(brokenApi, { base_url: "https://vortexscans.org" });
  for (const [label, call] of [
    ["homepage", () => broken.getHomepageManga({ page: 1 })],
    ["search", () => broken.search({ query: "solo", page: 1 })],
    ["filtered", () => broken.getFilteredManga({ type: "COMPLETED", page: 1 })],
  ]) {
    let thrown = false;
    try { await call(); } catch (e) { thrown = /HTTP 429/.test(e.message); }
    assert(thrown, label + " propagates HTTP 429 instead of returning an empty list");
  }
  let taxonomyFailed = false;
  try { await broken.getGenresAndTypes(); } catch (e) { taxonomyFailed = /HTTP 429/.test(e.message); }
  assert(taxonomyFailed, "a failed genres request is not cached as a partial taxonomy");

  const malformedApi = {
    http: async () => ({ ok: true, status: 200, statusText: "OK", headers: {}, body: "{}" }),
  };
  const malformed = createSource(malformedApi, { base_url: "https://vortexscans.org" });
  let schemaFailed = false;
  try { await malformed.getHomepageManga({ page: 1 }); } catch (e) { schemaFailed = /Unexpected/.test(e.message); }
  assert(schemaFailed, "a malformed API payload is reported, not shown as an empty catalogue");

  console.log(process.exitCode ? "\nRESULT: FAIL" : "\nRESULT: PASS");
})().catch((e) => {
  console.error("THROW:", e.stack || e.message);
  process.exit(1);
});
