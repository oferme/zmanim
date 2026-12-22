"""נץ ושקיעה נראים – חישוב עצמאי ממפת גבהים (Copernicus GLO-30).

שימוש:
  python3 visnetz.py --lat 31.8085 --lon 35.219 --dem-dir ../dem --year 2027
"""
import argparse, glob, math, os, datetime as dt
import numpy as np
import tifffile

R_EARTH = 6371008.8
D2R = math.pi / 180


# ---------- מפת גבהים ----------
class DEM:
    def __init__(self, folder, open_px=0):
        self.tiles = []
        for f in sorted(glob.glob(os.path.join(folder, '*.tif'))):
            with tifffile.TiffFile(f) as t:
                p = t.pages[0]
                arr = p.asarray().astype(np.float32)
                if open_px:
                    # הסרת בניינים ועצים: פתיחה מורפולוגית (מינימום ואז מקסימום) בחלון open_px פיקסלים
                    from scipy.ndimage import grey_opening
                    arr = grey_opening(arr, size=(open_px, open_px))
                tie = p.tags['ModelTiepointTag'].value   # (i,j,k,x,y,z)
                sc = p.tags['ModelPixelScaleTag'].value  # (sx,sy,sz)
                # GeoTIFF: RasterPixelIsArea → pixel centre = corner + half pixel
                is_point = False
                try:
                    is_point = int(p.geotiff_tags.get('GTRasterTypeGeoKey', 1)) == 2
                except Exception:
                    pass
                half = 0 if is_point else 0.5
                lon0 = tie[3] + sc[0] * half
                lat0 = tie[4] - sc[1] * half
            self.tiles.append((lat0, lon0, sc[0], sc[1], arr))
        if not self.tiles:
            raise SystemExit('no .tif files in ' + folder)

    def sample(self, lat, lon):
        lat = np.asarray(lat, float); lon = np.asarray(lon, float)
        out = np.full(lat.shape, np.nan, np.float32)
        for lat0, lon0, sx, sy, a in self.tiles:
            r = (lat0 - lat) / sy
            c = (lon - lon0) / sx
            m = (r >= 0) & (c >= 0) & (r < a.shape[0] - 1) & (c < a.shape[1] - 1) & np.isnan(out)
            if not m.any():
                continue
            rr, cc = r[m], c[m]
            r0 = np.floor(rr).astype(int); c0 = np.floor(cc).astype(int)
            fr, fc = rr - r0, cc - c0
            v = (a[r0, c0] * (1 - fr) * (1 - fc) + a[r0, c0 + 1] * (1 - fr) * fc +
                 a[r0 + 1, c0] * fr * (1 - fc) + a[r0 + 1, c0 + 1] * fr * fc)
            out[m] = v
        return out


def dest(lat, lon, az, d):
    """נקודת יעד על כדור: מרחק d (מטר) בכיוון az (מעלות מצפון)."""
    p1, l1, a, s = lat * D2R, lon * D2R, az * D2R, d / R_EARTH
    p2 = np.arcsin(np.sin(p1) * np.cos(s) + np.cos(p1) * np.sin(s) * np.cos(a))
    l2 = l1 + np.arctan2(np.sin(a) * np.sin(s) * np.cos(p1), np.cos(s) - np.sin(p1) * np.sin(p2))
    return p2 / D2R, l2 / D2R


def horizon(dem, lat, lon, h_obs, azs, dmin=300.0, dmax=160000.0, step=30.0, k=0.13):
    """זווית האופק הנראה (מעלות) לכל כיוון. k = מקדם שבירה יבשתי."""
    d = np.arange(dmin, dmax, step)
    out = np.empty(len(azs)); dist = np.empty(len(azs))
    for i, az in enumerate(azs):
        la, lo = dest(lat, lon, az, d)
        h = dem.sample(la, lo)
        drop = d * d * (1 - k) / (2 * R_EARTH)
        ang = np.arctan2(h - h_obs - drop, d)
        ang = np.where(np.isnan(ang), -1, ang)
        j = int(np.argmax(ang))
        out[i] = ang[j] / D2R; dist[i] = d[j]
    return out, dist


