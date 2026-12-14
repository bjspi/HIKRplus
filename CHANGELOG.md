# Changelog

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
