import {
  daBrowserToolTarget,
  resolveDaBrowserToolId,
  type DaBrowserToolId,
} from "@t3tools/shared/daBrowserToolPresentation";
import { mFallback, msg, part, select, type M, type Msg } from "gt-i18n";

type Status = "inProgress" | "completed" | "failed" | "declined" | "stopped" | "other";

interface DaBrowserToolSentence {
  readonly plain: (status: Status) => string | Msg;
  /** For a call naming what it acts on; the target stays verbatim (a URL, `@ref`, key). */
  readonly target?: (status: Status, target: string) => string | Msg;
}

/** Clankmate: one sentence per da-browser tool and status, for timeline rows. */
const DA_BROWSER_TOOL_SENTENCES: Readonly<Record<DaBrowserToolId, DaBrowserToolSentence>> = {
  browser_status: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Checking browser status",
          completed: "Checked browser status",
          failed: "Failed to check browser status",
          declined: "Declined to check browser status",
          stopped: "Stopped checking browser status",
          other: "Checking browser status",
        },
      )}`,
  },
  browser_connect: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Connecting to the browser",
          completed: "Connected to the browser",
          failed: "Failed to connect to the browser",
          declined: "Declined to connect to the browser",
          stopped: "Stopped connecting to the browser",
          other: "Connecting to the browser",
        },
      )}`,
    target: (status, target) =>
      msg`${select(
        { status },
        {
          inProgress: part`Connecting to ${{ target }}`,
          completed: part`Connected to ${{ target }}`,
          failed: part`Failed to connect to ${{ target }}`,
          declined: part`Declined to connect to ${{ target }}`,
          stopped: part`Stopped connecting to ${{ target }}`,
          other: part`Connecting to ${{ target }}`,
        },
      )}`,
  },
  browser_open: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Opening a page",
          completed: "Opened a page",
          failed: "Failed to open a page",
          declined: "Declined to open a page",
          stopped: "Stopped opening a page",
          other: "Opening a page",
        },
      )}`,
    target: (status, target) =>
      msg`${select(
        { status },
        {
          inProgress: part`Opening ${{ target }}`,
          completed: part`Opened ${{ target }}`,
          failed: part`Failed to open ${{ target }}`,
          declined: part`Declined to open ${{ target }}`,
          stopped: part`Stopped opening ${{ target }}`,
          other: part`Opening ${{ target }}`,
        },
      )}`,
  },
  browser_snapshot: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Snapshotting the page",
          completed: "Snapshotted the page",
          failed: "Failed to snapshot the page",
          declined: "Declined to snapshot the page",
          stopped: "Stopped snapshotting the page",
          other: "Snapshotting the page",
        },
      )}`,
  },
  browser_read: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Reading the page",
          completed: "Read the page",
          failed: "Failed to read the page",
          declined: "Declined to read the page",
          stopped: "Stopped reading the page",
          other: "Reading the page",
        },
      )}`,
    target: (status, target) =>
      msg`${select(
        { status },
        {
          inProgress: part`Reading ${{ target }}`,
          completed: part`Read ${{ target }}`,
          failed: part`Failed to read ${{ target }}`,
          declined: part`Declined to read ${{ target }}`,
          stopped: part`Stopped reading ${{ target }}`,
          other: part`Reading ${{ target }}`,
        },
      )}`,
  },
  browser_click: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Clicking an element",
          completed: "Clicked an element",
          failed: "Failed to click an element",
          declined: "Declined to click an element",
          stopped: "Stopped clicking an element",
          other: "Clicking an element",
        },
      )}`,
    target: (status, target) =>
      msg`${select(
        { status },
        {
          inProgress: part`Clicking ${{ target }}`,
          completed: part`Clicked ${{ target }}`,
          failed: part`Failed to click ${{ target }}`,
          declined: part`Declined to click ${{ target }}`,
          stopped: part`Stopped clicking ${{ target }}`,
          other: part`Clicking ${{ target }}`,
        },
      )}`,
  },
  browser_find: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Finding an element",
          completed: "Found an element",
          failed: "Failed to find an element",
          declined: "Declined to find an element",
          stopped: "Stopped finding an element",
          other: "Finding an element",
        },
      )}`,
    target: (status, target) =>
      msg`${select(
        { status },
        {
          inProgress: part`Finding ${{ target }}`,
          completed: part`Found ${{ target }}`,
          failed: part`Failed to find ${{ target }}`,
          declined: part`Declined to find ${{ target }}`,
          stopped: part`Stopped finding ${{ target }}`,
          other: part`Finding ${{ target }}`,
        },
      )}`,
  },
  browser_fill: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Filling a field",
          completed: "Filled a field",
          failed: "Failed to fill a field",
          declined: "Declined to fill a field",
          stopped: "Stopped filling a field",
          other: "Filling a field",
        },
      )}`,
    target: (status, target) =>
      msg`${select(
        { status },
        {
          inProgress: part`Filling ${{ target }}`,
          completed: part`Filled ${{ target }}`,
          failed: part`Failed to fill ${{ target }}`,
          declined: part`Declined to fill ${{ target }}`,
          stopped: part`Stopped filling ${{ target }}`,
          other: part`Filling ${{ target }}`,
        },
      )}`,
  },
  browser_select: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Selecting an option",
          completed: "Selected an option",
          failed: "Failed to select an option",
          declined: "Declined to select an option",
          stopped: "Stopped selecting an option",
          other: "Selecting an option",
        },
      )}`,
    target: (status, target) =>
      msg`${select(
        { status },
        {
          inProgress: part`Selecting ${{ target }}`,
          completed: part`Selected ${{ target }}`,
          failed: part`Failed to select ${{ target }}`,
          declined: part`Declined to select ${{ target }}`,
          stopped: part`Stopped selecting ${{ target }}`,
          other: part`Selecting ${{ target }}`,
        },
      )}`,
  },
  browser_press: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Pressing a key",
          completed: "Pressed a key",
          failed: "Failed to press a key",
          declined: "Declined to press a key",
          stopped: "Stopped pressing a key",
          other: "Pressing a key",
        },
      )}`,
    target: (status, target) =>
      msg`${select(
        { status },
        {
          inProgress: part`Pressing ${{ target }}`,
          completed: part`Pressed ${{ target }}`,
          failed: part`Failed to press ${{ target }}`,
          declined: part`Declined to press ${{ target }}`,
          stopped: part`Stopped pressing ${{ target }}`,
          other: part`Pressing ${{ target }}`,
        },
      )}`,
  },
  browser_scroll: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Scrolling the page",
          completed: "Scrolled the page",
          failed: "Failed to scroll the page",
          declined: "Declined to scroll the page",
          stopped: "Stopped scrolling the page",
          other: "Scrolling the page",
        },
      )}`,
  },
  browser_wait: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Waiting for the page",
          completed: "Waited for the page",
          failed: "Failed to wait for the page",
          declined: "Declined to wait for the page",
          stopped: "Stopped waiting for the page",
          other: "Waiting for the page",
        },
      )}`,
  },
  browser_nav: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Navigating the browser",
          completed: "Navigated the browser",
          failed: "Failed to navigate the browser",
          declined: "Declined to navigate the browser",
          stopped: "Stopped navigating the browser",
          other: "Navigating the browser",
        },
      )}`,
  },
  browser_get: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Reading page details",
          completed: "Read page details",
          failed: "Failed to read page details",
          declined: "Declined to read page details",
          stopped: "Stopped reading page details",
          other: "Reading page details",
        },
      )}`,
  },
  browser_debug: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Inspecting browser logs",
          completed: "Inspected browser logs",
          failed: "Failed to inspect browser logs",
          declined: "Declined to inspect browser logs",
          stopped: "Stopped inspecting browser logs",
          other: "Inspecting browser logs",
        },
      )}`,
  },
  browser_command: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Running a browser command",
          completed: "Ran a browser command",
          failed: "Failed to run a browser command",
          declined: "Declined to run a browser command",
          stopped: "Stopped running a browser command",
          other: "Running a browser command",
        },
      )}`,
  },
  browser_eval: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Running JavaScript in the browser",
          completed: "Ran JavaScript in the browser",
          failed: "Failed to run JavaScript in the browser",
          declined: "Declined to run JavaScript in the browser",
          stopped: "Stopped running JavaScript in the browser",
          other: "Running JavaScript in the browser",
        },
      )}`,
  },
  browser_tab: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Managing browser tabs",
          completed: "Managed browser tabs",
          failed: "Failed to manage browser tabs",
          declined: "Declined to manage browser tabs",
          stopped: "Stopped managing browser tabs",
          other: "Managing browser tabs",
        },
      )}`,
  },
  browser_is: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Checking an element's state",
          completed: "Checked an element's state",
          failed: "Failed to check an element's state",
          declined: "Declined to check an element's state",
          stopped: "Stopped checking an element's state",
          other: "Checking an element's state",
        },
      )}`,
  },
  browser_set: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Configuring the browser",
          completed: "Configured the browser",
          failed: "Failed to configure the browser",
          declined: "Declined to configure the browser",
          stopped: "Stopped configuring the browser",
          other: "Configuring the browser",
        },
      )}`,
  },
  browser_har: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Capturing network traffic",
          completed: "Captured network traffic",
          failed: "Failed to capture network traffic",
          declined: "Declined to capture network traffic",
          stopped: "Stopped capturing network traffic",
          other: "Capturing network traffic",
        },
      )}`,
  },
  browser_cookies: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Exporting cookies",
          completed: "Exported cookies",
          failed: "Failed to export cookies",
          declined: "Declined to export cookies",
          stopped: "Stopped exporting cookies",
          other: "Exporting cookies",
        },
      )}`,
  },
  browser_record: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Recording the browser",
          completed: "Recorded the browser",
          failed: "Failed to record the browser",
          declined: "Declined to record the browser",
          stopped: "Stopped recording the browser",
          other: "Recording the browser",
        },
      )}`,
  },
  browser_trace: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Tracing the browser",
          completed: "Traced the browser",
          failed: "Failed to trace the browser",
          declined: "Declined to trace the browser",
          stopped: "Stopped tracing the browser",
          other: "Tracing the browser",
        },
      )}`,
  },
  browser_checkpoint: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Capturing a checkpoint",
          completed: "Captured a checkpoint",
          failed: "Failed to capture a checkpoint",
          declined: "Declined to capture a checkpoint",
          stopped: "Stopped capturing a checkpoint",
          other: "Capturing a checkpoint",
        },
      )}`,
  },
  browser_react: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Inspecting the React tree",
          completed: "Inspected the React tree",
          failed: "Failed to inspect the React tree",
          declined: "Declined to inspect the React tree",
          stopped: "Stopped inspecting the React tree",
          other: "Inspecting the React tree",
        },
      )}`,
  },
  browser_a11y: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Auditing accessibility",
          completed: "Audited accessibility",
          failed: "Failed to audit accessibility",
          declined: "Declined to audit accessibility",
          stopped: "Stopped auditing accessibility",
          other: "Auditing accessibility",
        },
      )}`,
  },
  browser_vitals: {
    plain: (status) =>
      msg`${select(
        { status },
        {
          inProgress: "Measuring web vitals",
          completed: "Measured web vitals",
          failed: "Failed to measure web vitals",
          declined: "Declined to measure web vitals",
          stopped: "Stopped measuring web vitals",
          other: "Measuring web vitals",
        },
      )}`,
  },
};

const statusOf = (status: string | undefined): Status =>
  status === "inProgress" ||
  status === "completed" ||
  status === "failed" ||
  status === "declined" ||
  status === "stopped"
    ? status
    : "other";

/** A da-browser tool row's sentence and browser icon, or null for any other tool. */
export function daBrowserToolPresentation(
  input: {
    readonly name: string | undefined;
    readonly input: unknown;
    readonly status: string | undefined;
  },
  resolve: M = mFallback,
): { readonly displayName: string; readonly icon: "browser"; readonly action?: undefined } | null {
  const toolId = resolveDaBrowserToolId(input.name);
  if (toolId === null) return null;
  const sentence = DA_BROWSER_TOOL_SENTENCES[toolId];
  const status = statusOf(input.status);
  const target = daBrowserToolTarget(toolId, input.input);
  return {
    displayName: resolve(
      target !== undefined && sentence.target !== undefined
        ? sentence.target(status, target)
        : sentence.plain(status),
    ),
    icon: "browser",
  };
}
