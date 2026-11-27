import { createIntegrationEnvironmentAtoms } from "@t3tools/client-runtime/state/integrations";

import { connectionAtomRuntime } from "../connection/runtime";

export const integrationEnvironment = createIntegrationEnvironmentAtoms(connectionAtomRuntime);
