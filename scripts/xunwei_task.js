/**
 * 👍 迅维网点赞任务（v9.27.7 - 读分容错 + score_change_str 兜底显示）
 * BoxJs: xunwei_task
 * Cookie: xunwei_cookie（只读不写）
 *
 * v9.27.7: 下载分读取容错（extcredits1 位置未变，仍是 data.extra.extcredits1）
 *          - readDownloadScore 加防缓存时间戳 + 备用字段 gold_num + 失败重试 1 次
 *          - extra 整块缺失时打印 data/extra 键名，便于定位
 *          - claimReward 读分失败时用接口 score_change_str 兜底，不再显示 "4280→?"
 * v9.27.6: 适配新任务接口 data.groups.days
 * v9.27.5: QX 原生超时 + 去掉达标后的空等
 * v9.27.4: 间隔 4~6 秒 + 单请求 10 秒超时不中断 + 重试 1 次
 * v9.27.3: 后台冻结免疫 + 活跃耗时统计
 * v9.27.2: 取消阶段不再被全局超时掐断
 * v9.27.1: 取消阶段不再被 cancelLog 过滤
 * v9.27:   tryLike 内部自增计数，达标即停
 * v9.26:   坏帖从 cancel_log 中删除
 * v9.25:   移除 mag-ss-key；区分"没拿到dayslist"与"真已领完"；倒序补齐；删 preClaim
 * v9.24:   dayslist 无 applaud 条目即判定今日已领完
 */
const $ = init();

// ========== 配置读取 ==========
const KEY_COOKIE     = "xunwei_cookie";
const KEY_LIKED      = "xunwei_liked_tids";
const KEY_LASTDATE   = "xunwei_task_lastdate";
const KEY_TASK_ID    = "xunwei_task_id";
const KEY_CANCEL_LOG = "xunwei_task_cancel_log";
const KEY_THEME      = "xunwei_themecolor";
const KEY_LOG        = "xunwei_task_log";
const KEY_LIKE_MAX   = "xunwei_like_max";

const cookie = $.getdata(KEY_COOKIE) || "";
const logLevel = ($.getdata(KEY_LOG) || "false").toString();
const debug = logLevel === "true" || logLevel === "verbose";
const verbose = logLevel === "verbose";

const rawMax = $.getdata(KEY_LIKE_MAX);
const targetCount = rawMax !== null && rawMax !== "" && !isNaN(parseInt(rawMax)) ? parseInt(rawMax) : 10;
const noLikeMode = targetCount === 0;

// ========== 常量 ==========
const MAG_VERSION = "iOS-6.1.5-6.1.5-42";
const CAT_ID  = 76;
const API     = "https://appapi.chinafix.com";
const UA      = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_3_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MAGAPPX|6.1.5-6.1.5-42|iOS 17.3.1 iPhone 14 Pro|xunwei";

const REQ_TIMEOUT  = 15000;
const PER_ACTION_TIMEOUT = 10000;
const GAP_MIN = 4000;
const GAP_MAX = 6000;
const ACTION_RETRY = 1;

const PER_ACTION_BUDGET = GAP_MAX + PER_ACTION_TIMEOUT;
const GUARD_TIME  = Math.max(90000, targetCount * PER_ACTION_BUDGET + 30000);
const DAYSLIST_RE = /dayslist\s*=\s*(\[[\s\S]*?\])\s*[;\n]/;
const TASK_URL = API + "/mag/user/v1/user/task?summary=1&initial=1";

let THEME_COLOR = $.getdata(KEY_THEME) || "38AEF5";
let __freshTaskId = null;

let finalMsg = null;
function setMsg(title, sub, body) {
  finalMsg = { title: title, sub: sub || "", body: body || "" };
}

// ========== 全局兜底 ==========
let __done = false;
let __abort = false;
let __guard = null;

let __activeMs = 0;
let __segStart = 0;

function markActiveStart() { if (!__segStart) __segStart = Date.now(); }
function markActiveEnd() {
  if (__segStart) { __activeMs += Date.now() - __segStart; __segStart = 0; }
}
function activeMs() { return __activeMs + (__segStart ? Date.now() - __segStart : 0); }

