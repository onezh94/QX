/**
* 🐶 哈士奇签到（优化版 v2）
* BoxJs 容器: hashiqi.app.sub
* 配置: hashiqi_cookie (Cookie) / hashiqi_log (调试日志: false / true / verbose)
* 兼容: Surge / Quantumult X
* v2 修复: dlog/vlog 改为单字符串拼接，兼容 QX console.log 多参数被吞的问题
*/
const $ = init();
// ========== 配置读取 ==========
const KEY_COOKIE = "hashiqi_cookie";
const KEY_LOG = "hashiqi_log";
const cookie = $.getdata(KEY_COOKIE) || "";
const logLevel = ($.getdata(KEY_LOG) || "false").toString();
const debug = logLevel === "true" || logLevel === "verbose";
const verbose = logLevel === "verbose";
// ========== 常量 ==========
const BASE = "https://www.haxiaohaios2.com";
const SIGN_URL = BASE + "/aspx3/mobile/qiandao.aspx";
const AJAX_URL = BASE + "/ashx/Honor.ashx";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_3_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3.1 Mobile/15E148 Safari/604.1";

// ========== 工具 ==========
const clean = s => (s || "").replace(/^\uFEFF/, "");
// ★ 修复：拼接为单字符串，兼容 QX JavaScriptCore 的 console.log 只认第一个参数的问题
const dlog = (...a) => { if (debug) $.log("[DEBUG] " + a.map(x => (typeof x === "object" ? JSON.stringify(x) : String(x))).join(" ")); };
const vlog = (...a) => { if (verbose) $.log("[VERBOSE] " + a.map(x => (typeof x === "object" ? JSON.stringify(x) : String(x))).join(" ")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function fetchWrap(opt) {
  return new Promise((res, rej) => {
    const headers = Object.assign({
      "User-Agent": UA,
      "Cookie": cookie,
      "Host": "www.haxiaohaios2.com",
      "Accept-Language": "zh-CN,zh-Hans;q=0.9"
    }, opt.headers || {});
    dlog("→ " + opt.method + " " + opt.url);
    if (verbose && opt.body) dlog("→ Body: " + opt.body.slice(0, 200));

    $[opt.method.toLowerCase()](
      { url: opt.url, headers, body: opt.body },
      (err, resp, data) => {
        if (err) {
          dlog("← 请求失败: " + err);
          rej(err);
          return;
        }
        const status = resp && resp.status ? resp.status : (resp && resp.statusCode ? resp.statusCode : "?");
        dlog("← " + status + " | 长度: " + (data || "").length);
        if (verbose) dlog("← 响应前300: " + (clean(data) || "").slice(0, 300));
        res({ resp, data: clean(data) });
      }
    );
  });
}

// 合并 Set-Cookie
function saveCookie(oldCk, respHeaders) {
  const sc = respHeaders && (respHeaders["Set-Cookie"] || respHeaders["set-cookie"]);
  if (!sc) return oldCk;
  const map = new Map();
  (oldCk || "").split(";").forEach(x => {
    const i = x.indexOf("=");
    if (i > 0) map.set(x.slice(0, i).trim(), x.slice(i + 1).trim());
  });
  (Array.isArray(sc) ? sc : [sc]).forEach(line => {
    line.split(",").forEach(x => {
      const i = x.indexOf("=");
      if (i > 0) map.set(x.slice(0, i).trim(), x.slice(i + 1).trim());
    });
  });
  const merged = [...map].map(([k, v]) => k + "=" + v).join("; ");
  $.setdata(KEY_COOKIE, merged);
  return merged;
}

// 提取隐藏字段
function pick(html, name) {
  const m = html.match(new RegExp(`name=["']${name}["'][^>]*value=["']([^"']*)["']`)) ||
    html.match(new RegExp(`id=["']${name}["'][^>]*value=["']([^"']*)["']`)) ||
    html.match(new RegExp(`value=["']([^"']*)["'][^>]*id=["']${name}["']`));
  return m ? m[1] : "";
}

// 判断是否登录失效
function isExpired(html) {
  html = clean(html);
  return /账号登录|立即登录|重置密码/.test(html) && !/今日签到|今日已签到|退出|注销/.test(html);
}

// 解析 list2 返回的状态
function parseState(body) {
  let d;
  try { d = JSON.parse(clean(body)); } catch (e) { return null; }
  const signed = d.signedToday === "True" || d.signedToday === true || d.signedToday === "true";
  let days = parseInt(d.continuousDays || 0);
  let jifen = parseInt(d.addjifen || 0);
  if (jifen <= 50) jifen = 50 + (days - 1) * 5;
  if (days <= 1) {
    const list = Array.isArray(d.signedDates) ? d.signedDates : [];
    const now = new Date();
    const dow = now.getDay();
    const monday = new Date(now);
    monday.setDate(now.getDate() - (dow === 0 ? 6 : dow - 1));
    const fmt = x => x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, '0') + "-" + String(x.getDate()).padStart(2, '0');
    const limit = dow === 0 ? 6 : dow - 1;
    let cnt = 0;
    for (let i = 0; i <= limit; i++) {
      const dt = new Date(monday);
      dt.setDate(monday.getDate() + i);
      const ds = fmt(dt);
      if (list.some(s => s.signDay === ds || s.signDay === ds.slice(5))) cnt++;
    }
    if (cnt > days) days = cnt;
    if (signed && days <= 0) days = 1;
  }
  return { signed, days, jifen };
}

// ========== 业务逻辑 ==========
// 1. 获取签到状态（区分 CK 失效 / 网络失败）
async function getState() {
  const postList2 = () => fetchWrap({
    url: AJAX_URL, method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Origin": BASE, "Referer": SIGN_URL,
      "X-Requested-With": "XMLHttpRequest"
    },
    body: "control=list2&nowmonth=" + (new Date().getMonth() + 1)
  });
  let r;
  try {
    r = await postList2();
  } catch (e) {
    dlog("list2 请求异常:", e);
    return { error: "network", msg: "网络请求失败" };
  }
  saveCookie(cookie, r.resp.headers);

  // 先判断是不是登录失效（返回了 HTML 登录页而非 JSON）
  if (isExpired(r.data)) {
    dlog("list2 返回登录页，CK 已失效");
    return { expired: true };
  }

  let st = parseState(r.data);
  if (!st) {
    dlog("list2 首次解析失败，重试一次");
    try {
      r = await postList2();
    } catch (e) {
      dlog("list2 重试请求异常:", e);
      return { error: "network", msg: "网络请求失败" };
    }
    saveCookie(cookie, r.resp.headers);

    if (isExpired(r.data)) {
      dlog("list2 重试返回登录页，CK 已失效");
      return { expired: true };
    }

    st = parseState(r.data);
  }
  return st;
}

