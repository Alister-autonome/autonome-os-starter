/**
 * Charts as data: turns rows into a plain JSON chart description that the builder renders with Spectrum 2 SVG.
 * Pure data, no code — the first feature an AI agent can build and inspect without changing the app.
 */
import { itemValue } from "../engine/conditions.js";
import { columnsOf, convertValue, type Row } from "./tables.js";

export const CHART_TYPES = ["bar", "line", "pie"] as const;
export type ChartType = (typeof CHART_TYPES)[number];

export interface ChartPoint {
  label: string;
  value: number;
}

export interface ChartSpec {
  type: ChartType;
  title: string;
  label_column: string;
  value_column: string;
  points: ChartPoint[];
  total: number;
  min: number;
  max: number;
}

export interface BuiltChart {
  chart: ChartSpec;
  count: number;
  skipped: number;
  notes: string[];
}

const isRow = (v: unknown): v is Row => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const has = (r: Row, key: string) => Object.prototype.hasOwnProperty.call(r, key);
const readField = (r: Row, path: string): unknown => (has(r, path) ? r[path] : itemValue(r, path));
const labelText = (v: unknown): string => {
  if (v === null || v === undefined) return "(empty)";
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return s.trim() ? s.trim() : "(empty)";
};

const DEFAULT_MAX_POINTS = 25;
const HARD_MAX_POINTS = 100;

export function makeChart(
  rows: readonly unknown[],
  options: {
    type?: ChartType;
    title?: string;
    labelColumn: string;
    valueColumn: string;
    maxPoints?: number;
  },
): BuiltChart {
  const labelColumn = options.labelColumn?.trim() ?? "";
  const valueColumn = options.valueColumn?.trim() ?? "";
  if (!labelColumn) throw new Error("Choose a column for the labels.");
  if (!valueColumn) throw new Error("Choose a column for the numbers.");

  const type: ChartType = options.type && CHART_TYPES.includes(options.type) ? options.type : "bar";
  const cap = Math.min(Math.max(1, Math.floor(Number(options.maxPoints) || DEFAULT_MAX_POINTS)), HARD_MAX_POINTS);
  const records = rows.map((r) => (isRow(r) ? r : { value: r }));

  if (records.length) {
    const head = (path: string) => path.split(".")[0] as string;
    const cols = columnsOf(records);
    const hasLabel = records.some((r) => has(r, labelColumn) || has(r, head(labelColumn)));
    const hasValue = records.some((r) => has(r, valueColumn) || has(r, head(valueColumn)));
    if (!hasLabel) {
      throw new Error(`The data has no column called "${labelColumn}". It has: ${cols.slice(0, 30).join(", ")}.`);
    }
    if (!hasValue) {
      throw new Error(`The data has no column called "${valueColumn}". It has: ${cols.slice(0, 30).join(", ")}.`);
    }
  }

  const allPoints: ChartPoint[] = [];
  let skipped = 0;
  for (const r of records) {
    const rawValue = readField(r, valueColumn);
    const converted = convertValue(rawValue, "number");
    if (typeof converted !== "number" || !Number.isFinite(converted)) {
      skipped += 1;
      continue;
    }
    allPoints.push({ label: labelText(readField(r, labelColumn)), value: converted });
  }

  const notes: string[] = [];
  if (!records.length) notes.push("There were no records to chart.");
  if (skipped) {
    notes.push(
      `${skipped} ${skipped === 1 ? "row was" : "rows were"} skipped because "${valueColumn}" wasn't a number.`,
    );
  }
  const points = allPoints.slice(0, cap);
  if (allPoints.length > cap) {
    notes.push(`Showing the first ${cap} of ${allPoints.length} points.`);
  }

  const total = points.reduce((sum, p) => sum + p.value, 0);
  const min = points.length ? Math.min(...points.map((p) => p.value)) : 0;
  const max = points.length ? Math.max(...points.map((p) => p.value)) : 0;

  return {
    chart: {
      type,
      title: options.title?.trim() ?? "",
      label_column: labelColumn,
      value_column: valueColumn,
      points,
      total,
      min,
      max,
    },
    count: points.length,
    skipped,
    notes,
  };
}
