import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_ID_HEADER } from "../src/crud-api/client-id-header.js";
import { handler, SEED } from "../src/crud-api/seed-catalogue.js";

// The seeder is a real module rather than an inline string, so its behaviour
// is tested here directly, with `fetch` stubbed, before it is ever deployed.
describe("crud-api seed-catalogue handler", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("API_URL", "https://api.example.com/prod/");
  });

  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("POSTs each seed gadget to /gadgets, naming its client", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));

    await handler();

    expect(fetchMock).toHaveBeenCalledTimes(SEED.length);
    for (const [index, gadget] of SEED.entries()) {
      expect(fetchMock).toHaveBeenNthCalledWith(index + 1, "https://api.example.com/prod/gadgets", {
        method: "POST",
        headers: { "Content-Type": "application/json", [CLIENT_ID_HEADER]: "catalogue-seed" },
        body: JSON.stringify(gadget),
      });
    }
  });

  it("throws on a non-2xx, so the deployment fails rather than going green unseeded", async () => {
    fetchMock.mockResolvedValue(new Response("Forbidden", { status: 403 }));

    await expect(handler()).rejects.toThrow("Seeding widget failed: 403 Forbidden");
  });

  it("throws when API_URL is not set", async () => {
    vi.stubEnv("API_URL", "");

    await expect(handler()).rejects.toThrow("API_URL is not set");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