// 2. 执行签到
async function doSign() {
  // 2.1 GET 签到页（防缓存）
  let r1 = await fetchWrap({
    url: SIGN_URL + "?t=" + Date.now(), method: "GET",
    headers: { "Cache-Control": "no-cache" }
  });
  saveCookie(cookie, r1.resp.headers);
  if (isExpired(r1.data)) {
    $.log("❌ Cookie 已失效");
    $.msg("🐶 哈士奇签到", "❌ Cookie失效", "请用 Safari 重新登录签到页获取新 Cookie");
    return false;
  }
  // 2.2 提字段（缺则重拉一次）
  let vs = pick(r1.data, "__VIEWSTATE");
  let vsg = pick(r1.data, "__VIEWSTATEGENERATOR") || "1E359395";
  let ev = pick(r1.data, "__EVENTVALIDATION");
  if (!vs) {
    dlog("首次无 __VIEWSTATE，800ms 后重拉");
    await sleep(800);
    r1 = await fetchWrap({
      url: SIGN_URL + "?t=" + Date.now(), method: "GET",
      headers: { "Cache-Control": "no-cache" }
    });
    saveCookie(cookie, r1.resp.headers);
    if (isExpired(r1.data)) {
      $.log("❌ Cookie 已失效");
      $.msg("🐶 哈士奇签到", "❌ Cookie失效", "请用 Safari 重新登录签到页获取新 Cookie");
      return false;
    }
    vs = pick(r1.data, "__VIEWSTATE");
    vsg = pick(r1.data, "__VIEWSTATEGENERATOR") || "1E359395";
    ev = pick(r1.data, "__EVENTVALIDATION");
    dlog("重拉后 vs 长度:", vs ? vs.length : 0);
  }
  if (!vs) {
    $.log("❌ 重试后仍无 __VIEWSTATE");
    if (debug) $.log(r1.data.slice(0, 500));
    return false;
  }
  // 2.3 POST 签到
  let body = "__EVENTTARGET=_lbtqd&__EVENTARGUMENT="
    + "&__VIEWSTATE=" + encodeURIComponent(vs)
    + "&__VIEWSTATEGENERATOR=" + encodeURIComponent(vsg);
  if (ev) body += "&__EVENTVALIDATION=" + encodeURIComponent(ev);
  dlog("POST 签到...");
  const r2 = await fetchWrap({
    url: SIGN_URL, method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Origin": BASE, "Referer": SIGN_URL
    },
    body
  });
  saveCookie(cookie, r2.resp.headers);
  return true;
}

