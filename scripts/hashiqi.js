/**
 * 🐶 哈士奇签到 v6.8（显式method防POST降级）
 * ① CK有效 → 签到   ② CK失效 → openid免密   ③ openid失败 → 密码登录
 * VS 不做时间判废：有票直接POST → 被拒则GET换新票 → 换不到才刷新Session重登
 * 日志 hashiqi_log：未设/false=静默 | true=DEBUG | verbose=额外dump每个请求 sc·Location·Set-Cookie
新 https://www.xiaohaios.com/aspx3/mobile/login.aspx?action=index
旧 https://www.haxiaohaios2.com

 */
const $ = init();

/* ========== 常量 ========== */
const KU="hashiqi_user", KP="hashiqi_pwd", KC="hashiqi_cookie", KV="hashiqi_viewstate", KO="hashiqi_openid";
const user=$.getdata(KU)||"", pwd=$.getdata(KP)||"", oid=$.getdata(KO)||"";
const _lg=($.getdata("hashiqi_log")||"false").toString();
const debug=_lg==="true"||_lg==="verbose";
const vb=_lg==="verbose";
const OID_ONLY=false;                 /* true=openid失败就停 / false=回落密码登录 */
const B="https://www.xiaohaios.com";
const LOGIN =B+"/aspx3/mobile/login.aspx";
const SIGN  =B+"/aspx3/mobile/qiandao.aspx";
const CENTER=B+"/aspx3/mobile/usercenter.aspx?action=index";
const AJAX  =B+"/ashx/Honor.ashx";
const INDEX2=B+"/aspx3/mobile/index2.aspx";
const UA="Mozilla/5.0 (iPhone; CPU iPhone OS 17_3_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3.1 Mobile/15E148 Safari/604.1";
const H={"User-Agent":UA,"Accept":"text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8","Cache-Control":"no-cache","Pragma":"no-cache"};
const VSG="1E359395", MV=2, ML=2;     /* VSG=默认generator / MV·ML=签到不通·会话失效的重登上限 */

let sid=$.getdata(KC)||"";
let vs={}; try{ const r=$.getdata(KV); if(r) vs=JSON.parse(r); }catch(e){ vs={}; }

/* ========== 基础工具 ========== */
const log=(...a)=>{ if(debug) console.log("[DEBUG] "+a.join(" ")); };
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const rd=()=>Math.random().toString(36).slice(2,10)+Math.random().toString(36).slice(2,10);
const enc=o=>Object.keys(o).map(k=>encodeURIComponent(k)+"="+encodeURIComponent(o[k])).join("&");
const say=(t,s)=>{ $.log(t); $.msg("🐶 哈士奇","失败",s||String(t).replace(/^[^\s]*\s*/,"")); };
const short=u=>String(u||"").replace(/^https?:\/\/[^/]+/,"").slice(0,48);
const isLogin=h=>/立即登录|txtUser_sign_in/i.test(String(h||""));
const alive=b=>{ const h=String(b||""); return !(/账号登录|立即登录|重置密码/.test(h)&&!/今日签到|今日已签到|退出|注销/.test(h)); };

/* Cookie：密码登录4段 / openid免密3段 */
const ckW=()=>sid?"ASP.NET_SessionId="+sid+"; dt_cookie_remember=DTcms=0; dt_cookie_user_name_remember=DTcms="+user+"; dt_cookie_user_pwd_remember=DTcms="+pwd:"";
const ckO=withSid=>((withSid&&sid)?"ASP.NET_SessionId="+sid+"; ":"")+"dt_cookie_openid_remember=DTcms="+oid+"; dt_cookie_user_name_remember=DTcms="+encodeURIComponent(user)+"; dt_cookie_user_pwd_remember=DTcms="+pwd;

const saveSid=r=>{ try{
  const s=r&&r.headers&&(r.headers["Set-Cookie"]||r.headers["set-cookie"]); if(!s)return;
  const m=(Array.isArray(s)?s:[s]).join("; ").match(/ASP\.NET_SessionId=([^;]*)/i);
  if(m&&m[1]&&m[1]!==sid){ sid=m[1]; $.setdata(KC,sid); log("SID→"+sid.slice(0,12)); }
}catch(e){} };

/* ========== VIEWSTATE ========== */
const noVs=()=>{ vs={}; $.setdata(KV,""); };
const putVs=b=>{ const v=hid(b,"__VIEWSTATE"); if(!v)return;
  vs={vs:v,vsg:hid(b,"__VIEWSTATEGENERATOR")||VSG,ev:hid(b,"__EVENTVALIDATION"),ts:Date.now()};
  $.setdata(KV,JSON.stringify(vs)); };

