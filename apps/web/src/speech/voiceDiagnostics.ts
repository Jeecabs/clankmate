import {
  emitVoiceInputDiagnosticDump,
  getLastVoiceInputDiagnosticDump,
  registerVoiceInputDiagnosticSink,
  type VoiceInputDiagnosticDump,
  type VoiceInputDiagnosticDumpInput,
} from "@t3tools/client-runtime/voice-input";
import { getMessages, msg } from "gt-react";

import { toastManager } from "../components/ui/toast";

let sinkRegistered = false;
let lastWrittenLogPath: string | null = null;
let lastToastReason: string | null = null;
let lastToastAt = 0;
let latestSnapshotReader: (() => Readonly<Record<string, unknown>>) | null = null;

const SILENT_TOAST_DEDUPE_MS = 1_500;

function writeDumpToConsoleAndDisk(dump: VoiceInputDiagnosticDump): void {
  console.error(`[Clankmate dictation] ${dump.reason}: ${dump.diagnosticNote}\n${dump.text}`);
  if (typeof window === "undefined") return;
  const write = window.desktopBridge?.writeVoiceDiagnostic;
  if (!write) return;
  void write(dump.text)
    .then((logPath) => {
      if (logPath) lastWrittenLogPath = logPath;
    })
    .catch(() => undefined);
}

export function ensureVoiceDiagnosticSink(): void {
  if (sinkRegistered) return;
  sinkRegistered = true;
  registerVoiceInputDiagnosticSink(writeDumpToConsoleAndDisk);
}

export function setLatestVoiceDiagnosticSnapshotReader(
  reader: (() => Readonly<Record<string, unknown>>) | null,
): void {
  latestSnapshotReader = reader;
}

export function readLatestVoiceDiagnosticSnapshot(): Readonly<Record<string, unknown>> | undefined {
  return latestSnapshotReader?.();
}

export function getLastVoiceDiagnosticLogPath(): string | null {
  return lastWrittenLogPath;
}

export async function copyVoiceDiagnosticDump(
  dump: VoiceInputDiagnosticDump | null = getLastVoiceInputDiagnosticDump(),
): Promise<boolean> {
  if (!dump) return false;
  const m = await getMessages();
  const payload = lastWrittenLogPath ? `${dump.text}\nLog file: ${lastWrittenLogPath}` : dump.text;
  try {
    await navigator.clipboard.writeText(payload);
    toastManager.add({
      type: "success",
      title: m(msg("Copied dictation error dump")),
      ...(lastWrittenLogPath ? { description: lastWrittenLogPath } : {}),
      timeout: 4_000,
    });
    return true;
  } catch {
    return false;
  }
}

export function showVoiceDiagnosticDumpToast(
  dump: VoiceInputDiagnosticDump,
  titleKey?: string,
): void {
  const now = Date.now();
  if (lastToastReason === dump.reason && now - lastToastAt < SILENT_TOAST_DEDUPE_MS) return;
  lastToastReason = dump.reason;
  lastToastAt = now;
  void getMessages().then((m) => {
    const heading = titleKey ? m(titleKey) : m(msg("Dictation did not start"));
    const description = lastWrittenLogPath
      ? `${dump.diagnosticNote} (${dump.reason}). Saved to ${lastWrittenLogPath}`
      : `${dump.diagnosticNote} (${dump.reason})`;
    toastManager.add({
      type: "error",
      title: heading,
      description,
      timeout: 12_000,
      actionProps: {
        children: m(msg("Copy error dump")),
        onClick: () => {
          void copyVoiceDiagnosticDump(dump);
        },
      },
    });
  });
}

export function reportSilentDictationFailure(
  input: VoiceInputDiagnosticDumpInput,
  options?: { readonly titleKey?: string },
): VoiceInputDiagnosticDump {
  ensureVoiceDiagnosticSink();
  const dump = emitVoiceInputDiagnosticDump(input);
  showVoiceDiagnosticDumpToast(dump, options?.titleKey);
  return dump;
}
