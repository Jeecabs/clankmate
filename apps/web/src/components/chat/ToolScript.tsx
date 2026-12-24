import type { OrchestrationV2ToolScript } from "@t3tools/contracts/orchestrationV2";
import {
  toolScriptCalls,
  toolScriptFacts,
  type ToolScriptFacts,
} from "@t3tools/client-runtime/work-log/tool-script";
import { useGT, useMessages } from "gt-react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "../../lib/utils";
import { fileToolResultFrameClassName, fileToolResultTextClassName } from "./FileToolResult";

/** A script's figures at the end of its row. A narrow timeline only has room for the calls. */
export function ToolScriptRowFacts({ facts }: { readonly facts: ToolScriptFacts }) {
  return (
    <span className="flex shrink-0 gap-3 text-xs text-muted-foreground tabular-nums">
      <span>{facts.calls}</span>
      {facts.more.map((fact) => (
        <span key={fact} className="hidden @2xl:inline">
          {fact}
        </span>
      ))}
    </span>
  );
}

/** Each call a script made, under the figures its row had no room for. */
export function ToolScriptDetails({ script }: { readonly script: OrchestrationV2ToolScript }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const facts = toolScriptFacts(script, m, locale);
  const { calls, more } = toolScriptCalls(script, m, { locale });
  return (
    <>
      {facts ? (
        <p className="flex flex-wrap gap-x-3 font-sans text-xs text-muted-foreground tabular-nums @2xl:hidden">
          {facts.more.map((fact) => (
            <span key={fact}>{fact}</span>
          ))}
        </p>
      ) : null}
      {calls.length > 0 ? (
        <div
          className={cn(
            "max-h-60 overflow-y-auto px-2.5 py-1.5",
            fileToolResultFrameClassName,
            fileToolResultTextClassName,
          )}
        >
          <ul
            aria-label={gt`Calls the script made`}
            className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3"
          >
            {calls.map((call) => (
              <li key={call.key} className="col-span-full grid grid-cols-subgrid">
                <span className="text-muted-foreground">{call.tool}</span>
                <span className="line-clamp-2 wrap-anywhere text-foreground/85">{call.target}</span>
                <span
                  className={cn(
                    "text-right tabular-nums",
                    call.failed ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {call.outcome}
                </span>
              </li>
            ))}
          </ul>
          {more ? <p className="text-muted-foreground">{more}</p> : null}
        </div>
      ) : null}
    </>
  );
}
