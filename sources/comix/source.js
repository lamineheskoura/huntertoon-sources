function createSource(api, config) {
  var configBase = ((config && config.base_url) || "https://comix.st").replace(/\/+$/, "");
  var hosts = [configBase, "https://comix.li", "https://comix.ws"];
  hosts = hosts.filter(function (h, i) {
    return hosts.indexOf(h) === i;
  });
  // No hardcoded UA/fingerprint: the app profile identity flows through.
  var userAgent = (config && config.user_agent) || "";
  function withUserAgent(headers) {
    if (userAgent) headers["User-Agent"] = userAgent;
    return headers;
  }

  // The API signs every request with a token minted inside the site's own
  // secure-*.js module. Keep the module + working mirror on globalThis so a
  // runtime that rebuilds the source object does not refetch/reeval 200KB.
  var G = typeof globalThis !== "undefined" ? globalThis : this;
  if (!G.__comixState) {
    G.__comixState = { base: hosts[0], hostIndex: 0, secure: null, init: null, pageHost: null };
  }
  var state = G.__comixState;

  // Safe-only taxonomy: the adult genres (Adult, Ecchi, Hentai, Mature,
  // Smut) and the deviant relationship genres (Boys Love, Girls Love) are
  // deliberately absent, so no filter can reach them.
  var GENRE_ROWS = [
    ["Action", 6], ["Adventure", 7], ["Comedy", 9],
    ["Crime", 10], ["Drama", 11], ["Fantasy", 12],
    ["Harem", 40], ["Historical", 14], ["Horror", 15], ["Isekai", 16],
    ["Magical Girls", 17], ["Mecha", 18], ["Medical", 19],
    ["Mystery", 20], ["Philosophical", 21], ["Psychological", 22],
    ["Romance", 23], ["Sci-Fi", 24], ["Slice of Life", 25], ["Sports", 26],
    ["Superhero", 27], ["Thriller", 28], ["Tragedy", 29], ["Wuxia", 30],
    ["4-Koma", 93164], ["Adaptation", 93167], ["Anthology", 93165],
    ["Award Winning", 93166], ["Doujinshi", 93168], ["Full Color", 93172],
    ["Long Strip", 93170], ["Oneshot", 93169], ["Web Comic", 93171]
  ];
  // API genre ids excluded from every list/search/filter request: Boys Love
  // (8) and Girls Love (13). List payloads carry no genres, so this must be
  // enforced server-side; details are re-checked below as a second line.
  var EXCLUDED_GENRES = [8, 13];
  var BLOCKED_GENRE_NAMES = {
    boyslove: 1, girlslove: 1, yaoi: 1, yuri: 1,
    shounenai: 1, shoujoai: 1, bara: 1
  };
  var GENRE_IDS = {};
  var GENRE_NAMES = [];
  for (var gi = 0; gi < GENRE_ROWS.length; gi++) {
    GENRE_IDS[GENRE_ROWS[gi][0].toLowerCase()] = GENRE_ROWS[gi][1];
    GENRE_NAMES.push(GENRE_ROWS[gi][0]);
  }
  var TYPES = ["manga", "manhwa", "manhua"];

  function clean(value) {
    return String(value == null ? "" : value)
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function absolute(url) {
    var value = String(url == null ? "" : url).trim();
    if (!value) return "";
    if (value.indexOf("//") === 0) return "https:" + value;
    if (value.indexOf("http://") === 0) return "https://" + value.substring(7);
    if (value.indexOf("https://") === 0) return value;
    if (value.charAt(0) === "/") return state.base + value;
    return state.base + "/" + value;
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

  function requestHeaders(referer) {
    return withUserAgent({
      "Accept": "application/json, text/plain, */*",
      "Accept-Language": "en-US,en;q=0.9",
      "X-Requested-With": "XMLHttpRequest",
      "X-Rt": "0",
      "Referer": referer || (state.base + "/browse"),
      "Origin": state.base
    });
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

  function stripExport(code) {
    var tail = code.lastIndexOf("export{");
    if (tail < 0) return code;
    var end = code.indexOf("}", tail);
    if (end < 0) return code;
    var pairs = code.slice(tail + 7, end).split(",");
    var fields = [];
    for (var i = 0; i < pairs.length; i++) {
      var parts = pairs[i].split(" as ");
      var local = (parts[0] || "").trim();
      var exported = (parts[1] || "").trim();
      if (local && exported) fields.push(exported + ":" + local);
    }
    return code.slice(0, tail) + ";globalThis.__cxSecure={" + fields.join(",") + "};";
  }

  // Raw DEFLATE decoder. The site ships x-enc:3 bodies compressed with
  // "deflate-raw" and the secure module inflates them through
  // DecompressionStream, which QuickJS does not implement.
  // Self-contained on purpose: it is injected into the runtime by toString().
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

  // Blob / DecompressionStream / Response shims. The secure module inflates
  // binary payloads through these browser APIs before decrypting them.
  // Self-contained on purpose: it is injected into the runtime by toString().
  function installStreamShims() {
    function toBytes(chunk) {
      if (chunk == null) return new Uint8Array(0);
      if (typeof chunk === "string") return new TextEncoder().encode(chunk);
      if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk);
      if (chunk && chunk.buffer instanceof ArrayBuffer) {
        return new Uint8Array(chunk.buffer, chunk.byteOffset || 0,
          chunk.byteLength != null ? chunk.byteLength : chunk.length);
      }
      if (chunk && chunk.length != null) return new Uint8Array(chunk);
      return new Uint8Array(0);
    }

    function concat(chunks) {
      var total = 0;
      var i;
      for (i = 0; i < chunks.length; i++) total += chunks[i].length;
      var out = new Uint8Array(total);
      var offset = 0;
      for (i = 0; i < chunks.length; i++) {
        out.set(chunks[i], offset);
        offset += chunks[i].length;
      }
      return out;
    }

    function makeStream(provider) {
      var stream = {
        locked: false,
        _provider: provider,
        getReader: function () {
          var done = false;
          return {
            read: function () {
              if (done) return Promise.resolve({ value: undefined, done: true });
              done = true;
              return Promise.resolve({ value: provider(), done: false });
            },
            releaseLock: function () {},
            cancel: function () { return Promise.resolve(); }
          };
        },
        pipeThrough: function (transform) {
          if (transform && typeof transform.__comixExpand === "function") {
            return makeStream(function () {
              return transform.__comixExpand(provider());
            });
          }
          return makeStream(provider);
        },
        pipeTo: function () { return Promise.resolve(); },
        tee: function () { return [stream, stream]; },
        cancel: function () { return Promise.resolve(); }
      };
      return stream;
    }

    globalThis.Blob = function BlobShim(parts) {
      var list = parts || [];
      var chunks = [];
      for (var i = 0; i < list.length; i++) chunks.push(toBytes(list[i]));
      var bytes = concat(chunks);
      this.size = bytes.length;
      this.type = "";
      this._bytes = bytes;
    };
    globalThis.Blob.prototype.stream = function () {
      var bytes = this._bytes;
      return makeStream(function () { return bytes; });
    };
    globalThis.Blob.prototype.arrayBuffer = function () {
      var bytes = this._bytes;
      return Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    };
    globalThis.Blob.prototype.text = function () {
      var bytes = this._bytes;
      return Promise.resolve(new TextDecoder("utf-8").decode(bytes));
    };

    globalThis.DecompressionStream = function DecompressionStreamShim(format) {
      var chunks = [];
      var self = this;
      this.format = format;
      this.writable = {
        locked: false,
        write: function (chunk) { chunks.push(toBytes(chunk)); return Promise.resolve(); },
        close: function () { return Promise.resolve(); },
        abort: function () {},
        getWriter: function () { return this; }
      };
      this.readable = makeStream(function () {
        return globalThis.__comixInflateRaw(concat(chunks), self.format);
      });
      this.__comixExpand = function (bytes) {
        return globalThis.__comixInflateRaw(bytes, self.format);
      };
    };

    globalThis.Response = function ResponseShim(body, init) {
      this._body = body;
      this.body = body;
      this.status = (init && init.status) || 200;
      this.ok = this.status >= 200 && this.status < 300;
      this.headers = {
        get: function () { return null; },
        has: function () { return false; },
        forEach: function () {}
      };
    };
    globalThis.Response.prototype.arrayBuffer = function () {
      var body = this._body;
      var bytes;
      if (body && typeof body._provider === "function") bytes = body._provider();
      else if (body && body._bytes) bytes = body._bytes;
      else if (typeof body === "string") bytes = new TextEncoder().encode(body);
      else bytes = new Uint8Array(0);
      return Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    };
    globalThis.Response.prototype.text = function () {
      return this.arrayBuffer().then(function (buffer) {
        return new TextDecoder("utf-8").decode(new Uint8Array(buffer));
      });
    };
    globalThis.Response.prototype.json = function () {
      return this.text().then(function (text) { return JSON.parse(text); });
    };
  }

  function secureShim(cfg, host) {
    return "" +
      "globalThis.window=globalThis;globalThis.self=globalThis;" +
      "if(typeof globalThis.TextDecoder!=='function')globalThis.TextDecoder=function(e){this.encoding=e||'utf-8';this.decode=function(u){if(!u)return '';if(typeof u==='string')return u;var s='';for(var i=0;i<u.length;i++)s+=String.fromCharCode(u[i]);try{return decodeURIComponent(escape(s))}catch(x){return s}}};" +
      "if(typeof globalThis.TextEncoder!=='function')globalThis.TextEncoder=function(){this.encoding='utf-8';this.encode=function(s){s=unescape(encodeURIComponent(s||''));var a=new Uint8Array(s.length);for(var i=0;i<s.length;i++)a[i]=s.charCodeAt(i);return a}};" +
      "globalThis.__comixInflateRaw=" + inflateRaw.toString() + ";" +
      "globalThis.__comixStreams=" + installStreamShims.toString() + ";globalThis.__comixStreams();" +
      "globalThis.document={cookie:'',readyState:'complete',visibilityState:'visible',hidden:false,referrer:" + JSON.stringify(host + "/browse") + ",title:'Comix'," +
      "addEventListener:function(){},removeEventListener:function(){}," +
      "querySelector:function(s){return String(s).indexOf('cfg')>=0?{content:" + JSON.stringify(cfg) + ",getAttribute:function(){return " + JSON.stringify(cfg) + "}}:null}," +
      "querySelectorAll:function(){return[]},getElementById:function(){return null}," +
      "createElement:function(){return{style:{},setAttribute:function(){},appendChild:function(){},getElementsByTagName:function(){return[]},addEventListener:function(){},removeEventListener:function(){}}}," +
      "getElementsByTagName:function(){return[]}," +
      "documentElement:{style:{},setAttribute:function(){},getAttribute:function(){return null}}," +
      "body:{appendChild:function(){},addEventListener:function(){}}," +
      "head:{appendChild:function(){},querySelector:function(s){return globalThis.document.querySelector(s)}}};" +
      "globalThis.location={href:" + JSON.stringify(host + "/browse") + ",origin:" + JSON.stringify(host) + ",hostname:" + JSON.stringify(host.replace(/^https?:\/\//, "")) + ",pathname:'/browse',search:'',hash:'',protocol:'https:',toString:function(){return this.href}};" +
      // defineProperty, not assignment: some hosts expose a read-only
      // navigator and the module needs appCodeName to derive its token.
      "Object.defineProperty(globalThis,'navigator',{value:{appCodeName:'Mozilla',appName:'Netscape',appVersion:'5.0',product:'Gecko',productSub:'20030107',vendorSub:'',userAgent:" + JSON.stringify(userAgent) + ",language:'en-US',languages:['en-US'],platform:'Linux armv8l',hardwareConcurrency:8,webdriver:false,vendor:'Google Inc.',deviceMemory:8,maxTouchPoints:5},writable:true,configurable:true});" +
      "globalThis.screen={width:412,height:915,colorDepth:24,availWidth:412,availHeight:915};" +
      "globalThis.history={state:null,pushState:function(){},replaceState:function(){}};" +
      "globalThis.localStorage={getItem:function(){return null},setItem:function(){},removeItem:function(){}};" +
      "globalThis.__cxReq=null;globalThis.__cxRes=null;" +
      "globalThis.__fakeAxios={interceptors:{request:{use:function(f){globalThis.__cxReq=f}},response:{use:function(f){globalThis.__cxRes=f}}},defaults:{headers:{}}};";
  }

  // The module arms an anti-tamper probe through setTimeout/setInterval while
  // it evaluates. The host timers are swapped for inert ones for the eval
  // only and restored right after, so the probe can never run.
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
      (0, eval)(code);
    } finally {
      G.setTimeout = saved.setTimeout;
      G.clearTimeout = saved.clearTimeout;
      G.setInterval = saved.setInterval;
      G.clearInterval = saved.clearInterval;
    }
  }

  // QuickJS builds without BigInt reject `0x1n` at parse time. The site's
  // secure module only uses bigint for numeric increments guarded by
  // typeof === "bigint", which cannot be reached without BigInt, so a failed
  // parse is retried with literal `n` suffixes dropped. A blind regex also
  // stripped "45n"/"0006n" inside the module's encoded payload strings and
  // corrupted its VM bytecode (RangeError: Invalid array length), so the
  // rewrite must skip string literals and comments.
  function stripBigIntLiterals(code) {
    var out = "";
    var i = 0;
    var len = code.length;
    function isIdentChar(c) {
      return /[A-Za-z0-9_$]/.test(c);
    }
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
            if (i < len) {
              out += code.charAt(i);
              i++;
            }
          } else if (c === quote) {
            break;
          }
        }
        continue;
      }
      if (ch === "/" && next === "/") {
        while (i < len && code.charAt(i) !== "\n" && code.charAt(i) !== "\r") {
          out += code.charAt(i++);
        }
        continue;
      }
      if (ch === "/" && next === "*") {
        out += "/*";
        i += 2;
        while (i < len && !(code.charAt(i) === "*" && code.charAt(i + 1) === "/")) {
          out += code.charAt(i++);
        }
        if (i < len) {
          out += "*/";
          i += 2;
        }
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

  function evalSecureModule(code) {
    try {
      evalInert(code);
    } catch (e) {
      var syntaxError = e instanceof SyntaxError ||
        /number literal|bigint|expected 'of' or 'in'/i.test(String(e && e.message));
      if (!syntaxError) throw e;
      evalInert(stripBigIntLiterals(String(code)));
    }
  }

  async function initSecure() {
    if (state.secure) return state.secure;
    if (state.init) return state.init;
    state.init = (async function () {
      var lastError = null;
      for (var attempt = 0; attempt < hosts.length; attempt++) {
        var index = (state.hostIndex + attempt) % hosts.length;
        var host = hosts[index];
        try {
          var home = await httpGet(host + "/", withUserAgent({
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9"
          }));
          if (!home.ok || !home.body) throw new Error("homepage HTTP " + home.status);
          var html = String(home.body);
          var cfgMatch = html.match(/name="cfg"[^>]*content="([^"]+)"/i) || html.match(/content="([^"]+)"[^>]*name="cfg"/i);
          var scriptMatch = html.match(/\/assets\/build\/[^"']+?\/dist\/secure-[^"']+?\.js/i);
          if (!scriptMatch) throw new Error("secure module path missing");
          var js = await httpGet(host + scriptMatch[0], withUserAgent({
            "Accept": "*/*",
            "Referer": host + "/"
          }));
          if (!js.ok || !js.body) throw new Error("secure module HTTP " + js.status);
          evalInert(secureShim(cfgMatch ? cfgMatch[1] : "", host));
          evalSecureModule(stripExport(String(js.body)));
          var mod = G.__cxSecure;
          if (!mod || typeof mod.r !== "function") throw new Error("secure module export missing");
          mod.r(G.__fakeAxios, function (c) { return c; });
          if (typeof G.__cxReq !== "function" || typeof G.__cxRes !== "function") {
            throw new Error("secure interceptors missing");
          }
          state.secure = { sign: G.__cxReq, decrypt: G.__cxRes };
          state.base = host;
          state.hostIndex = index;
          G.__cxReq = null;
          G.__cxRes = null;
          G.__cxSecure = null;
          G.__fakeAxios = null;
          return state.secure;
        } catch (e) {
          lastError = e;
        }
      }
      throw new Error("comix secure init failed: " + (lastError ? lastError.message : "unknown"));
    })();
    try {
      return await state.init;
    } catch (e) {
      state.init = null;
      throw e;
    }
  }

  function serialize(params) {
    var parts = [];
    for (var key in params) {
      if (!Object.prototype.hasOwnProperty.call(params, key)) continue;
      var value = params[key];
      if (value === undefined || value === null) continue;
      if (Object.prototype.toString.call(value) === "[object Array]") {
        for (var i = 0; i < value.length; i++) {
          parts.push(encodeURIComponent(key + "[]") + "=" + encodeURIComponent(String(value[i])));
        }
      } else if (typeof value === "object") {
        for (var sub in value) {
          if (!Object.prototype.hasOwnProperty.call(value, sub)) continue;
          parts.push(encodeURIComponent(key + "[" + sub + "]") + "=" + encodeURIComponent(String(value[sub])));
        }
      } else {
        parts.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(value)));
      }
    }
    return parts.join("&");
  }

  function unwrap(data) {
    if (typeof data === "string") {
      try { data = JSON.parse(data); } catch (e) {}
    }
    if (data && data.status === "ok" && data.result !== undefined) return data.result;
    return data;
  }

  async function decryptBody(decrypt, data, res, path, signed) {
    var out = await decrypt({
      data: data,
      status: res.status || 200,
      statusText: res.statusText || "OK",
      headers: res.headers || {},
      config: {
        url: path,
        method: "get",
        params: signed,
        responseType: "arraybuffer",
        headers: {}
      },
      request: {}
    });
    var value = out && out.data !== undefined ? out.data : out;
    var tag = Object.prototype.toString.call(value);
    if (tag === "[object ArrayBuffer]" || tag === "[object Uint8Array]") {
      throw new Error("comix decrypt failed for " + path);
    }
    return unwrap(value);
  }

  async function decodeResponse(res, path, signed, decrypt) {
    var body = res.body;
    if (body == null) body = "";
    var text = typeof body === "string" ? body : String(body);
    var contentType = header(res, "content-type");
    var enc = header(res, "x-enc");
    var isBinary = contentType.indexOf("octet-stream") >= 0 || enc === "3";

    if (!isBinary) {
      var parsed = null;
      if (contentType.indexOf("json") >= 0 || text.charAt(0) === "{" || text.charAt(0) === "[") {
        try { parsed = JSON.parse(text); } catch (e) { parsed = null; }
      }
      if (parsed !== null) {
        if (parsed && parsed.e !== undefined && Object.keys(parsed).length === 1) {
          return decryptBody(decrypt, parsed, res, path, signed);
        }
        return unwrap(parsed);
      }
      if (enc !== "2") return unwrap(text);
    }

    // The app bridge utf8-decodes, then falls back to latin1 for binary. Every
    // char code is therefore one original byte (0..255).
    var bytes = new Uint8Array(text.length);
    for (var i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 255;
    return decryptBody(decrypt, bytes.buffer, res, path, signed);
  }

  async function apiGetOnce(path, params, referer) {
    var secure = await initSecure();
    var signedConfig = await secure.sign({
      url: path,
      method: "get",
      headers: {},
      params: params || {}
    });
    var signed = (signedConfig && signedConfig.params) || params || {};
    var url = state.base + path + "?" + serialize(signed);
    var res = await httpGet(url, requestHeaders(referer));
    if (!res.ok) {
      throw new Error("HTTP " + res.status + " for " + path + " " + String(res.body || "").slice(0, 160));
    }
    return decodeResponse(res, path, signed, secure.decrypt);
  }

  async function apiGet(path, params, referer) {
    try {
      return await apiGetOnce(path, params, referer);
    } catch (e) {
      var message = String((e && e.message) || e);
      if (/invalid_token|missing_token|secure init failed|decrypt failed/i.test(message)) {
        state.secure = null;
        state.init = null;
        return apiGetOnce(path, params, referer);
      }
      throw e;
    }
  }

  function isSafe(item) {
    return !!item && item.contentRating === "safe";
  }

  function hasBlockedGenre(names) {
    for (var i = 0; i < (names || []).length; i++) {
      var key = String(names[i] == null ? "" : names[i]).toLowerCase().replace(/[^a-z0-9]/g, "");
      if (BLOCKED_GENRE_NAMES[key]) return true;
    }
    return false;
  }

  function mangaItem(item) {
    var poster = item.poster || {};
    return {
      title: clean(item.title),
      coverUrl: absolute(poster.large || poster.medium || item.cover || ""),
      detailUrl: absolute(item.url || ("/title/" + item.hid)),
      contentType: "manga"
    };
  }

  async function mangaList(params, referer) {
    var data = await apiGet("/api/v1/manga", params, referer);
    var items = (data && data.items) || [];
    var out = [];
    for (var i = 0; i < items.length; i++) {
      if (isSafe(items[i])) out.push(mangaItem(items[i]));
    }
    return out;
  }

  function listParams(page) {
    return {
      order: { chapter_updated_at: "desc" },
      page: page || 1,
      limit: 28,
      content_rating: ["safe"],
      genres_ex: EXCLUDED_GENRES
    };
  }

  function parseHid(url) {
    var value = String(url || "");
    var match = value.match(/\/api\/v1\/manga\/([a-z0-9]+)/i);
    if (match) return match[1];
    match = value.match(/\/title\/([a-z0-9]+)(?:[-/?#]|$)/i);
    return match ? match[1] : "";
  }

  function mapChapters(items) {
    var out = [];
    for (var i = 0; i < (items || []).length; i++) {
      var chapter = items[i];
      if (!chapter || !chapter.url) continue;
      out.push({
        number: chapter.number != null ? String(chapter.number) : "0",
        title: clean(chapter.name),
        views: Number(chapter.votes) || 0,
        url: absolute(chapter.url),
        isLocked: false,
        date: chapter.createdAtFormatted || ""
      });
    }
    return out;
  }

  async function chapterPages(chapterUrl) {
    var match = String(chapterUrl || "").match(/\/(\d+)-chapter(?:-|$|\/)/i) ||
      String(chapterUrl || "").match(/\/chapters\/(\d+)/i) ||
      String(chapterUrl || "").match(/\/(\d+)(?:[/?#]|$)/);
    if (!match) return [];
    var data = await apiGet("/api/v1/chapters/" + match[1], { v: 0, w: 0 }, chapterUrl);
    var items = data && data.pages && data.pages.items;
    if (Object.prototype.toString.call(items) !== "[object Array]") return [];
    await normalizePageHosts(items);
    return items;
  }

  // The page image CDN serves every page from a pool of throwaway hosts
  // (1xx.<something>.site) and the API hands out a random host per page. A
  // good share of those hosts time out, and the app then retries the same
  // dead URL forever - the chapter opens with holes that never fill.
  // Every host serves EVERY path (verified live: a path that failed on one
  // host answers 200 on another), so the chapter is moved onto one host
  // that answers. The winner is probed once and reused for the session.
  var IMAGE_PROBE_LIMIT = 6;

  function hostOf(url) {
    var m = String(url || "").match(/^https?:\/\/([^/]+)/i);
    return m ? m[1] : "";
  }

  function imageHeaders() {
    return withUserAgent({
      "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      // The CDN answers 403 to ANY non-empty Referer and 200 to one it
      // trims to nothing (absent, empty or whitespace only).
      "Referer": " "
    });
  }

  async function probeImageHost(host, path) {
    try {
      var res = await api.http("https://" + host + path, { method: "HEAD", headers: imageHeaders() });
      return !!(res && res.ok && res.status === 200);
    } catch (e) {
      return false;
    }
  }

  async function normalizePageHosts(items) {
    var list = items || [];
    if (!list.length) return list;
    var sample = String((list[0] && list[0].url) || "");
    var samplePath = sample.replace(/^https?:\/\/[^/]+/, "");
    if (!samplePath || samplePath === sample) return list;
    var siteHost = hostOf(state.base);
    var hosts = [];
    for (var i = 0; i < list.length && hosts.length < IMAGE_PROBE_LIMIT; i++) {
      var url = String((list[i] && list[i].url) || "");
      var host = hostOf(url);
      if (!host || host === siteHost || hosts.indexOf(host) >= 0) continue;
      hosts.push(host);
    }
    if (!hosts.length) return list;
    var candidates = [];
    for (var h = 0; h < hosts.length && candidates.length < IMAGE_PROBE_LIMIT; h++) {
      if (candidates.indexOf(hosts[h]) < 0) candidates.push(hosts[h]);
    }
    var good = "";
    // the cached winner first (one request), then the pool in parallel
    if (state.pageHost && await probeImageHost(state.pageHost, samplePath)) {
      good = state.pageHost;
    } else {
      var pending = 0;
      var pool = candidates.filter(function (host) { return host !== state.pageHost; });
      pending = pool.length;
      if (!pending) return list;
      await new Promise(function (resolve) {
        pool.forEach(function (host) {
          probeImageHost(host, samplePath).then(function (ok) {
            if (ok && !good) good = host;
            pending--;
            if (pending <= 0 || good) resolve();
          });
        });
      });
    }
    if (!good) return list;
    state.pageHost = good;
    for (var j = 0; j < list.length; j++) {
      var item = list[j];
      if (!item || !item.url) continue;
      var m = String(item.url).match(/^(https?:\/\/[^/]+)(.*)$/);
      if (!m || m[1] === siteHost) continue;
      item.url = "https://" + good + m[2];
    }
    return list;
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

  return {
    requiresCloudflare: false,

    async getHomepageManga(args) {
      var page = (args && args.page) || 1;
      return mangaList(listParams(page), state.base + "/browse");
    },

    async search(args) {
      var query = clean(args && args.query);
      if (!query) return [];
      return mangaList({
        order: { relevance: "desc" },
        page: (args && args.page) || 1,
        limit: 28,
        keyword: query,
        content_rating: ["safe"],
        genres_ex: EXCLUDED_GENRES
      }, state.base + "/browse?q=" + encodeURIComponent(query));
    },

    async getFilteredManga(args) {
      var params = listParams((args && args.page) || 1);
      var genre = clean(args && args.genre);
      var type = clean(args && args.type).toLowerCase();
      if (genre) {
        var id = GENRE_IDS[genre.toLowerCase()];
        if (!id) return [];
        params.genres_in = [id];
        params.genres_mode = "and";
      }
      if (type) {
        if (TYPES.indexOf(type) === -1) return [];
        params.types = [type];
      }
      return mangaList(params, state.base + "/browse");
    },

    async getGenresAndTypes() {
      return { genres: GENRE_NAMES, types: TYPES };
    },

    async getMangaDetails(args) {
      var url = absolute(args && args.url);
      var hid = parseHid(url);
      if (!hid) throw new Error("comix: bad manga url " + url);
      var detail = await apiGet("/api/v1/manga/" + hid, {}, url);
      if (!detail || !detail.title) throw new Error("comix: empty details for " + url);
      // Safe-only source: a title the site rates above safe never reaches
      // the app, even if a stale link points at it.
      if (detail.contentRating && detail.contentRating !== "safe") {
        throw new Error("comix: title is not safe-rated (" + detail.contentRating + ")");
      }
      var genres = (detail.genres || []).map(function (g) { return clean(g && g.title); }).filter(Boolean);
      // Second line of defence: the list request already excludes Boys Love
      // (8) and Girls Love (13) server-side, but a stale link must not open
      // a deviant title either.
      if (hasBlockedGenre(genres)) {
        throw new Error("comix: title has a blocked genre");
      }
      var chapters = [];
      var hasMore = false;
      try {
        var first = await apiGet("/api/v1/manga/" + hid + "/chapters", {
          page: 1,
          limit: 100,
          order: { number: "desc" },
          v: 0,
          w: 0
        }, url);
        chapters = mapChapters(first && first.items);
        hasMore = !!(first && first.meta && first.meta.hasNext);
      } catch (e) {}
      var poster = detail.poster || {};
      return {
        title: clean(detail.title),
        coverUrl: absolute(poster.large || poster.medium || ""),
        description: clean(detail.synopsis),
        genres: genres,
        chapters: chapters,
        originalUrl: absolute(detail.url || url),
        hasMoreChapters: hasMore,
        lastFetchedPage: 1,
        contentType: "manga",
        type: detail.type || "manhwa",
        year: detail.year || undefined,
        status: detail.status || "",
        contentRating: detail.contentRating || undefined
      };
    },

    async fetchMoreChapters(args) {
      var url = absolute(args && args.url);
      var hid = parseHid(url);
      if (!hid) return null;
      var page = Math.max(2, parseInt((args && args.nextPage), 10) || 2);
      var data = await apiGet("/api/v1/manga/" + hid + "/chapters", {
        page: page,
        limit: 100,
        order: { number: "desc" },
        v: 0,
        w: 0
      }, url);
      return {
        title: "",
        coverUrl: "",
        description: "",
        genres: [],
        chapters: mapChapters(data && data.items),
        originalUrl: url,
        hasMoreChapters: !!(data && data.meta && data.meta.hasNext),
        lastFetchedPage: page,
        contentType: "manga"
      };
    },

    async getChapterPages(args) {
      var items = await chapterPages(absolute(args && args.url));
      var urls = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i] && items[i].url) urls.push(items[i].url);
      }
      return urls;
    },

    async getChapterContent(args) {
      var items = await chapterPages(absolute(args && args.url));
      var urls = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i] && items[i].url) urls.push(items[i].url);
      }
      var content = { kind: "image", imageUrls: urls };
      var aspects = imageAspects(items);
      if (aspects) content.imageAspects = aspects;
      return content;
    },

    getImageHeaders(args) {
      var url = String((args && args.url) || "");
      // The page image CDN answers 403 to ANY non-empty Referer (including the
      // site's own) and 200 to a Referer it trims to nothing: absent, empty,
      // or whitespace only. The app's own fallback cannot send an empty value
      // (an empty manifest image_referer falls back to the site URL), so the
      // one value that survives every path is a single space - the server
      // trims it and serves the image.
      var headers = imageHeaders();
      if (url.indexOf(state.base + "/images/") === 0) headers["Referer"] = state.base + "/";
      return headers;
    },

    sanitizeCoverUrl(args) {
      return absolute(args && args.url);
    }
  };
}

if (typeof module !== "undefined") module.exports = { createSource: createSource };
