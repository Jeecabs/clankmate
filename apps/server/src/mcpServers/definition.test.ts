import { assert, describe, it } from "@effect/vitest";

import { transportView } from "./definition.ts";

const args = (values: ReadonlyArray<string>) => {
  const view = transportView(
    { transport: "stdio", command: "env", args: values, env: {} },
    "/home/me",
  );
  return view.kind === "stdio" ? view.args : [];
};

describe("transportView", () => {
  it("masks secrets however an argument list carries them", () => {
    assert.deepEqual(
      args([
        "LINEAR_API_KEY=lin_api_Abc123Def456Ghi789",
        "--token",
        "short",
        "--api-key=short",
        "AUTH=x",
        "Abc123Def456Ghi789Jkl0",
        "postgres://me:hunter2@db.example.com/app?sslkey=abc",
        "--db=postgres://me:hunter2@db.example.com/app",
      ]),
      [
        "LINEAR_API_KEY=•••",
        "--token",
        "•••",
        "--api-key=•••",
        "AUTH=•••",
        "•••",
        "postgres://•••@db.example.com/app?sslkey=•••",
        "--db=postgres://•••@db.example.com/app",
      ],
    );
  });

  it("shortens a path under the home folder", () => {
    assert.deepEqual(args(["/home/me/bin/server.js"]), ["~/bin/server.js"]);
  });

  it("leaves ordinary arguments readable", () => {
    const ordinary = [
      "-y",
      "@modelcontextprotocol/server-filesystem",
      "--path=/srv/notes",
      "--author",
      "sam",
      "NODE_ENV=production",
      "github:obra/private-journal-mcp",
      "mcp-server-sequential-thinking",
    ];
    assert.deepEqual(args(ordinary), ordinary);
  });
});
