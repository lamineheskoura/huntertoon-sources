// Live test for the MangaDex source: runs the REAL source.js against the live
// API with a Node stand-in for the app's JS bridge (http + now).
//
// The public API (api.mangadex.org) answers from anywhere. It asks for an
// honest, non-browser User-Agent and sub-1 req/200 ms traffic; the wrapper
// below throttles and records every URL so the filters can be checked.
const path = require("path");
const { createSource } = require(path.join(__dirname, "..", "..", "sources", "mangadex", "source.js"));

const calls = [];
let lastAt = 0;
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const api = {
  http: async (url, opts) => {
    calls.push(url);
    const wait = 230 - (Date.now() - lastAt);
    if (wait > 0) await delay(wait);
    lastAt = Date.now();
    const res = await fetch(url, {
      method: (opts && opts.method) || "GET",
      headers: (opts && opts.headers) || {},
      redirect: "follow",
      signal: AbortSignal.timeout(40000),
    });
    const body = await res.text();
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

const src = createSource(api, { base_url: "https://mangadex.org" });

function assert(ok, message) {
  console.log(ok ? "ok  :" : "FAIL:", message);
  if (!ok) process.exitCode = 1;
}

function isListCall(url) {
  return url.indexOf("https://api.mangadex.org/manga?") === 0;
}

(async () => {
  // offline wire check: a 429 must reach the app, a plain 500 degrades to empty
  const limited = createSource({
    http: async () => ({ ok: false, status: 429, headers: { "retry-after": "7" }, body: "" }),
    now: () => Date.now(),
  }, {});
  try {
    await limited.search({ query: "x", page: 1 });
    assert(false, "429 is not swallowed into an empty list");
  } catch (e) {
    assert(/^rate_limited: .*\(HTTP 429, 7s\)$/.test(e.message), "429 is propagated with its wait");
  }
  const broken = createSource({
    http: async () => ({ ok: false, status: 500, headers: {}, body: "" }),
    now: () => Date.now(),
  }, {});
  assert((await broken.getHomepageManga({ page: 1 })).length === 0, "a plain browse error degrades to empty");

  const home = await src.getHomepageManga({ page: 1 });
  console.log("home:", home.length, home.slice(0, 3).map((x) => x.title).join(" | "));
  assert(home.length > 0, "homepage returns manga cards");
  assert(home.every((x) => x.title && x.detailUrl && x.coverUrl), "cards carry title, cover and detail url");
  assert(home.every((x) => x.coverUrl.indexOf("uploads.mangadex.org/covers/") > 0), "covers point at the MangaDex cover host");
  assert(home.every((x) => x.detailUrl.indexOf("mangadex.org/title/") > 0), "detail urls point at MangaDex");

  const home2 = await src.getHomepageManga({ page: 2 });
  console.log("home page 2:", home2.length);
  assert(home2.length > 0, "catalog paginates");
  assert(home2[0].detailUrl !== home[0].detailUrl, "page 2 is not a repeat of page 1");

  const search = await src.search({ query: "solo leveling", page: 1 });
  console.log("search:", search.length, search.slice(0, 3).map((x) => x.title).join(" | "));
  assert(search.length > 0, "search returns results");
  assert(search.every((x) => x.coverUrl && x.detailUrl), "search cards are complete");

  const tax = await src.getGenresAndTypes();
  console.log("genres:", tax.genres.length, tax.genres.slice(0, 8).join(", "), "| types:", tax.types.join(", "));
  assert(tax.genres.length > 10, "genre taxonomy loads");
  assert(tax.genres.indexOf("Action") !== -1, "the taxonomy carries the site's own labels");
  assert(tax.genres.indexOf("Boys' Love") === -1 && tax.genres.indexOf("Girls' Love") === -1, "deviant relationship genres are not offered");
  assert(tax.types.join(",") === "manhwa,manga,manhua", "type taxonomy loads");

  const filtered = await src.getFilteredManga({ genre: "Action", page: 1 });
  console.log("filtered Action:", filtered.length, filtered.slice(0, 3).map((x) => x.title).join(" | "));
  assert(filtered.length > 0, "genre filter returns results");

  for (const type of tax.types) {
    const byType = await src.getFilteredManga({ type: type, page: 1 });
    console.log("filtered type " + type + ":", byType.length);
    assert(byType.length > 0, "type filter " + type + " returns results");
  }

  // find a home title with at least one readable (non-locked) chapter
  let detail = null;
  for (let i = 0; i < Math.min(home.length, 5); i++) {
    const candidate = await src.getMangaDetails({ url: home[i].detailUrl });
    if (candidate.chapters.some((c) => !c.isLocked)) {
      detail = candidate;
      break;
    }
  }
  assert(!!detail, "a home title exposes readable chapters");
  if (!detail) return;

  console.log("detail:", detail.title, "| type:", detail.type, "| status:", detail.status, "| chapters:", detail.chapters.length, "| genres:", detail.genres.join(", "));
  assert(!!detail.title, "details load");
  assert(detail.chapters.length > 0, "chapters load");
  assert(!!detail.description, "description loads");
  assert(!!detail.status, "status loads");
  assert(!!detail.type, "type loads");
  assert(detail.genres.length > 0, "genres load");
  assert(detail.originalUrl.indexOf("mangadex.org/title/") > 0, "details keep a MangaDex url");

  if (detail.hasMoreChapters) {
    const more = await src.fetchMoreChapters({ url: detail.originalUrl, nextPage: 2 });
    console.log("more chapters:", more.chapters.length);
    assert(more.chapters.length > 0, "chapter pagination works");
    assert(more.lastFetchedPage === 2, "chapter pagination reports its page");
  } else {
    console.log("more chapters: (series fits in one page)");
  }

  const readable = detail.chapters.filter((c) => !c.isLocked)[0];
  console.log("readable chapter:", readable.number, readable.url);
  const pages = await src.getChapterPages({ url: readable.url });
  console.log("chapter pages:", pages.length, pages[0]);
  assert(pages.length > 0, "reader pages load");
  assert(pages.every((u) => /^https:\/\//.test(u)), "page urls are absolute https");

  const content = await src.getChapterContent({ url: readable.url });
  assert(content.kind === "image" && content.imageUrls.length === pages.length, "chapter content wraps the pages");

  const headers = src.getImageHeaders({ url: pages[0] });
  assert(!!headers["User-Agent"] && !!headers["Referer"], "image headers carry a UA and a referer");
  assert(headers["User-Agent"].indexOf("Mozilla") !== 0, "image UA is the honest, non-browser one MangaDex asks for");

  const img = await fetch(pages[0], { headers, signal: AbortSignal.timeout(30000) });
  console.log("first page image:", img.status, img.headers.get("content-type"));
  assert(img.status === 200, "page image downloads");
  if (img.body) await img.body.cancel();

  const cover = await fetch(detail.coverUrl, { headers, signal: AbortSignal.timeout(30000) });
  console.log("cover image:", cover.status, cover.headers.get("content-type"));
  assert(cover.status === 200, "cover image downloads");
  if (cover.body) await cover.body.cancel();

  const locked = detail.chapters.filter((c) => c.isLocked);
  console.log("locked (official publisher) chapters:", locked.length);
  assert(detail.chapters.every((c) => !c.isLocked || !!c.url), "locked chapters keep a source url");

  // every browse/search/filter request must carry the same safe/English filter
  const lists = calls.filter(isListCall);
  assert(lists.length > 0, "list requests were made");
  assert(lists.every((u) => u.indexOf("contentRating[]=safe") > 0), "every list request asks for safe titles");
  assert(lists.every((u) => u.indexOf("availableTranslatedLanguage[]=en") > 0), "every list request asks for English chapters");
  assert(lists.every((u) => u.indexOf("hasAvailableChapters=true") > 0), "every list request asks for available chapters");
  const excluded = [
    "5920b825-4181-4a17-beeb-9918b0ff7a30",
    "a3c67850-4684-404e-9b7f-c69850ee5da6",
    "5bd0e105-4481-44ca-b6e7-7544da56b1a3",
    "2d1f5d56-a1e5-4d0d-a961-2193588b08ec",
    "ddefd648-5140-4e5f-ba18-4eca4071d19b",
  ];
  assert(lists.every((u) => excluded.every((id) => u.indexOf("excludedTags[]=" + id) > 0)), "every list request excludes the blocked tags");
  const feeds = calls.filter((u) => u.indexOf("/feed?") > 0);
  assert(feeds.length > 0 && feeds.every((u) => u.indexOf("translatedLanguage[]=en") > 0), "every chapter feed asks for English");

  console.log(process.exitCode ? "\nRESULT: FAIL" : "\nRESULT: PASS");
})().catch((e) => {
  console.error("THROW:", e.stack || e.message);
  process.exit(1);
});