/* 取隐藏域：兼容 name 在前 / value 在前 */
function hid(h,n){
  h=String(h||"");
  const p=[new RegExp("name=[\"']"+n+"[\"'][^>]*value=[\"']([^\"']*)[\"']","i"),
           new RegExp("value=[\"']([^\"']*)[\"']\\s*name=[\"']"+n+"[\"']","i")];
  for(let i=0;i<p.length;i++){ const x=h.match(p[i]); if(x&&x[1])return x[1]; }
  return "";
}
/* 收集全部input：ASP.NET隐藏域需原样回传 */
function inputs(h){
  const o={},re=/<input[^>]*>/gi; let m;
  while((m=re.exec(String(h||"")))){ const n=m[0].match(/name=["']([^"']+)["']/i);
    if(n)o[n[1]]=(m[0].match(/value=["']([^"']*)["']/i)||[])[1]||""; }
  return o;
}

/* ========== 请求封装 + verbose诊断 ========== */
const scOf=r=>{ try{ return r?(r.status||r.statusCode||(r.response&&r.response.statusCode)||"?"):"null"; }catch(e){ return "?"; } };
const dump=(tag,r,b)=>{ if(!vb)return; try{ const h=(r&&r.headers)||{};
  log(tag+" sc="+scOf(r)+" loc="+(h.Location||h.location||"(无)")+" len="+String(b||"").length+" ck="+(h["Set-Cookie"]||h["set-cookie"]?"有":"无"));
}catch(e){} };

/* ① 显式写 method，不依赖 $.get/$.post 的隐式默认（QX 的 method 默认 GET）
   ② POST 同样带 redirection:false —— QX 跟随 302 时会把 POST 降级成 GET 并丢 body
   ③ 302 诊断：verbose 档打出 REDIR，便于定位“POST 被显示成 GET” */
const getP=(u,ck,ref)=>new Promise(r=>{
  $.get({url:u,method:"GET",headers:Object.assign({},H,{"Cookie":ck,"Referer":ref||INDEX2,"auto-redirect":false}),
         opts:{redirection:false}},
  (e,res,b)=>{ if(e){ if(vb)log("GET ERR "+short(u)+" "+(e.error||e)); return r(null); }
    dump("GET "+short(u),res,b); saveSid(res);
    const L=res.headers||{};
    const sc=scOf(res);
    if(vb&&(sc===301||sc===302||sc===303||sc===307||sc===308)) log("REDIR GET "+short(u)+" "+sc+" → "+short(L.Location||L.location||""));
    r({body:String(b||""),loc:String(L.Location||L.location||"")}); });
});
const postP=(u,ck,bd,ref,xh)=>new Promise(r=>{
  $.post({url:u,method:"POST",headers:Object.assign({},H,{"Content-Type":"application/x-www-form-urlencoded","Cookie":ck,"Referer":ref||SIGN},xh?{"X-Requested-With":"XMLHttpRequest"}:{}),
          body:bd,opts:{redirection:false}},
  (e,res,b)=>{ if(e){ if(vb)log("POST ERR "+short(u)+" "+(e.error||e)); return r(null); }
    dump("POST "+short(u),res,b); saveSid(res);
    const L=res.headers||{};
    const sc=scOf(res);
    if(vb&&(sc===301||sc===302||sc===303)) log("REDIR POST→GET 风险 "+short(u)+" "+sc+" → "+short(L.Location||L.location||"")+"（body已丢，检查QX重写规则）");
    if(vb&&(sc===307||sc===308)) log("REDIR POST保留 "+short(u)+" "+sc+" → "+short(L.Location||L.location||""));
    r({body:String(b||""),url:String(L.Location||L.location||res.url||""),sc:sc,raw:res}); });
});

