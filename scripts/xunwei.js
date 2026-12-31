/**
 * 🔧 迅维网(chinafix) 每日签到 —— 最终版 v4.3
 * BoxJs: xunwei
 * 配置: xunwei_cookie / xunwei_log (false / true / verbose)
 * 兼容: Surge / Quantumult X / Loon
 * 
 * v4.3: 合并 v6 天数提取 + 积分奖励提取，通知展示连续/累计/积分
 * v4.2: 移除 saveCookie，CK 只读不写
 */
const $ = init();

// ========== 配置 ==========
const KEY_COOKIE = "xunwei_cookie";
const KEY_LOG = "xunwei_log";
const cookie = $.getdata(KEY_COOKIE) || "";
const logLevel = ($.getdata(KEY_LOG) || "false").toString();
const debug = logLevel === "true" || logLevel === "verbose";
const verbose = logLevel === "verbose";

// ========== 常量 ==========
const BASE = "https://www.chinafix.com";
const SIGN_PAGE = BASE + "/plugin.php?id=k_misign:sign";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_3_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MAGAPPX|6.1.5-6.1.5-42|iOS 17.3.1 iPhone 14 Pro|xunwei|5D31112F-9448-42B3-92B6-8F65DA1F69D5|312fcd2a9cbae1285abe5e5c67a16beb|fe4aa42ad286212b1810af5a9fb9e877|071142119cc883ac47fb11cd74b35d6b";

// ========== 工具 ==========
const dlog = (...a) => { if (debug) $.log("[DEBUG] " + a.map(x => typeof x === "object" ? JSON.stringify(x) : String(x)).join(" ")); };
const vlog = (...a) => { if (verbose) $.log("[VERBOSE] " + a.map(x => typeof x === "object" ? JSON.stringify(x) : String(x)).join(" ")); };

// 从签到页 HTML 提取 formhash
function extractFormhash(html) {
  const patterns = [
    /name="formhash"\s+value="([a-f0-9]{8})"/i,
    /formhash=([a-f0-9]{8})/i,
    /formhash\s*:\s*["']([a-f0-9]{8})["']/i,
    /<input\s+type="hidden"\s+name="formhash"\s+value="([a-f0-9]{8})"/i,
  ];
  for (const p of patterns) {
    const m = html.match(p);
    if (m && m[1]) { dlog("formhash 提取成功:", m[1]); return m[1]; }
  }
  dlog("formhash 提取失败，所有正则均未匹配");
  return null;
}

// ★ 从签到页 HTML 精准提取本人连续/累计天数
// 真实结构:
//   <div>连续签到</div><div>4天</div>
//   <div>累计签到</div><div>1827天</div>
function extractMyDays(html) {
  let cont = "", total = "";

  const contM = html.match(/连续签到[\s\S]*?<\/div>\s*<div[^>]*>\s*(\d+)\s*天?\s*<\/div>/i);
  if (contM && contM[1]) cont = contM[1];
  if (!cont) { const m = html.match(/连续签到[\s\S]{0,120}?(\d+)\s*天/i); if (m && m[1]) cont = m[1]; }

  const totalM = html.match(/累计签到[\s\S]*?<\/div>\s*<div[^>]*>\s*(\d+)\s*天?\s*<\/div>/i);
  if (totalM && totalM[1]) total = totalM[1];
  if (!total) { const m = html.match(/(?:累计签到|累积签到)[\s\S]{0,120}?(\d+)\s*天/i); if (m && m[1]) total = m[1]; }

  dlog("签到页提取天数 → 连续:" + (cont || "?") + " 累计:" + (total || "?"));
  return { cont, total };
}

// ★ 从签到页 HTML 提取本次签到积分奖励（lxreward）
function extractReward(html) {
  const m = html.match(/<input[^>]*id="lxreward"[^>]*value="([^"]*)"/i)
         || html.match(/<input[^>]*value="([^"]*)"[^>]*id="lxreward"/i);
  if (m && m[1]) { dlog("积分奖励提取成功:", m[1]); return m[1]; }
  dlog("积分奖励提取失败（可能未签到或无奖励）");
  return "";
}

// 请求封装
function fetchWrap(opt) {
  return new Promise((res, rej) => {
    const headers = Object.assign({
      "User-Agent": UA,
      "Cookie": cookie,
      "Host": "www.chinafix.com",
      "Accept-Language": "zh-CN,zh-Hans;q=0.9",
      "X-Requested-With": "XMLHttpRequest"
    }, opt.headers || {});
    dlog("→ " + opt.method + " " + opt.url);
    $[opt.method.toLowerCase()](
      { url: opt.url, headers, body: opt.body },
      (err, resp, data) => {
        if (err) { dlog("← 请求失败: " + err); rej(err); return; }
        const status = resp && resp.status ? resp.status : (resp && resp.statusCode ? resp.statusCode : "?");
        dlog("← " + status + " | 长度: " + (data || "").length);
        if (verbose) vlog("← 响应前300: " + (data || "").slice(0, 300));
        res({ resp, data: (data || "").toString() });
      }
    );
  });
}

