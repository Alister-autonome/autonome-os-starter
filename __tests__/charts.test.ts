import { describe, expect, it } from "vitest";
import { makeChart, type BuiltChart } from "../src/flows/charts.js";
import { GALLERY } from "../src/flows/gallery.js";
import type { TestResult } from "../src/flows/runs.js";
import { call, makeApp } from "./helpers.js";

describe("charts as data", () => {
  const rows = [
    { Customer: "Acme Plumbing", Spent: "$1,540.00" },
    { Customer: "Cobalt Cafe", Spent: "$410.00" },
    { Customer: "Birch & Co", Spent: "(50.00)" },
  ];

  it("builds bar, line, and pie charts from rows and converts formatted numbers", () => {
    for (const type of ["bar", "line", "pie"] as const) {
      const built = makeChart(rows, {
        type,
        title: "Spend by customer",
        labelColumn: "Customer",
        valueColumn: "Spent",
      });
      expect(built.chart.type).toBe(type);
      expect(built.chart.title).toBe("Spend by customer");
      expect(built.count).toBe(3);
      expect(built.skipped).toBe(0);
      expect(built.chart.points).toEqual([
        { label: "Acme Plumbing", value: 1540 },
        { label: "Cobalt Cafe", value: 410 },
        { label: "Birch & Co", value: -50 },
      ]);
      expect(built.chart.total).toBe(1900);
      expect(built.chart.min).toBe(-50);
      expect(built.chart.max).toBe(1540);
    }
  });

  it("reports skipped non-numeric rows and respects maxPoints", () => {
    const noisy = [
      { name: "A", amount: 10 },
      { name: "B", amount: "n/a" },
      { name: "C", amount: null },
      { name: "D", amount: 20 },
      { name: "E", amount: 30 },
    ];
    const built = makeChart(noisy, { labelColumn: "name", valueColumn: "amount", maxPoints: 2 });
    expect(built.skipped).toBe(2);
    expect(built.count).toBe(2);
    expect(built.chart.points.map((p) => p.label)).toEqual(["A", "D"]);
    expect(built.notes.some((n) => n.includes("2 rows were skipped"))).toBe(true);
    expect(built.notes.some((n) => n.includes("first 2 of 3"))).toBe(true);
  });

  it("handles empty input and missing columns clearly", () => {
    const empty = makeChart([], { labelColumn: "a", valueColumn: "b" });
    expect(empty.count).toBe(0);
    expect(empty.notes[0]).toMatch(/no records/i);
    expect(() => makeChart(rows, { labelColumn: "Nope", valueColumn: "Spent" })).toThrow(/no column called "Nope"/i);
    expect(() => makeChart(rows, { labelColumn: "Customer", valueColumn: "Nope" })).toThrow(/no column called "Nope"/i);
  });

  it("runs CONVERT.makeChart in the totals-by-customer gallery workflow", async () => {
    const { handler, env } = makeApp();
    const g = GALLERY.find((x) => x.definition.id === "totals-by-customer")!;
    const out = (await (await call(handler, env, "/api/flows/test", { definition: g.definition, inputs: g.sample })).json()) as TestResult;
    expect(out.ok).toBe(true);
    const chartStep = out.steps.chart as { output: { result: BuiltChart } };
    expect(chartStep.output.result.chart).toMatchObject({
      type: "bar",
      title: "Spend by customer",
      points: [
        { label: "Acme Plumbing", value: 1540 },
        { label: "Cobalt Cafe", value: 410 },
        { label: "Birch & Co", value: 86.5 },
      ],
    });
  });
});
