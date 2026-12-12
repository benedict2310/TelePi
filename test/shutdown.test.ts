import { expect, it, vi } from "vitest";
import { startBot } from "../src/index.js";

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  dispose: vi.fn(),
}));

vi.mock("../src/bot.js", () => ({
  createBot: () => ({ start: mocks.start, stop: mocks.stop }),
  registerCommands: async () => {},
}));
vi.mock("../src/config.js", () => ({ loadConfig: () => ({ workspace: "/test" }) }));
vi.mock("../src/http-runtime.js", () => ({ configureHttpRuntime: vi.fn() }));
vi.mock("../src/pi-session.js", () => ({
  PiSessionRegistry: { create: async () => ({ dispose: mocks.dispose }) },
}));

it("stops polling once and awaits both Telegram and Pi cleanup on shutdown", async () => {
  const polling = Promise.withResolvers<void>();
  const stopped = Promise.withResolvers<void>();
  const disposed = Promise.withResolvers<void>();
  mocks.start.mockReturnValue(polling.promise);
  mocks.stop.mockReturnValue(stopped.promise);
  mocks.dispose.mockReturnValue(disposed.promise);
  const original = process.listeners("SIGTERM");
  const finished = vi.fn();
  const running = startBot().then(finished);
  await vi.waitFor(() => expect(mocks.start).toHaveBeenCalled());
  const shutdown = process.listeners("SIGTERM").find((fn) => !original.includes(fn))!;
  shutdown("SIGTERM");
  shutdown("SIGINT");
  expect(mocks.stop).toHaveBeenCalledOnce();
  polling.resolve();
  await vi.waitFor(() => expect(mocks.dispose).toHaveBeenCalledOnce());
  stopped.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  expect(finished).not.toHaveBeenCalled();
  disposed.resolve();
  await running;
  expect(process.listeners("SIGTERM")).toEqual(original);
  expect(process.listeners("SIGINT")).not.toContain(shutdown);
});
