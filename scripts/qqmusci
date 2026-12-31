// ============================================================
//  QQ音乐金币中心 - 超级会员体验 定时自动兑换
//  v8.6 - CONFIG 读取 QX 应用订阅设置项（qqmusic_*）
//         兼容：无设置时回落到内置默认值
// ============================================================

const $ = init();

// ========== SHA1 ==========
function sha1(str) {
  var msg = [], i, c;
  for (i = 0; i < str.length; i++) {
    c = str.charCodeAt(i);
    if (c < 128) msg.push(c);
    else if (c < 2048) { msg.push(192 | (c >> 6)); msg.push(128 | (c & 63)); }
    else { msg.push(224 | (c >> 12)); msg.push(128 | ((c >> 6) & 63)); msg.push(128 | (c & 63)); }
  }
  var bitLen = msg.length * 8;
  msg.push(0x80);
  while (msg.length % 64 !== 56) msg.push(0);
  var hi = Math.floor(bitLen / 4294967296), lo = bitLen >>> 0;
  msg.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
  msg.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
  var W = new Array(80), h0 = 1732584193, h1 = 4023233417, h2 = 2562383102, h3 = 271733878, h4 = 3285377520, A, B, C, D, E, t;
  for (var bs = 0; bs < msg.length; bs += 64) {
    for (i = 0; i < 16; i++) W[i] = (msg[bs + i * 4] << 24) | (msg[bs + i * 4 + 1] << 16) | (msg[bs + i * 4 + 2] << 8) | (msg[bs + i * 4 + 3]);
    for (i = 16; i < 80; i++) { var e = W[i - 3] ^ W[i - 8] ^ W[i - 14] ^ W[i - 16]; W[i] = (e << 1) | (e >>> 31); }
    A = h0; B = h1; C = h2; D = h3; E = h4;
    for (i = 0; i < 80; i++) {
      if (i < 20) t = (B & C) | ((~B) & D);
      else if (i < 40) t = B ^ C ^ D;
      else if (i < 60) t = (B & C) | (B & D) | (C & D);
      else t = B ^ C ^ D;
      var s = (A << 5) | (A >>> 27);
      t = (s + t + E + W[i] + (i < 20 ? 1518500249 : i < 40 ? 1859775393 : i < 60 ? 2400959708 : 3395469782)) | 0;
      E = D; D = C; C = (B << 30) | (B >>> 2); B = A; A = t;
    }
    h0 = (h0 + A) | 0; h1 = (h1 + B) | 0; h2 = (h2 + C) | 0; h3 = (h3 + D) | 0; h4 = (h4 + E) | 0;
  }
  function hx(v) { var s = ''; for (var k = 7; k >= 0; k--) s += ((v >>> (k * 4)) & 15).toString(16); return s; }
  return hx(h0) + hx(h1) + hx(h2) + hx(h3) + hx(h4);
}

var P1 = [23, 14, 6, 36, 16, 40, 7, 19];
var P2 = [16, 1, 32, 12, 19, 27, 8, 5];
var SCR = [89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179];
var CH = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function zzcSign(text) {
  var hash = sha1(text);
  var p1 = '', p2 = '', i;
  for (i = 0; i < P1.length; i++) p1 += hash.charAt(P1[i]);
  for (i = 0; i < P2.length; i++) p2 += hash.charAt(P2[i]);
  var arr = [];
  for (i = 0; i < 20; i++) arr.push(SCR[i] ^ parseInt(hash.substr(i * 2, 2), 16));
  var b64 = '';
  for (i = 0; i < arr.length; i += 3) {
    if (i + 2 < arr.length) {
      b64 += CH.charAt(arr[i] >> 2); b64 += CH.charAt(((arr[i] & 3) << 4) | (arr[i + 1] >> 4));
      b64 += CH.charAt(((arr[i + 1] & 15) << 2) | (arr[i + 2] >> 6)); b64 += CH.charAt(arr[i + 2] & 63);
    } else if (i + 1 < arr.length) {
      b64 += CH.charAt(arr[i] >> 2); b64 += CH.charAt(((arr[i] & 3) << 4) | (arr[i + 1] >> 4)); b64 += CH.charAt(((arr[i + 1] & 15) << 2));
    } else { b64 += CH.charAt(arr[i] >> 2); b64 += CH.charAt((arr[i] & 3) << 4); }
  }
  return ('zzc' + p1 + b64.replace(/[\\/+=]/g, '') + p2).toLowerCase();
}

function calcGTk(skey) {
  var hash = 5381;
  for (var i = 0; i < skey.length; i++) { hash += (hash << 5) + skey.charCodeAt(i); }
  return hash & 0x7fffffff;
}

