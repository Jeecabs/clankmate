import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { IntegrationViewPage } from "@t3tools/contracts/integration";
import {
  htmlRenderThemeMessage,
  injectHtmlRenderBootstrap,
  readHtmlRenderContentHeight,
} from "@t3tools/shared/htmlRender";
import { useEffect, useRef, useState } from "react";

import { useHtmlRenderTheme } from "~/hooks/useHtmlRenderTheme";
import { integrationEnvironment } from "../../state/integrations";
import { useEnvironmentQuery } from "../../state/query";
import { Skeleton } from "../ui/skeleton";

const READY_METHOD = "t3/integration/ready";
const VIEW_METHOD = "t3/integration/view";
const OPEN_METHOD = "t3/integration/open";
const MAX_HEIGHT = 4_000;

// The page is the integration's own code, so beyond the frame's sandbox it gets no network: it
// draws from the data it is handed and nothing else.
const PAGE_POLICY =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'\">";

function readOpenRequest(data: unknown): string | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { jsonrpc, method, params } = data as Record<string, unknown>;
  if (jsonrpc !== "2.0" || method !== OPEN_METHOD) return undefined;
  const ref = typeof params === "object" && params !== null ? Reflect.get(params, "ref") : null;
  return typeof ref === "string" && ref.length > 0 && ref.length <= 200 ? ref : undefined;
}

const isReady = (data: unknown) =>
  typeof data === "object" && data !== null && Reflect.get(data, "method") === READY_METHOD;

/**
 * A custom view: the integration's own page in a sandboxed frame with an opaque origin. It is
 * handed the app's theme and what its view tool answered, and can ask for one thing back: to
 * open an item.
 */
export function IntegrationFrame({
  environmentId,
  integration,
  view,
  title,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly integration: string;
  readonly view: string;
  readonly title: string;
  readonly onOpen: (ref: string) => void;
}) {
  const input = { integration, view };
  const frame = useEnvironmentQuery(integrationEnvironment.frame({ environmentId, input }));
  const page = useEnvironmentQuery(integrationEnvironment.view({ environmentId, input }));
  if (frame.data === null) {
    return frame.error === null ? <Skeleton className="h-40 w-full" /> : null;
  }
  return <Frame html={frame.data.html} title={title} page={page.data} onOpen={onOpen} />;
}

function Frame({
  html,
  title,
  page,
  onOpen,
}: {
  readonly html: string;
  readonly title: string;
  readonly page: IntegrationViewPage | null;
  readonly onOpen: (ref: string) => void;
}) {
  const theme = useHtmlRenderTheme();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(160);
  // The page asks for its data when it can draw; until then there is nobody to post to.
  const [ready, setReady] = useState(false);
  // The frame keeps its first document: a rebuilt one would reload the page and lose its state.
  const [srcDoc] = useState(() =>
    injectHtmlRenderBootstrap(html).replace(/<head(?:\s[^>]*)?>/i, (head) => head + PAGE_POLICY),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- posts the theme and the view's data to the sandboxed iframe's window
  useEffect(() => {
    const target = frameRef.current?.contentWindow;
    if (!ready || !target) return;
    target.postMessage(htmlRenderThemeMessage(theme), "*");
    if (page !== null) {
      target.postMessage(
        { jsonrpc: "2.0", method: VIEW_METHOD, params: { items: page.items, data: page.data } },
        "*",
      );
    }
  }, [ready, theme, page]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window message listener for the iframe's size reports and open requests
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (frame === null || event.source !== frame.contentWindow) return;
      if (isReady(event.data)) {
        setReady(true);
        return;
      }
      const reported = readHtmlRenderContentHeight(event.data);
      if (reported !== undefined) {
        setHeight(Math.min(Math.ceil(reported), MAX_HEIGHT));
        return;
      }
      const ref = readOpenRequest(event.data);
      // Only while the person is using this frame, so a page cannot navigate on its own.
      if (ref !== undefined && navigator.userActivation?.isActive !== false) onOpen(ref);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onOpen]);

  return (
    <iframe
      ref={frameRef}
      srcDoc={srcDoc}
      title={title}
      sandbox="allow-scripts"
      style={{ height }}
      // The page's own 8px gutter, there for focus rings, would otherwise indent it from the heading.
      className="-mx-2 block w-[calc(100%+1rem)]"
    />
  );
}
