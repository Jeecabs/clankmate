import { createBatchboxEnvironmentAtoms } from "@t3tools/client-runtime/state/batchbox";

import { connectionAtomRuntime } from "../connection/runtime";
import { serverEnvironment } from "./server";

export const batchboxEnvironment = createBatchboxEnvironmentAtoms(connectionAtomRuntime, {
  settingsValueAtom: serverEnvironment.settingsValueAtom,
});
