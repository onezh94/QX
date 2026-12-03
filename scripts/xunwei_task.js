/**
 * 👍 迅维网点赞任务（v9.18 - 修复task_id不自动更新）
 * BoxJs: xunwei_task
 * Cookie: xunwei_cookie（只读不写）
 *
 * v9.18: 修复 task_id 不自动更新，每天任务过期后ID变化导致领奖失败
 * v9.17: 修复 TARGET=0 被 ||10 fallback 成10的bug
 * v9.16: 日志分级，开关真正控制输出量
 * v9.15: 点赞/取消间隔改为3-5秒
 * v9.14: cancelLog 上限30，超出按数组顺序淘汰最老的
 * v9.13: 用 infoListByCatId 的 list[].type_value 作新帖源；新的直接赞，不足从cancelLog补；删翻页
 */
const $ = init();

// ========== 配置读取 ==========
const KEY_COOKIE = "xunwei_cookie";
const KEY_LIKED = "xunwei_liked_tids";
const KEY_LASTDATE = "xunwei_task_lastdate";
const KEY_TASK_ID = "xunwei_task_id";
const KEY_CANCEL_LOG = "xunwei_task_cancel_log";
const KEY_THEME = "xunwei_themecolor";
const KEY_LOG = "xunwei_task_log";
const KEY_LIKE_MAX = "xunwei_like_max";

const cookie = $.getdata(KEY_COOKIE) || "";
const logLevel = ($.getdata(KEY_LOG) || "false").toString();
const debug = logLevel === "true" || logLevel === "verbose";
const verbose = logLevel === "verbose";

const rawMax = $.getdata(KEY_LIKE_MAX);
const targetCount = rawMax !== null && rawMax !== "" && !isNaN(parseInt(rawMax)) ? parseInt(rawMax) : 10;
const noLikeMode = targetCount === 0;

// ========== 常量 ==========
const MAG_SS_KEY = "blebDPrq8xw5R+8L4K0Uzsn3ypjDngQ4RoVcF94Vqfe15sRhT8w/KNZdTmEcQg4a7/ChQUBbeT43dQlARNCNC5ggEN7G3Zu7vj0XWAdDzbZZ9PwTapDN5sFpl9S7Y2Bz901uKFbo8qibwgBMOcZvc8x/wYUgIFAN2I2WVCPXwNs=";
const MAG_VERSION = "iOS-6.1.5-6.1.5-42";
const CAT_ID = 76;
const API = "https://appapi.chinafix.com";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_3_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MAGAPPX|6.1.5-6.1.5-42|iOS 17.3.1 iPhone 14 Pro|xunwei";

const REQ_TIMEOUT = 15000;
const GUARD_TIME = Math.max(35000, targetCount * 20000 + 15000);

let THEME_COLOR = $.getdata(KEY_THEME) || "38AEF5";

let finalMsg = null;
function setMsg(title, sub, body) {
  finalMsg = { title: title, sub: sub || "", body: body || "" };
}

// ========== 全局兜底 ==========
let __done = false;
let __abort = false;
let __guard = null;

function safeDone() {
  if (__done) return;
  __done = true;
  __abort = true;
  if (__guard) clearTimeout(__guard);
  if (finalMsg) {
    $.msg(finalMsg.title, finalMsg.sub, finalMsg.body);
  }
  $.done();
}
function startGuard() {
  __guard = setTimeout(() => {
    log("⚠️ 全局超时兜底(" + GUARD_TIME + "ms)，强制结束");
    if (!finalMsg) setMsg("👍 迅维点赞", "⚠️ 运行超时", "请在日志查看详情");
    safeDone();
  }, GUARD_TIME);
}

// ========== 日志 ==========
function info(msg) { $.log(msg); }
function log(msg) { if (debug) $.log(msg); }
function dlog(msg) { if (debug) $.log("❚ [DEBUG] " + msg); }
function vlog(msg) { if (verbose) $.log("❚ [VERBOSE] " + msg); }