# ---------- מיקום השמש (Meeus, דיוק ~0.01°) ----------
def sun_altaz(jd_ut, lat, lon, dT=69.0):
    jde = jd_ut + dT / 86400
    T = (jde - 2451545.0) / 36525
    L0 = (280.46646 + T * (36000.76983 + 0.0003032 * T)) % 360
    M = 357.52911 + T * (35999.05029 - 0.0001537 * T)
    e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T)
    Mr = M * D2R
    C = ((1.914602 - T * (0.004817 + 0.000014 * T)) * math.sin(Mr) +
         (0.019993 - 0.000101 * T) * math.sin(2 * Mr) + 0.000289 * math.sin(3 * Mr))
    tl = L0 + C
    nu = M + C
    Rv = 1.000001018 * (1 - e * e) / (1 + e * math.cos(nu * D2R))
    om = 125.04 - 1934.136 * T
    lam = tl - 0.00569 - 0.00478 * math.sin(om * D2R)
    eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60
    eps = eps0 + 0.00256 * math.cos(om * D2R)
    ra = math.atan2(math.cos(eps * D2R) * math.sin(lam * D2R), math.cos(lam * D2R))
    dec = math.asin(math.sin(eps * D2R) * math.sin(lam * D2R))
    # זמן כוכבי
    T0 = (jd_ut - 2451545.0) / 36525
    gmst = (280.46061837 + 360.98564736629 * (jd_ut - 2451545.0) + T0 * T0 * (0.000387933 - T0 / 38710000)) % 360
    gast = gmst + (-0.00478 * math.sin(om * D2R)) * math.cos(eps * D2R)  # תיקון נוטציה בקירוב
    H = (gast + lon) * D2R - ra
    phi = lat * D2R
    alt = math.asin(math.sin(phi) * math.sin(dec) + math.cos(phi) * math.cos(dec) * math.cos(H))
    az = math.atan2(-math.sin(H), math.tan(dec) * math.cos(phi) - math.sin(phi) * math.cos(H))
    # פרלקסה
    alt_deg = alt / D2R - 8.794 / 3600 * Rv ** -1 * math.cos(alt)
    sd = 0.266563 / Rv  # חצי קוטר (מעלות)
    return alt_deg, (az / D2R) % 360, sd


def refraction(h_app, P=1010.0, Tc=10.0):
    """שבירה אטמוספרית (מעלות) לגובה נראה h_app – Bennett, מתוקן ללחץ וטמפרטורה."""
    r = 1 / math.tan((h_app + 7.31 / (h_app + 4.4)) * D2R) / 60
    return r * (P / 1010) * (283 / (273 + Tc))


def jd(y, m, d, hh=0.0):
    if m <= 2:
        y -= 1; m += 12
    A = y // 100; B = 2 - A + A // 4
    return int(365.25 * (y + 4716)) + int(30.6001 * (m + 1)) + d + B - 1524.5 + hh / 24


def event(date, lat, lon, hz_fn, P, Tc, rising=True):
    """שעת UT (שעות עשרוניות) שבה קצה השמש העליון חוצה את קו האופק."""
    def f(hh):
        alt, az, sd = sun_altaz(jd(date.year, date.month, date.day, hh), lat, lon)
        h = hz_fn(az)
        need = h - sd - refraction(h, P, Tc)  # גובה אמיתי של מרכז השמש ברגע הנגיעה
        return alt - need
    # חיפוש גס: זריחה בבוקר (UT 1–7), שקיעה (UT 13–19) בישראל
    lo, hi = (1.0, 7.0) if rising else (12.0, 19.0)
    grid = np.arange(lo, hi, 1 / 60)
    vals = [f(x) for x in grid]
    for i in range(len(grid) - 1):
        if rising and vals[i] < 0 <= vals[i + 1] or (not rising) and vals[i] > 0 >= vals[i + 1]:
            a, b = grid[i], grid[i + 1]
            for _ in range(30):
                mdl = (a + b) / 2
                if (f(mdl) < 0) == rising:
                    a = mdl
                else:
                    b = mdl
            return (a + b) / 2
    return None


