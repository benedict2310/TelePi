import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { readSessionHeader, resolveSessionPathForRuntime } from "../src/pi-session-paths.js";

vi.mock("node:fs", { spy: true });

describe("Pi session compatibility", () => {
  afterEach(() => vi.resetAllMocks());

  it("maps host session files to Pi's mounted session directory", () => {
    const mounted = "/home/telepi/.pi/agent/sessions/example.jsonl";
    vi.mocked(existsSync).mockImplementation((file) => file === mounted);
    expect(resolveSessionPathForRuntime("/Users/me/.pi/agent/sessions/example.jsonl")).toBe(mounted);
  });

  it("leaves missing paths alone and never probes outside the Pi mount", () => {
    vi.mocked(existsSync).mockReturnValue(false);
    const missing = "/Users/me/.pi/agent/sessions/missing.jsonl";
    expect(resolveSessionPathForRuntime(missing)).toBe(missing);
    const traversal = "/Users/me/.pi/agent/../other.jsonl";
    vi.mocked(existsSync).mockClear();
    expect(resolveSessionPathForRuntime(traversal)).toBe(traversal);
    expect(existsSync).toHaveBeenCalledExactlyOnceWith(traversal);
  });

  it.each(["", '{"type":"message","id":"m"}', '{"type":"session","id":1}'])(
    "ignores incomplete session headers (%s)",
    (header) => {
      const root = mkdtempSync(path.join(tmpdir(), "telepi-header-"));
      try {
        const file = path.join(root, "session.jsonl");
        writeFileSync(file, header);
        expect(readSessionHeader(file)).toBeUndefined();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
});
