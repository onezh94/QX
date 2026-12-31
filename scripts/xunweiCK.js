/**
 * 🔧 迅维网 Cookie 获取 —— v4.2（纯字段数 + 主补源版）
 * 主源：签到页，直接覆盖保存
 * 补源：ScoreView，只并入主CK里没有的字段
 * 统一存储：xunwei_cookie
 */
const $ = init();
const KEY = "xunwei_cookie";

const ATTR = new Set(["expires", "max-age", "domain", "path", "secure", "httponly", "samesite", "priority", "partitioned"]);

function parseCookieToMap(ck) {
  const map = new Map();
  String(ck || "").split(";").forEach(seg => {
    const s = seg.trim();
    if (!s && s !== "=") return; // 空字段按空值保留
    const i = s.indexOf("=");
    if (i < 0) return;
    const k = s.slice(0, i).trim();
    const v = s.slice(i + 1).trim();
    if (k && !ATTR.has(k.toLowerCase())) map.set(k, v);
  });
  return map;
}

function collectCookies(reqMap, respMap) {
  const map = new Map(reqMap);
  respMap.forEach((v, k) => map.set(k, v));
  return map;
}

function mapToCookie(map) {
  return [...map].map(([k, v]) => `${k}=${v}`).join("; ");
}

function parseSetCookie(respHeaders) {
  const map = new Map();
  if (!respHeaders) return map;
  const sc = respHeaders["Set-Cookie"] || respHeaders["set-cookie"] || respHeaders["set-cookie2"] || respHeaders["Set-Cookie2"];
  (Array.isArray(sc) ? sc : sc ? [sc] : []).forEach(line => {
    String(line).split(/,(?=\s*[^\s;=]+=)/).forEach(part => { // 拆分多个Cookie，不拆Expires日期
      const first = part.split(";")[0].trim();
      const i = first.indexOf("=");
      if (i <= 0) return;
      const k = first.slice(0, i).trim();
      const v = first.slice(i + 1).trim();
      if (k && !ATTR.has(k.toLowerCase()) && v !== "deleted") map.set(k, v);
    });
  });
  return map;
}

if (typeof $request === "undefined" || !$request) $.done();

const url = String($request.url || "");
const headers = $request.headers || {};
const isWebSign = /\/plugin\.php\?id=k_misign(?::sign)?(?:&|$)/i.test(url);
const isAppApi = /\/mag\/user\/v1\/user\/task(?:\?|$)/i.test(url);

if (!isWebSign && !isAppApi) $.done();

const reqMap = parseCookieToMap(headers.Cookie || headers.cookie);
const respMap = parseSetCookie($response && $response.headers);

if (isWebSign) {
  const map = collectCookies(reqMap, respMap);
  if (!map.size) {
    $.log("[Xunwei] 主源无可保存Cookie");
    $.msg("🔧 迅维网", "主源未获取Cookie", "请检查请求头或Set-Cookie");
    $.done();
  } else {
    $.setdata(KEY, mapToCookie(map));
    $.log("[Xunwei] 主源保存 | 字段：" + map.size);
    $.msg("🔧 迅维网", "主源已保存", "共 " + map.size + " 个字段");
  }
} else {
  const oldMap = parseCookieToMap($.getdata(KEY));
  if (!oldMap.size) {
    const map = collectCookies(reqMap, respMap);
    if (!map.size) {
      $.log("[Xunwei] 暂无主源，App源也无Cookie");
      $.msg("🔧 迅维网", "App源未获取Cookie", "请先打开签到页获取主源");
      $.done();
    } else {
      $.setdata(KEY, mapToCookie(map));
      $.log("[Xunwei] 暂无主源，先保存App源 | 字段：" + map.size);
      $.msg("🔧 迅维网", "已保存App源", "共 " + map.size + " 个字段，后续主源会覆盖");
    }
  } else {
    const added = [];
    reqMap.forEach((v, k) => { if (!oldMap.has(k)) { oldMap.set(k, v); added.push(k); } });
    respMap.forEach((v, k) => { if (!oldMap.has(k)) { oldMap.set(k, v); added.push(k); } });
    $.setdata(KEY, mapToCookie(oldMap));
    $.log("[Xunwei] 补源并入 | 新增：" + added.length + " | 总字段：" + oldMap.size + (added.length ? " | 新增：" + added.join(", ") : ""));
    $.msg("🔧 迅维网", "补源并入完成", "新增 " + added.length + " 个，总 " + oldMap.size + " 个字段");
  }
}

$.done();

function init() {
  const isSurge = () => typeof $httpClient !== "undefined";
  const isQuanX = () => typeof $task !== "undefined";
  return {
    getdata: k => isSurge() ? $persistentStore.read(k) : $prefs.valueForKey(k),
    setdata: (k, v) => isSurge() ? $persistentStore.write(v, k) : $prefs.setValueForKey(v, k),
    msg: (t, s, b) => isSurge() ? $notification.post(t, s, b) : $notify(t, s, b),
    log: m => console.log(m),
    done: v => $done(v)
  };
}
