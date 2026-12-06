/**
 * 🐶 哈士奇签到（自动登录版 v3.3 - 修复首次「无VIEWSTATE」）
 * BoxJs 容器: hashiqi.app.sub
 * 配置: hashiqi_user / hashiqi_pwd / hashiqi_cookie（自动写入） / hashiqi_log
 * v3.1: CK过期检查 + 自动登录 + 修复Set-Cookie属性污染
 * v3.2: 签到页无VIEWSTATE时自动识别登录页/失效CK并重登重试，登录成功后延迟落盘
 * v3.3: 登录后预热签到页建立session；无VIEWSTATE不再区分登录页，一律重登重试
 */
const $ = init();

// ========== 配置读取 ==========
const KEY_USER = "hashiqi_user";
const KEY_PWD = "hashiqi_pwd";
const KEY_CK = "hashiqi_cookie";  // ★ 和BoxJs订阅对齐
const KEY_LOG = "hashiqi_log";
const user = $.getdata(KEY_USER) || "";
const pwd = $.getdata(KEY_PWD) || "";
let savedCk = $.getdata(KEY_CK) || "";
const logLevel = ($.getdata(KEY_LOG) || "false").toString();
const debug = logLevel === "true" || logLevel === "verbose";
const verbose = logLevel === "verbose";

// ========== 常量（保持原样，未做任何改动） ==========
const BASE = "https://www.haxiaohaios2.com";
const LOGIN = BASE + "/aspx3/mobile/login.aspx";
const SIGN = BASE + "/aspx3/mobile/qiandao.aspx";
const CENTER = BASE + "/aspx3/mobile/usercenter.aspx?action=index";
const AJAX_URL = BASE + "/ashx/Honor.ashx";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_3_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3.1 Mobile/15E148 Safari/604.1";

