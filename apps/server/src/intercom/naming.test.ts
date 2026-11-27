import { describe, expect, it } from "vite-plus/test";

import { carriesIntercomName, intercomNameForTitle } from "./naming.ts";

describe("intercomNameForTitle", () => {
  it("turns a title into words an agent can type", () => {
    expect(intercomNameForTitle("Clank Mate Rebrand Visuals")).toBe("clank-mate-rebrand-visuals");
    expect(intercomNameForTitle("  Fix: the café's login (again)!  ")).toBe(
      "fix-the-cafe-s-login-again",
    );
    expect(intercomNameForTitle("検索を直す")).toBe("検索を直す");
  });

  it("cuts a long title at a word, not mid-word", () => {
    expect(intercomNameForTitle("Investigate the search traffic drop on the landing pages")).toBe(
      "investigate-the-search-traffic-drop-on",
    );
  });

  it("gives no name to a thread that has no real title yet", () => {
    expect(intercomNameForTitle("New thread")).toBeUndefined();
    expect(intercomNameForTitle("Claude thread 3")).toBeUndefined();
    expect(intercomNameForTitle("  ")).toBeUndefined();
    expect(intercomNameForTitle("!!!")).toBeUndefined();
  });
});

describe("carriesIntercomName", () => {
  it("accepts the name itself and the broker's numbered form of it", () => {
    expect(carriesIntercomName("fix-login", "fix-login")).toBe(true);
    expect(carriesIntercomName("fix-login-2", "fix-login")).toBe(true);
    expect(carriesIntercomName("fix-login-page", "fix-login")).toBe(false);
    expect(carriesIntercomName("claude-api", "fix-login")).toBe(false);
  });
});
