// Live test: the MangaFire source against the public mangafire.to API.
// Run: node tools/mangafire/mangafire_live_test.js
const path = require("path");
const crypto = require("crypto");
const { createSource } = require(path.join(__dirname, "..", "..", "sources", "mangafire", "source.js"));

const BASE = "https://mangafire.to";
const UA = "HunterToonTest/1.0";

// The app bridge utf8-decodes and falls back to latin1 for binary bodies:
// every char code is then one original byte.
const decode = (buf) => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch (e) {
    return buf.toString("latin1");
  }
};

const requests = [];
const api = {
  now: () => Date.now(),
  cryptoOp: async (op, dataHex, extra) => {
    if (op !== "hmacSha256") return "";
    return crypto.createHmac("sha256", Buffer.from(extra.key, "hex"))
      .update(Buffer.from(dataHex, "hex")).digest("hex");
  },
  http: async (url, opts) => {
    const headers = (opts && opts.headers) || {};
    requests.push({ url, headers });
    const res = await fetch(url, {
      method: (opts && opts.method) || "GET",
      headers,
    });
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText,
      headers: Object.fromEntries(res.headers),
      body: decode(buf),
    };
  },
};

const src = createSource(api, { base_url: BASE, user_agent: UA });

function assert(ok, message) {
  console.log(ok ? "ok  :" : "FAIL:", message);
  if (!ok) process.exitCode = 1;
}

const BLOCKED = /^(Adult|Boys Love|Ecchi|Girls Love|Hentai|Mature|Smut|Incest|Loli|Shota)$/i;