// ========== 主流程 ==========
!(async () => {
  if (!cookie) {
    $.log("❌ 未配置 Cookie");
    $.msg("🐶 哈士奇签到", "❌ 无 Cookie", "请到 BoxJs 填写 hashiqi_cookie");
    return $.done();
  }
  dlog("启动 | Cookie长度:", cookie.length, "| 日志级别:", logLevel);
  try {
    const st = await getState();

    // ===== 明确区分失败原因 =====
    if (!st) {
      $.log("⚠️ 状态获取失败（未知原因）");
      $.msg("🐶 哈士奇签到", "⚠️ 获取失败", "请检查网络或站点状态");
      return $.done();
    }
    if (st.expired) {
      $.log("❌ Cookie 已过期，请重新获取");
      $.msg("🐶 哈士奇签到", "❌ Cookie已失效", "请重新获取 Cookie 后填写到 BoxJs");
      return $.done();
    }
    if (st.error) {
      $.log("⚠️ " + st.msg);
      $.msg("🐶 哈士奇签到", "⚠️ 请求失败", st.msg);
      return $.done();
    }
    // ==========================

    $.log("📊 本周已签 " + st.days + " 天，今日奖励 " + st.jifen + " 狗粮，已签=" + st.signed);
    if (st.signed) {
      $.msg("🐶 哈士奇签到", "ℹ️ 今日已签", "本周第 " + st.days + " 天，+" + st.jifen + " 狗粮");
      return $.done();
    }
    const ok = await doSign();
    if (!ok) {
      $.msg("🐶 哈士奇签到", "⚠️ 签到失败", "请手动打开签到页检查");
      return $.done();
    }
    // 二次确认
    await sleep(1200);
    const fin = await getState();
    if (fin && fin.signed) {
      const msg = "本周第 " + fin.days + " 天，+" + fin.jifen + " 狗粮";
      $.log("✅ 签到成功！" + msg);
      $.msg("🐶 哈士奇签到", "✅ 成功", msg);
    } else if (fin && fin.expired) {
      $.log("❌ 签到后 CK 失效");
      $.msg("🐶 哈士奇签到", "❌ Cookie已失效", "签到过程中 Cookie 过期，请重新获取");
    } else {
      $.log("⚠️ 签到后仍未生效 " + JSON.stringify(fin));
      $.msg("🐶 哈士奇签到", "⚠️ 未生效", "提交成功但状态未变，请手动检查");
    }
  } catch (e) {
    const err = e && (e.error || e.message) || String(e);
    $.log("❌ 错误: " + err);
    $.msg("🐶 哈士奇签到", "❌ 脚本错误", err);
  }
  $.done();
})();

// ========== 兼容层 ==========
function init() {
  const isSurge = () => typeof $httpClient !== "undefined";
  const isQuanX = () => typeof $task !== "undefined";
  return {
    isSurge, isQuanX,
    getdata: k => isSurge() ? $persistentStore.read(k) : $prefs.valueForKey(k),
    setdata: (k, v) => isSurge() ? $persistentStore.write(v, k) : $prefs.setValueForKey(v, k),
    msg: (t, s, b) => isSurge() ? $notification.post(t, s, b) : $notify(t, s, b),
    log: console.log,
    get: (o, cb) => isSurge() ? $httpClient.get(o, cb) : $task.fetch(Object.assign({ method: "GET" }, o)).then(r => cb(null, r, r.body), cb),
    post: (o, cb) => isSurge() ? $httpClient.post(o, cb) : $task.fetch(Object.assign({ method: "POST" }, o)).then(r => cb(null, r, r.body), cb),
    done: (v = {}) => $done(v)
  };
}
