// Live test for the azora (azorafly.com) JS source: runs the REAL source.js
// against the live site with a Node stand-in for the app's JS bridge.
const path = require("path");
const { createSource } = require(path.join(__dirname, "..", "..", "sources", "azora", "source.js"));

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

const src = createSource(api, { base_url: "https://azorafly.com" });

function assert(ok, message) {
  console.log(ok ? "ok  :" : "FAIL:", message);
  if (!ok) process.exitCode = 1;
}

async function imageStatus(url, headers) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(40000) });
  const type = res.headers.get("content-type") || "";
  if (res.body) await res.body.cancel();
  return { status: res.status, type, bytes: Number(res.headers.get("content-length") || 0) };
}

(async () => {
  // --- metadata ---
  assert(src.requiresCloudflare === false, "azora declares requiresCloudflare: false");

  // --- home ---
  const home = await src.getHomepageManga({ page: 1 });
  console.log("home:", home.length, home.slice(0, 3).map((x) => x.title).join(" | "));
  assert(home.length > 0, "homepage returns cards");
  assert(home.every((x) => x.title && x.coverUrl && x.detailUrl), "cards carry title, cover and detail url");
  assert(home.every((x) => /^https:\/\/azorafly\.com\/series\/[^/]+$/.test(x.detailUrl)), "detail urls are /series/<slug>");
  assert(home.every((x) => /^https:\/\//.test(x.coverUrl)), "cover urls are absolute https");
  assert(home.every((x) => x.contentType === "manga" || x.contentType === "novel"), "cards carry a valid content type");

  // --- detail + chapter list (the reported series) ---
  const seriesUrl = "https://azorafly.com/series/a-king-is-born-on-the-road";
  const detail = await src.getMangaDetails({ url: seriesUrl });
  console.log(
    "detail:", detail.title,
    "| type:", detail.contentType,
    "| genres:", detail.genres.length,
    "| chapters:", detail.chapters.length,
    "| first:", detail.chapters[0] && detail.chapters[0].number,
    "| last:", detail.chapters[detail.chapters.length - 1] && detail.chapters[detail.chapters.length - 1].number
  );
  assert(detail.title === "A King Is Born On The Road", "detail title matches");
  assert(detail.contentType === "manga", "detail content type is manga");
  assert(detail.description.length > 0, "detail description is not empty");
  assert(detail.genres.length > 0, "detail genres are listed");
  assert(detail.chapters.length >= 24, "all 24+ chapters are listed");
  assert(Number(detail.chapters[0].number) >= 24, "chapters are newest first");
  assert(detail.chapters[detail.chapters.length - 1].number === "1", "oldest chapter is last");
  assert(detail.chapters.every((c) => c.url.startsWith(seriesUrl + "/chapter-")), "chapter urls point at the reader");
  assert(detail.hasMoreChapters === false, "chapter list is complete in one call");

  const ch18 = detail.chapters.find((c) => c.number === "18");
  const ch24 = detail.chapters.find((c) => c.number === "24");
  assert(!!ch18 && /\/chapter-18$/.test(ch18.url), "chapter 18 is listed with the expected url");
  assert(!!ch18 && ch18.isLocked === false, "chapter 18 is marked unlocked");
  assert(!!ch24 && ch24.isLocked === true, "chapter 24 is marked locked");
  if (!ch18 || !ch24) throw new Error("expected chapters 18/24 to exist before reader checks");

  // --- reader pages + content (chapter 18) ---
  const pages = await src.getChapterPages({ url: ch18.url });
  console.log("chapter 18 pages:", pages.length, "\n  first:", pages[0], "\n  last :", pages[pages.length - 1]);
  assert(pages.length === 13, "chapter 18 exposes 13 pages");
  assert(pages.every((u) => u.startsWith("https://storage.azorafly.com/")), "pages come from the storage host");
  assert(pages.every((u) => /\/page-\d{4}/.test(u)), "pages are page-NNNN files");
  assert(pages[0].includes("page-0001") && pages[pages.length - 1].includes("page-0013"), "pages are in reading order");
  assert(new Set(pages).size === pages.length, "page urls are unique");

  const content = await src.getChapterContent({ url: ch18.url });
  assert(content.kind === "image", "chapter content is image kind");
  assert(Array.isArray(content.imageUrls) && content.imageUrls.length === pages.length, "chapter content wraps the pages");
  assert(content.imageUrls.every((u, i) => u === pages[i]), "chapter content keeps page order");

  const headers = src.getImageHeaders({ url: pages[0] });
  assert(!!headers["User-Agent"] && !!headers["Referer"], "image headers carry a UA and a referer");
  assert(headers.Referer === ch18.url, "image referer is the chapter url");
  const img1 = await imageStatus(pages[0], headers);
  const imgLast = await imageStatus(pages[pages.length - 1], headers);
  console.log("image downloads:", img1, imgLast);
  assert(img1.status === 200 && img1.type.startsWith("image/"), "first page image downloads as an image");
  assert(imgLast.status === 200 && imgLast.type.startsWith("image/"), "last page image downloads as an image");

  // --- locked chapter fails closed ---
  const lockedPages = await src.getChapterPages({ url: ch24.url });
  console.log("locked chapter 24 pages:", lockedPages.length);
  assert(lockedPages.length === 0, "locked chapter exposes no pages");
  const lockedContent = await src.getChapterContent({ url: ch24.url });
  assert(lockedContent.kind !== "image" && !String(lockedContent.textContent || "").trim(), "locked chapter content fails closed");

  // --- novel detail + text chapter ---
  const novelUrl = "https://azorafly.com/series/a-maid-with-a-child1";
  const novel = await src.getMangaDetails({ url: novelUrl });
  console.log("novel:", novel.title, "| type:", novel.contentType, "| chapters:", novel.chapters.length);
  assert(novel.contentType === "novel", "novel detail keeps content type novel");
  assert(novel.chapters.length >= 60, "novel lists all 60+ chapters");
  const freeNovel = novel.chapters.find((c) => c.isLocked === false);
  assert(!!freeNovel, "novel has an unlocked chapter");
  const novelText = await src.getChapterContent({ url: freeNovel.url });
  console.log("novel chapter:", freeNovel.url, "| kind:", novelText.kind, "| title:", novelText.chapterTitle, "| chars:", String(novelText.textContent || "").length);
  assert(novelText.kind === "text", "novel chapter content is text kind");
  assert(String(novelText.textContent || "").trim().length > 100, "novel chapter text is extracted");
  assert((novelText.chapterTitle || "").includes("الفصل"), "novel chapter title carries the chapter number");
  const novelPages = await src.getChapterPages({ url: freeNovel.url });
  assert(novelPages.length === 0, "novel chapter has no image pages");

  // --- request policy ---
  assert(calls.every((c) => /^https:\/\/(azorafly|api\.azorafly)\.com\//.test(c.url)), "requests stay on azorafly hosts");
  assert(calls.filter((c) => c.url.includes("/api/chapter?")).length === 0, "broken /api/chapter endpoint is not called");

  console.log(process.exitCode ? "\nRESULT: FAIL" : "\nRESULT: PASS");
})().catch((e) => {
  console.error("THROW:", e.stack || e.message);
  process.exit(1);
});