(async () => {
  assert(src.requiresCloudflare === false, "no Cloudflare challenge needed");

  const home = await src.getHomepageManga({ page: 1 });
  console.log("home:", home.length, home[0] && home[0].title);
  assert(home.length > 0, "homepage loads");
  assert(home.every((m) => /\/title\/[a-z0-9]+-/i.test(m.detailUrl)), "homepage detail urls");
  assert(home.every((m) => /^https:\/\//.test(m.coverUrl)), "homepage covers absolute");

  const search = await src.search({ query: "cataclysm", page: 1 });
  console.log("search:", search.length, search[0] && search[0].title);
  assert(search.length > 0, "search returns results");
  assert(search.some((m) => /cataclysm/i.test(m.title)), "search matches title");

  const emptySearch = await src.search({ query: "   ", page: 1 });
  assert(emptySearch.length === 0, "blank search returns nothing");

  const taxonomy = await src.getGenresAndTypes();
  console.log("genres:", taxonomy.genres.length, "types:", taxonomy.types.join(","));
  assert(taxonomy.genres.length > 0, "filter genres load");
  assert(taxonomy.types.join(",") === "manga,manhwa,manhua", "content types offered");
  assert(!taxonomy.genres.some((g) => BLOCKED.test(g)), "blocked taxonomy is not offered");
  assert(!taxonomy.genres.some((g) => /Yaoi|Yuri|Bara/i.test(g)), "deviant aliases are not offered");

  const filtered = await src.getFilteredManga({ genre: "Action", type: "manhwa", page: 1 });
  console.log("filtered:", filtered.length, filtered[0] && filtered[0].title);
  assert(filtered.length > 0, "genre/type filter returns results");

  const typeManhwa = await src.getFilteredManga({ type: "manhwa", page: 1 });
  const genreManhwa = await src.getFilteredManga({ genre: "manhwa", page: 1 });
  console.log("type=manhwa:", typeManhwa.length, "| genre=manhwa:", genreManhwa.length);
  assert(genreManhwa.length > 0 && genreManhwa.map((m) => m.detailUrl).join() === typeManhwa.map((m) => m.detailUrl).join(),
    "category chip manhwa (passed as genre) matches the manhwa type filter");
  const genreManhua = await src.getFilteredManga({ genre: "Manhua", page: 1 });
  assert(genreManhua.length > 0, "category chip manhua (passed as genre) returns titles");

  const themeFiltered = await src.getFilteredManga({ genre: "Magic", page: 1 });
  console.log("theme filtered:", themeFiltered.length, themeFiltered[0] && themeFiltered[0].title);
  assert(themeFiltered.length > 0, "theme taxonomy resolves");

  const blockedGenre = await src.getFilteredManga({ genre: "Boys Love", page: 1 });
  assert(blockedGenre.length === 0, "blocked genre resolves to nothing");
  const blockedAlias = await src.getFilteredManga({ genre: "Yaoi", page: 1 });
  assert(blockedAlias.length === 0, "blocked alias resolves to nothing");
  const unknownGenre = await src.getFilteredManga({ genre: "Not A Genre", page: 1 });
  assert(unknownGenre.length === 0, "unknown genre resolves to nothing");
  const otherType = await src.getFilteredManga({ type: "other", page: 1 });
  assert(otherType.length === 0, "unsupported type resolves to nothing");

  const details = await src.getMangaDetails({
    url: BASE + "/title/nk72n-cataclysm-hunter-i-have-an-experience-points-system",
  });
  console.log("details:", details.title, "| rating:", details.contentRating,
    "| genres:", details.genres.join(", "), "| chapters:", details.chapters.length,
    "| more:", details.hasMoreChapters);
  assert(details.title.length > 0, "details load");
  assert(details.contentRating === "safe", "only safe titles are served");
  assert(details.genres.includes("Action"), "raw site genres are returned");
  assert(!details.genres.some((g) => BLOCKED.test(g)), "no blocked genre on a served title");
  assert(details.chapters.length > 0, "chapter list loads");
  assert(details.chapters.every((c) => /\/chapter\/[a-z0-9]+$/i.test(c.url)), "chapter urls absolute");

  let blockedDetails = "";
  try {
    await src.getMangaDetails({ url: BASE + "/title/v9zx2-blocked-probe" });
  } catch (e) {
    blockedDetails = String(e && e.message || e);
  }
  console.log("blocked detail:", blockedDetails);
  assert(/^blocked_content:/.test(blockedDetails), "unsafe/blocked detail is refused");

  const more = await src.fetchMoreChapters({ url: details.originalUrl, nextPage: 2 });
  console.log("more chapters:", more.chapters.length, "page", more.lastFetchedPage, "more:", more.hasMoreChapters);
  assert(more && more.lastFetchedPage === 2, "chapter pagination responds");
  assert(more.originalUrl === details.originalUrl, "pagination keeps original url");

  const chapterUrl = details.chapters[0].url;
  const pages = await src.getChapterPages({ url: chapterUrl });
  const content = await src.getChapterContent({ url: chapterUrl });
  console.log("pages:", content.imageUrls.length, "| first:", content.imageUrls[0]);
  assert(pages.length > 0 && pages.join("\n") === content.imageUrls.join("\n"), "chapter pages match content urls");
  assert(content.kind === "image" && content.imageUrls.length > 0, "chapter pages load");
  assert(content.imageAspects && content.imageAspects.length === content.imageUrls.length,
    "per-page aspect ratios load");
  assert(content.imageUrls.every((u) => /^https:\/\//.test(u)), "page urls absolute");

  const pageHeaders = src.getImageHeaders({ url: content.imageUrls[0] });
  const coverHeaders = src.getImageHeaders({ url: details.coverUrl });
  assert(pageHeaders.Referer === BASE + "/", "page images carry site referer");
  assert(coverHeaders.Referer === BASE + "/", "covers carry site referer");
  assert(pageHeaders["User-Agent"] === UA, "image headers use config user agent");
  assert(/^image\//.test(pageHeaders.Accept), "image headers ask for images");

  for (const idx of [0, Math.floor(content.imageUrls.length / 2), content.imageUrls.length - 1]) {
    const u = content.imageUrls[idx];
    const res = await fetch(u, { headers: pageHeaders });
    if (res.body) res.body.cancel();
    console.log("page image", idx, res.status, res.headers.get("content-type"));
    assert(res.status === 200 && /^image\//.test(res.headers.get("content-type") || ""),
      "page image " + idx + " downloads with site referer");
  }
  const noRef = await fetch(content.imageUrls[0]);
  if (noRef.body) noRef.body.cancel();
  console.log("page image no referer:", noRef.status);
  assert(noRef.status === 403, "page CDN requires the site referer");

  const cover = await fetch(details.coverUrl, { headers: coverHeaders });
  if (cover.body) cover.body.cancel();
  console.log("cover:", cover.status, cover.headers.get("content-type"));
  assert(cover.status === 200, "cover downloads");

  assert(src.sanitizeCoverUrl({ url: "/images/x.webp" }) === BASE + "/images/x.webp", "relative cover is absolutized");
  assert(src.sanitizeCoverUrl({ url: "data:image/png;base64,AA" }) === "", "data cover is ignored");

  // Request policy: every API list/search/filter call carries safe-only and
  // the blocked taxonomy exclusions, and no hardcoded UA leaves the source
  // when config.user_agent is empty.
  const apiRequests = requests.filter((r) => r.url.includes("/api/v2/"));
  assert(apiRequests.length > 0, "API requests recorded");
  assert(apiRequests.every((r) => /[?&]vrf=[a-z0-9]{3}\.[0-9a-z]+\.[A-Za-z0-9_-]{16}/.test(r.url)),
    "every API request is signed");
  const listRequests = apiRequests.filter((r) => /\/api\/v2\/titles\?/.test(r.url));
  assert(listRequests.length > 0, "list requests recorded");
  assert(listRequests.every((r) => /content_ratings%5B%5D=safe/.test(r.url)), "list calls request safe rating");
  assert(listRequests.every((r) => (r.url.match(/genres_ex%5B%5D=/g) || []).length === 10),
    "list calls exclude the 10 blocked taxonomy ids");
  assert(listRequests.every((r) => r.headers["User-Agent"] === UA), "requests use config user agent");
  assert(requests.every((r) => r.headers["User-Agent"] === UA),
    "config user agent is available to requests");

  // Pure-JS HMAC/AES fallback path with an empty config.user_agent: no UA is
  // sent by the source and no key/signature bridge is used.
  const pureApi = {
    now: () => Date.now(),
    cryptoOp: async () => "",
    http: async (url, opts) => {
      const headers = (opts && opts.headers) || {};
      requests.push({ url, headers, pure: true });
      const res = await fetch(url, {
        method: (opts && opts.method) || "GET",
        headers,
      });
      const buf = Buffer.from(await res.arrayBuffer());
      return {
        ok: res.ok,
        status: res.status,
        statusText: res.statusText,
        headers: Object.fromEntries(res.headers),
        body: decode(buf),
      };
    },
  };
  const pureSrc = createSource(pureApi, { base_url: BASE, user_agent: "" });
  const pureHome = await pureSrc.getHomepageManga({ page: 1 });
  console.log("pure fallback home:", pureHome.length, pureHome[0] && pureHome[0].title);
  assert(pureHome.length > 0, "pure-JS HMAC + AES-GCM + inflate fallback works");
  const pureReq = requests.filter((r) => r.pure);
  assert(pureReq.length > 0 && pureReq.every((r) => !("User-Agent" in r.headers)),
    "empty config.user_agent omits the User-Agent header");
  const pureImageHeaders = pureSrc.getImageHeaders({ url: content.imageUrls[0] });
  assert(!("User-Agent" in pureImageHeaders), "empty config.user_agent omits image UA");

  console.log(process.exitCode ? "\nRESULT: FAIL" : "\nRESULT: PASS");
})().catch((e) => {
  console.error("THROW:", e.stack || e.message);
  process.exit(1);
});
