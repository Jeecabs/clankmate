/** Finds the batchbox program, installs or updates it, and adds it to Settings → Tools. */
import {
  BATCHBOX_NAME,
  BatchboxError,
  type BatchboxOperation,
  type BatchboxStatus,
} from "@t3tools/contracts/batchbox";
import type { McpServerTransport, McpStdioTransport } from "@t3tools/contracts/agentTools";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { compareSemverVersions } from "@t3tools/shared/semver";
import { CommandResolutionCache, resolveCommandPath } from "@t3tools/shared/shell";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";

/** The release an install fetches. Its installer checks the download against its checksums. */
const AVAILABLE_VERSION = "0.4.0";
const INSTALLER_URL = `https://github.com/Jeecabs/batchbox/releases/download/v${AVAILABLE_VERSION}/install.sh`;

const VERSION_TIMEOUT = Duration.seconds(5);
const DOWNLOAD_TIMEOUT = Duration.seconds(30);
const INSTALL_TIMEOUT = Duration.minutes(5);
const OUTPUT_TAIL_CHARS = 2_000;

export const runsBatchbox = (transport: McpServerTransport): transport is McpStdioTransport =>
  transport.type === "stdio" && /(?:^|[\\/])batchbox$/.test(transport.command);

export const makeSetup = Effect.gen(function* () {
  const platform = yield* HostProcess.Platform;
  const environment = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;
  const path = yield* Path.Path;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const httpClient = yield* HttpClient.HttpClient;
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const installLock = yield* Semaphore.make(1);
  const defaultProgram = path.join(home, ".local", "bin", BATCHBOX_NAME);

  /** The program a server's command runs. The installer's folder needn't be on PATH. */
  const locate = Effect.fnUntraced(function* (command: string) {
    const candidates = command === BATCHBOX_NAME ? [command, defaultProgram] : [command];
    // Fresh each time, so a lookup from before an install can't hide the new copy.
    const cache = new Map();
    for (const candidate of candidates) {
      const program = yield* resolveCommandPath(candidate, { env: environment }).pipe(
        Effect.provideService(CommandResolutionCache, cache),
        Effect.provideContext(context),
      );
      if (program !== null) return program;
    }
    return undefined;
  });

  const readVersion = Effect.fnUntraced(function* (program: string) {
    const printed = yield* processRunner
      .run({ command: program, args: ["--version"], timeout: VERSION_TIMEOUT, env: environment })
      .pipe(
        Effect.map(({ stdout }) => stdout),
        Effect.orElseSucceed(() => ""),
      );
    return /^batchbox (\S+)/.exec(printed)?.[1];
  });

  const inspect = Effect.fnUntraced(function* (operation: BatchboxOperation) {
    const { mcpServers } = yield* serverSettings.getSettings.pipe(
      Effect.mapError((cause) => new BatchboxError({ operation, reason: "failed", cause })),
    );
    const added = Object.entries(mcpServers)
      .flatMap(([name, { transport }]) =>
        runsBatchbox(transport) ? [{ name, command: transport.command }] : [],
      )
      .at(0);
    const program = yield* locate(added?.command ?? BATCHBOX_NAME);
    return {
      program,
      version: program === undefined ? undefined : yield* readVersion(program),
      installAt:
        program ??
        (added !== undefined && path.isAbsolute(added.command) ? added.command : defaultProgram),
      // Someone can reach batchbox another way under its name; adding it would overwrite that.
      addedAs:
        added?.name ?? (Object.hasOwn(mcpServers, BATCHBOX_NAME) ? BATCHBOX_NAME : undefined),
    };
  });

  const isOutdated = (version: string | undefined) =>
    version === undefined || compareSemverVersions(version, AVAILABLE_VERSION) < 0;

  const readStatus = Effect.fnUntraced(function* (operation: BatchboxOperation) {
    if (platform === "win32") {
      return { supported: false, availableVersion: AVAILABLE_VERSION, outdated: false };
    }
    const { program, version, addedAs } = yield* inspect(operation);
    return {
      supported: true,
      availableVersion: AVAILABLE_VERSION,
      outdated: isOutdated(version),
      ...(program === undefined
        ? {}
        : { installed: { path: program, ...(version === undefined ? {} : { version }) } }),
      ...(addedAs === undefined ? {} : { addedAs }),
    } satisfies BatchboxStatus;
  });

  const status = Effect.fn("Batchbox.status")(function* (): Effect.fn.Return<
    BatchboxStatus,
    BatchboxError
  > {
    return yield* readStatus("status");
  });

  const installFailed = (cause: unknown) =>
    new BatchboxError({ operation: "install", reason: "install-failed", cause });

  const runInstaller = Effect.fn("Batchbox.runInstaller")(function* (directory: string) {
    const installer = yield* httpClient.get(INSTALLER_URL).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap((response) => response.text),
      Effect.timeout(DOWNLOAD_TIMEOUT),
      Effect.mapError(installFailed),
    );
    const { code, stdout, stderr } = yield* processRunner
      .run({
        command: "sh",
        args: ["-s"],
        stdin: installer,
        timeout: INSTALL_TIMEOUT,
        env: {
          ...environment,
          BATCHBOX_VERSION: `v${AVAILABLE_VERSION}`,
          BATCHBOX_INSTALL_DIR: directory,
        },
      })
      .pipe(Effect.mapError(installFailed));
    if (code === 0) return;
    const output = (stderr.trim() || stdout.trim()).slice(-OUTPUT_TAIL_CHARS);
    return yield* new BatchboxError({
      operation: "install",
      reason: "install-failed",
      ...(output === "" ? {} : { output }),
    });
  });

  const install = Effect.fn("Batchbox.install")(function* (): Effect.fn.Return<
    BatchboxStatus,
    BatchboxError
  > {
    if (platform === "win32") {
      return yield* new BatchboxError({ operation: "install", reason: "unsupported" });
    }
    const installed = yield* installLock.withPermitsIfAvailable(1)(
      Effect.gen(function* () {
        const { version, installAt, addedAs } = yield* inspect("install");
        if (isOutdated(version)) yield* runInstaller(path.dirname(installAt));
        if (addedAs === undefined) {
          yield* serverSettings
            .updateSettings({
              mcpServers: {
                [BATCHBOX_NAME]: {
                  enabled: true,
                  transport: { type: "stdio", command: installAt, args: [], env: [] },
                },
              },
            })
            .pipe(
              Effect.mapError(
                (cause) => new BatchboxError({ operation: "install", reason: "failed", cause }),
              ),
            );
        }
        return yield* readStatus("install");
      }),
    );
    if (Option.isSome(installed)) return installed.value;
    return yield* new BatchboxError({ operation: "install", reason: "busy" });
  });

  return { locate, status, install };
});
