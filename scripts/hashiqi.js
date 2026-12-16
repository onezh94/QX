/**
 * 🐶 哈士奇签到 v6.1（QX 修正版）
 *
 * ① CK有效 → 签到
 * ② CK失效/无CK → openid免密（usercenter种SID → login.aspx → prelogin_direct?no= → verify）
 * ③ openid失败 → 密码登录 → 签到
 *
 * ★ 关键修正：QX 的重定向开关叫 opts.redirection，不是 Surge 的 auto-redirect
 * ★ postfix：兼容层 method/redirection 顶层+opts 双写 + 请求方向日志；签到链路零改动
 
 * ★ OID_ONLY：true=openid失败就停不碰密码登录 / false=回落密码登录（推荐）
 */
const $ = init();

const KEY_USER="hashiqi_user", KEY_PWD="hashiqi_pwd", KEY_CK="hashiqi_cookie";
const KEY_VS="hashiqi_viewstate", KEY_OID="hashiqi_openid";

const user=$.getdata(KEY_USER)||"", pwd=$.getdata(KEY_PWD)||"";
const savedOid=$.getdata(KEY_OID)||"";
const dbg=($.getdata("hashiqi_log")||"false").toString();
const debug=dbg==="true"||dbg==="verbose";

/* ★★★ 开关：false=openid失败回落密码登录（保证签到） / true=失败就停 */
const OID_ONLY = false;

let savedSid=$.getdata(KEY_CK)||"";
let vs={};
try{const r=$.getdata(KEY_VS); if(r) vs=JSON.parse(r);}catch(e){vs={};}
/* VS 不做时间判废：票的死活只由服务端实测说了算。
   流程 = 有票直接POST → 被拒则GET换新票 → GET拿不到才刷新Session重登。
   ts 仅记录最后一次验证可用的时刻，用于日志展示，不参与任何决策。 */
const vsAge=()=>vs&&vs.vs?Math.max(0,Date.now()-(vs.ts||0)):0;
const ageTxt=()=>{const m=vsAge()/60000;if(m<60)return m.toFixed(0)+"分钟";const h=m/60;if(h<48)return h.toFixed(1)+"小时";return (h/24).toFixed(1)+"天";};
const vsOk=()=>!!(vs&&vs.vs);

const B="https://www.haxiaohaios2.com";
const LOGIN=B+"/aspx3/mobile/login.aspx";
const SIGN=B+"/aspx3/mobile/qiandao.aspx";
const CENTER=B+"/aspx3/mobile/usercenter.aspx?action=index";
const AJAX=B+"/ashx/Honor.ashx";
const INDEX2=B+"/aspx3/mobile/index2.aspx";
const UA="Mozilla/5.0 (iPhone; CPU iPhone OS 17_3_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3.1 Mobile/15E148 Safari/604.1";
const ACCEPT="text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

const dlog=(...a)=>{if(debug)$.log("[DEBUG] "+a.map(x=>typeof x==="object"?JSON.stringify(x):String(x)).join(" "));};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

function buildCk(sid){
  if(!sid) return "";
  return "ASP.NET_SessionId="+sid
    +"; dt_cookie_remember=DTcms=0"
    +"; dt_cookie_user_name_remember=DTcms="+user
    +"; dt_cookie_user_pwd_remember=DTcms="+pwd;
}
/* ★ openid 专用 Cookie（3段，无 remember，浏览器实测格式） */
function ockRaw(withSid){
  const s=(withSid&&savedSid?"ASP.NET_SessionId="+savedSid+"; ":"")
    +"dt_cookie_openid_remember=DTcms="+savedOid
    +"; dt_cookie_user_name_remember=DTcms="+encodeURIComponent(user)
    +"; dt_cookie_user_pwd_remember=DTcms="+pwd;
  return s;
}
function saveSid(resp){
  const sc=resp&&resp.headers&&(resp.headers["Set-Cookie"]||resp.headers["set-cookie"]);
  if(!sc) return savedSid;
  const arr=Array.isArray(sc)?sc:[sc];
  const m=arr.join("; ").match(/ASP\.NET_SessionId=([^;]*)/i);
  if(m&&m[1]&&m[1]!==savedSid){savedSid=m[1];$.setdata(KEY_CK,savedSid);dlog("  SID→"+savedSid.slice(0,12));}
  return savedSid;
}
const absorb=(r,ck)=>{saveSid(r);return ck;};

