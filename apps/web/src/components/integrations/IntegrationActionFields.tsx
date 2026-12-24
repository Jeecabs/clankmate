import {
  initialIntegrationValues,
  integrationValuesReady,
} from "@t3tools/client-runtime/state/integrations-logic";
import type { IntegrationAction, IntegrationActionField } from "@t3tools/contracts/integration";
import { T } from "gt-react";
import { useId, useState } from "react";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";

export type IntegrationValues = Readonly<Record<string, string>>;

/** One control for something an action asks: a select for a choice, a text box otherwise. */
export function IntegrationFieldControl({
  field,
  value,
  onChange,
  id,
  compact = false,
}: {
  readonly field: IntegrationActionField;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly id?: string;
  /** In a message box's row, where the field's label is its accessible name only. */
  readonly compact?: boolean;
}) {
  if (field.type === "choice") {
    const options = field.options ?? [];
    return (
      <Select
        value={value}
        onValueChange={(next) => {
          if (next !== null) onChange(next);
        }}
      >
        <SelectTrigger
          id={id}
          aria-label={field.label}
          {...(compact ? { size: "sm" as const, className: "w-auto min-w-24" } : {})}
        >
          <SelectValue>
            {options.find((option) => option.value === value)?.label ?? field.label}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    );
  }
  const shared = {
    id,
    value,
    placeholder: field.placeholder ?? (compact ? field.label : undefined),
    "aria-label": field.label,
    required: field.required === true,
  };
  return field.multiline === true ? (
    <Textarea {...shared} rows={3} onChange={(event) => onChange(event.target.value)} />
  ) : (
    <Input
      {...shared}
      {...(compact ? { size: "sm" as const } : {})}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

/**
 * Asks what an action needs before it runs. The title and every label are the integration's own
 * wording; the answers go back to it as the action's arguments.
 */
export function IntegrationActionDialog({
  action,
  onSubmit,
  onCancel,
}: {
  /** The action being asked about, or null while nothing is. */
  readonly action: IntegrationAction | null;
  readonly onSubmit: (values: IntegrationValues) => void;
  readonly onCancel: () => void;
}) {
  return (
    <Dialog
      open={action !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogPopup className="max-w-md">
        {action === null ? null : (
          // Keyed so each action starts from its own defaults.
          <ActionForm key={action.id} action={action} onSubmit={onSubmit} onCancel={onCancel} />
        )}
      </DialogPopup>
    </Dialog>
  );
}

function ActionForm({
  action,
  onSubmit,
  onCancel,
}: {
  readonly action: IntegrationAction;
  readonly onSubmit: (values: IntegrationValues) => void;
  readonly onCancel: () => void;
}) {
  const formId = useId();
  const fields = action.fields ?? [];
  const [values, setValues] = useState(() => initialIntegrationValues(fields));
  const ready = integrationValuesReady(fields, values);
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onSubmit(values);
      }}
    >
      <DialogHeader>
        <DialogTitle>{action.title}</DialogTitle>
        {(action.confirm ?? action.hint) ? (
          <DialogDescription>{action.confirm ?? action.hint}</DialogDescription>
        ) : null}
      </DialogHeader>
      <DialogPanel scrollFade={false}>
        <div className="grid gap-4">
          {fields.map((field) => (
            <div key={field.name} className="grid gap-1.5">
              <Label htmlFor={`${formId}-${field.name}`}>{field.label}</Label>
              <IntegrationFieldControl
                id={`${formId}-${field.name}`}
                field={field}
                value={values[field.name] ?? ""}
                onChange={(value) => setValues((current) => ({ ...current, [field.name]: value }))}
              />
            </div>
          ))}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          <T>Cancel</T>
        </Button>
        <Button
          type="submit"
          variant={action.kind === "remove" ? "destructive" : "default"}
          disabled={!ready}
        >
          {action.title}
        </Button>
      </DialogFooter>
    </form>
  );
}
