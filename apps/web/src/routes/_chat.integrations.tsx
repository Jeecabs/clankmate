import { createFileRoute } from "@tanstack/react-router";

import {
  IntegrationsPage,
  type IntegrationsSearch,
} from "../components/integrations/IntegrationsPage";

const text = (value: unknown, max: number) =>
  typeof value === "string" && value.length > 0 ? value.slice(0, max) : undefined;

export const Route = createFileRoute("/_chat/integrations")({
  validateSearch: (raw: Record<string, unknown>): IntegrationsSearch => {
    const env = text(raw.env, 200);
    const id = text(raw.id, 40);
    const view = text(raw.view, 64);
    const item = text(raw.item, 200);
    return {
      ...(env === undefined ? {} : { env }),
      ...(id === undefined ? {} : { id }),
      ...(view === undefined ? {} : { view }),
      ...(item === undefined ? {} : { item }),
    };
  },
  component: IntegrationsPage,
});