function stOf(r){
  if(!r) return undefined;
  if(typeof r.status==="number") return r.status;
  if(typeof r.statusCode==="number") return r.statusCode;
  if(typeof r.status_code==="number") return r.status_code;
  if(r.response&&typeof r.response.statusCode==="number") return r.response.statusCode;
  return undefined;
}
function hdOf(r){ if(!r) return null; return r.headers||(r.response&&r.response.headers)||null; }
function Lof(r){ const h=hdOf(r); return h?String(h.Location||h.location||""):""; }
function dumpResp(tag,r){
  if(!debug) return;
  dlog(tag+" keys=["+(r?Object.keys(r).join(","):"null")+"] sc="+stOf(r)+" loc="+(Lof(r)||"(无)"));
}
function hid(h,n){
  h=String(h||"");
  const p=[new RegExp("name=[\"']"+n+"[\"'][^>]*value=[\"']([^\"']*)[\"']","i"),
           new RegExp("value=[\"']([^\"']*)[\"']\\s*name=[\"']"+n+"[\"']","i")];
  for(let i=0;i<p.length;i++){const m=h.match(p[i]);if(m&&m[1])return m[1];}
  return "";
}
const isLogin=h=>/立即登录|txtUser_sign_in/i.test(String(h||""));
const ckAlive=b=>{const h=String(b||"");return !(/账号登录|立即登录|重置密码/.test(h)&&!/今日签到|今日已签到|退出|注销/.test(h));};
function saveVs(v,g,e){if(!v)return;vs={vs:v,vsg:g||"1E359395",ev:e||"",ts:Date.now()};$.setdata(KEY_VS,JSON.stringify(vs));dlog("VS已缓存:"+v.slice(0,30)+"...");}
function clearVs(){vs={};$.setdata(KEY_VS,"");dlog("VS缓存已清除");}
function inputs(h){
  const o={},re=/<input[^>]*>/gi;let m;
  while((m=re.exec(String(h||"")))){
    const n=m[0].match(/name=["']([^"']+)["']/i);
    if(n)o[n[1]]=(m[0].match(/value=["']([^"']*)["']/i)||[])[1]||"";
  }
  return o;
}
function pickNo(s){
  const m=String(s||"").match(/prelogin_direct\.aspx\?([^"'>\s]*no=[^"'>\s]+)/i);
  return m?m[1].replace(/&amp;/g,"&"):"";
}
function rd(){ return Math.random().toString(36).slice(2,10)+Math.random().toString(36).slice(2,10); }

/* ★ 手动跟跳转：QX 用 redirection:false，Surge 用 auto-redirect:false，init().get 内部自动适配 */
function getRaw(url,ck,ref,cb){
  $.get({url:url,headers:{"User-Agent":UA,"Accept":ACCEPT,"Cookie":ck,"Referer":ref||INDEX2},"auto-redirect":false},
  function(e,r,b){
    if(e) return cb(e);
    dumpResp("  [raw]",r);
    cb(null,{status:stOf(r),loc:Lof(r),body:String(b||""),raw:r});
  });
}

/* ===== openid失败处理 ===== */
function stopOrFb(tag){
  if(!OID_ONLY) return false;
  $.log("⛔ openid失败，跳过密码登录（"+tag+"）");
  $.msg("🐶 哈士奇","⛔ openid免密失败",tag);
  $.setdata(KEY_CK,savedSid);
  $.done();
  return true;
}

/* ===== ② openid 免密（按用户抓包链路） ===== */
function tryOid(cb){
  if(!savedOid){dlog("无openid，跳过");return cb(null);}
  dlog("② openid免密（SID:"+(savedSid?savedSid.slice(0,12):"无")+"）");
  const envVer=(typeof $environment!=="undefined")?JSON.stringify($environment):"(no env)";
  if(dbg==="verbose") dlog("  env:"+envVer);

  function finish(h){
    dlog("✓ openid免密成功 SID:"+(savedSid?savedSid.slice(0,12):"无"));
    $.setdata(KEY_CK,savedSid);
    saveVs(hid(h,"__VIEWSTATE"),hid(h,"__VIEWSTATEGENERATOR")||"DFA7F655",hid(h,"__EVENTVALIDATION"));
    cb({ck:buildCk(savedSid),vs:vs.vs,vsg:vs.vsg,ev:vs.ev});
  }
  function verify(){
    getRaw(CENTER+"&rd="+rd(),ockRaw(true),INDEX2,function(e,x){
      if(e){dlog("  验证失败:"+(e.error||e));return cb(null);}
      saveSid(x.raw);
      if(isLogin(x.body)){dlog("  验证：仍是登录页");return cb(null);}
      dlog("  ✓ 验证通过，已进会员中心");
      finish(x.body);
    });
  }
  /* 第3步：prelogin_direct?no= */
  function doPre(q){
    dlog("  第3步 prelogin_direct no="+(String(q).match(/no=([^&]*)/)||["",q])[1].slice(0,12)+"...");
    getRaw(B+"/aspx3/mobile/prelogin_direct.aspx?"+q,ockRaw(true),LOGIN,function(e,x){
      if(e){dlog("  第3步失败:"+(e.error||e));return cb(null);}
      saveSid(x.raw);
      dlog("  第3步 sc="+x.status+(x.loc?" → "+x.loc.slice(0,55):""));
      if(x.loc&&/usercenter/i.test(x.loc)) return verify();
      if(!isLogin(x.body)&&hid(x.body,"__VIEWSTATE")) return finish(x.body);
      dlog("  免密失败：仍为登录页 len="+x.body.length);
      cb(null);
    });
  }
  /* 第2步：login.aspx 期望 302 → prelogin_direct?no= */
  function doLogin(){
    getRaw(LOGIN+"?t="+Date.now(),ockRaw(true),INDEX2,function(e,x){
      if(e){dlog("  第2步失败:"+(e.error||e));return cb(null);}
      saveSid(x.raw);
      dlog("  第2步 sc="+x.status+(x.loc?" → "+x.loc.slice(0,60):" (无Location)"));
      let no=pickNo(x.loc)||pickNo(x.body);
      if(no) return doPre(no);
      if(!isLogin(x.body)&&hid(x.body,"__VIEWSTATE")){dlog("  直达签到页");return finish(x.body);}
      /* 重试：丢弃SID重来 */
      dlog("  无no，重开Session重试");
      savedSid="";
      step0(true);
    });
  }
  /* 第1步：usercenter?rd= 让服务端种 SessionId（用户抓包走法） */
  function step0(retry){
    getRaw(CENTER+"&rd="+rd(),ockRaw(false),INDEX2,function(e,x){
      if(e){dlog("  "+(retry?"重试":"第1步")+" 建Session失败:"+(e.error||e));return cb(null);}
      saveSid(x.raw);
      dlog("  "+(retry?"重试":"第1步")+" usercenter→ SID:"+(savedSid?savedSid.slice(0,12):"无")+" sc="+x.status);
      if(!savedSid){ if(retry) return cb(null); return step0_legacy(); }
      doLogin();
    });
  }
  /* 兜底：usercenter 没种 SID，改打 index2.aspx */
  function step0_legacy(){
    getRaw(INDEX2,ockRaw(false),INDEX2,function(e,x){
      if(e){dlog("  兜底建Session失败");return cb(null);}
      saveSid(x.raw);
      dlog("  兜底 index2→ SID:"+(savedSid?savedSid.slice(0,12):"无"));
      if(!savedSid) return cb(null);
      doLogin();
    });
  }
  if(savedSid) return doLogin();
  step0(false);
}

/* ===== ③ 密码登录 ===== */
function doLoginPwd(cb){
  dlog("密码登录");
  $.get({url:LOGIN+"?t="+Date.now(),headers:{"User-Agent":UA,"Accept":ACCEPT}},function(e,r,b){
    if(e){dlog("登录页失败");return cb(null);}
    saveSid(r);
    if(!savedSid){dlog("无Session");return cb(null);}
    const ck=buildCk(savedSid);
    const f=Object.assign({},inputs(b),{__EVENTTARGET:"btnLogin",__EVENTARGUMENT:"",
      txtUser_sign_in:user,txtPwd_sign_in:pwd,save_pass:"on",btnLogin:"立即登录"});
    const bd=Object.keys(f).map(function(k){return encodeURIComponent(k)+"="+encodeURIComponent(f[k]);}).join("&");
    $.post({url:LOGIN,headers:{"User-Agent":UA,"Content-Type":"application/x-www-form-urlencoded","Referer":LOGIN,"Cookie":ck},body:bd},function(e2,r2){
      if(e2){dlog("登录POST失败");return cb(null);}
      saveSid(r2);
      const ck2=buildCk(savedSid);
      $.get({url:LOGIN+"?t="+Date.now(),headers:{"User-Agent":UA,"Cookie":ck2,"Referer":LOGIN,"Accept":ACCEPT}},function(e3,r3,b3){
        if(e3){dlog("验证失败");return cb(null);}
        saveSid(r3);
        const ok=/usercenter/i.test(String(r3.url||""))||(/退出|积分|余额|个人中心/i.test(b3)&&!/立即登录|txtUser_sign_in/i.test(b3));
        if(!ok){dlog("登录失败");return cb(null);}
        dlog("✓ 登录成功 SID:"+savedSid.slice(0,12));
        $.setdata(KEY_CK,savedSid);clearVs();
        sleep(500).then(function(){
          $.get({url:SIGN+"?t="+Date.now(),headers:{"User-Agent":UA,"Cookie":buildCk(savedSid),"Referer":CENTER,"Accept":ACCEPT}},function(eW,rW,bW){
            saveSid(rW);
            const v=hid(bW,"__VIEWSTATE");
            if(v)saveVs(v,hid(bW,"__VIEWSTATEGENERATOR")||"1E359395",hid(bW,"__EVENTVALIDATION"));
            dlog("预热签到页 "+(eW?"失败":"完成"));
            $.setdata(KEY_CK,savedSid);
            sleep(300).then(function(){cb(buildCk(savedSid));});
          });
        });
      });
    });
  });
}

function parseState(b){
  let d=null;
  try{d=JSON.parse(String(b||"").replace(/^\uFEFF/,""));}catch(e){return null;}
  if(!d)return null;
  const raw=d.signedToday;
  const s=raw===true||/^(true|1|yes|y|t)$/i.test(String(raw===null||raw===undefined?"":raw));
  let days=parseInt(d.continuousDays||0),jf=parseInt(d.addjifen||0);
  if(jf<=50)jf=50+(days-1)*5;
  if(days<=1){
    const l=Array.isArray(d.signedDates)?d.signedDates:[];
    const n=new Date(),dw=n.getDay(),m=new Date(n);
    m.setDate(n.getDate()-(dw===0?6:dw-1));
    const f=function(x){return x.getFullYear()+"-"+String(x.getMonth()+1).padStart(2,'0')+"-"+String(x.getDate()).padStart(2,'0');};
    let c=0;
    for(let i=0;i<=(dw===0?6:dw-1);i++){const t=new Date(m);t.setDate(m.getDate()+i);const ds=f(t);for(let j=0;j<l.length;j++){if(l[j].signDay===ds||l[j].signDay===ds.slice(5)){c++;break;}}}
    if(c>days)days=c;
    if(s&&days<=0)days=1;
  }
  return {signed:s,days:days,jifen:jf};
}
function getState(ck,cb){
  $.post({url:AJAX,headers:{"User-Agent":UA,"Content-Type":"application/x-www-form-urlencoded","Cookie":ck,"Referer":SIGN,"X-Requested-With":"XMLHttpRequest"},body:"control=list2&nowmonth="+(new Date().getMonth()+1)},
  function(e,r,b){absorb(r,ck);if(e)return cb(null,ck,false);cb(parseState(b),ck,ckAlive(b));});
}
function refreshVs(ck,cb){
  $.get({url:SIGN+"?t="+Date.now(),headers:{"User-Agent":UA,"Cookie":ck,"Referer":CENTER,"Accept":ACCEPT}},function(e,r,b){
    if(e)return cb(null);absorb(r,ck);
    const h=String(b||""),v=hid(h,"__VIEWSTATE");
    if(!v)return cb(null);
    saveVs(v,hid(h,"__VIEWSTATEGENERATOR")||"1E359395",hid(h,"__EVENTVALIDATION"));
    cb({ck:ck,vs:v,vsg:vs.vsg,ev:vs.ev});
  });
}
function postSign(ck,v,g,e,was,cb){
  const f={__EVENTTARGET:"_lbtqd",__EVENTARGUMENT:"",__VIEWSTATE:v,__VIEWSTATEGENERATOR:g};
  if(e)f.__EVENTVALIDATION=e;
  const bd=Object.keys(f).map(function(k){return encodeURIComponent(k)+"="+encodeURIComponent(f[k]);}).join("&");
  $.post({url:SIGN,headers:{"User-Agent":UA,"Content-Type":"application/x-www-form-urlencoded","Cookie":ck,"Referer":SIGN},body:bd},function(err,r,bd2){
    if(err){cb(false,false);return;}
    absorb(r,ck);
    const nv=hid(bd2,"__VIEWSTATE");
    if(nv&&nv!==v)saveVs(nv,hid(bd2,"__VIEWSTATEGENERATOR")||"1E359395",hid(bd2,"__EVENTVALIDATION"));
    $.setdata(KEY_CK,savedSid);
    sleep(2500).then(function(){
      getState(ck,function(st){
        /* 签到/已签确认后刷新 ts：记录最后一次验证可用的时刻（仅日志用） */
        if(st&&st.signed){vs.ts=Date.now();try{$.setdata(KEY_VS,JSON.stringify(vs));}catch(e){}}
        if(st&&st.signed&&!was){$.log("✅ 签到成功！本周第"+st.days+"天，+"+st.jifen+"狗粮");$.msg("🐶 哈士奇","✅ 签到成功","本周第 "+st.days+" 天，+"+st.jifen+" 狗粮");cb(true,false);}
        else if(st&&st.signed&&was){$.log("ℹ️ 今日已签（本周第"+st.days+"天，+"+st.jifen+"狗粮）");$.msg("🐶 哈士奇","ℹ️ 今日已签","本周第 "+st.days+" 天，+"+st.jifen+" 狗粮");cb(true,false);}
        else if(st){$.log("⚠️ 签到完成但状态未变");cb(true,false);}
        else cb(false,true);
      });
    });
  });
}

!(function(){
  if(!user||!pwd){$.log("❌ 未配置账号密码");return $.done();}
  dlog("启动 v6.1| SID:"+(savedSid?savedSid.slice(0,12)+"...":"无")+" | openid:"+(savedOid?"有":"无")+" | VS:"+(vsOk()?"有缓存("+ageTxt()+")":"无")+" | OID_ONLY:"+OID_ONLY);

  if(savedSid){
    $.post({url:AJAX,headers:{"User-Agent":UA,"Content-Type":"application/x-www-form-urlencoded","Cookie":buildCk(savedSid),"Referer":SIGN,"X-Requested-With":"XMLHttpRequest"},body:"control=list2&nowmonth="+(new Date().getMonth()+1)},
    function(e,r,b){
      saveSid(r);
      const ck=buildCk(savedSid);
      if(!e&&ckAlive(b)){dlog("① CK有效 → 签到");runSign(ck,vsOk());}
      else{
        dlog("① CK失效 → ② openid");
        $.log("🔄 CK失效，尝试openid免密...");
        tryOid(function(x){
          if(x){$.log("✅ openid免密成功");return runSign(x.ck,true);}
          if(stopOrFb("CK失效且openid失败"))return;
          fb();
        });
      }
    });
  }else{
    dlog("无SID → ② openid优先");
    if(savedOid)$.log("🔄 无CK，尝试openid免密...");
    tryOid(function(x){
      if(x){$.log("✅ openid免密成功");return runSign(x.ck,true);}
      if(stopOrFb("无CK且openid失败"))return;
      fb();
    });
  }

  function fb(){
    doLoginPwd(function(n){
      if(!n){$.msg("🐶 哈士奇","❌ 登录失败","请检查账号密码");return $.done();}
      runSign(n,false);
    });
  }
  let vr=0,lr=0;const MV=2,ML=2;
  function runSign(ck,cached){
    getState(ck,function(pre,ck2,valid){
      if(!valid&&pre===null){
        if(lr<ML){
          lr++;clearVs();savedSid="";
          return tryOid(function(x){
            if(x)return runSign(x.ck,true);
            if(stopOrFb("会话失效且openid失败"))return;
            return fb();
          });
        }
        $.log("❌ 重登"+ML+"次仍失败");return $.done();
      }
      const was=!!(pre&&pre.signed);
      if(pre&&pre.signed){
        $.log("ℹ️ 今日已签（本周第"+pre.days+"天，+"+pre.jifen+"狗粮）");
        $.msg("🐶 哈士奇","ℹ️ 今日已签","本周第 "+pre.days+" 天，+"+pre.jifen+" 狗粮");
        /* 不按时间判废。缺票才GET；有票直接POST，被拒才refreshVs，还不行才刷新Session重登 */
        if(!vs.vs){   /* 只在缺票时补一张；不按年龄主动换票 */
          $.get({url:SIGN+"?t="+Date.now(),headers:{"User-Agent":UA,"Cookie":ck2,"Referer":CENTER,"Accept":ACCEPT}},function(eS,rS,bS){
            if(!eS){absorb(rS,ck2);const v=hid(bS,"__VIEWSTATE");if(v)saveVs(v,hid(bS,"__VIEWSTATEGENERATOR")||"1E359395",hid(bS,"__EVENTVALIDATION"));}
            $.setdata(KEY_CK,savedSid);$.done();
          });
        }else{$.done();}
        return;
      }
      if(cached&&vs.vs){
        return postSign(ck2,vs.vs,vs.vsg,vs.ev,was,function(ok,needR){
          if(ok||!needR)return $.done();
          return refreshVs(ck2,function(r){
            if(!r){
              clearVs();
              return tryOid(function(x){
                if(x)return runSign(x.ck,true);
                if(stopOrFb("刷新VS失败且openid失败"))return;
                return fb();
              });
            }
            postSign(r.ck,r.vs,r.vsg,r.ev,was,function(){$.done();});
          });
        });
      }
      $.get({url:SIGN+"?t="+Date.now(),headers:{"User-Agent":UA,"Cookie":ck2,"Referer":CENTER,"Accept":ACCEPT}},function(e4,r4,b4){
        if(e4){$.log("❌ 签到页失败");return $.done();}
        const hs=String(b4||"");absorb(r4,ck2);
        const ck3=buildCk(savedSid);
        const v=hid(hs,"__VIEWSTATE"),g=hid(hs,"__VIEWSTATEGENERATOR")||"1E359395",ev=hid(hs,"__EVENTVALIDATION");
        if(!v){
          if(vr<MV){
            vr++;clearVs();savedSid="";
            return tryOid(function(x){
              if(x)return runSign(x.ck,true);
              if(stopOrFb("无VIEWSTATE且openid失败"))return;
              return fb();
            });
          }
          $.log("❌ 无VIEWSTATE");return $.done();
        }
        vr=0;saveVs(v,g,ev);
        const sa=(hs.match(/[\s\S]{0,500}_lbtqd[\s\S]{0,500}/i)||[""])[0];
        if(/disabled=["']disabled['"][^>]*_lbtqd/i.test(hs)||/_lbtqd[^>]*disabled['"]/i.test(hs)||/今日已签到|已签到成功|明天再来/.test(sa)){$.log("ℹ️ 今日已签（页面判定）");return $.done();}
        postSign(ck3,v,g,ev,was,function(){$.done();});
      });
    });
  }
})();

/* ===== postfix：请求规范化（只碰兼容层，签到链路零改动） =====
   原版只在顶层写 method / redirection，而 QX 的 init() 把 redirection 收进 opts。
   不同 build 读取位置可能不一致 → 顶层 + opts 双写，消除不确定性。
   同时打一行真实 method 日志：以日志为准，QX 面板图标不能作为判断依据。        */
function normReq(no,opts,m){
  try{
    no.method=m; opts.method=m;                 // method 双写
    if(opts.redirection!==undefined) no.redirection=opts.redirection;  // redirection 双写
    if(Object.keys(opts).length>0) no.opts=opts;
    reqTag(m,no.url);
  }catch(e){ if(Object.keys(opts).length>0) no.opts=opts; }
  return no;
}
function reqTag(m,u){
  try{
    const dbgS=(typeof $persistentStore!=="undefined"&&$persistentStore.read("hashiqi_log"))
            || (typeof $prefs!=="undefined"&&$prefs.valueForKey("hashiqi_log"))||"false";
    if(dbgS==="true"||dbgS==="verbose") console.log("[DEBUG] → "+m+" "+String(u||"").replace(/^https?:\/\/[^/]+/,""));
  }catch(e){}
}
/* ★ init：QX 用 opts.redirection，Surge 用顶层 auto-redirect */
function init(){
  const isS=function(){return typeof $httpClient!=="undefined";};
  const isQ=function(){return typeof $task!=="undefined";};
  return {
    isSurge:isS,isQuanX:isQ,
    getdata:function(k){return isS()?$persistentStore.read(k):$prefs.valueForKey(k);},
    setdata:function(k,v){return isS()?$persistentStore.write(v,k):$prefs.setValueForKey(v,k);},
    log:function(m){console.log(m);},
    msg:function(t,s,b){return isS()?$notification.post(t,s,b):$notify(t,s,b);},
    get:function(o,cb){
      if(isS()){ o.method="GET"; reqTag("GET",o.url); return $httpClient.get(o,cb); }
      /* QX：把 auto-redirect 转成 opts.redirection */
      var no={},opts={};
      for(var k in o){
        if(k==="auto-redirect"){ opts.redirection=(o[k]!==false); }
        else if(k==="opts"){ var p=o.opts||{}; for(var q in p) opts[q]=p[q]; }
        else no[k]=o[k];
      }
      normReq(no,opts,"GET");
      return $task.fetch(no).then(function(r){cb(null,r,r.body);},function(e){cb(e);});
    },
    post:function(o,cb){
      if(isS()){ o.method="POST"; reqTag("POST",o.url); return $httpClient.post(o,cb); }
      var no={},opts={};
      for(var k in o){
        if(k==="auto-redirect"){ opts.redirection=(o[k]!==false); }
        else if(k==="opts"){ var p=o.opts||{}; for(var q in p) opts[q]=p[q]; }
        else no[k]=o[k];
      }
      normReq(no,opts,"POST");
      return $task.fetch(no).then(function(r){cb(null,r,r.body);},function(e){cb(e);});
    },
    done:function(v){$done(v);}
  };
}
