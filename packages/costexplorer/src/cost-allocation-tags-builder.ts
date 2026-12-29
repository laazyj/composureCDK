import { CustomResource, Duration, RemovalPolicy } from "aws-cdk-lib";
import { Effect, PolicyStatement } from "aws-cdk-lib/aws-iam";
import { Code, Function as LambdaFunction, Runtime, RuntimeFamily } from "aws-cdk-lib/aws-lambda";
import type { LogGroup } from "aws-cdk-lib/aws-logs";
import { Provider } from "aws-cdk-lib/custom-resources";
import type { Construct } from "constructs";
import { COPY_STATE, type Lifecycle } from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import { createLogGroupBuilder } from "@composurecdk/logs";
import { runCostAllocationTags } from "./cost-allocation-tags-handler.js";
import { COST_ALLOCATION_TAGS_DEFAULTS } from "./defaults.js";
import { validateCostAllocationTagKey } from "./names.js";

/**
 * The provider Lambda: the serialised {@link runCostAllocationTags} and a thin
 * `@aws-sdk/client-cost-explorer` adapter. The SDK resolves Cost Explorer's
 * single endpoint whatever the Lambda's Region.
 */
const HANDLER = `
const {
  CostExplorerClient,
  StartCostAllocationTagBackfillCommand,
  UpdateCostAllocationTagsStatusCommand,
} = require("@aws-sdk/client-cost-explorer");
${runCostAllocationTags.toString()}
exports.handler = async (event) => {
  const ce = new CostExplorerClient({});
  return runCostAllocationTags(event, {
    updateStatus: async (CostAllocationTagsStatus) =>
      (await ce.send(new UpdateCostAllocationTagsStatusCommand({ CostAllocationTagsStatus }))).Errors ?? [],
    startBackfill: (BackfillFrom) => ce.send(new StartCostAllocationTagBackfillCommand({ BackfillFrom })),
    now: () => new Date(),
    warn: (message) => console.warn(message),
  });
};
`;

/** How many months back AWS lets a backfill start. */
const MAX_BACKFILL_MONTHS = 12;

/**
 * Configuration for the cost allocation tags builder. Name the keys with
 * `activate()`.
 */
export interface CostAllocationTagsBuilderProps {
  /**
   * What happens to the activation when a key leaves the builder or the
   * stack. `RETAIN` leaves the keys active; `DESTROY` deactivates them.
   *
   * @default RemovalPolicy.RETAIN — see {@link COST_ALLOCATION_TAGS_DEFAULTS}
   */
  removalPolicy?: RemovalPolicy.RETAIN | RemovalPolicy.DESTROY;
  /**
   * Requests a backfill when a deploy activates a key it hadn't before, so
   * the key's costs count from the first day of the month `months` before the
   * current one: `0` for the current month, up to `12`. A backfill applies
   * every key's current status in the account, not only these keys'.
   *
   * @default - no backfill
   */
  backfill?: { months: number };
}

/** The constructs created by the cost allocation tags builder. */
export interface CostAllocationTagsBuilderResult {
  /**
   * The `Custom::CostAllocationTags` resource that activates the keys. Its
   * `Backfill` attribute says what the last create or update did about a
   * backfill: `requested`, `refused` or `none`.
   */
  activation: CustomResource;
  /** The log group that the handler and CDK's provider framework write to. */
  logGroup: LogGroup;
}

/**
 * A fluent builder that activates cost allocation tags, so Cost Explorer,
 * budgets and Cost Anomaly Detection can filter and group costs by them.
 *
 * Activation applies to the whole account, and works only in an
 * organization's management account or a standalone account.
 */
export type ICostAllocationTagsBuilder = ITaggedBuilder<
  CostAllocationTagsBuilderProps,
  CostAllocationTagsBuilder
>;

class CostAllocationTagsBuilder implements Lifecycle<CostAllocationTagsBuilderResult> {
  props: Partial<CostAllocationTagsBuilderProps> = {};
  readonly #tagKeys = new Set<string>();

  /**
   * Adds tag keys to activate, exactly as `ListCostAllocationTags` returns
   * them. Keys are case sensitive, and an AWS generated key starts with `aws:`.
   * Calls add up, and a key given twice is activated once.
   */
  activate(tagKeys: readonly string[]): this {
    for (const key of tagKeys) {
      validateCostAllocationTagKey(key);
      this.#tagKeys.add(key);
    }
    return this;
  }

  /** @internal — see ADR-0005. */
  [COPY_STATE](target: CostAllocationTagsBuilder): void {
    for (const key of this.#tagKeys) target.#tagKeys.add(key);
  }

  build(
    scope: Construct,
    id: string,
    context: Record<string, object> = {},
  ): CostAllocationTagsBuilderResult {
    const describe = `CostAllocationTagsBuilder "${id}"`;
    const { removalPolicy = COST_ALLOCATION_TAGS_DEFAULTS.removalPolicy, backfill } = this.props;
    if (this.#tagKeys.size === 0) {
      throw new Error(`${describe}: name the tag keys to activate with activate().`);
    }
    const months = backfill?.months;
    if (
      months !== undefined &&
      (!Number.isInteger(months) || months < 0 || months > MAX_BACKFILL_MONTHS)
    ) {
      throw new Error(
        `${describe}: backfill months must be a whole number from 0 to ${String(MAX_BACKFILL_MONTHS)}, ` +
          `the furthest back AWS allows, not ${String(months)}.`,
      );
    }

    // Declared so Lambda does not create `/aws/lambda/<name>` on first
    // invocation with indefinite retention, outside the template.
    const logGroup = createLogGroupBuilder().build(scope, `${id}Logs`, context).logGroup;
    // A magic-string runtime, as in @composurecdk/ses's activation provider:
    // the enum member would pull the aws-cdk-lib floor up, and constructing it
    // at module scope would mutate CDK's shared `Runtime.ALL` on import.
    const runtime = new Runtime("nodejs24.x", RuntimeFamily.NODEJS, { supportsInlineCode: true });
    const onEvent = new LambdaFunction(scope, `${id}Fn`, {
      runtime,
      logGroup,
      handler: "index.handler",
      code: Code.fromInline(HANDLER),
      timeout: Duration.minutes(1),
    });
    // An account-level action: it has no resource to scope to.
    onEvent.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: [
          "ce:UpdateCostAllocationTagsStatus",
          ...(months !== undefined ? ["ce:StartCostAllocationTagBackfill"] : []),
        ],
        resources: ["*"],
      }),
    );
    const provider = new Provider(scope, `${id}Provider`, { onEventHandler: onEvent, logGroup });
    const activation = new CustomResource(scope, id, {
      serviceToken: provider.serviceToken,
      resourceType: "Custom::CostAllocationTags",
      // Sorted, so the order keys were added in doesn't cause an update.
      properties: {
        TagKeys: [...this.#tagKeys].sort(),
        Deactivate: String(removalPolicy === RemovalPolicy.DESTROY),
        ...(months !== undefined && { BackfillMonths: String(months) }),
      },
    });
    return { activation, logGroup };
  }
}

/**
 * Creates a builder that activates cost allocation tags, backed by a custom
 * resource that fails the deploy if any key isn't activated.
 *
 * @example
 * ```ts
 * createCostAllocationTagsBuilder()
 *   .activate(["team", "cost-centre"])
 *   .build(stack, "CostAllocationTags");
 * ```
 */
export function createCostAllocationTagsBuilder(): ICostAllocationTagsBuilder {
  return taggedBuilder<CostAllocationTagsBuilderProps, CostAllocationTagsBuilder>(
    CostAllocationTagsBuilder,
  );
}
