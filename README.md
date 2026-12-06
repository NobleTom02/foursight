# Oblivision (modern)

One ground point, seen from every side. Click the map (or search an address / parcel / `x, y`) and the app shows every aerial
oblique photo that sees that point, grouped by the side it looks from (N/E/S/W, optionally 8 directions) plus nadir.
Measure distance, height, area and perimeter *on* the photos; draw notes; export; share a link.

    npm install
    npm run demo     # (re)generate the synthetic demo project in public/data/demo
    npm run dev      # http://localhost:5173
    npm test         # camera model, terrain, photo selection, measure maths
    npm run build    # static site in dist/ — host anywhere

## Your own data
`public/data/projects.json` lists projects; each lives in `public/data/<name>/`:

| file | content |
|---|---|
| `project.json` | `name,title,epsg,proj4?,extent[xmin,ymin,xmax,ymax],flyingAzimuth,photos,dtm?,search?,coverage?,groundZ?,layers[],orthos[]` |
| photos (`photos.json`) | array of `{id,date,url,Qx,Qy,Qz,q[9],fpc,scale,x0,y0,width,height,k1?,k2?,k3?}` — the old `Qxorg…, q11…q33, QScale, QPicX0/Y0, radialK1..3` fields; `url` is relative to the project folder |
| terrain (`dtm.json`) | `{x0,y0,cell,cols,rows,data[],noData?}` row-major from the south-west corner |
| layers | GeoJSON in the project CRS; styled by the `layers[]` entries |
| `search.json` | `{addresses:[{label,x,y}], parcels:[{label,x,y}]}` |

`epsg:"LOCAL"` means a plain metric grid with no basemap; any other code needs a `proj4` definition (e.g. ITM `EPSG:2039`).
Orthos can be `xyz` tiles or Cloud-Optimized GeoTIFF.

## Not carried over from the old app
Login/roles, license and IP checks, server-side shapefile export (GeoJSON/CSV instead), usage logging, Google Street View,
user-uploaded shapefiles, photo rotation flags (90/180/270), and per-layer SQL filters/symbology editors.
These all depended on the SQL Server back end.