// ========== 设置读取（v8.6 新增） ==========
// 优先读 QX 应用订阅里写的 qqmusic_* 设置，读不到用默认值
function loadCfg(key, def) {
  try {
    var v = typeof $prefs !== 'undefined' ? $prefs.valueForKey(key) : (typeof $persistentStore !== 'undefined' ? $persistentStore.read(key) : '');
    return (v === undefined || v === null || v === '') ? def : v;
  } catch (e) { return def; }
}
function parsePriority(str) {
  var arr = String(str || '').split(/[,\s，]+/);
  var out = [];
  for (var i = 0; i < arr.length; i++) {
    var n = parseInt(arr[i], 10);
    if (n > 0 && out.indexOf(n) === -1) out.push(n);
  }
  return out.length ? out : [7, 6, 5, 3, 2, 1];
}

// ========== CONFIG ==========
var CONFIG = {
  // ↓ 全部由订阅设置项控制（可在 QX 界面直接改，无需改脚本）
  taskIDPriority: parsePriority(loadCfg('qqmusic_priority', '7,6,5,3,2,1')),
  dryRun: String(loadCfg('qqmusic_dryrun', 'true')) === 'true',
  notifyOnSuccess: String(loadCfg('qqmusic_notify_ok', 'true')) === 'true',
  stopAfterSuccess: String(loadCfg('qqmusic_stop', 'false')) === 'true',
  debug: ['verbose', 'true'].indexOf(String(loadCfg('qqmusic_log', 'false'))) !== -1,
  debugRawLen: 500,
  // ↓ 内部保留，不建议填（cookie 走 qqmusic_cookie 存储）
  hardcodedCookie: '',
  hardcodedUin: '',
  notifyOnFail: false,
};

var STATE_KEY = 'qqmusic_state';
var CK_KEY = 'qqmusic_cookie';

function getStore(key) { return typeof $prefs !== 'undefined' ? ($prefs.valueForKey(key) || '{}') : ($persistentStore.read(key) || '{}'); }
function setStore(key, val) { if (typeof $prefs !== 'undefined') $prefs.setValueForKey(JSON.stringify(val), key); else $persistentStore.write(JSON.stringify(val), key); }
function notify(t, s, b) { if (typeof $notify !== 'undefined') $notify(t, s, b); else if (typeof $notification !== 'undefined') $notification.post(t, s, b); }
function dlog(m) { if (CONFIG.debug) $.log('[诊断] ' + m); }

// cookie健康度检查
function checkCookie(cookie) {
  var need = ['qm_keyst', 'qqmusic_key', 'p_lskey', 'uin', 'uid'];
  var miss = [];
  for (var i = 0; i < need.length; i++) {
    if (cookie.indexOf(need[i] + '=') === -1) miss.push(need[i]);
  }
  var exp = cookie.match(/psrf_access_token_expiresAt=(\d+)/);
  var expired = false;
  if (exp) { expired = parseInt(exp[1], 10) * 1000 < Date.now(); }
  return { miss: miss, expired: expired, len: cookie.length };
}

function getCookies() {
  var cookie = (typeof $prefs !== 'undefined' ? ($prefs.valueForKey(CK_KEY) || '') : ($persistentStore.read(CK_KEY) || '')) || CONFIG.hardcodedCookie;
  if (!cookie) { $.log('[QQ音乐] ❌ 无Cookie，请先跑 qqmusic_cookie.js 抓一次'); return null; }

  var h = checkCookie(cookie);
  dlog('cookie长度=' + h.len);
  if (h.miss.length) $.log('[QQ音乐] ⚠️ Cookie缺字段: ' + h.miss.join(',') + '（可能导致code=1000）');
  if (h.expired) $.log('[QQ音乐] ⚠️ token已过期，建议重抓Cookie');

  var skeyMatch = cookie.match(/p_lskey=([^;]+)/);
  var skey = skeyMatch ? skeyMatch[1] : '';
  var g_tk = calcGTk(skey);
  var uinMatch = cookie.match(/uin=o?(\d+)/);
  var uin = uinMatch ? uinMatch[1] : CONFIG.hardcodedUin;
  $.log('[QQ音乐] uin=' + uin + ' g_tk=' + g_tk + ' ckLen=' + cookie.length);
  return { cookie: cookie, uin: uin, g_tk: g_tk };
}