// ========== 工具 ==========
function sleep(ms) {
  return new Promise(r => {
    if (__abort) return r();
    const t = setTimeout(() => { clearInterval(iv); r(); }, ms);
    const iv = setInterval(() => {
      if (__abort) { clearTimeout(t); clearInterval(iv); r(); }
    }, 200);
  });
}
const pad2 = n => String(n).padStart(2, "0");
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

function fmtTime(ms) {
  if (ms < 1000) return ms + "ms";
  if (ms < 60000) return (ms / 1000).toFixed(1) + "秒";
  return Math.floor(ms / 60000) + "分" + pad2(Math.floor((ms % 60000) / 1000)) + "秒";
}

function updateThemeColor(text) {
  const s = String(text || "");
  const m = s.match(/themecolor=([0-9A-F]{6})/i) || s.match(/"themecolor"\s*:\s*"([0-9A-F]{6})"/i);
  if (m && m[1] && m[1].toUpperCase() !== THEME_COLOR.toUpperCase()) {
    THEME_COLOR = m[1].toUpperCase();
    $.setdata(KEY_THEME, THEME_COLOR);
    dlog("themecolor 已更新:" + THEME_COLOR);
  }
}

function parseJson(text) {
  try { return JSON.parse(text); } catch (e) { return null; }
}

function extractMissionId(html) {
  try {
    const m = String(html).match(/dayslist\s*=\s*(\[[\s\S]*?\])\s*[;\n]/);
    if (m) {
      const list = JSON.parse(m[1].replace(/，/g, ","));
      const item = list.find(x => x && x.action === "applaud");
      if (item) return item.user_mission_id;
    }
    const m2 = String(html).match(/"action"\s*:\s*"applaud"[^}]*"user_mission_id"\s*:\s*(\d+)/);
    if (m2) return parseInt(m2[1]);
    dlog("未匹配到 dayslist");
    return null;
  } catch (e) {
    dlog("解析 dayslist 失败:" + e.message);
    return null;
  }
}

function loadLiked() {
  try { const arr = JSON.parse($.getdata(KEY_LIKED) || "[]"); return Array.isArray(arr) ? arr.map(String) : []; }
  catch (e) { return []; }
}
function saveLiked(arr) { $.setdata(KEY_LIKED, JSON.stringify([...new Set(arr)].slice(-500))); }

function loadCancelLog() {
  try { const arr = JSON.parse($.getdata(KEY_CANCEL_LOG) || "[]"); return Array.isArray(arr) ? arr.map(String) : []; }
  catch (e) { return []; }
}
function saveCancelLog(arr) { $.setdata(KEY_CANCEL_LOG, JSON.stringify([...new Set(arr)].slice(-30))); }

function saveCookie(oldCk, respHeaders) {
  const sc = respHeaders && (respHeaders["Set-Cookie"] || respHeaders["set-cookie"]);
  if (!sc) return oldCk;
  dlog("收到 Set-Cookie，按设置不写回 xunwei_cookie");
  return oldCk;
}

// ========== 请求封装 ==========
function fetchWrap(opt) {
  return new Promise((resolve, reject) => {
    const headers = Object.assign({
      "Host": "appapi.chinafix.com",
      "Origin": API,
      "Referer": opt.referer || API + "/mag/circle/v1/forum/threadListPage?cat_id=" + CAT_ID + "&themecolor=" + THEME_COLOR,
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      "Accept": "application/json, text/javascript, */*; q=0.01",
      "mag-version": MAG_VERSION,
      "mag-ss-key": MAG_SS_KEY,
      "Cookie": cookie,
      "User-Agent": UA
    }, opt.headers || {});

    dlog("→ " + opt.method + " " + opt.url);
    if (verbose && opt.body) vlog("→ Body:" + String(opt.body).slice(0, 200));

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      dlog("⚠️ 请求超时(" + REQ_TIMEOUT + "ms):" + opt.url);
      resolve({ timeout: true, resp: { headers: {} }, data: "", json: null });
    }, REQ_TIMEOUT);

    const done = (err, resp, data) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        dlog("← 请求失败:" + err);
        resolve({ timeout: false, error: err, resp: { headers: {} }, data: "", json: null });
        return;
      }
      const text = (data || "").toString();
      dlog("← " + (resp.status || resp.statusCode || "?") + " | 长度:" + text.length);
      if (verbose) vlog("← 响应前300:" + text.slice(0, 300));
      updateThemeColor(text);
      resolve({ timeout: false, resp, data: text, json: parseJson(text) });
    };

    if (opt.method.toLowerCase() === "post") $.post({ url: opt.url, headers, body: opt.body }, done);
    else $.get({ url: opt.url, headers, body: opt.body }, done);
  });
}

