// החלפת תצוגה במסך: מסך רגיל / מסך תמונה / לוח נשמה – בלחיצה כפולה (תפריט) או לפי תזמון המסכים.
// התצוגה האחרת נפתחת מעל הדף (iframe) בדהייה, והדף עצמו ממשיך לרוץ מתחת.
// מסך שלא שולם: נמדד (השרת סופר דקות בלשונית "שימוש חודשי"), וכשהמכסה החודשית נגמרת – חוזרים למסך הרגיל.
// בתוך iframe (embed=1): לחיצה כפולה נשלחת לדף שמעליו, שפותח את התפריט.
(function(){
  const Q = new URLSearchParams(location.search);
  const EMBED = Q.get('embed') === '1';
  const NAMES = {main: 'מסך רגיל', pic: 'מסך תמונה', n: 'לוח נשמה'};
  const VIEW = {pic: 's2', n: 'n'};
  let O = null, cur = null, box = null, frame = null, manual = null, menuEl = null, menuTimer = null;
  const quota = {};            // view → {paid, left, at}
  let meterV = null, meterMin = 0, meterSent = Date.now();

  function forward(){   // בתוך iframe: לחיצה כפולה פותחת את התפריט של הדף העליון
    document.addEventListener('dblclick', e => { e.stopPropagation(); try{ parent.postMessage({zm: 'menu'}, location.origin); }catch(_){} }, true);
  }
  if(EMBED){ forward(); window.Switcher = {embed: true, init(){}, fillMenu(){}, tick(){}, current: () => null}; return; }

  const rootUrl = () => new URL('../', location.href).href;
  function url(v){
    const s = 'shul=' + encodeURIComponent(O.shul) + '&embed=1&visit=1' + (O.demo ? '&demo=' + encodeURIComponent(O.demo) : '');
    if(v === 'n') return rootUrl() + 'neshama/?' + s;
    return (O.zmPath || rootUrl() + 'v1/') + '?' + s + (v === 'pic' ? '&screen=2' : '');
  }
  const paidOf = v => v === 'main' || (v === 'pic' && O.paid().s2) || (v === 'n' && O.paid().n);
  async function ask(v, min){
    if(paidOf(v) && !min) return {paid: true};
    try{
      const r = await fetch(`${O.api}?shul=${encodeURIComponent(O.shul)}&what=use&view=${VIEW[v]}&min=${min || 0}&dev=${O.dev}&t=${Date.now()}`, {cache: 'no-store', keepalive: true});
      const j = await r.json();
      if(j && j.ok){ quota[v] = {paid: !!j.paid, left: j.paid ? Infinity : +j.left || 0, at: Date.now()}; return quota[v]; }
    }catch(e){}
    return quota[v] || {paid: false, left: 1, at: 0};   // אין חיבור – לא חוסמים
  }
  async function allowed(v){
    if(v === 'main' || paidOf(v)) return true;
    const q = quota[v] && Date.now() - quota[v].at < 5 * 60000 ? quota[v] : await ask(v, 0);
    return q.paid || q.left > 0;
  }
  function ensureBox(){
    if(box) return;
    const st = document.createElement('style');
    st.textContent = `#zmOvl{position:fixed;inset:0;z-index:55;background:#000;opacity:0;transition:opacity 1s ease;pointer-events:none}
#zmOvl.on{opacity:1;pointer-events:auto}#zmOvl iframe{width:100%;height:100%;border:0;display:block;background:#000}
#zmMenu{position:fixed;inset:0;z-index:70;background:rgba(5,12,28,.82);display:none;align-items:center;justify-content:center;font-family:Heebo,Arial,sans-serif;direction:rtl}
#zmMenu.on{display:flex}#zmMenu .box{background:#12264a;border:2px solid #e2b857;border-radius:18px;padding:28px 34px;display:flex;flex-direction:column;gap:14px;min-width:340px;text-align:center}
#zmMenu h2{color:#f7de9a;font-size:28px;margin:0 0 4px}#zmMenu button{font-family:inherit;font-size:24px;font-weight:700;padding:12px;border-radius:12px;border:1px solid #e2b857;background:rgba(226,184,87,.15);color:#f5f1e6;cursor:pointer}
#zmMenu button:hover{background:rgba(226,184,87,.35)}#zmMenu .note{color:#ff9e8a;font-size:18px;min-height:1.2em}
#zmFlash{position:fixed;left:50%;bottom:6vh;transform:translateX(-50%);z-index:80;background:rgba(10,20,40,.92);color:#ffd9a0;border:1px solid #e2b857;border-radius:12px;padding:12px 22px;font:600 22px Heebo,Arial,sans-serif;direction:rtl;display:none}`;
    document.head.appendChild(st);
    box = document.createElement('div'); box.id = 'zmOvl'; document.body.appendChild(box);
  }
  function flash(t){
    let f = document.getElementById('zmFlash');
    if(!f){ f = document.createElement('div'); f.id = 'zmFlash'; document.body.appendChild(f); }
    f.textContent = t; f.style.display = 'block'; clearTimeout(f._t); f._t = setTimeout(() => f.style.display = 'none', 6000);
  }
  // מעבר לתצוגה. why: 'menu' (לחיצה כפולה) / 'auto' (תזמון / מכסה)
  async function show(v, why){
    if(v === 'n' && !O.paid().hasNesh) v = O.own;
    if(v === cur) return true;
    if(!(await allowed(v))){ if(why === 'menu') flash('המכסה החודשית של ' + NAMES[v] + ' נגמרה'); return false; }
    ensureBox(); meterFlush();
    cur = v;
    if(v === O.own){
      box.classList.remove('on');
      setTimeout(() => { if(cur === O.own && frame){ frame.remove(); frame = null; } }, 1100);
    } else {
      const src = url(v);
      if(frame && frame._src === src){ box.classList.add('on'); }
      else {
        const old = frame; frame = document.createElement('iframe'); frame._src = src;
        frame.onload = () => { if(frame && frame._src === src){ box.classList.add('on'); if(old) setTimeout(() => old.remove(), 1100); } };
        frame.src = src; box.appendChild(frame);
        setTimeout(() => { if(frame && frame._src === src) box.classList.add('on'); }, 6000);   // גיבוי אם onload לא הגיע
      }
    }
    meterV = paidOf(v) ? null : v; meterMin = 0; meterSent = Date.now();
    if(O.onChange) O.onChange(v);
    return true;
  }
  // מדידה: כל דקה מוסיפים דקה לתצוגה שלא שולמה; שולחים לשרת כל 5 דקות (ובמעבר)
  function meterFlush(){
    if(meterV && meterMin > 0){ const v = meterV, m = meterMin; meterMin = 0; meterSent = Date.now(); ask(v, m).then(q => { if(!q.paid && q.left <= 0 && cur === v) back(v); }); }
  }
  function back(v){ manual = null; flash('המכסה החודשית של ' + NAMES[v] + ' נגמרה'); show(fallback(), 'auto'); }
  const fallback = () => O.own === 'main' || paidOf(O.own) ? O.own : 'main';
  setInterval(() => {
    if(!O) return;
    if(meterV && cur === meterV){ meterMin++; const q = quota[meterV]; if(q && !q.paid){ q.left--; if(q.left <= 0){ meterFlush(); back(meterV); return; } } }
    if(Date.now() - meterSent >= 5 * 60000) meterFlush();
  }, 60000);
  addEventListener('pagehide', meterFlush);

  // תזמון: O.want() מחזיר {v, key} (התצוגה המתוזמנת עכשיו). בחירה ידנית נשארת עד שמצב התזמון משתנה
  function tick(){
    if(!O) return;
    const w = O.want ? O.want() : null;
    let target;
    if(w && w.key === 'guard'){ manual = null; target = 'main'; }   // כלל מגן התפילה גובר על הכול
    else if(manual && (!w || manual.key === w.key)) target = manual.v;
    else { manual = null; target = w ? w.v : O.own; }
    if(target !== cur) show(target, 'auto');
  }
  function pick(v){ const w = O.want ? O.want() : null; manual = {v, key: w ? w.key : ''}; closeMenu(); show(v, 'menu'); }
  // כפתורי החלפה – לתפריט של הדף (מסך הזמנים), או לתפריט של המחולל (לוח נשמה)
  function fillMenu(el, close){
    el.innerHTML = '';
    ['main', 'pic', 'n'].filter(v => v !== cur && (v !== 'n' || O.paid().hasNesh)).forEach(v => {
      const b = document.createElement('button'); b.textContent = 'מעבר ל' + NAMES[v];
      b.onclick = () => { if(close) close(); pick(v); }; el.appendChild(b);
    });
  }
  function openMenu(){
    if(O.openMenu){ O.openMenu(); return; }
    ensureBox();
    if(!menuEl){
      menuEl = document.createElement('div'); menuEl.id = 'zmMenu';
      menuEl.innerHTML = '<div class="box"><h2>החלפת מסך</h2><div id="zmMenuB" style="display:flex;flex-direction:column;gap:14px"></div><button id="zmMenuX">ביטול</button></div>';
      document.body.appendChild(menuEl);
      menuEl.querySelector('#zmMenuX').onclick = closeMenu;
      menuEl.addEventListener('click', e => { if(e.target === menuEl) closeMenu(); });
    }
    fillMenu(menuEl.querySelector('#zmMenuB'), null);
    menuEl.classList.add('on'); clearTimeout(menuTimer); menuTimer = setTimeout(closeMenu, 15000);
  }
  function closeMenu(){ if(menuEl) menuEl.classList.remove('on'); }
  addEventListener('message', e => { if(e.origin === location.origin && e.data && e.data.zm === 'menu') openMenu(); });

  window.Switcher = {
    embed: false,
    // opt: {shul, own:'main'|'pic'|'n', api, dev, demo, zmPath, paid:()=>({s2,n,hasNesh}), want:()=>({v,key})|null, openMenu, onChange, ownMenu:bool}
    init(opt){
      O = opt; cur = O.own;
      if(O.ownMenu) document.addEventListener('dblclick', e => { if(!menuEl || !menuEl.contains(e.target)) openMenu(); });
      if(!paidOf(O.own)){ meterV = O.own; ask(O.own, 0).then(q => { if(!q.paid && q.left <= 0 && cur === O.own) back(O.own); }); }   // התצוגה של המסך עצמה לא שולמה
      setInterval(tick, 20000); setTimeout(tick, 3000);
    },
    fillMenu, tick, current: () => cur, show
  };
})();
