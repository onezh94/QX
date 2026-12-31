// ============================================================
//  QQ音乐 - Cookie 抓取脚本
//  触发即把 Cookie 存进 $prefs('qqmusic_cookie')
//  主脚本会自动读取，无需手动粘贴
//  策略：纯变更检测（无时间锁）——Cookie 没变则完全静默
// ============================================================

const $ = init();
const CK_KEY = 'qqmusic_cookie';
const META_KEY = 'qqmusic_ck_meta';

// ===== 配置 =====
var NOTIFY_ON_CHANGE = true;    // Cookie 有变化时发系统通知
var NOTIFY_ON_SAME   = false;   // Cookie 没变化时也发通知（建议 false）
var LOG_SAME         = false;   // 没变化时打一行日志（调试用）

function main() {
  var raw = '';
  try { raw = typeof $request !== 'undefined' ? ($request.headers.Cookie || $request.headers.cookie || '') : ''; } catch (e) {}

  if (!raw) {
    $.log('[Cookie] ⚠️ 没拿到Cookie（需配 rewrite/script-request-header 触发）');
    var old = readStore(CK_KEY);
    $.log(old ? '[Cookie] 存储里已有旧Cookie，长度=' + old.length : '[Cookie] 存储里也没有，需先抓包触发');
    $.done();
    return;
  }

  var meta = readMeta();
  var changed = (meta.cookie !== raw);

  if (!changed) {
    if (LOG_SAME) $.log('[Cookie] 未变化，跳过（长度=' + raw.length + '）');
    if (NOTIFY_ON_SAME) notify('QQ音乐 Cookie', '本次抓取无变化，长度=' + raw.length);
    $.done();
    return;
  }

  var isFirst = !meta.cookie;
  writeStore(CK_KEY, raw);
  writeMeta({ cookie: raw, ts: Date.now() });

  var info = parseInfo(raw);
  $.log('[Cookie] ✅ 已保存 ' + CK_KEY + '，长度=' + raw.length + (isFirst ? '（首次）' : '（已更新）'));
  $.log('[Cookie] uin=' + info.uin + ' uid=' + info.uid);
  $.log('[Cookie] qm_keyst=' + info.keyst + ' qqmusic_key=' + info.qkey + ' key尾段=...' + info.tail);
  $.log('[Cookie] token过期=' + info.expText + '  ' + (info.expired ? '❌已过期' : '✅未过期'));

  if (NOTIFY_ON_CHANGE) {
    notify(
      isFirst ? '📌 QQ音乐 Cookie 已获取' : '🔄 QQ音乐 Cookie 已更新',
      'uin=' + info.uin + '  长度=' + raw.length,
      'key尾段=...' + info.tail + '  ' + (info.expired ? '⚠️token已过期' : 'token有效')
    );
  }
  $.done();
}

function parseInfo(raw) {
  function pick(n) { var m = raw.match(new RegExp(n + '=([^;]+)')); return m ? m[1].trim() : ''; }
  var key = pick('qm_keyst') || pick('qqmusic_key');
  var exp = pick('psrf_access_token_expiresAt');
  var t = parseInt(exp, 10) * 1000;
  var valid = exp && t > 100000000000;
  return {
    uin: pick('uin') || '(无)',
    uid: pick('uid') || '(无)',
    keyst: raw.indexOf('qm_keyst=') !== -1 ? '有' : '无',
    qkey: raw.indexOf('qqmusic_key=') !== -1 ? '有' : '无',
    tail: key ? key.slice(-6) : '----',
    expText: valid ? new Date(t).toLocaleString() : '(无)',
    expired: valid ? (t < Date.now()) : true
  };
}

function notify(title, sub, body) {
  try {
    if (typeof $notify === 'function') { $notify(title, sub, body); return; }
  } catch (e) {}
  try {
    if (typeof $notification === 'function') { $notification.post(title, sub, body); return; }
  } catch (e) {}
  $.log('[Cookie] (通知接口不可用，仅记录日志) ' + title + ' | ' + sub);
}

function readMeta() {
  var s = readStore(META_KEY);
  if (!s) return { cookie: '', ts: 0 };
  try { var o = JSON.parse(s); return { cookie: o.cookie || '', ts: o.ts || 0 }; }
  catch (e) { return { cookie: '', ts: 0 }; }
}
function writeMeta(o) { writeStore(META_KEY, JSON.stringify(o)); }

function readStore(k) {
  try { if (typeof $persistentStore !== 'undefined') { var v = $persistentStore.read(k); if (v) return v; } } catch (e) {}
  try { if (typeof $prefs !== 'undefined') { var p = $prefs.valueForKey(k); if (p) return p; } } catch (e) {}
  return '';
}
function writeStore(k, v) {
  var ok = false;
  try { if (typeof $persistentStore !== 'undefined') { $persistentStore.write(v, k); ok = true; } } catch (e) {}
  try { if (typeof $prefs !== 'undefined') { $prefs.setValueForKey(v, k); ok = true; } } catch (e) {}
  return ok;
}

function init() {
  var isSurge = function () { return typeof $httpClient !== 'undefined'; };
  var isQuanX = function () { return typeof $task !== 'undefined'; };
  return {
    log: function (m) { console.log(m); },
    get: function (u, cb) {
      if (isSurge()) { $httpClient.get(u, cb); }
      if (isQuanX()) { u.method = 'GET'; $task.fetch(u).then(function (resp) { cb(null, resp, resp.body); }); }
    },
    post: function (r, cb) {
      if (isSurge()) { $httpClient.post(r, cb); }
      if (isQuanX()) { r.method = 'POST'; $task.fetch(r).then(function (resp) { cb(null, resp, resp.body); }); }
    },
    done: function (v) { if (typeof $done !== 'undefined') { try { $done(v || {}); } catch (e) {} } }
  };
}

main();
