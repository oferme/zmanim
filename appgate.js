// אישור מכשירים לאפליקציות (לוח זמנים / לוח נשמה).
// השרת מחזיר {ok:false, gate:'reg'|'wait'|'code'|'blocked'} כשהמכשיר עוד לא מאושר – ואז מוצג כאן מסך רישום / המתנה / קוד.
// AppGate.dev() – מזהה המכשיר (נשמר בטלפון). AppGate.show(res, {api, shul, key, kind:'z'|'n', done}) – מציג את המסך; done() כשהמכשיר מאושר.
(function(){
  const LS = 'app_dev';
  const ROOT = new URL('.', (document.currentScript && document.currentScript.src) || location.href).href;   // שורש האתר (איפה שהקובץ הזה)
  function dev(){
    let d = ''; try { d = localStorage.getItem(LS) || ''; } catch(e){}
    if (!/^[a-z0-9]{12,40}$/.test(d)) {
      const a = new Uint8Array(12); (window.crypto || {}).getRandomValues ? crypto.getRandomValues(a) : a.forEach((_, i) => a[i] = Math.random() * 256);
      d = Array.from(a, x => x.toString(16).padStart(2, '0')).join('');
      try { localStorage.setItem(LS, d); } catch(e){}
    }
    return d;
  }
  function ua(){
    const u = navigator.userAgent;
    const os = /Android/i.test(u) ? 'Android' : /iPhone|iPad|iPod/i.test(u) ? 'iPhone' : /Windows/i.test(u) ? 'Windows' : /Mac OS/i.test(u) ? 'Mac' : /Linux/i.test(u) ? 'Linux' : 'אחר';
    const br = /SamsungBrowser/i.test(u) ? 'Samsung' : /Edg\//i.test(u) ? 'Edge' : /CriOS|Chrome/i.test(u) ? 'Chrome' : /FxiOS|Firefox/i.test(u) ? 'Firefox' : /Safari/i.test(u) ? 'Safari' : '';
    const pwa = matchMedia && matchMedia('(display-mode: standalone)').matches ? ' · אפליקציה' : '';
    return os + (br ? ' · ' + br : '') + pwa;
  }
  const esc = s => String(s || '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]);
  const CSS = `#appGate{position:fixed;inset:0;z-index:9999;background:#0e1628;color:#e8e3d3;font-family:Heebo,Arial,sans-serif;direction:rtl;overflow:auto;display:flex;align-items:flex-start;justify-content:center;padding:max(40px,env(safe-area-inset-top)) 20px 40px}
#appGate .bx{width:100%;max-width:420px;background:#16213a;border:1px solid #2b3a5c;border-radius:18px;padding:24px 20px;box-shadow:0 10px 40px rgba(0,0,0,.35)}
#appGate h2{margin:0 0 6px;font-size:22px;color:#e2b857}
#appGate .sh{color:#9aa6bf;font-size:14px;margin-bottom:16px}
#appGate p{line-height:1.6;margin:0 0 14px;font-size:16px}
#appGate label{display:block;font-size:14px;color:#9aa6bf;margin:10px 0 6px}
#appGate input{width:100%;box-sizing:border-box;background:#0e1628;border:1px solid #2b3a5c;border-radius:12px;color:#fff;font-size:18px;padding:12px 14px;font-family:inherit}
#appGate input.code{direction:ltr;text-align:center;font-size:28px;letter-spacing:8px;font-weight:700}
#appGate button{width:100%;margin-top:16px;border:0;border-radius:12px;padding:14px;font-size:18px;font-weight:700;font-family:inherit;background:linear-gradient(180deg,#f0cf7a,#d9a93f);color:#1a1405;cursor:pointer}
#appGate button.ln{background:none;color:#e2b857;font-weight:500;font-size:15px;padding:8px;margin-top:8px;text-decoration:underline}
#appGate button:disabled{opacity:.6}
#appGate .err{color:#ff8a7a;font-size:15px;min-height:20px;margin-top:10px}
#appGate .ok{color:#8fd19e}
#appGate .ic{font-size:44px;text-align:center;margin-bottom:6px}
#appGate .ph{margin-top:18px;font-size:14px;color:#9aa6bf;text-align:center}
#appGate .ph a{color:#e2b857;text-decoration:none;direction:ltr;display:inline-block}`;
  let O = null, poll = null;
  async function call(body){
    const r = await fetch(O.api, {method:'POST', headers:{'Content-Type':'text/plain;charset=utf-8'}, body: JSON.stringify(Object.assign({shul:O.shul, key:O.key, kind:O.kind, dev:dev()}, body))});
    return r.json();
  }
  function root(){
    let g = document.getElementById('appGate');
    if (!g) {
      if (!document.getElementById('appGateCss')) { const st = document.createElement('style'); st.id = 'appGateCss'; st.textContent = CSS; document.head.appendChild(st); }
      g = document.createElement('div'); g.id = 'appGate'; document.body.appendChild(g);
    }
    return g;
  }
  const PH = '<div class="ph">לבירורים: <a href="tel:0528703357">052-8703357</a> · <a href="tel:0525218805">052-5218805</a></div>';
  function draw(res){
    clearInterval(poll); poll = null;
    const g = root(), app = O.kind === 'n' ? 'לוח הנשמה' : 'לוח הזמנים', shul = res.shul ? ' – ' + esc(res.shul) : '';
    const head = `<h2>${app}${shul}</h2><div class="sh">אישור המכשיר</div>`;
    if (res.gate === 'blocked') { g.innerHTML = `<div class="bx">${head}<div class="ic">⛔</div><p>המכשיר הזה אינו מורשה להשתמש באפליקציה.</p>${PH}</div>`; return; }
    if (res.gate === 'reg') {
      g.innerHTML = `<div class="bx">${head}<p>כדי להשתמש באפליקציה צריך לרשום את המכשיר. אחרי האישור יישלח אליך קוד הפעלה במייל ובהודעה לטלפון.</p>
        <label for="agName">שם מלא</label><input id="agName" autocomplete="name">
        <label for="agMail">מייל</label><input id="agMail" type="email" dir="ltr" autocomplete="email" inputmode="email">
        <label for="agTel">טלפון נייד</label><input id="agTel" type="tel" dir="ltr" autocomplete="tel" inputmode="tel" placeholder="050-1234567">
        <button id="agGo">שליחת בקשה</button><div class="err" id="agErr"></div>${PH}</div>`;
      g.querySelector('#agGo').onclick = async () => {
        const b = g.querySelector('#agGo'), er = g.querySelector('#agErr');
        const name = g.querySelector('#agName').value.trim(), mail = g.querySelector('#agMail').value.trim(), phone = g.querySelector('#agTel').value.trim(), pd = phone.replace(/\D/g, '');
        if (name.length < 2) { er.textContent = 'נא למלא שם מלא'; return; }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) { er.textContent = 'כתובת המייל לא תקינה'; return; }
        if (!(/^0?5\d{8}$/.test(pd) || /^9725\d{8}$/.test(pd) || (/^(\+|00)/.test(phone) && pd.length >= 9))) { er.textContent = 'נא למלא מספר טלפון נייד תקין'; return; }
        b.disabled = true; er.textContent = '';
        try { const j = await call({action:'appReg', name, mail, phone, ua: ua()}); if (j.ok) return finish(); if (j.gate) draw(Object.assign({shul: res.shul}, j)); else { er.textContent = j.error || 'שגיאה'; b.disabled = false; } }
        catch(e){ er.textContent = 'אין חיבור לאינטרנט'; b.disabled = false; }
      };
      return;
    }
    // wait / code
    const wait = res.gate === 'wait', mail = res.mail ? `<b dir="ltr">${esc(res.mail)}</b>` : 'המייל שרשמת';
    g.innerHTML = `<div class="bx">${head}<div class="ic">${wait ? '⏳' : '✉️'}</div>
      <p>${wait ? `הבקשה נשלחה ✓<br>ממתין לאישור. כשהמכשיר יאושר, יישלח קוד הפעלה ל־${mail}.` : `המכשיר אושר! קוד הפעלה נשלח ל־${mail}.<br>מזינים אותו כאן:`}</p>
      <label for="agCode">קוד הפעלה (8 ספרות)</label><input id="agCode" class="code" inputmode="numeric" autocomplete="one-time-code" maxlength="8">
      <button id="agGo">אישור</button>${wait ? '' : '<button class="ln" id="agRs">לא קיבלתי מייל – שליחה חוזרת</button>'}<div class="err" id="agErr"></div>${PH}</div>`;
    const er = g.querySelector('#agErr'), inp = g.querySelector('#agCode');
    inp.addEventListener('input', () => { inp.value = inp.value.replace(/\D/g, '').slice(0, 8); });
    g.querySelector('#agGo').onclick = async () => {
      const b = g.querySelector('#agGo'), code = inp.value;
      if (code.length !== 8) { er.textContent = 'הקוד הוא 8 ספרות'; return; }
      b.disabled = true; er.textContent = '';
      try { const j = await call({action:'appCode', code}); if (j.ok) return finish(); er.textContent = j.error || 'שגיאה'; if (j.gate && j.gate !== res.gate) draw(Object.assign({shul: res.shul}, j)); }
      catch(e){ er.textContent = 'אין חיבור לאינטרנט'; }
      b.disabled = false;
    };
    const rs = g.querySelector('#agRs');
    if (rs) rs.onclick = async () => { rs.disabled = true; try { const j = await call({action:'appResend'}); er.className = 'err' + (j.ok ? ' ok' : ''); er.textContent = j.ok ? (j.msg || 'נשלח') : (j.error || 'שגיאה'); } catch(e){ er.textContent = 'אין חיבור לאינטרנט'; } setTimeout(() => rs.disabled = false, 30000); };
    if (wait) poll = setInterval(async () => {   // בודק כל דקה אם המנהל אישר – ואז עובר למסך הקוד
      try { const j = await call({action:'appCheck'}); if (j.ok) return finish(); if (j.gate && j.gate !== 'wait') draw(Object.assign({shul: res.shul}, j)); } catch(e){}
    }, 60000);
  }
  function finish(){ clearInterval(poll); const g = document.getElementById('appGate'); if (g) g.remove(); if (O && O.done) O.done(); }
  // מעבר בין האפליקציות: לוח זמנים / לוח נשמה / תזמון מסכים (אותו בית כנסת ואותו מפתח)
  const APPS = [['z', 'לוח זמנים', 'settings.html'], ['n', 'לוח נשמה', 'neshama/settings.html'], ['t', 'תזמון מסכים', 'schedule/']];
  function nav(el, cur, shul, key){
    if(!el || !shul || !key) return;
    if(!document.getElementById('appNavCss')){ const st = document.createElement('style'); st.id = 'appNavCss';
      st.textContent = `.appnav{position:relative;flex:none}.appnav>button{background:none;border:1px solid rgba(226,184,87,.45);color:#e2b857;border-radius:10px;padding:6px 10px;font:600 14px Heebo,Arial,sans-serif;cursor:pointer;white-space:nowrap}
.appnav .dd{position:absolute;left:0;top:calc(100% + 6px);background:#16213a;border:1px solid #2b3a5c;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.4);padding:6px;display:none;min-width:170px;z-index:50}
.appnav.on .dd{display:block}.appnav .dd a{display:block;padding:10px 12px;border-radius:8px;color:#e8e3d3;text-decoration:none;font:500 16px Heebo,Arial,sans-serif}.appnav .dd a:hover{background:rgba(226,184,87,.15)}.appnav .dd a.cur{color:#e2b857;font-weight:700}`;
      document.head.appendChild(st); }
    const q = '?shul=' + encodeURIComponent(shul) + '&key=' + encodeURIComponent(key);
    el.className = 'appnav';
    el.innerHTML = '<button type="button">אפליקציות ▾</button><div class="dd">' + APPS.map(([k, n, u]) => `<a href="${ROOT + u + q}"${k === cur ? ' class="cur"' : ''}>${k === cur ? '✓ ' : ''}${n}</a>`).join('') + '</div>';
    el.querySelector('button').onclick = e => { e.stopPropagation(); el.classList.toggle('on'); };
    document.addEventListener('click', () => el.classList.remove('on'));
  }
  window.AppGate = {
    dev, nav,
    show(res, opt){ O = opt; draw(res || {gate:'reg'}); },
    is: res => !!(res && res.ok === false && res.gate)
  };
})();
