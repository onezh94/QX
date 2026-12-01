/**
 * 👍 迅维网点赞任务（v6 - QX日志逐条进度+统一结果通知+运行耗时）
 * BoxJs: xunwei_task
 * Keys: xunwei_cookie / xunwei_liked_tids / xunwei_task_lastdate / xunwei_task_id / xunwei_task_cancel_log / xunwei_themecolor
 * Settings: xunwei_task_log (string: false/true/verbose) / xunwei_task_cancel (boolean)
 * 兼容: Surge / Quantumult X / Loon
 *
 * 流程: 动态抓任务ID → 预领奖(3次) → 翻页拉帖子 → 逐个点赞(5-12s随机,每步写QX日志) → 满10个轮询领奖(8次×12s) → 可选取消赞(5-12s,静默)
 * v6: 点赞进度用 $.log 输出到QX控制台(不弹通知)，外部只统一通知最终结果；结尾输出总耗时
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
const KEY_CANCEL_SW = "xunwei_task_cancel";

const cookie = $.getdata(KEY_COOKIE) || "";
const logLevel = ($.getdata(KEY_LOG) || "false").toString();
const debug = logLevel === "true" || logLevel === "verbose";
const verbose = logLevel === "verbose";
const cancelEnable = ($.getdata(KEY_CANCEL_SW) || "true").toString() !== "false";

// ========== 常量（写死） ==========
const MAG_SS_KEY = "blebDPrq8xw5R+8L4K0Uzsn3ypjDngQ4RoVcF94Vqfe15sRhT8w/KNZdTmEcQg4a7/ChQUBbeT43dQlARNCNC5ggEN7G3Zu7vj0XWAdDzbZZ9PwTapDN5sFpl9S7Y2Bz901uKFbo8qibwgBMOcZvc8x/wYUgIFAN2I2WVCPXwNs=";
const MAG_VERSION = "iOS-6.1.5-6.1.5-42";
const CAT_ID = 76;
const TARGET = 10;
const MAX_PAGE = 8;
const API = "https://appapi.chinafix.com";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_3_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MAGAPPX|6.1.5-6.1.5-42|iOS 17.3.1 iPhone 14 Pro|xunwei";

// themecolor: 有缓存用缓存，否则默认值 38AEF5
let THEME_COLOR = $.getdata(KEY_THEME) || "38AEF5";

// ========== 工具 ==========
const dlog = (...a) => { if (debug) $.log("[DEBUG] " + a.map(x => typeof x === "object" ? JSON.stringify(x) : String(x)).join(" ")); };
const vlog = (...a) => { if (verbose) $.log("[VERBOSE] " + a.map(x => typeof x === "object" ? JSON.stringify(x) : String(x)).join(" ")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const today = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth()+1).padStart(2,'0') + "-" + String(d.getDate()).padStart(2,'0'); };
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

// 格式化耗时
function fmtTime(ms) {
  if (ms < 1000) return ms + "ms";
  if (ms < 60000) return (ms / 1000).toFixed(1) + "秒";
  return Math.floor(ms / 60000) + "分" + ((ms % 60000) / 1000).toFixed(0) + "秒";
}

// 动态更新 themecolor
function updateThemeColor(text) {
  const m = text.match(/themecolor=([0-9A-F]{6})/i) || text.match(/"themecolor"\s*:\s*"([0-9A-F]{6})"/i) || text.match(/themecolor=([^&"'\s]+)/i);
  if (m && m[1] && m[1] !== THEME_COLOR) {
    THEME_COLOR = m[1];
    $.setdata(KEY_THEME, m[1]);
    dlog("themecolor 已更新:", m[1]);
  }
}

function loadLiked() {
  try { return JSON.parse($.getdata(KEY_LIKED) || "[]"); } catch(e) { return []; }
}
function saveLiked(arr) {
  $.setdata(KEY_LIKED, JSON.stringify(arr.slice(-200)));
}

function loadCancelLog() {
  try { return JSON.parse($.getdata(KEY_CANCEL_LOG) || "[]"); } catch(e) { return []; }
}
function saveCancelLog(arr) {
  $.setdata(KEY_CANCEL_LOG, JSON.stringify(arr.slice(-200)));
}

function saveCookie(oldCk, respHeaders) {
  const sc = respHeaders && (respHeaders["Set-Cookie"] || respHeaders["set-cookie"]);
  if (!sc) return oldCk;
  const map = new Map();
  (oldCk || "").split(";").forEach(x => { const i = x.indexOf("="); if (i > 0) map.set(x.slice(0,i).trim(), x.slice(i+1).trim()); });
  (Array.isArray(sc) ? sc : [sc]).forEach(line => { line.split(",").forEach(x => { const i = x.indexOf("="); if (i > 0) map.set(x.slice(0,i).trim(), x.slice(i+1).trim()); }); });
  const merged = [...map].map(([k,v]) => k + "=" + v).join("; ");
  $.setdata(KEY_COOKIE, merged);
  return merged;
}

// ========== 请求封装 ==========
function fetchWrap(opt) {
  return new Promise((res, rej) => {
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
    if (verbose && opt.body) vlog("→ Body:", opt.body.slice(0, 200));
    $[opt.method.toLowerCase()]({ url: opt.url, headers, body: opt.body }, (err, resp, data) => {
      if (err) { dlog("← 失败:", err); rej(err); return; }
      dlog("← " + (resp.status || resp.statusCode || "?") + " | 长度:" + (data || "").length);
      if (data) updateThemeColor(data.toString());
      res({ resp, data: (data || "").toString() });
    });
  });
}

// ========== 业务逻辑 ==========

async function syncTaskId() {
  let cached = $.getdata(KEY_TASK_ID);
  if (cached && !verbose) { dlog("使用缓存 task_id:", cached); return cached; }
  try {
    const r = await fetchWrap({
      url: API + "/mag/user/v1/user/task?needlogin=1&themecolor=" + THEME_COLOR,
      method: "GET",
      referer: API + "/mag/user/v1/user/task?needlogin=1&themecolor=" + THEME_COLOR
    });
    saveCookie(cookie, r.resp.headers);
    let j; try { j = JSON.parse(r.data); } catch(e) { return cached || null; }
    function find(node) {
      if (!node) return null;
      if (node.title && node.title.includes("点赞") && node.id) return node.id;
      if (node.children && Array.isArray(node.children)) { for (const c of node.children) { const f = find(c); if (f) return f; } }
      if (Array.isArray(node)) { for (const c of node) { const f = find(c); if (f) return f; } }
      return null;
    }
    const id = find(j.data || j);
    if (id) { $.setdata(KEY_TASK_ID, id.toString()); return id.toString(); }
  } catch(e) { dlog("扫描任务列表异常:", e); }
  return cached || null;
}

async function preClaim(taskId) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetchWrap({ url: API + "/mag/user/v1/GradeScore/getScoreTaskReward?id=" + taskId, method: "GET" });
      saveCookie(cookie, r.resp.headers);
      let j; try { j = JSON.parse(r.data); } catch(e) { continue; }
      dlog("预领奖 #" + (i+1) + ":", j.msg || j.code);
      if (j.success || j.code === 101 || (j.msg && j.msg.includes("已"))) return j;
    } catch(e) { dlog("预领奖异常:", e); }
    await sleep(2000);
  }
  return null;
}

async function fetchPosts(page) {
  try {
    const r = await fetchWrap({ url: API + "/mag/circle/v1/forum/threadListPage?cat_id=" + CAT_ID + "&p=" + page + "&themecolor=" + THEME_COLOR, method: "GET" });
    saveCookie(cookie, r.resp.headers);
    let j; try { j = JSON.parse(r.data); } catch(e) { return []; }
    if (j.success && j.data && Array.isArray(j.data.list)) return j.data.list.map(p => String(p.tid)).filter(Boolean);
  } catch(e) { dlog("拉帖异常 p=" + page + ":", e); }
  return [];
}

async function doLike(tid) {
  try {
    const r = await fetchWrap({ url: API + "/mag/circle/v1/Forum/contentAddApplaud", method: "POST", body: "content_id=" + tid, referer: API + "/mag/circle/v1/forum/threadViewPage?tid=" + tid + "&circle_id=&mag_hide_progress=1&themecolor=" + THEME_COLOR });
    saveCookie(cookie, r.resp.headers);
    let j; try { j = JSON.parse(r.data); } catch(e) { return { ok: false, raw: r.data }; }
    const ok = j.success === true || j.code === 101 || (j.msg && j.msg.includes("已赞"));
    return { ok, code: j.code, msg: j.msg };
  } catch(e) { return { ok: false, err: String(e) }; }
}

async function claimReward(taskId) {
  for (let i = 0; i < 8; i++) {
    try {
      const r = await fetchWrap({ url: API + "/mag/user/v1/GradeScore/getScoreTaskReward?id=" + taskId, method: "GET" });
      saveCookie(cookie, r.resp.headers);
      let j; try { j = JSON.parse(r.data); } catch(e) { await sleep(12000); continue; }
      dlog("领奖 #" + (i+1) + ":", j.msg || j.code);
      if (j.success) return { ok: true, data: j.data || j };
      if (j.code === -1 || (j.msg && j.msg.includes("未完成"))) { await sleep(12000); continue; }
      if (j.code === 101 || (j.msg && j.msg.includes("已领"))) return { ok: true, already: true };
    } catch(e) { dlog("领奖异常 #" + (i+1) + ":", e); }
    await sleep(12000);
  }
  return { ok: false };
}

async function cancelTodayLiked(tids) {
  const cancelLog = loadCancelLog();
  let cnt = 0;
  for (const tid of tids) {
    if (cancelLog.includes(tid)) { dlog("跳过已取消:", tid); continue; }
    try {
      const r = await fetchWrap({ url: API + "/mag/circle/v1/Forum/contentCancelApplaud", method: "POST", body: "content_id=" + tid, referer: API + "/mag/circle/v1/forum/threadViewPage?tid=" + tid + "&circle_id=&mag_hide_progress=1&themecolor=" + THEME_COLOR });
      let j; try { j = JSON.parse(r.data); } catch(e) { continue; }
      if (j.success) { cancelLog.push(tid); cnt++; dlog("取消成功:", tid); }
      else dlog("取消失败:", tid, j.msg || "");
    } catch(e) { dlog("取消异常:", tid, e); }
    await sleep(rand(5000, 12000)); // ★ 5-12秒随机，静默
  }
  saveCancelLog(cancelLog);
  return cnt;
}

// ========== 主流程 ==========
!(async () => {
  const startTime = Date.now(); // ★ 计时起点

  if (!cookie) {
    $.log("❌ 未配置 Cookie");
    $.msg("👍 迅维点赞", "❌ 无Cookie", "请到 BoxJs 填写 xunwei_cookie");
    return $.done();
  }

  const lastDate = $.getdata(KEY_LASTDATE) || "";
  const force = verbose;
  if (lastDate === today() && !force) {
    $.log("ℹ️ 今日已执行，跳过（verbose 模式可强制补跑）");
    return $.done();
  }

  dlog("启动 | CK长度:", cookie.length, "| 日志:", logLevel, "| 取消:", cancelEnable);

  try {
    const taskId = await syncTaskId();
    if (!taskId) { $.msg("👍 迅维点赞", "❌ 获取任务ID失败", "检查网络或Cookie"); return $.done(); }

    await preClaim(taskId);

    const liked = loadLiked();
    const todayLiked = [];
    let successCnt = 0, alreadyCnt = 0, failCnt = 0;

    for (let p = 1; p <= MAX_PAGE; p++) {
      if (successCnt + alreadyCnt >= TARGET) break;
      const tids = await fetchPosts(p);
      if (!tids.length) break;
      for (const tid of tids) {
        if (successCnt + alreadyCnt >= TARGET) break;
        if (liked.includes(tid)) continue;
        const r = await doLike(tid);
        if (r.ok) {
          if (r.code === 101) {
            alreadyCnt++;
            $.log(`📍 点赞进度 (${successCnt + alreadyCnt}/${TARGET}) tid=${tid} → 已赞过`); // ★ 只写日志
          } else {
            successCnt++;
            todayLiked.push(tid);
            $.log(`📍 点赞进度 (${successCnt + alreadyCnt}/${TARGET}) tid=${tid} → ✅ 点赞成功`); // ★ 只写日志
          }
          if (!liked.includes(tid)) liked.push(tid);
        } else {
          failCnt++;
          $.log(`📍 点赞进度 (${successCnt + alreadyCnt}/${TARGET}) tid=${tid} → ❌ 失败: ${r.msg || r.err || "未知"}`); // ★ 只写日志
        }
        await sleep(rand(5000, 12000)); // ★ 5-12秒随机
      }
    }

    saveLiked(liked);
    $.log(`📊 点赞完成: 成功${successCnt} 已赞${alreadyCnt} 失败${failCnt}`);

    // 统一结果通知
    let claimOk = false;
    if (successCnt + alreadyCnt >= TARGET) {
      const c = await claimReward(taskId);
      if (c.ok) {
        claimOk = true;
        const tip = c.already ? "今日已领取" : ("+" + (c.data && c.data.score ? c.data.score : "5") + "下载分");
        $.msg("👍 迅维点赞", "🎉 领奖成功", tip + " | 成功" + successCnt + " 已赞" + alreadyCnt);
      } else {
        $.msg("👍 迅维点赞", "⚠️ 领奖未成功", "已赞" + (successCnt+alreadyCnt) + "个，请手动检查");
      }
    } else {
      $.msg("👍 迅维点赞", "⚠️ 未达目标", "有效" + (successCnt+alreadyCnt) + "/" + TARGET + "，明天继续");
    }

    // 取消 + 清理（静默，无通知）
    if (claimOk && cancelEnable && todayLiked.length > 0) {
      const cancelCnt = await cancelTodayLiked(todayLiked);
      $.log("↩️ 取消完成: " + cancelCnt + "/" + todayLiked.length);
      const cancelLog = loadCancelLog();
      saveLiked(liked.filter(t => !cancelLog.includes(t)));
    }

    if (!force) $.setdata(KEY_LASTDATE, today());

    // ★ 总耗时输出
    const elapsed = Date.now() - startTime;
    $.log("⏱️ 总运行时间: " + fmtTime(elapsed));

  } catch(e) {
    $.log("❌ 错误: " + (e.message || String(e)));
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
    get: (o, cb) => isSurge() ? $httpClient.get(o, cb) : $task.fetch(Object.assign({method:"GET"},o)).then(r=>cb(null,r,r.body),cb),
    post: (o, cb) => isSurge() ? $httpClient.post(o, cb) : $task.fetch(Object.assign({method:"POST"},o)).then(r=>cb(null,r,r.body),cb),
    done: v => $done(v)
  };
}