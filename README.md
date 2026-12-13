# Underground Map of Your Town

Type any UK town, village or city and get a print-ready schematic "tube map" of its landmarks, villages, parks and railway stations.

Everything runs in the visitor's browser. There is no server, no database and no API key, so it hosts free on Cloudflare Pages.

## How it works

1. **Find the place**: OpenStreetMap Nominatim turns the name into a point and suggests an area size (village 2.2 km, town 4 km, city 7 km).
2. **Collect landmarks**: the Overpass API returns named railway stations, villages and suburbs, castles, manors, museums, theatres, parks, commons, woods, stadiums, shopping centres, notable churches and pubs, plus rivers and canals.
3. **Pick the stops**: each landmark gets a score (railway stations highest, Wikidata-linked places get a bonus), then the best are chosen with a minimum spacing and caps per category so the map isn't all parks.
4. **Lay out the network** (`js/map.js`):
   - the main station near the centre (or "Town Centre") becomes the hub;
   - stops are grouped into 8 compass sectors, and opposite sectors make one line through the hub (N/S Northern, E/W Central, NE/SW Piccadilly, NW/SE Metropolitan), plus an optional Circle line;
   - distances are bent so the centre is inflated and the outskirts compressed, then snapped to a 24 px grid;
   - every connection is routed using only horizontal, vertical and 45 degree legs, with rounded bends;
   - labels try 8 positions (single line and wrapped) and take the one that hits the fewest lines, stations and other labels.
5. **Export**: SVG (font embedded), PNG at A4 or A3 300 dpi, or print.

Visitors can untick or rename stops, rename lines and change their colours. Every map has a shareable link like `/?town=Marlow&n=24`.

## Files

```
index.html        page
style.css         styles (includes print layout)
js/app.js         UI, editing, exports
js/data.js        OpenStreetMap fetching and stop selection
js/map.js         schematic layout and SVG drawing
fonts/            Hammersmith One (SIL Open Font License), a free Johnston-style face
favicon.svg
_headers          Cloudflare caching rules
```

## Deploy on Cloudflare Pages

1. Create a new GitHub repository (for example `underground-map`) and upload all these files to it, keeping the folders.
2. In Cloudflare: **Workers & Pages > Create > Pages > Connect to Git**, pick the repository.
3. Build settings: Framework preset **None**, build command **empty**, build output directory **/**.
4. Deploy. The site appears at `https://underground-map.pages.dev` (or whatever the project is called). Add a custom domain under the project's **Custom domains** tab if you want one.

Every push to the main branch redeploys automatically.

## Run locally

```
python3 -m http.server 8000
```
then open http://localhost:8000. (Opening `index.html` directly from disk won't work because browsers block ES modules on `file://`.)

## Fair use of the free services

- Nominatim allows about one search per second per site and asks for attribution. Results are cached in the visitor's browser for a week, so repeat visits don't hit it again.
- Overpass is a shared volunteer service. The app tries three public mirrors in turn. If the site becomes popular, consider a small Cloudflare Worker that caches responses.
- The map and site footer credit "© OpenStreetMap contributors" as the licence requires. Keep that.

## Trademark note

The roundel and the word "Underground" are Transport for London trademarks and TfL does enforce them, especially on things that are sold. The site says it isn't affiliated with TfL, and visitors can switch the roundel off. If you ever sell prints, get advice first or drop the roundel and use a different name.
