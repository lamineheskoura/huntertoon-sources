// Contract test: Thunderscans cold-start ordering and adult filter.
//   node tools/en-thunderscans/thunderscans_source_test.js
const path = require("path");

const SRC = path.join(__dirname, "..", "..", "sources", "en-thunderscans", "source.js");
const { createSource } = require(SRC);

function genrePanel() {
  return [
    ["1234", "Adult"], ["57", "Ecchi"], ["192", "Gender Bender"], ["94", "Harem"],
    ["502", "Manhwa Hot"], ["167", "Mature"], ["1142", "Monster girls"],
    ["1159", "Shoujo Ai"], ["1160", "Yuri"], ["29", "Action"],
  ].map(([id, label]) => `<input type="checkbox" id="genre-${id}" name="genre[]" value="${id}"><label for="genre-${id}">${label}</label>`).join("");
}

function card(slug, title) {
  return `<div class="bs"><div class="bsx"><a href="https://en-thunderscans.com/comics/${slug}/" title="${title}">` +
    `<div class="limit"><img src="https://en-thunderscans.com/wp-content/uploads/2026/12/${slug}.webp"></div>` +
    `<div class="bigor"><div class="tt">${title}</div></div></a></div></div>`;
}

const BASE_LISTING = `<form class="filters">${genrePanel()}</form>` +
  card("safe-one", "Safe One") + card("adult-one", "Adult One") + card("safe-two", "Safe Two");
const ADULT_PAGE = card("adult-one", "Adult One") + card("adult-two", "Adult Two");

function makeApi(handler) {
  const calls = [];
  const api = {
    http: async (url, opts) => {
      calls.push({ url, headers: (opts && opts.headers) || {} });
      return handler(url, calls.length - 1);
    },
  };
  return { api, calls };
}

function ok(body) {
  return { ok: true, status: 200, headers: {}, body };
}

function assert(cond, msg) {
  console.log((cond ? "ok  : " : "FAIL:") + " " + msg);
  if (!cond) process.exitCode = 1;
}

async function main() {
  // --- happy path: one browse + nine adult genre pages, main listing first ---
  const hot = makeApi((url) => {
    if (/[?&]page=/.test(url) && /\/comics\/\?/.test(url)) return ok(BASE_LISTING);
    if (/\/comics\/\?type=manhwa&genre\[\]=\d+/.test(url)) return ok(ADULT_PAGE);
    return ok("");
  });
  const src = createSource(hot.api, {
    base_url: "https://en-thunderscans.com",
    headers: { "User-Agent": "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36" },
    user_agent: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
  });
  assert(src.requiresCloudflare === true, "source declares requiresCloudflare truthy");

  const items = await src.getHomepageManga({ page: 1 });
  const urls = hot.calls.map((c) => c.url);
  assert(urls[0] === "https://en-thunderscans.com/comics/?type=manhwa&page=1",
    "main listing is the first (and only cold) CF request");
  assert(urls.length === 10, `cold listing = 1 browse + 9 adult genre pages (got ${urls.length})`);
  assert(!urls.some((u) => u === "https://en-thunderscans.com/comics/?type=manhwa"),
    "no extra genre-map request (panel parsed from the listing HTML)");
  assert(hot.calls.every((c) => /Android 13; Pixel 7/.test(c.headers["User-Agent"] || "")),
    "requests carry the Android Chrome UA from config.user_agent");
  assert(items.length === 2 && items.every((x) => !/adult-/.test(x.detailUrl)),
    "adult slugs filtered, safe cards kept");

  // cached blocklist: page 2 costs one request only
  hot.calls.length = 0;
  const page2 = await src.getHomepageManga({ page: 2 });
  assert(hot.calls.length === 1 && /[?&]page=2/.test(hot.calls[0].url),
    "page 2 reuses cached genre map + blocked slugs (1 request)");
  assert(page2.length === 2, "page 2 still filtered from cache");

  // --- fail closed: an adult-page error propagates and is never cached ---
  let failAdult = true;
  const errApi = makeApi((url) => {
    if (/\/comics\/\?type=manhwa&page=1$/.test(url)) return ok(BASE_LISTING);
    if (/genre\[\]=/.test(url)) {
      return failAdult ? { ok: false, status: 403, headers: {}, body: "" } : ok(ADULT_PAGE);
    }
    return ok("");
  });
  const src2 = createSource(errApi.api, { base_url: "https://en-thunderscans.com" });
  let thrown = null;
  try { await src2.getHomepageManga({ page: 1 }); } catch (e) { thrown = String(e.message || e); }
  assert(/HTTP 403/.test(thrown || ""), "403 on an adult genre page propagates to the caller");
  const failedAdult = errApi.calls.filter((c) => /genre\[\]=/.test(c.url));
  assert(failedAdult.length <= 4, "no retry storm: failed CF scan stops the workers");
  assert(new Set(failedAdult.map((c) => c.url)).size === failedAdult.length,
    "single attempt per URL (internal retry loop removed)");

  failAdult = false;
  errApi.calls.length = 0;
  const recovered = await src2.getHomepageManga({ page: 1 });
  assert(recovered.length === 2, "next call retries the scan and filters adult titles");
  assert(errApi.calls.filter((c) => /genre\[\]=/.test(c.url)).length === 9,
    "failed scan was not cached: all nine adult genres scanned on retry");

  // --- transient 408 propagates without JS-level duplicate request ---
  const netApi = makeApi((url) => {
    if (/\/comics\/\?type=manhwa&page=1$/.test(url)) return ok(BASE_LISTING);
    return { ok: false, status: 408, headers: {}, body: "" };
  });
  const src3 = createSource(netApi.api, { base_url: "https://en-thunderscans.com" });
  const degraded = await src3.getHomepageManga({ page: 1 });
  const netUrls = netApi.calls.map((c) => c.url);
  assert(degraded.length === 0, "non-CF scan error fails closed (empty list, no unfiltered adult cards)");
  assert(netUrls.length === 5 && new Set(netUrls).size === 5,
    `no source-level retry on 408: 1 browse + 4 workers, each URL once (${netUrls.length} calls)`);

  console.log(process.exitCode ? "\nRESULT: FAIL" : "\nRESULT: PASS");
}

main().catch((e) => { console.error("THROW:", e.stack || e.message); process.exit(1); });
