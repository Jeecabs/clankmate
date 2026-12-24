import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { IntegrationViewPage } from "@t3tools/contracts/integration";
import {
  htmlRenderThemeMessage,
  injectHtmlRenderBootstrap,
  type HtmlRenderTheme,
} from "@t3tools/shared/htmlRender";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { EmptyState } from "../../components/ui/EmptyState";
import { mobileHtmlRenderTheme } from "../../lib/htmlRenderTheme";
import { webViewDecelerationRate } from "../../lib/webViewDecelerationRate";
import { integrationEnvironment } from "../../state/integrations";
import { useEnvironmentQuery } from "../../state/query";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "../settings/components/SettingsScreen";

const READY_METHOD = "t3/integration/ready";
const VIEW_METHOD = "t3/integration/view";
const OPEN_METHOD = "t3/integration/open";

// The page is the integration's own code, so it gets no network: it draws from the data it is
// handed and nothing else.
const PAGE_POLICY =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'\">";

// A WebView page is its own parent, so what it posts to the app lands on its own window. This
// hands those two messages on, and an open request only while the person is using the page.
const BRIDGE_SCRIPT = `(function(){window.addEventListener("message",function(e){var d=e.data;if(!d||typeof d!=="object")return;if(d.method===${JSON.stringify(READY_METHOD)}||(d.method===${JSON.stringify(OPEN_METHOD)}&&!(navigator.userActivation&&navigator.userActivation.isActive===false)))window.ReactNativeWebView.postMessage(JSON.stringify(d));});})();true;`;

type PageMessage =
  | { readonly kind: "ready" }
  | { readonly kind: "open"; readonly ref: string }
  | null;

function readPageMessage(data: string): PageMessage {
  let message: unknown;
  try {
    message = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof message !== "object" || message === null) return null;
  const { method, params } = message as Record<string, unknown>;
  if (method === READY_METHOD) return { kind: "ready" };
  if (method !== OPEN_METHOD || typeof params !== "object" || params === null) return null;
  const ref: unknown = Reflect.get(params, "ref");
  return typeof ref === "string" && ref.length > 0 && ref.length <= 200
    ? { kind: "open", ref }
    : null;
}

function post(view: WebView<object> | null, message: object) {
  view?.injectJavaScript(`window.postMessage(${JSON.stringify(message)}, "*"); true;`);
}

/**
 * A custom view: the integration's own page in a WebView with no network. It is handed the app's
 * theme and what its view tool answered, and can ask for one thing back: to open an item.
 */
export function IntegrationViewRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly integration: string;
  readonly view: string;
  readonly title: string;
}>) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, integration, view, title } = route.params;
  const input = { integration, view };
  const frame = useEnvironmentQuery(integrationEnvironment.frame({ environmentId, input }));
  const page = useEnvironmentQuery(integrationEnvironment.view({ environmentId, input }));
  return (
    <SettingsScreen title={title}>
      {frame.data !== null ? (
        <Page
          html={frame.data.html}
          title={title}
          page={page.data}
          onOpen={(itemRef) =>
            navigation.navigate("SettingsIntegrationItem", { environmentId, integration, itemRef })
          }
        />
      ) : frame.error === null ? (
        <AppActivityIndicator className="my-12" colorClassName="accent-icon" />
      ) : (
        <EmptyState variant="plain" title={gt`Page unavailable`} detail={frame.error} />
      )}
    </SettingsScreen>
  );
}

function useTheme(): HtmlRenderTheme {
  const { themeId, themeAppearance, themeVariables, systemColorsActive } =
    useAppearancePreferences();
  return mobileHtmlRenderTheme({
    themeId,
    appearance: themeAppearance,
    variables: themeVariables,
    systemColors: systemColorsActive,
    platform: Platform.OS,
  });
}

function Page({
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
  const theme = useTheme();
  const webView = useRef<WebView<object>>(null);
  // The page asks for its data when it can draw; until then there is nobody to post to.
  const [ready, setReady] = useState(false);
  // The view keeps its first document: a rebuilt one would reload the page and lose its state.
  const [source] = useState(() => ({
    html: injectHtmlRenderBootstrap(html).replace(
      /<head(?:\s[^>]*)?>/i,
      (head) => head + PAGE_POLICY,
    ),
    baseUrl: "about:blank",
  }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- posts the theme and the view's data into the loaded WebView
  useEffect(() => {
    if (!ready) return;
    post(webView.current, htmlRenderThemeMessage(theme));
    if (page !== null) {
      post(webView.current, {
        jsonrpc: "2.0",
        method: VIEW_METHOD,
        params: { items: page.items, data: page.data },
      });
    }
  }, [ready, theme, page]);

  const restart = () => {
    setReady(false);
    webView.current?.reload();
  };
  return (
    <View className="flex-1" style={{ backgroundColor: theme.variables["--background"] }}>
      <WebView<object>
        ref={webView}
        source={source}
        accessibilityLabel={title}
        originWhitelist={["*"]}
        style={{ flex: 1, backgroundColor: "transparent" }}
        decelerationRate={webViewDecelerationRate}
        injectedJavaScriptBeforeContentLoaded={BRIDGE_SCRIPT}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        cacheEnabled={false}
        domStorageEnabled={false}
        incognito
        setSupportMultipleWindows={false}
        sharedCookiesEnabled={false}
        thirdPartyCookiesEnabled={false}
        // The page stays the page: it may not send the view anywhere else.
        onShouldStartLoadWithRequest={(request) => request.url.startsWith("about:")}
        onContentProcessDidTerminate={restart}
        onRenderProcessGone={restart}
        onMessage={(event: WebViewMessageEvent) => {
          const message = readPageMessage(event.nativeEvent.data);
          if (message?.kind === "ready") setReady(true);
          else if (message?.kind === "open") onOpen(message.ref);
        }}
      />
    </View>
  );
}