function httpPost(url, body, headers, cb) {
  var req = { url: url, headers: headers, body: typeof body === 'string' ? body : JSON.stringify(body) };
  $.post(req, function(err, resp, body) {
    var raw = String(body || '');
    var statusCode = resp && resp.statusCode ? resp.statusCode : (resp && resp.status ? resp.status : '?');
    $.log('[QQ音乐] HTTP=' + statusCode + ' len=' + raw.length);
    if (CONFIG.debug && raw.length < 400) { dlog('原始返回: ' + raw); }
    try { cb(JSON.parse(raw)); }
    catch(e) { $.log('[QQ音乐] JSON解析失败: ' + e + ' | 前300=' + raw.slice(0, 300)); cb(null); }
  });
}

function queryStatus(cookies, taskID, cb) {
  var bodyObj = {
    comm: { g_tk: cookies.g_tk, uin: cookies.uin, format: 'json', inCharset: 'utf-8', outCharset: 'utf-8', notice: 0, platform: 'h5', needNewCode: 1, ct: 23, cv: 0, mesh_devops: 'DevopsWmnew', ark_business: 'ads_earning' },
    req_0: { module: 'music.pointcgi.ExchangeCgi', method: 'QueryExchangeTaskDetail', param: { ids: [taskID] } },
    req_1: { module: 'music.adsEarning.PointWithdrawSvr', method: 'QueryWithdrawTierInfo', param: { placeholder: '' } },
  };
  var bodyStr = JSON.stringify(bodyObj);
  var sign = zzcSign(bodyStr);
  dlog('taskID=' + taskID + ' sign=' + sign + ' bodyLen=' + bodyStr.length);
  var ts = (new Date()).getTime();
  var url = 'https://u6.y.qq.com/cgi-bin/musics.fcg?_webcgikey=QueryExchangeTaskDetail_QueryWithdrawTierInfo&_=' + ts + '&sign=' + sign;
  httpPost(url, bodyStr, {
    'Content-Type': 'application/x-www-form-urlencoded',
    'Cookie': cookies.cookie,
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_3_1 like Mac OS X) AppleWebKit/600.1.4 (KHTML, like Gecko) Mobile/12A365 QQMusic/21.0.5 WebView/WKWebView',
    'Referer': 'https://i2.y.qq.com/', 'Origin': 'https://i2.y.qq.com', 'Accept': 'application/json',
  }, cb);
}

function placeOrder(cookies, task, cb) {
  var bodyObj = {
    comm: { g_tk: cookies.g_tk, uin: cookies.uin, format: 'json', inCharset: 'utf-8', outCharset: 'utf-8', platform: 'h5', needNewCode: 1, ct: 23, cv: 210005, mesh_devops: 'DevopsWmnew', ark_business: 'ads_earning' },
    req_0: { module: 'ark.tradecgi.TradeCgi', method: 'PlaceOrder', param: { items: [{ productID: task.productID, skuID: task.skuID, quantity: 1 }], totalAmount: 0, points: task.cost } },
  };
  var bodyStr = JSON.stringify(bodyObj);
  var sign = zzcSign(bodyStr);
  $.log('[QQ音乐] taskID=' + task.taskID + ' orderSign=' + sign);
  var ts = (new Date()).getTime();
  var url = 'https://u6.y.qq.com/cgi-bin/musics.fcg?_webcgikey=PlaceOrder&_=' + ts + '&sign=' + sign;
  httpPost(url, bodyStr, {
    'Content-Type': 'application/x-www-form-urlencoded',
    'Cookie': cookies.cookie,
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_3_1 like Mac OS X) AppleWebKit/600.1.4 (KHTML, like Gecko) Mobile/12A365 QQMusic/21.0.5 WebView/WKWebView',
    'Referer': 'https://i2.y.qq.com/', 'Origin': 'https://i2.y.qq.com', 'Accept': 'application/json',
  }, cb);
}

function tryOrder(cookies, task, fallbackList, state, cb) {
  if (CONFIG.dryRun) { $.log('[QQ音乐] 🧪 dryRun 开启，只查询不下单（订阅里 试运行=false 才会真下单）'); cb(null); return; }
  placeOrder(cookies, task, function(res) {
    var order = res && res.req_0 && res.req_0.data && res.req_0.data.order;
    var errCode = res && res.req_0 && res.req_0.code;
    var errMsg = res && res.req_0 && res.req_0.msg;
    if (order && order.id) {
      $.log('[QQ音乐] 🎉 成功! orderId=' + order.id);
      if (CONFIG.notifyOnSuccess) notify('🎉 兑换成功', task.name || ('taskID=' + task.taskID), '订单: ' + order.id);
      if (CONFIG.stopAfterSuccess) {
        state._stopped = true;
        setStore(STATE_KEY, state);
        $.log('[QQ音乐] 已开启“成功后停止”，下次运行需清 qqmusic_state');
      }
      cb(true); return;
    }
    if (errCode === 12451847 || (errMsg && errMsg.indexOf('库存') !== -1)) {
      $.log('[QQ音乐] ⚠️ 库存不足，降级...');
      var nextID = fallbackList.shift();
      if (nextID) { $.log('[QQ音乐] ↓ 降级到 ' + nextID); queryAndTry(cookies, fallbackList.slice(), state, cb); }
      else { $.log('[QQ音乐] ❌ 全部无库存'); cb(false); }
      return;
    }
    $.log('[QQ音乐] ⚠️ 下单失败 code=' + errCode + ' msg=' + errMsg);
    cb(false);
  });
}