function safeDone() {
  if (__done) return;
  __done = true;
  __abort = true;
  markActiveEnd();
  if (__guard) { clearInterval(__guard); clearTimeout(__guard); __guard = null; }
  if (finalMsg) $.msg(finalMsg.title, finalMsg.sub, finalMsg.body);
  $.done();
}

function startGuard() {
  markActiveStart();
  __guard = setInterval(() => {
    const wall = Date.now() - __startWall;
    if (wall > GUARD_TIME * 3) {
      log("⚠️ 检测到后台冻结/墙钟跳变(" + fmtTime(wall) + ")，立即收尾");
      if (!finalMsg) setMsg("👍 迅维点赞", "⚠️ 后台被中断", "活跃" + fmtTime(activeMs()) + "，可稍后重跑");
      safeDone();
    }
  }, 5000);
}
const __startWall = Date.now();

function cancelGuard(cnt) {
  const ms = Math.max(90000, cnt * PER_ACTION_BUDGET + 30000);
  if (__guard) { clearInterval(__guard); clearTimeout(__guard); __guard = null; }
  __guard = setTimeout(() => {
    log("⚠️ 取消阶段超时(" + ms + "ms)，剩余留到下次继续");
    if (!finalMsg) setMsg("👍 迅维点赞", "⚠️ 取消未完成", "剩余 " + cnt + " 个，下次继续");
    safeDone();
  }, ms);
  return ms;
}

// ========== 日志 ==========
function info(msg) { $.log(msg); }
function log(msg)  { if (debug) $.log(msg); }
function dlog(msg) { if (debug) $.log("❚ [DEBUG] " + msg); }
function vlog(msg) { if (verbose) $.log("❚ [VERBOSE] " + msg); }

// ========== 工具 ==========
function sleep(ms) {
  return new Promise(r => {
    if (__abort) return r();
    markActiveEnd();
    const t0 = Date.now();
    const t = setTimeout(() => {
      const real = Date.now() - t0;
      __activeMs += Math.min(real, ms);
      markActiveStart();
      r();
    }, ms);
    const iv = setInterval(() => {
      if (__abort) { clearTimeout(t); clearInterval(iv); markActiveStart(); r(); }
    }, 200);
  });
}

const pad2 = n => String(n).padStart(2, "0");
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const randGap = () => Math.floor(Math.random() * (GAP_MAX - GAP_MIN + 1)) + GAP_MIN;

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

function parseJson(text) { try { return JSON.parse(text); } catch (e) { return null; } }

// ========== 任务ID解析（v9.27.6 三层定位） ==========
function extractMissionId(html) {
  const raw = String(html || "");
  try {
    const j = parseJson(raw);
    if (j && j.data && j.data.groups) {
      const g = j.data.groups;
      const pools = [g.days || [], g.customerlist || [], g.newUsers || [], g.cloud_ad_task || []];
      for (const arr of pools) {
        if (!Array.isArray(arr) || !arr.length) continue;
        const id = pickIdFromDayslist(arr);
        if (id) { dlog("[新位置] data.groups 命中:" + id); return id; }
      }
      const deep = deepFindApplaud(g);
      if (deep) { dlog("[新位置] groups 深度遍历命中:" + deep); return deep; }
    }

    const m = raw.match(DAYSLIST_RE);
    if (m) {
      const list = JSON.parse(m[1].replace(/，/g, ","));
      const id = pickIdFromDayslist(list);
      if (id) { dlog("[旧位置] dayslist(HTML) 命中:" + id); return id; }
      dlog("[旧位置] dayslist(HTML) 中已无 action=applaud 条目");
    }

    const m2 = raw.match(/"action"\s*:\s*"applaud"[^}]*?"user_mission_id"\s*:\s*(\d+)/);
    if (m2) { dlog("[兜底] 正则命中:" + m2[1]); return parseInt(m2[1]); }
    const m3 = raw.match(/user_mission_id"\s*:\s*(\d+)[^}]*?"action"\s*:\s*"applaud"/);
    if (m3) { dlog("[兜底] 反序正则命中:" + m3[1]); return parseInt(m3[1]); }

    dlog("所有位置均未找到 action=applaud 的 user_mission_id（今日奖励应已领取）");
    return null;
  } catch (e) {
    dlog("解析任务ID失败:" + e.message);
    return null;
  }
}

