// Live test: the real mangabz source against https://mangabz.com with both an
// app-like mobile UA (inline newImgs reader) and no UA (desktop reader).
// Run: node tools/mangabz/mangabz_live_test.js
const path = require("path");
const { createSource } = require(path.join(__dirname, "..", "..", "sources", "mangabz", "source.js"));

const BASE = "https://mangabz.com";
const MOBILE_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";

async function fetchBody(url, opts) {
  const res = await fetch(url, {
    method: (opts && opts.method) || "GET",
    headers: (opts && opts.headers) || {},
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
    bytes: buf,
  };
}

let suiteName = "";
function assert(ok, message, extra) {
  console.log((ok ? "ok  : " : "FAIL: ") + `[${suiteName}] ` + message +
    (ok || extra === undefined ? "" : " -> " + extra));
  if (!ok) process.exitCode = 1;
}

async function runSuite(name, userAgent) {
  suiteName = name;
  console.log(`\n=== ${name} ===`);
  const requests = [];
  const api = {
    now: () => Date.now(),
    http: async (url, opts) => {
      requests.push(url);
      const r = await fetchBody(url, opts);
      delete r.bytes;
      return r;
    },
  };
  const config = { base_url: BASE };
  if (userAgent) config.user_agent = userAgent;
  const src = createSource(api, config);
  assert(src.requiresCloudflare === false, "requiresCloudflare false");

  const tax = await src.getGenresAndTypes();
  assert(tax.genres.length === 9 && tax.types.length === 2,
    "taxonomy live", JSON.stringify(tax));

  let t0 = Date.now();
  const home = await src.getHomepageManga({ page: 1 });
  console.log(`  homepage: ${home.length} safe cards in ${Date.now() - t0}ms; sample:`,
    JSON.stringify(home.slice(0, 4).map((h) => h.title)));
  assert(Array.isArray(home) && home.length > 0, "homepage returns safe cards");
  assert(home.every((h) => /^https:\/\/mangabz\.com\/\d+bz\/$/.test(h.detailUrl) &&
    h.title && h.coverUrl.indexOf("https://") === 0 && h.contentType === "manga"),
    "homepage card shape");

  t0 = Date.now();
  const search = await src.search({ query: "鬼滅", page: 1 });
  console.log(`  search 鬼滅: ${search.length} safe cards in ${Date.now() - t0}ms; sample:`,
    JSON.stringify(search.slice(0, 4).map((h) => h.title)));
  assert(search.some((s) => s.detailUrl === BASE + "/73bz/"), "search finds 鬼滅之刃 live");

  t0 = Date.now();
  const filtered = await src.getFilteredManga({ genre: "熱血", page: 1 });
  console.log(`  genre 熱血: ${filtered.length} safe cards in ${Date.now() - t0}ms; sample:`,
    JSON.stringify(filtered.slice(0, 3).map((h) => h.title)));
  assert(Array.isArray(filtered), "genre filter returns array live");
  if (filtered.length) {
    const d = await src.getMangaDetails({ url: filtered[0].detailUrl });
    assert(d.genres.indexOf("熱血") !== -1, "filtered item really carries the genre",
      JSON.stringify(d.genres));
  }

  t0 = Date.now();
  const completed = await src.getFilteredManga({ type: "مكتمل", page: 1 });
  console.log(`  type مكتمل: ${completed.length} safe cards in ${Date.now() - t0}ms; sample:`,
    JSON.stringify(completed.slice(0, 3).map((h) => h.title)));
  assert(Array.isArray(completed), "type filter returns array live");
  assert((await src.getFilteredManga({ genre: "後宮" })).length === 0, "unknown genre returns []");

  // Adult works must not be reachable: direct detail/chapter refusal + list pre-screen.
  for (const [url, label] of [
    [BASE + "/48527bz/", "adult genreless work refused"],
    [BASE + "/47666bz/", "adult genred work refused"],
    [BASE + "/114bz/", "genreless work refused fail-closed"],
  ]) {
    try {
      const d = await src.getMangaDetails({ url });
      assert(false, label, "allowed: " + d.title);
    } catch (e) {
      assert(/^blocked_content: /.test(String((e && e.message) || e)), label,
        String((e && e.message) || e));
    }
  }
  const adultSearch = await src.search({ query: "炮友", page: 1 });
  console.log(`  search 炮友: ${adultSearch.length} result(s)`, JSON.stringify(adultSearch.map((a) => a.detailUrl)));
  assert(adultSearch.every((a) => a.detailUrl !== BASE + "/48527bz/"),
    "adult explicit-title work absent from search");

  t0 = Date.now();
  const details = await src.getMangaDetails({ url: BASE + "/73bz/" });
  console.log(`  details 鬼滅之刃: ${details.chapters.length} chapters in ${Date.now() - t0}ms;` +
    ` first=${JSON.stringify(details.chapters[0] && details.chapters[0].title)}` +
    ` last=${JSON.stringify(details.chapters[details.chapters.length - 1] && details.chapters[details.chapters.length - 1].title)}`);
  assert(details.title === "鬼滅之刃" && !!details.status &&
    details.genres.join(",") === "熱血,冒險" && details.chapters.length > 200,
    "detail 鬼滅之刃 live parsed",
    JSON.stringify({ title: details.title, status: details.status, genres: details.genres }));
  assert(details.hasMoreChapters === false && details.originalUrl === BASE + "/73bz/",
    "detail lazy flag/url");
  assert((await src.fetchMoreChapters({ url: BASE + "/73bz/" })) === null, "fetchMoreChapters null");

  // Reader: 第1話 of 鬼滅之刃 (smaller than the 190-page volumes).
  const firstChapter = details.chapters[details.chapters.length - 1];
  const requestsBeforeReader = requests.length;
  t0 = Date.now();
  const content = await src.getChapterContent({ url: firstChapter.url });
  const elapsed = Date.now() - t0;
  console.log(`  reader ${firstChapter.url}: ${content.imageUrls.length} images in ${elapsed}ms;` +
    ` title=${JSON.stringify(content.chapterTitle)}`);
  assert(content.kind === "image" && content.imageUrls.length > 0 &&
    content.imageUrls.length > 30 && elapsed < 30000,
    "reader live pages", `count=${content.imageUrls.length} elapsed=${elapsed}`);
  assert(/第\s*1\s*話/.test(content.chapterTitle || ""),
    "reader chapter title parsed", content.chapterTitle);
  assert(content.imageUrls.every((u) =>
    /^https:\/\/image\.mangabz\.com\//.test(u) &&
    /\?cid=\d+&key=[0-9a-f]+&(?:uk=|type=1)/.test(u)),
    "reader image URLs signed", content.imageUrls[0]);
  const readerRequests = requests.slice(requestsBeforeReader);
  if (name === "mobile") {
    assert(readerRequests.every((u) => u.indexOf("chapterimage.ashx") === -1),
      "mobile reader used inline newImgs (no chapterimage.ashx)");
  } else {
    assert(readerRequests.some((u) => u.indexOf("chapterimage.ashx") !== -1),
      "desktop reader used chapterimage.ashx");
  }

  const headers = src.getImageHeaders({});
  console.log("  image headers:", JSON.stringify(headers));
  assert(headers.Referer === firstChapter.url &&
    (userAgent ? headers["User-Agent"] === userAgent : !("User-Agent" in headers)),
    "image headers carry chapter referer and configured UA only");
  const img = await fetchBody(content.imageUrls[0], { headers });
  console.log(`  image GET: status=${img.status} type=${img.headers["content-type"]} bytes=${img.bytes.length}`);
  assert(img.status === 200 && /^image\//.test(img.headers["content-type"] || "") &&
    img.bytes.length > 2000, "first reader image downloads live with source headers");
  const lastImg = await fetchBody(content.imageUrls[content.imageUrls.length - 1], { headers });
  assert(lastImg.status === 200 && lastImg.bytes.length > 2000,
    "last reader image downloads live", `status=${lastImg.status} bytes=${lastImg.bytes.length}`);
  assert(new Set(content.imageUrls).size === content.imageUrls.length, "reader image URLs distinct");

  // Chapter of an adult work must be refused even if its chapter page loads.
  try {
    await src.getChapterContent({ url: BASE + "/m511314/" });
    assert(false, "adult chapter refused");
  } catch (e) {
    assert(/^blocked_content: /.test(String((e && e.message) || e)), "adult chapter refused",
      String((e && e.message) || e));
  }
}

(async () => {
  await runSuite("mobile", MOBILE_UA);
  await runSuite("desktop", "");
  console.log(process.exitCode ? "\nRESULT: FAIL" : "\nRESULT: PASS");
})().catch((e) => {
  console.error("CRASH:", e);
  process.exitCode = 1;
});
