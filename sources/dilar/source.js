function createSource(api, config) {
  var baseUrl = (config && config.base_url) || "https://dilar.tube";
  var apiBase = baseUrl.replace(/\/$/, "") + "/api";

  // The origin's WAF answers 403 to the Chrome-Mobile UA the app ships with
  // ("...Pixel 7..."), so every request must present an identity the site
  // actually accepts. Both UAs below are verified live; the desktop one is
  // what the chapter calls already use.
  var UA_DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
  var UA_MOBILE = "Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";

  var headers = {
    "User-Agent": UA_DESKTOP,
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
    "Referer": baseUrl + "/"
  };

  function mergeHeaders(extra) {
    var out = {};
    for (var k in headers) if (headers.hasOwnProperty(k)) out[k] = headers[k];
    if (extra) for (var k2 in extra) if (extra.hasOwnProperty(k2)) out[k2] = extra[k2];
    return out;
  }

  function buildQuery(params) {
    var parts = [];
    for (var key in params) {
      if (!params.hasOwnProperty(key)) continue;
      var value = params[key];
      if (value !== null && value !== undefined && value !== "") {
        parts.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(value)));
      }
    }
    return parts.length ? "?" + parts.join("&") : "";
  }

  function withUa(h, ua) {
    var out = {};
    for (var k in h) if (h.hasOwnProperty(k)) out[k] = h[k];
    out["User-Agent"] = ua;
    return out;
  }

  // Any chapter request that gets a 403 from the origin WAF is retried once
  // with the other verified identity (the envelope itself stays authenticated,
  // so a retry can only help). A dead host falls back to the mirror host.
  async function httpJson(url, opts) {
    var r = null;
    try { r = await api.http(url, opts); } catch (e) { r = null; }
    if (r && r.status === 403 && opts && opts.headers) {
      try {
        var altUa = await api.http(url, {
          method: opts.method || "GET",
          headers: withUa(opts.headers, UA_MOBILE),
          body: opts.body
        });
        if (altUa && altUa.ok) return altUa;
      } catch (e) {}
    }
    if ((!r || !r.ok) && url.indexOf(CHAPTER_API) === 0 && CHAPTER_API_ALT !== CHAPTER_API) {
      try {
        var altHost = await api.http(CHAPTER_API_ALT + url.slice(CHAPTER_API.length), opts);
        if (altHost && altHost.ok) return altHost;
      } catch (e) {}
    }
    return r;
  }

  // Block pages come back as plain text (nginx 403) or as a Cloudflare
  // challenge document; both must trigger the alternate-identity retry.
  function looksBlocked(text) {
    if (!text) return true;
    var t = String(text);
    return t.indexOf("403 Forbidden") >= 0 || t.indexOf("Attention Required") >= 0 ||
      t.indexOf("Just a moment") >= 0 || t.indexOf("you have been blocked") >= 0;
  }

  async function getJson(url) {
    var text = await api.fetchText(url, headers);
    if (looksBlocked(text)) {
      try { text = await api.fetchText(url, withUa(headers, UA_MOBILE)); } catch (e) {}
    }
    if (!text) throw new Error("Empty response: " + url);
    text = String(text);
    if (text.charAt(0) !== "{" && text.charAt(0) !== "[") {
      var inner = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
      if (inner) text = inner[0];
    }
    return JSON.parse(text);
  }

  // ==================== SOURCE HELPERS ====================
  function coverUrl(id, filename) {
    if (!id || !filename) return "";
    return baseUrl + "/uploads/manga/cover/" + id + "/large_" + filename;
  }

  function toManga(item) {
    var id = String(item.id || "");
    var title = String(item.title || "");
    var slug = String(item.slug || "");
    if (!id || !title) return null;
    return {
      title: title,
      detailUrl: baseUrl + "/series/" + id + "/" + slug,
      coverUrl: coverUrl(id, String(item.cover || "")),
      contentType: "manga"
    };
  }

  function formatChapter(value) {
    if (!value) return "0";
    var n = parseFloat(String(value));
    if (!isNaN(n)) return n === Math.floor(n) ? String(Math.floor(n)) : String(n);
    return String(value).trim();
  }

  function isNovelToken(value) {
    if (!value) return false;
    var v = String(value).toLowerCase().trim();
    return v === "novel" || v === "light_novel" || v === "lightnovel" ||
      v === "light-novel" || v === "web_novel" || v === "webnovel" ||
      v === "web-novel" || v === "رواية" || v === "روايه" || v === "روايات";
  }

  function detectContentType(series) {
    if (!series || typeof series !== "object") return "manga";
    if (isNovelToken(series.type) || isNovelToken(series.series_type) || isNovelToken(series.category)) {
      return "novel";
    }
    if (series.seriesType && typeof series.seriesType === "object") {
      if (isNovelToken(series.seriesType.title) || isNovelToken(series.seriesType.name)) return "novel";
    }
    var categories = Array.isArray(series.categories) ? series.categories : [];
    for (var i = 0; i < categories.length; i++) {
      var c = categories[i];
      if (c && typeof c === "object" && isNovelToken(c.name || c.title)) return "novel";
    }
    return "manga";
  }

  var WIN_UA = UA_DESKTOP;
  // Chapter API: the apex host is the one that also serves the catalogue and
  // stays reachable when www.dilar.tube times out; www is kept as fallback.
  var CHAPTER_API = apiBase;
  var CHAPTER_API_ALT = "https://www.dilar.tube/api";
  var DH_CAPS = "1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17";

  function chapterHeaders(extra) {
    var out = {
      "User-Agent": WIN_UA,
      "Accept": "application/json, text/plain, */*",
      "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
      "Referer": "https://www.dilar.tube/"
    };
    if (extra) for (var k in extra) if (extra.hasOwnProperty(k)) out[k] = extra[k];
    return out;
  }

  // ==================== PURE-JS v15 CRYPTO (no app changes needed) ====================
  // Self-contained AES-ECB + P-256 ECDH + SIV glue. Uses only generic bridge
  // ops (api.http + api.cryptoOp sha512/hmacSha512/hkdf/sha256). Verified
  // against RFC 4493/5297 vectors and live envelopes. Ephemeral keys come
  // from Math.random (single-use transport keys; documented trade-off).

  // ==================== LIMB P-256 (zero BigInt; runs on bare QuickJS) ====================
  // 16-bit limbs, doubles-exact arithmetic, NIST closed-form reduction, Jacobian
  // scalar mult. Verified element-wise against a BigInt reference implementation.
  function ecHexToF(h) {
    var f = [];
    for (var i = 0; i < 16; i++) f.push(parseInt(h.substr(h.length - 4 * (i + 1), 4), 16));
    return f;
  }
  function ecFToHex(f) {
    var s = "";
    for (var i = 15; i >= 0; i--) s += f[i].toString(16).padStart(4, "0");
    return s;
  }
  var FP = ecHexToF("FFFFFFFF00000001000000000000000000000000FFFFFFFFFFFFFFFFFFFFFFFF");
  var FGX = ecHexToF("6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296");
  var FGY = ecHexToF("4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5");
  var FGB = ecHexToF("5AC635D8AA3A93E7B3EBBD55769886BC651D06B0CC53B0F63BCE3C3E27D2604B");
  var FZERO = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  var FONE = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  function ecarry(w, n) {
    var o = w.slice();
    while (o.length < n + 1) o.push(0);
    for (var i = 0; i < n; i++) {
      var c = Math.floor(o[i] / 65536);
      o[i] -= c * 65536;
      o[i + 1] += c;
    }
    return o;
  }
  function cmpP(r) {
    for (var i = 15; i >= 0; i--) {
      if (r[i] !== FP[i]) return r[i] > FP[i] ? 1 : -1;
    }
    return 0;
  }
  function fNorm(a) {
    var t = ecarry(a.slice(), 16);
    var guard = 0;
    while (t[16] !== 0 && guard++ < 10) {
      var h = t[16];
      t[16] = 0;
      t[0] += h; t[6] -= h; t[12] -= h; t[14] += h;
      t = ecarry(t, 16);
    }
    var r = t.slice(0, 16);
    guard = 0;
    while (cmpP(r) >= 0 && guard++ < 10) {
      var b = 0;
      for (var i = 0; i < 16; i++) { r[i] -= FP[i] + b; b = 0; if (r[i] < 0) { r[i] += 65536; b = 1; } }
    }
    return r;
  }
  function fAdd(a, b) { var o = []; for (var i = 0; i < 16; i++) o.push(a[i] + b[i]); return fNorm(o); }
  function fSub(a, b) { var o = []; for (var i = 0; i < 16; i++) o.push(a[i] - b[i]); return fNorm(o); }
  function fMul(a, b) {
    var t = new Array(32).fill(0);
    for (var i = 0; i < 16; i++) for (var j = 0; j < 16; j++) {
      t[i + j] += a[i] * b[j];
      if (t[i + j] >= 8796093022208) {
        var c0 = Math.floor(t[i + j] / 65536);
        t[i + j] -= c0 * 65536;
        t[i + j + 1] += c0;
      }
    }
    for (var k = 0; k < 31; k++) {
      var c1 = Math.floor(t[k] / 65536);
      t[k] -= c1 * 65536;
      t[k + 1] += c1;
    }
    var w = [];
    for (var m = 0; m < 16; m++) w.push(t[2 * m] + t[2 * m + 1] * 65536);
    var c = w;
    var r = [
      c[0] + c[8] + c[9] - c[11] - c[12] - c[13] - c[14],
      c[1] + c[9] + c[10] - c[12] - c[13] - c[14] - c[15],
      c[2] + c[10] + c[11] - c[13] - c[14] - c[15],
      c[3] - c[8] - c[9] + 2 * c[11] + 2 * c[12] + c[13] - c[15],
      c[4] - c[9] - c[10] + 2 * c[12] + 2 * c[13] + c[14],
      c[5] - c[10] - c[11] + 2 * c[13] + 2 * c[14] + c[15],
      c[6] - c[8] - c[9] + c[13] + 3 * c[14] + 2 * c[15],
      c[7] + c[8] - c[10] - c[11] - c[12] - c[13] + 3 * c[15]
    ];
    var limbs = new Array(17).fill(0);
    for (var q = 0; q < 8; q++) {
      var lo = ((r[q] % 65536) + 65536) % 65536;
      var hi = (r[q] - lo) / 65536;
      limbs[2 * q] += lo;
      limbs[2 * q + 1] += hi;
    }
    return fNorm(limbs);
  }
  function fSqr(a) { return fMul(a, a); }
  function fIsZero(a) { for (var i = 0; i < 16; i++) if (a[i] !== 0) return false; return true; }
  function fEq(a, b) { for (var i = 0; i < 16; i++) if (a[i] !== b[i]) return false; return true; }
  function fInv(a) {
    var r = FONE.slice(), b = a.slice();
    var exp = ecHexToF("FFFFFFFF00000001000000000000000000000000FFFFFFFFFFFFFFFFFFFFFFFD");
    var started = false;
    for (var i = 15; i >= 0; i--) {
      for (var bit = 15; bit >= 0; bit--) {
        var one = (exp[i] >> bit) & 1;
        if (!started) { if (one === 0) continue; started = true; }
        r = fMul(r, r);
        if (one) r = fMul(r, b);
      }
    }
    return r;
  }
  function jDblPt(Pt) {
    if (!Pt) return null;
    var X = Pt.X, Y = Pt.Y, Z = Pt.Z;
    if (fIsZero(Y)) return null;
    var A = fMul(X, X);
    var B = fMul(Y, Y);
    var C = fMul(B, B);
    var XpB = fAdd(X, B);
    var Dm = fAdd(fSub(fSub(fMul(XpB, XpB), A), C), fSub(fSub(fMul(XpB, XpB), A), C));
    var Z2 = fMul(Z, Z), Z4 = fMul(Z2, Z2);
    var E = fMul(fSub(A, Z4), [3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    var F = fMul(E, E);
    var X3 = fSub(fSub(F, Dm), Dm);
    var Y3 = fSub(fMul(fSub(Dm, X3), E), fMul(C, [8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    var Z3 = fMul(fMul(Y, Z), [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    return { X: X3, Y: Y3, Z: Z3 };
  }
  function jAddPt(P, Q) {
    if (!P) return Q;
    if (!Q) return P;
    var X1 = P.X, Y1 = P.Y, Z1 = P.Z;
    var X2 = Q.X, Y2 = Q.Y, Z2 = Q.Z;
    var Z1Z1 = fMul(Z1, Z1), Z2Z2 = fMul(Z2, Z2);
    var U1 = fMul(X1, Z2Z2), U2 = fMul(X2, Z1Z1);
    var S1 = fMul(Y1, fMul(Z2Z2, Z2)), S2 = fMul(Y2, fMul(Z1Z1, Z1));
    if (fEq(U1, U2)) {
      if (!fEq(S1, S2)) return null;
      return jDblPt(P);
    }
    var H = fSub(U2, U1);
    var H2 = fAdd(H, H);
    var I = fMul(H2, H2);
    var J = fMul(H, I);
    var V = fMul(U1, I);
    var r2 = fSub(S2, S1);
    var r = fAdd(r2, r2);
    var X3 = fSub(fSub(fMul(r, r), J), fAdd(V, V));
    var Y3 = fSub(fMul(fSub(V, X3), r), fMul(S1, fAdd(J, J)));
    var Za = fAdd(Z1, Z2);
    var Zb = fMul(Za, Za);
    var Zc = fSub(fSub(Zb, Z1Z1), Z2Z2);
    var Zd = fMul(Zc, H);
    return { X: X3, Y: Y3, Z: Zd };
  }
  function jToAffine(Pt) {
    if (!Pt) return null;
    var Zi = fInv(Pt.Z);
    var Zi2 = fMul(Zi, Zi), Zi3 = fMul(Zi2, Zi);
    return [fMul(Pt.X, Zi2), fMul(Pt.Y, Zi3)];
  }
  function ptOnCurve(X, Y) {
    var y2 = fMul(Y, Y);
    var x2 = fMul(X, X), x3 = fMul(x2, X);
    var ax = fMul(X, [3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    return fEq(y2, fAdd(fSub(fAdd(x3, FGB), ax), FZERO));
  }
  function ecMultLimb(privHex, pxHex, pyHex) {
    var X = ecHexToF(pxHex), Y = ecHexToF(pyHex);
    if (!ptOnCurve(X, Y)) return null;
    var R = null;
    var P = { X: X, Y: Y, Z: FONE.slice() };
    var h = privHex.toLowerCase().replace(/^0x/, "");
    var bin = "";
    for (var ci = 0; ci < h.length; ci++) bin += parseInt(h.charAt(ci), 16).toString(2).padStart(4, "0");
    bin = bin.replace(/^0+(?=[01])/, "");
    for (var j = 0; j < bin.length; j++) {
      R = jDblPt(R);
      if (bin.charAt(j) === "1") R = jAddPt(R, P);
    }
    if (!R) return null;
    var A = jToAffine(R);
    if (!A) return null;
    return [ecFToHex(A[0]), ecFToHex(A[1])];
  }
  function ecBaseLimb(privHex) {
    return ecMultLimb(privHex, ecFToHex(FGX), ecFToHex(FGY));
  }
  function ecInit() {
    return true;
  }

  function hxArr(h) {
    var out = [];
    for (var i = 0; i < h.length; i += 2) out.push(parseInt(h.substr(i, 2), 16));
    return out;
  }
  function arrHx(a) {
    var s = "";
    for (var i = 0; i < a.length; i++) s += (a[i] < 16 ? "0" : "") + a[i].toString(16);
    return s;
  }
  function b64decArr(s) {
    var bin = atob(String(s).replace(/-/g, "+").replace(/_/g, "/"));
    var out = [];
    for (var i = 0; i < bin.length; i++) out.push(bin.charCodeAt(i) & 0xFF);
    return out;
  }
  function b64encArr(a) {
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    var s = "";
    var i;
    for (i = 0; i + 2 < a.length; i += 3) {
      s += chars[a[i] >> 2] + chars[((a[i] & 3) << 4) | (a[i + 1] >> 4)] +
        chars[((a[i + 1] & 15) << 2) | (a[i + 2] >> 6)] + chars[a[i + 2] & 63];
    }
    var rem = a.length - i;
    if (rem === 1) s += chars[a[i] >> 2] + chars[(a[i] & 3) << 4] + "==";
    else if (rem === 2) s += chars[a[i] >> 2] + chars[((a[i] & 3) << 4) | (a[i + 1] >> 4)] + chars[(a[i + 1] & 15) << 2] + "=";
    return s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function utf8Arr(s) {
    var out = [], i = 0;
    s = String(s);
    while (i < s.length) {
      var c = s.charCodeAt(i++);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) { out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F)); }
      else if (c >= 0xD800 && c <= 0xDBFF && i < s.length) {
        var lo = s.charCodeAt(i++);
        var cp = ((c - 0xD800) << 10) + (lo - 0xDC00) + 0x10000;
        out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
      } else out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
    }
    return out;
  }
  function concatArrs(list) {
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      for (var j = 0; j < a.length; j++) out.push(a[j]);
    }
    return out;
  }
  function u16beArr(n) { return [(n >> 8) & 0xFF, n & 0xFF]; }
  function u32beArr(n) {
    return [(n >>> 24) & 0xFF, (n >>> 16) & 0xFF, (n >>> 8) & 0xFF, n & 0xFF];
  }

  var AES_SBOX = null;
  function aesGfMul(a, b) {
    var p = 0;
    for (var i = 0; i < 8; i++) {
      if (b & 1) p ^= a;
      var hi = a & 0x80;
      a = (a << 1) & 0xFF;
      if (hi) a ^= 0x1B;
      b >>= 1;
    }
    return p;
  }
  function aesInitTables() {
    if (AES_SBOX) return;
    function rotl8(x, n) { return ((x << n) | (x >> (8 - n))) & 0xFF; }
    var s = new Array(256);
    for (var i = 0; i < 256; i++) {
      var e = 254, r = 1, b = i;
      while (e > 0) {
        if (e & 1) r = aesGfMul(r, b);
        b = aesGfMul(b, b);
        e >>= 1;
      }
      var x = (i === 0) ? 0 : r;
      var v = (x ^ rotl8(x, 1) ^ rotl8(x, 2) ^ rotl8(x, 3) ^ rotl8(x, 4) ^ 0x63) & 0xFF;
      s[i] = v;
    }
    AES_SBOX = s;
  }
  function aesExpandKey(key) {
    aesInitTables();
    var nk = key.length / 4, nr = nk + 6, rk = [];
    var i;
    for (i = 0; i < nk; i++) rk.push((key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3]);
    var rc = 1;
    for (i = nk; i < 4 * (nr + 1); i++) {
      var t = rk[i - 1];
      if (i % nk === 0) {
        t = ((AES_SBOX[(t >> 16) & 0xFF] << 24) | (AES_SBOX[(t >> 8) & 0xFF] << 16) | (AES_SBOX[t & 0xFF] << 8) | AES_SBOX[(t >> 24) & 0xFF]) ^ (rc << 24);
        rc = aesGfMul(rc, 2);
      } else if (nk > 6 && i % nk === 4) {
        t = (AES_SBOX[(t >> 24) & 0xFF] << 24) | (AES_SBOX[(t >> 16) & 0xFF] << 16) | (AES_SBOX[(t >> 8) & 0xFF] << 8) | AES_SBOX[t & 0xFF];
      }
      rk.push((rk[i - nk] ^ t) >>> 0);
    }
    return { rk: rk, rounds: nr };
  }
  function aesEcbEncBlock(ks, blk) {
    var S = AES_SBOX;
    var s0 = ((blk[0] << 24) | (blk[1] << 16) | (blk[2] << 8) | blk[3]) ^ ks.rk[0];
    var s1 = ((blk[4] << 24) | (blk[5] << 16) | (blk[6] << 8) | blk[7]) ^ ks.rk[1];
    var s2 = ((blk[8] << 24) | (blk[9] << 16) | (blk[10] << 8) | blk[11]) ^ ks.rk[2];
    var s3 = ((blk[12] << 24) | (blk[13] << 16) | (blk[14] << 8) | blk[15]) ^ ks.rk[3];
    for (var r = 1; r < ks.rounds; r++) {
      var a0 = [S[(s0 >> 24) & 0xFF], S[(s0 >> 16) & 0xFF], S[(s0 >> 8) & 0xFF], S[s0 & 0xFF]];
      var a1 = [S[(s1 >> 24) & 0xFF], S[(s1 >> 16) & 0xFF], S[(s1 >> 8) & 0xFF], S[s1 & 0xFF]];
      var a2 = [S[(s2 >> 24) & 0xFF], S[(s2 >> 16) & 0xFF], S[(s2 >> 8) & 0xFF], S[s2 & 0xFF]];
      var a3 = [S[(s3 >> 24) & 0xFF], S[(s3 >> 16) & 0xFF], S[(s3 >> 8) & 0xFF], S[s3 & 0xFF]];
      var b0 = [a0[0], a1[1], a2[2], a3[3]];
      var b1 = [a1[0], a2[1], a3[2], a0[3]];
      var b2 = [a2[0], a3[1], a0[2], a1[3]];
      var b3 = [a3[0], a0[1], a1[2], a2[3]];
      var rk = r * 4;
      s0 = mcWord(b0) ^ ks.rk[rk];
      s1 = mcWord(b1) ^ ks.rk[rk + 1];
      s2 = mcWord(b2) ^ ks.rk[rk + 2];
      s3 = mcWord(b3) ^ ks.rk[rk + 3];
    }
    var f0 = [S[(s0 >> 24) & 0xFF], S[(s0 >> 16) & 0xFF], S[(s0 >> 8) & 0xFF], S[s0 & 0xFF]];
    var f1 = [S[(s1 >> 24) & 0xFF], S[(s1 >> 16) & 0xFF], S[(s1 >> 8) & 0xFF], S[s1 & 0xFF]];
    var f2 = [S[(s2 >> 24) & 0xFF], S[(s2 >> 16) & 0xFF], S[(s2 >> 8) & 0xFF], S[s2 & 0xFF]];
    var f3 = [S[(s3 >> 24) & 0xFF], S[(s3 >> 16) & 0xFF], S[(s3 >> 8) & 0xFF], S[s3 & 0xFF]];
    var g0 = [f0[0], f1[1], f2[2], f3[3]];
    var g1 = [f1[0], f2[1], f3[2], f0[3]];
    var g2 = [f2[0], f3[1], f0[2], f1[3]];
    var g3 = [f3[0], f0[1], f1[2], f2[3]];
    var fr = ks.rounds * 4;
    var o0 = wordOf(g0) ^ ks.rk[fr];
    var o1 = wordOf(g1) ^ ks.rk[fr + 1];
    var o2 = wordOf(g2) ^ ks.rk[fr + 2];
    var o3 = wordOf(g3) ^ ks.rk[fr + 3];
    return bytesOf(o0).concat(bytesOf(o1), bytesOf(o2), bytesOf(o3));
  }
  function mcWord(col) {
    return wordOf([
      aesGfMul(col[0], 2) ^ aesGfMul(col[1], 3) ^ col[2] ^ col[3],
      col[0] ^ aesGfMul(col[1], 2) ^ aesGfMul(col[2], 3) ^ col[3],
      col[0] ^ col[1] ^ aesGfMul(col[2], 2) ^ aesGfMul(col[3], 3),
      aesGfMul(col[0], 3) ^ col[1] ^ col[2] ^ aesGfMul(col[3], 2)
    ]);
  }
  function wordOf(bytes4) {
    return ((bytes4[0] << 24) | (bytes4[1] << 16) | (bytes4[2] << 8) | bytes4[3]) >>> 0;
  }
  function bytesOf(w) {
    return [(w >>> 24) & 0xFF, (w >>> 16) & 0xFF, (w >>> 8) & 0xFF, w & 0xFF];
  }
  function cmacAes(key, data) {
    var ks = aesExpandKey(key);
    function dbl16(b) {
      var carry = 0, out = new Array(16);
      for (var i = 15; i >= 0; i--) {
        var v = b[i];
        out[i] = ((v << 1) & 0xFF) | carry;
        carry = (v >> 7) & 1;
      }
      if ((b[0] >> 7) & 1) out[15] ^= 0x87;
      return out;
    }
    function xor16(a, b) {
      var o = new Array(16);
      for (var i = 0; i < 16; i++) o[i] = a[i] ^ b[i];
      return o;
    }
    var L = aesEcbEncBlock(ks, [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]);
    var K1 = dbl16(L), K2 = dbl16(K1);
    var n = data.length === 0 ? 1 : Math.floor((data.length + 15) / 16);
    var lastC = data.length > 0 && data.length % 16 === 0;
    var x = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];
    for (var i = 0; i < n - 1; i++) x = aesEcbEncBlock(ks, xor16(x, data.slice(i * 16, i * 16 + 16)));
    var last;
    if (data.length === 0) {
      var z = [0x80,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];
      last = xor16(z, K2);
    } else if (lastC) {
      last = xor16(data.slice(data.length - 16), K1);
    } else {
      var t = data.slice((n - 1) * 16);
      var firstLen = data.length - (n - 1) * 16;
      while (t.length < 16) t.push(t.length === firstLen ? 0x80 : 0x00);
      last = xor16(t, K2);
    }
    return aesEcbEncBlock(ks, xor16(x, last));
  }
  function sivS2V(k1, headers, pt) {
    var D = cmacAes(k1, [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]);
    function dbl16(b) {
      var carry = 0, out = new Array(16);
      for (var i = 15; i >= 0; i--) {
        var v = b[i];
        out[i] = ((v << 1) & 0xFF) | carry;
        carry = (v >> 7) & 1;
      }
      if ((b[0] >> 7) & 1) out[15] ^= 0x87;
      return out;
    }
    function xor16(a, b) {
      var o = new Array(16);
      for (var i = 0; i < 16; i++) o[i] = a[i] ^ b[i];
      return o;
    }
    var h;
    for (h = 0; h < headers.length; h++) D = xor16(dbl16(D), cmacAes(k1, headers[h]));
    var T;
    if (pt.length >= 16) {
      var Tn = pt.slice();
      for (h = 0; h < 16; h++) Tn[pt.length - 16 + h] ^= D[h];
      T = cmacAes(k1, Tn);
    } else {
      var pad = pt.slice();
      while (pad.length < 16) pad.push(pad.length === pt.length ? 0x80 : 0x00);
      T = cmacAes(k1, xor16(dbl16(D), pad));
    }
    return T;
  }
  function sivCtrCrypt(k2, iv16, data) {
    var ks = aesExpandKey(k2);
    var out = new Array(data.length);
    var ctr = iv16.slice();
    var off = 0;
    while (off < data.length) {
      var block = aesEcbEncBlock(ks, ctr);
      for (var i = 0; i < 16 && off < data.length; i++, off++) out[off] = data[off] ^ block[i];
      for (var j = 15; j >= 0; j--) {
        ctr[j] = (ctr[j] + 1) & 0xFF;
        if (ctr[j] !== 0) break;
      }
    }
    return out;
  }

  // ==================== PURE-JS XChaCha20-Poly1305 (envelope v16+, no app changes) ====================
  // ChaCha20 block + HChaCha20 (32-bit ops only) + Poly1305 (26-bit limbs, zero BigInt — the app runtime lacks it entirely).
  // Verified against Node crypto vectors, noble/ciphers vectors, and live v16 envelopes.
  function xcRotl(v, n) {
    return ((v << n) | (v >>> (32 - n))) | 0;
  }
  function xcQuarter(x, a, b, c, d) {
    x[a] = (x[a] + x[b]) | 0; x[d] = xcRotl(x[d] ^ x[a], 16);
    x[c] = (x[c] + x[d]) | 0; x[b] = xcRotl(x[b] ^ x[c], 12);
    x[a] = (x[a] + x[b]) | 0; x[d] = xcRotl(x[d] ^ x[a], 8);
    x[c] = (x[c] + x[d]) | 0; x[b] = xcRotl(x[b] ^ x[c], 7);
  }
  function xcWords(bytes16, off) {
    var out = [];
    for (var i = 0; i < 4; i++) {
      out.push((bytes16[off + i * 4] | (bytes16[off + i * 4 + 1] << 8) | (bytes16[off + i * 4 + 2] << 16) | (bytes16[off + i * 4 + 3] << 24)) | 0);
    }
    return out;
  }
  function chachaBlock20(key32, nonce12, counter) {
    var k = xcWords(key32, 0).concat(xcWords(key32, 16));
    var n = xcWords(nonce12, 0).concat(xcWords(nonce12, 8));
    var st = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574,
      k[0], k[1], k[2], k[3], k[4], k[5], k[6], k[7],
      counter | 0, n[0], n[1], n[2]];
    var w = st.slice();
    for (var i = 0; i < 10; i++) {
      xcQuarter(w, 0, 4, 8, 12); xcQuarter(w, 1, 5, 9, 13);
      xcQuarter(w, 2, 6, 10, 14); xcQuarter(w, 3, 7, 11, 15);
      xcQuarter(w, 0, 5, 10, 15); xcQuarter(w, 1, 6, 11, 12);
      xcQuarter(w, 2, 7, 8, 13); xcQuarter(w, 3, 4, 9, 14);
    }
    var out = [];
    for (var j = 0; j < 16; j++) {
      var v = (w[j] + st[j]) | 0;
      out.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
    }
    return out;
  }
  function hchacha20Subkey(key32, nonce16) {
    var k = xcWords(key32, 0).concat(xcWords(key32, 16));
    var n = xcWords(nonce16, 0).concat(xcWords(nonce16, 16));
    var st = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574,
      k[0], k[1], k[2], k[3], k[4], k[5], k[6], k[7],
      n[0], n[1], n[2], n[3]];
    var w = st.slice();
    for (var i = 0; i < 10; i++) {
      xcQuarter(w, 0, 4, 8, 12); xcQuarter(w, 1, 5, 9, 13);
      xcQuarter(w, 2, 6, 10, 14); xcQuarter(w, 3, 7, 11, 15);
      xcQuarter(w, 0, 5, 10, 15); xcQuarter(w, 1, 6, 11, 12);
      xcQuarter(w, 2, 7, 8, 13); xcQuarter(w, 3, 4, 9, 14);
    }
    var out = [];
    var idx = [0, 1, 2, 3, 12, 13, 14, 15];
    for (var j = 0; j < 8; j++) {
      var v = w[idx[j]];
      out.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
    }
    return out;
  }
  function poly1305tag(key32, aad, ct) {
    var rb = key32.slice(0, 16);
    rb[3] &= 15; rb[7] &= 15; rb[11] &= 15; rb[15] &= 15;
    rb[4] &= 252; rb[8] &= 252; rb[12] &= 252;
    var R = [0, 0, 0, 0, 0];
    var i;
    for (i = 0; i < 16; i++) {
      var bit = i * 8, li = Math.floor(bit / 26), sh = bit % 26;
      R[li] |= rb[i] << sh;
      if (sh + 8 > 26 && li + 1 < 5) R[li + 1] |= rb[i] >>> (26 - sh);
    }
    for (i = 0; i < 5; i++) R[i] &= 0x3ffffff;
    var S = key32.slice(16, 32);
    var h = [0, 0, 0, 0, 0];
    function mulmod(a, b) {
      var t = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      var x, y;
      for (x = 0; x < 5; x++) for (y = 0; y < 5; y++) {
        t[x + y] += a[x] * b[y];
        var k = x + y;
        while (t[k] >= 67108864 && k < 9) {
          var cc = Math.floor(t[k] / 67108864);
          t[k] -= cc * 67108864;
          t[k + 1] += cc;
          k++;
        }
      }
      for (x = 0; x < 9; x++) {
        var c2 = Math.floor(t[x] / 67108864);
        t[x] -= c2 * 67108864;
        t[x + 1] = (t[x + 1] || 0) + c2;
      }
      for (x = 9; x >= 5; x--) {
        if (t[x]) {
          t[x - 5] += t[x] * 5;
          t[x] = 0;
        }
      }
      for (x = 0; x < 5; x++) {
        var c3 = Math.floor(t[x] / 67108864);
        t[x] -= c3 * 67108864;
        t[x + 1] += c3;
      }
      if (t[5]) { t[0] += t[5] * 5; t[5] = 0; }
      var c4 = Math.floor(t[0] / 67108864);
      t[0] -= c4 * 67108864;
      t[1] += c4;
      return [t[0], t[1], t[2], t[3], t[4]];
    }
    function addmod(a, b) {
      var o = [0, 0, 0, 0, 0], c = 0;
      for (var m = 0; m < 5; m++) {
        var v = a[m] + b[m] + c;
        o[m] = v % 67108864;
        c = Math.floor(v / 67108864);
      }
      o[0] += c * 5;
      var c2 = Math.floor(o[0] / 67108864);
      o[0] -= c2 * 67108864;
      o[1] += c2;
      return o;
    }
    function absorb(msg) {
      for (var off = 0; off < msg.length; off += 16) {
        var blk = msg.slice(off, off + 16);
        var t = [0, 0, 0, 0, 0];
        for (var k = 0; k < blk.length; k++) {
          var bit = k * 8, li = Math.floor(bit / 26), sh = bit % 26;
          t[li] |= blk[k] << sh;
          if (sh + 8 > 26 && li + 1 < 5) t[li + 1] |= blk[k] >>> (26 - sh);
        }
        for (var q = 0; q < 5; q++) t[q] &= 0x3ffffff;
        t[4] |= (1 << 24);
        h = addmod(h, t);
        h = mulmod(h, R);
      }
    }
    absorb(aad);
    absorb(ct);
    var lb = [];
    var lens = [aad.length, ct.length];
    for (var li = 0; li < 2; li++) {
      var vv = lens[li];
      for (var b = 0; b < 8; b++) {
        lb.push(vv % 256);
        vv = Math.floor(vv / 256);
      }
    }
    absorb(lb);
    var hb = [];
    for (var g = 0; g < 16; g++) {
      var bit = g * 8, li = Math.floor(bit / 26), sh = bit % 26;
      var byte = (h[li] >>> sh) & 255;
      if (sh + 8 > 26 && li + 1 < 5) byte |= (h[li + 1] << (26 - sh)) & 255;
      hb.push(byte);
    }
    var out = [];
    var cy = 0;
    for (var o = 0; o < 16; o++) {
      var s2 = hb[o] + S[o] + cy;
      out.push(s2 & 255);
      cy = s2 >= 256 ? 1 : 0;
    }
    return out;
  }
  function xchachaOpen(key32, nonce24, aad, msg) {
    var subkey = hchacha20Subkey(key32, nonce24.slice(0, 16));
    var nonce12 = [0, 0, 0, 0].concat(nonce24.slice(16, 24));
    var ct = msg.slice(0, msg.length - 16);
    var tag = msg.slice(msg.length - 16);
    var ks0 = chachaBlock20(subkey, nonce12, 0);
    var pt = [];
    var ctr = 1, off, i;
    for (off = 0; off < ct.length; off += 64) {
      var ks = chachaBlock20(subkey, nonce12, ctr++);
      for (i = 0; i < 64 && off + i < ct.length; i++) pt.push(ct[off + i] ^ ks[i]);
    }
    var mac = poly1305tag(ks0.slice(0, 32), aad, ct);
    var diff = 0;
    for (var j = 0; j < 16; j++) diff |= (mac[j] ^ tag[j]);
    if (diff !== 0) return null;
    return pt;
  }

  // ==================== PURE-JS v17 CRYPTO (XSalsa20-Poly1305) ====================
  // NaCl secretbox exactly as the site uses it: box = tag(16) || ciphertext and
  // the MAC covers the ciphertext only (no AAD, no length prefix). 32-bit ops
  // only (no BigInt) so it runs on the app's bare QuickJS runtime.
  function xsRotl(x, n) { return ((x << n) | (x >>> (32 - n))) | 0; }
  var XS_SIGMA = [0x61707865 | 0, 0x3320646e | 0, 0x79622d32 | 0, 0x6b206574 | 0];
  function xsLeWords(bytes) {
    var w = [];
    for (var i = 0; i + 4 <= bytes.length; i += 4) {
      w.push((bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)) | 0);
    }
    return w;
  }
  function xsWordsLeBytes(w, n) {
    var out = new Array(n * 4);
    for (var i = 0; i < n; i++) {
      var v = w[i] | 0, o = i * 4;
      out[o] = v & 255;
      out[o + 1] = (v >>> 8) & 255;
      out[o + 2] = (v >>> 16) & 255;
      out[o + 3] = (v >>> 24) & 255;
    }
    return out;
  }
  function xsSalsaRounds(x) {
    var E = x[0], C = x[1], A = x[2], k = x[3], O = x[4], L = x[5], H = x[6], j = x[7],
      W = x[8], U = x[9], B = x[10], I = x[11], D = x[12], T = x[13], z = x[14], N = x[15];
    for (var r = 0; r < 10; r++) {
      O ^= xsRotl(E + D | 0, 7); W ^= xsRotl(O + E | 0, 9); D ^= xsRotl(W + O | 0, 13); E ^= xsRotl(D + W | 0, 18);
      U ^= xsRotl(L + C | 0, 7); T ^= xsRotl(U + L | 0, 9); C ^= xsRotl(T + U | 0, 13); L ^= xsRotl(C + T | 0, 18);
      z ^= xsRotl(B + H | 0, 7); A ^= xsRotl(z + B | 0, 9); H ^= xsRotl(A + z | 0, 13); B ^= xsRotl(H + A | 0, 18);
      k ^= xsRotl(N + I | 0, 7); j ^= xsRotl(k + N | 0, 9); I ^= xsRotl(j + k | 0, 13); N ^= xsRotl(I + j | 0, 18);
      C ^= xsRotl(E + k | 0, 7); A ^= xsRotl(C + E | 0, 9); k ^= xsRotl(A + C | 0, 13); E ^= xsRotl(k + A | 0, 18);
      H ^= xsRotl(L + O | 0, 7); j ^= xsRotl(H + L | 0, 9); O ^= xsRotl(j + H | 0, 13); L ^= xsRotl(O + j | 0, 18);
      I ^= xsRotl(B + U | 0, 7); W ^= xsRotl(I + B | 0, 9); U ^= xsRotl(W + I | 0, 13); B ^= xsRotl(U + W | 0, 18);
      D ^= xsRotl(N + z | 0, 7); T ^= xsRotl(D + N | 0, 9); z ^= xsRotl(T + D | 0, 13); N ^= xsRotl(z + T | 0, 18);
    }
    x[0] = E; x[1] = C; x[2] = A; x[3] = k; x[4] = O; x[5] = L; x[6] = H; x[7] = j;
    x[8] = W; x[9] = U; x[10] = B; x[11] = I; x[12] = D; x[13] = T; x[14] = z; x[15] = N;
  }
  // Salsa20 block: nonce at words 6/7, counter at 8/9 (noble "counterRight").
  function xsSalsaBlock(kw, n8, ctr) {
    var x = new Array(16);
    x[0] = XS_SIGMA[0]; x[1] = kw[0]; x[2] = kw[1]; x[3] = kw[2]; x[4] = kw[3];
    x[5] = XS_SIGMA[1];
    x[6] = n8[0] | 0; x[7] = n8[1] | 0;
    x[8] = ctr | 0; x[9] = Math.floor(ctr / 4294967296) | 0;
    x[10] = XS_SIGMA[2]; x[11] = kw[4]; x[12] = kw[5]; x[13] = kw[6]; x[14] = kw[7];
    x[15] = XS_SIGMA[3];
    var input = x.slice();
    xsSalsaRounds(x);
    for (var i = 0; i < 16; i++) x[i] = (x[i] + input[i]) | 0;
    return xsWordsLeBytes(x, 16);
  }
  function xsHsalsa20(key32, nonce16) {
    var kw = xsLeWords(key32), nw = xsLeWords(nonce16);
    var x = new Array(16);
    x[0] = XS_SIGMA[0]; x[1] = kw[0]; x[2] = kw[1]; x[3] = kw[2]; x[4] = kw[3];
    x[5] = XS_SIGMA[1]; x[6] = nw[0]; x[7] = nw[1]; x[8] = nw[2]; x[9] = nw[3];
    x[10] = XS_SIGMA[2]; x[11] = kw[4]; x[12] = kw[5]; x[13] = kw[6]; x[14] = kw[7];
    x[15] = XS_SIGMA[3];
    xsSalsaRounds(x);
    return xsWordsLeBytes([x[0], x[5], x[10], x[15], x[6], x[7], x[8], x[9]], 8);
  }
  function xsKeystream(key32, nonce24, length) {
    var kw = xsLeWords(xsHsalsa20(key32, nonce24.slice(0, 16)));
    var n8 = xsLeWords(nonce24.slice(16, 24));
    var out = [], off = 0, ctr = 0;
    while (off < length) {
      var blk = xsSalsaBlock(kw, n8, ctr++);
      for (var i = 0; i < 64 && off < length; i++, off++) out.push(blk[i]);
    }
    return out;
  }
  // Poly1305 (noble/NaCl semantics): full blocks carry the 2^128 bit, the final
  // partial block is padded with 0x01 and carries no 2^128 bit.
  function poly1305SecretTag(key32, msg) {
    var rb = key32.slice(0, 16);
    rb[3] &= 15; rb[7] &= 15; rb[11] &= 15; rb[15] &= 15;
    rb[4] &= 252; rb[8] &= 252; rb[12] &= 252;
    var R = [0, 0, 0, 0, 0], i;
    for (i = 0; i < 16; i++) {
      var bit = i * 8, li = (bit / 26) | 0, sh = bit % 26;
      R[li] |= rb[i] << sh;
      if (sh + 8 > 26 && li + 1 < 5) R[li + 1] |= rb[i] >>> (26 - sh);
    }
    for (i = 0; i < 5; i++) R[i] &= 0x3ffffff;
    var S = key32.slice(16, 32);
    var h = [0, 0, 0, 0, 0];
    function mulmod(a, b) {
      var t = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], x, y, c;
      for (x = 0; x < 5; x++) {
        for (y = 0; y < 5; y++) {
          var k = x + y;
          t[k] += a[x] * b[y];
          c = Math.floor(t[k] / 67108864);
          t[k] -= c * 67108864;
          t[k + 1] += c;
        }
      }
      for (x = 9; x >= 5; x--) { t[x - 5] += t[x] * 5; t[x] = 0; }
      for (var it = 0; it < 3; it++) {
        c = Math.floor(t[4] / 67108864);
        t[4] -= c * 67108864;
        t[0] += c * 5;
        for (x = 0; x < 4; x++) {
          c = Math.floor(t[x] / 67108864);
          t[x] -= c * 67108864;
          t[x + 1] += c;
        }
      }
      var g = [0, 0, 0, 0, 0], carry = 0, v;
      v = t[0] + 5; g[0] = v % 67108864; carry = (v - g[0]) / 67108864;
      for (x = 1; x < 5; x++) {
        v = t[x] + carry; g[x] = v % 67108864; carry = (v - g[x]) / 67108864;
      }
      if (carry) { for (x = 0; x < 5; x++) t[x] = g[x]; }
      return t;
    }
    function addmod(a, b) {
      var o = [0, 0, 0, 0, 0], c = 0;
      for (var m = 0; m < 5; m++) {
        var v = a[m] + b[m] + c;
        o[m] = v % 67108864;
        c = (v - o[m]) / 67108864;
      }
      o[0] += c * 5;
      var c2 = Math.floor(o[0] / 67108864);
      o[0] -= c2 * 67108864;
      o[1] += c2;
      return o;
    }
    for (var off = 0; off < msg.length; off += 16) {
      var blk = msg.slice(off, off + 16);
      var t = [0, 0, 0, 0, 0];
      for (var k2 = 0; k2 < blk.length; k2++) {
        var b = k2 * 8, li2 = (b / 26) | 0, sh2 = b % 26;
        t[li2] |= blk[k2] << sh2;
        if (sh2 + 8 > 26 && li2 + 1 < 5) t[li2 + 1] |= blk[k2] >>> (26 - sh2);
      }
      for (var q = 0; q < 5; q++) t[q] &= 0x3ffffff;
      if (blk.length === 16) {
        t[4] |= 1 << 24;
      } else {
        var pb = blk.length * 8, pli = (pb / 26) | 0, psh = pb % 26;
        t[pli] |= 1 << psh;
        if (psh + 1 > 26 && pli + 1 < 5) t[pli + 1] |= 1 >>> (26 - psh);
      }
      h = addmod(h, t);
      h = mulmod(h, R);
    }
    var hb = [];
    for (var g2 = 0; g2 < 16; g2++) {
      var bit2 = g2 * 8, li3 = (bit2 / 26) | 0, sh3 = bit2 % 26;
      var byte = (h[li3] >>> sh3) & 255;
      if (sh3 + 8 > 26 && li3 + 1 < 5) byte |= (h[li3 + 1] << (26 - sh3)) & 255;
      hb.push(byte);
    }
    var out = [], cy = 0;
    for (var o2 = 0; o2 < 16; o2++) {
      var s2 = hb[o2] + S[o2] + cy;
      out.push(s2 & 255);
      cy = s2 >= 256 ? 1 : 0;
    }
    return out;
  }
  function xsalsaOpen(key32, nonce24, box) {
    if (!box || box.length < 16) return null;
    var tag = box.slice(0, 16);
    var ct = box.slice(16);
    var stream = xsKeystream(key32, nonce24, ct.length + 32);
    var want = poly1305SecretTag(stream.slice(0, 32), ct);
    var diff = 0;
    for (var i = 0; i < 16; i++) diff |= want[i] ^ tag[i];
    if (diff !== 0) return null;
    var pt = new Array(ct.length);
    for (var j = 0; j < ct.length; j++) pt[j] = ct[j] ^ stream[32 + j];
    return pt;
  }

  // ==================== VERSION REGISTRY (source-only future-proofing) ====================
  // Envelope `v` selects the opener; unknown versions trial newest-first. Each
  // opener is cryptographically self-verifying (SIV/AEAD tag), so trials cannot
  // false-positive. Adding a future version = one opener + one registry line.
  // v17: XSalsa20-Poly1305, HKDF-SHA256(56B); the page list sits in an
  //      AES-GCM "assets_enc" sub-payload instead of inline (verified live).
  // v16: XChaCha20-Poly1305, HKDF-SHA384(56B), unlock-token-first flow (verified live).
  // v15: AES-SIV, HKDF-SHA512(76B) (proven, kept for rollback envelopes).
  // v12 and older: legacy native bridge api.dilarChapter (app-side, frozen).
  var unlockCache = {};
  var unlockTick = 0;

  function unlockNow() {
    if (typeof Date !== "undefined" && Date.now) return Date.now();
    unlockTick++;
    return unlockTick * 60000;
  }

  async function dilarUnlockToken(relId, force, pubB64) {
    var now = unlockNow();
    var hit = unlockCache[relId];
    if (!force && hit && hit.exp > now) return hit.token;
    var extra = { "Content-Type": "application/json" };
    if (pubB64) {
      extra["X-Crypto-Caps"] = DH_CAPS;
      extra["X-DH-Pub"] = pubB64;
    }
    var ru = await httpJson(CHAPTER_API + "/chapters/" + relId + "/unlock/free", {
      method: "POST",
      headers: chapterHeaders(extra),
      body: "{}"
    });
    var token = "";
    try {
      token = JSON.parse((ru && ru.body) || "{}").token || "";
    } catch (e) {}
    if (!token) throw new Error("no-token");
    var keys = Object.keys(unlockCache);
    if (keys.length >= 40) unlockCache = {};
    unlockCache[relId] = { token: String(token), exp: now + 1500000 };
    return String(token);
  }

  function decToPages(dec) {
    if (dec && dec.free_pass_required === true) return { freePass: true };
    var pages = (dec && (dec.pages || dec.webp_pages)) || [];
    var sk = (dec && dec.storage_key) || "", mt = (dec && dec.media_token) || "";
    var out = [];
    for (var p = 0; p < pages.length; p++) {
      var f = pages[p].url || pages[p].webp_url || "";
      if (f) out.push(baseUrl + "/uploads/releases/" + sk + "/hq/" + f + "?t=" + mt);
    }
    if (dec && dec.content && !out.length) return { textContent: String(dec.content) };
    return { imageUrls: out };
  }

  async function dilarJsOpenV16(url, H, privHex, pubRaw) {
    var r = await httpJson(url, { method: "GET", headers: H });
    if (!r || !r.ok) throw new Error("HTTP " + (r ? r.status : 0));
    var env = JSON.parse(r.body || "{}");
    if (!env || typeof env.ct !== "string") throw new Error("bad-envelope");
    var epk = b64decArr(env.epk), ivb = b64decArr(env.iv);
    var ct = b64decArr(env.ct), tag = b64decArr(env.tag);
    var e = String(env.e);
    var S = ecMultLimb(privHex, arrHx(epk.slice(1, 33)), arrHx(epk.slice(33, 65)));
    if (!S) throw new Error("bad-shared");
    var sharedHex = S[0];
    var saltHex = await api.cryptoOp("hmacSha384",
      arrHx(concatArrs([u16beArr(epk.length), epk])),
      { key: arrHx(concatArrs([pubRaw, ivb])) });
    var infoDigHex = await api.cryptoOp("sha384",
      arrHx(concatArrs([u16beArr(ivb.length), ivb, u16beArr(epk.length), epk])), {});
    var infoB64 = b64encArr(hxArr(infoDigHex)).slice(0, 22);
    var infoStr = "dilar.response.ecies.v16|" + e + "|" + infoB64;
    var derivedHex = await api.cryptoOp("hkdf", sharedHex,
      { salt: saltHex, info: arrHx(utf8Arr(infoStr)), hash: "sha384", length: 56 });
    var key32 = hxArr(derivedHex.slice(0, 64));
    var nonce24 = hxArr(derivedHex.slice(64, 112));
    var T = hxArr(await api.cryptoOp("sha256",
      arrHx(concatArrs([
        u16beArr(24), utf8Arr("dilar.response.ecies.v16"),
        u16beArr(2), utf8Arr("16"), u16beArr(e.length), utf8Arr(e),
        u16beArr(epk.length), epk, u16beArr(ivb.length), ivb,
        u16beArr(4), u32beArr(ct.length)
      ])), {}));
    var pt = xchachaOpen(key32, nonce24, T, ct.concat(tag));
    if (!pt) throw new Error("xchacha-mismatch");
    var dec = JSON.parse(new TextDecoder().decode(new Uint8Array(pt)));
    return decToPages(dec);
  }

  // v17 opener: XSalsa20-Poly1305 envelope. The page list is not inline any
  // more - it sits in an AES-GCM "assets_enc" sub-payload keyed by the unlock
  // token + media token.
  async function dilarJsOpenV17(url, H, privHex, pubRaw, unlockToken) {
    var r = await httpJson(url, { method: "GET", headers: H });
    if (!r || !r.ok) throw new Error("HTTP " + (r ? r.status : 0));
    var env = JSON.parse(r.body || "{}");
    if (!env || Number(env.v) !== 17) throw new Error("not-v17");
    var epk = b64decArr(env.epk), ivb = b64decArr(env.iv);
    var ct = b64decArr(env.ct), tag = b64decArr(env.tag);
    var e = String(env.e);
    var S = ecMultLimb(privHex, arrHx(epk.slice(1, 33)), arrHx(epk.slice(33, 65)));
    if (!S) throw new Error("bad-shared");
    var sharedHex = S[0];
    // salt = HMAC-SHA256(key = epk || ourPub, msg = u16be(len(iv)) || iv)
    var saltHex = await api.cryptoOp("hmacSha256",
      arrHx(concatArrs([u16beArr(ivb.length), ivb])),
      { key: arrHx(concatArrs([epk, pubRaw])) });
    // info digest = SHA-256(u16be||label || u16be||"17" || u16be||epoch || u16be||epk || u16be||iv)
    var epoch = String(Number(env.e));
    var infoDigHex = await api.cryptoOp("sha256",
      arrHx(concatArrs([
        u16beArr(24), utf8Arr("dilar.response.ecies.v17"),
        u16beArr(2), utf8Arr("17"),
        u16beArr(epoch.length), utf8Arr(epoch),
        u16beArr(epk.length), epk,
        u16beArr(ivb.length), ivb
      ])), {});
    var infoStr = "dilar.response.ecies.v17|" + e + "|" + b64encArr(hxArr(infoDigHex));
    var derivedHex = await api.cryptoOp("hkdf", sharedHex,
      { salt: saltHex, info: arrHx(utf8Arr(infoStr)), hash: "sha256", length: 56 });
    var key32 = hxArr(derivedHex.slice(0, 64));
    var nonce24 = hxArr(derivedHex.slice(64, 112));
    // sivLeading: the tag comes first in the envelope box
    var pt = xsalsaOpen(key32, nonce24, tag.concat(ct));
    if (!pt) throw new Error("xsalsa-mismatch");
    var payload = JSON.parse(new TextDecoder().decode(new Uint8Array(pt)));
    var dec = payload;
    // v17 payload: the page list lives in an AES-GCM "assets_enc" sub-payload
    if (payload && payload.assets_enc && typeof api.aesGcmDecrypt === "function") {
      var ae = payload.assets_enc;
      var akeyHex = await api.cryptoOp("hkdf",
        arrHx(utf8Arr(String(unlockToken || "") + "|" + String(payload.media_token || ""))),
        {
          salt: arrHx(b64decArr(ae.s)),
          info: arrHx(utf8Arr("dilar.media.payload.v1|" + ae.e)),
          hash: "sha256",
          length: 32
        });
      var assets = await api.aesGcmDecrypt(
        arrHx(b64decArr(ae.iv)) + ":" + arrHx(b64decArr(ae.ct)) + ":" + arrHx(b64decArr(ae.tag)),
        akeyHex, "");
      if (assets && typeof assets === "object") {
        dec = {
          pages: assets.pages || payload.pages,
          webp_pages: assets.webp_pages || payload.webp_pages,
          storage_key: assets.storage_key || payload.storage_key,
          media_token: payload.media_token || assets.media_token,
          content: payload.content
        };
      }
    }
    return decToPages(dec);
  }

  async function dilarJsHandshakeV17(relId) {
    if (!ecInit()) throw new Error("no-bigint");
    if (typeof api.http !== "function" || typeof api.cryptoOp !== "function") {
      throw new Error("no-bridge");
    }
    var priv = [];
    for (var i = 0; i < 32; i++) priv.push(Math.floor(Math.random() * 256));
    var privHex = arrHx(priv);
    var pubPt = ecBaseLimb(privHex);
    if (!pubPt) throw new Error("bad-key");
    var pubRaw = hxArr("04" + pubPt[0] + pubPt[1]);
    var pubB64 = b64encArr(pubRaw);
    var token = await dilarUnlockToken(relId, false, pubB64);
    var H = chapterHeaders({
      "X-Crypto-Caps": DH_CAPS,
      "X-DH-Pub": pubB64,
      "X-Unlock-Free-Chapter": token
    });
    var opened = await dilarJsOpenV17(CHAPTER_API + "/chapters/" + relId, H, privHex, pubRaw, token);
    if (opened && opened.freePass === true) {
      delete unlockCache[relId];
      token = await dilarUnlockToken(relId, true, pubB64);
      H["X-Unlock-Free-Chapter"] = token;
      opened = await dilarJsOpenV17(CHAPTER_API + "/chapters/" + relId, H, privHex, pubRaw, token);
      if (opened && opened.freePass === true) throw new Error("locked");
    }
    if (opened && !opened.freePass && !(opened.imageUrls && opened.imageUrls.length) && !opened.textContent) {
      delete unlockCache[relId];
      try {
        token = await dilarUnlockToken(relId, true, pubB64);
        H["X-Unlock-Free-Chapter"] = token;
        var retry = await dilarJsOpenV17(CHAPTER_API + "/chapters/" + relId, H, privHex, pubRaw, token);
        if (retry && ((retry.imageUrls && retry.imageUrls.length) || retry.textContent)) return retry;
      } catch (e2) {}
    }
    return opened;
  }

  async function dilarJsHandshakeV16(relId) {
    if (!ecInit()) throw new Error("no-bigint");
    if (typeof api.http !== "function" || typeof api.cryptoOp !== "function") {
      throw new Error("no-bridge");
    }
    var priv = [];
    for (var i = 0; i < 32; i++) priv.push(Math.floor(Math.random() * 256));
    var privHex = arrHx(priv);
    var pubPt = ecBaseLimb(privHex);
    if (!pubPt) throw new Error("bad-key");
    var pubRaw = hxArr("04" + pubPt[0] + pubPt[1]);
    var pubB64 = b64encArr(pubRaw);
    var token = await dilarUnlockToken(relId, false, pubB64);
    var H = chapterHeaders({
      "X-Crypto-Caps": DH_CAPS,
      "X-DH-Pub": pubB64,
      "X-Unlock-Free-Chapter": token
    });
    var opened = await dilarJsOpenV16(CHAPTER_API + "/chapters/" + relId, H, privHex, pubRaw);
    if (opened && opened.freePass === true) {
      delete unlockCache[relId];
      token = await dilarUnlockToken(relId, true, pubB64);
      H["X-Unlock-Free-Chapter"] = token;
      opened = await dilarJsOpenV16(CHAPTER_API + "/chapters/" + relId, H, privHex, pubRaw);
      if (opened && opened.freePass === true) throw new Error("locked");
    }
    if (opened && !opened.freePass && !(opened.imageUrls && opened.imageUrls.length) && !opened.textContent) {
      delete unlockCache[relId];
      try {
        token = await dilarUnlockToken(relId, true, pubB64);
        H["X-Unlock-Free-Chapter"] = token;
        var retry = await dilarJsOpenV16(CHAPTER_API + "/chapters/" + relId, H, privHex, pubRaw);
        if (retry && ((retry.imageUrls && retry.imageUrls.length) || retry.textContent)) return retry;
      } catch (e2) {}
    }
    return opened;
  }

  async function dilarJsHandshake(relId) {
    var lastErr = null;
    try {
      return await dilarJsHandshakeV17(relId);
    } catch (e) {
      lastErr = e;
    }
    try {
      return await dilarJsHandshakeV16(relId);
    } catch (e2) {
      lastErr = e2;
    }
    try {
      return await dilarJsHandshakeV15(relId);
    } catch (e3) {
      lastErr = e3;
    }
    throw lastErr || new Error("empty");
  }

  async function dilarJsHandshakeV15(relId) {
    if (!ecInit()) throw new Error("no-bigint");
    if (typeof api.http !== "function" || typeof api.cryptoOp !== "function") {
      throw new Error("no-bridge");
    }
    var priv = [];
    for (var i = 0; i < 32; i++) priv.push(Math.floor(Math.random() * 256));
    var privHex = arrHx(priv);
    var pubPt = ecBaseLimb(privHex);
    if (!pubPt) throw new Error("bad-key");
    var pubRaw = hxArr("04" + pubPt[0] + pubPt[1]);
    var pubB64 = b64encArr(pubRaw);
    var H = chapterHeaders({
      "X-Crypto-Caps": DH_CAPS,
      "X-DH-Pub": pubB64
    });
    var opened = await dilarJsOpen(CHAPTER_API + "/chapters/" + relId, H, privHex, pubRaw);
    if (opened.freePass === true) {
      var ru = await httpJson(CHAPTER_API + "/chapters/" + relId + "/unlock/free", {
        method: "POST",
        headers: chapterHeaders({ "Content-Type": "application/json" }),
        body: "{}"
      });
      var token = "";
      try {
        token = JSON.parse((ru && ru.body) || "{}").token || "";
      } catch (e) {}
      if (!token) throw new Error("no-token");
      H["X-Unlock-Free-Chapter"] = String(token);
      opened = await dilarJsOpen(CHAPTER_API + "/chapters/" + relId, H, privHex, pubRaw);
    }
    return opened;
  }

  async function dilarJsOpen(url, H, privHex, pubRaw) {
    var r = await httpJson(url, { method: "GET", headers: H });
    if (!r || !r.ok) throw new Error("HTTP " + (r ? r.status : 0));
    var env = JSON.parse(r.body || "{}");
    if (!env || typeof env.ct !== "string") throw new Error("bad-envelope");
    var epk = b64decArr(env.epk), ivb = b64decArr(env.iv);
    var ct = b64decArr(env.ct), tag = b64decArr(env.tag);
    var e = String(env.e);
    var S = ecMultLimb(privHex, arrHx(epk.slice(1, 33)), arrHx(epk.slice(33, 65)));
    if (!S) throw new Error("bad-shared");
    var sharedHex = S[0];
    var saltHex = await api.cryptoOp("hmacSha512",
      arrHx(concatArrs([u16beArr(pubRaw.length), pubRaw, u16beArr(epk.length), epk])),
      { key: arrHx(ivb) });
    var infoDigHex = await api.cryptoOp("sha512",
      arrHx(concatArrs([u16beArr(ivb.length), ivb, u16beArr(epk.length), epk])), {});
    var infoB64 = b64encArr(hxArr(infoDigHex)).slice(0, 22);
    var infoStr = "dilar.response.ecies.v15|" + e + "|" + infoB64;
    var derivedHex = await api.cryptoOp("hkdf", sharedHex,
      { salt: saltHex, info: arrHx(utf8Arr(infoStr)), hash: "sha512", length: 76 });
    var key64 = hxArr(derivedHex.slice(0, 128));
    var nonce12 = hxArr(derivedHex.slice(128, 152));
    var T = hxArr(await api.cryptoOp("sha256",
      arrHx(concatArrs([
        u16beArr(24), utf8Arr("dilar.response.ecies.v15"),
        u16beArr(2), utf8Arr("15"), u16beArr(e.length), utf8Arr(e),
        u16beArr(epk.length), epk, u16beArr(ivb.length), ivb,
        u16beArr(4), u32beArr(ct.length)
      ])), {}));
    var K1 = key64.slice(0, 32), K2 = key64.slice(32, 64);
    var siv = tag, c = ct;
    var iv = siv.slice();
    iv[8] &= 0x7F;
    iv[12] &= 0x7F;
    var pt = sivCtrCrypt(K2, iv, c);
    var chk = sivS2V(K1, [T, nonce12], pt);
    for (var i = 0; i < 16; i++) {
      if (chk[i] !== siv[i]) throw new Error("siv-mismatch");
    }
    var text = new TextDecoder().decode(new Uint8Array(pt));
    var dec = JSON.parse(text);
    if (dec.free_pass_required === true) return { freePass: true };
    var pages = dec.pages || dec.webp_pages || [];
    var sk = dec.storage_key || "", mt = dec.media_token || "";
    var out = [];
    for (var p = 0; p < pages.length; p++) {
      var f = pages[p].url || pages[p].webp_url || "";
      if (f) out.push(baseUrl + "/uploads/releases/" + sk + "/hq/" + f + "?t=" + mt);
    }
    if (dec.content && !out.length) return { textContent: String(dec.content) };
    return { imageUrls: out };
  }

  function getSeriesId(url) {
    var match = String(url || "").match(/\/(?:series|reader|novel|chapter)\/(\d+)/);
    return match ? match[1] : "";
  }

  function getRelId(url) {
    var match = String(url || "").match(/\/chapters\/(\d+)/);
    if (match) return match[1];
    var m2 = String(url || "").match(/\/(?:reader|chapter)\/.*?(\d+)(?:[^\d]|$)/);
    return m2 ? m2[1] : String(url || "").replace(/[^\d]/g, "");
  }

  function toChapter(ch) {
    var releases = Array.isArray(ch.releases) ? ch.releases : [];
    if (!releases.length) return null;
    var relId = String(releases[0].id || "");
    if (!relId) return null;
    var number = formatChapter(ch.chapter || "0");
    var title = String(ch.title || "").trim();
    if (!title) title = "الفصل " + number;
    return {
      number: number,
      title: title,
      views: 0,
      url: apiBase + "/chapters/" + relId,
      isLocked: false,
      date: String(ch.created_at || "")
    };
  }

  return {
    requiresCloudflare: false,

    async getHomepageManga(args) {
      return this.getFilteredManga(args || {});
    },

    async search(args) {
      try {
        var query = (args && args.query) || "";
        var page = (args && args.page) || 1;
        var data = await getJson(apiBase + "/series" + buildQuery({ page: page, title: query }));
        var series = Array.isArray(data.series) ? data.series : [];
        return series.map(toManga).filter(function (x) { return !!x; });
      } catch (e) {
        return [];
      }
    },

    async getFilteredManga(args) {
      try {
        var page = (args && args.page) || 1;
        var data = await getJson(apiBase + "/series" + buildQuery({ page: page }));
        var series = Array.isArray(data.series) ? data.series : [];
        return series.map(toManga).filter(function (x) { return !!x; });
      } catch (e) {
        return [];
      }
    },

    async getMangaDetails(args) {
      var url = (args && args.url) || "";
      var id = getSeriesId(url);
      if (!id) throw new Error("Could not find series id in: " + url);

      var data = await getJson(apiBase + "/series/" + id);
      var series = data.series || data;

      var chData = {};
      try {
        chData = await getJson(apiBase + "/series/" + id + "/chapters");
      } catch (e) { }

      var rawChapters = Array.isArray(chData.chapters) ? chData.chapters : [];
      var chapters = [];
      for (var i = 0; i < rawChapters.length; i++) {
        var ch = toChapter(rawChapters[i]);
        if (ch) chapters.push(ch);
      }
      chapters.sort(function (a, b) {
        return (parseFloat(b.number) || 0) - (parseFloat(a.number) || 0);
      });

      var rawGenres = Array.isArray(series.categories) ? series.categories : [];
      var genres = [];
      for (var gi = 0; gi < rawGenres.length; gi++) {
        var name = String((rawGenres[gi] && (rawGenres[gi].name || rawGenres[gi].title)) || "").trim();
        if (name) genres.push(name);
      }

      var type = detectContentType(series);

      return {
        title: String(series.title || "").trim(),
        coverUrl: coverUrl(String(series.id || id), String(series.cover || "")),
        description: String(series.summary || series.description || "").trim(),
        genres: genres,
        chapters: chapters,
        originalUrl: url,
        hasMoreChapters: false,
        lastFetchedPage: 1,
        contentType: type
      };
    },

    async getChapterPages(args) {
      var relId = getRelId(args && args.url);
      if (!relId) return [];

      // 1. Preferred: pure-JS v15 (no app changes needed; works on the
      // current released runtime via generic api.http + api.cryptoOp).
      try {
        var js = await dilarJsHandshake(relId);
        if (js && js.imageUrls && js.imageUrls.length) return js.imageUrls;
      } catch (e0) { }

      // 2. Legacy native Dart bridge (v12-era; kept as fallback).
      if (typeof api.dilarChapter === "function") {
        try {
          var res = await api.dilarChapter(relId);
          if (res && res.imageUrls && res.imageUrls.length) {
            return res.imageUrls;
          }
        } catch (e) { }
      }

      // 3. Headless browser fallback
      if (typeof api.browser === "function") {
        try {
          var html = await api.browser(baseUrl + "/reader/" + relId, { waitForSelector: "img", timeoutSeconds: 8 });
          if (html) {
            var urls = [];
            var re = /https:\/\/dilar\.tube\/uploads\/releases\/[^"']+\/hq\/[^"']+/g;
            var m;
            while ((m = re.exec(html)) !== null) {
              if (m[0] && urls.indexOf(m[0]) === -1) urls.push(m[0]);
            }
            if (urls.length) return urls;
          }
        } catch (e2) { }
      }

      return [];
    },

    async getChapterContent(args) {
      var relId = getRelId(args && args.url);
      if (!relId) return { kind: "image", imageUrls: [] };

      // 1. Preferred: pure-JS v15 (handles both novel text and manga images).
      try {
        var js = await dilarJsHandshake(relId);
        if (js) {
          if (js.textContent) return { kind: "text", textContent: js.textContent };
          if (js.imageUrls && js.imageUrls.length) {
            return { kind: "image", imageUrls: js.imageUrls };
          }
        }
      } catch (e0) { }

      // 2. Legacy native Dart bridge.
      if (typeof api.dilarChapter === "function") {
        try {
          var res = await api.dilarChapter(relId);
          if (res && res.kind === "text" && res.textContent) {
            return { kind: "text", textContent: res.textContent };
          }
          if (res && res.imageUrls && res.imageUrls.length) {
            return { kind: "image", imageUrls: res.imageUrls };
          }
        } catch (e) { }
      }

      var pages = await this.getChapterPages(args);
      return { kind: "image", imageUrls: pages || [] };
    },

    async fetchMoreChapters() {
      return null;
    },

    async getGenresAndTypes() {
      return { genres: [], types: [] };
    },

    getImageHeaders() {
      return {
        "User-Agent": headers["User-Agent"],
        "Referer": baseUrl + "/"
      };
    },

    sanitizeCoverUrl(args) {
      return (args && args.url) || "";
    }
  };
}
