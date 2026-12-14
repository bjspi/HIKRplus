import { expect, it } from "vitest";
import { difficultyRank, parseListingDifficulties } from "../shared/difficulty";
import { parseHtml, parseTourDocument } from "../shared/parser";

// Labels/values captured from post178147, post200469, post202628 and the ski
// search at 47.052144,8.3058123 via Chrome DevTools in all four site languages.
const locales = [
  { lang: "de", labels: ["Wandern Schwierigkeit", "Hochtouren Schwierigkeit", "Klettern Schwierigkeit", "Ski Schwierigkeit", "Mountainbike Schwierigkeit"], alpine: "WS+", ski: "ZS", mtb: "WS - Gut fahrbar", scale: "UIAA-Skala" },
  { lang: "en", labels: ["Hiking grading", "Mountaineering grading", "Climbing grading", "Ski grading", "Mountain-bike grading"], alpine: "PD+", ski: "AD", mtb: "PD - Moderate", scale: "UIAA Grading System" },
  { lang: "it", labels: ["Difficoltà escursionismo", "Difficoltà alta montagna", "Difficoltà arrampicata", "Difficoltà sci", "Difficoltà Mountain-bike"], alpine: "PD+", ski: "AD", mtb: "PD - medio", scale: "Scala UIAA" },
  { lang: "fr", labels: ["Difficulté randonnée", "Difficulté haute montagne", "Difficulté escalade", "Difficulté ski", "Difficulté VTT"], alpine: "PD+", ski: "AD", mtb: "PD - Peu difficile", scale: "Cotations UIAA" }
];

it.each(locales)("reads the same grades from $lang tour tables and badges", ({ labels, alpine, ski, mtb, scale }) => {
  const values = ["T5 - description", alpine, `II<span> (${scale})</span>`, ski, mtb];
  const expected = { hikingGrade: "T5", mountaineeringGrade: "WS+", climbingGrade: "II", skiGrade: "ZS", mountainbikeGrade: "WS" };

  const doc = parseHtml(`<table><tr><td>Layout</td><td><table class="fiche_rando">${labels.map((label, i) =>
    `<tr><th> ${label} :</th><td><a>${values[i]}</a></td></tr>`).join("")}</table></td></tr></table>`, "https://www.hikr.org/tour/post1.html");
  expect(parseTourDocument(doc, "https://www.hikr.org/tour/post1.html")).toMatchObject(expected);
  const card = document.createElement("div");
  card.innerHTML = labels.map((label, i) => `<span title="${label.replace(/à/g, "&amp;agrave;")}" style="width:30px">${values[i]}</span>`).join("");
  expect(parseListingDifficulties(card)).toEqual(expected);
});

it("orders French climbing grades between UIAA grades and keeps hiking modifiers", () => {
  expect(difficultyRank("climbingGrade", "VI")).toBeLessThan(difficultyRank("climbingGrade", "6a"));
  expect(difficultyRank("climbingGrade", "6a")).toBeLessThan(difficultyRank("climbingGrade", "VI+"));
  expect(difficultyRank("hikingGrade", "T3+")).toBe(330);
  expect(difficultyRank("hikingGrade", "T4-")).toBe(370);
});

it("distinguishes winter and via ferrata grades in a tour report", () => {
  const url = "https://www.hikr.org/tour/post1.html";
  const doc = parseHtml(`<table class="fiche_rando">
    <tr><td>Difficoltà via ferrata:</td><td>MD+ (K5+)</td></tr>
    <tr><td>Difficoltà cascate di ghiaccio:</td><td>WI2</td></tr>
    <tr><td>Difficoltà rachette:</td><td>WT2 - Escursione con racchette</td></tr>
  </table>`, url);
  expect(parseTourDocument(doc, url)).toMatchObject({ viaFerrataGrade: "K5+", iceClimbingGrade: "WI2", snowshoeGrade: "WT2" });
});
