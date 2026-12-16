import {
  type CfnDistribution,
  Distribution,
  type DistributionProps,
  type AddBehaviorOptions,
  type BehaviorOptions,
  type Function as CfFunction,
  type FunctionCode,
  type FunctionEventType,
  type FunctionProps,
  type FunctionRuntime,
  type ResponseHeadersPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { Stack } from "aws-cdk-lib";
import { type Bucket, type IBucket, ObjectOwnership } from "aws-cdk-lib/aws-s3";
import { type Construct } from "constructs";
import { COPY_STATE, type Lifecycle, resolve, type Resolvable } from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import {
  type AlarmConfigurer,
  AlarmDefinitionBuilder,
  type AlarmsOf,
  type WithCustomAlarms,
} from "@composurecdk/cloudwatch";
import { createAccessLogsBucketBuilder, type IBucketBuilder } from "@composurecdk/s3";
import type {
  DistributionAlarmConfig,
  DistributionAlarmKey,
  FunctionAlarmConfig,
} from "./alarm-config.js";
import { BEHAVIOR_DEFAULTS, effectiveDistributionDefaults } from "./defaults.js";
import { acknowledgeListBucketRisk } from "./list-bucket-acknowledgement.js";
import { guardOriginObjectExpiration } from "./origin-expiration-guard.js";
import { resolveBehaviors } from "./resolve-behaviors.js";
import {
  createResponseHeadersPolicyBuilder,
  type IResponseHeadersPolicyBuilder,
} from "./response-headers-policy-builder.js";
import { pathPatternSlug } from "./behavior-function-alarms.js";
import { buildCloudFrontAlarms } from "./cloudfront-alarm-builder.js";
import {
  type CloudFrontLogDeliveryBuilderResult,
  createCloudFrontLogDeliveryBuilder,
  DELIVERY_REGION,
  noteLegacyDefault,
  type StandardLogDelivery,
  type StandardLoggingConfig,
} from "./standard-logging.js";

/**
 * Per-function metadata exposed on {@link DistributionBuilderResult.functions}.
 * Bundles the CDK construct with the behavior context the builder used to
 * create it. Consumers (notably {@link createCloudFrontAlarmBuilder}) use the
 * `pathPattern`, `eventType`, and `recommendedAlarms` fields to reproduce the
 * same recommended alarms in a different stack.
 */
export interface FunctionEntry {
  /** The CloudFront Function created by the distribution builder. */
  function: CfFunction;

  /**
   * The behavior the function is attached to. `null` for the default behavior;
   * otherwise the path pattern (e.g. `"/api/*"`).
   */
  pathPattern: string | null;

  /** The viewer event the function handles. */
  eventType: FunctionEventType;

  /**
   * The {@link InlineFunctionDefinition.recommendedAlarms} value the user
   * supplied for this function.
   *
   * @default - absent when the user supplied none, which means the defaults
   */
  recommendedAlarms?: FunctionAlarmConfig | false;
}

/**
 * A CloudFront Function declared inline on a cache behavior. The distribution
 * builder creates the underlying {@link CfFunction} construct and wires it
 * into the behavior's function associations. Recommended alarms for the
 * function are emitted automatically, scoped to the behavior's path pattern.
 *
 * Only inline declarations are supported — there is no "bring your own
 * function" escape hatch, because the whole point of owning the function is
 * to emit path-scoped `FunctionExecutionErrors` / `FunctionValidationErrors`
 * / `FunctionThrottles` alarms that couldn't be emitted from an external
 * `IFunctionRef` (which exposes only an ARN, not a function name).
 *
 * @see https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-functions.html
 */
export interface InlineFunctionDefinition {
  /** The viewer event that should invoke the function. */
  eventType: FunctionEventType;

  /** The source for the function — `FunctionCode.fromInline()` or `.fromFile()`. */
  code: FunctionCode;

  /**
   * Explicit physical name for the function. Useful when operators search
   * CloudWatch logs or metrics by function name rather than by ARN.
   *
   * @default - CDK generates a name derived from the construct path
   */
  functionName?: string;

  /**
   * JavaScript runtime.
   * @default FunctionRuntime.JS_2_0
   */
  runtime?: FunctionRuntime;

  /**
   * Optional comment stored on the function resource.
   *
   * @default - the function name, as CDK sets it
   */
  comment?: string;

  /**
   * Key-value store to associate with the function. Only supported on the
   * `cloudfront-js-2.0` runtime.
   *
   * Accepts a concrete store or a {@link Ref} to one — typically the result
   * of a composed {@link createKeyValueStoreBuilder}. Declare that component
   * as a dependency.
   *
   * Read from CDK's own prop rather than named as `IKeyValueStore`, so it
   * tracks the `IKeyValueStore` → `IKeyValueStoreRef` migration in either
   * direction, the same way {@link DistributionBuilderProps.certificate}
   * does.
   *
   * @default - no key-value store
   */
  keyValueStore?: Resolvable<NonNullable<FunctionProps["keyValueStore"]>>;

  /**
   * Per-function alarm configuration. Set to `false` to disable all alarms for
   * this function, or override individual alarms via their config entry.
   *
   * **Region requirement:** CloudFront metrics are emitted in `us-east-1`
   * only. CloudWatch alarms are regional, so these alarms will only fire if
   * the containing stack is deployed in `us-east-1`. The builder emits a
   * synth-time warning if this isn't the case.
   *
   * @default - execution-error, validation-error and throttle alarms, each with
   * threshold 0
   *
   * @see https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/monitoring-functions.html
   */
  recommendedAlarms?: FunctionAlarmConfig | false;
}

/**
 * Configuration for the distribution's default cache behavior.
 *
 * The origin is set separately via {@link IDistributionBuilder.origin}. The
 * `functionAssociations` field from {@link AddBehaviorOptions} is replaced by
 * {@link functions}, which takes {@link InlineFunctionDefinition}s — the
 * builder owns the CloudFront Function constructs so it can emit alarms for
 * them.
 */
export interface DefaultBehaviorConfig extends Omit<
  AddBehaviorOptions,
  "functionAssociations" | "responseHeadersPolicy"
> {
  /**
   * CloudFront Functions to associate with the default behavior. At most one
   * function per {@link FunctionEventType} is allowed.
   *
   * @default - no functions
   */
  functions?: InlineFunctionDefinition[];

  /**
   * The response headers policy for this behavior. Accepts a concrete policy
   * or a {@link Ref} to one, typically the output of a composed
   * {@link createResponseHeadersPolicyBuilder}, so one policy can be shared
   * across distributions.
   *
   * @default - the distribution's {@link DistributionBuilderProps.responseHeaders}
   * policy when set, otherwise the managed `ResponseHeadersPolicy.SECURITY_HEADERS`
   */
  responseHeadersPolicy?: Resolvable<NonNullable<AddBehaviorOptions["responseHeadersPolicy"]>>;
}

/**
 * Configuration for a path-pattern cache behavior attached to the distribution
 * via {@link IDistributionBuilder.behavior}.
 *
 * Unlike {@link DefaultBehaviorConfig}, `origin` is required. It may be a
 * concrete `IOrigin` or a {@link Resolvable} (typically a {@link ref}) for
 * cross-component wiring.
 */
export interface AdditionalBehaviorConfig extends Omit<
  BehaviorOptions,
  "origin" | "functionAssociations" | "responseHeadersPolicy"
> {
  /** The origin for this behavior, concrete or resolved at build time. */
  origin: Resolvable<BehaviorOptions["origin"]>;

  /**
   * The response headers policy for this behavior, concrete or resolved at
   * build time; see {@link DefaultBehaviorConfig.responseHeadersPolicy}.
   *
   * @default - the distribution's {@link DistributionBuilderProps.responseHeaders}
   * policy when set, otherwise the managed `ResponseHeadersPolicy.SECURITY_HEADERS`
   */
  responseHeadersPolicy?: Resolvable<NonNullable<BehaviorOptions["responseHeadersPolicy"]>>;

  /**
   * CloudFront Functions to associate with this behavior. At most one
   * function per {@link FunctionEventType} is allowed.
   *
   * @default - no functions
   */
  functions?: InlineFunctionDefinition[];
}

/**
 * CloudFront standard logging (legacy) to S3. CloudFront writes these logs
 * through bucket ACLs, so the destination bucket must have ACLs enabled
 * (`BUCKET_OWNER_PREFERRED`). For an ACL-free bucket, use
 * {@link StandardLoggingConfig | standard logging (v2)} instead.
 *
 * `configure` cannot be combined with `destination` — a user-managed
 * destination is not built by this builder.
 *
 * @see https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/standard-logging-legacy-s3.html
 */
export interface LegacyAccessLogsConfig {
  /** @default - a bucket the builder creates, with ACLs enabled */
  destination?: IBucket;
  /** @default - no prefix */
  prefix?: string;
  /** @default false */
  includeCookies?: boolean;
  /**
   * Customize the auto-created logging sub-builder. Receives the builder
   * from `@composurecdk/s3`'s `createAccessLogsBucketBuilder()`, with
   * `objectOwnership: BUCKET_OWNER_PREFERRED`.
   *
   * The callback receives the build context, so anything `IBucketBuilder`
   * accepts as a `Resolvable` can be a `ref` to a sibling component.
   * Declare that component as a dependency.
   *
   * @default - the access-logs bucket builder's defaults, with
   * `objectOwnership: BUCKET_OWNER_PREFERRED`
   */
  configure?: (b: IBucketBuilder) => IBucketBuilder;
}

/**
 * Configures how CloudFront access logs are handled:
 *
 * - `false` disables them;
 * - `{ v2: {...} }` uses {@link StandardLoggingConfig | standard logging (v2)},
 *   whose S3 destination keeps ACLs disabled;
 * - any other object uses {@link LegacyAccessLogsConfig | legacy logging},
 *   which needs a bucket with ACLs enabled.
 */
export type AccessLogsConfig = false | LegacyAccessLogsConfig | { v2: StandardLoggingConfig };

/**
 * Configuration properties for the CloudFront distribution builder.
 *
 * Extends the CDK {@link DistributionProps} with additional builder-specific
 * options. `defaultBehavior` accepts a {@link DefaultBehaviorConfig} with
 * inline function definitions; additional behaviors are added via the
 * {@link IDistributionBuilder.behavior} method rather than the raw
 * `additionalBehaviors` record.
 *
 * The CDK `enableLogging`, `logBucket`, `logFilePrefix`, and
 * `logIncludesCookies` props are replaced by {@link accessLogs}, which
 * auto-creates a logging bucket with secure defaults by default.
 */
export interface DistributionBuilderProps extends Omit<
  DistributionProps,
  | "defaultBehavior"
  | "additionalBehaviors"
  | "enableLogging"
  | "logBucket"
  | "logFilePrefix"
  | "logIncludesCookies"
  | "certificate"
  | "webAclId"
> {
  /**
   * See {@link AccessLogsConfig}.
   *
   * @default - `{ v2: {} }` in `us-east-1`, otherwise `{ prefix: "logs/" }`
   */
  accessLogs?: AccessLogsConfig;

  /**
   * The ACM certificate to associate with the distribution for HTTPS.
   *
   * Accepts a concrete certificate or a {@link Ref} to one — typically the
   * output of a composed `@composurecdk/acm` certificate builder. The
   * certificate must be issued in `us-east-1`.
   *
   * The inner type is read from CDK's own prop rather than named as
   * `ICertificate`, so it tracks the `acm.ICertificate` →
   * `acm.ICertificateRef` migration in either direction — see the note in
   * this package's README.
   *
   * @default - the CloudFront wildcard certificate (`*.cloudfront.net`)
   */
  certificate?: Resolvable<NonNullable<DistributionProps["certificate"]>>;

  /**
   * The AWS WAF web ACL that protects the distribution: its ARN, as a
   * concrete value or a {@link Ref} — typically `webAcl.attrArn` from a
   * composed `@composurecdk/wafv2` web ACL builder with scope `CLOUDFRONT`,
   * which must be created in `us-east-1`.
   *
   * The inner type is read from CDK's own prop, so it tracks the installed
   * `aws-cdk-lib`.
   *
   * @default - no web ACL
   */
  webAclId?: Resolvable<NonNullable<DistributionProps["webAclId"]>>;

  /**
   * Configuration for the default cache behavior. The origin is set via
   * {@link IDistributionBuilder.origin}. Inline CloudFront Functions declared
   * in `functions` are created by the builder and receive path-scoped alarms
   * automatically.
   *
   * @default - redirects HTTP to HTTPS and applies the `SECURITY_HEADERS` response
   * headers policy
   */
  defaultBehavior?: DefaultBehaviorConfig;

  /**
   * Adds to the security headers on every behavior that does not set its own
   * `responseHeadersPolicy`, rather than replacing them.
   *
   * The callback receives a response headers policy builder that starts from
   * the headers of CloudFront's managed `SecurityHeadersPolicy`
   * ({@link SECURITY_HEADERS_BEHAVIOR}). Add headers with
   * `.customHeader(header, value, override?)`, and change or drop a security
   * header with `.securityHeadersBehavior({...})`, which merges header by
   * header. The distribution builder builds one custom policy from it, with
   * construct id `${id}ResponseHeaders`, and attaches it in place of the
   * managed policy. A behavior's own `responseHeadersPolicy` always wins.
   *
   * Custom response headers policies count against a quota of 20 per
   * account; managed ones do not. So nothing is built when every behavior
   * sets its own policy, or sets `responseHeadersPolicy: undefined` to have
   * none. To share one policy between distributions instead, build it with
   * {@link createResponseHeadersPolicyBuilder} and give each behavior's
   * `responseHeadersPolicy` a `ref` to it.
   *
   * @default - no custom policy: behaviors use the managed
   * `ResponseHeadersPolicy.SECURITY_HEADERS`
   *
   * @example Revalidate every response, including custom error pages.
   * ```ts
   * createDistributionBuilder()
   *   .origin(siteOrigin)
   *   .responseHeaders((h) => h.customHeader("Cache-Control", "public, max-age=0, must-revalidate"));
   * ```
   *
   * @see https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/modifying-response-headers.html
   */
  responseHeaders?: (b: IResponseHeadersPolicyBuilder) => IResponseHeadersPolicyBuilder;

  /**
   * Configuration for AWS-recommended CloudWatch alarms at the **distribution**
   * level (5xx error rate, origin latency).
   *
   * Per-function alarm shapes (`FunctionExecutionErrors`,
   * `FunctionValidationErrors`, `FunctionThrottles`) are configured per
   * function via {@link InlineFunctionDefinition.recommendedAlarms}, because
   * their correct disposition depends on the behavior the function is
   * attached to. The kill switch below (`recommendedAlarms: false`) still
   * applies to function alarms — see below.
   *
   * **Region requirement:** CloudFront metrics are emitted in `us-east-1`
   * only. CloudWatch alarms are regional, so every alarm created by this
   * builder will only fire if the containing stack is deployed in
   * `us-east-1`. The builder emits a synth-time warning if this isn't the
   * case. For multi-region deployments, set `recommendedAlarms: false` here
   * and use {@link createCloudFrontAlarmBuilder} routed to a `us-east-1`
   * stack via `compose().withStacks()`.
   *
   * Set to `false` to disable all recommended alarms (both distribution-level
   * and per-function). Custom alarms added via
   * {@link IDistributionBuilder.addAlarm} are unaffected. To disable a single
   * function's alarms, set `recommendedAlarms: false` on the corresponding
   * {@link InlineFunctionDefinition}.
   *
   * No alarm actions are configured by default since notification methods
   * are user-specific. Access alarms from the build result or use an
   * `afterBuild` hook to apply actions.
   *
   * @default - 5xx error rate and origin latency alarms, plus each function's alarms
   *
   * @example Tighter dist-level threshold; function alarms unchanged.
   * ```ts
   * createDistributionBuilder()
   *   .origin(siteOrigin)
   *   .recommendedAlarms({ errorRate: { threshold: 2 } });
   * ```
   *
   * @example Multi-region setup — suppress all alarms here, recreate them in
   * a `us-east-1` stack via {@link createCloudFrontAlarmBuilder}.
   * ```ts
   * createDistributionBuilder()
   *   .origin(siteOrigin)
   *   .recommendedAlarms(false);
   * ```
   *
   * @see https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Best_Practice_Recommended_Alarms_AWS_Services.html#CloudFront
   */
  recommendedAlarms?: DistributionAlarmConfig | false;
}

/**
 * The build output of an {@link IDistributionBuilder}. Contains the CDK
 * constructs created during {@link Lifecycle.build}, keyed by role.
 */
export interface DistributionBuilderResult {
  /** The CloudFront distribution construct created by the builder. */
  distribution: Distribution;

  /**
   * The S3 bucket created for access logging.
   *
   * @default - absent when access logging is disabled or the user provided their
   * own destination
   */
  accessLogsBucket?: Bucket;

  /**
   * The CloudWatch Logs delivery resources.
   *
   * @default - absent unless the builder built a standard logging (v2) delivery
   */
  logDelivery?: StandardLogDelivery;

  /**
   * The custom response headers policy built from
   * {@link DistributionBuilderProps.responseHeaders}.
   *
   * @default - absent unless `responseHeaders` is set and a behavior uses it
   */
  responseHeadersPolicy?: ResponseHeadersPolicy;

  /**
   * CloudFront Functions created by the builder for inline function
   * definitions, keyed by `<behaviorScope><EventType>` —
   * e.g. `defaultBehaviorViewerRequest`, `behaviorApiStarViewerRequest`.
   * Each entry bundles the {@link CfFunction} with the behavior context
   * (`pathPattern`, `eventType`) and the per-function `recommendedAlarms`
   * config the user supplied. Empty if no inline functions were declared.
   */
  functions: Record<string, FunctionEntry>;

  /**
   * CloudWatch alarms created for the distribution and its inline functions,
   * keyed by alarm name. Distribution-level keys: `errorRate`, `originLatency`.
   * Function-level keys are prefixed by behavior scope and event type —
   * e.g. `defaultBehaviorViewerRequestExecutionErrors`.
   *
   * Includes both recommended alarms and custom alarms added via
   * {@link IDistributionBuilder.addAlarm}. Empty when `recommendedAlarms` is
   * `false` and no custom alarms were added. No alarm actions are configured.
   *
   * A recommended alarm is `Alarm | undefined`: it may be disabled, or belong
   * to a behavior function the distribution does not have. Any other key is a
   * compile error; read a custom alarm through {@link WithCustomAlarms}.
   */
  alarms: AlarmsOf<DistributionAlarmKey>;
}

/**
 * A fluent builder for configuring and creating a CloudFront distribution.
 *
 * Properties from CDK {@link DistributionProps} are exposed as overloaded
 * getter/setter methods. The origin is set via {@link origin}, which accepts
 * a concrete `IOrigin` or a {@link Ref} for cross-component wiring.
 * Additional cache behaviors are added via {@link behavior}, which takes a
 * path pattern and a config including its own origin and inline functions.
 *
 * The builder implements {@link Lifecycle}, so it can be used directly as a
 * component in a {@link compose | composed system}. When built, it creates a
 * CloudFront distribution, any inline CloudFront Functions declared on its
 * behaviors, and AWS-recommended alarms scoped per-behavior.
 *
 * @example
 * ```ts
 * const cdn = createDistributionBuilder()
 *   .origin(siteOrigin)
 *   .defaultBehavior({
 *     functions: [{
 *       eventType: FunctionEventType.VIEWER_REQUEST,
 *       code: FunctionCode.fromFile({ filePath: "src/edge/rewrite.js" }),
 *     }],
 *   })
 *   .behavior("/api/*", {
 *     origin: apiOrigin,
 *     cachePolicy: CachePolicy.CACHING_DISABLED,
 *     functions: [{
 *       eventType: FunctionEventType.VIEWER_REQUEST,
 *       code: FunctionCode.fromFile({ filePath: "src/edge/api-auth.js" }),
 *     }],
 *   });
 * ```
 */
export type IDistributionBuilder = ITaggedBuilder<DistributionBuilderProps, DistributionBuilder>;

class DistributionBuilder implements Lifecycle<
  WithCustomAlarms<DistributionBuilderResult, string>
> {
  props: Partial<DistributionBuilderProps> = {};
  #origin?: Resolvable<BehaviorOptions["origin"]>;
  readonly #additionalBehaviors = new Map<string, AdditionalBehaviorConfig>();
  readonly #behaviorSlugs = new Map<string, string>();
  readonly #customAlarms: AlarmDefinitionBuilder<Distribution>[] = [];

  addAlarm(key: string, configure: AlarmConfigurer<Distribution>): this {
    this.#customAlarms.push(configure(new AlarmDefinitionBuilder<Distribution>(key)));
    return this;
  }

  /**
   * Adds a set of custom alarms in one call: each entry exactly as if by
   * `addAlarm(key, configure)`, in the record's iteration order.
   */
  addAlarms(alarms: Record<string, AlarmConfigurer<Distribution>>): this {
    for (const [key, configure] of Object.entries(alarms)) {
      this.addAlarm(key, configure);
    }
    return this;
  }

  /**
   * Sets the default origin for the distribution.
   *
   * Accepts a concrete `IOrigin` or a {@link Ref} that resolves to one
   * at build time — enabling cross-component wiring with S3 buckets.
   *
   * @param origin - The origin or a Ref to one.
   * @returns This builder for chaining.
   */
  origin(origin: Resolvable<BehaviorOptions["origin"]>): this {
    this.#origin = origin;
    return this;
  }

  /**
   * Adds an additional cache behavior for a path pattern. The behavior's
   * origin is required (concrete or Resolvable). Any inline functions are
   * created by the builder and receive per-behavior alarms scoped to the
   * path pattern.
   *
   * @throws If a behavior for the same path pattern has already been added.
   */
  behavior(pathPattern: string, config: AdditionalBehaviorConfig): this {
    if (this.#additionalBehaviors.has(pathPattern)) {
      throw new Error(
        `DistributionBuilder: behavior for path pattern "${pathPattern}" is already defined.`,
      );
    }
    // Alarm keys and Function construct ids are derived from a PascalCase slug
    // of the path pattern. Patterns that differ only by stripped characters
    // (e.g. `/*.html` vs `*.html`) would collide downstream at createAlarms() —
    // surface the collision here with the patterns named.
    const slug = pathPatternSlug(pathPattern);
    const existingPattern = this.#behaviorSlugs.get(slug);
    if (existingPattern !== undefined) {
      throw new Error(
        `DistributionBuilder: path pattern "${pathPattern}" produces the same alarm/construct ` +
          `slug ("${slug}") as "${existingPattern}". Pick distinct patterns.`,
      );
    }
    this.#behaviorSlugs.set(slug, pathPattern);
    this.#additionalBehaviors.set(pathPattern, config);
    return this;
  }

  /** @internal — see ADR-0005. */
  [COPY_STATE](target: DistributionBuilder): void {
    target.#origin = this.#origin;
    for (const [k, v] of this.#additionalBehaviors) target.#additionalBehaviors.set(k, v);
    for (const [k, v] of this.#behaviorSlugs) target.#behaviorSlugs.set(k, v);
    target.#customAlarms.push(...this.#customAlarms);
  }

  build(
    scope: Construct,
    id: string,
    context?: Record<string, object>,
  ): WithCustomAlarms<DistributionBuilderResult, string> {
    const resolvedOrigin = this.#origin ? resolve(this.#origin, context ?? {}) : undefined;

    if (!resolvedOrigin) {
      throw new Error(
        `DistributionBuilder "${id}" requires an origin. ` +
          `Call .origin() with an IOrigin or a Ref to one.`,
      );
    }

    const {
      accessLogs,
      certificate,
      webAclId,
      defaultBehavior: userBehavior,
      recommendedAlarms: alarmConfig,
      responseHeaders,
      ...distProps
    } = this.props;
    const resolvedCertificate = certificate ? resolve(certificate, context ?? {}) : undefined;
    const region = Stack.of(scope).region;
    const inDeliveryRegion = region === DELIVERY_REGION;
    // The defaults' `defaultBehavior` is always BEHAVIOR_DEFAULTS, which
    // resolveBehaviors applies; the resolved behavior below replaces it.
    const { accessLogs: defaultAccessLogs, ...cdkDefaults } = effectiveDistributionDefaults(
      resolvedCertificate !== undefined,
      inDeliveryRegion,
    );
    const { accessLogsBucket, accessLogProps, standardLogging } = resolveAccessLogs(
      scope,
      id,
      accessLogs ?? defaultAccessLogs,
      context,
    );

    const responseHeadersPolicy = responseHeaders
      ? buildResponseHeadersPolicy(
          scope,
          id,
          responseHeaders,
          [userBehavior, ...this.#additionalBehaviors.values()],
          context,
        )
      : undefined;

    const behaviors = resolveBehaviors({
      scope,
      id,
      context: context ?? {},
      defaultOrigin: resolvedOrigin,
      defaultBehavior: userBehavior,
      behaviorDefaults: {
        ...BEHAVIOR_DEFAULTS,
        ...(responseHeadersPolicy ? { responseHeadersPolicy } : {}),
      },
      additionalBehaviors: this.#additionalBehaviors,
    });

    const mergedProps = {
      ...cdkDefaults,
      ...accessLogProps,
      ...distProps,
      ...(resolvedCertificate ? { certificate: resolvedCertificate } : {}),
      ...(webAclId !== undefined ? { webAclId: resolve(webAclId, context ?? {}) } : {}),
      defaultBehavior: behaviors.defaultBehavior,
      ...(Object.keys(behaviors.additionalBehaviors).length > 0
        ? { additionalBehaviors: behaviors.additionalBehaviors }
        : {}),
    } as DistributionProps;

    const distribution = new Distribution(scope, id, mergedProps);

    // Ensure CloudFront is deleted before the access logs bucket during stack teardown.
    // Without this, CloudFront may still be writing logs while the bucket is being emptied/deleted.
    if (accessLogsBucket) {
      distribution.node.addDependency(accessLogsBucket);
    }

    const logDelivery =
      standardLogging && !standardLogging.external
        ? buildLogDelivery(scope, id, distribution, standardLogging, context)
        : undefined;
    // Cookie logging is a distribution-wide setting, so it lives on the
    // distribution rather than the delivery. The L2 renders `Logging` only
    // for a legacy bucket, hence the override.
    if (standardLogging?.includeCookies) {
      (distribution.node.defaultChild as CfnDistribution).addPropertyOverride(
        "DistributionConfig.Logging.IncludeCookies",
        true,
      );
    }

    if (accessLogs === undefined && !inDeliveryRegion) noteLegacyDefault(distribution, region);
    acknowledgeListBucketRisk(distribution, mergedProps.defaultRootObject);
    guardOriginObjectExpiration(distribution, id);

    const alarms = buildCloudFrontAlarms(
      scope,
      id,
      { distribution, functions: behaviors.functions },
      { recommendedAlarms: alarmConfig, customAlarms: this.#customAlarms },
    );

    return {
      distribution,
      accessLogsBucket: accessLogsBucket ?? logDelivery?.bucket,
      logDelivery,
      responseHeadersPolicy,
      functions: behaviors.functions,
      alarms,
    };
  }
}

/**
 * Creates a new {@link IDistributionBuilder} for configuring a CloudFront distribution.
 *
 * This is the entry point for defining a CloudFront distribution component.
 * The returned builder exposes every {@link DistributionBuilderProps} property
 * as a fluent setter/getter, plus {@link IDistributionBuilder.origin | origin()}
 * for setting the default origin with Ref support and
 * {@link IDistributionBuilder.behavior | behavior()} for path-pattern behaviors.
 * It implements {@link Lifecycle} for use with {@link compose}.
 *
 * @returns A fluent builder for a CloudFront distribution.
 *
 * @example
 * ```ts
 * const cdn = createDistributionBuilder()
 *   .origin(ref("site", (r: BucketBuilderResult) =>
 *     S3BucketOrigin.withOriginAccessControl(r.bucket)))
 *   .defaultBehavior({
 *     functions: [{
 *       eventType: FunctionEventType.VIEWER_REQUEST,
 *       code: FunctionCode.fromFile({ filePath: "src/edge/rewrite.js" }),
 *     }],
 *   })
 *   .behavior("/api/*", {
 *     origin: apiOrigin,
 *     cachePolicy: CachePolicy.CACHING_DISABLED,
 *   });
 * ```
 */
export function createDistributionBuilder(): IDistributionBuilder {
  return taggedBuilder<DistributionBuilderProps, DistributionBuilder>(DistributionBuilder);
}

/**
 * Builds standard logging (v2) for `distribution` with the delivery builder,
 * configured by the user's `configure` callback. Pass the build context down,
 * so the callback can hand the builder a `ref()` to a sibling component.
 */
function buildLogDelivery(
  scope: Construct,
  id: string,
  distribution: Distribution,
  { configure }: StandardLoggingConfig,
  context?: Record<string, object>,
): CloudFrontLogDeliveryBuilderResult {
  const builder = createCloudFrontLogDeliveryBuilder().distribution(distribution);
  return (configure ? configure(builder) : builder).build(scope, `${id}LogDelivery`, context);
}

/**
 * Builds the distribution's custom response headers policy from the user's
 * `responseHeaders` callback, unless every behavior sets its own policy: an
 * unattached custom policy still counts against the account quota. A behavior
 * that sets the key, even to `undefined` or to a `Ref`, counts as setting its
 * own. Pass the build context down, as {@link buildLogDelivery} does.
 */
function buildResponseHeadersPolicy(
  scope: Construct,
  id: string,
  configure: (b: IResponseHeadersPolicyBuilder) => IResponseHeadersPolicyBuilder,
  behaviors: (Pick<DefaultBehaviorConfig, "responseHeadersPolicy"> | undefined)[],
  context?: Record<string, object>,
): ResponseHeadersPolicy | undefined {
  if (behaviors.every((b) => b !== undefined && Object.hasOwn(b, "responseHeadersPolicy"))) {
    return undefined;
  }
  return configure(createResponseHeadersPolicyBuilder()).build(
    scope,
    `${id}ResponseHeaders`,
    context,
  ).responseHeadersPolicy;
}

function resolveAccessLogs(
  scope: Construct,
  id: string,
  cfg: AccessLogsConfig | undefined,
  context?: Record<string, object>,
): {
  accessLogsBucket?: Bucket;
  accessLogProps: Partial<
    Pick<DistributionProps, "enableLogging" | "logBucket" | "logFilePrefix" | "logIncludesCookies">
  >;
  /** Set for standard logging (v2), which is built once the distribution exists. */
  standardLogging?: StandardLoggingConfig;
} {
  if (cfg === false || cfg === undefined) {
    return { accessLogProps: {} };
  }
  if ("v2" in cfg) {
    if (cfg.v2.external && cfg.v2.configure) {
      throw new Error(
        "standard logging (v2): 'configure' cannot be combined with 'external' — " +
          "the delivery is built elsewhere, by createCloudFrontLogDeliveryBuilder().",
      );
    }
    return { accessLogProps: {}, standardLogging: cfg.v2 };
  }

  const extras = {
    ...(cfg.prefix !== undefined ? { logFilePrefix: cfg.prefix } : {}),
    ...(cfg.includeCookies !== undefined ? { logIncludesCookies: cfg.includeCookies } : {}),
  };

  if (cfg.destination !== undefined) {
    if (cfg.configure !== undefined) {
      throw new Error(
        "accessLogs: 'configure' cannot be combined with 'destination' — " +
          "the destination bucket is user-managed and not built by this builder.",
      );
    }
    return {
      accessLogProps: {
        enableLogging: true,
        logBucket: cfg.destination,
        ...extras,
      },
    };
  }

  let subBuilder = createAccessLogsBucketBuilder()
    // CloudFront legacy logging writes via ACLs, which requires BucketOwnerPreferred.
    .objectOwnership(ObjectOwnership.BUCKET_OWNER_PREFERRED);
  if (cfg.configure) {
    subBuilder = cfg.configure(subBuilder);
  }
  // Pass the build context down: `IBucketBuilder` widens `encryptionKey` to a
  // `Resolvable`, so a `configure` callback may hand it a `ref()` to a sibling
  // KMS key. Without the context that ref resolves against an empty record and
  // throws "component not found".
  const accessLogsBucket = subBuilder.build(scope, `${id}AccessLogs`, context).bucket;

  return {
    accessLogsBucket,
    accessLogProps: {
      enableLogging: true,
      logBucket: accessLogsBucket,
      ...extras,
    },
  };
}
