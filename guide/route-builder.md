# Route builder

Someone climbed the ridge. Someone else took the quiet path through the valley. A third report knows the shortcut between the two. The route builder puts all their GPS tracks on one map and lets you draw **your own tour** from the best parts of each.

![A loop over Säntis, drawn from six tour reports](../screenshots/route-builder.jpg)

**In one minute:** open a waypoint on hikr.org → click **Route builder** → click **Build a route** → trace the paths you like → **Save GPX**.

![Tracing a route with the pencil, then erasing a part of it](../screenshots/route-builder-demo.gif)

- [Collect the tracks](#collect-the-tracks)
- [Draw your route](#draw-your-route)
- [Change your mind](#change-your-mind)
- [Read the result](#read-the-result)
- [Take it with you](#take-it-with-you)
- [Keep and share your work](#keep-and-share-your-work)
- [Keys](#keys)
- [How it works inside](#how-it-works-inside)
- [Good to know](#good-to-know)

The names of the buttons follow your display language. In German, the panel button is called **Routen-Builder**.

## Collect the tracks

Open the page of a peak, pass or hut (`hikr.org/dir/…`) and click **Route builder** in the HikrPlus panel. HikrPlus reads every tour report through that point, including all further list pages, and loads their GPX, KML and KMZ files.

![Six tracks around Säntis with the details of one report](../screenshots/route-builder-tracks.jpg)

- **Up to ten tracks** load by themselves. With more, choose the difficulty first and then click **Load tracks**.
- **Filter by difficulty** at any time. Reports without a grade stay visible.
- **Point at** a line or a report to highlight it. **Click** a line for the grade, date, author and original file.
- **Hide or delete** single tracks, or hide all at once. Deleted tracks can be restored.
- **Base map:** swisstopo, OpenStreetMap or, with your own Mapy.com key, Mapy Outdoor. The **Opacity** slider fades the map so that the tracks stand out.
- **Several waypoints:** open the next peak or pass on HIKR, click **Route builder** there and choose **Add**. This way a traverse can use the reports of every summit along it.

## Draw your route

Click **Build a route**. Tracks that run along the same path become one line, thicker where several reports share it. Then pick one of four tools.

| Tool | What it does |
| --- | --- |
| **Pencil** | Hold the mouse button and roughly follow a path. The line snaps to it. |
| **Eraser** | Drag over a part of the route to remove it. |
| **Section** | One click adds the whole piece up to the next junction. |
| **Points** | Set, move, insert and remove single stops for fine adjustments. |

### Pencil

You don't have to be precise. HikrPlus works out which path you mean, even with shaky hands or where paths cross.

![The pencil follows the path to the Mesmer hut](../screenshots/route-builder-pencil.jpg)

- **Go on** from any open end with the next stroke.
- **Click** on a path to extend the route to that place.
- **Draw somewhere else** to start a separate piece and connect it later.
- **Move the map** by dragging beside the paths, or anywhere with the space bar held.

### Section

Point at a path to see what a click would add. Gaps between two sections are filled along the tracks.

![The blue path north of Säntis is highlighted as the next section](../screenshots/route-builder-section.jpg)

## Change your mind

**Take the other path.** Start on your route, trace the alternative and end on the route again. Only the part in between moves. You may lift the pencil on the way: until you are back on the route, it stays as it was.

**Add a side trip.** Draw from the route to the viewpoint and choose **There and back, then on**. Or end the tour there with **End route here**.

**Erase.** Use the eraser, or hold **Alt** with the pencil. What turns red disappears. At an end the route gets shorter. In the middle a gap stays, because you may not want it closed.

![Left: the part to be erased is red. Right: the gap that stays](../screenshots/route-builder-eraser.jpg)

To close a gap, draw across it, or use the button that appears: **Take another path** or **Close gaps**. Point at the button first to see the new path. The label shows how much longer or shorter the route gets.

**Undo** takes back every step, even after you reload the page.

## Read the result

- **Distance, ascent and descent** update with every stroke. Climb appears if the tracks contain elevation.
- **Arrows** show the direction. Where you walk both ways, they point both ways, and a note tells how much of the distance that is.
- **Shortest walk:** the order of your strokes doesn't matter. The route covers everything you drew without needless repeats. **Avoid repeated paths** appears if another order or another end saves distance.
- **Round trip** leads back to the start, on a different path if possible.
- **The list of sections** names the report behind each part, with its grade. The grade applies to the whole report, so a single section can be easier or harder.
- **Warnings** point out straight lines without a track (dotted) and roughly recorded parts (dashed).

## Take it with you

| Button | You get | Best for |
| --- | --- | --- |
| **Save GPX** | One track, with a segment for each separate piece. The description lists the source of each section. | GPS devices and hiking apps |
| **GPX with reports** | Every section as its own track, linked to all reports along it, plus their full texts | Research, for example with an AI |
| **Open in gpx.studio** | The route in the free online editor [gpx.studio](https://gpx.studio) | Further editing |
| **Open tracks in gpx.studio** | All visible tracks, one file for each report | Comparing and editing originals |

The first time, your browser asks for access to gpx.studio. Without access, HikrPlus saves one GPX file that you can drag onto the page. In Firefox, first allow gpx.studio on the **Permissions** tab of the add-on.

The report texts belong to their authors. Ask them before you publish anything from **GPX with reports**.

## Keep and share your work

Everything is saved in your browser as you go: waypoints, route, map view, tool and undo steps. Close the tab and go on tomorrow. The panel button opens the builder from any HIKR page, and an address ending in `#builder` works as a bookmark.

**Export project** saves it all as one JSON file, including tracks, report texts, filter and your route. A friend with HikrPlus opens it with **Import project** and sees the same map. API keys are never part of the file.

## Keys

| Key | Action |
| --- | --- |
| **Alt + drag** | Erase with the pencil |
| **Space + drag** | Move the map |
| **Shift + click** | Insert a stop in between (Points) |
| **Arrow keys** | Move the map below the cross in the middle |
| **Enter** | Draw, erase or add at the cross |
| **Ctrl + Z** | Undo |
| **Esc** | Cancel the current stroke |

The map zooms in half steps, with the mouse wheel and with **+** and **−**.

## How it works inside

1. **One network from many tracks.** No two GPS devices record the same line. HikrPlus finds where tracks run along the same path, keeps the most detailed recording of each section and links the tracks where they meet. **Merge nearby tracks** sets how close together they must be. Lower it if parallel paths become one, raise it if the same path appears twice.
2. **From scribble to path.** Each point of your stroke has several possible places on nearby paths. HikrPlus picks the sequence that fits your whole stroke best, so merely touching a crossing path doesn't matter.
3. **The shortest walk over everything.** Paths only have to be repeated between places where an odd number of them meet. HikrPlus pairs these places so that the repeated distance is as short as possible. This is known as the [route inspection problem](https://en.wikipedia.org/wiki/Chinese_postman_problem).

All of this runs in your browser. Map tiles come from the map provider you choose, and your route only leaves your computer if you export it or send it to gpx.studio.

## Good to know

- **Check every route before you go.** Recorded tracks can be wrong or outdated, and a line on the map says nothing about snow, rockfall or closed paths.
- The route follows the tracks that are visible. If you hide one, the route may change. HikrPlus tells you when that happens.
- Loaded tracks stay in the local database, so they open faster next time. **Clear cache** in the options removes them.
- The browser limits how much can be saved. If the storage is full, HikrPlus asks you to export the project.

---

*The pictures show made-up sample tours along real paths. Maps: © [swisstopo](https://www.swisstopo.admin.ch/). Paths: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).*

[← Back to the README](../README.md)
