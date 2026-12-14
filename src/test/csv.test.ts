import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { toursToExcel } from "../shared/excel";
import { TOUR_CACHE_VERSION } from "../shared/types";

describe("excel export", () => {
  it("exports tour and waypoint data as a real .xlsx workbook", () => {
    const bytes = toursToExcel({
      tours: [
        {
          id: "1",
          url: "https://www.hikr.org/tour/post1.html",
          title: "Tour",
          dateOfHike: "2024-07-18",
          hikingGrade: "T4",
          mountaineeringGrade: "WS+",
          climbingGrade: "II",
          skiGrade: "ZS",
          mountainbikeGrade: "WS",
          viaFerrataGrade: "K2+",
          iceClimbingGrade: "WI3",
          snowshoeGrade: "WT2",
          tourDuration: "5:00",
          waypointUrls: ["https://www.hikr.org/dir/Start_1"],
          waypoints: [],
          geodataLinks: [],
          startWaypointUrl: "https://www.hikr.org/dir/Start_1",
          cacheVersion: TOUR_CACHE_VERSION,
          parsedAt: 1,
          missingFields: []
        }
      ],
      routes: [
        { id: "route:ors:driving-car:cell:47,10", provider: "ors", mode: "driving-car",
          start: { lat: 48, lng: 11 }, startCell: "cell", target: { lat: 47.1, lng: 10.2 },
          fetchedAt: 1, expiresAt: 2, distanceMeters: 9000, durationSeconds: 900,
          distanceText: "9 km", durationText: "15min" }
      ],
      waypoints: [
        {
          id: "1",
          url: "https://www.hikr.org/dir/Alias_1",
          name: "Start",
          coordinates: { lat: 47.1, lng: 10.2 },
          parsedAt: 1,
          missingFields: []
        }
      ]
    });

    // Real .xlsx files are ZIP archives — they start with the "PK" signature.
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes[0]).toBe(0x50); // P
    expect(bytes[1]).toBe(0x4b); // K

    // Parse it back and verify the actual cell content.
    const wb = XLSX.read(bytes, { type: "array" });
    expect(wb.SheetNames).toContain("HIKR Touren");
    const sheet = wb.Sheets["HIKR Touren"];
    const rows = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false });

    const headers = rows[0];
    expect(headers).toContain("Titel");
    expect(headers).toContain("Latitude");
    expect(headers).toContain("Longitude");

    const dataRow = rows[1];
    expect(dataRow).toContain("Tour");
    expect(dataRow).toContain("2024-07-18");
    expect(dataRow.join(",")).toContain("47.1");
    expect(dataRow.join(",")).toContain("10.2");
    expect(dataRow).toContain("Start");
    expect(dataRow[headers.indexOf("Fahrtstrecke")]).toBe("9 km");
    expect(dataRow[headers.indexOf("Fahrtdauer")]).toBe("15min");
    for (const [label, value] of [["Hochtouren", "WS+"], ["Klettern", "II"], ["Ski", "ZS"], ["Mountainbike", "WS"], ["Klettersteig", "K2+"], ["Eisklettern", "WI3"], ["Schneeschuh", "WT2"]]) {
      expect(dataRow[headers.indexOf(label)]).toBe(value);
    }
  });
});
