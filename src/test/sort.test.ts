import { describe, expect, it } from "vitest";
import {
  buildSortGridHtml,
  isDriveKey,
  parseDurationMinutes,
  parseHikeDate,
  parseKm,
  parseMeters
} from "../shared/sort";

describe("sort value parsing", () => {
  it("parses ascent/descent metres", () => {
    expect(parseMeters("473 m")).toBe(473);
    expect(parseMeters("2981 m")).toBe(2981);
    expect(parseMeters("1'200 m")).toBe(1200);
    expect(parseMeters("1.200 m")).toBe(1200);
    expect(parseMeters("12.5 m")).toBe(12.5);
    expect(parseMeters(undefined)).toBeNaN();
  });

  it("parses route length in km (German comma, no-space, free text)", () => {
    expect(parseKm("10,7 km")).toBeCloseTo(10.7);
    expect(parseKm("47km")).toBe(47);
    expect(parseKm("5 Kilometer")).toBe(5);
    expect(parseKm("7 km mit recht hohem Weglos-Anteil")).toBe(7);
    expect(parseKm("s. Karte - (leider fkt die Eingabe…)")).toBeNaN();
    expect(parseKm("Gausbach - Felsengelände")).toBeNaN();
  });

  it("parses duration into minutes (h:mm and days)", () => {
    expect(parseDurationMinutes("4:45")).toBe(285);
    expect(parseDurationMinutes("5:00")).toBe(300);
    expect(parseDurationMinutes("2 Tage")).toBe(2880);
    expect(parseDurationMinutes("1 Tag")).toBe(1440);
    expect(parseDurationMinutes("2 Tage 5:00")).toBe(3180);
    expect(parseDurationMinutes("keine Angabe")).toBeNaN();
  });

  it("sorts ISO and localized HIKR dates to a sortable number", () => {
    expect(parseHikeDate("2024-07-18")).toBe(20240718);
    expect(parseHikeDate("10 Dezember 2026")).toBe(20261210);
    expect(parseHikeDate(undefined)).toBeNaN();
  });

});

describe("sort grid markup", () => {
  it("hides drive criteria until route data exists", () => {
    expect(isDriveKey("hikrDriveDuration")).toBe(true);
    expect(isDriveKey("hikrAscent")).toBe(false);

    const withoutDrive = buildSortGridHtml("hikrDate", "desc", false);
    expect(withoutDrive).not.toContain("hikrDriveDuration");
    expect(withoutDrive).toContain("hikrDate");

    const withDrive = buildSortGridHtml("hikrDate", "desc", true);
    expect(withDrive).toContain("hikrDriveDuration");
    expect(withDrive).toContain("hikrDriveDistance");
  });
});