function pickIdFromDayslist(list) {
  if (!Array.isArray(list)) return null;
  const isDone = x => {
    if (!x) return true;
    if (x.is_complete == 1 || x.complete == 1) return true;
    const bc = String(x.btn_class || "");
    const bt = String(x.btn_text || "");
    if (bc === "taskcomplete") return true;
    if (bc === "getreward" || bc === "taskdoing") return false;
    if (/已领取|已完成/.test(bt)) return true;
    return false;
  };
  const pend = list.find(x => x && x.action === "applaud" && !isDone(x));
  const any  = list.find(x => x && x.action === "applaud");
  const item = pend || any;
  return (item && item.user_mission_id) ? item.user_mission_id : null;
}

function deepFindApplaud(node, depth) {
  if (depth === undefined) depth = 0;
  if (depth > 8 || !node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const el of node) {
      const r = deepFindApplaud(el, depth + 1);
      if (r) return r;
    }
    return null;
  }
  if (node.action === "applaud" && node.user_mission_id) return node.user_mission_id;
  for (const k in node) {
    const r = deepFindApplaud(node[k], depth + 1);
    if (r) return r;
  }
  return null;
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

function isDeadTid(msg) {
  return /不存在|已删除|正在被审核|正在审核|审核中/.test(String(msg || ""));
}

// ========== 请求封装 ==========
function fetchWrap(opt) {
  return new Promise((resolve) => {
    const timeout = opt.timeout || REQ_TIMEOUT;
    const headers = Object.assign({
      "Host": "appapi.chinafix.com",
      "Origin": API,
      "Referer": opt.referer || API + "/mag/circle/v1/forum/threadListPage?cat_id=" + CAT_ID + "&themecolor=" + THEME_COLOR,
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      "Accept": "application/json, text/javascript, */*; q=0.01",
      "mag-version": MAG_VERSION,
      "Cookie": cookie,
      "User-Agent": UA
    }, opt.headers || {});

    dlog("→ " + opt.method + " " + opt.url + (opt.tag ? " [" + opt.tag + "]" : "") + " timeout=" + timeout + "ms");
    if (verbose && opt.body) vlog("→ Body:" + String(opt.body).slice(0, 200));

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      dlog("⚠️ 请求超时(" + timeout + "ms):" + opt.url);
      resolve({ timeout: true, resp: { headers: {} }, data: "", json: null });
    }, timeout + 1000);

    const done = (err, resp, data) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        const to = () => /timed?\s*out|timeout/i.test(String(err && (err.message || err)) || "");
        dlog("← 请求失败:" + err);
        resolve({
          timeout: to(),
          error: to() ? null : err,
          resp: { headers: (resp && resp.headers) || {} },
          data: "", json: null
        });
        return;
      }
      const text = (data || "").toString();
      dlog("← " + (resp.status || resp.statusCode || "?") + " | 长度:" + text.length);
      if (verbose) vlog("← 响应前300:" + text.slice(0, 300));
      updateThemeColor(text);
      resolve({ timeout: false, resp, data: text, json: parseJson(text) });
    };

    if (opt.method.toLowerCase() === "post") $.post({ url: opt.url, headers, body: opt.body, timeout }, done);
    else $.get({ url: opt.url, headers, body: opt.body, timeout }, done);
  });
}

// ========== 登录态校验 ==========
async function checkLogin() {
  const r = await fetchWrap({
    url: TASK_URL + "&_=" + Date.now(),
    method: "GET",
    referer: TASK_URL + "&themecolor=" + THEME_COLOR
  });
  saveCookie(cookie, r.resp.headers);

  if (r.timeout || r.error) {
    info("❌ 网络异常，任务页请求失败");
    setMsg("👍 迅维点赞", "❌ 网络异常", "请求超时，请重试");
    return { ok: false };
  }

  const j = r.json;
  if (j && j.success === true && j.data && j.data.groups) return { ok: true };
  const hasPage = /<!DOCTYPE html>/i.test(r.data) || r.data.includes("dayslist") || r.data.includes("customerlist");
  if (hasPage) return { ok: true };

  if (j && j.success === false && (j.code === 1001 || /登录/.test(String(j.msg || "")))) {
    info("❌ Cookie 对 appapi 未登录：" + (j.msg || "请先登录"));
    setMsg("👍 迅维点赞", "❌ Cookie未登录", "请重抓 appapi Cookie");
    return { ok: false };
  }
  info("❌ Cookie未登录（H5无任务数据）");
  setMsg("👍 迅维点赞", "❌ Cookie未登录", "请重抓 appapi Cookie");
  return { ok: false };
}

