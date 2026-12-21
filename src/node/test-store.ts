/** The real WorkspaceStore on a throwaway in-memory SQLite database, for tests. */
import { WorkspaceStore } from "../store.js";
import type { AutonomeEnv, StoreFetcher } from "../types.js";
import { durableStorage, openDatabase } from "./sqlite.js";

export function createTestStore(): StoreFetcher {
  const store = new WorkspaceStore(durableStorage(openDatabase(":memory:")), {} as AutonomeEnv);
  return { fetch: (input, init) => store.fetch(new Request(input, init)) };
}
