import { describe, expect, it } from "vitest";
import { fuelCostText, parseFuelInput } from "../shared/fuel-cost";

describe("fuel cost helpers", () => {
  it("parses decimal comma and dot inputs", () => {
    expect(parseFuelInput("5,5")).toBe(5.5);
    expect(parseFuelInput("1.85")).toBe(1.85);
    expect(parseFuelInput("")).toBeNaN();
    expect(parseFuelInput("abc")).toBeNaN();
  });

  it("builds the combined fuel cost text", () => {
    const text = fuelCostText(100000, { pricePerLitre: 1.8, consumptionLPer100km: 8 });
    expect(text).toContain("14,4");
    expect(text).toContain("28,8");
    expect(text).toContain("⇄");
    expect(fuelCostText(100000, { pricePerLitre: 0, consumptionLPer100km: 8 })).toBeNull();
  });
});