// ========== 业务逻辑 ==========

async function refreshTaskId() {
  for (let i = 0; i < 3; i++) {
    const r = await fetchWrap({
      url: TASK_URL + "&_=" + Date.now(),
      method: "GET",
      referer: TASK_URL + "&themecolor=" + THEME_COLOR
    });
    saveCookie(cookie, r.resp.headers);

    if (r.timeout || r.error || !r.data) { dlog("抓task_id #" + (i + 1) + ": 网络失败"); await sleep(1500); continue; }

    const j = r.json;
    const hasNew = j && j.data && j.data.groups;
    if (!DAYSLIST_RE.test(r.data) && !/"action"\s*:\s*"applaud"/.test(r.data) && !/"user_mission_id"/.test(r.data) && !hasNew) {
      dlog("抓task_id #" + (i + 1) + ": 页面无任务数据，重试（不判已领完）");
      await sleep(1500);
      continue;
    }

    const mid = extractMissionId(r.data);
    if (!mid) {
      __freshTaskId = "";
      dlog("无 applaud 条目（今日奖励已领，ID已被回收）");
      return null;
    }

    __freshTaskId = String(mid);
    const old = $.getdata(KEY_TASK_ID);
    if (!old || old !== String(mid)) log("🔄 task_id: " + (old || "无") + " → " + mid);
    $.setdata(KEY_TASK_ID, String(mid));
    return String(mid);
  }
  return null;
}

// ★ v9.27.7: 读分容错——主路径 data.extra.extcredits1 未变，加备用字段+防缓存+重试
async function readDownloadScore() {
  const tryRead = async () => {
    const r = await fetchWrap({
      url: API + "/mag/user/v1/User/getUserInfo?" + Date.now(),
      method: "GET",
      referer: TASK_URL + "&themecolor=" + THEME_COLOR
    });
    if (r.timeout || r.error) return null;
    const d = r.json && r.json.data ? r.json.data : null;
    if (!d) { dlog("getUserInfo 无 data 节点"); return null; }

    const ex = d.extra || {};
    const cands = [ex.extcredits1, ex.gold_num, d.extcredits1, d.gold_num];
    const v = cands.find(x => x !== undefined && x !== null && x !== "" && !isNaN(parseInt(x)));
    if (v === undefined) {
      dlog("未取到 extcredits1 | data键:" + Object.keys(d).join(",") +
           (d.extra ? " | extra键:" + Object.keys(ex).join(",") : " | extra整块缺失"));
      return null;
    }
    const n = parseInt(v);
    dlog("下载分(extcredits1):" + n);
    return n;
  };

  let v = await tryRead();
  if (v === null) { await sleep(1500); v = await tryRead(); dlog("读分重试:" + v); }
  return v;
}

