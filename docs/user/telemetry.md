# Usage data and diagnostics

This build of T3 Code sends no telemetry. The server, desktop app, web app, and mobile app send no product usage events, install or device identifiers, crash reports, connection traces, or agent feedback reports. There is nothing to opt out of.

Diagnostics stay on your machine: the server's trace file, **Settings → Maintenance → Diagnostics**, and `t3 trace` read local data only.

## What still leaves your machine

- **Your providers.** Prompts and code go from your machine to the coding agents you configure, under their own terms.
- **T3 Connect**, if you link this machine. The relay coordinates the link, and **Settings → Sharing & access → Publish agent activity** sends project and thread titles, model names, and turn status to it for [mobile notifications and live activities](./mobile-notifications.md). Turn it off on the host if you don't want it.
- **Update checks.** The desktop app, server, and provider installers check GitHub and npm for new versions. They send no install or device identifier.

## Export diagnostics to your own OpenTelemetry receiver

Open **Settings → Maintenance → Diagnostics** (per environment) and enter OTLP HTTP endpoints (e.g. `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to verify connectivity. Nothing is exported until you enter an endpoint.

`T3CODE_OTLP_*_URL` and standard `OTEL_EXPORTER_OTLP_*` env vars override saved settings (use `T3CODE_OTLP_HEADERS` / `T3CODE_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents for auth and protobuf). Saved endpoints are sent without headers (neither `T3CODE_OTLP_HEADERS` nor `OTEL_EXPORTER_OTLP_*HEADERS`). For a collector that needs auth headers, set its endpoint with `T3CODE_OTLP_*_URL` plus `T3CODE_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`.
