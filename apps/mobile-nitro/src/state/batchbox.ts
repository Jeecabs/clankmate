import { createBatchboxEnvironmentAtoms } from "@t3tools/client-runtime/state/batchbox";

import { connectionAtomRuntime } from "../connection/runtime.ts";
import { serverEnvironment } from "./server.ts";

export const batchboxEnvironment = createBatchboxEnvironmentAtoms(connectionAtomRuntime, {
  settingsValueAtom: serverEnvironment.settingsValueAtom,
});