async function fetchNewTids() {
  const r = await fetchWrap({
    url: API + "/mag/info/v3/info/infoListByCatId?cat_id=" + CAT_ID + "&themecolor=" + THEME_COLOR,
    method: "GET"
  });
  saveCookie(cookie, r.resp.headers);

  if (r.timeout || r.error) { info("❌ 首页信息接口失败"); return []; }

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

async function doLikeOnce(tid) {
  const r = await fetchWrap({
    url: API + "/mag/circle/v1/Forum/contentAddApplaud",
    method: "POST", body: "content_id=" + encodeURIComponent(tid),
    timeout: PER_ACTION_TIMEOUT,
    tag: "点赞 " + tid,
    referer: API + "/mag/circle/v1/forum/threadViewPage?tid=" + encodeURIComponent(tid) + "&circle_id=&mag_hide_progress=1&themecolor=" + THEME_COLOR
  });
  saveCookie(cookie, r.resp.headers);
  if (r.timeout || r.error) return { ok: false, netFail: true, msg: r.timeout ? "超时" : String(r.error) };
  if (!r.json) {
    const msg = r.data.slice(0, 80);
    return { ok: /成功|已赞|已评价/.test(msg), dead: isDeadTid(msg), msg };
  }
  const msg = String(r.json.msg || "");
  const ok = r.json.success === true || msg.includes("已赞") || msg.includes("已评价");
  return { ok, dead: isDeadTid(msg), code: r.json.code, msg };
}

async function doCancelOnce(tid) {
  const r = await fetchWrap({
    url: API + "/mag/circle/v1/Forum/contentCancelApplaud",
    method: "POST", body: "content_id=" + encodeURIComponent(tid),
    timeout: PER_ACTION_TIMEOUT,
    tag: "取消 " + tid,
    referer: API + "/mag/circle/v1/forum/threadViewPage?tid=" + encodeURIComponent(tid) + "&circle_id=&mag_hide_progress=1&themecolor=" + THEME_COLOR
  });
  saveCookie(cookie, r.resp.headers);
  if (r.timeout || r.error) return { ok: false, netFail: true, msg: r.timeout ? "超时" : String(r.error) };
  if (!r.json) {
    const msg = r.data.slice(0, 80);
    return { ok: /成功|取消/.test(msg), dead: isDeadTid(msg), msg };
  }
  const msg = String(r.json.msg || "");
  return { ok: r.json.success === true, dead: isDeadTid(msg), msg };
}

async function doLike(tid) {
  for (let i = 0; i <= ACTION_RETRY; i++) {
    const r = await doLikeOnce(tid);
    if (r.ok) return r;
    if (!r.netFail) return r;
    if (i < ACTION_RETRY) { dlog("点赞重试 " + tid + " 第" + (i + 1) + "次"); await sleep(1500); }
  }
  return { ok: false, netFail: true, msg: "超时/失败" };
}

async function doCancel(tid) {
  for (let i = 0; i <= ACTION_RETRY; i++) {
    const r = await doCancelOnce(tid);
    if (r.ok) return r;
    if (!r.netFail) return r;
    if (i < ACTION_RETRY) { dlog("取消重试 " + tid + " 第" + (i + 1) + "次"); await sleep(1500); }
  }
  return { ok: false, netFail: true, msg: "超时/失败" };
}

function classifyNoGain(usedFresh, msg) {
  const m = String(msg || "");
  if (!usedFresh) return "stale";
  if (/已领|已经领取|已领过|重复领取/.test(m)) return "already";
  if (/过期|已结束|不存在|无效|失效/.test(m)) return "stale";
  return "unknown";
}

async function claimReward(taskId, freshId) {
  const dBefore = await readDownloadScore();
  log("领奖前下载分:" + dBefore + " | task_id=" + taskId);

  let lastMsg = "";
  for (let i = 0; i < 8; i++) {
    const r = await fetchWrap({ url: API + "/mag/user/v1/GradeScore/getScoreTaskReward?id=" + taskId, method: "GET" });
    saveCookie(cookie, r.resp.headers);
    const j = r.json;
    lastMsg = j ? String(j.msg || j.code) : (r.timeout ? "超时" : String(r.data || "").slice(0, 40));
    dlog("领奖 #" + (i + 1) + ":" + lastMsg);

    if (r.timeout || r.error) { await sleep(12000); continue; }
    if (j && (j.code === -1 || /未完成|没完成/.test(String(j.msg || "")))) { await sleep(12000); continue; }

    const claimOk = j ? (j.success === true || j.code === 101 || /已领|成功/.test(String(j.msg || "")))
                      : (String(r.data).includes("成功"));
    if (!claimOk) { await sleep(12000); continue; }

    await sleep(2000);
    const dAfter = await readDownloadScore();
    dlog("领奖后下载分:" + dAfter);

    // ★ v9.27.7: 读分缺失时用接口 score_change_str 兜底（如"下载分+5"）
    if ((dAfter === null || dAfter === undefined) && j && j.data && j.data.score_change_str) {
      const mm = String(j.data.score_change_str).match(/(\d+)/);
      if (mm) {
        const g = parseInt(mm[1]);
        dlog("读分缺失，改用接口 score_change_str:" + j.data.score_change_str + " → +" + g);
        return { ok: true, real: true, sb: dBefore, sa: (dBefore !== null && dBefore !== undefined ? dBefore + g : null), gained: g, msg: lastMsg };
      }
    }

    const usedFresh = !freshId || String(freshId) === String(taskId);

    if (dBefore !== null && dBefore !== undefined && dAfter !== null && dAfter !== undefined) {
      const gained = dAfter - dBefore;
      if (gained > 0) return { ok: true, real: true, sb: dBefore, sa: dAfter, gained, msg: lastMsg };

      const kind = classifyNoGain(usedFresh, lastMsg);
      log("⚠️ 下载分未变(" + dBefore + "→" + dAfter + ") 判定=" + kind + " 回包=" + lastMsg);
      if (kind === "stale")   return { ok: false, stale: true,   sb: dBefore, sa: dAfter, usedId: taskId, freshId: freshId, msg: lastMsg, taskId };
      if (kind === "already") return { ok: false, already: true, sb: dBefore, sa: dAfter, usedId: taskId, msg: lastMsg, taskId };
      return { ok: false, unknown: true, sb: dBefore, sa: dAfter, usedId: taskId, msg: lastMsg, taskId };
    }

    log("⚠️ 下载分读数缺失，仅凭接口结果判定:" + lastMsg);
    return { ok: true, real: false, sb: dBefore, sa: dAfter, msg: lastMsg };
  }
  return { ok: false, msg: lastMsg, sb: dBefore, sa: null, taskId };
}

function scoreText(c) {
  if (!c || c.sb === null || c.sb === undefined) return "下载分:未读取";
  if (c.sa === null || c.sa === undefined) return "下载分 " + c.sb + "→?";
  const d = c.sa - c.sb;
  return "下载分 " + c.sb + "→" + c.sa + (d > 0 ? " (+" + d + ")" : d === 0 ? " (±0)" : " (" + d + ")");
}

function notifyOf(c, taskId) {
  const sc = scoreText(c);
  if (!c) return { sub: "下载分:未读取", body: "id=" + taskId };
  if (c.real)    return { sub: "🎉 " + sc, body: "领取成功 实发+" + c.gained + " | id=" + taskId };
  if (c.stale)   return { sub: "⚠️ task_id过期 " + sc, body: "领奖用了旧ID " + c.usedId + "，任务页最新 " + (c.freshId || "无") + " | 请重跑" };
  if (c.already) return { sub: "ℹ️ 今日已领取 " + sc, body: "任务已完成，下载分不再增加 | id=" + c.usedId };
  if (c.unknown) return { sub: "⚠️ 未发放 " + sc, body: "接口:" + (c.msg || "无") + " | id=" + taskId };
  if (c.fake)    return { sub: "⚠️ " + sc, body: "接口报成功但下载分未变 | id=" + taskId };
  return { sub: (c.ok ? "🎉 " : "⚠️ ") + sc, body: (c.msg || "未发放") + " | id=" + taskId };
}

async function tryLike(tid, liked, cancelLog, counter, target, tag) {
  const r = await doLike(tid);

  if (!r.ok && !r.netFail && r.dead) {
    const li = liked.indexOf(tid);
    if (li > -1) liked.splice(li, 1);
    const ci = cancelLog.indexOf(tid);
    if (ci > -1) {
      cancelLog.splice(ci, 1);
      info((tag || "📍") + " tid=" + tid + " → 🗑️ 坏帖已从 cancel_log 删除 (" + (r.msg || "不存在") + ")");
    } else {
      info((tag || "📍") + " tid=" + tid + " → 🗑️ 坏帖跳过 (" + (r.msg || "不存在") + ")");
    }
    return { ok: false, dead: true, netFail: false };
  }

  if (r.ok) {
    const n = counter();
    const ci = cancelLog.indexOf(tid);
    if (ci > -1) cancelLog.splice(ci, 1);
    if (!liked.includes(tid)) liked.push(tid);
    info((tag || "📍") + " (" + n + "/" + target + ") tid=" + tid + " → ✅ " + (r.msg || "成功"));
    return { ok: true, dead: false, netFail: false };
  }

  if (r.netFail) {
    info((tag || "📍") + " tid=" + tid + " → ⏭️ 跳过(" + (r.msg || "超时") + ")");
    return { ok: false, dead: false, netFail: true };
  }

  info((tag || "📍") + " tid=" + tid + " → ❌ " + (r.msg || "失败"));
  return { ok: false, dead: false, netFail: false };
}

async function cancelAll() {
  if (__guard) { clearInterval(__guard); clearTimeout(__guard); __guard = null; }

  const liked = loadLiked();
  if (!liked.length) { dlog("liked为空，跳过取消"); return; }
  const cancelLog = loadCancelLog();
  const pending = liked.slice();
  if (!pending.length) { log("ℹ️ 没有可取消的"); return; }

  const budget = cancelGuard(pending.length);
  log("↩️ 开始取消 " + pending.length + " 个，间隔 " + (GAP_MIN/1000) + "~" + (GAP_MAX/1000) + "s，预算 " + fmtTime(budget));

  let success = 0, failed = 0;
  for (let i = 0; i < pending.length; i++) {
    if (__abort) break;
    if (i > 0) await sleep(randGap());
    const tid = pending[i];
    const r = await doCancel(tid);
    if (r.ok) {
      const idx = liked.indexOf(tid); if (idx > -1) liked.splice(idx, 1);
      if (!cancelLog.includes(tid)) cancelLog.push(tid);
      success++; info("↩️ 取消成功: tid=" + tid);
    } else if (r.netFail) {
      failed++; info("↩️ 跳过: tid=" + tid + " (" + (r.msg || "超时") + ")");
    } else {
      failed++; info("↩️ 取消失败: tid=" + tid + " → " + r.msg);
    }
    saveLiked(liked); saveCancelLog(cancelLog);
  }
  if (__guard) { clearInterval(__guard); clearTimeout(__guard); __guard = null; }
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

  dlog("启动 | CK字段数:" + cookie.split(";").filter(s => s.includes("=")).length +
       " | 日志:" + logLevel + " | 不点赞模式:" + noLikeMode + " | 目标:" + targetCount +
       " | 间隔:" + GAP_MIN + "~" + GAP_MAX + "ms | 动作超时:" + PER_ACTION_TIMEOUT +
       "ms | 看门狗:" + GUARD_TIME + "ms | 存量task_id:" + ($.getdata(KEY_TASK_ID) || "无"));

  try {
    const login = await checkLogin();
    if (!login.ok) return safeDone();

    if (noLikeMode) {
      info("🧪 点赞数量为0：跳过点赞和取消，直接测试领奖流程");
      const taskId = await refreshTaskId();

      if (!taskId && __freshTaskId === "") {
        info("ℹ️ 今日已领完（无 applaud 条目，奖励已领取）");
        setMsg("👍 迅维点赞", "ℹ️ 今日已领完", "奖励已领取，任务ID已回收");
      } else if (!taskId) {
        info("⚠️ 刷新task_id失败（未取到任务页），已跳过领奖");
        setMsg("👍 迅维点赞", "⚠️ 跳过领奖", "task_id刷新失败，可稍后重跑");
      } else {
        const c = await claimReward(taskId, __freshTaskId);
        const n = notifyOf(c, taskId);
        info(n.sub + " | " + n.body);
        setMsg("👍 迅维点赞", n.sub, n.body);
      }
      info("⏱️ 活跃" + fmtTime(activeMs()) + " | 墙钟" + fmtTime(Date.now() - startTime));
      return safeDone();
    }

    const firstId = await refreshTaskId();
    if (firstId) {
      log("🔖 启动task_id:" + firstId + "（任务页仍可领，点赞后再刷一次）");
    } else if (__freshTaskId === "") {
      info("ℹ️ 启动探测：无 applaud 条目（今日已领或ID已回收），仍继续点赞");
    } else {
      info("⚠️ 启动探测未取到任务页，仍继续点赞（领奖前会再刷一次）");
    }

    const liked = loadLiked();
    const cancelLog = loadCancelLog();
    const st = { n: 0 };
    const counter = () => ++st.n;
    let failCnt = 0;

    const newTids = await fetchNewTids();
    const pendingLike = newTids.filter(tid => !liked.includes(tid) && !cancelLog.includes(tid));
    log("🆕 首页新帖可用: " + pendingLike.length + " 个");

    for (let i = 0; i < pendingLike.length; i++) {
      if (__abort || st.n >= targetCount) break;
      if (i > 0) await sleep(randGap());
      const r = await tryLike(pendingLike[i], liked, cancelLog, counter, targetCount, "📍");
      if (!r.ok) failCnt++;
    }

    if (!__abort && st.n < targetCount) {
      const backup = [...cancelLog].reverse().filter(tid => !liked.includes(tid));
      log("🧩 首页新帖不足，从 cancel_log 倒序补齐，可用旧帖 " + backup.length + " 个");
      for (let i = 0; i < backup.length; i++) {
        if (__abort || st.n >= targetCount) break;
        if (i > 0) await sleep(randGap());
        const r = await tryLike(backup[i], liked, cancelLog, counter, targetCount, "📍补");
        if (!r.ok) failCnt++;
      }
    }

    saveLiked(liked); saveCancelLog(cancelLog);
    info("📊 点赞完成: 成功" + st.n + "/" + targetCount + " 失败" + failCnt + " | liked:" + liked.length + " cancelLog:" + cancelLog.length);

    if (st.n >= targetCount && !__abort) {
      const taskId = await refreshTaskId();

      if (!taskId && __freshTaskId === "") {
        info("ℹ️ 今日已领完（无 applaud 条目，奖励已领取）");
        setMsg("👍 迅维点赞", "ℹ️ 今日已领完", "奖励已领取，任务ID已回收");
      } else if (!taskId) {
        info("⚠️ 领奖前刷新task_id失败，跳过领奖（未使用缓存，避免误领旧任务）");
        setMsg("👍 迅维点赞", "⚠️ 跳过领奖", "task_id刷新失败，可稍后重跑");
      } else {
        const c = await claimReward(taskId, __freshTaskId);
        const n = notifyOf(c, taskId);
        info(n.sub + " | " + n.body + " | 有效点赞" + st.n + "/" + targetCount);
        setMsg("👍 迅维点赞", n.sub, n.body + " | 赞" + st.n + "/" + targetCount);
      }
    } else if (!__abort) {
      info("⚠️ 未达目标: 有效" + st.n + "/" + targetCount + "，失败" + failCnt + "，跳过领奖");
      setMsg("👍 迅维点赞", "⚠️ 未达目标", "有效" + st.n + "/" + targetCount + "，失败" + failCnt);
    }

    if (!__abort && liked.length > 0) await cancelAll();
    if (!force) $.setdata(KEY_LASTDATE, today());
    info("⏱️ 活跃" + fmtTime(activeMs()) + " | 墙钟" + fmtTime(Date.now() - startTime));

  } catch (e) {
    info("❌ 错误: " + (e && e.message ? e.message : String(e)));
    setMsg("👍 迅维点赞", "❌ 脚本错误", String(e && e.message ? e.message : e).slice(0, 50));
  }
  safeDone();
})();

function init() {
  const isSurge = () => typeof $httpClient !== "undefined";
  const isQuanX = () => typeof $task !== "undefined";
  return {
    isSurge, isQuanX,
    getdata: k => isSurge() ? $persistentStore.read(k) : $prefs.valueForKey(k),
    setdata: (k, v) => isSurge() ? $persistentStore.write(v, k) : $prefs.setValueForKey(v, k),
    msg: (t, s, b) => isSurge() ? $notification.post(t, s, b) : $notify(t, s, b),
    log: m => console.log(m),
    get: (o, cb) => isSurge()
      ? $httpClient.get(o, cb)
      : $task.fetch(Object.assign({ method: "GET" }, o)).then(r => cb(null, r, r.body), cb),
    post: (o, cb) => isSurge()
      ? $httpClient.post(o, cb)
      : $task.fetch(Object.assign({ method: "POST" }, o)).then(r => cb(null, r, r.body), cb),
    done: v => $done(v)
  };
}