// ========== 工具 ==========
const dlog = (...a) => { if (debug) $.log("[DEBUG] " + a.map(x => (typeof x === "object" ? JSON.stringify(x) : String(x))).join(" ")); };
const vlog = (...a) => { if (verbose) $.log("[VERBOSE] " + a.map(x => (typeof x === "object" ? JSON.stringify(x) : String(x))).join(" ")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ★ 清洗单个cookie字符串，去掉value里混入的 ; path=/ 等垃圾
function cleanCookieStr(str) {
  return str.split("; ").map(part => {
    const i = part.indexOf("=");
    if (i < 0) return "";
    const k = part.slice(0, i).trim();
    let v = part.slice(i + 1).trim();
    const semi = v.indexOf(";");
    if (semi > 0) v = v.slice(0, semi).trim();
    return k + "=" + v;
  }).filter(p => p.includes("=")).join("; ");
}

function collectInputs(html) {
  const out = {};
  const re = /<input[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const nameMatch = m[0].match(/name=["']([^"']+)["']/i);
    if (nameMatch) out[nameMatch[1]] = (m[0].match(/value=["']([^"']*)["']/i) || [])[1] || "";
  }
  return out;
}

function pickHidden(html, name) {
  html = String(html || "");
  const patterns = [
    new RegExp(`name=["']${name}["'][^>]*value=["']([^"']*)["']`, "i"),
    new RegExp(`value=["']([^"']*)["']\\s*name=["']${name}["']`, "i")
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m && m[1]) return m[1];
  }
  return "";
}

// ★ 修复：只取第一个分号前的key=value，绝不混入属性
function ckFrom(resp) {
  const sc = resp.headers && (resp.headers["Set-Cookie"] || resp.headers["set-cookie"]);
  let ck = "";
  if (sc) {
    (Array.isArray(sc) ? sc : [sc]).forEach(line => {
      const kv = String(line).split(";")[0].trim();
      const i = kv.indexOf("=");
      if (i > 0) {
        const k = kv.slice(0, i).trim();
        const v = kv.slice(i + 1).trim();
        const regex = new RegExp("(^|;\\s*)" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "=[^;]*", "i");
        ck = regex.test(ck) ? ck.replace(regex, "$1" + k + "=" + v) : (ck ? ck + "; " + k + "=" + v : k + "=" + v);
      }
    });
  }
  return ck;
}

// ★ 修复：合并时先清洗existing，防止脏值传播
function mergeCookies(setCk, existing) {
  let ck = cleanCookieStr(existing || "");
  if (!setCk) return ck;
  (Array.isArray(setCk) ? setCk : [setCk]).forEach(line => {
    const kv = String(line).split(";")[0].trim();
    if (!kv.includes("=")) return;
    const k = kv.split("=")[0].trim(), v = kv.split("=").slice(1).join("=").trim();
    const regex = new RegExp("(^|;\\s*)" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "=[^;]*", "i");
    ck = regex.test(ck) ? ck.replace(regex, "$1" + k + "=" + v) : (ck ? ck + "; " + k + "=" + v : k + "=" + v);
  });
  return ck;
}

// ========== Honor.ashx 状态解析 ==========
function parseState(body) {
  let d;
  try { d = JSON.parse(String(body || "").replace(/^\uFEFF/, "")); } catch (e) { return null; }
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

function isCkValid(body) {
  const html = String(body || "");
  if (/账号登录|立即登录|重置密码/.test(html) && !/今日签到|今日已签到|退出|注销/.test(html)) return false;
  return true;
}

function getSignState(ck, cb) {
  $.post({
    url: AJAX_URL,
    headers: {
      "User-Agent": UA,
      "Content-Type": "application/x-www-form-urlencoded",
      "Cookie": ck,
      "Referer": SIGN,
      "X-Requested-With": "XMLHttpRequest"
    },
    body: "control=list2&nowmonth=" + (new Date().getMonth() + 1)
  }, (err, resp, body) => {
    if (err) return cb(null);
    ck = mergeCookies(resp.headers && (resp.headers["Set-Cookie"] || resp.headers["set-cookie"]), ck);
    const st = parseState(body);
    cb(st, ck, isCkValid(body));
  });
}

// ========== 自动登录 ==========
function doLogin(cb) {
  dlog("开始自动登录...");
  $.get({ url: LOGIN + "?t=" + Date.now(), headers: { "User-Agent": UA, "Accept": "text/html" } }, (err, resp, body) => {
    if (err) { dlog("登录页失败"); return cb(null); }
    let ck = ckFrom(resp);
    // ★ 清洗，确保无属性垃圾
    ck = cleanCookieStr(ck);
    dlog("清洗后ck:" + ck);

    if (!ck) { dlog("无Session"); return cb(null); }

    // 预置 dt_cookie（拼的是干净的）
    ck += "; dt_cookie_remember=DTcms=0; dt_cookie_user_name_remember=DTcms=" + user + "; dt_cookie_user_pwd_remember=DTcms=" + pwd;
    const inputs = collectInputs(String(body || ""));

    // POST 登录
    const loginFields = Object.assign({}, inputs, { __EVENTTARGET: "btnLogin", __EVENTARGUMENT: "", txtUser_sign_in: user, txtPwd_sign_in: pwd, save_pass: "", btnLogin: "立即登录" });
    let loginBody = Object.keys(loginFields).map(k => encodeURIComponent(k) + "=" + encodeURIComponent(loginFields[k])).join("&");

    $.post({ url: LOGIN, headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded", "Referer": LOGIN, "Cookie": ck }, body: loginBody }, (err2, resp2, body2) => {
      if (err2) { dlog("登录POST失败"); return cb(null); }
      ck = mergeCookies(resp2.headers && (resp2.headers["Set-Cookie"] || resp2.headers["set-cookie"]), ck);

      // 验证登录
      $.get({ url: LOGIN + "?t=" + Date.now(), headers: { "User-Agent": UA, "Cookie": ck, "Referer": LOGIN, "Accept": "text/html" } }, (err3, resp3, body3) => {
        if (err3) { dlog("验证失败"); return cb(null); }
        const vHtml = String(body3 || "");
        ck = mergeCookies(resp3.headers && (resp3.headers["Set-Cookie"] || resp3.headers["set-cookie"]), ck);
        // ★ 最终清洗再保一道
        ck = cleanCookieStr(ck);
        const loginOk = /usercenter/i.test(resp3.url || "") || (/退出|积分|余额|个人中心/i.test(vHtml) && !/立即登录|txtUser_sign_in/i.test(vHtml));
        if (!loginOk) { dlog("登录失败"); return cb(null); }

        dlog("✓ 登录成功，新CK长度:" + ck.length + " | " + ck.slice(0, 120));
        $.setdata(KEY_CK, ck); // ★ 持久化到 hashiqi_cookie
        savedCk = ck;          // ★ v3.2: 同步内存，避免同一次运行内状态不一致

        // ★ v3.3: 等服务器同步session，并先访问一次签到页把它"预热"出来
        // 首次运行拿到"非登录页壳页面"多半就是登录后的第一个签到页请求 response 尚未成型
        sleep(800).then(() => {
          $.get({ url: SIGN + "?t=" + Date.now(), headers: { "User-Agent": UA, "Cookie": ck, "Referer": CENTER, "Accept": "text/html" } }, (eW, rW, bW) => {
            if (!eW && rW) ck = mergeCookies(rW.headers && (rW.headers["Set-Cookie"] || rW.headers["set-cookie"]), ck);
            dlog("预热签到页 " + (eW ? "失败" : "完成") + "，VIEWSTATE:" + (pickHidden(String(bW || ""), "__VIEWSTATE") ? "有" : "无"));
            $.setdata(KEY_CK, ck);
            sleep(300).then(() => cb(ck));
          });
        });
      });
    });
  });
}

// ========== 主流程 ==========
!(async () => {
  if (!user || !pwd) {
    $.log("❌ 未配置账号密码");
    $.msg("🐶 哈士奇", "❌ 未配置", "请设置 hashiqi_user / hashiqi_pwd");
    return $.done();
  }

  dlog("启动 v3.3 | 已有CK长度:" + savedCk.length + " | 日志:" + logLevel);

  if (savedCk && savedCk.length > 0) {
    dlog("检测到已有CK，验证有效性...");
    $.post({
      url: AJAX_URL,
      headers: {
        "User-Agent": UA,
        "Content-Type": "application/x-www-form-urlencoded",
        "Cookie": savedCk,
        "Referer": SIGN,
        "X-Requested-With": "XMLHttpRequest"
      },
      body: "control=list2&nowmonth=" + (new Date().getMonth() + 1)
    }, (err, resp, body) => {
      // 合并可能的Set-Cookie
      savedCk = mergeCookies(resp.headers && (resp.headers["Set-Cookie"] || resp.headers["set-cookie"]), savedCk);
      if (err || !isCkValid(body)) {
        dlog("CK已过期/无效，触发自动登录");
        $.log("🔄 CK 已过期，正在重新登录...");
        doLogin((newCk) => {
          if (!newCk) { $.msg("🐶 哈士奇", "❌ 登录失败", "请检查账号密码"); return $.done(); }
          runSign(newCk);
        });
      } else {
        dlog("CK有效，直接签到");
        runSign(savedCk);
      }
    });
  } else {
    dlog("无CK，直接登录");
    $.log("🔄 无 Cookie，正在登录...");
    doLogin((newCk) => {
      if (!newCk) { $.msg("🐶 哈士奇", "❌ 登录失败", "请检查账号密码"); return $.done(); }
      runSign(newCk);
    });
  }

  // ★ 重试计数器，放到 runSign 外面，防止极端情况下死循环
  let vsRetry = 0;
  const MAX_VS_RETRY = 2;

  function runSign(ck) {
    getSignState(ck, (preSt, ck2, valid) => {
      if (!valid && preSt === null) {
        dlog("签到状态获取时CK过期，重新登录");
        doLogin((newCk2) => { if (!newCk2) return $.done(); runSign(newCk2); });
        return;
      }
      if (preSt && preSt.signed) {
        $.log("ℹ️ 今日已签（本周第" + preSt.days + "天，+" + preSt.jifen + "狗粮）");
        $.msg("🐶 哈士奇", "ℹ️ 今日已签", "本周第 " + preSt.days + " 天，+" + preSt.jifen + " 狗粮");
        return $.done();
      }

      $.get({ url: SIGN + "?t=" + Date.now(), headers: { "User-Agent": UA, "Cookie": ck2, "Referer": CENTER, "Accept": "text/html" } }, (err4, resp4, body4) => {
        if (err4) { $.log("❌ 签到页失败"); return $.done(); }
        const hSign = String(body4 || "");
        ck2 = mergeCookies(resp4.headers && (resp4.headers["Set-Cookie"] || resp4.headers["set-cookie"]), ck2);

        const vsSign = pickHidden(hSign, "__VIEWSTATE");
        const vsgSign = pickHidden(hSign, "__VIEWSTATEGENERATOR") || "1E359395";
        const evSign = pickHidden(hSign, "__EVENTVALIDATION");

        // ★ v3.3 核心：没拿到 VIEWSTATE 一律重登重试（不再区分登录页/非登录页）
        if (!vsSign) {
          const looksLogin = /txtUser_sign_in|立即登录|账号登录|重置密码/.test(hSign);
          if (vsRetry < MAX_VS_RETRY) {
            vsRetry++;
            $.log("⚠️ 签到页返回" + (looksLogin ? "登录页" : "无表单的壳页面") + "（无VIEWSTATE），自动重登重试 " + vsRetry + "/" + MAX_VS_RETRY + " ...");
            dlog("页面片段: " + hSign.replace(/\s+/g, " ").slice(0, 200));
            return doLogin((newCk3) => {
              if (!newCk3) { $.log("❌ 重登失败"); return $.done(); }
              runSign(newCk3);
            });
          }
          // 重试耗尽：打印片段帮助排查
          $.log("❌ 无VIEWSTATE（已重登重试" + vsRetry + "次仍无表单）");
          dlog("页面片段: " + hSign.replace(/\s+/g, " ").slice(0, 300));
          $.msg("🐶 哈士奇", "❌ 无VIEWSTATE", "签到页未返回表单，请查看日志");
          return $.done();
        }
        vsRetry = 0; // 拿到 VIEWSTATE 说明页面正常，重置计数

        const sa = (hSign.match(/[\s\S]{0,500}_lbtqd[\s\S]{0,500}/i) || [""])[0];
        if (/disabled=["']disabled["'][^>]*_lbtqd/i.test(hSign) || /_lbtqd[^>]*disabled=["']disabled["']/i.test(hSign) || /今日已签到|已签到成功|明天再来签到|明日再来签到|今日已完成签到/.test(sa)) {
          $.log("ℹ️ 今日已签");
          $.msg("🐶 哈士奇", "ℹ️ 已签到", "无需重复");
          return $.done();
        }

        const sHidden = collectInputs(hSign);
        const sFields = Object.assign({}, sHidden, { __EVENTTARGET: "_lbtqd", __EVENTARGUMENT: "", __VIEWSTATE: vsSign, __VIEWSTATEGENERATOR: vsgSign });
        if (evSign) sFields.__EVENTVALIDATION = evSign;
        let sBody = Object.keys(sFields).map(k => encodeURIComponent(k) + "=" + encodeURIComponent(sFields[k])).join("&");

        $.post({ url: SIGN, headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded", "Cookie": ck2, "Referer": SIGN }, body: sBody }, (err5, resp5, body5) => {
          if (err5) { $.log("❌ 签到POST失败"); return $.done(); }
          ck2 = mergeCookies(resp5.headers && (resp5.headers["Set-Cookie"] || resp5.headers["set-cookie"]), ck2);

          sleep(2500).then(() => {  // ★ 从1200加到2500，给服务器多一点时间
            getSignState(ck2, (finSt) => {
              if (finSt && finSt.signed) {
                $.log("✅ 签到成功！本周第" + finSt.days + "天，+" + finSt.jifen + "狗粮");
                $.msg("🐶 哈士奇", "✅ 签到成功", "本周第 " + finSt.days + " 天，+" + finSt.jifen + " 狗粮");
              } else if (finSt) {
                $.log("⚠️ 签到完成但状态未变");
                $.msg("🐶 哈士奇", "⚠️ 未生效", "请手动确认");
              } else {
                $.log("⚠️ 二次确认失败，但签到POST已提交");
                $.msg("🐶 哈士奇", "✅ 签到完成", "状态确认失败，请手动查看");
              }
              $.done();
            });
          });
        });
      });
    });
  }
})();

// ========== 兼容层（保持原样） ==========
function init() {
  const isSurge = () => typeof $httpClient !== "undefined";
  const isQuanX = () => typeof $task !== "undefined";
  return {
    isSurge, isQuanX,
    getdata: k => isSurge() ? $persistentStore.read(k) : $prefs.valueForKey(k),
    setdata: (k, v) => isSurge() ? $persistentStore.write(v, k) : $prefs.setValueForKey(v, k),
    log: m => console.log(m),
    msg: (t, s, b) => isSurge() ? $notification.post(t, s, b) : $notify(t, s, b),
    get: (o, cb) => isSurge() ? $httpClient.get(o, cb) : $task.fetch(Object.assign({method:"GET"},o)).then(r=>cb(null,r,r.body),cb),
    post: (o, cb) => isSurge() ? $httpClient.post(o, cb) : $task.fetch(Object.assign({method:"POST"},o)).then(r=>cb(null,r,r.body),cb),
    done: v => $done(v)
  };
}
