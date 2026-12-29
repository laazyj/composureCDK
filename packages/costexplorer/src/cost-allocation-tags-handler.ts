/**
 * Decision logic for the cost allocation tag custom resource, kept as a typed,
 * unit-tested function. The builder serialises {@link runCostAllocationTags}
 * into the provider Lambda with `.toString()` and supplies a
 * {@link CostAllocationTagsApi} backed by `@aws-sdk/client-cost-explorer`,
 * which the Lambda runtime provides. Being serialised, the function must not
 * refer to anything outside its own body.
 */

/** The custom resource's properties. CloudFormation passes every value as a string. */
export interface CostAllocationTagsProperties {
  /** The tag keys to activate. */
  readonly TagKeys: readonly string[];
  /** `"true"` to deactivate a key when it leaves the resource, or the resource is deleted. */
  readonly Deactivate: string;
  /**
   * How many months before the current one a backfill starts from, `"0"` to
   * `"12"`, requested when a deploy activates a key it hadn't before.
   *
   * @default - no backfill
   */
  readonly BackfillMonths?: string;
}

/** The CloudFormation custom-resource event fields the handler reads. */
export interface CostAllocationTagsEvent {
  readonly RequestType: "Create" | "Update" | "Delete";
  readonly ResourceProperties: CostAllocationTagsProperties;
  /** @default - absent except on update */
  readonly OldResourceProperties?: CostAllocationTagsProperties;
}

/** One entry of `UpdateCostAllocationTagsStatus`'s `Errors`. */
export interface CostAllocationTagStatusError {
  /** @default - absent when the API doesn't name the key */
  readonly TagKey?: string;
  /** @default - absent when the API gives no code */
  readonly Code?: string;
  /** @default - absent when the API gives no message */
  readonly Message?: string;
}

/** What the handler needs from Cost Explorer and the runtime, abstracted so the logic is testable. */
export interface CostAllocationTagsApi {
  /**
   * Calls `UpdateCostAllocationTagsStatus` with at most 20 entries, and
   * returns its `Errors`: the keys it didn't update.
   */
  updateStatus(
    entries: { TagKey: string; Status: "Active" | "Inactive" }[],
  ): Promise<readonly CostAllocationTagStatusError[]>;
  /** Calls `StartCostAllocationTagBackfill` from `backfillFrom`, an ISO 8601 date. */
  startBackfill(backfillFrom: string): Promise<unknown>;
  /** The current time. */
  now(): Date;
  /** Logs a problem that doesn't fail the deploy. */
  warn(message: string): void;
}

/**
 * On create and update, activates every key, and fails if any key isn't
 * activated: `UpdateCostAllocationTagsStatus` returns HTTP 200 with the keys it
 * couldn't find listed in `Errors`. With `Deactivate`, an update also
 * deactivates the keys it drops, and a delete deactivates them all.
 *
 * Deactivation never fails the deploy. A key that can't be found can't be
 * active, and failing would block the stack's delete or rollback.
 *
 * With `BackfillMonths`, a deploy that activates a key it hadn't before then
 * requests a backfill, so cost data from that month on uses each key's
 * current status. A backfill AWS refuses, because another ran in the last
 * 24 hours, is logged rather than failing a deploy whose keys are already
 * active. `Data.Backfill` reports what happened: `"requested"`, `"refused"`
 * or `"none"`.
 */
export async function runCostAllocationTags(
  event: CostAllocationTagsEvent,
  api: CostAllocationTagsApi,
): Promise<{
  PhysicalResourceId: string;
  Data?: { Backfill: "requested" | "refused" | "none" };
}> {
  const PhysicalResourceId = "cost-allocation-tags";
  const { TagKeys: keys, Deactivate } = event.ResourceProperties;
  const listErrors = (errors: readonly CostAllocationTagStatusError[]) =>
    errors
      .map((e) => `"${e.TagKey ?? "?"}" (${e.Message ?? e.Code ?? "no reason given"})`)
      .join(", ");

  const setStatus = async (tagKeys: readonly string[], Status: "Active" | "Inactive") => {
    const errors: CostAllocationTagStatusError[] = [];
    // The API takes at most 20 entries a call.
    for (let i = 0; i < tagKeys.length; i += 20) {
      const batch = tagKeys.slice(i, i + 20);
      try {
        errors.push(...(await api.updateStatus(batch.map((TagKey) => ({ TagKey, Status })))));
      } catch (error) {
        // A batch with no key that exists fails outright with a ValidationException.
        if ((error as Error).name !== "ValidationException") throw error;
        errors.push(...batch.map((TagKey) => ({ TagKey, Message: (error as Error).message })));
      }
    }
    return errors;
  };

  const deactivate = async (tagKeys: readonly string[]) => {
    if (Deactivate !== "true" || tagKeys.length === 0) return;
    const errors = await setStatus(tagKeys, "Inactive");
    if (errors.length > 0) {
      api.warn(`Didn't deactivate cost allocation tags ${listErrors(errors)}.`);
    }
  };

  if (event.RequestType === "Delete") {
    await deactivate(keys);
    return { PhysicalResourceId };
  }

  const guidance =
    "A tag key can be activated only once a resource carries it, and it can take up to 24 hours " +
    "to appear after it is first applied: deploy again later. Cost allocation tags can be " +
    "activated only in an organization's management account or a standalone account.";
  // Every key, not only the added ones, so a key deactivated outside the
  // stack is active again after the next deploy.
  let errors: CostAllocationTagStatusError[];
  try {
    errors = await setStatus(keys, "Active");
  } catch (error) {
    throw new Error(
      `Couldn't activate cost allocation tags ${keys.map((k) => `"${k}"`).join(", ")}: ${(error as Error).message}. ${guidance}`,
      { cause: error },
    );
  }
  if (errors.length > 0) {
    throw new Error(`Couldn't activate cost allocation tags ${listErrors(errors)}. ${guidance}`);
  }

  const old = event.OldResourceProperties?.TagKeys ?? [];
  await deactivate(old.filter((k) => !keys.includes(k)));

  const { BackfillMonths } = event.ResourceProperties;
  if (BackfillMonths === undefined || !keys.some((k) => !old.includes(k))) {
    return { PhysicalResourceId, Data: { Backfill: "none" } };
  }
  // The first day of the month, BackfillMonths before the current one, as
  // the API takes it: no milliseconds.
  const now = api.now();
  const backfillFrom =
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - Number(BackfillMonths), 1))
      .toISOString()
      .slice(0, 19) + "Z";
  try {
    await api.startBackfill(backfillFrom);
  } catch (error) {
    if ((error as Error).name !== "BackfillLimitExceededException") throw error;
    api.warn(
      `Didn't backfill cost allocation tags: ${(error as Error).message} Request one from the ` +
        "Billing console's Cost allocation tags page, or with " +
        "`aws ce start-cost-allocation-tag-backfill`.",
    );
    return { PhysicalResourceId, Data: { Backfill: "refused" } };
  }
  return { PhysicalResourceId, Data: { Backfill: "requested" } };
}
