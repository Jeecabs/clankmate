import { createIntercomEnvironmentAtoms } from "@t3tools/client-runtime/state/intercom";

import { connectionAtomRuntime } from "../connection/runtime";

export const intercomEnvironment = createIntercomEnvironmentAtoms(connectionAtomRuntime);
