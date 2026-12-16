/**
 * 🐶 哈士奇签到（自动登录版 v3.6 - openid免密换Session）
 * BoxJs 容器: hashiqi.app.sub
 * keys: hashiqi_user / hashiqi_pwd / hashiqi_cookie(自动) / hashiqi_viewstate(自动) / hashiqi_openid(自动) / hashiqi_log
 * 流程: CK有效→签到 | CK失效→openid换Session→签到 | 换不动→密码登录→签到
 * v3.6: 新增 dt_cookie_openid_remember 免密换Session；修 vsRetry 清零bug；Cookie全量保存
 */
const $ = init();

// ========== 配置 ==========
const KEY_USER = "hashiqi_user";
const KEY_PWD = "hashiqi_pwd";
const KEY_CK = "hashiqi_cookie";
const KEY_VS = "hashiqi_viewstate";
const KEY_OID = "hashiqi_openid";
const KEY_LOG = "hashiqi_log";
const user = $.getdata(KEY_USER) || "";
const pwd = $.getdata(KEY_PWD) || "";
let savedCk = $.getdata(KEY_CK) || "";
let savedOid = $.getdata(KEY_OID) || "";   // ★ 长期openid凭证
const logLevel = ($.getdata(KEY_LOG) || "false").toString();
const debug = logLevel === "true" || logLevel === "verbose";
const verbose = logLevel === "verbose";

let vsCache = {};
try { const raw = $.getdata(KEY_VS); if (raw) vsCache = JSON.parse(raw); } catch(e) { vsCache = {}; }
const vsCacheValid = () => vsCache && vsCache.vs && (Date.now() - (vsCache.ts || 0) < 25 * 60 * 1000);

const BASE = "https://www.haxiaohaios2.com";
const LOGIN = BASE + "/aspx3/mobile/login.aspx";
const SIGN = BASE + "/aspx3/mobile/qiandao.aspx";
const CENTER = BASE + "/aspx3/mobile/usercenter.aspx?action=index";
const AJAX_URL = BASE + "/ashx/Honor.ashx";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_3_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3.1 Mobile/15E148 Safari/604.1";

