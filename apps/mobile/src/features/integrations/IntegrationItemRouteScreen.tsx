import { type StaticScreenProps } from "@react-navigation/native";
import {
  foldIntegrationTimeline,
  initialIntegrationValues,
  integrationValuesReady,
  placeIntegrationActions,
  summarizeIntegrationEvents,
} from "@t3tools/client-runtime/state/integrations-logic";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  IntegrationAction,
  IntegrationItem,
  IntegrationItemDetail,
  IntegrationSummary,
  IntegrationTimelineEntry,
} from "@t3tools/contracts/integration";
import { T, useGT, plural, part } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { Notice } from "../../components/ui/Notice";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { useProjects } from "../../state/entities";
import { integrationEnvironment } from "../../state/integrations";
import { useEnvironmentQuery } from "../../state/query";
import {
  createNewTaskDraft,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { IntegrationFieldList } from "./IntegrationActionFields";
import { Facts, itemSymbol, Since, StatusDot } from "./IntegrationParts";
import { useIntegrationAction } from "./useIntegrationAction";

/** One item of an integration: what it is, what has happened in it, and what can be done. */
export function IntegrationItemRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly integration: string;
  readonly itemRef: string;
}>) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { environmentId, integration, itemRef } = route.params;
  const snapshot = useEnvironmentQuery(
    integrationEnvironment.snapshot({ environmentId, input: {} }),
  );
  const summary = snapshot.data?.integrations.find((entry) => entry.id === integration) ?? null;
  const query = useEnvironmentQuery(
    integrationEnvironment.item({ environmentId, input: { integration, ref: itemRef } }),
  );
  const detail = query.data;
  return (
    <SettingsScreen title={detail?.item.title ?? summary?.name ?? gt`Integration`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {detail !== null && summary !== null ? (
          <Item
            key={itemRef}
            environmentId={environmentId}
            summary={summary}
            detail={detail}
            failure={query.error}
          />
        ) : query.error === null && snapshot.error === null ? (
          <AppActivityIndicator className="my-12" colorClassName="accent-icon" />
        ) : (
          <EmptyState
            variant="plain"
            title={gt`That is gone`}
            detail={query.error ?? gt`The integration no longer has it.`}
          />
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function Item({
  environmentId,
  summary,
  detail,
  failure,
}: {
  readonly environmentId: EnvironmentId;
  readonly summary: IntegrationSummary;
  readonly detail: IntegrationItemDetail;
  /** Why the latest reread failed, while the last good answer stays on screen. */
  readonly failure: string | null;
}) {
  const { item } = detail;
  const places = placeIntegrationActions(summary.actions, detail.actions);
  // The line an action answered with, such as that a message was delivered.
  const [notice, setNotice] = useState<string | null>(null);
  // What this item sent the person and they have not cleared yet.
  const fromItem = summary.inbox.filter((entry) => (entry.opens ?? entry.ref) === item.ref);
  return (
    <>
      <View className="gap-2 px-2">
        <View className="flex-row items-center gap-2.5">
          <SymbolView name={itemSymbol(item.icon)} size={20} tintColorClassName="accent-icon" />
          <Text
            textRole="headline"
            numberOfLines={2}
            className="min-w-0 flex-1 font-t3-bold text-foreground"
          >
            {item.title}
          </Text>
        </View>
        {item.status ? (
          <View className="flex-row items-center gap-1.5">
            <StatusDot tone={item.status.tone} />
            <Text textRole="footnote" className="text-foreground-muted">
              {item.status.label}
            </Text>
          </View>
        ) : null}
        <Facts facts={item.facts} />
        {item.subtitle ? (
          <Text textRole="body" numberOfLines={3} className="text-foreground-secondary">
            {item.subtitle}
          </Text>
        ) : null}
      </View>
      <ItemActions
        environmentId={environmentId}
        summary={summary}
        item={item}
        actions={[...places.starters, ...places.itemButtons]}
        onNotice={setNotice}
      />
      {notice ? <Notice message={notice} onDismiss={() => setNotice(null)} /> : null}
      {failure ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {failure}
        </Text>
      ) : null}
      <Timeline detail={detail} />
      {fromItem.map((message) => (
        <View
          key={message.ref}
          className="gap-1.5 rounded-2xl border border-border bg-grouped-card px-4 py-3"
        >
          <View className="flex-row items-center gap-2">
            <Text textRole="label" className="flex-1 text-foreground-muted">
              {message.note ?? <T context="label on a message the person received">Sent to you</T>}
            </Text>
            {message.at ? <Since at={message.at} /> : null}
          </View>
          <Text selectable textRole="body" className="text-foreground">
            {message.body ?? message.subtitle ?? message.title}
          </Text>
        </View>
      ))}
      {places.reply ? (
        <ReplyBox
          key={places.reply.id}
          environmentId={environmentId}
          integration={summary.id}
          action={places.reply}
          item={item}
          onNotice={setNotice}
        />
      ) : null}
    </>
  );
}

function ItemActions({
  environmentId,
  summary,
  item,
  actions,
  onNotice,
}: {
  readonly environmentId: EnvironmentId;
  readonly summary: IntegrationSummary;
  readonly item: IntegrationItem;
  readonly actions: ReadonlyArray<IntegrationAction>;
  readonly onNotice: (message: string | null) => void;
}) {
  const gt = useGT();
  const { ask, form, allowed } = useIntegrationAction(environmentId, summary.id);
  const projects = useProjects();
  const selectDetail = useSelectWorkspaceDetail();
  const [running, setRunning] = useState<string | null>(null);

  // The thread starts on the machine the integration runs on, which is where its item lives.
  const startThread = async (prompt: string) => {
    const project = projects.find((entry) => entry.environmentId === environmentId);
    const loaded = await waitForComposerDraftsLoaded().then(
      () => true,
      () => false,
    );
    if (project === undefined || !loaded) {
      Dialog.alert(
        gt`Could not open a thread`,
        project === undefined
          ? gt`Add a project on this environment first, then try again.`
          : gt`Drafts could not be loaded, so the prompt was not added.`,
      );
      return;
    }
    const draftId = createNewTaskDraft({ environmentId, projectId: project.id });
    setComposerDraftText(draftId, prompt);
    selectDetail({ name: "Thread", params: { draft: { draftId, title: project.title } } });
  };

  const press = async (action: IntegrationAction) => {
    setRunning(action.id);
    onNotice(null);
    const result = await ask(action, { ref: item.ref });
    setRunning(null);
    if (result === null) return;
    if (action.kind === "starter" && result.prompt) await startThread(result.prompt);
    else if (result.message) onNotice(result.message);
  };

  const shown = actions.filter(allowed);
  const { threadId } = item;
  if (shown.length === 0 && !threadId && form === null) return null;
  return (
    <View className="flex-row flex-wrap items-center gap-2">
      {shown.map((action) => (
        <Button
          key={action.id}
          size="compact"
          tone={action.kind === "starter" ? "primary" : "secondary"}
          loading={running === action.id}
          disabled={running !== null}
          label={action.title}
          onPress={() => void press(action)}
        />
      ))}
      {threadId ? (
        <Button
          size="compact"
          icon="text.bubble"
          label={gt`Open thread`}
          onPress={() =>
            selectDetail({
              name: "Thread",
              params: { environmentId: String(environmentId), threadId: String(threadId) },
            })
          }
        />
      ) : null}
      {form}
    </View>
  );
}

function Timeline({ detail }: { readonly detail: IntegrationItemDetail }) {
  const blocks = foldIntegrationTimeline(detail.timeline);
  return (
    <View className="gap-4">
      {blocks.length === 0 ? (
        <Text textRole="body" className="px-2 text-foreground-muted">
          <T>Nothing has happened here yet.</T>
        </Text>
      ) : (
        blocks.map((block, index) =>
          block.kind === "events" ? (
            <Events
              // oxlint-disable-next-line react/no-array-index-key -- a tail of an append-only timeline
              key={index}
              events={block.events}
              live={detail.live === true && index === blocks.length - 1}
            />
          ) : (
            // oxlint-disable-next-line react/no-array-index-key -- a tail of an append-only timeline
            <Message key={index} entry={block.entry} />
          ),
        )
      )}
      {detail.notes?.map((note) => (
        <Text key={note} textRole="label" className="px-2 text-foreground-muted">
          {note}
        </Text>
      ))}
    </View>
  );
}

/** Said by the person on the end side, by someone named in a bordered bubble, by the item plain. */
function Message({ entry }: { readonly entry: IntegrationTimelineEntry }) {
  const mine = entry.side === "end";
  if (entry.author === undefined && !mine) {
    return (
      <Text selectable textRole="body" className="px-2 text-foreground">
        {entry.text}
      </Text>
    );
  }
  return (
    <View
      className={cn(
        "max-w-[85%] gap-1 rounded-2xl px-3.5 py-2",
        mine ? "self-end bg-secondary" : "self-start",
        entry.author !== undefined && "border border-border",
      )}
    >
      {entry.author ? (
        <Text textRole="label" className="text-foreground-muted">
          {entry.author}
        </Text>
      ) : null}
      <Text selectable textRole="body" className="text-foreground">
        {entry.text}
      </Text>
    </View>
  );
}

// How many of a busy item's latest events stay in view without a tap.
const LIVE_EVENTS = 5;

/**
 * A run of events as one line that opens into the list, so it never outweighs what was said.
 * While the item is busy its latest few stay in view below that line.
 */
function Events({
  events,
  live,
}: {
  readonly events: ReadonlyArray<IntegrationTimelineEntry>;
  readonly live: boolean;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const folded = live ? events.slice(0, -LIVE_EVENTS) : events;
  const shown = live ? events.slice(-LIVE_EVENTS) : [];
  const labels = summarizeIntegrationEvents(folded)
    .map((entry) => `${entry.label} ${entry.count}`)
    .join(", ");
  const count = live
    ? gt`${plural({ count: folded.length }, { one: part`${{ count: folded.length }} earlier action`, other: part`${{ count: folded.length }} earlier actions` })}`
    : gt`${plural({ count: folded.length }, { one: part`${{ count: folded.length }} action`, other: part`${{ count: folded.length }} actions` })}`;
  return (
    <View className="gap-1.5 px-2">
      {folded.length > 0 ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={[count, labels].filter(Boolean).join(", ")}
            accessibilityState={{ expanded: open }}
            hitSlop={8}
            onPress={() => setOpen((value) => !value)}
            className="flex-row items-center gap-1.5 active:opacity-60"
          >
            <SymbolView
              name={open ? "chevron.down" : "chevron.right"}
              size={12}
              tintColorClassName="accent-foreground-muted"
            />
            <Text textRole="label" className="shrink-0 font-t3-medium text-foreground-muted">
              {count}
            </Text>
            <Text
              textRole="label"
              numberOfLines={1}
              className="min-w-0 flex-1 text-foreground-muted"
            >
              {labels}
            </Text>
          </Pressable>
          {open ? <EventList events={folded} /> : null}
        </>
      ) : null}
      {shown.length > 0 ? <EventList events={shown} /> : null}
    </View>
  );
}

function EventList({ events }: { readonly events: ReadonlyArray<IntegrationTimelineEntry> }) {
  return (
    <View className="ml-1 gap-1.5 border-l border-border pl-3">
      {events.map((event, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- a tail of an append-only timeline
        <View key={index} className="flex-row items-baseline gap-2">
          <Text textRole="label" numberOfLines={1} className="w-16 text-foreground-muted">
            {event.label}
          </Text>
          <Text
            textRole="label"
            numberOfLines={1}
            className="min-w-0 flex-1 font-mono text-foreground-secondary"
          >
            {event.text}
          </Text>
        </View>
      ))}
    </View>
  );
}

function ReplyBox({
  environmentId,
  integration,
  action,
  item,
  onNotice,
}: {
  readonly environmentId: EnvironmentId;
  readonly integration: string;
  readonly action: IntegrationAction;
  readonly item: IntegrationItem;
  readonly onNotice: (message: string | null) => void;
}) {
  const gt = useGT();
  const { run, allowed } = useIntegrationAction(environmentId, integration);
  const fields = action.fields ?? [];
  const [draft, setDraft] = useState("");
  const [values, setValues] = useState(() => initialIntegrationValues(fields));
  const [sending, setSending] = useState(false);
  const text = draft.trim();
  const ready = text.length > 0 && integrationValuesReady(fields, values);

  if (!allowed(action)) {
    return (
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        <T>This connection can read this but is not allowed to reply.</T>
      </Text>
    );
  }
  const submit = async () => {
    if (!ready || sending) return;
    setSending(true);
    onNotice(null);
    const result = await run(action, {
      ref: item.ref,
      text,
      ...(fields.length > 0 ? { values } : {}),
    });
    setSending(false);
    if (result === null) return;
    setDraft("");
    if (result.message) onNotice(result.message);
  };
  const label = gt({
    context:
      "placeholder of a message box; {action} is a verb such as Message, {name} is who it goes to",
  })`${{ action: action.title }} ${{ name: item.title }}`;
  return (
    <View className="gap-2">
      <IntegrationFieldList
        fields={fields}
        values={values}
        disabled={sending}
        onChange={(name, value) => setValues((current) => ({ ...current, [name]: value }))}
      />
      <AppTextInput
        multiline
        value={draft}
        editable={!sending}
        onChangeText={setDraft}
        placeholder={label}
        accessibilityLabel={label}
        textAlignVertical="top"
        className="max-h-40"
      />
      {action.hint ? (
        <Text textRole="label" className="px-2 text-foreground-muted">
          {action.hint}
        </Text>
      ) : null}
      <Button
        tone="primary"
        icon="arrow.up"
        loading={sending}
        disabled={!ready}
        label={gt({ context: "button: send a message" })`Send`}
        onPress={() => void submit()}
      />
    </View>
  );
}
