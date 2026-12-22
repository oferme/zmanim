// נץ ושקיעה נראים – חישוב עצמאי של LuachScreen.
// קובץ האופק (horizon/<id>.json) נבנה אוטומטית ב-GitHub Actions ממפת הגבהים Copernicus GLO-30
// (Produced using Copernicus WorldDEM-30 © DLR e.V.). כאן מחשבים את רגע הנגיעה של קצה השמש העליון
// בקו האופק, לכל יום, עם שבירת אור ותיקון לפי תצפיות של הגבאי.
(function(G){
  const D2R = Math.PI / 180;

  // מיקום השמש (Meeus, דיוק ~0.01°) – jd ב-UT
  function sun(jd, lat, lon){
    const T = (jd + 69 / 86400 - 2451545) / 36525;
    const L0 = (280.46646 + T * (36000.76983 + 0.0003032 * T)) % 360;
    const M = 357.52911 + T * (35999.05029 - 0.0001537 * T), Mr = M * D2R;
    const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
    const C = (1.914602 - T * (0.004817 + 0.000014 * T)) * Math.sin(Mr) + (0.019993 - 0.000101 * T) * Math.sin(2 * Mr) + 0.000289 * Math.sin(3 * Mr);
    const nu = M + C, R = 1.000001018 * (1 - e * e) / (1 + e * Math.cos(nu * D2R));
    const om = 125.04 - 1934.136 * T, lam = L0 + C - 0.00569 - 0.00478 * Math.sin(om * D2R);
    const eps = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(om * D2R);
    const ra = Math.atan2(Math.cos(eps * D2R) * Math.sin(lam * D2R), Math.cos(lam * D2R));
    const dec = Math.asin(Math.sin(eps * D2R) * Math.sin(lam * D2R));
    const T0 = (jd - 2451545) / 36525;
    const gmst = (280.46061837 + 360.98564736629 * (jd - 2451545) + T0 * T0 * (0.000387933 - T0 / 38710000)) % 360;
    const H = (gmst - 0.00478 * Math.sin(om * D2R) * Math.cos(eps * D2R) + lon) * D2R - ra, phi = lat * D2R;
    const alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
    const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(H));
    return {alt: alt / D2R - 8.794 / 3600 / R * Math.cos(alt), az: ((az / D2R) % 360 + 360) % 360, sd: 0.266563 / R};
  }
  const jdOf = (y, m, d) => Date.UTC(y, m - 1, d) / 864e5 + 2440587.5;
  // שבירה אטמוספרית (מעלות) לגובה נראה h – Bennett, לפי לחץ וטמפרטורה
  const refr = (h, P, Tc) => 1 / Math.tan((h + 7.31 / (h + 4.4)) * D2R) / 60 * (P / 1010) * (283 / (273 + Tc));
  const interp = (arr, a0, step, az) => {
    const x = (az - a0) / step, i = Math.floor(x);
    if(i < 0) return arr[0]; if(i >= arr.length - 1) return arr[arr.length - 1];
    return arr[i] + (arr[i + 1] - arr[i]) * (x - i);
  };

  const pres = H => 1013.25 * Math.pow(1 - 2.25577e-5 * (H.ground + H.eye), 5.25588);
  function temp(H, y, m, d, rising){   // טמפרטורה עונתית בבוקר / בערב (קירוב)
    const doy = (Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 0)) / 864e5;
    return (rising ? 13 : 18) + 7 * Math.cos(2 * Math.PI * (doy - 205) / 365) * (H.lat < 0 ? -1 : 1);
  }
  // שעת האירוע ב-UT (שעות) – או null
  function event(H, y, m, d, rising){
    const lat = H.lat, lon = H.lon, P = pres(H), Tc = temp(H, y, m, d, rising);
    const arr = rising ? H.east : H.west, a0 = rising ? H.e0 : H.w0;
    const jd0 = jdOf(y, m, d), solar = 12 - lon / 15;   // צהריים מקומיים ב-UT בקירוב
    const f = hh => { const s = sun(jd0 + hh / 24, lat, lon), h = interp(arr, a0, H.step, s.az); return s.alt - (h - s.sd - refr(h, P, Tc)); };
    let a = rising ? solar - 9 : solar, b = rising ? solar : solar + 9, prev = f(a);
    for(let t = a + 1 / 60; t <= b; t += 1 / 60){
      const cur = f(t);
      if(rising ? (prev < 0 && cur >= 0) : (prev > 0 && cur <= 0)){
        let lo = t - 1 / 60, hi = t;
        for(let k = 0; k < 25; k++){ const mid = (lo + hi) / 2; if((f(mid) < 0) === rising) lo = mid; else hi = mid; }
        return (lo + hi) / 2;
      }
      prev = cur;
    }
    return null;
  }

  // "HH:MM:SS" בשעון המקומי לפי אזור הזמן
  function hms(y, m, d, ut, tz, addSec){
    if(ut === null) return null;
    const dt = new Date(Date.UTC(y, m - 1, d) + Math.round(ut * 3600 + (addSec || 0)) * 1000);
    return new Intl.DateTimeFormat('en-GB', {timeZone: tz || 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'}).format(dt);
  }

  // תיקון לפי תצפיות של הגבאי ("ראיתי עכשיו את הנץ"): כל תצפית קובעת את גובה האופק האמיתי
  // בכיוון שבו השמש זרחה באותו יום. מתקנים את פרופיל האופק סביב הכיוון הזה (±6°).
  // השמש עוברת בכל כיוון פעמיים בשנה, כך שתצפית בחורף מתקנת גם את סוף הסתיו וכו'.
  function obsFix(H, obs, tz){
    const fix = [];
    (obs || []).forEach(o => {
      const m = String(o.t || o).match(/^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d))?/); if(!m) return;
      const y = +m[1], mo = +m[2], d = +m[3];
      const c = event(H, y, mo, d, true); if(c === null) return;
      // שעת התצפית ב-UT: הפרש השעון המקומי מ-UT ביום הזה
      const loc = hms(y, mo, d, c, tz).split(':').map(Number), off = (loc[0] + loc[1] / 60 + loc[2] / 3600) - c;
      const ut = (+m[4] + +m[5] / 60 + (+m[6] || 0) / 3600) - off;
      if(Math.abs(ut - c) > 1 / 6) return;   // יותר מ-10 דקות מהחישוב – כנראה טעות
      const s = sun(jdOf(y, mo, d) + ut / 24, H.lat, H.lon), P = pres(H), Tc = temp(H, y, mo, d, true);
      let h = s.alt; for(let k = 0; k < 6; k++) h = s.alt + s.sd + refr(h, P, Tc);
      fix.push({az: s.az, dh: h - interp(H.east, H.e0, H.step, s.az)});
    });
    return fix;
  }
  // התיקון בין תצפיות: קו ישר לפי הכיוון (עד פער של 40°); מחוץ לטווח התצפיות – נחלש בתוך 6°
  function withFix(H, fix){
    if(!fix || !fix.length) return H;
    const F = fix.slice().sort((p, q) => p.az - q.az);
    const dhAt = az => {
      if(az <= F[0].az) return F[0].dh * Math.max(0, 1 - (F[0].az - az) / 6);
      const L = F[F.length - 1]; if(az >= L.az) return L.dh * Math.max(0, 1 - (az - L.az) / 6);
      for(let i = 0; i < F.length - 1; i++){
        const p = F[i], q = F[i + 1]; if(az < p.az || az > q.az) continue;
        if(q.az - p.az <= 40) return p.dh + (q.dh - p.dh) * (az - p.az) / Math.max(1e-6, q.az - p.az);
        return Math.max(p.dh * Math.max(0, 1 - (az - p.az) / 6), 0) + q.dh * Math.max(0, 1 - (q.az - az) / 6) + Math.min(p.dh * Math.max(0, 1 - (az - p.az) / 6), 0);
      }
      return 0;
    };
    return Object.assign({}, H, {east: H.east.map((v, i) => v + dhAt(H.e0 + i * H.step))});
  }

  // date = "YYYY-MM-DD". מחזיר {netz, shkia} כ-"HH:MM:SS" (null אם השמש לא זורחת/שוקעת)
  function times(H, date, tz, obs){
    const [y, m, d] = date.split('-').map(Number), fix = obsFix(H, obs, tz), HF = withFix(H, fix);
    return {netz: hms(y, m, d, event(HF, y, m, d, true), tz), shkia: hms(y, m, d, event(H, y, m, d, false), tz), obs: fix.length};
  }

  // שם הקובץ לפי נקודת התצפית (כך גם מסך שמציג בית כנסת אחר מוצא אותו): 31.812170_35.221940_1.6
  const file = site => (+site.lat).toFixed(6) + '_' + (+site.lon).toFixed(6) + '_' + (+(site.eye === undefined ? 1.6 : site.eye)).toFixed(1);
  async function load(name, base){
    const k = 'hz_' + name;
    try{
      const r = await fetch((base || '../horizon/') + name + '.json', {cache: 'no-cache'});
      if(r.ok){ const H = await r.json(); try{ localStorage.setItem(k, JSON.stringify(H)); }catch(e){} return H; }
    }catch(e){}
    try{ return JSON.parse(localStorage.getItem(k)); }catch(e){ return null; }
  }

  G.VISNETZ = {sun, event, times, obsFix, load, file};
  if(typeof module !== 'undefined') module.exports = G.VISNETZ;
})(typeof window !== 'undefined' ? window : globalThis);
