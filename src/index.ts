import { createAutonomeHandler } from "./handler.js";

export { WorkspaceStore } from "./store.js";
export { createAutonomeHandler };

export default {
  fetch: createAutonomeHandler(),
};
