import {
  initialIntegrationValues,
  integrationValuesReady,
} from "@t3tools/client-runtime/state/integrations-logic";
import type { IntegrationAction, IntegrationActionField } from "@t3tools/contracts/integration";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { SegmentedControl } from "../../components/ui/SegmentedControl";

export type IntegrationValues = Readonly<Record<string, string>>;

// More options than this no longer fit side by side on a phone, so they become rows.
const SEGMENTS_MAX = 4;

/** One control for something an action asks: segments or rows for a choice, a text box otherwise. */
export function IntegrationFieldControl({
  field,
  value,
  onChange,
  disabled = false,
}: {
  readonly field: IntegrationActionField;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly disabled?: boolean;
}) {
  if (field.type === "choice") {
    const options = field.options ?? [];
    if (options.length <= SEGMENTS_MAX) {
      return (
        <SegmentedControl
          size="compact"
          role="button"
          options={options.map((option) => ({
            value: option.value,
            label: option.label,
            accessibilityLabel: `${field.label}, ${option.label}`,
          }))}
          selected={value}
          onSelect={onChange}
        />
      );
    }
    return (
      <View accessibilityRole="radiogroup" className="overflow-hidden rounded-2xl">
        {options.map((option, index) => (
          <ListChoiceRow
            key={option.value}
            label={option.label}
            selected={option.value === value}
            separated={index > 0}
            disabled={disabled}
            onPress={() => onChange(option.value)}
          />
        ))}
      </View>
    );
  }
  return (
    <AppTextInput
      value={value}
      editable={!disabled}
      onChangeText={onChange}
      multiline={field.multiline === true}
      placeholder={field.placeholder ?? field.label}
      accessibilityLabel={field.label}
      autoCapitalize="none"
      autoCorrect={field.multiline === true}
      textAlignVertical={field.multiline === true ? "top" : undefined}
      className={field.multiline === true ? "max-h-40" : undefined}
    />
  );
}

/** An action's fields, each under its label. */
export function IntegrationFieldList({
  fields,
  values,
  onChange,
  disabled,
}: {
  readonly fields: ReadonlyArray<IntegrationActionField>;
  readonly values: IntegrationValues;
  readonly onChange: (name: string, value: string) => void;
  readonly disabled?: boolean;
}) {
  return (
    <>
      {fields.map((field) => (
        <View key={field.name} className="gap-1.5">
          <Text textRole="label" className="px-2 text-foreground-muted">
            {field.label}
          </Text>
          <IntegrationFieldControl
            field={field}
            value={values[field.name] ?? ""}
            disabled={disabled}
            onChange={(value) => onChange(field.name, value)}
          />
        </View>
      ))}
    </>
  );
}

/**
 * Asks what an action needs before it runs, in place under the button that opened it. The title
 * and every label are the integration's own wording; the answers go back to it as arguments.
 */
export function IntegrationActionForm({
  action,
  onSubmit,
  onCancel,
}: {
  readonly action: IntegrationAction;
  readonly onSubmit: (values: IntegrationValues) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const fields = action.fields ?? [];
  const [values, setValues] = useState(() => initialIntegrationValues(fields));
  const description = action.confirm ?? action.hint;
  return (
    <View className="w-full gap-3 rounded-2xl border border-border bg-grouped-card p-4">
      <View className="gap-1">
        <Text textRole="headline" className="font-t3-bold text-foreground">
          {action.title}
        </Text>
        {description ? (
          <Text textRole="footnote" className="text-foreground-muted">
            {description}
          </Text>
        ) : null}
      </View>
      <IntegrationFieldList
        fields={fields}
        values={values}
        onChange={(name, value) => setValues((current) => ({ ...current, [name]: value }))}
      />
      <View className="flex-row flex-wrap justify-end gap-2">
        <Button size="compact" label={gt`Cancel`} onPress={onCancel} />
        <Button
          size="compact"
          tone={action.kind === "remove" ? "danger" : "primary"}
          disabled={!integrationValuesReady(fields, values)}
          label={action.title}
          onPress={() => onSubmit(values)}
        />
      </View>
    </View>
  );
}
