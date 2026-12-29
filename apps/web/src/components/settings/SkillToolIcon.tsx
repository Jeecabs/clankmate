import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { SkillToolId } from "@t3tools/contracts/skills";
import { MonitorIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { GeminiIcon } from "../Icons";

const DRIVER_BY_TOOL = {
  claude: ProviderDriverKind.make("claudeAgent"),
  codex: ProviderDriverKind.make("codex"),
  agy: ProviderDriverKind.make("antigravity"),
  pi: ProviderDriverKind.make("pi"),
  antigravity: ProviderDriverKind.make("antigravity"),
} as const;

/** The tool's own mark. Antigravity's app wears a screen, to tell it from the CLI beside it. */
export function SkillToolIcon({
  tool,
  label,
  className,
}: {
  readonly tool: SkillToolId;
  readonly label: string;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn("relative inline-flex size-4 shrink-0 items-center justify-center", className)}
    >
      {tool === "gemini" ? (
        <GeminiIcon className="size-3.5" />
      ) : (
        <ProviderInstanceIcon
          driverKind={DRIVER_BY_TOOL[tool]}
          displayName={label}
          size="compact"
        />
      )}
      {tool === "antigravity" ? (
        <MonitorIcon className="absolute -end-0.5 -bottom-0.5 size-2 fill-background stroke-3" />
      ) : null}
    </span>
  );
}
