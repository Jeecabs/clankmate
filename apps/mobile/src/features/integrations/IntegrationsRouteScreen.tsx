import { useNavigation } from "@react-navigation/native";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import { T, useGT, useMessages, plural, part } from "gt-react-native";
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ListRow } from "../../components/ui/ListRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { integrationEnvironment } from "../../state/integrations";
import { useEnvironmentQuery } from "../../state/query";
import { useSettingsEnvironmentMenu } from "../settings/components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import {
  useSettingsEnvironmentFilter,
  type SettingsTarget,
} from "../settings/settings-environment-filter";
import { integrationStateLabel, integrationSymbol } from "./IntegrationParts";

/** The integrations on each environment in scope, with where each one stands. */
export function IntegrationsRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { availableTargets, selectedTargets } = useSettingsEnvironmentFilter();
  const environmentMenu = useSettingsEnvironmentMenu();
  return (
    <SettingsScreen title={gt`Integrations`} menus={[environmentMenu]}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {selectedTargets.length > 0 ? (
          selectedTargets.map((environment) => (
            <EnvironmentIntegrations key={environment.environmentId} environment={environment} />
          ))
        ) : (
          <Text className="px-2 text-base text-foreground-muted">
            {availableTargets.length === 0
              ? gt`Connect an environment to see the integrations on its machine.`
              : gt`No environments match these filters. Change the filter above.`}
          </Text>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function EnvironmentIntegrations({ environment }: { readonly environment: SettingsTarget }) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const environmentId = environment.environmentId;
  const query = useEnvironmentQuery(integrationEnvironment.snapshot({ environmentId, input: {} }));
  const integrations = query.data?.integrations;
  return (
    <SettingsSection
      title={environment.label}
      titleIcon={
        <EnvironmentMachineSymbol
          kind={resolveEnvironmentMachineKind(environment.serverConfig)}
          size={16}
          tintColorClassName={
            Platform.OS === "android" ? "accent-primary" : "accent-foreground-muted"
          }
        />
      }
    >
      {integrations === undefined ? (
        <Text className="p-4 text-base text-foreground-muted">
          {query.error === null ? (
            <T>Loading integrations…</T>
          ) : (
            <T>This server may be too old to run integrations.</T>
          )}
        </Text>
      ) : integrations.length === 0 ? (
        <Text className="p-4 text-base text-foreground-muted">
          <T>
            No integrations. Add a manifest to the integrations folder on this machine, then restart
            the server.
          </T>
        </Text>
      ) : (
        integrations.map((summary) => (
          <ListRow
            key={summary.id}
            icon={integrationSymbol(summary.icon)}
            label={summary.name}
            description={summary.description}
            detail={
              summary.state === "ready" && summary.inbox.length > 0
                ? gt({
                    context: "how many items of an integration want the person's attention",
                  })`${plural({ count: summary.inbox.length }, { one: part`${{ count: summary.inbox.length }} waiting`, other: part`${{ count: summary.inbox.length }} waiting` })}`
                : m(integrationStateLabel(summary.state))
            }
            onPress={() =>
              navigation.navigate("SettingsIntegration", {
                environmentId,
                integration: summary.id,
              })
            }
          />
        ))
      )}
    </SettingsSection>
  );
}
