import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { McpServerCheckResult, McpToolId, McpTransport } from "@t3tools/contracts/mcpServers";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useGT, useMessages, plural, part } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { mcpServersEnvironment } from "../../state/mcpServers";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  mcpCallFailureMessage,
  mcpCheckFailureMessage,
  mcpCheckLimitSeconds,
} from "./mcpServersCopy";

type Outcome =
  | { readonly kind: "result"; readonly result: McpServerCheckResult }
  | { readonly kind: "error"; readonly message: string };

/**
 * Starts the server, or calls its URL, the way a tool would, and shows what it answered under the
 * button. `tool` picks whose copy to check; without it the server checks the usual one.
 */
export function McpServerCheck({
  environmentId,
  server,
  tool,
  transport,
  label,
  disabled,
}: {
  readonly environmentId: EnvironmentId;
  readonly server: string;
  readonly tool?: McpToolId;
  readonly transport: McpTransport | undefined;
  readonly label: string;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const check = useAtomCommand(mcpServersEnvironment.check, { reportFailure: false });
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const run = async () => {
    setRunning(true);
    setOutcome(null);
    const result = await check({
      environmentId,
      input: tool === undefined ? { name: server } : { name: server, tool },
    });
    setRunning(false);
    setOutcome(
      result._tag === "Success"
        ? { kind: "result", result: result.value }
        : { kind: "error", message: mcpCallFailureMessage(result.cause, m) },
    );
  };
  return (
    <View className="gap-3">
      <View className="flex-row items-center gap-3">
        <Button
          size="compact"
          label={running ? gt`Checking` : label}
          loading={running}
          disabled={disabled}
          onPress={() => void run()}
        />
        {running ? (
          <Text textRole="footnote" className="min-w-0 shrink text-foreground-muted">
            {gt`${plural({ seconds: mcpCheckLimitSeconds(transport) }, { one: part`Up to ${{ seconds: mcpCheckLimitSeconds(transport) }} second`, other: part`Up to ${{ seconds: mcpCheckLimitSeconds(transport) }} seconds` })}`}
          </Text>
        ) : null}
      </View>
      {outcome === null ? null : outcome.kind === "error" ? (
        <Text selectable textRole="footnote" className="text-danger-foreground">
          {outcome.message}
        </Text>
      ) : (
        <CheckResult
          result={outcome.result}
          duration={formatDuration(outcome.result.durationMs, m)}
        />
      )}
    </View>
  );
}

function CheckResult({
  result,
  duration,
}: {
  readonly result: McpServerCheckResult;
  readonly duration: string;
}) {
  const gt = useGT();
  const m = useMessages();
  if (result.status === "needs-sign-in") {
    return (
      <Text textRole="body" className="font-t3-medium text-foreground">
        {gt`It wants you to sign in before it answers.`}
      </Text>
    );
  }
  if (result.status === "failed") {
    return (
      <View className="gap-2">
        <Text textRole="body" className="font-t3-medium text-danger-foreground">
          {mcpCheckFailureMessage(result, m)}
        </Text>
        {result.detail ? (
          <Text selectable textRole="footnote" className="text-foreground">
            {result.detail}
          </Text>
        ) : null}
        {result.stderrTail ? (
          <View className="rounded-xl bg-subtle px-3 py-2">
            <Text selectable textRole="label" className="font-mono text-foreground-secondary">
              {result.stderrTail}
            </Text>
          </View>
        ) : null}
        <Text textRole="label" className="text-foreground-muted">
          {gt`Gave up after ${{ duration }}`}
        </Text>
      </View>
    );
  }
  const identity = [result.serverName, result.serverVersion].filter(Boolean).join(" ");
  return (
    <View className="gap-2">
      <Text textRole="body" className="font-t3-medium text-foreground">
        {identity
          ? gt`${{ server: identity }} answered in ${{ duration }}`
          : gt`Answered in ${{ duration }}`}
      </Text>
      {result.tools.length === 0 ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`It offers no tools.`}
        </Text>
      ) : (
        <View className="gap-2 rounded-2xl bg-grouped-card px-4 py-3">
          {result.tools.map((entry) => (
            <View key={entry.name} className="gap-0.5">
              <Text selectable textRole="footnote" className="font-mono text-foreground">
                {entry.name}
              </Text>
              {entry.description ? (
                <Text textRole="footnote" numberOfLines={3} className="text-foreground-muted">
                  {entry.description}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      )}
      {result.truncated ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`It offers more tools than the check lists.`}
        </Text>
      ) : null}
    </View>
  );
}