/* ========== ② openid免密（四跳） ========== */
function tryOid(){
  return (async()=>{
    if(!oid){ log("无openid"); return null; }
    log("② openid免密 SID:"+(sid?sid.slice(0,12):"无"));
    const fin=async h=>{ log("✓ openid成功"); $.setdata(KC,sid); putVs(h); return ckW(); };
    /* 第1步：usercenter种SID，不中则兜底index2 */
    const step0=async retry=>{
      let x=await getP(CENTER+"&rd="+rd(),ckO(false)); if(!x)return null;
      log((retry?"重试":"第1步")+" SID:"+(sid?sid.slice(0,12):"无"));
      if(!sid&&!retry){ x=await getP(INDEX2,ckO(false)); log("兜底 SID:"+(sid?sid.slice(0,12):"无")); }
      return sid?doLogin():null; };
    /* 第3步：prelogin_direct?no= */
    const doPre=async q=>{
      const x=await getP(B+"/aspx3/mobile/prelogin_direct.aspx?"+q,ckO(true),LOGIN); if(!x)return null;
      if(/usercenter/i.test(x.loc)){ const y=await getP(CENTER+"&rd="+rd(),ckO(true),INDEX2); return y&&!isLogin(y.body)?fin(y.body):null; }
      return !isLogin(x.body)&&hid(x.body,"__VIEWSTATE")?fin(x.body):null; };
    /* 第2步：login.aspx 期望302→prelogin_direct */
    const doLogin=async()=>{
      const x=await getP(LOGIN,ckO(true),INDEX2); if(!x)return null;
      const n=(x.loc+" "+x.body).match(/prelogin_direct\.aspx\?([^"'>\s]*no=[^"'>\s]+)/i);
      if(n)return doPre(n[1].replace(/&amp;/g,"&"));
      if(!isLogin(x.body)&&hid(x.body,"__VIEWSTATE"))return fin(x.body);
      if(sid){ sid=""; return step0(true); }   /* 无no，丢SID重开 */
      return null; };
    return sid?doLogin():step0(false);
  })();
}

/* ========== ③ 密码登录 ========== */
function loginPwd(){
  return (async()=>{
    log("密码登录");
    const g=await getP(LOGIN,""); if(!g||!sid)return null;
    const o=inputs(g.body);
    o.__EVENTTARGET="btnLogin"; o.txtUser_sign_in=user; o.txtPwd_sign_in=pwd; o.save_pass="on"; o.btnLogin="立即登录";
    const p=await postP(LOGIN,ckW(),enc(o),LOGIN); if(!p)return null;
    const c=await getP(LOGIN,ckW(),LOGIN);
    if(!c||!/usercenter/i.test(c.url)||isLogin(c.body)){ log("登录失败"); return null; }
    log("✓ 登录成功"); $.setdata(KC,sid); noVs();
    const w=await getP(SIGN,ckW(),CENTER); if(w)putVs(w.body);   /* 预热签到页 */
    return ckW();
  })();
}

/* ========== 签到状态 / 换新票 ========== */
function parseState(b){
  try{
    const d=JSON.parse(String(b||"").replace(/^\uFEFF/,"")); if(!d)return null;
    const raw=d.signedToday, s=raw===true||/^(true|1|yes|y|t)$/i.test(String(raw==null?"":raw));
    let n=parseInt(d.continuousDays||0), j=parseInt(d.addjifen||0);
    if(j<=50)j=50+(n-1)*5;
    /* continuousDays不可靠时用本周signedDates反推 */
    if(n<=1){
      const l=Array.isArray(d.signedDates)?d.signedDates:[], t=new Date(), w=t.getDay(), m=new Date(t);
      m.setDate(t.getDate()-(w===0?6:w-1));
      const f=x=>x.getFullYear()+"-"+String(x.getMonth()+1).padStart(2,'0')+"-"+String(x.getDate()).padStart(2,'0');
      let c=0;
      for(let i=0;i<=(w===0?6:w-1);i++){ const a=new Date(m); a.setDate(m.getDate()+i); const ds=f(a);
        for(let k=0;k<l.length;k++) if(l[k].signDay===ds||l[k].signDay===ds.slice(5)){ c++; break; } }
      if(c>n)n=c;
      if(s&&n<=0)n=1;
    }
    return {signed:s,days:n,jifen:j};
  }catch(e){ return null; }
}
const state=async ck=>{ const r=await postP(AJAX,ck,"control=list2&nowmonth="+(new Date().getMonth()+1),SIGN,true); return r?{st:parseState(r.body),ok:alive(r.body)}:null; };
const refreshVs=async ck=>{ const r=await getP(SIGN,ck,CENTER); if(!r||!hid(r.body,"__VIEWSTATE"))return null; putVs(r.body); return ckW(); };

/* 签到：返回 {ok,days}成功 | "novs"无票 | "fail"被拒 | "again"状态未知 */
async function postSign(ck){
  if(!vs.vs)return "novs";
  const f={__EVENTTARGET:"_lbtqd",__EVENTARGUMENT:"",__VIEWSTATE:vs.vs,__VIEWSTATEGENERATOR:vs.vsg};
  if(vs.ev)f.__EVENTVALIDATION=vs.ev;
  const p=await postP(SIGN,ck,enc(f),SIGN); if(!p)return "fail";
  putVs(p.raw.body||p.raw.response||"");        /* 服务端换票就接住 */
  await sleep(2500);                            /* 等状态落库 */
  const r=await state(ckW());
  if(r&&r.st&&r.st.signed){ vs.ts=Date.now(); $.setdata(KV,JSON.stringify(vs)); return {ok:1,days:r.st.days}; }
  return r&&r.st?"fail":"again";
}
const sayOk=n=>{ $.log("✅ 签到成功（本周第"+n+"天，+"+(50+(n-1)*5)+" 狗粮)"); $.msg("🐶 哈士奇","✅ 签到成功","本周第 "+n+" 天，+"+(50+(n-1)*5)+" 狗粮"); };
const saySigned=st=>{ $.log("ℹ️ 今日已签（本周第"+st.days+"天，+"+st.jifen+"狗粮）"); $.msg("🐶 哈士奇","ℹ️ 今日已签","本周第 "+st.days+" 天，+"+st.jifen+" 狗粮"); };

/* ========== 主流程 ========== */
(async function(){
  if(!user||!pwd){ $.log("❌ 未配置账号密码"); return $.done(); }
  log("启动 v6.8 | SID:"+(sid?sid.slice(0,12)+"...":"无")+" | openid:"+(oid?"有":"无")+" | VS:"+(vs.vs?"有":"无"));

  let lr=0, vr=0, ck=sid?ckW():"";

  /* 会话准备 */
  if(sid){
    const r=await state(ck);
    if(r&&r.ok){ log("① CK有效"); }
    else{
      log("① CK失效 → openid"); $.log("🔄 CK失效，尝试openid免密...");
      ck=await tryOid()||(OID_ONLY?(say("⛔ openid免密失败","CK失效"),$.done()):await loginPwd());
    }
  }else{
    log("无SID → openid"); if(oid)$.log("🔄 无CK，尝试openid免密...");
    ck=await tryOid()||(OID_ONLY?(say("⛔ openid免密失败","无CK"),$.done()):await loginPwd());
  }
  if(!ck){ say("❌ 登录失败","请检查账号密码"); return $.done(); }

  /* 签到主循环：查状态 → 签到 → 换票 → 重登 */
  while(true){
    const r=await state(ck);

    if(!r||!r.ok){                                   /* 会话死 → 重登 */
      if(++lr>ML)break;
      log("会话失效 → 重登"); noVs(); sid="";
      ck=await tryOid()||(OID_ONLY?null:await loginPwd());
      if(!ck)break;
      continue;
    }

    if(r.st&&r.st.signed){                           /* 已签 → 补票收工 */
      saySigned(r.st);
      const w=await getP(SIGN,ck,CENTER);
      if(w)putVs(w.body);
      return $.done();
    }

    let rc=await postSign(ck);                       /* 未签 → 缓存票POST */
    if(rc&&rc.ok){ sayOk(rc.days); return $.done(); }

    if(rc==="novs"||rc==="fail"){                    /* 被拒 → GET换新票再签 */
      const nk=await refreshVs(ck);
      if(nk){ ck=nk; rc=await postSign(ck); if(rc&&rc.ok){ sayOk(rc.days); return $.done(); } }
    }

    if(++vr>MV)break;                                /* 还不行 → 刷新Session重登 */
    log("签到不通 → 重登"); noVs(); sid="";
    ck=await tryOid()||(OID_ONLY?null:await loginPwd());
    if(!ck)break;
  }
  $.log("❌ 签到失败（重登上限）");
  $.done();
})();

/* ========== 兼容层：QX / Surge / Loon ==========
   放在文件末尾：init 是函数声明会被提升，上面 const $ = init() 仍可正常调用 */
function init(){
  const S = typeof $httpClient !== "undefined";
  const norm = (o, m) => {
    const no = {}, op = { method: m };
    for (const k in o){
      if (k === "opts")           Object.assign(op, o.opts || {});
      else if (k === "auto-redirect") op.redirection = o[k] !== false;
      else no[k] = o[k];
    }
    if (op.redirection !== undefined) no.redirection = op.redirection;
    no.opts = op;
    if (S) no.method = m;
    if (debug) log("→ " + m + " " + String(o.url || "").replace(/^https?:\/\/[^/]+/, ""));
    return no;
  };
  return {
    getdata: k => S ? $persistentStore.read(k) : $prefs.valueForKey(k),
    setdata: (k, v) => S ? $persistentStore.write(v, k) : $prefs.setValueForKey(v, k),
    log: m => console.log(m),
    msg: (t, s, b) => S ? $notification.post(t, s, b) : $notify(t, s, b),
    get: (o, cb) => S ? $httpClient.get (norm(o, "GET"),  cb) : $task.fetch(norm(o, "GET")) .then(r => cb(null, r, r.body), e => cb(e)),
    post:(o, cb) => S ? $httpClient.post(norm(o, "POST"), cb) : $task.fetch(norm(o, "POST")).then(r => cb(null, r, r.body), e => cb(e)),
    done: v => $done(v)
  };
}


