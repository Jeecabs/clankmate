import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  groupIntegrationItems,
  hasIntegrationSetup,
  placeIntegrationActions,
  type IntegrationItemGroup,
} from "@t3tools/client-runtime/state/integrations-logic";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  IntegrationAction,
  IntegrationItem,
  IntegrationSummary,
  IntegrationView,
} from "@t3tools/contracts/integration";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { RowPressable } from "../../components/ui/RowPressable";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { integrationEnvironment } from "../../state/integrations";
import { useEnvironmentQuery } from "../../state/query";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { Facts, itemSymbol, Since, StatusDot } from "./IntegrationParts";
import { IntegrationSetupSection } from "./IntegrationSetupSection";
import { useIntegrationAction } from "./useIntegrationAction";

/** One integration: what wants the person, its lists, its own pages and its setup. */
export function IntegrationRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly integration: string;
}>) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { environmentId, integration } = route.params;
  const query = useEnvironmentQuery(integrationEnvironment.snapshot({ environmentId, input: {} }));
  const summary = query.data?.integrations.find((entry) => entry.id === integration) ?? null;
  return (
    <SettingsScreen title={summary?.name ?? gt`Integration`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {summary !== null ? (
          summary.state === "ready" ? (
            <ReadyIntegration key={summary.id} environmentId={environmentId} summary={summary} />
          ) : (
            <UnreadyIntegration environmentId={environmentId} summary={summary} />
          )
        ) : query.data === null && query.error === null ? (
          <AppActivityIndicator className="my-12" colorClassName="accent-icon" />
        ) : (
          <EmptyState
            variant="plain"
            title={gt`That integration is not on this machine`}
            detail={query.error ?? gt`Go back to see the ones that are.`}
          />
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

// The setup screen stays up through the work it started, so its progress is not cut short.
function UnreadyIntegration({
  environmentId,
  summary,
}: {
  readonly environmentId: EnvironmentId;
  readonly summary: IntegrationSummary;
}) {
  const gt = useGT();
  const detail =
    summary.state === "failed"
      ? (summary.message ?? gt`Its program started and then stopped answering.`)
      : summary.state === "setup"
        ? (summary.message ?? summary.description)
        : summary.description;
  return (
    <>
      <View className="gap-1 px-2">
        <Text textRole="title" className="font-t3-bold text-foreground">
          {summary.state === "missing"
            ? gt`${{ name: summary.name }} is not installed`
            : summary.state === "starting"
              ? gt`Starting ${{ name: summary.name }}`
              : summary.state === "failed"
                ? gt`${{ name: summary.name }} is not working`
                : gt`Finish setting up ${{ name: summary.name }}`}
        </Text>
        {detail ? (
          <Text textRole="body" className="text-foreground-muted">
            {detail}
          </Text>
        ) : null}
      </View>
      {summary.state === "starting" ? (
        <AppActivityIndicator className="my-6" colorClassName="accent-icon" />
      ) : (
        <IntegrationSetupSection environmentId={environmentId} summary={summary} />
      )}
    </>
  );
}

function ReadyIntegration({
  environmentId,
  summary,
}: {
  readonly environmentId: EnvironmentId;
  readonly summary: IntegrationSummary;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { ask, form, allowed } = useIntegrationAction(environmentId, summary.id);
  // The line an action answered with, such as how many messages it cleared.
  const [notice, setNotice] = useState<string | null>(null);
  const places = placeIntegrationActions(summary.actions);
  const lists = summary.views.filter((view) => view.layout === "list" && !view.inbox);
  const customs = summary.views.filter((view) => view.layout === "custom");
  const buttons = places.pageButtons.filter(allowed);
  const press = async (action: IntegrationAction) => {
    const result = await ask(action);
    if (result?.message) setNotice(result.message);
  };
  const open = (ref: string) =>
    navigation.navigate("SettingsIntegrationItem", {
      environmentId,
      integration: summary.id,
      itemRef: ref,
    });
  return (
    <>
      {summary.description || summary.message ? (
        <View className="gap-1 px-2">
          {summary.description ? (
            <Text textRole="body" className="text-foreground-muted">
              {summary.description}
            </Text>
          ) : null}
          {summary.message ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {summary.message}
            </Text>
          ) : null}
        </View>
      ) : null}
      {notice ? <Notice message={notice} onDismiss={() => setNotice(null)} /> : null}
      {buttons.length > 0 ? (
        <View className="flex-row flex-wrap gap-2">
          {buttons.map((action) => (
            <Button
              key={action.id}
              size="compact"
              label={action.title}
              onPress={() => void press(action)}
            />
          ))}
        </View>
      ) : null}
      {form}
      {summary.inbox.length > 0 ? (
        <Inbox summary={summary} places={places} allowed={allowed} onRun={press} onOpen={open} />
      ) : null}
      {lists.map((view) => (
        <ListView
          key={view.id}
          environmentId={environmentId}
          integration={summary.id}
          view={view}
          // One list needs no heading: the page is already about it.
          titled={lists.length > 1}
          onOpen={open}
        />
      ))}
      {customs.length > 0 ? (
        <ListSection title={gt({ context: "heading: an integration's own pages" })`Pages`}>
          {customs.map((view) => (
            <ListRow
              key={view.id}
              label={view.title}
              onPress={() =>
                navigation.navigate("SettingsIntegrationView", {
                  environmentId,
                  integration: summary.id,
                  view: view.id,
                  title: view.title,
                })
              }
            />
          ))}
        </ListSection>
      ) : null}
      {hasIntegrationSetup(summary) ? (
        <IntegrationSetupSection
          environmentId={environmentId}
          summary={summary}
          title={gt({ context: "heading: install and setup options" })`Setup`}
        />
      ) : null}
    </>
  );
}

/** What wants the person's attention. The one place on the page that asks for it. */
function Inbox({
  summary,
  places,
  allowed,
  onRun,
  onOpen,
}: {
  readonly summary: IntegrationSummary;
  readonly places: ReturnType<typeof placeIntegrationActions>;
  readonly allowed: (action: IntegrationAction) => boolean;
  readonly onRun: (action: IntegrationAction) => Promise<void>;
  readonly onOpen: (ref: string) => void;
}) {
  const gt = useGT();
  const inboxes = summary.views.filter((view) => view.inbox);
  const acknowledge = inboxes
    .map((view) => places.acknowledge.get(view.id))
    .find((action): action is IntegrationAction => action !== undefined && allowed(action));
  const openLabel =
    places.reply !== undefined
      ? gt({ context: "button: answer a message" })`Reply`
      : gt({ context: "button: open an item" })`Open`;
  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between gap-3 px-2">
        <Text textRole="footnote" className="shrink font-t3-medium text-foreground-muted">
          {inboxes[0]?.title ?? gt({ context: "heading: things that want attention" })`For you`}
        </Text>
        {acknowledge ? (
          <Button
            size="compact"
            tone="text"
            label={acknowledge.title}
            onPress={() => void onRun(acknowledge)}
          />
        ) : null}
      </View>
      {summary.inbox.map((message) => {
        const body = message.body ?? message.subtitle;
        return (
          <View
            key={message.ref}
            className="gap-2 rounded-2xl border border-border bg-grouped-card px-4 py-3"
          >
            <View className="flex-row items-center gap-2">
              <SymbolView
                name={itemSymbol(message.icon)}
                size={16}
                tintColorClassName="accent-icon"
              />
              <Text
                textRole="body"
                numberOfLines={1}
                className="min-w-0 shrink font-t3-medium text-foreground"
              >
                {message.title}
              </Text>
              {message.note ? (
                <Text textRole="label" className="shrink-0 text-foreground-muted">
                  {message.note}
                </Text>
              ) : null}
              <View className="flex-1" />
              {message.at ? <Since at={message.at} /> : null}
            </View>
            {body ? (
              <Text selectable textRole="body" numberOfLines={12} className="text-foreground">
                {body}
              </Text>
            ) : null}
            <Button
              size="compact"
              label={openLabel}
              accessibilityLabel={`${openLabel}, ${message.title}`}
              onPress={() => onOpen(message.opens ?? message.ref)}
            />
          </View>
        );
      })}
    </View>
  );
}

function ListView({
  environmentId,
  integration,
  view,
  titled,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly integration: string;
  readonly view: IntegrationView;
  readonly titled: boolean;
  readonly onOpen: (ref: string) => void;
}) {
  const page = useEnvironmentQuery(
    integrationEnvironment.view({ environmentId, input: { integration, view: view.id } }),
  );
  const heading = titled ? view.title : page.data?.summary;
  return (
    <View className="gap-3">
      {heading ? (
        <Text textRole="headline" className="px-2 font-t3-medium text-foreground">
          {heading}
        </Text>
      ) : null}
      {page.data === null ? (
        page.error === null ? (
          <AppActivityIndicator className="my-6" colorClassName="accent-icon" />
        ) : (
          <Text textRole="body" className="px-2 text-foreground-muted">
            {page.error}
          </Text>
        )
      ) : page.data.items.length === 0 ? (
        <Text textRole="body" className="px-2 text-foreground-muted">
          {page.data.empty ?? <T>Nothing here yet.</T>}
        </Text>
      ) : (
        groupIntegrationItems(page.data.items).map((group) => (
          <ItemGroup key={group.heading ?? ""} group={group} onOpen={onOpen} />
        ))
      )}
    </View>
  );
}

function ItemGroup({
  group,
  onOpen,
}: {
  readonly group: IntegrationItemGroup;
  readonly onOpen: (ref: string) => void;
}) {
  return (
    <ListSection
      title={group.heading ?? undefined}
      titleIcon={group.tone ? <StatusDot tone={group.tone} /> : undefined}
      trailing={
        group.heading === null ? undefined : (
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {group.items.length}
          </Text>
        )
      }
    >
      {group.items.map((item, index) => (
        <ItemRow
          key={item.ref}
          item={item}
          first={index === 0}
          onPress={() => onOpen(item.opens ?? item.ref)}
        />
      ))}
    </ListSection>
  );
}

function ItemRow({
  item,
  first,
  onPress,
}: {
  readonly item: IntegrationItem;
  readonly first: boolean;
  readonly onPress: () => void;
}) {
  const loud = item.status?.tone === "active" || item.status?.tone === "attention";
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={[item.title, item.status?.label, item.subtitle]
        .filter(Boolean)
        .join(", ")}
      onPress={onPress}
      className={cn("bg-grouped-card", !first && "border-t border-border-subtle")}
    >
      <View className="flex-row items-start gap-3 px-4 py-3">
        <View className="size-6 items-center justify-center">
          <SymbolView name={itemSymbol(item.icon)} size={20} tintColorClassName="accent-icon" />
        </View>
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row items-center gap-2">
            <Text textRole="body" numberOfLines={1} className="min-w-0 shrink text-foreground">
              {item.title}
            </Text>
            {item.count ? (
              <View className="rounded-full bg-primary px-2 py-0.5">
                <Text textRole="label" className="font-t3-medium text-primary-foreground">
                  {item.count}
                </Text>
              </View>
            ) : null}
            <View className="flex-1" />
            {item.at ? <Since at={item.at} /> : null}
          </View>
          {item.subtitle ? (
            <Text
              textRole="footnote"
              numberOfLines={loud ? 2 : 1}
              className={loud ? "text-foreground-secondary" : "text-foreground-muted"}
            >
              {item.subtitle}
            </Text>
          ) : null}
          <Facts facts={item.facts} />
        </View>
        <View className="h-6 justify-center">
          <SymbolView
            name="chevron.right"
            size={16}
            tintColorClassName="accent-chevron"
            type="monochrome"
            weight="semibold"
          />
        </View>
      </View>
    </RowPressable>
  );
}
