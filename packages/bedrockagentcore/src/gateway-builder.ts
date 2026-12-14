import { Arn, Lazy, Stack } from "aws-cdk-lib";
import {
  type AddLambdaTargetOptions,
  Gateway,
  GATEWAY_KMS_KEY_PERMS,
  type GatewayProps,
  type GatewayTarget,
} from "aws-cdk-lib/aws-bedrockagentcore";
import { type IRole, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import type { IConstruct } from "constructs";
import {
  COPY_STATE,
  type Lifecycle,
  resolve,
  type Resolvable,
  sanitizeConstructId,
} from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import {
  type AlarmConfigurer,
  AlarmDefinitionBuilder,
  type AlarmsOf,
  type WithCustomAlarms,
} from "@composurecdk/cloudwatch";
import { createRoleBuilder } from "@composurecdk/iam";
import {
  type AgentCoreMetricSource,
  buildAgentCoreAlarms,
  type GatewayAlarmConfig,
  type GatewayAlarmKey,
  gatewayAlarmSpecs,
  perMinute,
} from "./alarms.js";
import { GATEWAY_DEFAULTS } from "./gateway-defaults.js";

/** Configuration properties for {@link createGatewayBuilder}. */
export interface GatewayBuilderProps extends Omit<GatewayProps, "role" | "kmsKey" | "tags"> {
  /**
   * The gateway's service role.
   * @default - a role trusted only by gateways in this account
   */
  role?: Resolvable<NonNullable<GatewayProps["role"]>>;

  /**
   * A customer managed key to encrypt the gateway with, as Security Hub
   * BedrockAgentCore.4 asks.
   * @default - an AWS managed key
   */
  kmsKey?: Resolvable<NonNullable<GatewayProps["kmsKey"]>>;

  /**
   * Configuration for the recommended alarms. Set to `false` to disable them;
   * alarms added with `addAlarm()` are unaffected.
   *
   * @default - system-error and throttle alarms
   */
  recommendedAlarms?: GatewayAlarmConfig | false;
}

/** A Lambda target, with the function {@link Resolvable}. */
export type GatewayLambdaTargetOptions = Omit<AddLambdaTargetOptions, "lambdaFunction"> & {
  lambdaFunction: Resolvable<AddLambdaTargetOptions["lambdaFunction"]>;
};

/** The build output of an {@link IGatewayBuilder}. */
export interface GatewayBuilderResult {
  gateway: Gateway;
  /** Targets added with `addLambdaTarget()` or `addTarget()`, keyed by key. */
  targets: Record<string, GatewayTarget>;
  /**
   * The CloudWatch alarms created, keyed by alarm key. A recommended alarm is
   * `Alarm | undefined`: it may be disabled or opt-in. Any other key is a
   * compile error; read a custom alarm through {@link WithCustomAlarms}.
   */
  alarms: AlarmsOf<GatewayAlarmKey>;
}

/**
 * A fluent builder for an Amazon Bedrock AgentCore gateway.
 *
 * @see {@link createGatewayBuilder}
 */
export type IGatewayBuilder = ITaggedBuilder<GatewayBuilderProps, GatewayBuilder>;

/** Adds a target to the gateway, using `id` (its key, sanitised) as the construct id. */
export type GatewayTargetFactory = (
  gateway: Gateway,
  id: string,
  context: Record<string, object>,
) => GatewayTarget;

class GatewayBuilder implements Lifecycle<WithCustomAlarms<GatewayBuilderResult, string>> {
  props: Partial<GatewayBuilderProps> = {};
  readonly #customAlarms: AlarmDefinitionBuilder<AgentCoreMetricSource>[] = [];
  readonly #targets = new Map<string, GatewayTargetFactory>();

  /**
   * Adds a Lambda target; the function may come from a sibling via `ref(...)`.
   * Its tools are named `<key>___<tool>` unless `gatewayTargetName` is set.
   */
  addLambdaTarget(key: string, options: GatewayLambdaTargetOptions): this {
    return this.addTarget(key, (gateway, id, context) =>
      gateway.addLambdaTarget(id, {
        gatewayTargetName: key,
        ...options,
        lambdaFunction: resolve(options.lambdaFunction, context),
      }),
    );
  }

  /**
   * Adds any other target, e.g.
   * `(gateway, id) => gateway.addMcpServerTarget(id, { gatewayTargetName: "orders", … })`.
   */
  addTarget(key: string, factory: GatewayTargetFactory): this {
    if (this.#targets.has(key)) {
      throw new Error(`GatewayBuilder.addTarget: duplicate key "${key}".`);
    }
    this.#targets.set(key, factory);
    return this;
  }

  /** Adds a custom alarm on the gateway's metrics. */
  addAlarm(key: string, configure: AlarmConfigurer<AgentCoreMetricSource>): this {
    this.#customAlarms.push(configure(new AlarmDefinitionBuilder<AgentCoreMetricSource>(key)));
    return this;
  }

  /**
   * Adds a set of custom alarms in one call: each entry exactly as if by
   * `addAlarm(key, configure)`, in the record's iteration order.
   */
  addAlarms(alarms: Record<string, AlarmConfigurer<AgentCoreMetricSource>>): this {
    for (const [key, configure] of Object.entries(alarms)) {
      this.addAlarm(key, configure);
    }
    return this;
  }

  /** @internal — see ADR-0005. */
  [COPY_STATE](target: GatewayBuilder): void {
    target.#customAlarms.push(...this.#customAlarms);
    for (const [key, factory] of this.#targets) target.#targets.set(key, factory);
  }

  build(
    scope: IConstruct,
    id: string,
    context: Record<string, object> = {},
  ): WithCustomAlarms<GatewayBuilderResult, string> {
    const { role: roleRef, kmsKey: kmsKeyRef, recommendedAlarms, ...rest } = this.props;
    const kmsKey = kmsKeyRef && resolve(kmsKeyRef, context);
    const role: IRole =
      roleRef === undefined
        ? // Resolved at synth, once the gateway has its name.
          buildServiceRole(scope, id, context, (): string => gateway.gatewayName)
        : resolve(roleRef, context);
    // CDK grants these only to the role it creates.
    kmsKey?.grant(role, ...GATEWAY_KMS_KEY_PERMS);

    const gateway: Gateway = new Gateway(scope, id, {
      ...GATEWAY_DEFAULTS,
      ...rest,
      role,
      ...(kmsKey && { kmsKey }),
    });
    const targets = Object.fromEntries(
      [...this.#targets].map(([key, factory]) => [
        key,
        factory(gateway, sanitizeConstructId(key), context),
      ]),
    );
    const alarms = buildAgentCoreAlarms(
      scope,
      id,
      gatewayMetrics(gateway),
      gatewayAlarmSpecs(`AgentCore gateway ${gateway.gatewayName}`),
      recommendedAlarms,
      this.#customAlarms,
    );
    return { gateway, targets, alarms };
  }
}

/** A gateway's invocation metrics, with dimensions set here rather than by CDK's release. */
function gatewayMetrics(gateway: Gateway): AgentCoreMetricSource {
  return perMinute({
    metric: (metricName, options) =>
      gateway.metric(metricName, {
        ...options,
        dimensionsMap: {
          Operation: "InvokeGateway",
          Protocol: gateway.protocolConfiguration.protocolType,
          Resource: gateway.gatewayArn,
          ...options?.dimensionsMap,
        },
      }),
  });
}

/** A service role the service can assume only on behalf of this gateway. */
function buildServiceRole(
  scope: IConstruct,
  id: string,
  context: Record<string, object>,
  gatewayName: () => string,
): IRole {
  const stack = Stack.of(scope);
  const principal = new ServicePrincipal("bedrock-agentcore.amazonaws.com", {
    conditions: {
      StringEquals: { "aws:SourceAccount": stack.account },
      ArnLike: {
        "aws:SourceArn": Arn.format(
          {
            service: "bedrock-agentcore",
            resource: "gateway",
            resourceName: `${Lazy.string({ produce: gatewayName })}*`,
          },
          stack,
        ),
      },
    },
  });
  return createRoleBuilder().assumedBy(principal).build(scope, `${id}ServiceRole`, context).role;
}

/**
 * Creates a builder for an Amazon Bedrock AgentCore gateway, with IAM inbound
 * auth ({@link GATEWAY_DEFAULTS}) and a service role trusted only for this
 * gateway. Grant callers with {@link gatewayGrants}.
 *
 * @example
 * ```ts
 * createGatewayBuilder()
 *   .gatewayName("support-tools")
 *   .addLambdaTarget("orders", {
 *     lambdaFunction: ref<FunctionBuilderResult>("orders").get("function"),
 *     toolSchema: ToolSchema.fromLocalAsset("tools/orders.json"),
 *   });
 * ```
 *
 * @see https://docs.aws.amazon.com/IAM/latest/UserGuide/confused-deputy.html
 */
export function createGatewayBuilder(): IGatewayBuilder {
  return taggedBuilder<GatewayBuilderProps, GatewayBuilder>(GatewayBuilder);
}
