<p align="center">
  <img src="public/icons/hikr-logo-wide.png" width="300" alt="HikrPlus">
</p>

# HikrPlus

Compare tours on [hikr.org](https://www.hikr.org/) without opening every report. HikrPlus shows duration, ascent, descent, distance, highest point and waypoints directly in tour lists and watchlists. Filter by difficulty, check the drive to each starting point and export your shortlist.

**[Download the latest release](https://github.com/bjspi/HIKRplus/releases/latest)** · [Install or update](#install-or-update) · [Plan a tour](#plan-a-tour) · [Set up driving times](#driving-times-and-fuel-costs) · [Changelog](CHANGELOG.md)

![HIKR search results with tour stats, driving times and the filter panel](screenshots/search-results.jpg)

HikrPlus gives the home page, search and tour reports one consistent, wider layout and hides ad boxes.

![HIKR home page with tour stats in the list of latest reports](screenshots/home-page.jpg)

## Install or update

Download the ZIP for your browser from the release's **Assets** section. Extract it to a folder you can keep. The right folder has `manifest.json` directly inside it.

| Browser | Release file | Installation |
| --- | --- | --- |
| Chrome, Edge, Opera | `hikr-chrome-vX.Y.Z.zip` | Open `chrome://extensions`, `edge://extensions` or `opera://extensions`. Enable **Developer mode**, click **Load unpacked** and select the folder. |
| Firefox | `hikr-firefox-vX.Y.Z.zip` | Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and select `manifest.json`. |

Your browser lists the extension as **HIKR Enhancements**. Reload any open HIKR tabs. Click the extension icon to open **Options**. Firefox removes temporary add-ons on restart. A permanent Firefox installation requires a signed XPI.

**To update**, extract the new release into the same folder. In Chromium browsers, click **Reload** on the extension card. In Firefox, reload the temporary add-on. Refresh your HIKR tabs to pick up the new version.

## Plan a tour

To find a hike within a 90-minute drive of Innsbruck, [set up a travel-time provider](#driving-times-and-fuel-costs) first. Then try this search.

1. Open [HIKR search](https://www.hikr.org/filter.php). Enter `Innsbruck` in the radius search's coordinates field, select a suggestion and set a search radius. Use **Save preset** to reuse the current search.
2. Run the search. Open **Filter** in the floating panel and choose a hiking difficulty range. Expand a tour's waypoints to see where it starts and which peaks it crosses.
3. Enter your departure point in **Start point** and click **Travel times**. Set the driving-time maximum to 90 minutes. To keep only confirmed matches, also hide entries without a driving time.
4. Click **↕ Sortieren** to order the results by ascent, hiking duration or driving time. Click the same criterion again to reverse the order. Use **Map** to compare starting points or **Excel** to save the visible results.

The search center and your departure point are independent. You can search around a mountain village and calculate the drive from home. Save frequently used search centers under **Options → Saved center locations**. HikrPlus also remembers the visible search fields between visits.

<details>
<summary>See the search form and address suggestions</summary>

![Two-column HIKR search form with search presets and saved locations](screenshots/search-form.jpg)

<img src="screenshots/radius-search-address-autocomplete.jpg" width="650" alt="Place suggestions in the radius search field">

</details>

## Browse more tours

### Loading pages as you scroll

Scroll near the end of the home page, a paginated tour or region list, or search results. HikrPlus follows HIKR's next link, keeps your search criteria and skips duplicate reports. You can also click **Load more tours** or **Retry**. Active filters and sorting apply to newly loaded tours.

**Options → Search** controls how many pages HikrPlus fetches before you scroll.

| Page | Default | To load more only when scrolling |
| --- | --- | --- |
| Home | 3 pages total, including the first | Set the home page count to `1` |
| Search results | 10 additional pages | Set additional search pages to `0` |

For HIKR's own pagination, turn off **Options → Features → Load tours while scrolling**.

**Options → Autoload** separately controls which pages fetch individual tour details automatically. Turn it off for a page type to load details on demand with **Tour details**. Sorting and routing can also request details as needed.

### Filters and sorting

- **Difficulty** covers hiking, mountaineering, climbing, skiing, mountain biking, via ferrata, ice climbing and snowshoeing. HikrPlus recognizes German, English, Italian and French grades within each discipline. Excluding a discipline such as skiing also hides mixed tours carrying a ski grade.
- **Missing values** stay visible by default. You can hide tours without a hiking grade, climbing grade or driving time. You can also require geodata.
- **Options → Filters**, also reachable through **⚙ Choose** in the filter menu, controls which filters appear. Enable via ferrata and snowshoeing here if needed. Changing the hiking or climbing slider scale only changes the available steps. Apply the range in the panel to restrict results.
- **Filter dauerhaft anwenden und offen lassen** remembers the current filters and reopens them on subsequent visits.
- **Options → Sortierung** sets the default order for search results. Sorting by date, grade, elevation, ascent, descent, distance or hiking duration can finish while routes are still loading. Automatic sorting by driving time or distance starts route calculations when travel times are enabled.

### Panel and page layout

Drag the panel by its header. Click **–** to collapse it and click the small icon to reopen it. HikrPlus remembers the position and collapsed state. The available buttons depend on the page. For example, sorting and snow research appear on search results.

The home page, search and tour reports share HIKR's visual style. Styles load early to reduce flicker, ad boxes stay hidden, and wider screens fit search fields and long waypoint lists into two columns. Adjust **Wide HIKR layout** and the display language under **Options → Search**. German, English, Italian and French are available. Some controls and export headings remain in German.

<details>
<summary>See a tour with expanded waypoints</summary>

![Tour stats, driving time and an expanded waypoint list](screenshots/inline-tour-details.jpg)

</details>

## Driving times and fuel costs

Open **Options → Providers / Trip calculations** and choose a **Travel-time provider**. For driving times directly in your list without an API key, choose **Valhalla** or **OSRM** and click **Allow access and enable**. Approve access to the selected host in each browser, then reload your HIKR tabs.

| Provider | Where you see the result | Setup |
| --- | --- | --- |
| OpenRouteService (default) | Tour cards and reports | Enter an OpenRouteService API key |
| Google Routes | Tour cards and reports | Enter a Google Cloud key with the Routes API enabled |
| Valhalla | Tour cards and reports | Allow access to `valhalla1.openstreetmap.de` |
| OSRM | Tour cards and reports | Allow access to `routing.openstreetmap.de` |
| [BRouter Web](https://brouter.de/brouter-web/) | New tab, fast car profile | No key required. Click **BRouter ↗** to calculate the route on the website. |

### Calculate a route

Enter a place, address or coordinates such as `47.27, 11.39` in **Start point**. If you leave it empty, HikrPlus uses your browser location or the fallback coordinates under **Options → Cache and location**.

Click **Travel times** to calculate the drive to each tour's first waypoint. HikrPlus needs coordinates for that waypoint. Check that the waypoint is accessible by car before setting out.

Search results, individual reports and waypoint pages with tours offer an automatic calculation switch. When enabled, it replaces the manual button and includes newly loaded tours. Turn it off to stop pending calculations. Other lists offer the manual button.

Calculated routes include links to Google Maps and BRouter Web. Selecting BRouter Web as the provider gives you links only. Filtering and sorting by driving time, fuel estimates and Excel route columns require a provider that returns results inside HikrPlus.

To display **one-way ⇄ round-trip fuel costs**, enter both a fuel price in €/L and consumption in L/100 km in the provider settings, then refresh HIKR.

<details>
<summary>See driving distance and time in a tour report</summary>

![Driving distance, duration and fuel cost in a tour's information table](screenshots/driving-time-on-tour-page.jpg)

</details>

### Using the public routing services

Valhalla and OSRM run on [FOSSGIS servers](https://www.fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen/) intended for occasional use. HikrPlus groups up to 20 uncached destinations sharing a start into one request and limits both services together to one request per second across tabs. Estimates exclude live traffic.

Routing data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) ([ODbL](https://opendatacommons.org/licenses/odbl/)) · [Report a map issue](https://www.openstreetmap.org/fixthemap)

## Maps, photos and exports

**Map**, **Excel** and **❄ Schneelagen** use the visible results across pages you have already loaded. Load more tours and adjust the filters before opening a tool.

### Snow report around a place

Open **❄ Umkreis ↗** in the panel, enter a place, a radius and a period, and HikrPlus lists annotated photos from matching tours by elevation. The report has its own address, so you can reload, bookmark or share it. HikrPlus remembers the last radius and period and lists recent places below the form. The link is also under **Options → Search**.

![Snow report for Engelberg with photos sorted by elevation](screenshots/snow-report.jpg)

### Route builder

Open a waypoint page (`hikr.org/dir/…`) and click **Routen-Builder** in the panel. HikrPlus collects every tour report through that point, including further list pages, and shows their GPX, KML and KMZ tracks together on a full-screen map.

- With more than ten tracks, filter by difficulty first and then click **Load tracks**. Up to ten tracks load automatically.
- Choose swisstopo, OpenStreetMap or, with a Mapy.com key, Mapy Outdoor as the base map. The slider below it fades the map so that tracks stand out. HikrPlus remembers both choices.
- Hover over a report or a line to highlight the track. Click a line for details and the original file.
- Use the checkboxes, **Hide all** and the bin to choose which tracks appear. Deleted tracks can be restored.
- To combine several waypoints, open the route builder on another waypoint page and choose **Add**. You can also start over there or just open what you have.
- Everything is saved automatically, and the builder stays open when you reload the page (`#builder` in the address), with the same map view, tool and undo steps. The panel button opens the route builder from any HIKR page and shows how many waypoints it holds. **Delete all** empties it.
- Click **Build a route** to combine sections of different tracks. Tracks on the same path are merged into one line, drawn thicker where several reports share it. Each section uses the most detailed recording. Roughly recorded parts are dashed and only used when there is no better path. The **Merge nearby tracks** slider sets how close together tracks must be.
- Four tools build the route:
  - **Pencil:** hold the mouse button and roughly follow a path. The line snaps to it, and the next stroke continues it from any open end. A stroke elsewhere becomes a separate piece. To reroute, start on the route, follow the other path and end on the route again. You may pause in between: until the detour is complete, the route stays as it was. You can also turn an open detour into a side trip there and back, or end the route there. A click extends the route to that place. Drag beside the paths or hold the space bar to move the map. **Esc** cancels a stroke.
  - **Eraser:** drag over the piece to remove, or hold **Alt** with the pencil. At an end the route gets shorter and a side trip disappears. In the middle a gap stays. Connect it with the pencil, close it with **Take another path** or **Close gaps**, or leave it open.
  - **Section:** click to add the whole piece up to the next junction.
  - **Points:** click a path to extend the route, drag a stop to move it, click it to remove it, or use **Shift + click** to insert one in between.
- **Shortest walk:** the route covers everything you draw on the shortest walk. Arrows show its direction, and a note tells how much is walked more than once. **Avoid repeated paths** appears when a shorter order exists, for example with another end.
- **Round trip** returns to the start, on a different path if possible. Dotted parts are straight lines without a track; their total length is shown as a warning.
- **Save GPX** downloads the finished route as one track, with a separate segment for each piece. Its description lists which report each section comes from. It follows the tracks that are currently shown, so hiding one can change it. Check every route yourself before you go: recorded tracks can be inaccurate or outdated.
- **GPX with reports** saves every section as its own track with links to all reports that lead along it, plus their full texts. Use it for analysis, for example with an AI, and **Save GPX** for GPS devices. The texts belong to their authors, so ask before you publish them.
- **Open in gpx.studio** and **Open tracks in gpx.studio** hand over the route or all visible tracks to the free online editor [gpx.studio](https://gpx.studio) for further editing. Each report arrives as its own file. The browser asks for access to gpx.studio the first time. Without access, HikrPlus saves one GPX file that you can drag onto the page. In Firefox, first allow gpx.studio on the **Permissions** tab of the add-on.
- **Export project** saves the whole view as a JSON file: waypoints, reports with their full text, tracks, your route, filter, map choice and what is hidden. Someone else can open it with **Import project** in their route builder. API keys are not included.
- Loaded tracks stay in the local database. **Clear cache** in the options removes them.

### Maps and waypoints

Click **Map** to see tour starting points with coordinates. Click a marker for details. The map uses OpenStreetMap by default. To use Mapy outdoor tiles, verify your Mapy.com key in the provider settings. The screenshot shows Mapy tiles.

<details>
<summary>See starting points on the map</summary>

![Starting points of eight tours around Innsbruck on a map](screenshots/start-point-map.jpg)

</details>

Use the **↗** beside a waypoint to open it in your preferred map. Under **Options → Tour details**, choose nakarte.me, ppete, Google Maps, OpenStreetMap, OpenTopoMap, Mapy.cz, swisstopo, BergFex or a custom URL with `{lat}`, `{lng}` and `{zoom}`.

Coordinates in the page text, including Swiss **CH X / CH Y** values, get a link icon that opens Google Maps in a new tab.

<img src="screenshots/coordinate-links.jpg" width="420" alt="Link icons beside WGS84 and Swiss coordinates">

<details>
<summary>See external map links beside waypoints</summary>

![Arrows beside waypoints open an external map](screenshots/waypoint-external-map-links.jpg)

</details>

### Previews and galleries

Hover over a tour, waypoint or user link for a preview. Adjust the delay under **Options → Tour details**. Click a tour photo to open the lightbox. Use **←** and **→** to browse, **Esc** to close or **Ctrl + click** to open HIKR's classic photo view.

<details>
<summary>See a tour preview</summary>

![Large tour preview with difficulty grades and waypoints](screenshots/hover-tour-preview.jpg)

</details>

### Snow research

Search for recent reports in the area, then click **❄ Schneelagen**. HikrPlus groups photos by the peaks that contributors marked and sorts the peaks by elevation. Open a thumbnail to inspect the annotations and judge the snow cover yourself. Check the report date and local conditions before relying on a photo.

By default, each photo appears under its highest annotated peak. To list it under every marked peak, uncheck **Nur höchsten Gipfel pro Bild anzeigen** under **Options → Search**. The lightbox shows all annotations either way. The **JSON** button is for exporting peak names, elevations, photo URLs and source reports.

### Excel shortlist

Click **Excel** to download `HIKR_TOUREN.xlsx`. Each row includes the title, report URL, tour date, difficulty grades, duration, ascent, highest point, route length and start waypoint with coordinates, where available. To include driving distance and time, let route calculations finish before exporting.

## Data and privacy

| Feature | What happens to your data |
| --- | --- |
| Tour details and photos | HikrPlus requests pages from HIKR using your current browser session. |
| Place suggestions and address lookup | HikrPlus sends place names and address queries to Photon as you type. |
| Driving times | The selected service receives start and destination coordinates when routes are calculated, including automatic requests. FOSSGIS requests omit cookies and API keys. |
| Maps and links | The tile provider receives requests for the area you view. Opening an external map or route link shares the selected coordinates with that site. |
| Preferences | Options, API keys, saved locations and named search presets use browser extension sync storage. Your browser may sync them between devices. The last search form, route start and panel position use local storage on HIKR. |

Under **Options → Cache and location**, clear just the routes or clear the local database of tours, waypoints and routes. Routes are cached for seven days by default. Nearby starts can reuse a route within the configured location grid (default 2 km). Address lookups and photo annotations are cached separately for 30 days, suggestions for seven days.

## Development

Use a supported Node.js LTS release with npm. From a fresh clone, run these commands at the repository root.

```sh
npm ci
npm test
npm run build:firefox:ci
```

The last command checks TypeScript and builds both `dist/` for Chromium and `dist-firefox/` for Firefox. Use `npm run build:ci` for Chromium alone or `npm run typecheck` to check types without building. The Windows builds (`npm run build` and `npm run build:firefox`) also regenerate the icons using PowerShell.

[Load the build folder](#install-or-update) for your browser. After rebuilding, reload the extension and refresh your HIKR tabs.

## License

MIT