const dlog = (...a) => { if (debug) $.log("[DEBUG] " + a.map(x => (typeof x === "object" ? JSON.stringify(x) : String(x))).join(" ")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ★ 从CK中抽取openid（原样，不编解码）
function pickOpenid(ck) {
  const m = String(ck || "").match(/(?:^|;\s*)dt_cookie_openid_remember=DTcms=([^;]*)/i);
  return m ? m[1] : "";
}
// ★ 保存openid到独立key
function saveOpenid(ck) {
  const oid = pickOpenid(ck);
  if (oid && oid !== savedOid) {
    savedOid = oid;
    $.setdata(KEY_OID, oid);
    dlog("openid已更新: " + oid.slice(0, 12) + "...");
  }
}
// ★ 抽取dt密码字段（非登录密码）
function pickDtPwd(ck) {
  const m = String(ck || "").match(/(?:^|;\s*)dt_cookie_user_pwd_remember=DTcms=([^;]*)/i);
  return m ? m[1] : "";
}

function saveVs(vs, vsg, ev) {
  vsCache = { vs, vsg: vsg || "1E359395", ev: ev || "", ts: Date.now() };
  $.setdata(KEY_VS, JSON.stringify(vsCache));
  dlog("VIEWSTATE已缓存: " + vs.slice(0, 30) + "...");
}
function clearVs() { vsCache = {}; $.setdata(KEY_VS, ""); dlog("VIEWSTATE缓存已清除"); }

function cleanCookieStr(str) {
  return String(str || "").split("; ").map(part => {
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
  const out = {}; const re = /<input[^>]*>/gi; let m;
  while ((m = re.exec(html))) {
    const nm = m[0].match(/name=["']([^"']+)["']/i);
    if (nm) out[nm[1]] = (m[0].match(/value=["']([^"']*)["']/i) || [])[1] || "";
  }
  return out;
}
function pickHidden(html, name) {
  html = String(html || "");
  const pats = [new RegExp(`name=["']${name}["'][^>]*value=["']([^"']*)["']`, "i"),
                new RegExp(`value=["']([^"']*)["']\\s*name=["']${name}["']`, "i")];
  for (const re of pats) { const m = html.match(re); if (m && m[1]) return m[1]; }
  return "";
}
function ckFrom(resp) {
  const sc = resp.headers && (resp.headers["Set-Cookie"] || resp.headers["set-cookie"]);
  let ck = "";
  if (sc) {
    (Array.isArray(sc) ? sc : [sc]).forEach(line => {
      const kv = String(line).split(";")[0].trim();
      const i = kv.indexOf("=");
      if (i > 0) {
        const k = kv.slice(0, i).trim(), v = kv.slice(i + 1).trim();
        const re = new RegExp("(^|;\\s*)" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "=[^;]*", "i");
        ck = re.test(ck) ? ck.replace(re, "$1" + k + "=" + v) : (ck ? ck + "; " + k + "=" + v : k + "=" + v);
      }
    });
  }
  return ck;
}
// ★ 全量合并，不过滤名字，值原样搬运
function mergeCookies(setCk, existing) {
  let ck = cleanCookieStr(existing || "");
  if (!setCk) return ck;
  (Array.isArray(setCk) ? setCk : [setCk]).forEach(line => {
    const kv = String(line).split(";")[0].trim();
    if (!kv.includes("=")) return;
    const i = kv.indexOf("=");
    const k = kv.slice(0, i).trim(), v = kv.slice(i + 1).trim();
    const re = new RegExp("(^|;\\s*)" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "=[^;]*", "i");
    ck = re.test(ck) ? ck.replace(re, "$1" + k + "=" + v) : (ck ? ck + "; " + k + "=" + v : k + "=" + v);
  });
  return ck;
}

function parseState(body) {
  let d;
  try { d = JSON.parse(String(body || "").replace(/^\uFEFF/, "")); } catch (e) { return null; }
  const signed = d.signedToday === "True" || d.signedToday === true || d.signedToday === "true";
  let days = parseInt(d.continuousDays || 0), jifen = parseInt(d.addjifen || 0);
  if (jifen <= 50) jifen = 50 + (days - 1) * 5;
  if (days <= 1) {
    const list = Array.isArray(d.signedDates) ? d.signedDates : [];
    const now = new Date(), dow = now.getDay(), monday = new Date(now);
    monday.setDate(now.getDate() - (dow === 0 ? 6 : dow - 1));
    const fmt = x => x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, '0') + "-" + String(x.getDate()).padStart(2, '0');
    const limit = dow === 0 ? 6 : dow - 1;
    let cnt = 0;
    for (let i = 0; i <= limit; i++) {
      const dt = new Date(monday); dt.setDate(monday.getDate() + i);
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
  return !(/账号登录|立即登录|重置密码/.test(html) && !/今日签到|今日已签到|退出|注销/.test(html));
}
function getSignState(ck, cb) {
  $.post({ url: AJAX_URL, headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded", "Cookie": ck, "Referer": SIGN, "X-Requested-With": "XMLHttpRequest" }, body: "control=list2&nowmonth=" + (new Date().getMonth() + 1) }, (err, resp, body) => {
    if (err) return cb(null);
    ck = mergeCookies(resp.headers && (resp.headers["Set-Cookie"] || resp.headers["set-cookie"]), ck);
    saveOpenid(ck);
    cb(parseState(body), ck, isCkValid(body));
  });
}

// ★★★ 用openid换全新Session（免密）★★★
function refreshSessionByOpenid(cb) {
  if (!savedOid) return cb(null);
  const dtPwd = "";  // 从已存CK里取，见下方调用处传入
  dlog("尝试用openid刷新Session...");
  const oidCk = "dt_cookie_remember=DTcms=0; dt_cookie_user_name_remember=DTcms=" + encodeURIComponent(user)
              + (dtPwd ? "; dt_cookie_user_pwd_remember=DTcms=" + dtPwd : "")
              + "; dt_cookie_openid_remember=DTcms=" + savedOid;
  $.get({ url: SIGN + "?t=" + Date.now(), headers: { "User-Agent": UA, "Cookie": oidCk, "Referer": CENTER, "Accept": "text/html" } }, (err, resp, body) => {
    if (err) { dlog("openid刷新请求失败"); return cb(null); }
    const h = String(body || "");
    let ck = mergeCookies(resp.headers && (resp.headers["Set-Cookie"] || resp.headers["set-cookie"]), oidCk);
    const newSid = (ck.match(/ASP.NET_SessionId=([^;]*)/i) || [])[1] || "";
    const vs = pickHidden(h, "__VIEWSTATE");
    // 被弹回登录页 或 拿不到新Session+VS → 失败
    if (/txtUser_sign_in|立即登录|账号登录/.test(h) && !vs) {
      dlog("openid刷新失败：仍被弹登录页");
      return cb(null);
    }
    if (!vs) { dlog("openid刷新失败：无VIEWSTATE"); return cb(null); }
    dlog("✓ openid刷新Session成功，新SessionId:" + newSid.slice(0, 12) + "... VIEWSTATE:有");
    $.setdata(KEY_CK, ck);
    saveOpenid(ck);
    saveVs(vs, pickHidden(h, "__VIEWSTATEGENERATOR") || "1E359395", pickHidden(h, "__EVENTVALIDATION"));
    cb({ ck, vs, vsg: pickHidden(h, "__VIEWSTATEGENERATOR") || "1E359395", ev: pickHidden(h, "__EVENTVALIDATION") });
  });
}

function refreshVs(ck, cb) {
  dlog("尝试用现有CK刷新VIEWSTATE...");
  $.get({ url: SIGN + "?t=" + Date.now(), headers: { "User-Agent": UA, "Cookie": ck, "Referer": CENTER, "Accept": "text/html" } }, (err, resp, body) => {
    if (err) return cb(null);
    const h = String(body || "");
    ck = mergeCookies(resp.headers && (resp.headers["Set-Cookie"] || resp.headers["set-cookie"]), ck);
    saveOpenid(ck);
    const vs = pickHidden(h, "__VIEWSTATE");
    if (!vs) return cb(null);
    saveVs(vs, pickHidden(h, "__VIEWSTATEGENERATOR") || "1E359395", pickHidden(h, "__EVENTVALIDATION"));
    $.setdata(KEY_CK, ck);
    cb({ ck, vs, vsg: vsCache.vsg, ev: vsCache.ev });
  });
}

// ========== 密码登录（兜底，顺手刷openid） ==========
function doLogin(cb) {
  dlog("开始密码登录...");
  $.get({ url: LOGIN + "?t=" + Date.now(), headers: { "User-Agent": UA, "Accept": "text/html" } }, (err, resp, body) => {
    if (err) { dlog("登录页失败"); return cb(null); }
    let ck = cleanCookieStr(ckFrom(resp));
    if (!ck) { dlog("无Session"); return cb(null); }
    ck += "; dt_cookie_remember=DTcms=0; dt_cookie_user_name_remember=DTcms=" + user + "; dt_cookie_user_pwd_remember=DTcms=" + pwd;
    const inputs = collectInputs(String(body || ""));
    const f = Object.assign({}, inputs, { __EVENTTARGET: "btnLogin", __EVENTARGUMENT: "", txtUser_sign_in: user, txtPwd_sign_in: pwd, save_pass: "", btnLogin: "立即登录" });
    const b = Object.keys(f).map(k => encodeURIComponent(k) + "=" + encodeURIComponent(f[k])).join("&");
    $.post({ url: LOGIN, headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded", "Referer": LOGIN, "Cookie": ck }, body: b }, (e2, r2, b2) => {
      if (e2) { dlog("登录POST失败"); return cb(null); }
      ck = mergeCookies(r2.headers && (r2.headers["Set-Cookie"] || r2.headers["set-cookie"]), ck);
      $.get({ url: LOGIN + "?t=" + Date.now(), headers: { "User-Agent": UA, "Cookie": ck, "Referer": LOGIN, "Accept": "text/html" } }, (e3, r3, b3) => {
        if (e3) { dlog("验证失败"); return cb(null); }
        const vh = String(b3 || "");
        ck = cleanCookieStr(mergeCookies(r3.headers && (r3.headers["Set-Cookie"] || r3.headers["set-cookie"]), ck));
        const ok = /usercenter/i.test(r3.url || "") || (/退出|积分|余额|个人中心/i.test(vh) && !/立即登录|txtUser_sign_in/i.test(vh));
        if (!ok) { dlog("登录失败"); return cb(null); }
        dlog("✓ 密码登录成功，CK长度:" + ck.length);
        $.setdata(KEY_CK, ck); savedCk = ck;
        saveOpenid(ck);            // ★ 顺手刷新长期凭证
        clearVs();
        sleep(800).then(() => {
          $.get({ url: SIGN + "?t=" + Date.now(), headers: { "User-Agent": UA, "Cookie": ck, "Referer": CENTER, "Accept": "text/html" } }, (eW, rW, bW) => {
            if (!eW && rW) { ck = mergeCookies(rW.headers && (rW.headers["Set-Cookie"] || rW.headers["set-cookie"]), ck); saveOpenid(ck); }
            const vs = pickHidden(String(bW || ""), "__VIEWSTATE");
            if (vs) saveVs(vs, pickHidden(String(bW || ""), "__VIEWSTATEGENERATOR") || "1E359395", pickHidden(String(bW || ""), "__EVENTVALIDATION"));
            dlog("预热签到页 " + (eW ? "失败" : "完成") + "，VIEWSTATE:" + (vs ? "有" : "无"));
            $.setdata(KEY_CK, ck);
            sleep(300).then(() => cb(ck));
          });
        });
      });
    });
  });
}

function postSign(ck, vs, vsg, ev, cb) {
  const f = { __EVENTTARGET: "_lbtqd", __EVENTARGUMENT: "", __VIEWSTATE: vs, __VIEWSTATEGENERATOR: vsg };
  if (ev) f.__EVENTVALIDATION = ev;
  const b = Object.keys(f).map(k => encodeURIComponent(k) + "=" + encodeURIComponent(f[k])).join("&");
  $.post({ url: SIGN, headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded", "Cookie": ck, "Referer": SIGN }, body: b }, (err, resp, body) => {
    if (err) { cb(false, false); return; }
    ck = mergeCookies(resp.headers && (resp.headers["Set-Cookie"] || resp.headers["set-cookie"]), ck);
    saveOpenid(ck);
    const nv = pickHidden(String(body || ""), "__VIEWSTATE");
    if (nv && nv !== vs) saveVs(nv, pickHidden(String(body || ""), "__VIEWSTATEGENERATOR") || "1E359395", pickHidden(String(body || ""), "__EVENTVALIDATION"));
    $.setdata(KEY_CK, ck);
    sleep(2500).then(() => {
      getSignState(ck, (st) => {
        if (st && st.signed) { $.log("✅ 签到成功！本周第" + st.days + "天，+" + st.jifen + "狗粮"); $.msg("🐶 哈士奇", "✅ 签到成功", "本周第 " + st.days + " 天，+" + st.jifen + " 狗粮"); cb(true, false); }
        else if (st) { $.log("⚠️ 签到完成但状态未变"); $.msg("🐶 哈士奇", "⚠️ 未生效", "请手动确认"); cb(true, false); }
        else cb(false, true);
      });
    });
  });
}

// ========== 主流程 ==========
!(async () => {
  if (!user || !pwd) { $.log("❌ 未配置账号密码"); $.msg("🐶 哈士奇", "❌ 未配置", "请设置 hashiqi_user / hashiqi_pwd"); return $.done(); }
  dlog("启动 v3.6 | CK:" + savedCk.length + " | openid:" + (savedOid ? "有" : "无") + " | VS:" + (vsCacheValid() ? "有效" : "无效") + " | 日志:" + logLevel);

  if (savedCk && savedCk.length > 0) {
    $.post({ url: AJAX_URL, headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded", "Cookie": savedCk, "Referer": SIGN, "X-Requested-With": "XMLHttpRequest" }, body: "control=list2&nowmonth=" + (new Date().getMonth() + 1) }, (err, resp, body) => {
      savedCk = mergeCookies(resp.headers && (resp.headers["Set-Cookie"] || resp.headers["set-cookie"]), savedCk);
      saveOpenid(savedCk);
      if (!err && isCkValid(body)) {
        dlog("CK有效，直接签到");
        runSign(savedCk, vsCacheValid());
      } else {
        // ★ CK失效 → 先试openid
        dlog("CK已失效，优先尝试openid刷新Session");
        $.log("🔄 CK 已失效，尝试 openid 免密刷新...");
        const dtPwd = pickDtPwd(savedCk);
        tryOpenidThenSign(dtPwd, 0);
      }
    });
  } else {
    dlog("无CK，直接密码登录");
    $.log("🔄 无 Cookie，正在登录...");
    doLogin((n) => { if (!n) { $.msg("🐶 哈士奇", "❌ 登录失败", "请检查账号密码"); return $.done(); } runSign(n, false); });
  }

  // ★ openid刷新 → 成功签到 / 失败回落密码登录
  function tryOpenidThenSign(dtPwd, round) {
    if (!savedOid) { dlog("无openid，直接密码登录"); return doLoginFallback(); }
    const oidCk2 = "dt_cookie_remember=DTcms=0; dt_cookie_user_name_remember=DTcms=" + encodeURIComponent(user)
                 + (dtPwd ? "; dt_cookie_user_pwd_remember=DTcms=" + dtPwd : "")
                 + "; dt_cookie_openid_remember=DTcms=" + savedOid;
    $.get({ url: SIGN + "?t=" + Date.now(), headers: { "User-Agent": UA, "Cookie": oidCk2, "Referer": CENTER, "Accept": "text/html" } }, (err, resp, body) => {
      const h = String(body || "");
      let ck = mergeCookies(resp.headers && (resp.headers["Set-Cookie"] || resp.headers["set-cookie"]), oidCk2);
      const vs = pickHidden(h, "__VIEWSTATE");
      if (err || (!vs && /txtUser_sign_in|立即登录|账号登录/.test(h))) {
        dlog("openid免密失败（第" + (round+1) + "次），回落密码登录");
        $.log("⚠️ openid 免密失败，回落密码登录...");
        return doLoginFallback();
      }
      if (!vs) { dlog("openid刷新无VS，回落密码登录"); return doLoginFallback(); }
      const sid = (ck.match(/ASP.NET_SessionId=([^;]*)/i) || [])[1] || "";
      dlog("✓ openid免密成功，新SessionId:" + sid.slice(0,12) + "...");
      $.log("✅ openid 免密刷新 Session 成功");
      $.setdata(KEY_CK, ck); savedCk = ck; saveOpenid(ck);
      saveVs(vs, pickHidden(h, "__VIEWSTATEGENERATOR") || "1E359395", pickHidden(h, "__EVENTVALIDATION"));
      runSign(ck, true);
    });
  }
  function doLoginFallback() {
    doLogin((n) => { if (!n) { $.msg("🐶 哈士奇", "❌ 登录失败", "请检查账号密码"); return $.done(); } runSign(n, false); });
  }

  let vsRetry = 0;
  const MAX_VS_RETRY = 2;
  let loginRetry = 0;      // ★ 修bug：本次运行累计重登次数，不在成功路径清零
  const MAX_LOGIN_RETRY = 2;

  function runSign(ck, useCachedVs) {
    getSignState(ck, (preSt, ck2, valid) => {
      if (!valid && preSt === null) {
        if (loginRetry < MAX_LOGIN_RETRY) {
          loginRetry++;
          dlog("状态获取时CK过期，尝试openid/密码重登 " + loginRetry + "/" + MAX_LOGIN_RETRY);
          clearVs();
          return tryOpenidThenSign(pickDtPwd(savedCk), 0);
        }
        $.log("❌ 重登重试" + MAX_LOGIN_RETRY + "次仍失败");
        return $.done();
      }
      if (preSt && preSt.signed) {
        $.log("ℹ️ 今日已签（本周第" + preSt.days + "天，+" + preSt.jifen + "狗粮）");
        $.msg("🐶 哈士奇", "ℹ️ 今日已签", "本周第 " + preSt.days + " 天，+" + preSt.jifen + " 狗粮");
        if (!vsCacheValid()) {
          $.get({ url: SIGN + "?t=" + Date.now(), headers: { "User-Agent": UA, "Cookie": ck2, "Referer": CENTER, "Accept": "text/html" } }, (eS, rS, bS) => {
            if (!eS) {
              ck2 = mergeCookies(rS.headers && (rS.headers["Set-Cookie"] || rS.headers["set-cookie"]), ck2);
              saveOpenid(ck2);
              const vs = pickHidden(String(bS || ""), "__VIEWSTATE");
              if (vs) saveVs(vs, pickHidden(String(bS || ""), "__VIEWSTATEGENERATOR") || "1E359395", pickHidden(String(bS || ""), "__EVENTVALIDATION"));
              $.setdata(KEY_CK, ck2);
              dlog("顺手缓存VS: " + (vs ? "成功" : "失败"));
            }
            $.done();
          });
        } else { dlog("VS缓存已有效"); $.done(); }
        return;
      }
      if (useCachedVs && vsCache.vs) {
        dlog("使用缓存VIEWSTATE直接POST");
        return postSign(ck2, vsCache.vs, vsCache.vsg, vsCache.ev, (ok, needR) => {
          if (ok) return $.done();
          if (needR) refreshVs(ck2, (r) => {
            if (!r) { clearVs(); return tryOpenidThenSign(pickDtPwd(savedCk), 0); }
            postSign(r.ck, r.vs, r.vsg, r.ev, () => $.done());
          });
        });
      }
      $.get({ url: SIGN + "?t=" + Date.now(), headers: { "User-Agent": UA, "Cookie": ck2, "Referer": CENTER, "Accept": "text/html" } }, (e4, r4, b4) => {
        if (e4) { $.log("❌ 签到页失败"); return $.done(); }
        const hs = String(b4 || "");
        ck2 = mergeCookies(r4.headers && (r4.headers["Set-Cookie"] || r4.headers["set-cookie"]), ck2);
        saveOpenid(ck2);
        const vs = pickHidden(hs, "__VIEWSTATE"), vsg = pickHidden(hs, "__VIEWSTATEGENERATOR") || "1E359395", ev = pickHidden(hs, "__EVENTVALIDATION");
        if (!vs) {
          if (vsRetry < MAX_VS_RETRY) {
            vsRetry++;
            $.log("⚠️ 签到页返回无表单页面，重登重试 " + vsRetry + "/" + MAX_VS_RETRY);
            clearVs();
            return tryOpenidThenSign(pickDtPwd(savedCk), 0);
          }
          $.log("❌ 无VIEWSTATE（重试" + vsRetry + "次仍无表单）");
          return $.done();
        }
        vsRetry = 0;
        saveVs(vs, vsg, ev);
        const sa = (hs.match(/[\s\S]{0,500}_lbtqd[\s\S]{0,500}/i) || [""])[0];
        if (/disabled=["']disabled["'][^>]*_lbtqd/i.test(hs) || /_lbtqd[^>]*disabled["']/i.test(hs) || /今日已签到|已签到成功|明天再来/.test(sa)) { $.log("ℹ️ 今日已签"); return $.done(); }
        postSign(ck2, vs, vsg, ev, () => $.done());
      });
    });
  }
})();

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