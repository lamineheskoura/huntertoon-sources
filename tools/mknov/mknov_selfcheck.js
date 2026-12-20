// Offline self-check for mknov source.js: detail RSC donghua payload,
// byte-length T-row chapter extraction, protected-font decode, headers.
const path = require("path");
const { createSource } = require(path.join(__dirname, "..", "..", "sources", "mknov", "source.js"));

function assert(ok, message) {
  console.log(ok ? "ok  :" : "FAIL:", message);
  if (!ok) process.exitCode = 1;
}

function hasHeader(headers, name) {
  return Object.keys(headers || {}).some((k) => k.toLowerCase() === name.toLowerCase());
}

// JS string literal inside self.__next_f.push([1, "..."]) escapes quotes/newlines.
function rscHtml(payload) {
  return '<!doctype html><html><head><title>t</title></head><body><script>self.__next_f.push([1,' + JSON.stringify(payload) + "])</script></body></html>";
}

(async () => {
  // Scrambled probe for font 8: آ->ا أ->د ب->ش ة->ؤ, CJK 星 drops to "",
  // unmapped emoji and "." pass through unchanged.
  const scrambled = "آأب星ة😀.";
  const expectedText = "ادشؤ😀.";
  const byteLen = Buffer.byteLength(scrambled, "utf8");

  const detailPayload =
    '14:[["$","div",null,{"donghua":{"id":1703,"slug":"1703","titleAr":"سيف ثاندر","title":"سيف ثاندر",' +
    '"author":"رضا علاء","translator":"","genres":["فانتازيا","أكشن"],"year":2026,"totalChapters":2,' +
    '"status":"مستمر","description":"سطر أول\nسطر ثان","image":"/uploads/x.webp"}}]]\n' +
    "2b:[\"$\",\"$L2c\",null,{\"episodes\":[]}]\n";
  const detailHtml = rscHtml(detailPayload);

  const chapterPayload =
    "18:null\n" +
    '1e:[["$","title","0",{"children":"الفصل 2 من رواية سيف ثاندر - مالذي حصل | مملكه الروايات"}]]\n' +
    '22:{"chapter":{"id":5870237,"content":"$23"}}\n' +
    "23:T" + byteLen.toString(16) + "," + scrambled + "\n" +
    '24:["$","div",null,{}]\n';
  const chapterHtml =
    '<!doctype html><html><head><title>الفصل 2 من رواية سيف ثاندر - مالذي حصل | مملكه الروايات</title>' +
    '<style>@font-face{font-family:"ArabicProtected-8"}</style></head><body>' +
    '<script>self.__next_f.push([1,' + JSON.stringify(chapterPayload) + "])</script></body></html>";

  const chaptersJson = JSON.stringify({
    volumes: [
      {
        volumeNumber: 1,
        title: "بداية الالم",
        chapters: [
          { id: 5869897, chapterNumber: 1, chapterTitle: "بدايتي" },
          { id: 5870237, chapterNumber: 2, chapterTitle: "مالذي حصل" },
        ],
      },
    ],
  });
  const homeJson = JSON.stringify([
    { id: 1703, slug: "1703", titleAr: "سيف ثاندر", image: "/uploads/x.webp", status: "مستمر", totalChapters: 2 },
    { id: 1703, slug: "1703", titleAr: "مكرر" },
    { id: 1704, slug: "1704", titleAr: "رواية ثانية" },
  ]);

  const calls = [];
  const api = {
    async http(url, opts) {
      calls.push({ url, headers: (opts && opts.headers) || {} });
      if (url.includes("/api/works?limit=30&offset=0")) return { ok: true, status: 200, body: homeJson, headers: {} };
      if (url === "https://www.mknov.com/api/works/1703/chapters") return { ok: true, status: 200, body: chaptersJson, headers: {} };
      if (url === "https://www.mknov.com/novel/1703") return { ok: true, status: 200, body: detailHtml, headers: {} };
      if (url === "https://www.mknov.com/novel/1703/chapter/5870237") return { ok: true, status: 200, body: chapterHtml, headers: {} };
      return { ok: false, status: 404, body: "", headers: {} };
    },
    async cssAttr() { return ""; },
    async cssText() { return ""; },
    async cssAll() { return []; },
    async cssListHtml() { return []; },
  };

  const src = createSource(api, { base_url: "https://www.mknov.com" });

  // 1) Homepage API pagination offset and cards.
  const home = await src.getHomepageManga({ page: 1 });
  assert(home.length === 2, "homepage dedupes cards by detailUrl");
  assert(home[0].title === "سيف ثاندر" && home[0].detailUrl === "https://www.mknov.com/novel/1703", "homepage card title/detailUrl");
  assert(home[0].coverUrl === "https://www.mknov.com/uploads/x.webp", "homepage coverUrl is absolute");
  assert(calls[0].url === "https://www.mknov.com/api/works?limit=30&offset=0", "homepage uses limit/offset API");
  assert(!hasHeader(calls[0].headers, "user-agent"), "homepage request leaves User-Agent to the app fingerprint");

  // 2) Detail parses whole-RSC donghua object with raw newline sanitized.
  const detail = await src.getMangaDetails({ url: "https://www.mknov.com/novel/1703" });
  assert(detail.title === "سيف ثاندر", "detail title parsed from donghua RSC");
  assert(detail.author === "رضا علاء" && detail.year === 2026 && detail.totalChapters === 2, "detail author/year/totalChapters");
  assert(detail.status === "مستمر", "detail status parsed");
  assert(detail.description === "سطر أول سطر ثان", "detail description keeps both lines with control char sanitized to space");
  assert(detail.coverUrl === "https://www.mknov.com/uploads/x.webp", "detail coverUrl is absolute");
  assert(detail.genres.join(",") === "فانتازيا,أكشن", "detail genres parsed");
  assert(detail.chapters.length === 2, "detail chapter list loaded from chapters API");
  assert(detail.chapters[0].number === "2" && detail.chapters[0].title === "مالذي حصل", "chapters sorted desc and titled");
  assert(detail.chapters[0].url === "https://www.mknov.com/novel/1703/chapter/5870237", "chapter url built from work id and chapter id");
  assert(!hasHeader(calls.find((c) => c.url.includes("/api/works/1703/chapters")).headers, "user-agent"), "chapters request leaves User-Agent to the app fingerprint");

  // 3) Chapter content reads exact byte-length T row referenced by "content":"$23"
  //    and decodes it with the page's ArabicProtected font table.
  const ch = await src.getChapterContent({ url: "https://www.mknov.com/novel/1703/chapter/5870237" });
  assert(ch.kind === "text", "chapter kind is text");
  assert(ch.chapterTitle === "الفصل 2 من رواية سيف ثاندر - مالذي حصل", "chapter title trimmed of site suffix");
  assert(ch.textContent === expectedText, "T-row byte length + font decode produce the exact chapter text (got " + JSON.stringify(ch.textContent) + ")");

  // 4) Image headers leave UA to the app identity.
  const img = src.getImageHeaders({ url: "https://www.mknov.com/uploads/x.webp" });
  assert(!hasHeader(img, "user-agent"), "image headers leave User-Agent to the app fingerprint");
  assert(img.Referer === "https://www.mknov.com/", "image headers keep Referer");
})();
