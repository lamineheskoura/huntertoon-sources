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
const verifyBody = '<!doctype html><html><head><title>التحقق قبل متابعة القراءة</title><script src="https://galaxynovels.com/wp-content/themes/wor-reader/assets/js/reader-puzzle.js"></script></head><body><main><div class="wor-check"><button id="start">تحقّق من أنك إنسان</button></div><dialog id="puzzle"></dialog></main></body></html>';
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

function cookieHeader(headers) {
  const key = Object.keys(headers).find((k) => k.toLowerCase() === "cookie");
  return key ? String(headers[key]) : "";
}

(async () => {
  // 1) Guard 409 Set-Cookie is replayed by the source itself -> chapter 200.
  {
    const { api, calls } = makeApi((url, opts, n) => n === 1
      ? {
          ok: false,
          status: 409,
          body: guardBody,
          headers: {
            "x-wor-decision": "wor_guard_start",
            "set-cookie": "__Host-wor_read=abc.def.ghi; expires=Mon, 21 Dec 2026 19:07:07 GMT; Max-Age=86400; path=/; secure; HttpOnly; SameSite=Lax",
          },
        }
      : { ok: true, status: 200, body: chapterBody, headers: {} });
    const src = createSource(api, { base_url: "https://galaxynovels.com" });
    const content = await src.getChapterContent({ url: chapterUrl });
    assert(calls.length === 2, "guard 409 is retried exactly once");
    assert(!hasHeader(calls[0].headers, "cookie"), "first request carries no cookie");
    assert(cookieHeader(calls[1].headers) === "__Host-wor_read=abc.def.ghi", "retry replays __Host-wor_read captured from Set-Cookie");
    assert(content.kind === "text", "content kind is text");
    assert(content.chapterTitle === "الفصل 80 : كوابيس", "chapter title extracted");
    assert(content.textContent === "الفقرة الأولى من الفصل.\n\nالفقرة الثانية من الفصل.", "both paragraphs extracted");
    assert(!hasHeader(calls[0].headers, "user-agent"), "request leaves User-Agent to the app fingerprint");
    assert(calls[0].headers.Referer === "https://galaxynovels.com/", "Referer is kept");
  }

  // 2) Cronet-joined Set-Cookie (attributes contain commas) keeps every cookie.
  {
    const joined = "__Host-wor_puzzle=puz=1.2.3; expires=Mon, 21 Dec 2026 19:07:07 GMT; path=/; secure; HttpOnly; SameSite=Lax, __Host-wor_read=read.4.5; Max-Age=86400; path=/; secure; HttpOnly; SameSite=Lax";
    const { api, calls } = makeApi((url, opts, n) => n === 1
      ? { ok: false, status: 403, body: verifyBody, headers: { "x-wor-decision": "wor_guard_verify", "set-cookie": joined } }
      : { ok: true, status: 200, body: chapterBody, headers: {} });
    const src = createSource(api, { base_url: "https://galaxynovels.com" });
    const content = await src.getChapterContent({ url: chapterUrl });
    const replay = cookieHeader(calls[1].headers);
    assert(calls.length === 2, "403 guard is retried once with the captured cookies");
    assert(/__Host-wor_puzzle=puz=1\.2\.3/.test(replay), "joined Set-Cookie keeps puzzle cookie with '=' in value");
    assert(/__Host-wor_read=read\.4\.5/.test(replay), "joined Set-Cookie keeps reader cookie");
    assert(content.kind === "text" && content.textContent.includes("الفقرة الأولى"), "chapter parses after cookie replay");
  }

  // 3) 303 -> 409 (rotated cookie) -> 200 uses the newest cookie value.
  {
    const { api, calls } = makeApi((url, opts, n) => {
      if (n === 1) return { ok: false, status: 303, body: "", headers: { location: chapterUrl + "?wor_start=1", "set-cookie": "__Host-wor_read=old.1.1; Max-Age=86400; path=/; secure" } };
      if (n === 2) return { ok: false, status: 409, body: guardBody, headers: { "x-wor-decision": "wor_guard_start", "set-cookie": "__Host-wor_read=new.2.2; Max-Age=86400; path=/; secure" } };
      return { ok: true, status: 200, body: chapterBody, headers: {} };
    });
    const src = createSource(api, { base_url: "https://galaxynovels.com" });
    const content = await src.getChapterContent({ url: chapterUrl });
    assert(calls.length === 3, "303 + 409 chain retries twice");
    assert(cookieHeader(calls[1].headers) === "__Host-wor_read=old.1.1", "303 cookie replayed on second attempt");
    assert(cookieHeader(calls[2].headers) === "__Host-wor_read=new.2.2", "rotated 409 cookie replaces the stale value");
    assert(content.kind === "text", "chapter parses after 303/409 chain");
  }

  // 4) Persistent guard fails loudly with cloudflare_blocked instead of empty pages.
  {
    const { api, calls } = makeApi(() => ({
      ok: false, status: 409, body: guardBody,
      headers: { "x-wor-decision": "wor_guard_start", "set-cookie": "__Host-wor_read=x.y.z; Max-Age=86400; path=/; secure" },
    }));
    const src = createSource(api, { base_url: "https://galaxynovels.com" });
    let err = "";
    try { await src.getChapterContent({ url: chapterUrl }); } catch (e) { err = String(e.message || e); }
    assert(calls.length === 3, "persistent 409 stops after two retries");
    assert(/cloudflare_blocked/.test(err), "persistent guard throws cloudflare_blocked");
  }

  // 5) Puzzle verify page served as 200 is rejected as blocked, never parsed as text.
  {
    const { api, calls } = makeApi(() => ({ ok: true, status: 200, body: verifyBody, headers: {} }));
    const src = createSource(api, { base_url: "https://galaxynovels.com" });
    let err = "";
    try { await src.getChapterContent({ url: chapterUrl }); } catch (e) { err = String(e.message || e); }
    assert(calls.length === 1, "200 puzzle page is not retried");
    assert(/cloudflare_blocked/.test(err), "puzzle page with HTTP 200 fails closed");
  }

  // 6) 200 cookie-consent guard page is rejected as blocked.
  {
    const { api } = makeApi(() => ({ ok: true, status: 200, body: guardBody, headers: {} }));
    const src = createSource(api, { base_url: "https://galaxynovels.com" });
    let err = "";
    try { await src.getChapterContent({ url: chapterUrl }); } catch (e) { err = String(e.message || e); }
    assert(/cloudflare_blocked/.test(err), "guard page with HTTP 200 fails closed");
  }

  // 7) Image headers also leave the UA to the app identity.
  {
    const { api } = makeApi(() => ({ ok: true, status: 200, body: "", headers: {} }));
    const src = createSource(api, { base_url: "https://galaxynovels.com" });
    const headers = src.getImageHeaders({ url: "https://galaxynovels.com/cover.jpg" });
    assert(!hasHeader(headers, "user-agent"), "image headers leave User-Agent to the app fingerprint");
    assert(headers.Referer === "https://galaxynovels.com/", "image headers keep the Referer");
  }
})();