// ========== 主流程 ==========
!(async () => {
  if (!cookie || cookie.length < 50) {
    $.log("❌ 未配置 Cookie 或长度异常");
    $.msg("🔧 迅维网签到", "❌ 无有效 Cookie", "请先访问签到页获取 CK");
    return $.done();
  }

  dlog("启动 | CK长度:", cookie.length, "| 日志:", logLevel);

  try {
    // Step 1: GET 签到页 → 提取 formhash + 连续/累计天数
    dlog("Step 1: 获取签到页...");
    const pageRes = await fetchWrap({
      url: SIGN_PAGE, method: "GET",
      headers: {
        "Accept-Encoding": "br, gzip, deflate",
        "Connection": "keep-alive",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Referer": BASE + "/"
      }
    });

    const html = pageRes.data;
    const formhash = extractFormhash(html);
    const { cont, total } = extractMyDays(html);

    if (!formhash) {
      $.log("❌ 获取 formhash 失败，签到页结构可能已变化");
      $.msg("🔧 迅维网签到", "❌ 获取formhash失败", "签到页结构可能已变化，请检查日志");
      return $.done();
    }

    dlog("使用 formhash:", formhash);

    // Step 2: 提交签到
    dlog("Step 2: 提交签到...");
    const signUrl = BASE + "/plugin.php?id=k_misign:sign&operation=qiandao&format=text&formhash=" + formhash;
    const signRes = await fetchWrap({
      url: signUrl, method: "GET",
      headers: {
        "Accept-Encoding": "br, gzip, deflate",
        "Connection": "keep-alive",
        "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
        "Accept": "*/*",
        "Referer": SIGN_PAGE
      }
    });

    // 解 CDATA
    const cdataMatch = signRes.data.match(/<!\[CDATA\[([\s\S]*?)\]\]>/);
    const text = cdataMatch ? cdataMatch[1].trim() : signRes.data.trim();
    dlog("签到返回:", text.slice(0, 150));

     // Step 3: 判断结果
    // 接口文案区分：本次签成功 → "已签到"；今天已签过 → "今日已签"
    const already = /今日已签/.test(text);
    const success = /^已签到$|签到成功|本次签到/.test(text);

    if (!success && !already && !/连续签到/.test(text)) {
      if (/抱歉.*表单|formhash|无效/.test(text)) {
        $.log("❌ formhash 无效，CK 可能已过期");
        $.msg("🔧 迅维网签到", "❌ 签到失败", "formhash无效，请重新获取CK");
      } else if (/登录|login/i.test(text) && text.length < 200) {
        $.log("❌ Cookie 已失效");
        $.msg("🔧 迅维网签到", "❌ Cookie已失效", "请重新获取");
      } else {
        $.log("⚠️ 未识别返回: " + text.slice(0, 100));
        $.msg("🔧 迅维网签到", "⚠️ 查看日志", text.slice(0, 50));
      }
      return $.done();
    }

    // Step 4: 重新拉签到页，拿最新的连续/累计天数 + 积分奖励
    dlog("Step 4: 拉取最新签到页，提取天数与积分...");
    let cont2 = cont, total2 = total, reward = "";
    try {
      const afterRes = await fetchWrap({
        url: SIGN_PAGE, method: "GET",
        headers: {
          "Accept-Encoding": "br, gzip, deflate",
          "Connection": "keep-alive",
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Referer": BASE + "/"
        }
      });
      const after = extractMyDays(afterRes.data);
      if (after.cont) cont2 = after.cont;
      if (after.total) total2 = after.total;
      reward = extractReward(afterRes.data);
    } catch (e) {
      dlog("拉取最新签到页失败，使用 Step 1 数据:", e);
    }

    // 组装通知
    const lines = [];
    lines.push("连续签到 " + (cont2 || "?") + " 天");
    lines.push("累计签到 " + (total2 || "?") + " 天");
    if (reward) lines.push("积分奖励 +" + reward);
    const body = lines.join("\n");

        if (success) {
      $.log("✅ 签到成功 | " + lines.join(" | "));
      $.msg("🔧 迅维网签到", "✅ 签到成功", body);
    } else if (already) {
      $.log("ℹ️ 今日已签 | " + lines.join(" | "));
      $.msg("🔧 迅维网签到", "ℹ️ 今日已签", body);
    } else {
      $.log("ℹ️ 签到完成 | " + lines.join(" | "));
      $.msg("🔧 迅维网签到", "ℹ️ 签到完成", body);
    }


  } catch (e) {
    $.log("❌ 错误: " + (e && e.message ? e.message : String(e)));
    $.msg("🔧 迅维网签到", "❌ 脚本错误", String(e).slice(0, 50));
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
    log: m => console.log(m),
    get: (o, cb) => isSurge() ? $httpClient.get(o, cb) : $task.fetch(Object.assign({ method: "GET" }, o)).then(r => cb(null, r, r.body), cb),
    post: (o, cb) => isSurge() ? $httpClient.post(o, cb) : $task.fetch(Object.assign({ method: "POST" }, o)).then(r => cb(null, r, r.body), cb),
    done: v => $done(v)
  };
}
