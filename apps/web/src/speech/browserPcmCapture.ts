import {
  VoiceTranscriptionError,
  type PreparedVoiceTranscription,
  type VoiceRecorder,
  type VoiceStreamingSession,
  type VoiceInputFailure,
  type VoiceTranscriptionOptions,
  recordVoiceInputDiagnostic,
} from "@t3tools/client-runtime/voice-input";
import * as Schema from "effect/Schema";
import { requestMicrophone } from "./requestMicrophone";
import workletUrl from "./pcmWorklet.ts?worker&url";
import { msg } from "gt-react";
import {
  messageFromError,
  translatableError,
  translatableMessage,
} from "@t3tools/client-runtime/errors";

const isVoiceTranscriptionError = Schema.is(VoiceTranscriptionError);

/** A track can mute for a moment (a device renegotiating) and recover with the take intact. */
const MUTE_GRACE_MS = 1_000;

export interface BrowserCaptureStats {
  readonly microphoneId: string;
  readonly sampleRate: number | null;
  readonly chunkCount: number;
  readonly totalSamples: number;
  readonly peakLevel: number;
  readonly durationMs: number;
  readonly usedStreaming: boolean;
}

let lastBrowserCaptureStats: BrowserCaptureStats | null = null;

export function getLastBrowserCaptureStats(): BrowserCaptureStats | null {
  return lastBrowserCaptureStats;
}

type PreparedBrowserTranscription = PreparedVoiceTranscription & {
  readonly streaming?: VoiceStreamingSession & { readonly feed: (pcm: Float32Array) => void };
};