// ========== 登录态校验 ==========
async function checkLogin() {
  const r = await fetchWrap({
    url: API + "/mag/user/v1/user/task?needlogin=1&themecolor=" + THEME_COLOR,
    method: "GET",
    referer: API + "/mag/user/v1/user/task?needlogin=1&themecolor=" + THEME_COLOR
  });
  saveCookie(cookie, r.resp.headers);

  if (r.timeout || r.error) {
    const cached = $.getdata(KEY_TASK_ID);
    if (cached) { dlog("⚠️ task请求失败，使用缓存 task_id:" + cached); return { ok: true, response: null, fromCache: true }; }
    info("❌ 网络异常且无缓存任务ID");
    setMsg("👍 迅维点赞", "❌ 网络异常", "请求超时，请重试");
    return { ok: false, response: null };
  }

  if (r.data.includes("<!DOCTYPE html>") || r.data.includes("dayslist")) {
    const mid = extractMissionId(r.data);
    if (mid) $.setdata(KEY_TASK_ID, String(mid));
    if (r.data.includes("dayslist") || r.data.includes("customerlist")) return { ok: true, response: r };
    info("❌ Cookie未登录（H5无任务数据）");
    setMsg("👍 迅维点赞", "❌ Cookie未登录", "请重抓 appapi Cookie");
    return { ok: false, response: r };
  }

  const j = r.json;
  if (j && j.success === false) {
    const msg = j.msg || "请先登录";
    if (j.code === 1001 || /请先登录|未登录|登录/.test(msg)) {
      info("❌ Cookie 对 appapi 未登录：" + msg);
      setMsg("👍 迅维点赞", "❌ Cookie未登录", "请重抓 appapi Cookie");
      return { ok: false, response: r };
    }
  }
  return { ok: true, response: r };
}

// ========== 业务逻辑 ==========
// ★ v9.18: 修复 task_id 不自动更新
async function syncTaskId(loginResponse) {
  // 优先从 login 响应重新解析（每天任务ID会刷新）
  if (loginResponse && loginResponse.data) {
    const mid = extractMissionId(loginResponse.data);
    if (mid) {
      $.setdata(KEY_TASK_ID, String(mid));
      dlog("task_id 已从响应更新:" + mid);
      return String(mid);
    }
  }
  // 响应解析失败，尝试重新请求
  const r = await fetchWrap({
    url: API + "/mag/user/v1/user/task?needlogin=1&themecolor=" + THEME_COLOR, method: "GET"
  });
  saveCookie(cookie, r.resp.headers);
  const mid = extractMissionId(r.data);
  if (mid) { $.setdata(KEY_TASK_ID, String(mid)); return String(mid); }
  // 都失败了，兜底用缓存
  const cached = $.getdata(KEY_TASK_ID);
  if (cached) { dlog("⚠️ 解析新task_id失败，兜底用缓存:" + cached); return cached; }
  return null;
}

