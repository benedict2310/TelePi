import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";

it("observes external Pi logins, key rotation and logout without restarting", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "telepi-auth-"));
  const authPath = path.join(root, "auth.json");
  try {
    const runtime = await ModelRuntime.create({
      authPath,
      modelsPath: null,
      modelsStorePath: path.join(root, "models-cache.json"),
      allowModelNetwork: false,
    });
    for (const key of ["first", "second"]) {
      writeFileSync(authPath, JSON.stringify({ openai: { type: "api_key", key } }));
      expect(await runtime.listCredentials()).toEqual([{ providerId: "openai", type: "api_key" }]);
      expect((await runtime.getAuth("openai"))?.auth.apiKey).toBe(key);
    }
    writeFileSync(authPath, "{}");
    expect(await runtime.listCredentials()).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
