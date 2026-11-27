import { createFileRoute } from "@tanstack/react-router";

import { IntercomPage, type IntercomSearch } from "../components/intercom/IntercomPage";

export const Route = createFileRoute("/_chat/intercom")({
  validateSearch: (raw: Record<string, unknown>): IntercomSearch => ({
    ...(typeof raw.env === "string" && raw.env ? { env: raw.env.slice(0, 200) } : {}),
    ...(typeof raw.session === "string" && raw.session
      ? { session: raw.session.slice(0, 200) }
      : {}),
  }),
  component: IntercomPage,
});
