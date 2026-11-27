import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as UrlParams from "effect/http/UrlParams";

export const layer = Layer.mergeAll(
  // Outbound requests reach the relay, T3 Connect and third-party APIs; send them no trace ids.
  Layer.succeed(HttpClient.TracerPropagationEnabled, false),
  Layer.effect(
    Headers.CurrentRedactedNames,
    // `expo-session` carries the `eas login` session secret on Expo API requests.
    Effect.map(Headers.CurrentRedactedNames, (names) => [...names, "dpop", "expo-session"]),
  ),
  Layer.effect(
    UrlParams.CurrentRedactedNames,
    // Socket tickets and proofs, pairing tokens, and OAuth codes travel in query strings.
    Effect.map(UrlParams.CurrentRedactedNames, (names) => [
      ...names,
      "wsTicket",
      "dpop",
      "token",
      "pairingUrl",
      "code",
      "state",
      "challenge",
    ]),
  ),
);
