// Offline self-check for galaxy_novels source.js. The live site is Cloudflare
// blocked outside the app/browser, so this pins the guard handshake + headers.
const path = require("path");
const { createSource } = require(path.join(__dirname, "..", "..", "sources", "galaxy_novels", "source.js"));

function assert(ok, message) {
  console.log(ok ? "ok  :" : "FAIL:", message);
  if (!ok) process.exitCode = 1;
}

const chapterUrl = "https://galaxynovels.com/novel/the-epic-of-the-scion-of-fear/chapter-80/%d9%83%d9%88%d8%a7%d8%a8%d9%8a%d8%b3/";
const guardBody = '<!doctype html><html><head><title>متابعة القراءة</title></head><body><main><h1>متابعة القراءة</h1><p role="status">فعّل ملفات تعريف الارتباط لمتابعة القراءة.</p><p><a href="' + chapterUrl + '">إعادة المحاولة</a></p></main></body></html>';
const chapterBody = '<!doctype html><html><head><meta property="og:title" content="الفصل 80 : كوابيس"></head><body><article class="wor-reading-page"><h1>الفصل 80 : كوابيس</h1><div class="wor-reader-text-surface"><p>الفقرة الأولى من الفصل.</p><p>الفقرة الثانية من الفصل.</p></div></article></body></html>';

function makeApi(handler) {
  const calls = [];
  const api = {
    http: async (url, opts) => {
      calls.push({ url, headers: (opts && opts.headers) || {} });
      return handler(url, opts, calls.length);
    },
    cssAll: async (html, sel) => {
      if (sel === "div.wor-reader-text-surface p") {
        const m = String(html).match(/<div[^>]*class="[^"]*wor-reader-text-surface[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
        if (!m) return [];
        return [...m[1].matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((x) => ({
          text: x[1].replace(/<[^>]*>/g, "").trim(),
          html: x[0],
          attrs: {},
        }));
      }
      return [];
    },
    cssText: async (html, sel) => {
      if (sel === "article.wor-reading-page h1") {
        const m = String(html).match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
        return m ? m[1].replace(/<[^>]*>/g, "").trim() : "";
      }
      return "";
    },
    cssAttr: async (html, sel, attr) => {
      if (sel === "meta[property='og:title']") {
        const m = String(html).match(/<meta[^>]*property="og:title"[^>]*content="([^"]*)"/i);
        return m ? m[1] : "";
      }
      return "";
    },
    cssHtml: async (html, sel) => {
      if (sel === "div.wor-reader-text-surface") {
        const m = String(html).match(/<div[^>]*class="[^"]*wor-reader-text-surface[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
        return m ? m[1] : "";
      }
      return "";
    },
  };
  return { api, calls };
}

function hasHeader(headers, name) {
  return Object.keys(headers).some((k) => k.toLowerCase() === name.toLowerCase());
}

(async () => {
  // 1) Guard 409 -> app captures Set-Cookie -> one retry gets the chapter.
  {
    const { api, calls } = makeApi((url, opts, n) => ({
      ok: n > 1,
      status: n > 1 ? 200 : 409,
      body: n > 1 ? chapterBody : guardBody,
      headers: n > 1 ? {} : { "x-wor-decision": "wor_guard_start" },
    }));
    const src = createSource(api, { base_url: "https://galaxynovels.com" });
    const content = await src.getChapterContent({ url: chapterUrl });
    assert(calls.length === 2, "guard 409 is retried exactly once");
    assert(content.kind === "text", "content kind is text");
    assert(content.chapterTitle === "الفصل 80 : كوابيس", "chapter title extracted");
    assert(content.textContent === "الفقرة الأولى من الفصل.\n\nالفقرة الثانية من الفصل.", "both paragraphs extracted");
    assert(!hasHeader(calls[0].headers, "user-agent"), "request leaves User-Agent to the app fingerprint");
    assert(calls[0].headers.Referer === "https://galaxynovels.com/", "Referer is kept");
  }

  // 2) Persistent guard fails loudly instead of returning an empty chapter.
  {
    const { api, calls } = makeApi(() => ({ ok: false, status: 409, body: guardBody, headers: {} }));
    const src = createSource(api, { base_url: "https://galaxynovels.com" });
    let err = "";
    try { await src.getChapterContent({ url: chapterUrl }); } catch (e) { err = String(e.message || e); }
    assert(calls.length === 2, "persistent 409 stops after one retry");
    assert(/HTTP 409/.test(err), "persistent guard throws HTTP 409");
  }

  // 3) A guard page served as 200 is rejected as blocked, never parsed as text.
  {
    const { api } = makeApi(() => ({ ok: true, status: 200, body: guardBody, headers: {} }));
    const src = createSource(api, { base_url: "https://galaxynovels.com" });
    let err = "";
    try { await src.getChapterContent({ url: chapterUrl }); } catch (e) { err = String(e.message || e); }
    assert(/cloudflare_blocked/.test(err), "guard page with HTTP 200 fails closed");
  }

  // 4) Image headers also leave the UA to the app identity.
  {
    const { api } = makeApi(() => ({ ok: true, status: 200, body: "", headers: {} }));
    const src = createSource(api, { base_url: "https://galaxynovels.com" });
    const headers = src.getImageHeaders({ url: "https://galaxynovels.com/cover.jpg" });
    assert(!hasHeader(headers, "user-agent"), "image headers leave User-Agent to the app fingerprint");
    assert(headers.Referer === "https://galaxynovels.com/", "image headers keep the Referer");
  }
})();
