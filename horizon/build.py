"""בניית קובצי אופק לבתי כנסת (רץ ב-GitHub Actions).

1. מוריד מהשרת את רשימת בתי הכנסת עם מיקום מדויק (what=sites).
2. לכל בית כנסת חדש או שהמיקום / גובה התצפית שלו השתנה – מוריד את אריחי Copernicus GLO-30
   (מהמאגר הציבורי ב-AWS, נשמרים במטמון), מחשב את זווית האופק ושומר horizon/<id>.json.
המסך (visnetz.js) מחשב מהקובץ את הנץ והשקיעה הנראים לכל יום.
Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018
provided under COPERNICUS by the European Union and ESA; all rights reserved.
"""
import json, re, math, os, sys, hashlib, urllib.request, urllib.error, datetime as dt
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
import visnetz as v

HERE = os.path.dirname(os.path.abspath(__file__))
TILES = os.environ.get('DEM_CACHE', os.path.join(HERE, '.dem'))
S3 = 'https://copernicus-dem-30m.s3.amazonaws.com/{n}/{n}.tif'
TILE_LIST = 'https://copernicus-dem-30m.s3.amazonaws.com/tileList.txt'   # רשימת כל האריחים הקיימים (בים אין אריח)
_listed = None


def listed():
    global _listed
    if _listed is None:
        p = os.path.join(TILES, 'tileList.txt')
        try:
            if not os.path.exists(p):
                os.makedirs(TILES, exist_ok=True)
                urllib.request.urlretrieve(TILE_LIST, p)
            _listed = set(x.strip().strip('/') for x in open(p) if x.strip())
        except Exception as e:
            print('  no tile list:', e); _listed = set()
    return _listed
DMAX = 130000.0            # טווח החישוב (מטר) – מעבר לזה עקמומיות כדור הארץ מסתירה כמעט כל רכס
E0, E1, W0, W1, STEP = 50.0, 130.0, 230.0, 310.0, 0.1
VERSION = 1
# הסרת בניינים בקירוב: פתיחה מורפולוגית בחלון 9 פיקסלים (~270 מ', גודל טיפוסי של בלוק בנייה).
# Copernicus הוא מודל פני שטח (כולל בניינים ועצים); בלי זה בניינים קרובים מאחרים את הנץ בדקות.
OPEN_PX = 9


def tile_name(la, lo):
    ns = 'N' if la >= 0 else 'S'; ew = 'E' if lo >= 0 else 'W'
    return f'Copernicus_DSM_COG_10_{ns}{abs(la):02d}_00_{ew}{abs(lo):03d}_00_DEM'


def tiles_for(lat, lon):
    dl = DMAX / 111000 + 0.01
    dlo = dl / max(0.2, math.cos(math.radians(lat)))
    return [(la, lo) for la in range(math.floor(lat - dl), math.floor(lat + dl) + 1)
            for lo in range(math.floor(lon - dlo), math.floor(lon + dlo) + 1)]


def fetch_tiles(lat, lon, folder):
    os.makedirs(TILES, exist_ok=True); os.makedirs(folder, exist_ok=True)
    for f in os.listdir(folder):
        os.unlink(os.path.join(folder, f))
    for la, lo in tiles_for(lat, lon):
        n = tile_name(la, lo); p = os.path.join(TILES, n + '.tif')
        L = listed()
        if any(x.startswith('Copernicus_DSM_COG_10') for x in L) and n not in L:
            continue   # ים או אזור בלי אריח
        if not os.path.exists(p):
            print('  download', n)
            try:
                urllib.request.urlretrieve(S3.format(n=n), p + '.part'); os.replace(p + '.part', p)
            except urllib.error.HTTPError as e:
                if e.code in (403, 404):
                    continue   # אין אריח כזה
                raise
        if os.path.exists(p):
            os.symlink(p, os.path.join(folder, n + '.tif'))


def build(site):
    lat, lon, eye = float(site['lat']), float(site['lon']), float(site.get('eye') or 1.6)
    work = os.path.join(TILES, '_work'); fetch_tiles(lat, lon, work)
    dem = v.DEM(work, OPEN_PX)
    # גובה הקרקע: המינימום בסביבה הקרובה (המפה כוללת גגות). את 250 המטרים הקרובים לא מחשבים –
    # שם מפה של 30 מ' לא מדייקת, והתיקון לפי תצפית מכסה את זה
    g = np.arange(-2, 3) / 3600   # חלון 5x5 (~150 מ'): הרחוב שבין הבניינים
    la, lo = np.meshgrid(lat + g, lon + g / max(0.2, math.cos(math.radians(lat))))
    ground = float(np.nanmin(dem.sample(la.ravel(), lo.ravel())))
    h_obs = ground + eye
    ea = np.arange(E0, E1 + STEP / 2, STEP); wa = np.arange(W0, W1 + STEP / 2, STEP)
    eh, ed = v.horizon(dem, lat, lon, h_obs, ea, dmin=250, dmax=DMAX)
    wh, wd = v.horizon(dem, lat, lon, h_obs, wa, dmin=250, dmax=DMAX)
    near = float(min(ed.min(), wd.min()))
    return {'v': VERSION, 'lat': lat, 'lon': lon, 'eye': eye, 'ground': round(ground, 1),
            'key': site_key(site), 'built': dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'),
            'k': 0.13, 'open': OPEN_PX * 30, 'step': STEP, 'e0': E0, 'w0': W0,
            'east': [round(float(x), 3) for x in eh], 'west': [round(float(x), 3) for x in wh],
            'eastKm': [round(float(x) / 1000, 1) for x in ed], 'westKm': [round(float(x) / 1000, 1) for x in wd],
            'src': 'Copernicus WorldDEM-30 © DLR e.V.'}


def site_key(s):
    return hashlib.sha1(f"{VERSION}|{float(s['lat']):.6f}|{float(s['lon']):.6f}|{float(s.get('eye') or 1.6):.1f}".encode()).hexdigest()[:12]


def main():
    url = os.environ.get('SITES_URL')
    if url:
        raw = urllib.request.urlopen(url, timeout=60).read().decode('utf-8', 'replace')
        try:
            sites = json.loads(raw)
        except ValueError:   # שרת ישן (לפני גרסה 54) או תקלה זמנית – לא נכשלים, מנסים שוב בריצה הבאה
            print('the server did not return a sites list (update the server to build 54+):', raw[:120]); return
    else:
        sites = json.load(open(sys.argv[1]))
    sites = sites.get('sites', sites) if isinstance(sites, dict) else sites
    changed = 0; keep = set()
    for s in sites:
        s['eye'] = float(s.get('eye') if s.get('eye') not in (None, '') else 1.6)
        name = f"{float(s['lat']):.6f}_{float(s['lon']):.6f}_{s['eye']:.1f}"   # כמו VISNETZ.file במסך
        out = os.path.join(HERE, name + '.json'); keep.add(name + '.json')
        try:
            old = json.load(open(out))
        except Exception:
            old = {}
        if old.get('key') == site_key(s):
            continue
        print('building', name)
        json.dump(build(s), open(out, 'w'), separators=(',', ':'))
        changed += 1
    if sites:   # קבצים של נקודות שכבר לא בשימוש
        for f in os.listdir(HERE):
            if f.endswith('.json') and re.match(r'^-?\d', f):
                if f not in keep:
                    os.unlink(os.path.join(HERE, f)); print('removed', f)
    print('changed', changed)


if __name__ == '__main__':
    main()
