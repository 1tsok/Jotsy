// Updates: nothing installs without the user unless Settings say "Automatically".

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "./api";
import { app } from "./app.svelte";
import type { UpdateHandle } from "./updates";

function fakeUpdate(version = "9.0.0") {
  const handle: UpdateHandle = {
    version,
    notes: "New things",
    download: vi.fn(async (progress) => {
      progress(50, 100);
      progress(100, 100);
    }),
    install: vi.fn(async () => {}),
  };
  return handle;
}

let check: ReturnType<typeof vi.spyOn>;
let found: UpdateHandle | null;

beforeEach(() => {
  localStorage.clear();
  found = fakeUpdate();
  check = vi.spyOn(api, "checkUpdate").mockImplementation(async () => found);
  app.setUpdateMode("ask");
  app.update = null;
  app.updateStep = "found";
});

afterEach(() => {
  check.mockRestore();
  (app as unknown as { keepsSession: boolean }).keepsSession = false;
});

it("asks first: shows the version, downloads nothing", async () => {
  expect(await app.checkForUpdate()).toBe(true);
  expect(app.update).toEqual({ version: "9.0.0", notes: "New things" });
  expect(app.updateStep).toBe("found");
  expect(found!.download).not.toHaveBeenCalled();
  // Closing Jotsy doesn't install it.
  (app as unknown as { keepsSession: boolean }).keepsSession = true;
  expect(await app.readyToQuit()).toBe(true);
  expect(found!.install).not.toHaveBeenCalled();
});

it("installs and restarts when the notice is clicked", async () => {
  await app.checkForUpdate();
  await app.updateNow();
  expect(found!.download).toHaveBeenCalledTimes(1);
  expect(found!.install).toHaveBeenCalledWith(true);
});

it("automatically: downloads in the background and installs on close, without restarting", async () => {
  app.setUpdateMode("auto");
  await app.checkForUpdate();
  await vi.waitFor(() => expect(app.updateStep).toBe("ready"));
  expect(app.updateProgress).toBe(1);
  (app as unknown as { keepsSession: boolean }).keepsSession = true;
  expect(await app.readyToQuit()).toBe(true);
  expect(found!.install).toHaveBeenCalledWith(false);
});

it("skips a version until a newer one, or until Check for updates", async () => {
  await app.checkForUpdate();
  app.skipUpdate();
  expect(app.update).toBeNull();
  await app.checkForUpdate();
  expect(app.update).toBeNull();
  found = fakeUpdate("9.1.0");
  await app.checkForUpdate();
  expect(app.update?.version).toBe("9.1.0");
  app.skipUpdate();
  await app.checkForUpdate(true);
  expect(app.update?.version).toBe("9.1.0");
});

it("off: looks for nothing on its own", async () => {
  app.setUpdateMode("off");
  await app.checkForUpdate();
  expect(check).not.toHaveBeenCalled();
  expect(app.update).toBeNull();
  // Check for updates in Settings still does.
  await app.checkForUpdate(true);
  expect(app.update?.version).toBe("9.0.0");
});

it("keeps what it knew when offline", async () => {
  await app.checkForUpdate();
  check.mockRejectedValue(new Error("offline"));
  expect(await app.checkForUpdate()).toBe(false);
  expect(app.update?.version).toBe("9.0.0");
});
