import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WeekOutlook } from "@/components/week-outlook";

describe("week outlook under each player", () => {
  it("shows the over/under, boom and dud odds", () => {
    const html = renderToStaticMarkup(createElement(WeekOutlook, { projection: 14, position: "WR", boomAt: 21.3 }));
    expect(html).toMatch(/O\/U <b[^>]*>1\d\.5<\/b>/);
    expect(html).toMatch(/Boom \d+%/);
    expect(html).toMatch(/Dud \d+%/);
    expect(html).toContain("Boom = 22+ points");
    expect(html).toMatch(/Odds \+\d+/);
  });

  it("shows nothing for a player who won't play", () => {
    expect(renderToStaticMarkup(createElement(WeekOutlook, { projection: 0, position: "RB", boomAt: 20 }))).toBe("");
  });
});
