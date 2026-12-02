const senku = init();

const BASE = "https://www.haxiaohaios2.com";
const LOGIN = BASE + "/aspx3/mobile/login.aspx";
const SIGN  = BASE + "/aspx3/mobile/qiandao.aspx";

const user = senku.getdata("hashiqi_user");
const pwd  = senku.getdata("hashiqi_pwd");

if (!user || !pwd) {
  senku.log("❌ 未配置账号密码，请在 BoxJs 设置 hashiqi_user / hashiqi_pwd");
  senku.msg("🐶 哈士奇", "❌ 未配置账号", "请设置 hashiqi_user 和 hashiqi_pwd");
  return senku.done();
}

// UA 伪装 iPhone Safari
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_3_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3.1 Mobile/15E148 Safari/604.1";

// 第一步：GET 登录页，拿 __VIEWSTATE / __EVENTVALIDATION
senku.get({
  url: LOGIN,
  headers: { "User-Agent": UA, "Accept": "text/html" }
}, (err, resp, body) => {
  if (err) { senku.log("❌ 登录页获取失败: " + err); return senku.done(); }

  const html = body.toString();
  const vs  = html.match(/name="__VIEWSTATE"\s+value="([^"]+)"/i)?.[1] || "";
  const ev  = html.match(/name="__EVENTVALIDATION"\s+value="([^"]+)"/i)?.[1] || "";
  const et  = "ctl00$MainContent$btnLogin"; // 登录按钮的 EVENTTARGET

  if (!vs || !ev) {
    senku.log("⚠️ 登录页未找到 WebForm 字段，可能页面结构变了");
    senku.log("   页面长度: " + html.length);
    return senku.done();
  }

  senku.log("✓ 登录页 WebForm 字段获取成功");

  // 第二步：POST 登录
  const loginBody = [
    "__VIEWSTATE=" + encodeURIComponent(vs),
    "__EVENTVALIDATION=" + encodeURIComponent(ev),
    "__EVENTTARGET=" + encodeURIComponent(et),
    "ctl00$MainContent$txtUserName=" + encodeURIComponent(user),
    "ctl00$MainContent$txtPassword=" + encodeURIComponent(pwd),
    "ctl00$MainContent$chkRemember=on"
  ].join("&");

  senku.post({
    url: LOGIN,
    headers: {
      "User-Agent": UA,
      "Content-Type": "application/x-www-form-urlencoded",
      "Referer": LOGIN,
      "Accept": "text/html"
    },
    body: loginBody
  }, (err2, resp2, body2) => {
    if (err2) { senku.log("❌ 登录 POST 失败: " + err2); return senku.done(); }

    // 从响应头拿 Set-Cookie（SessionId）
    const setCk = resp2.headers && (resp2.headers["Set-Cookie"] || resp2.headers["set-cookie"]);
    let sessionCk = "";
    if (setCk) {
      (Array.isArray(setCk) ? setCk : [setCk]).forEach(line => {
        const kv = String(line).split(";")[0].trim();
        if (kv.includes("=")) sessionCk = sessionCk ? sessionCk + "; " + kv : kv;
      });
    }

    // 如果响应头没给新 Cookie，用请求自己的 Cookie 继续（Session 可能没变）
    const respHtml = body2.toString();
    senku.log("✓ 登录 POST 完成，响应长度: " + respHtml.length);

    // 第三步：GET 签到页（带 Session）
    senku.get({
      url: SIGN + "?t=" + Date.now(),
      headers: {
        "User-Agent": UA,
        "Cookie": sessionCk,
        "Referer": LOGIN,
        "Accept": "text/html"
      }
    }, (err3, resp3, body3) => {
      if (err3) { senku.log("❌ 签到页获取失败: " + err3); return senku.done(); }

      const html3 = body3.toString();
      const hasBtn = /id="ctl00_MainContent_Button[12]"/i.test(html3);

      if (!hasBtn) {
        senku.log("❌ 登录后签到页仍无签到按钮，登录可能失败");
        senku.log("   页面长度: " + html3.length);
        senku.msg("🐶 哈士奇", "❌ 登录失败", "请检查账号密码");
        return senku.done();
      }

      senku.log("✓ 登录成功，签到页检测到签到按钮");

      // 第四步：POST 签到
      const vs3 = html3.match(/name="__VIEWSTATE"\s+value="([^"]+)"/i)?.[1] || "";
      const ev3 = html3.match(/name="__EVENTVALIDATION"\s+value="([^"]+)"/i)?.[1] || "";

      if (!vs3 || !ev3) {
        senku.log("⚠️ 签到页无 WebForm 字段，无法自动签到");
        return senku.done();
      }

      const signBody = [
        "__VIEWSTATE=" + encodeURIComponent(vs3),
        "__EVENTVALIDATION=" + encodeURIComponent(ev3),
        "__EVENTTARGET=ctl00$MainContent$Button1"
      ].join("&");

      senku.post({
        url: SIGN,
        headers: {
          "User-Agent": UA,
          "Content-Type": "application/x-www-form-urlencoded",
          "Cookie": sessionCk,
          "Referer": SIGN,
          "Accept": "text/html"
        },
        body: signBody
      }, (err4, resp4, body4) => {
        if (err4) { senku.log("❌ 签到 POST 失败: " + err4); return senku.done(); }

        const html4 = body4.toString();
        if (/id="ctl00_MainContent_Button[12]"/i.test(html4)) {
          senku.log("ℹ️ 签到后仍有签到按钮，可能今日已签");
          senku.msg("🐶 哈士奇", "ℹ️ 签到结果", "可能已签到或签到失败");
        } else {
          senku.log("✅ 签到成功！按钮消失");
          senku.msg("🐶 哈士奇", "✅ 签到成功", "今日已签到");
        }
        senku.done();
      });
    });
  });
});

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