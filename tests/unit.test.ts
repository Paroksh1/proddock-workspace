import { describe, expect, it } from "vitest";
import { csvCell, toCsv } from "@/lib/csv";
import { resolveRange, pct, fromLocalInput, formatScore, safeUrl } from "@/lib/format";
import { optText, optEmail, optUrl, prospectSchema } from "@/lib/schemas";
import { z } from "zod";

describe("CSV export safety", () => {
  it("neutralises spreadsheet formulas and quotes separators", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toMatch(/^"?'=/);
    expect(csvCell("+1")).toMatch(/'\+1/);
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(toCsv(["a"], [["x"]]).charCodeAt(0)).toBe(0xfeff);
  });
});

describe("date ranges", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  it("resolves named ranges in the workspace time zone with an exclusive end", () => {
    const r = resolveRange("today", "Asia/Kolkata", { now });
    expect(r.fromYmd).toBe("2026-12-07");
    expect(r.from.toISOString()).toBe("2026-12-06T18:30:00.000Z");
    expect(r.to.toISOString()).toBe("2026-12-07T18:30:00.000Z");
    expect(resolveRange("week", "UTC", { now }).fromYmd).toBe("2026-12-07"); // Monday
    expect(resolveRange("7d", "UTC", { now }).fromYmd).toBe("2026-12-01");
    expect(resolveRange("month", "UTC", { now }).fromYmd).toBe("2026-12-01");
    expect(resolveRange("campaign", "UTC", { now, campaignStart: "2026-11-15" }).fromYmd).toBe("2026-11-15");
  });
  it("swaps a reversed custom range and falls back on invalid input", () => {
    const r = resolveRange("custom", "UTC", { now, customFrom: "2026-12-05", customTo: "2026-12-01" });
    expect([r.fromYmd, r.toYmd]).toEqual(["2026-12-01", "2026-12-05"]);
    expect(resolveRange("bogus", "UTC", { now }).key).toBe("campaign");
  });
  it("interprets a recorded send time in the workspace time zone", () => {
    expect(fromLocalInput("2026-07-01T10:00", "Europe/London")!.toISOString()).toBe("2026-07-01T09:00:00.000Z");
  });
});

describe("metric formatting", () => {
  it("never shows NaN for an empty denominator", () => {
    expect(pct(0, 0)).toBeNull();
    expect(pct(1, 3)).toMatch(/^33/);
  });
  it("formats scores and refuses unsafe links", () => {
    expect(formatScore(null, 10)).toBe("—");
    expect(safeUrl("javascript:alert(1)")).toBeNull();
    expect(safeUrl("https://example.com")).toBe("https://example.com");
  });
});

describe("form schemas", () => {
  it("treat missing optional fields as empty (browsers omit disabled inputs)", () => {
    const s = z.object({ a: optText(), e: optEmail, u: optUrl });
    expect(s.parse({})).toEqual({ a: null, e: null, u: null });
    expect(s.parse({ a: "  hi ", e: "A@B.CO", u: "example.com" })).toEqual({ a: "hi", e: "a@b.co", u: "https://example.com" });
    expect(s.safeParse({ e: "not-an-email" }).success).toBe(false);
  });
  it("requires an organisation name for a prospect", () => {
    const r = prospectSchema.safeParse({ workspaceId: crypto.randomUUID(), campaignId: crypto.randomUUID(), saveMode: "save", org: {}, research: {}, rationale: {}, score: {}, internal: {} });
    expect(r.success).toBe(false);
  });
});
