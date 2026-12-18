// Live test for the wfwf (늑대닷컴 / WolfToon) Korean manhwa source: runs the
// REAL source.js against the live site with a Node stand-in for the app's JS
// bridge. The site is EUC-KR, so the mock bridge mirrors the app: when the
// raw bytes are not valid UTF-8 it returns the latin1 byte string the Dart
// bridge hands to the source. The site rotates domains (an old domain answers
// with a tiny "address changed" page); the main run seeds the LIVE domain and a
// final sub-test seeds an OLD domain to prove the source self-heals to it.
const path = require("path");
const { createSource } = require(path.join(__dirname, "..", "..", "sources", "wfwf", "source.js"));

const calls = [];
let lastAt = 0;
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const api = {
  http: async (url, opts) => {
    calls.push({ url, headers: (opts && opts.headers) || {} });
    const wait = 450 - (Date.now() - lastAt);
    if (wait > 0) await delay(wait);
    lastAt = Date.now();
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

const src = createSource(api, { base_url: "https://wfwf562.com" });

function assert(ok, message) {
  console.log(ok ? "ok  :" : "FAIL:", message);
  if (!ok) process.exitCode = 1;
}

const BLOCKED = /(^|\/)(성인|BL|백합|붕탁|TS|여장|게이|레즈|레즈비언|로리|쇼타|근친|NTR|스와핑)(\/|$)/;

function safeCards(cards, label) {
  const bad = cards.filter((c) => BLOCKED.test(c.title) || /\/cl\?/.test(c.detailUrl));
  assert(bad.length === 0, label + " contains no /cl (만화책) or blocked titles");
  return cards;
}

(async () => {
  // --- home (ongoing general list) ---
  const home = safeCards(await src.getHomepageManga({ page: 1 }), "home");
  console.log("home:", home.length, home.slice(0, 3).map((x) => x.title).join(" | "));
  assert(home.length > 0, "homepage returns webtoon cards");
  assert(home.every((x) => x.title && x.coverUrl && x.detailUrl), "cards carry title, cover and detail url");
  assert(home.every((x) => /^https:\/\/wfwf562\.com\/list\?toon=\d+$/.test(x.detailUrl)), "detail urls use /list?toon=");
  assert(home.every((x) => x.title.indexOf("\uFFFD") === -1), "EUC-KR titles have no replacement characters");
  assert(home.filter((x) => /[\uAC00-\uD7A3]/.test(x.title)).length >= 30, "EUC-KR titles decode to Korean (no mojibake)");
  assert(home.every((x) => x.contentType === "manga"), "cards use manga content type");

  const home2 = await src.getHomepageManga({ page: 2 });
  console.log("home page 2:", home2.length);
  assert(home2.length > 0, "catalog paginates");
  assert(home2[0].detailUrl !== home[0].detailUrl, "page 2 is not a repeat of page 1");
  const farHome = await src.getHomepageManga({ page: 999 });
  console.log("home page 999:", farHome.length);
  assert(farHome.length === 0, "out-of-range catalog page returns empty (no duplicate scroll)");

  // --- search (EUC-KR query encoding) ---
  const search = await src.search({ query: "사신", page: 1 });
  safeCards(search, "search 사신");
  console.log("search 사신:", search.length, search.slice(0, 3).map((x) => x.title).join(" | "));
  assert(search.length > 0, "Korean search returns results");
  assert(search.some((x) => x.title === "사신소년"), "Korean query is EUC-KR encoded and finds 사신소년");
  assert(search.every((x) => /\/list\?toon=\d+$/.test(x.detailUrl)), "search drops the /cl 만화책 section");
  const search2 = await src.search({ query: "귀환", page: 2 });
  console.log("search 귀환 page 2:", search2.length);
  assert(search2.length > 0, "search paginates");
  const searchFar = await src.search({ query: "사신", page: 50 });
  console.log("search 사신 page 50:", searchFar.length);
  assert(searchFar.length === 0, "out-of-range search page returns empty");
  assert((await src.search({ query: "   ", page: 1 })).length === 0, "blank search returns empty");

  // --- taxonomy ---
  const tax = await src.getGenresAndTypes();
  console.log("genres:", tax.genres.join(", "), "| types:", tax.types.join(", "));
  assert(tax.genres.length === 14, "14 safe genres are offered");
  assert(tax.genres.indexOf("성인") === -1 && tax.genres.indexOf("BL") === -1 && tax.genres.indexOf("백합") === -1, "adult/BL/deviant genres are not offered");
  assert(tax.types.length === 2, "ongoing/completed types are offered");

  // --- genre filter ---
  for (const genre of tax.genres) {
    const list = await src.getFilteredManga({ genre: genre, page: 1 });
    safeCards(list, "genre " + genre);
    assert(list.length > 0, "genre " + genre + " returns results");
  }
  const blockedFilter = await src.getFilteredManga({ genre: "성인", page: 1 });
  assert(blockedFilter.length === 0, "blocked genre filter returns empty");
  const blockedFilter2 = await src.getFilteredManga({ genre: "BL", page: 1 });
  assert(blockedFilter2.length === 0, "BL genre filter returns empty");

  // --- completed section ---
  const completed = await src.getFilteredManga({ type: "مكتمل", page: 1 });
  safeCards(completed, "completed");
  assert(completed.length > 0, "completed type returns results");
  assert(completed.some((c) => c.detailUrl !== home[0].detailUrl), "completed list is a different section");
  const completedFar = await src.getFilteredManga({ type: "مكتمل", page: 9999 });
  assert(completedFar.length === 0, "out-of-range completed page returns empty");
  const ongoing = await src.getFilteredManga({ type: "مستمر", genre: "판타지", page: 1 });
  assert(ongoing.length > 0, "genre + ongoing type combination works");
  // The site's /end?t2=1 list leaks titles tagged 성인; the source must drop them.
  const completedLeakTitles = [];
  for (let p = 1; p <= 3; p++) {
    const list = await src.getFilteredManga({ type: "مكتمل", page: p });
    for (const c of list) completedLeakTitles.push(c.title);
  }
  assert(completedLeakTitles.indexOf("역하렘 게임 속으로 떨어진 모양입니다") === -1, "성인-tagged completed title is filtered out");
  assert(completedLeakTitles.indexOf("웰컴 투 언데드파크") === -1, "second 성인-tagged completed title is filtered out");
  assert((await src.search({ query: "음담", page: 1 })).length === 0, "adult search hit only in 만화책 returns empty");

  // --- detail + full chapter list (357 chapters across 4 pages) ---
  let detail = null;
  let detailUrl = null;
  for (const card of search.concat(home)) {
    if (card.title === "사신소년") { detailUrl = card.detailUrl; break; }
  }
  assert(!!detailUrl, "사신소년 found in search/home");
  if (detailUrl) {
    detail = await src.getMangaDetails({ url: detailUrl });
    console.log("detail:", detail.title, "| genres:", detail.genres.join(", "), "| chapters:", detail.chapters.length, "| cover:", detail.coverUrl.slice(0, 60));
    assert(detail.title === "사신소년", "detail title decodes");
    assert(detail.genres.join(",") === "판타지,스릴러", "detail genres decode and are safe");
    assert(detail.description.length > 0, "description decodes");
    assert(detail.coverUrl.indexOf("https://") === 0, "cover url is absolute");
    assert(detail.chapters.length === 357, "all 357 chapters are listed across pages (was 100 on page 1)");
    assert(detail.chapters[0].number === "357" && detail.chapters[detail.chapters.length - 1].number === "1", "chapters sorted newest first, 357 -> 1");
    const nums = new Set(detail.chapters.map((c) => c.number));
    assert(nums.size === detail.chapters.length, "chapter list has no duplicates");
    assert(detail.chapters.every((c) => /^https:\/\/wfwf562\.com\/view\?toon=\d+&num=\d+$/.test(c.url)), "chapter urls point at the reader");
    assert(detail.chapters[0].title.indexOf("최종장") >= 0 && detail.chapters[0].date.length > 0, "chapter title and date decode");
    assert(detail.hasMoreChapters === false, "chapter list is complete in one call");
  }

  // --- unsafe detail guard ---
  for (const [label, url] of [["adult", "https://wfwf562.com/list?toon=77071"], ["BL", "https://wfwf562.com/list?toon=72418"]]) {
    let blocked = false;
    try {
      await src.getMangaDetails({ url });
    } catch (e) {
      blocked = /Blocked content/.test(e.message);
      if (!blocked) console.log("unexpected error:", e.message);
    }
    assert(blocked, label + " detail is rejected by the safety check");
  }
  let rejectedComics = false;
  try {
    await src.getMangaDetails({ url: "https://wfwf562.com/cl?toon=12778" });
  } catch (e) {
    rejectedComics = true;
  }
  assert(rejectedComics, "만화책 (/cl) detail url is rejected");

  // --- reader pages + image download ---
  if (detail) {
    const latest = detail.chapters[0];
    const pages = await src.getChapterPages({ url: latest.url });
    console.log("chapter pages:", pages.length, pages[0], "...", pages[pages.length - 1]);
    assert(pages.length > 0, "reader pages load");
    assert(pages.every((u) => /^https:\/\//.test(u)), "page urls are absolute https");
    assert(pages.every((u, i) => u !== pages[i - 1]), "page urls are unique");
    assert(pages.every((u) => u.indexOf("/assets/") === -1), "sprite/asset images are dropped");

    const content = await src.getChapterContent({ url: latest.url });
    assert(content.kind === "image" && content.imageUrls.length === pages.length, "chapter content wraps the pages");

    const headers = src.getImageHeaders({ url: pages[0] });
    assert(!!headers["User-Agent"] && !!headers["Referer"], "image headers carry a UA and a referer");
    const img = await fetch(pages[0], { headers, signal: AbortSignal.timeout(30000) });
    console.log("first page image:", img.status, img.headers.get("content-type"));
    assert(img.status === 200 && /^image\//.test(img.headers.get("content-type") || ""), "page image downloads");
    if (img.body) await img.body.cancel();

    const cover = await fetch(detail.coverUrl, { headers, signal: AbortSignal.timeout(30000) }).catch((e) => ({ status: 0, headers: { get: () => String(e.message) } }));
    console.log("cover image:", cover.status, cover.headers.get("content-type"));
    assert(cover.status === 200, "cover image downloads with the image headers");
    if (cover.body) await cover.body.cancel();

    const firstPages = await src.getChapterPages({ url: detail.chapters[detail.chapters.length - 1].url });
    console.log("first chapter pages:", firstPages.length);
    assert(firstPages.length > 0, "oldest chapter (1) reader loads");
  }

  // --- request policy checks ---
  const listCalls = calls.filter((c) => /\/ing\?|\/end\?|\/sh\?/.test(c.url));
  assert(listCalls.length > 0, "list/search requests were made");
  assert(listCalls.every((c) => /[?&]t2=1(&|$)/.test(c.url) || /\/sh\?t2=1&/.test(c.url)), "every list/search request is restricted to t2=1 (일반)");
  assert(calls.every((c) => c.url.indexOf("/cm") === -1 && c.url.indexOf("/zzal") === -1 && c.url.indexOf("t2=2") === -1 && c.url.indexOf("t2=3") === -1), "no adult/BL/comics endpoint is ever requested");
  assert(calls.every((c) => (c.headers["Cookie"] || "").indexOf("btn19off=1") >= 0), "every request sends the adult-off cookie");
  assert(calls.every((c) => (c.headers["Referer"] || "") === "https://wfwf562.com/"), "requests carry the site referer");

  // --- domain self-heal: an OLD (moved) domain must recover to the live one ---
  const staleSrc = createSource(api, { base_url: "https://wfwf559.com" });
  const staleHome = await staleSrc.getHomepageManga({ page: 1 });
  console.log("stale-seed home:", staleHome.length);
  assert(staleHome.length > 0, "old-domain seed self-heals and returns cards");
  assert(staleHome.every((x) => /^https:\/\/wfwf562\.com\//.test(x.detailUrl)), "self-healed cards point at the live domain");

  console.log(process.exitCode ? "\nRESULT: FAIL" : "\nRESULT: PASS");
})().catch((e) => {
  console.error("THROW:", e.stack || e.message);
  process.exit(1);
});