var _stat = { total: 0, code1000: 0, gotTask: 0 };

function queryAndTry(cookies, idList, state, cb) {
  var currentID = idList[0];
  if (!currentID) {
    $.log('[QQ音乐] ❌ 全部不可用');
    if (_stat.code1000 > 0 && _stat.gotTask === 0) {
      $.log('[QQ音乐] 🔍 结论: 全部' + _stat.code1000 + '个档位均返回code=1000');
      $.log('[QQ音乐] 🔍 这是请求被网关拒绝，非“档位无数据”。优先排查: 1)重抓完整Cookie 2)comm/签名是否需更新');
    }
    cb(false);
    return;
  }
  $.log('[QQ音乐] 查询 ' + currentID + '...');
  _stat.total++;
  queryStatus(cookies, currentID, function(data) {
    var task = data && data.req_0 && data.req_0.data && data.req_0.data.tasks && data.req_0.data.tasks[0];
    if (!task) {
      var code = data && data.req_0 && data.req_0.code;
      var msg = data && data.req_0 && data.req_0.msg;
      if (code === 1000) _stat.code1000++;
      $.log('[QQ音乐] taskID=' + currentID + ' 无数据，跳过 ↓ (code=' + code + ' msg=' + msg + ')');
      queryAndTry(cookies, idList.slice(1), state, cb);
      return;
    }
    _stat.gotTask++;
    $.log('[QQ音乐] taskID=' + (task.taskID || currentID) + ' | status=' + task.status + ' | productID=' + task.productID + ' | skuID=' + task.skuID);
    if (task.status === 1) {
      task.taskID = task.taskID || currentID;
      tryOrder(cookies, task, idList.slice(1), state, cb);
    } else {
      $.log('[QQ音乐] 不可兑，跳过 ↓');
      queryAndTry(cookies, idList.slice(1), state, cb);
    }
  });
}

function main() {
  $.log('[QQ音乐] ===== 启动 v8.6 =====');
  $.log('[QQ音乐] 设置: 档位=[' + CONFIG.taskIDPriority.join(',') + '] 试运行=' + CONFIG.dryRun + ' 通知=' + CONFIG.notifyOnSuccess + ' 成功后停=' + CONFIG.stopAfterSuccess + ' 调试=' + CONFIG.debug);
  var state = JSON.parse(getStore(STATE_KEY));
  if (state._stopped) { $.log('[QQ音乐] 已停止，清 qqmusic_state 重置'); doneExit(); return; }
  var cookies = getCookies();
  if (!cookies) { $.log('[QQ音乐] 无Cookie，退出'); doneExit(); return; }
  var idList = CONFIG.taskIDPriority.slice();
  dlog('档位队列: [' + idList.join(',') + ']');
  queryAndTry(cookies, idList, state, function(success) {
    if (success) $.log('[QQ音乐] ✅ 成功'); else $.log('[QQ音乐] ❌ 失败');
    doneExit();
  });
}

function doneExit() {
  $.log('[QQ音乐] ===== 完毕 =====');
  $.done();
}

// ========== 兼容层 ==========
function init() {
  var isSurge = function() { return typeof $httpClient !== "undefined"; };
  var isQuanX = function() { return typeof $task !== "undefined"; };
  return {
    log: function(message) { console.log(message); },
    get: function(url, cb) {
      if (isSurge()) { $httpClient.get(url, cb); }
      if (isQuanX()) { url.method = "GET"; $task.fetch(url).then(function(resp) { cb(null, resp, resp.body); }); }
    },
    post: function(req, cb) {
      if (isSurge()) { $httpClient.post(req, cb); }
      if (isQuanX()) { req.method = "POST"; $task.fetch(req).then(function(resp) { cb(null, resp, resp.body); }); }
    },
    done: function(value) { if (typeof $done !== "undefined") { try { $done(value || {}); } catch(e) {} } }
  };
}

main();
