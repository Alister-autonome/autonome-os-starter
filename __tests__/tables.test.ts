import { describe, expect, it } from "vitest";
import { buildFile, convertValue, mapColumns, parseDelimited, readTable, type WriteFormat } from "../src/flows/tables.js";

describe("reading", () => {
  it("works out the format, whatever it is", () => {
    for (const [text, format] of [
      ["a,b\n1,2", "csv"],
      ["a\tb\n1\t2", "tsv"],
      ["a;b\n1;2", "semicolon"],
      ["a|b\n1|2", "pipe"],
      ['"x, y";b\n1;2', "semicolon"],
      ['[{"a":1,"b":2}]', "json"],
      ['{"a":1,"b":2}\n{"a":3,"b":4}', "ndjson"],
    ] as const) expect(readTable(text).format).toBe(format);
  });

  it("keeps quotes, commas, line breaks and empty last cells", () => {
    expect(parseDelimited('a,b\r\n"x, ""y""","1\n2"\r\nlast,\r\n', ",")).toEqual([["a", "b"], ['x, "y"', "1\n2"], ["last", ""]]);
    expect(parseDelimited("a,b\n1,", ",")).toEqual([["a", "b"], ["1", ""]]);
    expect(() => readTable('a,b\n"oops,1')).toThrow(/never closes/);
  });

  it("never loses a column: repeated, blank and missing headers", () => {
    const t = readTable("Name,Name,\nAnn,Lee,x,extra\nBob");
    expect(t.columns).toEqual(["Name", "Name_2", "column_3", "column_4"]);
    expect(t.rows[0]).toEqual({ Name: "Ann", Name_2: "Lee", column_3: "x", column_4: "extra" });
    expect(t.notes).toHaveLength(2);
  });

  it("keeps long ids exact and treats __proto__ as data", () => {
    expect(readTable('[{"id": 12345678901234567890, "n": 1.5}]').rows).toEqual([{ id: "12345678901234567890", n: 1.5 }]);
    const r = readTable("__proto__,b\nx,y").rows[0]!;
    expect(Object.keys(r)).toEqual(["__proto__", "b"]);
    expect(({} as Record<string, unknown>).b).toBeUndefined();
  });

  it("finds the list inside a JSON answer, and asks when there are two", () => {
    expect(readTable('{"page":1,"items":[{"a":1}]}').rows).toEqual([{ a: 1 }]);
    expect(() => readTable('{"a":[1],"b":[2]}')).toThrow(/several lists/);
    expect(readTable('{"d":{"list":[{"a":1}]},"b":[2]}', "auto", "d.list").rows).toEqual([{ a: 1 }]);
  });
});

describe("never losing a value", () => {
  it("keeps an empty row in a one-column file, both ways", () => {
    const file = buildFile([{ a: "x" }, { a: "" }, { a: "y" }], "csv");
    expect(readTable(file.text).rows).toEqual([{ a: "x" }, { a: "" }, { a: "y" }]);
    expect(readTable("a\nx\n\n\ny\n").count).toBe(2); // a line with nothing on it is still skipped
  });

  it("keeps long numbers exactly, and says so", () => {
    const t = readTable('[{"id": 12345678901234567890, "big": 12345678901234567890.5, "ok": 1234.5}]');
    expect(t.rows[0]).toEqual({ id: "12345678901234567890", big: "12345678901234567890.5", ok: 1234.5 });
    expect(t.notes.join(" ")).toMatch(/2 numbers were too long/);
    expect(convertValue("12345678901234567.89", "number")).toBeUndefined();
    expect(convertValue("--5", "number")).toBeUndefined();
    expect(convertValue("+-5", "number")).toBeUndefined();
  });

  it("is strict about what a date is, and says what it changed", () => {
    expect(convertValue("2026-03-04 garbage", "date_iso")).toBeUndefined();
    expect(convertValue("2026-03-04T23:30:00-08:00", "date_iso")).toBe("2026-03-04");
    const out = mapColumns([{ d: "2026-03-04T23:30:00Z" }, { d: "1/2/49" }], [{ from: "d", type: "date_dmy" }]);
    expect(out.notes.join(" ")).toMatch(/1 date had a time/);
    expect(out.notes.join(" ")).toMatch(/two-digit year/);
  });
});

