import type { OrchestrationV2ToolScript } from "@t3tools/contracts/orchestrationV2";
import { toolScriptCalls, toolScriptFacts } from "@t3tools/client-runtime/work-log/tool-script";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useFormattingLocale } from "../../i18n/formattingLocale";

/** Each call a script made, under the figures its row had no room for. */
export function ToolScriptDetails({ script }: { readonly script: OrchestrationV2ToolScript }) {
  const messages = useMessages();
  const locale = useFormattingLocale();
  const facts = toolScriptFacts(script, messages, locale);
  const { calls, more } = toolScriptCalls(script, messages, { locale });
  return (
    <>
      {facts ? (
        <View className="mt-1.5 flex-row flex-wrap gap-x-3">
          {facts.more.map((fact) => (
            <Text key={fact} className="text-xs text-foreground-muted">
              {fact}
            </Text>
          ))}
        </View>
      ) : null}
      {calls.length > 0 ? (
        // One text for them all: a script can make hundreds of calls.
        <Text selectable className="mt-1.5 font-mono text-2xs leading-normal text-foreground">
          {calls.map((call, index) => (
            <Text key={call.key} className="font-mono">
              {index === 0 ? "" : "\n"}
              <Text className="font-mono text-foreground-muted">{call.tool} </Text>
              {call.target}{" "}
              <Text
                className={
                  call.failed
                    ? "font-mono text-danger-foreground"
                    : "font-mono text-foreground-muted"
                }
              >
                {call.outcome}
              </Text>
            </Text>
          ))}
          {more ? <Text className="font-mono text-foreground-muted">{`\n${more}`}</Text> : null}
        </Text>
      ) : null}
    </>
  );
}
