// Pure JS video extractor for StreamWish / VidHide / Earnvids / Filelions / Vidbem family.
// Contract: extract(html, ctx) -> { url, type, quality, headers, needsProxy } | null
function unpackPacker(src) {
  if (!src) return "";
  var re = /eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]*?\}\('((?:\\'|[^'])*)',\s*(\d+),\s*(\d+),\s*'((?:\\'|[^'])*)'\.split\('\|'\)(?:,\s*0,\s*\{\s*\})?\)\)/g;
  var out = [];
  var m;
  function encodeBase(val, base) {
    var chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
    if (base <= 36) return val.toString(base);
    if (val === 0) return "0";
    var s = "";
    while (val > 0) {
      s = chars.charAt(val % base) + s;
      val = Math.floor(val / base);
    }
    return s;
  }
  while ((m = re.exec(src)) !== null) {
    var p = m[1].replace(/\\'/g, "'").replace(/\\\\/g, "\\");
    var a = parseInt(m[2], 10);
    var c = parseInt(m[3], 10);
    var k = m[4].replace(/\\'/g, "'").split("|");
    var dict = {};
    while (c--) {
      var key = encodeBase(c, a);
      dict[key] = k[c] || key;
    }
    var unpacked = p.replace(/\b\w+\b/g, function (w) {
      return Object.prototype.hasOwnProperty.call(dict, w) ? dict[w] : w;
    });
    out.push(unpacked.replace(/\\\//g, "/").replace(/\\"/g, '"'));
  }
  return out.join("\n");
}

function normalizeUrl(u, baseUrl) {
  if (!u) return "";
  u = String(u).trim().replace(/\\\//g, "/").replace(/&amp;/g, "&");
  if (u.indexOf("http://") === 0 || u.indexOf("https://") === 0) return u;
  if (u.indexOf("//") === 0) return "https:" + u;
  if (u.charAt(0) === "/" && baseUrl) {
    var m = String(baseUrl).match(/^(https?:\/\/[^/]+)/i);
    if (m) return m[1] + u;
  }
  return "";
}

function isMediaCandidate(u) {
  if (!u) return false;
  var l = u.toLowerCase();
  if (l.indexOf("doubleclick") !== -1 || l.indexOf("googlesyndication") !== -1) return false;
  return l.indexOf(".m3u8") !== -1 || l.indexOf(".mp4") !== -1 ||
    l.indexOf("/master.txt") !== -1 || l.indexOf("/playlist.txt") !== -1;
}

function extract(html, ctx) {
  if (!html) return null;
  ctx = ctx || {};
  var baseUrl = ctx.url || "";
  var host = ctx.host || "";
  var blob = String(html) + "\n" + unpackPacker(String(html));
  var keys = ["hls4", "hls3", "hls2", "hls1", "hls", "mp4"];
  var best = "";
  for (var i = 0; i < keys.length; i++) {
    var re = new RegExp('["\']?' + keys[i] + '["\']?\\s*:\\s*["\']([^"\']+)["\']', "i");
    var m = blob.match(re);
    if (m && m[1]) {
      var cand = normalizeUrl(m[1], baseUrl);
      if (isMediaCandidate(cand)) { best = cand; break; }
    }
  }
  if (!best) {
    var fm = blob.match(/["']?(?:file|src)["']?\s*:\s*["'](https?:\/\/[^"']+|\/\/[^"']+|\/[^"']+)["']/i);
    if (fm && fm[1]) {
      var fc = normalizeUrl(fm[1], baseUrl);
      if (isMediaCandidate(fc)) best = fc;
    }
  }
  if (!best) {
    var raw = blob.match(/(?:https?:|\/\/)[^"'\s<>]+\.(?:m3u8|mp4)(?:\?[^"'\s<>]*)?/i);
    if (raw && raw[0]) {
      var rc = normalizeUrl(raw[0], baseUrl);
      if (isMediaCandidate(rc)) best = rc;
    }
  }
  if (!best) return null;
  var lower = best.toLowerCase();
  var isM3u8 = lower.indexOf(".m3u8") !== -1 || lower.indexOf("master.txt") !== -1 || lower.indexOf("playlist.txt") !== -1;
  return {
    url: best,
    type: isM3u8 ? "m3u8" : "mp4",
    headers: {
      "Referer": host ? ("https://" + host + "/") : baseUrl,
      "User-Agent": ctx.userAgent || ""
    },
    needsProxy: isM3u8
  };
}
if (typeof module !== "undefined") module.exports = { extract: extract };