def israel_offset(d):
    """שעון ישראל: קיץ מיום שישי שלפני יום ראשון האחרון של מרץ ועד יום ראשון האחרון של אוקטובר."""
    def last_sun(y, m):
        x = dt.date(y, m, 31)
        return x - dt.timedelta(days=(x.weekday() + 1) % 7)
    s = last_sun(d.year, 3) - dt.timedelta(days=2)
    e = last_sun(d.year, 10)
    return 3 if s <= d < e else 2


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--lat', type=float, required=True)
    ap.add_argument('--lon', type=float, required=True)
    ap.add_argument('--dem-dir', default='dem')
    ap.add_argument('--start', default='2026-09-12')
    ap.add_argument('--days', type=int, default=385)
    ap.add_argument('--eye', type=float, default=1.6, help='גובה עין מעל הקרקע')
    ap.add_argument('--hobs', type=float, help='גובה המתבונן מעל פני הים (אחרת מהמפה)')
    ap.add_argument('--dmin', type=float, default=300)
    ap.add_argument('--k', type=float, default=0.13)
    ap.add_argument('--temp', type=float, default=None, help='טמפרטורה קבועה; ברירת מחדל עונתית')
    ap.add_argument('--open', type=int, default=0, help='גודל חלון להסרת בניינים (פיקסלים של 30 מ\')')
    ap.add_argument('--out', default='netz.csv')
    a = ap.parse_args()

    dem = DEM(a.dem_dir, a.open)
    ground = float(dem.sample(np.array([a.lat]), np.array([a.lon]))[0])
    h_obs = (a.hobs if a.hobs is not None else ground) + a.eye
    P = 1013.25 * (1 - 2.25577e-5 * h_obs) ** 5.25588

    azs = np.arange(50, 130.01, 0.05)
    hz, hd = horizon(dem, a.lat, a.lon, h_obs, azs, dmin=a.dmin, k=a.k)
    azw = np.arange(230, 310.01, 0.05)
    hzw, _ = horizon(dem, a.lat, a.lon, h_obs, azw, dmin=a.dmin, k=a.k)
    fe = lambda az: float(np.interp(az, azs, hz))
    fw = lambda az: float(np.interp(az, azw, hzw))

    start = dt.date.fromisoformat(a.start)
    rows = []
    for i in range(a.days):
        d = start + dt.timedelta(days=i)
        # טמפרטורת בוקר/ערב עונתית בירושלים (קירוב) – משפיעה על השבירה
        doy = d.timetuple().tm_yday
        Tm = a.temp if a.temp is not None else 13 + 7 * math.cos(2 * math.pi * (doy - 205) / 365)
        Te = a.temp if a.temp is not None else 18 + 7 * math.cos(2 * math.pi * (doy - 205) / 365)
        off = israel_offset(d)
        r = event(d, a.lat, a.lon, fe, P, Tm, True)
        s = event(d, a.lat, a.lon, fw, P, Te, False)
        fmt = lambda h: '' if h is None else (dt.datetime(2000, 1, 1) + dt.timedelta(seconds=round((h + off) * 3600))).strftime('%H:%M:%S')
        rows.append((d.isoformat(), fmt(r), fmt(s)))
    with open(a.out, 'w') as fh:
        fh.write('date,netz,shkia\n')
        for r in rows:
            fh.write(','.join(r) + '\n')
    print(f'ground={ground:.1f}m h_obs={h_obs:.1f}m P={P:.0f}hPa; '
          f'max east horizon {hz.max():.3f}° at az {azs[hz.argmax()]:.1f} ({hd[hz.argmax()]/1000:.1f} km)')
    print('wrote', a.out, len(rows), 'days')


if __name__ == '__main__':
    main()