async function preClaim(taskId) {
  for (let i = 0; i < 3; i++) {
    const r = await fetchWrap({
      url: API + "/mag/user/v1/GradeScore/getScoreTaskReward?id=" + taskId, method: "GET"
    });
    saveCookie(cookie, r.resp.headers);
    if (r.timeout || r.error) { dlog("预领奖 #" + (i + 1) + ": 超时"); continue; }
    dlog("预领奖 #" + (i + 1) + ":" + (r.json ? (r.json.msg || r.json.code) : (r.data.includes("成功") ? "H5成功" : "非JSON")));
    if (!r.json) { if (r.data.includes("成功") || r.data.includes("已领")) return { ok: true, already: true }; continue; }
    if (r.json.success || r.json.code === 101 || /已领|已完成/.test(String(r.json.msg || ""))) return r.json;
    await sleep(2000);
  }
  return null;
}

async function fetchNewTids() {
  const r = await fetchWrap({
    url: API + "/mag/info/v3/info/infoListByCatId?cat_id=" + CAT_ID + "&themecolor=" + THEME_COLOR,
    method: "GET"
  });
  saveCookie(cookie, r.resp.headers);

  if (r.timeout || r.error) {
    info("❌ 首页信息接口失败");
    return [];
  }

  const j = r.json;
  if (!j || !Array.isArray(j.list)) {
    log("⚠️ infoListByCatId 返回异常，前200:" + String(r.data || "").slice(0, 200));
    return [];
  }

  const tids = j.list
    .map(item => {
      let tid = String((item && item.type_value) || "").trim();
      if (!/^\d+$/.test(tid) && item && item.link) {
        const m = String(item.link).match(/tid=(\d+)/);
        if (m) tid = m[1];
      }
      return /^\d+$/.test(tid) ? tid : "";
    })
    .filter(Boolean);

  const uniq = [...new Set(tids)];
  log("📥 infoListByCatId 提取到新帖 tid 共 " + uniq.length + " 个");
  dlog("tid样本:" + JSON.stringify(uniq.slice(0, 10)));
  return uniq;
}

async function doLike(tid) {
  const r = await fetchWrap({
    url: API + "/mag/circle/v1/Forum/contentAddApplaud",
    method: "POST", body: "content_id=" + encodeURIComponent(tid),
    referer: API + "/mag/circle/v1/forum/threadViewPage?tid=" + encodeURIComponent(tid) + "&circle_id=&mag_hide_progress=1&themecolor=" + THEME_COLOR
  });
  saveCookie(cookie, r.resp.headers);
  if (r.timeout || r.error) return { ok: false, netFail: true, msg: "超时" };
  if (!r.json) return { ok: r.data.includes("成功") || r.data.includes("已赞") || r.data.includes("已评价"), msg: r.data.slice(0, 80) };
  const msg = String(r.json.msg || "");
  const ok = r.json.success === true || msg.includes("已赞") || msg.includes("已评价");
  return { ok, code: r.json.code, msg };
}

async function doCancel(tid) {
  const r = await fetchWrap({
    url: API + "/mag/circle/v1/Forum/contentCancelApplaud",
    method: "POST", body: "content_id=" + encodeURIComponent(tid),
    referer: API + "/mag/circle/v1/forum/threadViewPage?tid=" + encodeURIComponent(tid) + "&circle_id=&mag_hide_progress=1&themecolor=" + THEME_COLOR
  });
  saveCookie(cookie, r.resp.headers);
  if (r.timeout || r.error) return { ok: false, netFail: true, msg: "超时" };
  if (!r.json) return { ok: r.data.includes("成功") || r.data.includes("取消"), msg: r.data.slice(0, 80) };
  return { ok: r.json.success === true, msg: r.json.msg || "" };
}

async function claimReward(taskId) {
  for (let i = 0; i < 8; i++) {
    const r = await fetchWrap({
      url: API + "/mag/user/v1/GradeScore/getScoreTaskReward?id=" + taskId, method: "GET"
    });
    saveCookie(cookie, r.resp.headers);
    const j = r.json;
    dlog("领奖 #" + (i + 1) + ":" + (j ? (j.msg || j.code) : (r.timeout ? "超时" : "非JSON")));
    if (r.timeout || r.error) { await sleep(12000); continue; }
    if (!j) { if (r.data.includes("成功")) return { ok: true }; if (r.data.includes("未完成")) { await sleep(12000); continue; } await sleep(12000); continue; }
    if (j.success) return { ok: true, data: j.data || j };
    if (j.code === 101 || /已领|已经领取/.test(String(j.msg || ""))) return { ok: true, already: true };
    if (j.code === -1 || /未完成/.test(String(j.msg || ""))) { await sleep(12000); continue; }
    await sleep(12000);
  }
  return { ok: false };
}

