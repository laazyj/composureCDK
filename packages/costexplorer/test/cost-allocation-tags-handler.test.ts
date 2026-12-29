import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import {
  type CostAllocationTagsApi,
  type CostAllocationTagsEvent,
  type CostAllocationTagStatusError,
  runCostAllocationTags,
} from "../src/cost-allocation-tags-handler.js";

type Entry = Parameters<CostAllocationTagsApi["updateStatus"]>[0][number];

/**
 * A fake Cost Explorer that knows `existing` keys. Like the API, it lists a
 * missing key in `Errors`, and throws a ValidationException when no key in a
 * call exists.
 */
function fakeApi(existing: readonly string[]) {
  const calls: Entry[][] = [];
  const backfills: string[] = [];
  const warnings: string[] = [];
  const api: CostAllocationTagsApi = {
    updateStatus: (entries) => {
      calls.push(entries);
      const missing = entries.filter((e) => !existing.includes(e.TagKey));
      if (missing.length === entries.length) {
        const error = new Error("None of the tag keys exist");
        error.name = "ValidationException";
        return Promise.reject(error);
      }
      return Promise.resolve(
        missing.map((e): CostAllocationTagStatusError => ({
          TagKey: e.TagKey,
          Code: "404",
          Message: "tag key missing",
        })),
      );
    },
    startBackfill: (backfillFrom) => {
      backfills.push(backfillFrom);
      return Promise.resolve();
    },
    now: () => new Date("2026-12-28T17:00:00Z"),
    warn: (message) => warnings.push(message),
  };
  return { api, calls, backfills, warnings };
}

const event = (
  RequestType: CostAllocationTagsEvent["RequestType"],
  TagKeys: string[],
  {
    deactivate = false,
    old,
    backfillMonths,
  }: { deactivate?: boolean; old?: string[]; backfillMonths?: number } = {},
): CostAllocationTagsEvent => ({
  RequestType,
  ResourceProperties: {
    TagKeys,
    Deactivate: String(deactivate),
    ...(backfillMonths !== undefined && { BackfillMonths: String(backfillMonths) }),
  },
  OldResourceProperties: old && { TagKeys: old, Deactivate: String(deactivate) },
});

const statuses = (calls: Entry[][]) => calls.flat().map((e) => `${e.TagKey}=${e.Status}`);