export function createBrowserPcmCapture(
  input: {
    readonly getMicrophoneId: () => string | Promise<string>;
    readonly onLevel: (level: number) => void;
    readonly onError: (failure: VoiceInputFailure) => void;
  },
  prepare: (
    options: VoiceTranscriptionOptions,
    canStream: () => boolean,
    /** Settles once audio flows, or once it never will; `canStream` tells which. */
    recording: Promise<void>,
  ) => Promise<PreparedBrowserTranscription>,
) {
  let stream: MediaStream | undefined;
  let recordingUri: string | null = null;
  let chunks: Float32Array<ArrayBuffer>[] = [];
  let audioContext: AudioContext | undefined;
  let worklet: AudioWorkletNode | undefined;
  let signal: AbortSignal | undefined;
  let stopAcceptingAudio: (() => void) | undefined;
  let feed: ((pcm: Float32Array) => void) | undefined;
  let recordingStarted: (() => void) | undefined;
  let muteTimeout: ReturnType<typeof setTimeout> | undefined;
  let checkingMute = false;
  let onRecord: (() => void) | undefined;
  let stopped:
    | { readonly resolve: () => void; readonly reject: (error: Error) => void }
    | undefined;
  let captureMicrophoneId = "";
  let captureSampleRate: number | null = null;
  let captureChunkCount = 0;
  let captureTotalSamples = 0;
  let capturePeakLevel = 0;
  let captureStartedAt = 0;
  let captureUsedStreaming = false;

  const snapshotCaptureStats = (): BrowserCaptureStats => ({
    microphoneId: captureMicrophoneId || "system-default",
    sampleRate: captureSampleRate,
    chunkCount: captureChunkCount,
    totalSamples: captureTotalSamples,
    peakLevel: Math.round(capturePeakLevel * 10_000) / 10_000,
    durationMs: captureStartedAt > 0 ? Math.max(0, Date.now() - captureStartedAt) : 0,
    usedStreaming: captureUsedStreaming,
  });

  const cleanupCapture = () => {
    clearTimeout(muteTimeout);
    muteTimeout = undefined;
    checkingMute = false;
    onRecord = undefined;
    worklet?.disconnect();
    worklet?.port.close();
    worklet = undefined;
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    void audioContext?.close();
    audioContext = undefined;
    stopped?.resolve();
    stopped = undefined;
    chunks = [];
    stopAcceptingAudio?.();
    stopAcceptingAudio = undefined;
    feed = undefined;
    recordingStarted?.();
    recordingStarted = undefined;
    input.onLevel(0);
  };

  const recorder: VoiceRecorder = {
    get uri() {
      return recordingUri;
    },
    prepareToRecordAsync: async (captureSignal = signal) => {
      if (!captureSignal) throw translatableError(msg("Voice transcription is not prepared."));
      signal = captureSignal;
      captureSignal.throwIfAborted();
      if (recordingUri) URL.revokeObjectURL(recordingUri);
      recordingUri = null;
      chunks = [];
      captureMicrophoneId = "";
      captureSampleRate = null;
      captureChunkCount = 0;
      captureTotalSamples = 0;
      capturePeakLevel = 0;
      captureStartedAt = 0;
      captureUsedStreaming = false;
      const microphoneId = await input.getMicrophoneId();
      captureMicrophoneId = microphoneId;
      captureSignal.throwIfAborted();
      recordVoiceInputDiagnostic({
        kind: "capture",
        source: "browserPcmCapture",
        eventDetail: "requesting microphone",
        data: { microphoneId: microphoneId || "system-default" },
      });
      const captured = await new Promise<MediaStream>((resolve, reject) => {
        const onAbort = () => reject(captureSignal.reason);
        const permission = requestMicrophone(microphoneId, captureSignal);
        captureSignal.addEventListener("abort", onAbort, { once: true });
        void permission.then(
          (media) => {
            captureSignal.removeEventListener("abort", onAbort);
            if (captureSignal.aborted) media.getTracks().forEach((track) => track.stop());
            else resolve(media);
          },
          (error: unknown) => {
            captureSignal.removeEventListener("abort", onAbort);
            reject(error);
          },
        );
      });
      if (captureSignal.aborted) {
        captured.getTracks().forEach((track) => track.stop());
        captureSignal.throwIfAborted();
      }
      stream = captured;
      try {
        const onTrackSilenced = () => {
          clearTimeout(muteTimeout);
          muteTimeout = undefined;
          checkingMute = false;
          if (captureSignal.aborted) return;
          input.onError({
            ...translatableMessage(msg("The microphone disconnected.")),
            code: "microphone-disconnected",
          });
        };
        let recording = false;
        const onTrackMuted = () => {
          // Until recording starts no samples arrive that could show the flag is wrong.
          if (!recording || muteTimeout !== undefined) return;
          muteTimeout = setTimeout(() => {
            muteTimeout = undefined;
            checkingMute = true;
            // Only the audio thread knows when sound was captured; a busy page gets chunks late.
            // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
            worklet?.port.postMessage("check-sound");
          }, MUTE_GRACE_MS);
        };
        onRecord = () => {
          recording = true;
          // No event fires for a state the track already had.
          if (captured.getTracks().some((track) => track.muted)) onTrackMuted();
        };
        for (const track of captured.getTracks()) {
          track.addEventListener("ended", onTrackSilenced, { once: true });
          // A muted track stays live and usually delivers only silence, but Windows can flag a
          // microphone that still delivers sound.
          track.addEventListener("mute", onTrackMuted);
          track.addEventListener("unmute", () => {
            clearTimeout(muteTimeout);
            muteTimeout = undefined;
            checkingMute = false;
          });
          if (track.readyState === "ended") onTrackSilenced();
        }
        const context = new AudioContext();
        audioContext = context;
        captureSampleRate = context.sampleRate;
        await context.audioWorklet.addModule(workletUrl);
        captureSignal.throwIfAborted();
        const node = new AudioWorkletNode(context, "t3-pcm-capture", { channelCount: 1 });
        worklet = node;
        node.port.onmessage = ({
          data,
        }: MessageEvent<Float32Array<ArrayBuffer> | number | "stopped" | "sound" | "silence">) => {
          if (captureSignal.aborted) return;
          if (data === "sound" || data === "silence") {
            if (checkingMute && data === "silence") onTrackSilenced();
            checkingMute = false;
            return;
          }
          if (data === "stopped") {
            stopped?.resolve();
            return;
          }
          if (typeof data === "number") {
            if (data > capturePeakLevel) capturePeakLevel = data;
            input.onLevel(data);
            return;
          }
          captureChunkCount += 1;
          captureTotalSamples += data.length;
          if (feed) {
            captureUsedStreaming = true;
            feed(data);
          } else {
            chunks.push(data);
          }
        };
        node.onprocessorerror = () => {
          recordVoiceInputDiagnostic({
            kind: "error",
            source: "browserPcmCapture",
            eventDetail: "AudioWorklet processor error",
            data: { ...snapshotCaptureStats(), contextState: context.state },
          });
          const error = translatableError(msg("Microphone processing failed."));
          stopped?.reject(error);
          input.onError({ ...messageFromError(error), code: "microphone-failed" });
        };
        context.createMediaStreamSource(captured).connect(node);
        // The processor emits silence, keeping the graph active without microphone playback.
        node.connect(context.destination);
        await context.resume();
        captureSignal.throwIfAborted();
        recordVoiceInputDiagnostic({
          kind: "capture",
          source: "browserPcmCapture",
          eventDetail: "audio graph running",
          data: {
            sampleRate: context.sampleRate,
            contextState: context.state,
            tracks: captured.getTracks().map((t) => ({
              label: t.label,
              readyState: t.readyState,
              muted: t.muted,
              enabled: t.enabled,
            })),
          },
        });
        // Registered after resume so only a context that later leaves "running" is reported;
        // the identity check skips the "closed" change from our own cleanup.
        context.addEventListener("statechange", () => {
          if (audioContext !== context || context.state === "running") return;
          recordVoiceInputDiagnostic({
            kind: "error",
            source: "browserPcmCapture",
            eventDetail: `AudioContext left running state (${context.state})`,
            data: { ...snapshotCaptureStats(), contextState: context.state },
          });
          const error = translatableError(msg("Microphone processing failed."));
          stopped?.reject(error);
          input.onError({ ...messageFromError(error), code: "microphone-failed" });
        });
      } catch (error) {
        recordVoiceInputDiagnostic({
          kind: "error",
          source: "browserPcmCapture",
          eventDetail: `prepareToRecordAsync failed: ${error instanceof Error ? error.message : String(error)}`,
          data: { ...snapshotCaptureStats() },
        });
        cleanupCapture();
        throw error;
      }
    },
    record: () => {
      captureStartedAt = Date.now();
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
      worklet?.port.postMessage("start");
      onRecord?.();
      recordingStarted?.();
      recordingStarted = undefined;
    },
    stop: async () => {
      if (!worklet) return;
      if (signal?.aborted) {
        cleanupCapture();
        return;
      }
      const pending = new Promise<void>((resolve, reject) => {
        stopped = { resolve, reject };
      });
      const timeout = setTimeout(
        () => stopped?.reject(translatableError(msg("Microphone capture did not stop."))),
        5_000,
      );
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
      worklet.port.postMessage("stop");
      try {
        await pending;
        if (!feed && chunks.length) {
          const blob = new Blob(chunks, { type: "application/octet-stream" });
          recordingUri = URL.createObjectURL(blob);
        }
        const stats = snapshotCaptureStats();
        lastBrowserCaptureStats = stats;
        recordVoiceInputDiagnostic({
          kind: "capture",
          source: "browserPcmCapture",
          eventDetail: "capture stopped",
          data: { ...stats, hasRecordingUri: Boolean(recordingUri) },
        });
      } finally {
        clearTimeout(timeout);
        cleanupCapture();
      }
    },
  };

  return {
    recorder,
    cancelRecording: cleanupCapture,
    deleteRecording: (uri: string) => {
      URL.revokeObjectURL(uri);
      if (recordingUri === uri) recordingUri = null;
    },
    transcriber: {
      prepare: async (options: VoiceTranscriptionOptions): Promise<PreparedVoiceTranscription> => {
        signal = options.signal;
        let acceptingAudio = true;
        stopAcceptingAudio = () => {
          acceptingAudio = false;
        };
        const canStream = () => acceptingAudio && !options.signal.aborted;
        const recording = Promise.withResolvers<void>();
        recordingStarted = recording.resolve;
        options.signal.addEventListener("abort", () => recording.resolve(), { once: true });
        let streaming: VoiceStreamingSession | undefined;
        let destination: PreparedBrowserTranscription | undefined;
        const pending = prepare(options, canStream, recording.promise)
          .then((prepared) => {
            options.signal.throwIfAborted();
            destination = prepared;
            if (canStream() && prepared.streaming) {
              streaming = prepared.streaming;
              feed = prepared.streaming.feed;
              for (const chunk of chunks) feed(chunk);
              chunks = [];
            }
            return prepared;
          })
          .catch((cause: unknown) => {
            const error = new VoiceTranscriptionError({
              code: "preparation-failed",
              ...(isVoiceTranscriptionError(cause)
                ? messageFromError(cause)
                : translatableMessage(msg("Could not prepare voice transcription."))),
              cause,
            });
            if (canStream()) input.onError(messageFromError(error));
            throw error;
          });
        void pending.catch(() => {});
        return {
          get locale() {
            return destination?.locale ?? "auto";
          },
          get streaming() {
            return streaming;
          },
          async transcribe(uri, transcriptionOptions) {
            const prepared = await pending;
            return prepared.transcribe(uri, transcriptionOptions);
          },
        };
      },
    },
  };
}