describe("changing types", () => {
  it.each([
    ["$1,234.50", "number", 1234.5], ["(50.00)", "number", -50], ["-$3", "number", -3], [".5", "number", 0.5], ["", "number", null],
    ["1.234,50", "number", undefined], ["1,23", "number", undefined], ["n/a", "number", undefined], ["(5", "number", undefined], ["12345678901234567890", "number", undefined],
    ["Yes", "yes_no", true], ["0", "yes_no", false], ["maybe", "yes_no", undefined],
    ["3/4/2026", "date_dmy", "2026-04-03"], ["3/4/2026", "date_mdy", "2026-03-04"], ["3/4/2026", "date_iso", undefined],
    ["31/2/2026", "date_dmy", undefined], ["1/2/85", "date_dmy", "1985-02-01"], ["2026-04-03T10:00:00Z", "date_dmy", "2026-04-03"],
    ["3 March 2026", "date_iso", "2026-03-03"], ["3-Mar-2026", "date_dmy", "2026-03-03"], ["Sept 9, 2026", "date_mdy", "2026-09-09"], ["3 Foo 2026", "date_dmy", undefined],
    ["00123", "text", "00123"],
  ] as const)("%s as %s", (value, type, wanted) => expect(convertValue(value, type)).toEqual(wanted));

  it("keeps a value it can't change, and says so", () => {
    const out = mapColumns([{ a: "5" }, { a: "n/a" }], [{ from: "a", to: "n", type: "number" }]);
    expect(out.rows).toEqual([{ n: 5 }, { n: "n/a" }]);
    expect(out.problem_count).toBe(1);
    expect(out.problems[0]).toEqual({ row: 2, column: "a", value: "n/a", wanted: "number" });
  });

  it("reaches into nested records, keeps the rest when asked, and refuses mistakes", () => {
    const rows = [{ "Acct.No": "7", who: { name: "Ann" }, z: 1 }];
    expect(mapColumns(rows, [{ from: "Acct.No", to: "acct" }, { from: "who.name", to: "name" }], true).rows).toEqual([{ acct: "7", name: "Ann", who: { name: "Ann" }, z: 1 }]);
    expect(() => mapColumns(rows, [{ from: "nope" }])).toThrow(/no column called "nope"/);
    expect(() => mapColumns(rows, [{ from: "z", to: "x" }, { from: "who", to: "x" }])).toThrow(/both called/);
  });
});

describe("writing", () => {
  const rows = [{ name: 'Ann "A", Lee', note: "line 1\nline 2", n: -5 }, { name: "José", note: "a|b\tc", extra: true }];

  it.each(["csv", "tsv", "json", "ndjson"] as WriteFormat[])("gives back what went in: %s", (format) => {
    const back = readTable(buildFile(rows, format).text);
    const flat = ["json", "ndjson"].includes(format)
      ? rows
      : [{ name: 'Ann "A", Lee', note: "line 1\nline 2", n: "-5", extra: "" }, { name: "José", note: "a|b\tc", n: "", extra: "true" }];
    expect(back.rows).toEqual(flat);
  });

  it("doesn't cut a big file short", () => {
    const many = Array.from({ length: 12_000 }, (_, i) => ({ i, long: "x".repeat(i === 0 ? 6_000 : 1) }));
    const back = readTable(buildFile(many, "csv").text);
    expect(back.count).toBe(12_000);
    expect(back.rows[0]!.long).toHaveLength(6_000);
  });

  it("stops a cell running as a formula, and says so", () => {
    const file = buildFile([{ a: "=HYPERLINK(1)", b: "+61 400 000 000", c: -3 }], "csv");
    expect(file.text).toContain("'=HYPERLINK(1),+61 400 000 000,-3");
    expect(file.notes[0]).toMatch(/1 cell/);
    expect(buildFile([{ a: "=1" }], "csv", "x", { keepFormulas: true }).text).toContain("\r\n=1\r\n");
  });

  it("makes a safe file name", () => {
    expect(buildFile(rows, "csv", "../../etc/pass\nwd.csv").filename).toBe("etc pass wd.csv");
    expect(buildFile(rows, "markdown", "").filename).toBe("converted.md");
    expect(buildFile(rows, "markdown").text).toContain("a\\|b");
  });
});
