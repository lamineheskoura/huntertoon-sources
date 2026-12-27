// MangaFire (mangafire.to) - English manga / manhwa / manhua source.
//
// The site drives its catalogue through /api/v2. Every request is signed with
// a short-lived vrf token (HMAC-SHA256 over "<ts>\n<path?query>") and success
// answers come back AES-256-GCM encrypted (x-enc: 1) as raw DEFLATE JSON.
// Both raw keys and the per-build vrf token prefix are captured at runtime
// from the live homepage's polyfill bundle (crypto.subtle.importKey shim plus
// the bundle's own signing export) and cached per isolate; no key, cookie or
// user agent is hardcoded here.
//
// Safe-only source: every list/search/filter asks the API for safe titles and
// excludes the adult/deviant taxonomy server-side. List rows are re-checked
// and details + chapters + reader re-check the work's rating, genres, themes,
// demographics and tags before anything is returned (fail closed).
//
// config.user_agent flows into request headers when the app provides one and
// is omitted when empty; the browser shim below only exists to evaluate the
// site bundle locally and is never sent on the wire.
function createSource(api, config) {
  var baseUrl = ((config && config.base_url) || "https://mangafire.to").replace(/\/+$/, "");
  var userAgent = (config && config.user_agent) || "";
  function withUserAgent(headers) {
    if (userAgent) headers["User-Agent"] = userAgent;
    return headers;
  }

  var G = typeof globalThis !== "undefined" ? globalThis : this;
  if (!G.__mangafireState) {
    G.__mangafireState = { keys: null, keyInit: null, options: null, optionsInit: null, safeTitles: {} };
  }
  var state = G.__mangafireState;
  if (!state.safeTitles) state.safeTitles = {};

  var PAGE_SIZE = 28;
  var CHAPTER_PAGE_SIZE = 100;
  var TYPES = ["manga", "manhwa", "manhua"];
  // Taxonomy ids excluded from every list/search/filter call:
  // genres: Adult, Boys Love, Ecchi, Girls Love, Hentai, Mature, Smut;
  // themes: Incest, Loli, Shota. genres_ex[] is honoured across both.
  var BLOCKED_IDS = [268929, 4, 7, 9, 268930, 268931, 268932, 268943, 268944, 268960];
  var BLOCKED_ID_SET = {};
  for (var bi = 0; bi < BLOCKED_IDS.length; bi++) BLOCKED_ID_SET[BLOCKED_IDS[bi]] = true;
  var BLOCKED_NAMES = {
    adult: true, boyslove: true, ecchi: true, girlslove: true, hentai: true,
    mature: true, smut: true, incest: true, loli: true, shota: true,
    yaoi: true, yuri: true, shounenai: true, shoujoai: true, bara: true
  };

  // Host engine references captured before the site bundle is evaluated so a
  // bundle-side patch can never leak into the source's own helpers.
  var HostObject = Object;
  var HostArrayBuffer = ArrayBuffer;
  var HostUint8Array = Uint8Array;
  var HostPromise = Promise;
  var HostSyntaxError = SyntaxError;

  function normName(value) {
    return String(value == null ? "" : value).toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function isBlockedRow(row) {
    if (!row) return false;
    if (BLOCKED_ID_SET[Number(row.id)]) return true;
    return !!BLOCKED_NAMES[normName(row.name)];
  }

  var NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", "#39": "'" };

  function codePointText(cp) {
    if (!isFinite(cp) || cp <= 0 || cp > 0x10ffff) return "";
    if (cp > 0xffff) {
      var v = cp - 0x10000;
      return String.fromCharCode(0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff));
    }
    return String.fromCharCode(cp);
  }

  function decodeEntities(value) {
    return String(value == null ? "" : value)
      .replace(/&#x([0-9a-fA-F]+);/g, function (m, hex) { return codePointText(parseInt(hex, 16)); })
      .replace(/&#(\d+);/g, function (m, dec) { return codePointText(parseInt(dec, 10)); })
      .replace(/&([a-zA-Z]+);/g, function (m, name) {
        var lower = name.toLowerCase();
        return NAMED_ENTITIES[lower] === undefined ? m : NAMED_ENTITIES[lower];
      });
  }

  function clean(value) {
    return decodeEntities(String(value == null ? "" : value).replace(/<[^>]*>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
  }

  function synopsisHtml(value) {
    var text = String(value == null ? "" : value)
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<br\s*\/?\s*>/gi, "\n")
      .replace(/<\/(p|div|h[1-6]|li)>/gi, "\n")
      .replace(/<[^>]*>/g, "");
    return decodeEntities(text)
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n[ \t]+/g, "\n")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function absolute(url) {
    var value = String(url == null ? "" : url).trim();
    if (!value) return "";
    if (value.indexOf("//") === 0) return "https:" + value;
    if (value.indexOf("http://") === 0) return "https://" + value.substring(7);
    if (value.indexOf("https://") === 0) return value;
    if (value.charAt(0) === "/") return baseUrl + value;
    return baseUrl + "/" + value;
  }

  function header(res, name) {
    var headers = (res && res.headers) || {};
    var direct = headers[name];
    if (direct != null && direct !== "") return String(direct);
    for (var key in headers) {
      if (key.toLowerCase() === name.toLowerCase()) return String(headers[key]);
    }
    return "";
  }

  function nowMs() {
    return typeof api.now === "function" ? Number(api.now()) : Date.now();
  }

  async function httpGet(url, headers) {
    if (api.http) {
      var res = await api.http(url, { method: "GET", headers: headers });
      if (!res || res.status === 0) throw new Error("network error for " + url);
      return res;
    }
    var body = await api.fetchText(url, headers);
    return { ok: true, status: 200, statusText: "", body: body, headers: {} };
  }

  function apiHeaders(referer) {
    return withUserAgent({
      "Accept": "application/json, text/plain, */*",
      "Accept-Language": "en-US,en;q=0.9",
      "Referer": referer || (baseUrl + "/"),
      "Origin": baseUrl
    });
  }

  function retryAfterSeconds(res) {
    var value = header(res, "retry-after");
    if (value) {
      var secs = Number(value);
      if (isFinite(secs) && secs > 0) return Math.ceil(secs);
      var when = Date.parse(value);
      if (isFinite(when)) {
        var wait = Math.ceil((when - nowMs()) / 1000);
        if (wait > 0) return wait;
      }
    }
    var reset = header(res, "x-ratelimit-retry-after");
    if (reset) {
      var epoch = Number(reset);
      if (isFinite(epoch) && epoch > 0) {
        if (epoch > 1e12) epoch = epoch / 1000;
        var wait2 = Math.ceil(epoch - nowMs() / 1000);
        if (wait2 > 0) return wait2;
      }
    }
    return 0;
  }

  function responseError(res, url) {
    var status = (res && res.status) || 0;
    if (status === 429) {
      var wait = retryAfterSeconds(res);
      throw new Error("rate_limited: " + url + " (HTTP 429" + (wait > 0 ? ", " + wait + "s" : "") + ")");
    }
    var body = String((res && res.body) || "");
    if (status === 403) {
      if (/just a moment|attention required|cf-chl|turnstile|cf-challenge/i.test(body)) {
        throw new Error("cloudflare_blocked: " + url);
      }
      throw new Error("waf_block: " + url);
    }
    throw new Error("HTTP " + status + " for " + url);
  }

  function checkResponse(res, url) {
    if (!res) throw new Error("network error for " + url);
    if (res.status === 0) throw new Error("network error for " + url);
    if (!res.ok) responseError(res, url);
    return res;
  }

  function addTaxonomyFilter(parts, row) {
    var id = encodeURIComponent(String(row.id));
    if (row.kind === "theme") parts.push("theme_ids%5B%5D=" + id);
    else if (row.kind === "demographic") parts.push("demographics%5B%5D=" + id);
    else parts.push("genres_in%5B%5D=" + id);
  }

  function listPath(page, options) {
    var o = options || {};
    var parts = ["content_ratings%5B%5D=safe"];
    for (var i = 0; i < BLOCKED_IDS.length; i++) parts.push("genres_ex%5B%5D=" + BLOCKED_IDS[i]);
    if (o.keyword) parts.push("keyword=" + encodeURIComponent(o.keyword));
    if (o.type) parts.push("types%5B%5D=" + encodeURIComponent(o.type));
    if (o.taxonomy) addTaxonomyFilter(parts, o.taxonomy);
    parts.push("order%5B" + o.order + "%5D=" + (o.dir || "desc"));
    parts.push("page=" + page);
    parts.push("limit=" + PAGE_SIZE);
    parts.push("with_total=1");
    return "/api/v2/titles?" + parts.join("&");
  }

  function listItems(payload) {
    var rows = (payload && payload.data) || [];
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var item = rows[i];
      if (!item || item.content_rating !== "safe") continue;
      var title = clean(item.title);
      if (!title) continue;
      var poster = item.poster || {};
      out.push({
        title: title,
        coverUrl: absolute(poster.large || poster.medium || poster.small || ""),
        detailUrl: absolute(item.url || ("/title/" + item.id)),
        contentType: "manga"
      });
    }
    return out;
  }

  function browseFailed(e) {
    var message = String((e && e.message) || e);
    if (/^(rate_limited:|HTTP 403|waf_block|cloudflare_blocked)/.test(message)) throw e;
    return [];
  }

  function titleIdFromUrl(url) {
    var value = String(url || "");
    var match = value.match(/\/title\/([a-z0-9]+)(?:[-/?#]|$)/i);
    if (match) return match[1];
    match = value.match(/\/titles\/([a-z0-9]+)(?:[-/?#]|$)/i);
    return match ? match[1] : "";
  }

  function chapterIdFromUrl(url) {
    var match = String(url || "").match(/\/chapter\/([a-z0-9]+)(?:[-/?#]|$)/i);
    return match ? match[1] : "";
  }

  function titleBase(url) {
    var value = absolute(url);
    var match = value.match(/^(https?:\/\/[^/]+\/title\/[a-z0-9]+(?:-[^/?#]*)?)/i);
    if (match) return match[1];
    return value.split(/[?#]/)[0].replace(/\/+$/, "");
  }

  function taxonomyNames(detail) {
    var out = [];
    var seen = {};
    var groups = [detail.genres, detail.themes, detail.demographics, detail.formats];
    for (var g = 0; g < groups.length; g++) {
      var rows = groups[g] || [];
      for (var i = 0; i < rows.length; i++) {
        var name = clean(rows[i] && rows[i].name);
        var key = name.toLowerCase();
        if (name && !seen[key]) {
          seen[key] = true;
          out.push(name);
        }
      }
    }
    return out;
  }

  function assertSafeTitle(detail, url) {
    if (!detail) throw new Error("mangafire: title not found: " + url);
    // Unknown or missing rating is not safe: fail closed.
    if (detail.content_rating !== "safe") throw new Error("blocked_content: " + url);
    var groups = [detail.genres, detail.themes, detail.demographics, detail.formats, detail.tags];
    for (var g = 0; g < groups.length; g++) {
      var rows = groups[g] || [];
      for (var i = 0; i < rows.length; i++) {
        if (isBlockedRow(rows[i])) throw new Error("blocked_content: " + url);
      }
    }
    if (detail.id) state.safeTitles[String(detail.id)] = true;
  }

  function mapChapters(rows, base) {
    var out = [];
    var list = rows || [];
    for (var i = 0; i < list.length; i++) {
      var ch = list[i];
      if (!ch || !ch.id) continue;
      var created = Number(ch.created_at);
      var date = "";
      if (isFinite(created) && created > 0) {
        try { date = new Date(created * 1000).toISOString(); } catch (e) { date = ""; }
      }
      out.push({
        number: ch.number != null ? String(ch.number) : "",
        title: clean(ch.name),
        views: 0,
        url: base + "/chapter/" + encodeURIComponent(String(ch.id)),
        isLocked: false,
        date: date,
        isFiller: false
      });
    }
    return out;
  }

  function imageAspects(items) {
    var aspects = [];
    for (var i = 0; i < items.length; i++) {
      var width = Number(items[i] && items[i].width);
      var height = Number(items[i] && items[i].height);
      var aspect = width / height;
      if (!isFinite(aspect) || aspect <= 0) return null;
      aspects.push(aspect);
    }
    return aspects.length ? aspects : null;
  }

  // ---- hashing / AES-GCM (pure JS, QuickJS-safe) -------------------------

  var __SBOX = [99,124,119,123,242,107,111,197,48,1,103,43,254,215,171,118,202,130,201,125,250,89,71,240,173,212,162,175,156,164,114,192,183,253,147,38,54,63,247,204,52,165,229,241,113,216,49,21,4,199,35,195,24,150,5,154,7,18,128,226,235,39,178,117,9,131,44,26,27,110,90,160,82,59,214,179,41,227,47,132,83,209,0,237,32,252,177,91,106,203,190,57,74,76,88,207,208,239,170,251,67,77,51,133,69,249,2,127,80,60,159,168,81,163,64,143,146,157,56,245,188,182,218,33,16,255,243,210,205,12,19,236,95,151,68,23,196,167,126,61,100,93,25,115,96,129,79,220,34,42,144,136,70,238,184,20,222,94,11,219,224,50,58,10,73,6,36,92,194,211,172,98,145,149,228,121,231,200,55,109,141,213,78,169,108,86,244,234,101,122,174,8,186,120,37,46,28,166,180,198,232,221,116,31,75,189,139,138,112,62,181,102,72,3,246,14,97,53,87,185,134,193,29,158,225,248,152,17,105,217,142,148,155,30,135,233,206,85,40,223,140,161,137,13,191,230,66,104,65,153,45,15,176,84,187,22];

  function __rotr32(x, n) {
    return ((x >>> n) | (x << (32 - n))) >>> 0;
  }

  function sha256Bytes(data) {
    var K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    var H0 = 0x6a09e667, H1 = 0xbb67ae85, H2 = 0x3c6ef372, H3 = 0xa54ff53a;
    var H4 = 0x510e527f, H5 = 0x9b05688c, H6 = 0x1f83d9ab, H7 = 0x5be0cd19;
    var l = data.length;
    var bitLen = l * 8;
    var newLen = (((l + 9 + 63) >> 6) << 6);
    var msg = new Uint8Array(newLen);
    var i;
    for (i = 0; i < l; i++) msg[i] = data[i] & 255;
    msg[l] = 128;
    var hi = Math.floor(bitLen / 4294967296);
    var lo = bitLen >>> 0;
    msg[newLen - 8] = (hi >>> 24) & 255;
    msg[newLen - 7] = (hi >>> 16) & 255;
    msg[newLen - 6] = (hi >>> 8) & 255;
    msg[newLen - 5] = hi & 255;
    msg[newLen - 4] = (lo >>> 24) & 255;
    msg[newLen - 3] = (lo >>> 16) & 255;
    msg[newLen - 2] = (lo >>> 8) & 255;
    msg[newLen - 1] = lo & 255;
    var w = new Uint32Array(64);
    var off, t, tt, k;
    var a, b, c, d, e, f, g, h;
    var S0, S1, ch, maj, t1, t2;
    for (off = 0; off < newLen; off += 64) {
      for (t = 0; t < 16; t++) {
        w[t] = ((msg[off + t * 4] << 24) | (msg[off + t * 4 + 1] << 16) | (msg[off + t * 4 + 2] << 8) | msg[off + t * 4 + 3]) >>> 0;
      }
      for (tt = 16; tt < 64; tt++) {
        S0 = (__rotr32(w[tt - 15], 7) ^ __rotr32(w[tt - 15], 18) ^ (w[tt - 15] >>> 3)) >>> 0;
        S1 = (__rotr32(w[tt - 2], 17) ^ __rotr32(w[tt - 2], 19) ^ (w[tt - 2] >>> 10)) >>> 0;
        w[tt] = (w[tt - 16] + S0 + w[tt - 7] + S1) >>> 0;
      }
      a = H0; b = H1; c = H2; d = H3; e = H4; f = H5; g = H6; h = H7;
      for (k = 0; k < 64; k++) {
        S1 = (__rotr32(e, 6) ^ __rotr32(e, 11) ^ __rotr32(e, 25)) >>> 0;
        ch = ((e & f) ^ ((~e) & g)) >>> 0;
        t1 = (h + S1 + ch + K[k] + w[k]) >>> 0;
        S0 = (__rotr32(a, 2) ^ __rotr32(a, 13) ^ __rotr32(a, 22)) >>> 0;
        maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
        t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H0 = (H0 + a) >>> 0; H1 = (H1 + b) >>> 0; H2 = (H2 + c) >>> 0; H3 = (H3 + d) >>> 0;
      H4 = (H4 + e) >>> 0; H5 = (H5 + f) >>> 0; H6 = (H6 + g) >>> 0; H7 = (H7 + h) >>> 0;
    }
    var out = new Uint8Array(32);
    out[0] = (H0 >>> 24) & 255; out[1] = (H0 >>> 16) & 255; out[2] = (H0 >>> 8) & 255; out[3] = H0 & 255;
    out[4] = (H1 >>> 24) & 255; out[5] = (H1 >>> 16) & 255; out[6] = (H1 >>> 8) & 255; out[7] = H1 & 255;
    out[8] = (H2 >>> 24) & 255; out[9] = (H2 >>> 16) & 255; out[10] = (H2 >>> 8) & 255; out[11] = H2 & 255;
    out[12] = (H3 >>> 24) & 255; out[13] = (H3 >>> 16) & 255; out[14] = (H3 >>> 8) & 255; out[15] = H3 & 255;
    out[16] = (H4 >>> 24) & 255; out[17] = (H4 >>> 16) & 255; out[18] = (H4 >>> 8) & 255; out[19] = H4 & 255;
    out[20] = (H5 >>> 24) & 255; out[21] = (H5 >>> 16) & 255; out[22] = (H5 >>> 8) & 255; out[23] = H5 & 255;
    out[24] = (H6 >>> 24) & 255; out[25] = (H6 >>> 16) & 255; out[26] = (H6 >>> 8) & 255; out[27] = H6 & 255;
    out[28] = (H7 >>> 24) & 255; out[29] = (H7 >>> 16) & 255; out[30] = (H7 >>> 8) & 255; out[31] = H7 & 255;
    return out;
  }

  function utf8Bytes(value) {
    var s = String(value == null ? "" : value);
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var code = s.charCodeAt(i);
      if (code < 0x80) {
        out.push(code);
      } else if (code < 0x800) {
        out.push(0xc0 | (code >> 6), 0x80 | (code & 63));
      } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
        var next = s.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          var cp = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
          out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
          i++;
        } else {
          out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
        }
      } else {
        out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
      }
    }
    return new Uint8Array(out);
  }

  function utf8Decode(bytes) {
    var s = "", i = 0, c, c2, c3, c4, cp;
    while (i < bytes.length) {
      c = bytes[i];
      if (c < 128) {
        s += String.fromCharCode(c);
        i++;
      } else if ((c & 224) === 192) {
        c2 = bytes[i + 1];
        s += String.fromCharCode(((c & 31) << 6) | (c2 & 63));
        i += 2;
      } else if ((c & 240) === 224) {
        c2 = bytes[i + 1]; c3 = bytes[i + 2];
        s += String.fromCharCode(((c & 15) << 12) | ((c2 & 63) << 6) | (c3 & 63));
        i += 3;
      } else {
        c2 = bytes[i + 1]; c3 = bytes[i + 2]; c4 = bytes[i + 3];
        cp = (((c & 7) << 18) | ((c2 & 63) << 12) | ((c3 & 63) << 6) | (c4 & 63)) - 65536;
        s += String.fromCharCode(55296 + (cp >> 10), 56320 + (cp & 1023));
        i += 4;
      }
    }
    return s;
  }

  function bytesToHex(bytes) {
    var hex = "0123456789abcdef";
    var out = "";
    for (var i = 0; i < bytes.length; i++) {
      var b = bytes[i] & 255;
      out += hex.charAt(b >> 4) + hex.charAt(b & 15);
    }
    return out;
  }

  function hexToBytes(hex) {
    var s = String(hex == null ? "" : hex).replace(/\s+/g, "");
    if (s.length % 2 !== 0) throw new Error("bad hex length");
    var out = new Uint8Array(s.length / 2);
    for (var i = 0; i < out.length; i++) {
      var b = parseInt(s.substr(i * 2, 2), 16);
      if (isNaN(b)) throw new Error("bad hex");
      out[i] = b;
    }
    return out;
  }

  function bytesToBase64Url(bytes) {
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    var out = "";
    for (var i = 0; i < bytes.length; i += 3) {
      var a = bytes[i];
      var b = bytes[i + 1];
      var c = bytes[i + 2];
      out += chars.charAt(a >> 2);
      out += chars.charAt(((a & 3) << 4) | ((b || 0) >> 4));
      if (b !== undefined) out += chars.charAt(((b & 15) << 2) | ((c || 0) >> 6));
      if (c !== undefined) out += chars.charAt(c & 63);
    }
    return out;
  }

  function hmacSha256Pure(keyBytes, dataBytes) {
    var block = new Uint8Array(64);
    var key = keyBytes.length > 64 ? sha256Bytes(keyBytes) : keyBytes;
    var i;
    for (i = 0; i < key.length && i < 64; i++) block[i] = key[i];
    var inner = new Uint8Array(64 + dataBytes.length);
    var outer = new Uint8Array(64 + 32);
    for (i = 0; i < 64; i++) {
      inner[i] = block[i] ^ 0x36;
      outer[i] = block[i] ^ 0x5c;
    }
    for (i = 0; i < dataBytes.length; i++) inner[64 + i] = dataBytes[i];
    var digest = sha256Bytes(inner);
    for (i = 0; i < 32; i++) outer[64 + i] = digest[i];
    return sha256Bytes(outer);
  }

  function __xtime(a) { return ((a << 1) ^ ((a & 128) ? 27 : 0)) & 255; }
  function __mul2(a) { return __xtime(a); }
  function __mul3(a) { return (__xtime(a) ^ a) & 255; }

  function __aesKeyExpand256(keyBytes) {
    var w = [];
    var i, k;
    for (i = 0; i < 8; i++) {
      w.push(((keyBytes[i * 4] << 24) | (keyBytes[i * 4 + 1] << 16) | (keyBytes[i * 4 + 2] << 8) | keyBytes[i * 4 + 3]) >>> 0);
    }
    var RCON = [1, 2, 4, 8, 16, 32, 64, 128, 27, 54];
    for (k = 8; k < 60; k++) {
      var temp = w[k - 1];
      if ((k % 8) === 0) {
        temp = (((__SBOX[(temp >>> 16) & 255] << 24) | (__SBOX[(temp >>> 8) & 255] << 16) | (__SBOX[temp & 255] << 8) | __SBOX[(temp >>> 24) & 255]) ^ (RCON[Math.floor(k / 8) - 1] << 24)) >>> 0;
      } else if ((k % 8) === 4) {
        temp = ((__SBOX[(temp >>> 24) & 255] << 24) | (__SBOX[(temp >>> 16) & 255] << 16) | (__SBOX[(temp >>> 8) & 255] << 8) | __SBOX[temp & 255]) >>> 0;
      }
      w.push((w[k - 8] ^ temp) >>> 0);
    }
    return w;
  }

  function __aesEncryptBlock(block16, w) {
    var s = [], i, c, round, col, cc, k, kk, ccc;
    for (i = 0; i < 16; i++) s.push(block16[i] & 255);
    for (c = 0; c < 4; c++) {
      var wd = w[c];
      s[c * 4] ^= (wd >>> 24) & 255; s[c * 4 + 1] ^= (wd >>> 16) & 255;
      s[c * 4 + 2] ^= (wd >>> 8) & 255; s[c * 4 + 3] ^= wd & 255;
    }
    for (round = 1; round < 14; round++) {
      for (k = 0; k < 16; k++) s[k] = __SBOX[s[k]];
      var t = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];
      t[0] = s[0]; t[4] = s[4]; t[8] = s[8]; t[12] = s[12];
      t[1] = s[5]; t[5] = s[9]; t[9] = s[13]; t[13] = s[1];
      t[2] = s[10]; t[6] = s[14]; t[10] = s[2]; t[14] = s[6];
      t[3] = s[15]; t[7] = s[3]; t[11] = s[7]; t[15] = s[11];
      s = t;
      for (col = 0; col < 4; col++) {
        var a0 = s[col * 4], a1 = s[col * 4 + 1], a2 = s[col * 4 + 2], a3 = s[col * 4 + 3];
        s[col * 4] = (__mul2(a0) ^ __mul3(a1) ^ a2 ^ a3) & 255;
        s[col * 4 + 1] = (a0 ^ __mul2(a1) ^ __mul3(a2) ^ a3) & 255;
        s[col * 4 + 2] = (a0 ^ a1 ^ __mul2(a2) ^ __mul3(a3)) & 255;
        s[col * 4 + 3] = (__mul3(a0) ^ a1 ^ a2 ^ __mul2(a3)) & 255;
      }
      var base = round * 4;
      for (cc = 0; cc < 4; cc++) {
        var ww = w[base + cc];
        s[cc * 4] ^= (ww >>> 24) & 255; s[cc * 4 + 1] ^= (ww >>> 16) & 255;
        s[cc * 4 + 2] ^= (ww >>> 8) & 255; s[cc * 4 + 3] ^= ww & 255;
      }
    }
    for (kk = 0; kk < 16; kk++) s[kk] = __SBOX[s[kk]];
    var tt = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];
    tt[0] = s[0]; tt[4] = s[4]; tt[8] = s[8]; tt[12] = s[12];
    tt[1] = s[5]; tt[5] = s[9]; tt[9] = s[13]; tt[13] = s[1];
    tt[2] = s[10]; tt[6] = s[14]; tt[10] = s[2]; tt[14] = s[6];
    tt[3] = s[15]; tt[7] = s[3]; tt[11] = s[7]; tt[15] = s[11];
    s = tt;
    var fb = 56;
    for (ccc = 0; ccc < 4; ccc++) {
      var www = w[fb + ccc];
      s[ccc * 4] ^= (www >>> 24) & 255; s[ccc * 4 + 1] ^= (www >>> 16) & 255;
      s[ccc * 4 + 2] ^= (www >>> 8) & 255; s[ccc * 4 + 3] ^= www & 255;
    }
    return s;
  }

  function __ghashMul(X, Y) {
    var Z = new Uint8Array(16);
    var V = new Uint8Array(16);
    var i, b, j, k;
    for (i = 0; i < 16; i++) V[i] = Y[i];
    for (b = 0; b < 128; b++) {
      var xb = X[b >> 3];
      var bit = (xb >> (7 - (b & 7))) & 1;
      if (bit === 1) { for (j = 0; j < 16; j++) Z[j] ^= V[j]; }
      var lsb = V[15] & 1;
      for (k = 15; k > 0; k--) V[k] = ((V[k] >>> 1) | (V[k - 1] << 7)) & 255;
      V[0] = (V[0] >>> 1) & 255;
      if (lsb === 1) V[0] ^= 225;
    }
    return Z;
  }

  function __ghash(H, aad, ct) {
    var X = new Uint8Array(16);
    var off, i, lim;
    function procBlk(blk) {
      var q;
      for (q = 0; q < 16; q++) X[q] ^= blk[q];
      X = __ghashMul(X, H);
    }
    for (off = 0; off < aad.length; off += 16) {
      var b1 = new Uint8Array(16);
      lim = 16;
      if (off + lim > aad.length) lim = aad.length - off;
      for (i = 0; i < lim; i++) b1[i] = aad[off + i];
      procBlk(b1);
    }
    for (off = 0; off < ct.length; off += 16) {
      var b2 = new Uint8Array(16);
      lim = 16;
      if (off + lim > ct.length) lim = ct.length - off;
      for (i = 0; i < lim; i++) b2[i] = ct[off + i];
      procBlk(b2);
    }
    var aBits = aad.length * 8, cBits = ct.length * 8;
    var aHi = Math.floor(aBits / 4294967296), aLo = aBits >>> 0;
    var cHi = Math.floor(cBits / 4294967296), cLo = cBits >>> 0;
    var lb = new Uint8Array(16);
    lb[0] = (aHi >>> 24) & 255; lb[1] = (aHi >>> 16) & 255; lb[2] = (aHi >>> 8) & 255; lb[3] = aHi & 255;
    lb[4] = (aLo >>> 24) & 255; lb[5] = (aLo >>> 16) & 255; lb[6] = (aLo >>> 8) & 255; lb[7] = aLo & 255;
    lb[8] = (cHi >>> 24) & 255; lb[9] = (cHi >>> 16) & 255; lb[10] = (cHi >>> 8) & 255; lb[11] = cHi & 255;
    lb[12] = (cLo >>> 24) & 255; lb[13] = (cLo >>> 16) & 255; lb[14] = (cLo >>> 8) & 255; lb[15] = cLo & 255;
    procBlk(lb);
    return X;
  }

  function __inc32(b16) {
    var out = new Uint8Array(16);
    var i;
    for (i = 0; i < 16; i++) out[i] = b16[i];
    var c = ((out[12] << 24) | (out[13] << 16) | (out[14] << 8) | out[15]) >>> 0;
    c = (c + 1) >>> 0;
    out[12] = (c >>> 24) & 255; out[13] = (c >>> 16) & 255; out[14] = (c >>> 8) & 255; out[15] = c & 255;
    return out;
  }

  function aesGcmDecryptPure(key, iv, ct, tag) {
    if (!key || key.length !== 32) throw new Error("bad key len");
    if (!iv || iv.length !== 12) throw new Error("bad iv len");
    if (!ct || ct.length == null) throw new Error("bad ct");
    if (!tag || tag.length !== 16) throw new Error("bad tag len");
    var w = __aesKeyExpand256(key);
    var Harr = __aesEncryptBlock(new Uint8Array(16), w);
    var H = new Uint8Array(16);
    var i, off, j, k, t;
    for (i = 0; i < 16; i++) H[i] = Harr[i] & 255;
    var J0 = new Uint8Array(16);
    for (i = 0; i < 12; i++) J0[i] = iv[i];
    J0[12] = 0; J0[13] = 0; J0[14] = 0; J0[15] = 1;
    var pt = new Uint8Array(ct.length);
    var ctr = __inc32(J0);
    for (off = 0; off < ct.length; off += 16) {
      var ks = __aesEncryptBlock(ctr, w);
      var lim = 16;
      if (off + lim > ct.length) lim = ct.length - off;
      for (j = 0; j < lim; j++) pt[off + j] = (ct[off + j] ^ ks[j]) & 255;
      ctr = __inc32(ctr);
    }
    var S = __ghash(H, new Uint8Array(0), ct);
    var EJ0arr = __aesEncryptBlock(J0, w);
    var EJ0 = new Uint8Array(16);
    for (k = 0; k < 16; k++) EJ0[k] = EJ0arr[k] & 255;
    var calc = new Uint8Array(16);
    for (k = 0; k < 16; k++) calc[k] = (S[k] ^ EJ0[k]) & 255;
    var ok = 1;
    for (t = 0; t < 16; t++) { if (calc[t] !== tag[t]) ok = 0; }
    if (ok !== 1) { var e = new Error("GCM tag mismatch"); e.code = "TAG_MISMATCH"; throw e; }
    return pt;
  }

  // Raw DEFLATE decoder for x-enc:1 payloads (QuickJS has no DecompressionStream).
  function inflateRaw(src) {
    var pos = 0;
    var bitBuf = 0;
    var bitCnt = 0;

    function bits(n) {
      while (bitCnt < n) {
        if (pos >= src.length) throw new Error("inflate: truncated input");
        bitBuf |= src[pos++] << bitCnt;
        bitCnt += 8;
      }
      var value = bitBuf & ((1 << n) - 1);
      bitBuf >>>= n;
      bitCnt -= n;
      return value;
    }

    var out = new Uint8Array(1 << 16);
    var outLen = 0;

    function put(byte) {
      if (outLen === out.length) {
        var grown = new Uint8Array(out.length * 2);
        grown.set(out);
        out = grown;
      }
      out[outLen++] = byte;
    }

    function copy(dist, len) {
      var start = outLen - dist;
      if (start < 0) throw new Error("inflate: bad distance");
      for (var i = 0; i < len; i++) put(out[start + i]);
    }

    var LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
    var LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
    var DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
    var DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

    function build(lengths, count) {
      var counts = new Int32Array(16);
      var i;
      for (i = 0; i < count; i++) counts[lengths[i]]++;
      counts[0] = 0;
      var offsets = new Int32Array(16);
      for (i = 1; i < 16; i++) offsets[i] = offsets[i - 1] + counts[i - 1];
      var symbols = new Int32Array(count);
      for (i = 0; i < count; i++) if (lengths[i]) symbols[offsets[lengths[i]]++] = i;
      return { counts: counts, symbols: symbols };
    }

    function decode(table) {
      var code = 0;
      var first = 0;
      var index = 0;
      for (var len = 1; len < 16; len++) {
        code |= bits(1);
        var count = table.counts[len];
        if (code - first < count) return table.symbols[index + (code - first)];
        index += count;
        first += count;
        first <<= 1;
        code <<= 1;
      }
      throw new Error("inflate: bad huffman code");
    }

    var fixedLit = null;
    var fixedDist = null;
    function fixedTables() {
      if (fixedLit) return;
      var lengths = new Int32Array(288);
      var i;
      for (i = 0; i < 144; i++) lengths[i] = 8;
      for (; i < 256; i++) lengths[i] = 9;
      for (; i < 280; i++) lengths[i] = 7;
      for (; i < 288; i++) lengths[i] = 8;
      fixedLit = build(lengths, 288);
      var distLengths = new Int32Array(30);
      for (i = 0; i < 30; i++) distLengths[i] = 5;
      fixedDist = build(distLengths, 30);
    }

    var ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

    function dynamicTables(hLit, hDist) {
      var codeLengths = new Int32Array(19);
      var hCLen = bits(4) + 4;
      for (var i = 0; i < hCLen; i++) codeLengths[ORDER[i]] = bits(3);
      var codeTable = build(codeLengths, 19);
      var lengths = new Int32Array(hLit + hDist);
      var index = 0;
      while (index < hLit + hDist) {
        var sym = decode(codeTable);
        if (sym < 16) {
          lengths[index++] = sym;
        } else if (sym === 16) {
          if (index === 0) throw new Error("inflate: no previous length");
          var previous = lengths[index - 1];
          var repeat16 = 3 + bits(2);
          while (repeat16--) lengths[index++] = previous;
        } else if (sym === 17) {
          var repeat17 = 3 + bits(3);
          while (repeat17--) lengths[index++] = 0;
        } else {
          var repeat18 = 11 + bits(7);
          while (repeat18--) lengths[index++] = 0;
        }
      }
      var lit = build(lengths.subarray(0, hLit), hLit);
      var dist = build(lengths.subarray(hLit), hDist);
      return { lit: lit, dist: dist };
    }

    for (;;) {
      var last = bits(1);
      var type = bits(2);
      if (type === 0) {
        bitBuf = 0;
        bitCnt = 0;
        if (pos + 4 > src.length) throw new Error("inflate: truncated stored block");
        var len = src[pos] | (src[pos + 1] << 8);
        pos += 4;
        if (pos + len > src.length) throw new Error("inflate: truncated stored data");
        for (var i = 0; i < len; i++) put(src[pos++]);
      } else {
        var lit;
        var dist;
        if (type === 1) {
          fixedTables();
          lit = fixedLit;
          dist = fixedDist;
        } else if (type === 2) {
          var tables = dynamicTables(bits(5) + 257, bits(5) + 1);
          lit = tables.lit;
          dist = tables.dist;
        } else {
          throw new Error("inflate: invalid block type");
        }
        for (;;) {
          var sym = decode(lit);
          if (sym < 256) {
            put(sym);
          } else if (sym === 256) {
            break;
          } else {
            sym -= 257;
            if (sym >= 29) throw new Error("inflate: invalid length symbol");
            var length = LBASE[sym] + bits(LEXT[sym]);
            var distSym = decode(dist);
            if (distSym >= 30) throw new Error("inflate: invalid distance symbol");
            var distance = DBASE[distSym] + bits(DEXT[distSym]);
            copy(distance, length);
          }
        }
      }
      if (last) break;
    }
    return out.subarray(0, outLen);
  }

  // Timers stay inert while the site bundle evaluates (it arms anti-tamper
  // probes); the host's real timers are restored right after.
  function evalInert(code) {
    var saved = {
      setTimeout: G.setTimeout,
      clearTimeout: G.clearTimeout,
      setInterval: G.setInterval,
      clearInterval: G.clearInterval
    };
    try {
      G.setTimeout = function () { return 1; };
      G.clearTimeout = function () {};
      G.setInterval = function () { return 2; };
      G.clearInterval = function () {};
      return (0, eval)(code);
    } finally {
      G.setTimeout = saved.setTimeout;
      G.clearTimeout = saved.clearTimeout;
      G.setInterval = saved.setInterval;
      G.clearInterval = saved.clearInterval;
    }
  }

  // QuickJS builds without BigInt reject `0x1n` at parse time. Retry after a
  // failed parse with numeric n suffixes dropped, skipping strings/comments
  // so payload strings like "45n==" are never touched.
  function stripBigIntLiterals(code) {
    var out = "";
    var i = 0;
    var len = code.length;
    function isIdentChar(c) { return /[A-Za-z0-9_$]/.test(c); }
    while (i < len) {
      var ch = code.charAt(i);
      var next = code.charAt(i + 1);
      if (ch === '"' || ch === "'" || ch === "`") {
        var quote = ch;
        out += ch;
        i++;
        while (i < len) {
          var c = code.charAt(i);
          out += c;
          i++;
          if (c === "\\") {
            if (i < len) { out += code.charAt(i); i++; }
          } else if (c === quote) {
            break;
          }
        }
        continue;
      }
      if (ch === "/" && next === "/") {
        while (i < len && code.charAt(i) !== "\n" && code.charAt(i) !== "\r") out += code.charAt(i++);
        continue;
      }
      if (ch === "/" && next === "*") {
        out += "/*";
        i += 2;
        while (i < len && !(code.charAt(i) === "*" && code.charAt(i + 1) === "/")) out += code.charAt(i++);
        if (i < len) { out += "*/"; i += 2; }
        continue;
      }
      if (ch >= "0" && ch <= "9" && (i === 0 || !isIdentChar(code.charAt(i - 1)))) {
        var start = i;
        if (ch === "0" && (next === "x" || next === "X" || next === "b" || next === "B" || next === "o" || next === "O")) {
          i += 2;
          while (i < len && /[0-9a-fA-F_]/.test(code.charAt(i))) i++;
        } else {
          while (i < len && /[0-9_]/.test(code.charAt(i))) i++;
          if (i < len && code.charAt(i) === "." && code.charAt(i + 1) >= "0" && code.charAt(i + 1) <= "9") {
            i++;
            while (i < len && /[0-9_]/.test(code.charAt(i))) i++;
          }
          if (i < len && (code.charAt(i) === "e" || code.charAt(i) === "E")) {
            var j = i + 1;
            if (j < len && (code.charAt(j) === "+" || code.charAt(j) === "-")) j++;
            if (j < len && code.charAt(j) >= "0" && code.charAt(j) <= "9") {
              i = j + 1;
              while (i < len && /[0-9_]/.test(code.charAt(i))) i++;
            }
          }
        }
        out += code.slice(start, i);
        if (i < len && code.charAt(i) === "n" && !isIdentChar(code.charAt(i + 1))) i++;
        continue;
      }
      out += ch;
      i++;
    }
    return out;
  }

  function prepareBundle(code) {
    var src = String(code || "");
    var ns = "function(e,n){var r=Object.setPrototypeOf({},null);for(var i in e)Object.defineProperty(r,i,{get:e[i],enumerable:!0});return n&1||Object.defineProperty(r,Symbol.toStringTag,{value:\"Module\"}),n&2?r:Object.preventExtensions(r)}";
    src = src.replace(/import\s*\{[^}]*\}\s*from\s*["'][^"']*rolldown-runtime[^"']*["'];?/, "var __rt__=" + ns + ";var e=__rt__;");
    var tail = src.lastIndexOf("export{");
    if (tail >= 0) {
      var end = src.indexOf("}", tail);
      if (end > 0) {
        var spec = src.slice(tail + 7, end);
        var parts = spec.split(",");
        var members = [];
        for (var pi = 0; pi < parts.length; pi++) {
          var kv = parts[pi].split(/\s+as\s+/);
          if (!kv[0]) continue;
          members.push((kv[1] || kv[0]).trim() + ":" + kv[0].trim());
        }
        src = src.slice(0, tail) + "return {" + members.join(",") + "};" + src.slice(end + 1);
      }
    }
    return src;
  }

  function evalBundle(code) {
    var wrapped = "(function(){\"use strict\";\n" + code + "\n}).call(undefined);";
    try {
      return evalInert(wrapped);
    } catch (e) {
      var syntaxError = (typeof HostSyntaxError === "function" && e instanceof HostSyntaxError) ||
        (e && e.name === "SyntaxError") ||
        /number literal|bigint|expected 'of' or 'in'/i.test(String(e && e.message));
      if (!syntaxError) throw e;
      return evalInert("(function(){\"use strict\";\n" + stripBigIntLiterals(code) + "\n}).call(undefined);");
    }
  }

  async function captureWithShims(code, cfg, build) {
    var HostString = String;
    var hasOwn = Object.prototype.hasOwnProperty;
    var saved = HostObject.create(null);
    var savedNames = HostObject.getOwnPropertyNames(G);
    for (var s = 0; s < savedNames.length; s++) {
      try { saved[savedNames[s]] = HostObject.getOwnPropertyDescriptor(G, savedNames[s]); } catch (e) {}
    }
    function restoreGlobals() {
      var names = HostObject.getOwnPropertyNames(G);
      var i, key;
      for (i = 0; i < names.length; i++) {
        key = names[i];
        if (!hasOwn.call(saved, key)) {
          try { delete G[key]; } catch (e) {}
        }
      }
      for (i = 0; i < savedNames.length; i++) {
        key = savedNames[i];
        if (!hasOwn.call(saved, key)) continue;
        var desc = saved[key];
        if (!desc) continue;
        try { HostObject.defineProperty(G, key, desc); } catch (e) {}
      }
    }
    function hostUtf8Bytes(value) {
      var text = value == null ? "" : "" + value;
      var out = [];
      for (var i = 0; i < text.length; i++) {
        var code = text.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
          var next = text.charCodeAt(i + 1);
          if (next >= 0xdc00 && next <= 0xdfff) {
            code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
            i++;
          }
        }
        if (code < 0x80) out.push(code);
        else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 63));
        else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
        else out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
      }
      var bytes = new HostUint8Array(out.length);
      for (var j = 0; j < out.length; j++) bytes[j] = out[j];
      return bytes;
    }
    function hostDecodeUtf8(u) {
      if (!u) return "";
      if (typeof u === "string") return u;
      var out = "", i = 0, c, c2, c3, c4, cp;
      while (i < u.length) {
        c = u[i++] & 255;
        if (c < 128) {
          out += HostString.fromCharCode(c);
        } else if ((c & 224) === 192) {
          c2 = u[i++] & 255;
          out += HostString.fromCharCode(((c & 31) << 6) | (c2 & 63));
        } else if ((c & 240) === 224) {
          c2 = u[i++] & 255; c3 = u[i++] & 255;
          out += HostString.fromCharCode(((c & 15) << 12) | ((c2 & 63) << 6) | (c3 & 63));
        } else {
          c2 = u[i++] & 255; c3 = u[i++] & 255; c4 = u[i++] & 255;
          cp = (((c & 7) << 18) | ((c2 & 63) << 12) | ((c3 & 63) << 6) | (c4 & 63)) - 65536;
          out += HostString.fromCharCode(55296 + (cp >> 10), 56320 + (cp & 1023));
        }
      }
      return out;
    }
    function hostBytesOf(value) {
      if (value == null) return null;
      try {
        if (value instanceof HostArrayBuffer) {
          var raw = new HostUint8Array(value);
          var rawCopy = new HostUint8Array(raw.length);
          for (var a = 0; a < raw.length; a++) rawCopy[a] = raw[a];
          return rawCopy;
        }
      } catch (e) {}
      try {
        if (value.buffer && value.buffer instanceof HostArrayBuffer) {
          var view = new HostUint8Array(value.buffer, value.byteOffset || 0, value.byteLength != null ? value.byteLength : value.length);
          var viewCopy = new HostUint8Array(view.length);
          for (var b = 0; b < view.length; b++) viewCopy[b] = view[b];
          return viewCopy;
        }
      } catch (e) {}
      try {
        if (typeof value === "string") return hostUtf8Bytes(value);
      } catch (e) {}
      try {
        if (typeof value.length === "number" && value.length >= 0) {
          var copy = new HostUint8Array(value.length);
          for (var c = 0; c < value.length; c++) copy[c] = value[c] & 255;
          return copy;
        }
      } catch (e) {}
      return null;
    }
    function set(name, value) {
      try {
        HostObject.defineProperty(G, name, { value: value, writable: true, configurable: true, enumerable: false });
      } catch (e) {
        try { G[name] = value; } catch (e2) {}
      }
    }
    function makeStorage() {
      return {
        _d: {},
        getItem: function (k) { return hasOwn.call(this._d, k) ? this._d[k] : null; },
        setItem: function (k, v) { this._d[k] = "" + v; },
        removeItem: function (k) { delete this._d[k]; }
      };
    }
    function elem() {
      return {
        style: { setProperty: function () {} }, dataset: {}, setAttribute: function () {},
        getAttribute: function () { return null; }, appendChild: function () {},
        addEventListener: function () {}, getElementsByTagName: function () { return []; }
      };
    }
    var captured = {};
    var hostEl = elem();
    try {
      var hostname = baseUrl.replace(/^https?:\/\//, "").split("/")[0];
      set("window", G);
      set("self", G);
      set("__config", cfg);
      set("__build", build);
      set("document", {
        cookie: "", readyState: "complete", hidden: false, visibilityState: "visible",
        referrer: baseUrl + "/", title: "MangaFire",
        documentElement: hostEl, head: hostEl, body: hostEl,
        querySelector: function () { return null; },
        querySelectorAll: function () { return []; },
        getElementById: function () { return null; },
        createElement: function () { return elem(); },
        getElementsByTagName: function () { return []; },
        addEventListener: function () {}, removeEventListener: function () {}
      });
      set("location", {
        href: baseUrl + "/", origin: baseUrl, hostname: hostname, pathname: "/",
        search: "", hash: "", protocol: "https:",
        toString: function () { return this.href; }
      });
      // Browser-fixed DOM constant the bundle's VM reads; never sent on wire.
      set("navigator", { userAgent: userAgent, appCodeName: "Mozilla" });
      set("localStorage", makeStorage());
      set("sessionStorage", makeStorage());
      set("XMLHttpRequest", function () {
        this.open = function () {}; this.send = function () {};
        this.setRequestHeader = function () {}; this.addEventListener = function () {};
        this.abort = function () {};
      });
      set("URLSearchParams", function (search) {
        this._params = {};
        if (typeof search === "string") {
          if (search.indexOf("?") === 0) search = search.substring(1);
          var pairs = search.split("&");
          for (var i = 0; i < pairs.length; i++) {
            var p = pairs[i].split("=");
            if (p[0]) {
              try { this._params[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ""); } catch (e) {}
            }
          }
        }
        this.get = function (key) { return this._params[key] !== undefined ? this._params[key] : null; };
        this.set = function (key, val) { this._params[key] = "" + val; };
        this.append = function (key, val) { this._params[key] = "" + val; };
        this.has = function (key) { return this._params[key] !== undefined; };
        this.toString = function () {
          var out = [];
          for (var k in this._params) out.push(encodeURIComponent(k) + "=" + encodeURIComponent(this._params[k]));
          return out.join("&");
        };
      });
      set("TextEncoder", function () {
        this.encoding = "utf-8";
        this.encode = function (str) { return hostUtf8Bytes(str); };
      });
      set("TextDecoder", function (encoding) {
        this.encoding = encoding || "utf-8";
        this.decode = function (u) { return hostDecodeUtf8(u); };
      });
      set("atob", function (input) {
        var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
        var str = ("" + input).replace(/[\t\n\f\r ]+/g, "");
        var out = "";
        for (var bc = 0, bs, buffer, idx = 0; (buffer = str.charAt(idx++));) {
          buffer = chars.indexOf(buffer);
          if (~buffer) {
            bs = bc % 4 ? bs * 64 + buffer : buffer;
            if (bc++ % 4) out += HostString.fromCharCode(255 & (bs >> ((-2 * bc) & 6)));
          }
        }
        return out;
      });
      set("btoa", function (input) {
        var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
        var str = "" + input, out = "";
        for (var block, charCode, idx = 0, map = chars; str.charAt(idx | 0) || (map = "=", idx % 1); out += map.charAt(63 & (block >> (8 - idx % 1 * 8)))) {
          charCode = str.charCodeAt(idx += 0.75);
          if (charCode > 0xff) throw new Error("Invalid character");
          block = (block << 8) | charCode;
        }
        return out;
      });
      set("fetch", function () { return HostPromise.reject(new Error("offline")); });
      set("FormData", function () {});
      set("Blob", function (parts, opts) { this.size = 0; this.type = (opts && opts.type) || ""; });
      set("Response", function () {});
      set("AbortController", function () { this.signal = {}; this.abort = function () {}; });
      set("URL", function (u, base) {
        var s = String(u);
        if (base && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s)) {
          var bs = String(base);
          var bm = bs.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:)\/\/([^\/?#]*)([^?#]*)/);
          if (bm) {
            if (s.charAt(0) === "/") s = bm[1] + "//" + bm[2] + s;
            else s = bm[1] + "//" + bm[2] + bm[3].replace(/[^\/]*$/, "") + s;
          }
        }
        var m = s.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:)\/\/([^\/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/);
        this.href = s;
        this.protocol = m ? m[1] : "";
        this.host = m ? m[2] : "";
        this.hostname = m ? m[2].replace(/:\d+$/, "") : "";
        var pm = m ? m[2].match(/:(\d+)$/) : null;
        this.port = pm ? pm[1] : "";
        this.pathname = m ? (m[3] || "/") : s.split("?")[0].split("#")[0];
        this.search = m && m[4] ? m[4] : "";
        this.hash = m && m[5] ? m[5] : "";
        this.origin = this.protocol + "//" + this.host;
        this.toString = function () { return this.href; };
      });
      set("performance", { now: function () { return Date.now(); } });
      set("queueMicrotask", function () {});
      set("setImmediate", function () { return 1; });
      set("setTimeout", function () { return 1; });
      set("clearTimeout", function () {});
      set("crypto", {
        getRandomValues: function (arr) {
          for (var i = 0; i < arr.length; i++) arr[i] = (i * 37 + 11) & 255;
          return arr;
        },
        randomUUID: function () { return "00000000-0000-4000-8000-000000000000"; },
        subtle: {
          importKey: function (format, keyData, algorithm, extractable, usages) {
            try {
              var alg = "";
              if (algorithm && algorithm.name != null) alg = "" + algorithm.name;
              else if (algorithm != null) alg = "" + algorithm;
              var bytes = hostBytesOf(keyData);
              if (bytes && bytes.length === 32 && (alg === "HMAC" || alg === "AES-GCM")) {
                var copy = new HostUint8Array(32);
                for (var ci = 0; ci < 32; ci++) copy[ci] = bytes[ci];
                captured[alg] = copy;
              }
            } catch (e) {}
            return HostPromise.resolve({ type: "secret", algorithm: algorithm, usages: usages || [] });
          },
          sign: function (algorithm, key, data) {
            try {
              var alg = "";
              if (algorithm && algorithm.name != null) alg = "" + algorithm.name;
              else if (algorithm != null) alg = "" + algorithm;
              var bytes = hostBytesOf(data);
              if (alg === "HMAC" && captured["HMAC"] && bytes) {
                var sig = hmacSha256Pure(captured["HMAC"], bytes);
                var buf = new HostArrayBuffer(32);
                var view = new HostUint8Array(buf);
                for (var si = 0; si < 32; si++) view[si] = sig[si];
                return HostPromise.resolve(buf);
              }
            } catch (e) {}
            return HostPromise.resolve(new HostArrayBuffer(32));
          },
          verify: function () { return HostPromise.resolve(false); },
          encrypt: function () { return HostPromise.resolve(new HostArrayBuffer(0)); },
          decrypt: function () { return HostPromise.resolve(new HostArrayBuffer(0)); },
          digest: function () { return HostPromise.resolve(new HostArrayBuffer(32)); },
          deriveBits: function () { return HostPromise.resolve(new HostArrayBuffer(32)); },
          deriveKey: function () { return HostPromise.resolve({}); },
          exportKey: function () { return HostPromise.resolve(new HostArrayBuffer(0)); },
          generateKey: function () { return HostPromise.resolve({}); }
        }
      });
      var mod = evalBundle(code);
      var vrfPrefix = "";
      if (mod && typeof mod.a === "function") {
        try {
          var signed = mod.a(
            { url: "/api/v2/me", method: "get", headers: {} },
            function (x) { return x && x.url ? x.url : ""; }
          );
          if (signed && typeof signed.then === "function") signed = await signed;
          var sm = String((signed && signed.url) || "").match(/[?&]vrf=([^&]+)/);
          if (sm) {
            var dot = sm[1].indexOf(".");
            if (dot > 0) vrfPrefix = sm[1].slice(0, dot);
          }
        } catch (e) {}
      }
    } finally {
      restoreGlobals();
    }
    var hmac = captured["HMAC"];
    var aes = captured["AES-GCM"];
    if (!hmac || hmac.length !== 32 || !aes || aes.length !== 32) {
      throw new Error("mangafire: secure keys were not captured");
    }
    if (!vrfPrefix) throw new Error("mangafire: vrf prefix was not captured");
    return { hmac: hmac, aes: aes, vrfPrefix: vrfPrefix };
  }

  // ---- runtime keys / signed API -----------------------------------------

  async function fetchKeys() {
    var homeUrl = baseUrl + "/";
    var home = await httpGet(homeUrl, withUserAgent({
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9"
    }));
    checkResponse(home, homeUrl);
    var html = String((home && home.body) || "");
    var cfgMatch = html.match(/window\.__config\s*=\s*["']([^"']+)["']/);
    var buildMatch = html.match(/window\.__build\s*=\s*["']([^"']+)["']/);
    var polyMatch = html.match(/(?:https?:)?\/\/[^"'\s<>]+?\/assets\/polyfill-[A-Za-z0-9_-]+\.js/);
    if (!polyMatch) polyMatch = html.match(/["']([^"']*?\/assets\/polyfill-[A-Za-z0-9_-]+\.js)["']/);
    if (!cfgMatch) throw new Error("mangafire: site config not found at " + homeUrl);
    if (!polyMatch) throw new Error("mangafire: crypto bundle reference not found at " + homeUrl);
    var polyUrl = absolute(String(polyMatch[1] || polyMatch[0]).replace(/&amp;/g, "&"));
    var poly = await httpGet(polyUrl, withUserAgent({
      "Accept": "*/*",
      "Accept-Language": "en-US,en;q=0.9",
      "Referer": homeUrl
    }));
    checkResponse(poly, polyUrl);
    var code = String((poly && poly.body) || "");
    if (!code) throw new Error("mangafire: empty crypto bundle at " + polyUrl);
    return captureWithShims(prepareBundle(code), cfgMatch[1], buildMatch ? buildMatch[1] : "");
  }

  function loadKeys(force) {
    if (force) {
      state.keys = null;
      state.keyInit = null;
    }
    if (state.keys) return Promise.resolve(state.keys);
    if (!state.keyInit) {
      state.keyInit = fetchKeys().then(function (keys) {
        state.keys = keys;
        state.keyInit = null;
        return keys;
      }, function (err) {
        state.keyInit = null;
        throw err;
      });
    }
    return state.keyInit;
  }

  async function hmacSha256(keyBytes, dataBytes) {
    if (api && typeof api.cryptoOp === "function") {
      try {
        var hex = await api.cryptoOp("hmacSha256", bytesToHex(dataBytes), { key: bytesToHex(keyBytes) });
        if (typeof hex === "string" && /^[0-9a-fA-F]{64}$/.test(hex)) return hexToBytes(hex);
      } catch (e) {}
    }
    return hmacSha256Pure(keyBytes, dataBytes);
  }

  async function signVrf(keyBytes, pathWithQuery, prefix) {
    var ts = Math.floor(nowMs() / 600000).toString(36);
    var digest = await hmacSha256(keyBytes, utf8Bytes(ts + "\n" + pathWithQuery));
    var sig = bytesToBase64Url(digest).slice(0, 16);
    return prefix + "." + ts + "." + sig;
  }

  function bodyBytes(body) {
    var text = String(body == null ? "" : body);
    var out = new Uint8Array(text.length);
    for (var i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 255;
    return out;
  }

  function decodeApiResponse(res, keys, url) {
    if (String(header(res, "x-enc") || "").trim() === "1") {
      var raw = bodyBytes(res && res.body);
      if (raw.length < 28) throw new Error("mangafire: encrypted response too short from " + url);
      var iv = raw.subarray(0, 12);
      var tag = raw.subarray(raw.length - 16);
      var ct = raw.subarray(12, raw.length - 16);
      var plain = aesGcmDecryptPure(keys.aes, iv, ct, tag);
      var text = utf8Decode(inflateRaw(plain));
      try {
        return JSON.parse(text);
      } catch (e) {
        throw new Error("mangafire: invalid decrypted JSON from " + url);
      }
    }
    try {
      return JSON.parse(String((res && res.body) || "{}"));
    } catch (e) {
      throw new Error("mangafire: invalid JSON from " + url);
    }
  }

  async function apiGet(pathWithQuery, referer) {
    for (var attempt = 0; attempt < 2; attempt++) {
      var keys = await loadKeys(attempt > 0);
      var token = await signVrf(keys.hmac, pathWithQuery, keys.vrfPrefix);
      var sep = pathWithQuery.indexOf("?") >= 0 ? "&" : "?";
      var url = baseUrl + pathWithQuery + sep + "vrf=" + token;
      var res = await httpGet(url, apiHeaders(referer));
      if (res && res.status === 403 && attempt === 0) {
        // Refresh the captured keys and retry once: a 403 may be a stale VRF
        // token or a transient block from the site; retrying with fresh keys
        // avoids turning a recoverable 403 into a silent empty list.
        state.keys = null;
        continue;
      }
      checkResponse(res, url);
      try {
        return decodeApiResponse(res, keys, url);
      } catch (e) {
        var tagMismatch = (e && e.code === "TAG_MISMATCH") ||
          /tag mismatch/i.test(String((e && e.message) || e));
        if (tagMismatch && attempt === 0) {
          state.keys = null;
          continue;
        }
        throw e;
      }
    }
    throw new Error("mangafire: request failed for " + pathWithQuery);
  }

  function buildTaxonomyIndex(data) {
    var index = {};
    var groups = [
      ["genre", data.genres],
      ["theme", data.themes],
      ["demographic", data.demographics],
      ["format", data.formats]
    ];
    for (var g = 0; g < groups.length; g++) {
      var kind = groups[g][0];
      var rows = groups[g][1] || [];
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        var id = Number(row && row.id);
        var name = clean(row && row.name);
        var key = normName(name);
        if (!key || !isFinite(id)) continue;
        if (!Object.prototype.hasOwnProperty.call(index, key)) {
          index[key] = { id: id, name: name, kind: kind };
        }
      }
    }
    return index;
  }

  function loadOptions() {
    if (state.options) return Promise.resolve(state.options);
    if (state.optionsInit) return state.optionsInit;
    state.optionsInit = (async function () {
      try {
        var payload = await apiGet("/api/v2/filter-options", baseUrl + "/");
        var data = payload && payload.data;
        if (!data || !Array.isArray(data.genres)) throw new Error("mangafire: filter options unavailable");
        var options = { data: data, index: buildTaxonomyIndex(data) };
        state.options = options;
        return options;
      } finally {
        state.optionsInit = null;
      }
    })();
    return state.optionsInit;
  }

  function resolveTaxonomy(options, name) {
    var key = normName(name);
    if (!key || BLOCKED_NAMES[key]) return null;
    var entry = options && options.index && options.index[key];
    if (!entry || isBlockedRow(entry)) return null;
    return entry;
  }

  function safeGenreNames(options) {
    var rows = (options && options.data && options.data.genres) || [];
    var out = [];
    var seen = {};
    for (var i = 0; i < rows.length; i++) {
      var name = clean(rows[i] && rows[i].name);
      var key = normName(name);
      if (!key || seen[key] || isBlockedRow(rows[i]) || BLOCKED_NAMES[key]) continue;
      seen[key] = true;
      out.push(name);
    }
    return out;
  }

  async function fetchTitleDetail(id, referer) {
    var payload = await apiGet("/api/v2/titles/" + encodeURIComponent(String(id)), referer);
    return payload && payload.data;
  }

  async function ensureSafeTitle(id, url) {
    if (!id) throw new Error("blocked_content: " + url);
    if (state.safeTitles[String(id)] === true) return;
    var detail = await fetchTitleDetail(id, url);
    assertSafeTitle(detail, url);
  }

  async function chapterItems(url) {
    var absUrl = absolute(url);
    var chapterId = chapterIdFromUrl(absUrl);
    if (!chapterId) return null;
    var payload = await apiGet("/api/v2/chapters/" + encodeURIComponent(chapterId), absUrl);
    var data = payload && payload.data;
    if (!data) throw new Error("mangafire: chapter not found: " + url);
    var title = data.title || {};
    if (title.content_rating !== "safe") throw new Error("blocked_content: " + url);
    await ensureSafeTitle(title.id, url);
    var items = data.pages && data.pages.items;
    if (!Array.isArray(items)) throw new Error("mangafire: chapter pages missing for " + url);
    return items;
  }

  return {
    requiresCloudflare: false,

    async getHomepageManga(args) {
      try {
        var page = Math.max(1, parseInt(args && args.page, 10) || 1);
        var payload = await apiGet(listPath(page, {
          order: "chapter_updated_at",
          dir: "desc"
        }), baseUrl + "/");
        return listItems(payload);
      } catch (e) {
        return browseFailed(e);
      }
    },

    async search(args) {
      try {
        var query = String((args && args.query) || "").trim();
        if (!query) return [];
        var page = Math.max(1, parseInt(args && args.page, 10) || 1);
        var payload = await apiGet(listPath(page, {
          keyword: query,
          order: "relevance",
          dir: "desc"
        }), baseUrl + "/");
        return listItems(payload);
      } catch (e) {
        return browseFailed(e);
      }
    },

    async getFilteredManga(args) {
      try {
        var page = Math.max(1, parseInt(args && args.page, 10) || 1);
        var genre = String((args && args.genre) || "").trim();
        var type = String((args && args.type) || "").trim().toLowerCase();
        // The app's category chips merge types into genres and call
        // filter(genre: "manhwa") with no type; route those to types[].
        if (!type && genre && TYPES.indexOf(genre.toLowerCase()) !== -1) {
          type = genre.toLowerCase();
          genre = "";
        }
        var taxonomy = null;
        if (type && TYPES.indexOf(type) === -1) return [];
        if (genre) {
          var options = await loadOptions();
          taxonomy = resolveTaxonomy(options, genre);
          if (!taxonomy) return [];
        }
        var payload = await apiGet(listPath(page, {
          type: type || "",
          taxonomy: taxonomy,
          order: "chapter_updated_at",
          dir: "desc"
        }), baseUrl + "/");
        return listItems(payload);
      } catch (e) {
        return browseFailed(e);
      }
    },

    async getGenresAndTypes() {
      try {
        var options = await loadOptions();
        var genres = safeGenreNames(options);
        if (genres.length) return { genres: genres, types: TYPES.slice() };
      } catch (e) {}
      return { genres: [], types: [] };
    },

    async getMangaDetails(args) {
      var url = String((args && args.url) || "");
      var id = titleIdFromUrl(url);
      if (!id) throw new Error("mangafire: bad manga url: " + url);
      var referer = absolute(url);
      var detail = await fetchTitleDetail(id, referer);
      assertSafeTitle(detail, url);
      var originalUrl = absolute(detail.url || ("/title/" + detail.id));
      var chapterRows = null;
      var hasMore = false;
      var chaptersPayload = await apiGet(
        "/api/v2/titles/" + encodeURIComponent(String(detail.id || id)) +
        "/chapters?language=en&page=1&limit=" + CHAPTER_PAGE_SIZE + "&with_total=1",
        originalUrl
      );
      chapterRows = chaptersPayload && chaptersPayload.data;
      if (!Array.isArray(chapterRows)) throw new Error("mangafire: chapter list unavailable for " + url);
      var meta = (chaptersPayload && chaptersPayload.meta) || {};
      hasMore = meta.has_more === true || Number(meta.last_page) > 1 || Number(meta.total) > chapterRows.length;
      var poster = detail.poster || {};
      return {
        title: clean(detail.title),
        coverUrl: absolute(poster.large || poster.medium || poster.small || ""),
        description: synopsisHtml(detail.synopsis_html || detail.synopsis || ""),
        genres: taxonomyNames(detail),
        chapters: mapChapters(chapterRows, titleBase(originalUrl)),
        originalUrl: originalUrl,
        hasMoreChapters: hasMore,
        lastFetchedPage: 1,
        contentType: "manga",
        type: detail.type || "",
        year: detail.year != null ? String(detail.year) : "",
        status: detail.status || "",
        contentRating: detail.content_rating
      };
    },

    async fetchMoreChapters(args) {
      var url = String((args && args.url) || "");
      var id = titleIdFromUrl(url);
      if (!id) return null;
      await ensureSafeTitle(id, url);
      var page = Math.max(2, parseInt(args && args.nextPage, 10) || 2);
      var payload = await apiGet(
        "/api/v2/titles/" + encodeURIComponent(id) +
        "/chapters?language=en&page=" + page + "&limit=" + CHAPTER_PAGE_SIZE + "&with_total=1",
        absolute(url)
      );
      var rows = payload && payload.data;
      if (!Array.isArray(rows)) throw new Error("mangafire: chapter list unavailable for " + url);
      var meta = (payload && payload.meta) || {};
      var hasMore = meta.has_more === true || Number(meta.last_page) > page || Number(meta.total) > page * CHAPTER_PAGE_SIZE;
      return {
        title: "",
        coverUrl: "",
        description: "",
        genres: [],
        chapters: mapChapters(rows, titleBase(url)),
        originalUrl: absolute(url),
        hasMoreChapters: hasMore,
        lastFetchedPage: page,
        contentType: "manga"
      };
    },

    async getChapterPages(args) {
      var items = await chapterItems(args && args.url);
      if (!items) return [];
      var urls = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i] && items[i].url) urls.push(absolute(items[i].url));
      }
      return urls;
    },

    async getChapterContent(args) {
      var items = await chapterItems(args && args.url);
      if (!items) return { kind: "image", imageUrls: [] };
      var urls = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i] && items[i].url) urls.push(absolute(items[i].url));
      }
      var content = { kind: "image", imageUrls: urls };
      var aspects = imageAspects(items);
      if (aspects) content.imageAspects = aspects;
      return content;
    },

    getImageHeaders() {
      var headers = {
        "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Referer": baseUrl + "/"
      };
      if (userAgent) headers["User-Agent"] = userAgent;
      return headers;
    },

    sanitizeCoverUrl(args) {
      var url = String((args && args.url) || "").trim();
      if (!url || /^(data|blob):/i.test(url)) return "";
      return absolute(url);
    }
  };
}

if (typeof module !== "undefined") module.exports = { createSource: createSource };
