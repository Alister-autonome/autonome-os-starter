import { expect, it } from "vitest";
import { main } from "../engine-tests/run.js";

it("the workflow engine does exactly what was recorded, also when replayed", { timeout: 60_000 }, async () => {
  expect(await main()).toBe(0);
});