describe("runCostAllocationTags", () => {
  it.each(["Create", "Update"] as const)("activates every key on %s", async (type) => {
    const { api, calls } = fakeApi(["team", "env"]);

    const result = await runCostAllocationTags(event(type, ["team", "env"]), api);

    expect(statuses(calls)).toEqual(["team=Active", "env=Active"]);
    expect(result.PhysicalResourceId).toBe("cost-allocation-tags");
  });

  it("activates 20 keys a call", async () => {
    const keys = Array.from({ length: 45 }, (_, i) => `k${String(i)}`);
    const { api, calls } = fakeApi(keys);

    await runCostAllocationTags(event("Create", keys), api);

    expect(calls.map((c) => c.length)).toEqual([20, 20, 5]);
  });

  it("fails, naming the key and the 24-hour delay, when a key isn't activated", async () => {
    const { api } = fakeApi(["team"]);

    await expect(runCostAllocationTags(event("Create", ["team", "new"]), api)).rejects.toThrow(
      /Couldn't activate cost allocation tags "new" \(tag key missing\)\. .*24 hours/,
    );
  });

  it("falls back to the error code, then to no reason", async () => {
    const { api } = fakeApi([]);
    api.updateStatus = () => Promise.resolve([{ TagKey: "a", Code: "404" }, {}]);

    await expect(runCostAllocationTags(event("Create", ["a"]), api)).rejects.toThrow(
      /"a" \(404\), "\?" \(no reason given\)/,
    );
  });

  it("fails, naming the keys, when the call fails", async () => {
    const { api } = fakeApi([]);

    await expect(runCostAllocationTags(event("Create", ["new"]), api)).rejects.toThrow(
      /Couldn't activate cost allocation tags "new" \(None of the tag keys exist\)\. .*management account/,
    );
  });

  it("fails, naming the keys, when the call fails for another reason", async () => {
    const { api } = fakeApi(["team"]);
    const denied = new Error("Linked account doesn't have access");
    denied.name = "AccessDeniedException";
    api.updateStatus = () => Promise.reject(denied);

    await expect(runCostAllocationTags(event("Create", ["team"]), api)).rejects.toThrow(
      /Couldn't activate cost allocation tags "team": Linked account doesn't have access\. .*management account/,
    );
  });

  it("leaves a dropped key active by default", async () => {
    const { api, calls } = fakeApi(["team", "env"]);

    await runCostAllocationTags(event("Update", ["team"], { old: ["team", "env"] }), api);

    expect(statuses(calls)).toEqual(["team=Active"]);
  });

  it("deactivates a dropped key, after activating the rest, with Deactivate", async () => {
    const { api, calls } = fakeApi(["team", "env"]);

    await runCostAllocationTags(
      event("Update", ["team"], { deactivate: true, old: ["team", "env"] }),
      api,
    );

    expect(statuses(calls)).toEqual(["team=Active", "env=Inactive"]);
  });

  it("leaves every key active on delete by default", async () => {
    const { api, calls } = fakeApi(["team"]);

    await runCostAllocationTags(event("Delete", ["team"]), api);

    expect(calls).toEqual([]);
  });

  it("deactivates every key on delete with Deactivate", async () => {
    const { api, calls } = fakeApi(["team"]);

    await runCostAllocationTags(event("Delete", ["team"], { deactivate: true }), api);

    expect(statuses(calls)).toEqual(["team=Inactive"]);
  });

  it.each([
    ["some keys are missing", ["team", "gone"], /"gone" \(tag key missing\)/],
    ["no key exists", ["gone"], /"gone" \(None of the tag keys exist\)/],
  ])("warns, and doesn't fail, when deactivation fails because %s", async (_, keys, warning) => {
    const { api, warnings } = fakeApi(["team"]);

    await runCostAllocationTags(event("Delete", keys, { deactivate: true }), api);

    expect(warnings).toEqual([expect.stringMatching(warning)]);
  });

  it("fails when deactivation fails for another reason", async () => {
    const { api } = fakeApi(["team"]);
    api.updateStatus = () => Promise.reject(new Error("Rate exceeded"));

    await expect(
      runCostAllocationTags(event("Delete", ["team"], { deactivate: true }), api),
    ).rejects.toThrow("Rate exceeded");
  });

  describe("backfill", () => {
    it.each([
      [
        "0 months back on create",
        event("Create", ["team"], { backfillMonths: 0 }),
        "2026-12-01T00:00:00Z",
      ],
      [
        "12 months back on create",
        event("Create", ["team"], { backfillMonths: 12 }),
        "2025-12-01T00:00:00Z",
      ],
      [
        "on an update that adds a key",
        event("Update", ["team", "env"], { old: ["team"], backfillMonths: 3 }),
        "2026-09-01T00:00:00Z",
      ],
    ])("backfills from the first of the month %s", async (_, e, from) => {
      const { api, backfills } = fakeApi(["team", "env"]);

      const result = await runCostAllocationTags(e, api);

      expect(backfills).toEqual([from]);
      expect(result.Data).toEqual({ Backfill: "requested" });
    });

    it.each([
      ["without backfillMonths", event("Create", ["team"])],
      [
        "on an update that adds no key",
        event("Update", ["team"], { old: ["team", "env"], backfillMonths: 3 }),
      ],
    ])("doesn't backfill %s", async (_, e) => {
      const { api, backfills } = fakeApi(["team", "env"]);

      const result = await runCostAllocationTags(e, api);

      expect(backfills).toEqual([]);
      expect(result.Data).toEqual({ Backfill: "none" });
    });

    it("doesn't backfill on delete", async () => {
      const { api, backfills } = fakeApi(["team"]);

      await runCostAllocationTags(event("Delete", ["team"], { backfillMonths: 3 }), api);

      expect(backfills).toEqual([]);
    });

    it("warns, and doesn't fail, when AWS refuses a backfill", async () => {
      const { api, warnings } = fakeApi(["team"]);
      const refused = new Error("A backfill ran less than 24 hours ago.");
      refused.name = "BackfillLimitExceededException";
      api.startBackfill = () => Promise.reject(refused);

      const result = await runCostAllocationTags(
        event("Create", ["team"], { backfillMonths: 3 }),
        api,
      );

      expect(warnings).toEqual([expect.stringMatching(/less than 24 hours ago\. Request one/)]);
      expect(result.Data).toEqual({ Backfill: "refused" });
    });

    it("fails when the backfill fails for another reason", async () => {
      const { api } = fakeApi(["team"]);
      api.startBackfill = () => Promise.reject(new Error("Rate exceeded"));

      await expect(
        runCostAllocationTags(event("Create", ["team"], { backfillMonths: 3 }), api),
      ).rejects.toThrow("Rate exceeded");
    });
  });

  it("runs once serialised, as the provider Lambda runs it", async () => {
    const serialised = runInNewContext(
      `${runCostAllocationTags.toString()}\nrunCostAllocationTags`,
    ) as typeof runCostAllocationTags;
    const { api, calls } = fakeApi(["team", "env"]);

    await serialised(event("Update", ["team"], { deactivate: true, old: ["team", "env"] }), api);

    expect(statuses(calls)).toEqual(["team=Active", "env=Inactive"]);
  });
});
