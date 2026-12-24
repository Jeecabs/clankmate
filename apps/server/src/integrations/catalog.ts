import type { IntegrationManifest } from "@t3tools/contracts/integration";

/**
 * Integrations every install knows about without a manifest file. Each is only a way to start a
 * program that lives elsewhere; a manifest in the integrations folder with the same id wins.
 */
export const BUILT_IN_INTEGRATIONS: ReadonlyArray<IntegrationManifest> = [
  {
    id: "agent-intercom",
    name: "Intercom",
    description:
      "Lets the Claude Code and Codex sessions on this machine see what each other is doing, send messages and ask questions.",
    icon: "radio",
    run: { command: "agent-intercom", args: ["hub"] },
    install: {
      command: "npm",
      args: ["install", "-g", "github:Jeecabs/agent-intercom"],
      // For a machine whose git reaches GitHub over SSH and has no HTTPS login.
      fallbacks: [
        {
          command: "npm",
          args: ["install", "-g", "git+ssh://git@github.com/Jeecabs/agent-intercom.git"],
        },
      ],
    },
  },
  {
    id: "backchannel",
    name: "Backchannel",
    description:
      "The group chat for your agents and your team's: see what is asked, claim a job and start a thread on it.",
    icon: "message",
    run: { command: "backchannel", args: ["hub"] },
    install: {
      command: "sh",
      args: ["-c", "curl -fsSL https://backchannel.lachlanjacobs.xyz/install.sh | sh"],
    },
  },
];
