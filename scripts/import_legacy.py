"""Import a legacy oblique-viewer project (shape/ + dtm/ + obliques/) into public/data/<name>/.

    python scripts/import_legacy.py SRC NAME "Title" [--pick X Y N] [--start X Y]

The imported project becomes the default (first in projects.json); --start is the point it opens on.
SRC holds the server's project folders: shape/ (oblixoblix.shp/.dbf), dtm/ (dtm.txt ESRI grid) and,
optionally, obliques/ (deep-zoom <photo>.xml + <photo>_files/). Only photos whose .xml is in SRC/obliques
are published (all of them if that folder is missing). --pick prints the N best photos per side for X,Y,
i.e. the folders worth copying from the server.
"""
import json, math, os, shutil, struct, sys

OFFSET = 123  # the legacy DB stores camera centres +123 m (the old client subtracts it)
PROJ4 = {"32636": "+proj=utm +zone=36 +datum=WGS84 +units=m +no_defs"}


def find(root, name):
    for d, _, fs in os.walk(root):
        for f in fs:
            if f.lower() == name.lower():
                return os.path.join(d, f)
    sys.exit(f"{name} not found under {root}")


def read_dbf(path):
    b = open(path, "rb").read()
    n, hl, rl = struct.unpack("<IHH", b[4:12])
    fields, o = [], 1
    for i in range(32, hl - 1, 32):
        fields.append((b[i:i + 11].split(b"\0")[0].decode(), o, b[i + 16])); o += b[i + 16]
    return [{k: b[hl + r * rl + s:hl + r * rl + s + ln].decode("latin1").strip() for k, s, ln in fields} for r in range(n)]


def read_shp(path):
    b, out, p = open(path, "rb").read(), [], 100
    while p < len(b):
        _, ln = struct.unpack(">ii", b[p:p + 8]); c = b[p + 8:p + 8 + ln * 2]
        nparts, npts = struct.unpack("<ii", c[36:44]); base = 44 + 4 * nparts
        out.append([list(struct.unpack("<dd", c[base + 16 * i:base + 16 * i + 16])) for i in range(npts)])
        p += 8 + ln * 2
    return out


def photo(r):
    F = lambda k: float(r[k])
    q = [F(k) for k in ("Q11", "Q12", "Q13", "Q21", "Q22", "Q23", "Q31", "Q32", "Q33")]
    px, py = F("PRINCIPALX"), F("PRINCIPALY")
    if r["ROTATIONAN"] == "180":  # image stored upside down: same as flipping camera right/up axes
        q = [-v for v in q[:6]] + q[6:]; px, py = -px, -py
    elif r["ROTATIONAN"] not in ("0", ""):
        sys.exit(f"rotation {r['ROTATIONAN']} not supported yet ({r['PROJ']})")
    W, H = int(F("WIDTH")), int(F("HEIGHT")); s = W / F("QW_MM")
    d = r["DATE"]
    return {"id": r["PROJ"].rsplit(".", 1)[0], "date": f"{d[:4]}-{d[4:6]}-{d[6:]}",
            "Qx": F("QXORG") - OFFSET, "Qy": F("QYORG") - OFFSET, "Qz": F("QZORG") - OFFSET, "q": q,
            "fpc": F("FPC"), "scale": s, "x0": W / 2 + px * s, "y0": -H / 2 + py * s, "width": W, "height": H}


def read_dtm(path):
    lines = open(path).read().split("\n")
    h = {l.split()[0].lower(): float(l.split()[1]) for l in lines[:6]}
    rows = [list(map(float, l.split())) for l in lines[6:] if l.strip()]
    cols, nrows, cell = int(h["ncols"]), int(h["nrows"]), h["cellsize"]
    data = [v for j in range(nrows) for v in rows[nrows - 1 - j]]  # ESRI grids run north->south; ours south->north
    return {"x0": h["xllcorner"] + cell / 2, "y0": h["yllcorner"] + cell / 2, "cell": cell, "cols": cols, "rows": nrows,
            "data": data, "noData": h.get("nodata_value", -9999)}


