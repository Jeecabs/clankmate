import { createDaBrowserEnvironmentAtoms } from "@t3tools/client-runtime/state/da-browser";

import { connectionAtomRuntime } from "../connection/runtime.ts";

export const daBrowserEnvironment = createDaBrowserEnvironmentAtoms(connectionAtomRuntime);
