import {
  DesktopAppleSpeechResultSchema,
  DesktopAppleSpeechTranscribeInputSchema,
} from "@t3tools/contracts/ipc";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";

import * as AppleSpeech from "../../speech/AppleSpeech.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const appleSpeechAvailable = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.APPLE_SPEECH_AVAILABLE_CHANNEL,
  payload: Schema.Void,
  result: Schema.Array(Schema.String),
  handler: Effect.fn("desktop.ipc.appleSpeech.available")(function* () {
    return yield* (yield* AppleSpeech.AppleSpeech).supportedLocales;
  }),
});

export const appleSpeechPrepare = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.APPLE_SPEECH_PREPARE_CHANNEL,
  payload: Schema.String.check(Schema.isMaxLength(64)),
  result: DesktopAppleSpeechResultSchema,
  handler: Effect.fn("desktop.ipc.appleSpeech.prepare")(function* (locale) {
    return yield* (yield* AppleSpeech.AppleSpeech).prepare(locale);
  }),
});

export const appleSpeechTranscribe = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.APPLE_SPEECH_TRANSCRIBE_CHANNEL,
  payload: DesktopAppleSpeechTranscribeInputSchema,
  result: DesktopAppleSpeechResultSchema,
  handler: Effect.fn("desktop.ipc.appleSpeech.transcribe")(function* ({ locale, pcm }) {
    return yield* (yield* AppleSpeech.AppleSpeech).transcribe(locale, pcm);
  }),
});

const VOICE_DIAGNOSTIC_MAX_CHARS = 64 * 1024;

export const writeVoiceDiagnostic = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.WRITE_VOICE_DIAGNOSTIC_CHANNEL,
  payload: Schema.String.check(Schema.isMaxLength(VOICE_DIAGNOSTIC_MAX_CHARS)),
  result: Schema.NullOr(Schema.String),
  handler: Effect.fn("desktop.ipc.appleSpeech.writeVoiceDiagnostic")(function* (dump) {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const fileSystem = yield* FileSystem.FileSystem;
    const logPath = environment.path.join(environment.logDir, "voice-diagnostics.log");
    return yield* fileSystem.makeDirectory(environment.logDir, { recursive: true }).pipe(
      Effect.andThen(fileSystem.writeFileString(logPath, `${dump}\n\n`, { flag: "a" })),
      Effect.tap(() => Effect.logWarning("Dictation diagnostic dump written", { logPath })),
      Effect.as(logPath),
      Effect.catch((cause) =>
        Effect.logWarning("Failed to write dictation diagnostic dump", { logPath, cause }).pipe(
          Effect.as(null),
        ),
      ),
    );
  }),
});