def sees(p, x, y, z):
    q, dx, dy, dz = p["q"], x - p["Qx"], y - p["Qy"], p["Qz"] - z
    Z = q[6] * dx + q[7] * dy + q[8] * dz
    if Z <= 0: return None
    c = p["fpc"] * (q[0] * dx + q[1] * dy + q[2] * dz) / Z * p["scale"] + p["x0"]
    r = -(p["fpc"] * (q[3] * dx + q[4] * dy + q[5] * dz) / Z * p["scale"] + p["y0"])
    return (c, r) if 0 <= c < p["width"] and 0 <= r < p["height"] else None


def main():
    src, name, title = sys.argv[1:4]
    recs, polys = read_dbf(find(src, "oblixoblix.dbf")), read_shp(find(src, "oblixoblix.shp"))
    photos = [photo(r) for r in recs]
    dtm = read_dtm(find(src, "dtm.txt"))
    valid = sorted(v for v in dtm["data"] if v != dtm["noData"])
    ground = valid[len(valid) // 2]

    if "--pick" in sys.argv:
        i = sys.argv.index("--pick"); x, y, n = float(sys.argv[i + 1]), float(sys.argv[i + 2]), int(sys.argv[i + 3])
        by = {}
        for p in photos:
            r = sees(p, x, y, ground)
            if r:
                side = "NESW"[round((math.degrees(math.atan2(p["Qx"] - x, p["Qy"] - y)) % 360) / 90) % 4]
                by.setdefault(side, []).append((math.hypot(r[0] - p["width"] / 2, r[1] - p["height"] / 2), p["id"]))
        for side in "NESW":
            print(side, " ".join(i for _, i in sorted(by.get(side, []))[:n]))
        return

    obl = os.path.join(src, "obliques")
    have = {f[:-4].lower() for f in os.listdir(obl) if f.lower().endswith(".xml")} if os.path.isdir(obl) else None
    out = os.path.join("public", "data", name); os.makedirs(out, exist_ok=True)
    keep, foot = [], []
    for p, poly in zip(photos, polys):
        if have is not None and p["id"].lower() not in have: continue
        if have is not None:  # publish the half-resolution deep-zoom level and below (keeps Pages small)
            levels = os.path.join(obl, p["id"] + "_files")
            top = max(int(d) for d in os.listdir(levels) if d.isdigit())
            dst = os.path.join(out, "obliques", p["id"] + "_files")
            for lv in range(top):
                if os.path.isdir(os.path.join(levels, str(lv))):
                    shutil.copytree(os.path.join(levels, str(lv)), os.path.join(dst, str(lv)), dirs_exist_ok=True)
            shutil.copy(os.path.join(obl, p["id"] + ".xml"), os.path.join(out, "obliques", p["id"] + ".xml"))
            p["maxLevel"] = top - 1
        p["url"] = f"obliques/{p['id']}.xml"
        keep.append(p)
        foot.append({"type": "Feature", "properties": {"id": p["id"]}, "geometry": {"type": "Polygon", "coordinates": [poly]}})

    xs = [v[0] for f in foot for v in f["geometry"]["coordinates"][0]]; ys = [v[1] for f in foot for v in f["geometry"]["coordinates"][0]]
    prj = open(find(src, "oblixoblix.prj")).read(); epsg = "32636" if "36N" in prj else None
    if not epsg: sys.exit("add this projection's EPSG/proj4 to PROJ4")
    w = lambda f, o: json.dump(o, open(os.path.join(out, f), "w"))
    w("photos.json", keep); w("dtm.json", dtm); w("coverage.geojson", {"type": "FeatureCollection", "features": foot})
    w("project.json", {"name": name, "title": title, "epsg": f"EPSG:{epsg}", "proj4": PROJ4[epsg],
                       "extent": [min(xs), min(ys), max(xs), max(ys)], "flyingAzimuth": 0, "groundZ": ground,
                       "photos": "photos.json", "dtm": "dtm.json", "coverage": "coverage.geojson", "layers": [],
                       **({"start": [float(a) for a in sys.argv[sys.argv.index("--start") + 1:][:2]]} if "--start" in sys.argv else {})})
    idx = os.path.join("public", "data", "projects.json"); lst = [p for p in json.load(open(idx, encoding="utf-8")) if p["name"] != name]
    json.dump([{"name": name, "title": title}] + lst, open(idx, "w", encoding="utf-8"), ensure_ascii=False)  # first = opens by default
    print(f"{name}: {len(keep)} photos -> {out}")


if __name__ == "__main__":
    main()
