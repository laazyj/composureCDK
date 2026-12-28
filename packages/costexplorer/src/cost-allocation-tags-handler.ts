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

/** What the handler needs from Cost Explorer, abstracted so the logic is testable. */
export interface CostAllocationTagsApi {
  /**
   * Calls `UpdateCostAllocationTagsStatus` with at most 20 entries, and
   * returns its `Errors`: the keys it didn't update.
   */
  updateStatus(
    entries: { TagKey: string; Status: "Active" | "Inactive" }[],
  ): Promise<readonly CostAllocationTagStatusError[]>;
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
 */
export async function runCostAllocationTags(
  event: CostAllocationTagsEvent,
  api: CostAllocationTagsApi,
): Promise<{ PhysicalResourceId: string }> {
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
  return { PhysicalResourceId };
}
