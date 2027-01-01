# Changelog

## v0.2.34 (2027-01-01)

### Fixed

- **Take another path** no longer skips a numbered stop, such as a summit, when you erase the route right before or behind it. The new path still leads there.
- The route builder names the disciplines, such as **Hiking** and **Climbing**, in your display language.

[Full changelog on GitHub](https://github.com/bjspi/HIKRplus/compare/v0.2.33...v0.2.34)

## v0.2.33 (2027-01-01)

- **Shortest walk:** After every pencil stroke and every use of the eraser, the route takes the shortest walk over everything drawn. Before, the order of the strokes could make it walk some paths twice without showing it.
- What hangs together on the map is one piece now, also after erasing. Only real gaps count as gaps.
- Arrows show the direction of the route. Below the distance you see how much of it is walked more than once. **Avoid repeated paths** fixes earlier routes.

[Full changelog on GitHub](https://github.com/bjspi/HIKRplus/compare/v0.2.32...v0.2.33)

## v0.2.32 (2027-01-01)

- The map of the route builder zooms in half steps, with the mouse wheel as well as with the buttons.

[Full changelog on GitHub](https://github.com/bjspi/HIKRplus/compare/v0.2.31...v0.2.32)

## v0.2.31 (2027-01-01)

### New

- Trace from one side of a gap to the other, even from junction to junction, to connect both pieces. **Close gaps** shows the new path and the extra distance before you click.
- The instructions fold away after your first stroke, and the download buttons are easier to tell apart. The list of keys is part of the instructions.
- A notice next to the downloads tells when the route has several pieces or an unfinished detour.
- Straight lines without a track are dotted, so they no longer look like a rough recording.

### Fixed

- Erasing the approach of a loop no longer removes the loop. On a round trip, the way back stays where it is. The red preview shows everything that will disappear.
- Closed loops are followed all the way round instead of there and back.
- Detours and gaps are no longer lost when you draw elsewhere, turn the route round or undo in the middle of a stroke.
- After a reload, the route can only be downloaded once all its tracks are loaded.
- Drawing and erasing stay fast with many tracks and long routes.
- gpx.studio counts as opened only when all files have arrived.
- The space bar no longer gets stuck after switching windows.

[Full changelog on GitHub](https://github.com/bjspi/HIKRplus/compare/v0.2.30...v0.2.31)

## v0.2.30 (2027-01-01)

- **Open routes:** A route may now consist of several pieces. Erasing in the middle leaves a gap instead of switching to another path at once. **Take another path** closes it with one click if you want.
- The pencil goes on from every open end and connects two pieces. A stroke elsewhere becomes a piece of its own.
- GPX files contain one segment per piece.

[Full changelog on GitHub](https://github.com/bjspi/HIKRplus/compare/v0.2.29...v0.2.30)

## v0.2.29 (2027-01-01)

- **There and back:** An open detour can become a side trip. The route goes to its end, returns the same way and continues as before.
- **Save GPX** now notes which tour report each section of the route comes from, with distance, difficulty and link.
- **GPX with tour reports** saves every section as its own track, linked to all reports that lead along it, together with their full texts. It is meant for analysis, for example with an AI.

[Full changelog on GitHub](https://github.com/bjspi/HIKRplus/compare/v0.2.28...v0.2.29)

## v0.2.28 (2027-01-01)

### New

- **Eraser:** Drag over a piece of the route to remove it. At an end the route gets shorter, a side trip disappears, and in the middle the route takes the next best path. Everything else stays. Holding **Alt** turns the pencil into the eraser.
- The builder continues where you left off after a reload: route building stays on, with the same map view, unfinished detour and undo steps.

### Fixed

- The pencil no longer drops the rest of the route when a detour is drawn in several strokes. The detour stays open and the route complete until you reach the route again.
- On a round trip, a detour replaces the shorter side and keeps the rest.

[Full changelog on GitHub](https://github.com/bjspi/HIKRplus/compare/v0.2.27...v0.2.28)

## v0.2.27 (2027-01-01)

- **Open in gpx.studio:** Send your finished route, or all visible tracks, to the free online editor [gpx.studio](https://gpx.studio) with one click. The first time, the browser asks for access to that site. If the handover fails, HikrPlus saves one GPX file with everything instead, which you can drag onto the page.

[Full changelog on GitHub](https://github.com/bjspi/HIKRplus/compare/v0.2.26...v0.2.27)

## v0.2.26 (2027-01-01)

### New

- **Pencil:** Hold the mouse button and roughly follow a path. The line snaps to the tracks, and the next stroke continues it. A stroke that starts and ends on the route moves the part in between. Dragging beside the paths, or with the space bar held, moves the map.
- **Section:** One click adds the whole piece up to the next junction.
- **Points** works as before, for fine adjustments. The builder remembers which of the three tools you used last.

### Fixed

- Merged tracks stay connected where paths meet at a narrow angle. Before, a side path could end a few metres short of the junction, mostly with a high **Merge nearby tracks** value.

[Full changelog on GitHub](https://github.com/bjspi/HIKRplus/compare/v0.2.25...v0.2.26)

## v0.2.25 (2027-01-01)

- The route builder stays open when you reload the page. While it is open, the address ends with `#builder`, which also works as a bookmark.

[Full changelog on GitHub](https://github.com/bjspi/HIKRplus/compare/v0.2.24...v0.2.25)

## v0.2.24 (2027-01-01)

### New

- Where several tracks share a path, the route builder now uses the most detailed recording, section by section. Tracks with only a few points are marked in the list, drawn dashed and avoided when a better path exists.
- Gaps without a track and roughly recorded parts are shown as a warning below the route length. A note appears when hiding a track changes the route.
- Length, climb and **Save GPX** stay visible after you finish building. Routes can also be built with the keyboard: arrow keys move the map, **Enter** sets a stop, **Ctrl + Z** undoes.
- Clearer texts, larger icons, and a second confirmation before anything is deleted.

### Fixed

- Short connecting tracks no longer disappear when tracks are merged, switchbacks are no longer cut short, and every crossing is found. Steps between two tracks count towards the length.
- Reversing a round trip keeps its start, and new stops go into the part of the route you clicked.
- Closing the builder while tracks are loading no longer forgets the remaining ones. Two open tabs no longer overwrite each other. Error pages no longer clear your selection.
- Large collections with many crossings are merged several times faster.

[Full changelog on GitHub](https://github.com/bjspi/HIKRplus/compare/v0.2.23...v0.2.24)

## v0.2.23 (2027-01-01)

### New

- **Build a route:** Combine sections of different GPS tracks into your own route. Click the paths you want; the route follows the tracks and shows its length, climb and the reports it comes from. Stops can be moved, removed or inserted, and a round trip looks for a different way back.
- Tracks that run along the same path are merged into one. A slider sets how close together they must be.
- Save the finished route as a GPX file. It links to the reports used.
- The JSON export also contains the route, the full text of every report with a loaded track, and which reports describe each part of the route.

[Full changelog on GitHub](https://github.com/bjspi/HIKRplus/compare/v0.2.22...v0.2.23)

## v0.2.22 (2027-01-01)

- The route builder saves every change automatically and opens from any HIKR page with the panel.
- On a new waypoint page it asks whether to add the waypoint, start over or just open the saved content.

[Full changelog on GitHub](https://github.com/bjspi/HIKRplus/compare/v0.2.21...v0.2.22)

## v0.2.21 (2027-01-01)

- Export the route builder as a JSON file and pass it on. **Import** opens the same waypoints, tracks, filter and selection in another browser. API keys are never part of the file.

[Full changelog on GitHub](https://github.com/bjspi/HIKRplus/compare/v0.2.18...v0.2.21)

## v0.2.20 (2027-01-01)

Released together with v0.2.21.

- Combine several waypoints in the route builder by opening it on another waypoint page. **Delete all** empties the collection.
- Delete single tracks from the list, restore them, or show and hide all tracks at once.
- The base map and its opacity are now at the top of the sidebar.

## v0.2.19 (2027-01-01)

Released together with v0.2.21.

- The route builder has a slider that fades the base map so that tracks stand out. The setting is remembered.

## v0.2.18 (2027-01-01)

### New

- **Route builder:** Open a waypoint page and click **Routen-Builder** in the panel to see the GPS tracks of all tour reports through that point on one full-screen map. Filter the reports by difficulty, highlight single tracks and switch between swisstopo, OpenStreetMap and, with a Mapy.com key, Mapy Outdoor. GPX, KML and KMZ files are supported.
- Loaded tracks are kept in the local database, so they open faster next time.

### Fixes

- Tour details show the GPX, KML and KMZ links of a report again. Saved tour details are loaded once more for this.

Tracks come from `f.hikr.org`. Your browser may ask you to approve access to this host.

[Full changelog on GitHub](https://github.com/bjspi/HIKRplus/compare/v0.2.17...v0.2.18)

## v0.2.17 (2026-12-22)

- The snow report remembers the last radius and period.
- Up to eight recently used places appear below the snow report form. Click one to start a report there, or clear the list. The list stays on your device.

[Full changelog on GitHub](https://github.com/bjspi/HIKRplus/compare/v0.2.15...v0.2.17)

## v0.2.16 (2026-12-22)

### New

- **Snow report by place:** Open **❄ Umkreis ↗** in the panel, enter a place, radius and period, and get annotated tour photos sorted by elevation on their own page. The address keeps your search, so you can reload or bookmark it.
- Coordinates on HIKR pages, including Swiss grid coordinates, link to Google Maps in a new tab.
- **⚙ Choose** in the filter menu opens the options where you select which filters appear.
- A message with a reset button appears when the current filter hides every loaded tour.
- Ad boxes on HIKR pages are hidden.

### Improvements

- Tours hidden by the filter are no longer fetched until you relax the filter.
- The hover preview is larger and no longer blurs the page behind it.
- Tours with the same starting point share a marker on the start-point map.

### Fixes

- OpenRouteService uses its new address, `api.heigit.org`, because the old one was shut down. Your browser may ask you to approve access to this host. Existing API keys keep working.
- Route calculations respect the OpenRouteService limit per minute and wait before retrying. Routing errors appear in the panel.
- The minimap warning no longer appears on pages without a map.
- Fixed coordinates with western or southern directions. Clear the cache in the options if a previously loaded waypoint is still in the wrong place.
- Fixed loading more tours when a page contains only known reports, opening gallery photos in a new tab, duplicate Excel exports and the snow report's JSON export.
- Invalid values in the options no longer overwrite the saved fallback start.

## v0.2.15 (2026-12-14)

### Browsing and search

- Scroll near the end of the home page, tour lists, regional listings or search results to load the next page. HikrPlus follows HIKR's next link, keeps your search parameters and skips duplicate reports.
- Keep using the existing home and search preload settings. A button lets you load another page manually or retry after a failed request.
- Filters, sorting, inline details and automatic driving times now include newly loaded tours. Author rows stay with their reports when the list changes order.
- Search presets now restore both ends of elevation, day, duration and date ranges.

### Driving times and privacy

- Valhalla and OSRM are available through FOSSGIS without an API key. OpenRouteService remains the default and Google Routes is still available.
- To enable either new service, select it under **Options → Provider**, click **Allow access and enable**, approve the selected host in each browser and reload your HIKR tabs. Route calculations, including automatic list updates, send start and destination coordinates to that service. Address lookup uses Photon.
- For occasional use, HikrPlus groups up to 20 uncached destinations with the same start into a single request. Both services share a limit of one request per second across tabs and respect server retry delays. Estimates exclude live traffic.
- Open **BRouter Web** with the same start, destination and fast car profile from a route, or select it as a links-only option. BRouter calculates the route in the tab you open. It does not populate driving times in lists.
- Changing the start or disabling automatic routing cancels pending work and prevents late results from replacing current routes. Starting a new calculation works again after cancellation.
- Postal codes are no longer mistaken for coordinates. An unresolved address no longer silently routes from a different start. Route caching consistently uses the configured location radius.
- The background worker handles OpenRouteService and Google Routes API credentials. FOSSGIS requests omit cookies and API keys.

Routing data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) ([ODbL](https://opendatacommons.org/licenses/odbl/)). [FOSSGIS usage terms](https://www.fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen/) · [Report a map issue](https://www.openstreetmap.org/fixthemap)

### Page layout

- Tour reports and search pages now share the home page's background, header and navigation. The search form and long waypoint lists use two columns when space permits.
- Styles load at document start. HikrPlus remembers layout preferences and reserves space for search controls, tour details and navigation to reduce flicker and layout shifts.
- Improved table readability, keyboard focus, contrast and footer alignment. The floating panel leaves more room for tour navigation.

### Data, exports and settings

- HIKR page requests use the current tab's session and language, avoiding access errors when loading tours and waypoints.
- Improved recognition of French and Italian tour fields, localized dates, photo links and GPX downloads. The Geo Tags navigation link no longer triggers a missing waypoint request.
- Excel exports, the start-point map and snow research use visible tours across loaded pages. Exports match calculated driving times and distances to the correct start points. Using these tools preserves expanded details and waypoints.
- Settings updates from different tabs are saved in sequence. Save failures are reported, and explicitly selecting Google Maps now survives a reload.

### Performance and maintenance

- Tour details use an index of report links to avoid scanning the whole list for each result. The extension batches display updates per frame and shares concurrent requests for the same data.
- Sorting by fields unrelated to driving times no longer waits for routing to finish.
- Separated routing, geocoding, filtering and page rendering. Removed the unused popup and duplicate helpers, enabled TypeScript checks for unused code and focused tests on browsing, routing and export workflows.
- Chrome and Firefox builds preserve existing local backup exclusion markers.

[Full changelog on GitHub](https://github.com/bjspi/HIKRplus/compare/v0.2.14...v0.2.15)