async function cancelAll() {
  const liked = loadLiked();
  if (!liked.length) { dlog("liked为空，跳过取消"); return; }
  const cancelLog = loadCancelLog();
  const pending = liked.filter(tid => !cancelLog.includes(tid));
  if (!pending.length) { log("ℹ️ 没有可取消的"); return; }

  let success = 0, failed = 0, netFailCnt = 0;
  for (const tid of pending) {
    if (__abort) break;
    const r = await doCancel(tid);
    if (r.netFail) { failed++; netFailCnt++; if (netFailCnt >= 3) { info("❌ 取消连续网络失败，中止"); break; } continue; }
    if (r.ok) { const idx = liked.indexOf(tid); if (idx > -1) liked.splice(idx, 1); cancelLog.push(tid); success++; info("↩️ 取消成功: tid=" + tid); }
    else { failed++; info("↩️ 取消失败: tid=" + tid + " → " + r.msg); }
    await sleep(rand(3000, 5000));
  }
  saveLiked(liked); saveCancelLog(cancelLog);
  info("📊 取消完成: 成功" + success + " 失败" + failed + " | liked剩余:" + liked.length + " cancelLog:" + cancelLog.length);
}

// ========== 主流程 ==========
!(async () => {
  startGuard();
  const startTime = Date.now();

  if (!cookie) {
    info("❌ 未配置 xunwei_cookie");
    setMsg("👍 迅维点赞", "❌ 无Cookie", "请到 BoxJs 填写 xunwei_cookie");
    return safeDone();
  }

  const lastDate = $.getdata(KEY_LASTDATE) || "";
  const force = verbose;

  if (lastDate === today() && !force && !noLikeMode) {
    info("ℹ️ 今日已执行，跳过（verbose 模式可强制补跑）");
    setMsg("👍 迅维点赞", "ℹ️ 今日已执行", "跳过（verbose 可强制补跑）");
    return safeDone();
  }

  dlog("启动 | CK长度:" + cookie.length + " | 日志:" + logLevel + " | 不点赞模式:" + noLikeMode + " | 目标:" + targetCount + " | 超时:" + GUARD_TIME + "ms");

  try {
    const login = await checkLogin();
    if (!login.ok) return safeDone();

    if (noLikeMode) {
      info("🧪 点赞数量为0：跳过点赞和取消，直接测试领奖流程");
      const taskId = await syncTaskId(login.response);  // ★ 用 login 响应更新
      if (!taskId) {
        info("❌ 无任务ID，H5解析失败");
        setMsg("👍 迅维点赞", "❌ 无任务ID", "H5解析失败，请检查Cookie");
        return safeDone();
      }
      const c = await claimReward(taskId);
      if (c.ok) {
        const tip = c.already ? "今日奖励已领取" : ("奖励：" + (c.data && c.data.score ? "+" + c.data.score : "已发放"));
        info("🎉 [测试]领奖完成: " + tip);
        setMsg("👍 迅维点赞", "🎉 [测试]领奖完成", tip);
      } else {
        info("⚠️ [测试]领奖未完成");
        setMsg("👍 迅维点赞", "⚠️ [测试]领奖未完成", "请检查是否已点够" + targetCount + "个");
      }
      info("⏱️ 总运行时间: " + fmtTime(Date.now() - startTime));
      return safeDone();
    }

    const taskId = await syncTaskId(login.response);  // ★ 用 login 响应更新
    if (!taskId) {
      info("❌ 获取任务ID失败");
      setMsg("👍 迅维点赞", "❌ 获取任务ID失败", "未找到点赞任务，请看日志");
      return safeDone();
    }
    await preClaim(taskId);

    const liked = loadLiked();
    const cancelLog = loadCancelLog();
    let successCnt = 0, failCnt = 0, netFailCnt = 0;

    const newTids = await fetchNewTids();

    let pendingLike = newTids.filter(tid =>
      !liked.includes(tid) &&
      !cancelLog.includes(tid)
    );
    log("🆕 首页新帖可用: " + pendingLike.length + " 个");

    for (const tid of pendingLike) {
      if (__abort || successCnt >= targetCount) break;

      const r = await doLike(tid);
      if (r.netFail) { failCnt++; netFailCnt++; if (netFailCnt >= 3) { info("❌ 连续网络失败，中止"); break; } continue; }

      if (r.ok) {
        successCnt++;
        if (!liked.includes(tid)) liked.push(tid);
        info("📍 (" + successCnt + "/" + targetCount + ") tid=" + tid + " → ✅ " + (r.msg || "成功"));
      } else {
        failCnt++;
        info("📍 (" + successCnt + "/" + targetCount + ") tid=" + tid + " → ❌ " + (r.msg || "失败"));
      }
      await sleep(rand(3000, 5000));
    }

    if (!__abort && successCnt < targetCount) {
      const backup = cancelLog.filter(tid => !liked.includes(tid));
      log("🧩 首页新帖不足，从 cancelLog 补齐，可用旧帖 " + backup.length + " 个");

      for (const tid of backup) {
        if (__abort || successCnt >= targetCount) break;

        const r = await doLike(tid);
        if (r.netFail) { failCnt++; netFailCnt++; if (netFailCnt >= 3) { info("❌ 连续网络失败，中止"); break; } continue; }

        if (r.ok) {
          successCnt++;
          const ci = cancelLog.indexOf(tid);
          if (ci > -1) cancelLog.splice(ci, 1);
          if (!liked.includes(tid)) liked.push(tid);
          info("📍补 (" + successCnt + "/" + targetCount + ") tid=" + tid + " → ✅ " + (r.msg || "成功"));
        } else {
          failCnt++;
          info("📍补 (" + successCnt + "/" + targetCount + ") tid=" + tid + " → ❌ " + (r.msg || "失败"));
        }
        await sleep(rand(3000, 5000));
      }
    }

    saveLiked(liked); saveCancelLog(cancelLog);
    info("📊 点赞完成: 成功" + successCnt + "/" + targetCount + " 失败" + failCnt + " | liked:" + liked.length + " cancelLog:" + cancelLog.length);

    if (successCnt >= targetCount) {
      const c = await claimReward(taskId);
      if (c.ok) {
        const tip = c.already ? "今日奖励已领取" : ("奖励：" + (c.data && c.data.score ? "+" + c.data.score : "已发放"));
        info("🎉 领奖完成: " + tip + " | 有效点赞" + successCnt + "/" + targetCount);
        setMsg("👍 迅维点赞", "🎉 领奖完成", tip + " | 成功" + successCnt + "/" + targetCount);
      } else {
        info("⚠️ 领奖未完成: 有效点赞" + successCnt + "/" + targetCount);
        setMsg("👍 迅维点赞", "⚠️ 领奖未完成", "有效点赞" + successCnt + "/" + targetCount);
      }
    } else {
      info("⚠️ 未达目标: 有效" + successCnt + "/" + targetCount + "，失败" + failCnt);
      setMsg("👍 迅维点赞", "⚠️ 未达目标", "有效" + successCnt + "/" + targetCount + "，失败" + failCnt);
    }

    if (!__abort && liked.length > 0) await cancelAll();

    if (!force) $.setdata(KEY_LASTDATE, today());
    info("⏱️ 总运行时间: " + fmtTime(Date.now() - startTime));

  } catch (e) {
    info("❌ 错误: " + (e && e.message ? e.message : String(e)));
    setMsg("👍 迅维点赞", "❌ 脚本错误", String(e && e.message ? e.message : e).slice(0, 50));
  }
  safeDone();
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