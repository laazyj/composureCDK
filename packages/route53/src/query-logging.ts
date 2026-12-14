import { Annotations, Aws, CfnResource, Reference, Stack, Token, Tokenization } from "aws-cdk-lib";
import { Effect, PolicyStatement, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { CfnResourcePolicy, type LogGroup, ResourcePolicy } from "aws-cdk-lib/aws-logs";
import type { Construct, IConstruct } from "constructs";
import { resolve, type Resolvable } from "@composurecdk/core";
import { createLogGroupBuilder, type ILogGroupBuilder } from "@composurecdk/logs";
import {
  QUERY_LOGGING_LOG_GROUP_NAME_PREFIX,
  QUERY_LOGGING_RESOURCE_POLICY_ID,
  QUERY_LOGGING_RESOURCE_POLICY_NAME,
} from "./defaults.js";

/**
 * Configures Route 53 public-hosted-zone DNS query logging. Off unless
 * configured. Pass `true` (or `{}`) to enable it with an auto-created
 * CloudWatch {@link LogGroup}, an object to either customize that log group's
 * sub-builder or to plug in a pre-existing log group ARN, or `false` to
 * disable it explicitly.
 *
 * Route 53 accepts query logs only in `us-east-1`, so the auto-created log
 * group requires the hosted zone's stack to be deployed there.
 *
 * `configure` cannot be combined with `logGroupArn` — the latter says
 * "I am bringing my own log group", which leaves nothing to configure.
 *
 * When auto-creating, the builder also materialises a single shared
 * `AWS::Logs::ResourcePolicy` per stack that grants the Route 53 service
 * principal write access to every log group under `/aws/route53/*`. This
 * sidesteps the 10-policy/region soft limit that the naive per-zone policy
 * approach would hit at four hosted zones.
 *
 * @see https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/query-logs.html
 * @see https://docs.aws.amazon.com/Route53/latest/APIReference/API_CreateQueryLoggingConfig.html
 */
export type QueryLoggingConfig =
  | boolean
  | {
      /**
       * Customize the auto-created LogGroup sub-builder. Receives a builder
       * pre-seeded with the `/aws/route53/<zoneName>` log-group name; the
       * well-architected retention/removal defaults from
       * {@link createLogGroupBuilder} are merged in at `build()` time and
       * are overridable by anything set on the builder here. Cannot be
       * combined with {@link logGroupArn}.
       *
       * The callback receives the build context, so anything
       * `ILogGroupBuilder` accepts as a `Resolvable` can be a `ref` to a
       * sibling component. Declare that component as a dependency.
       */
      configure?: (b: ILogGroupBuilder) => ILogGroupBuilder;

      /**
       * Use a log group the builder does not create. The ARN must point at a
       * log group in `us-east-1`, and the caller is responsible for the
       * `route53.amazonaws.com` resource policy. Cannot be combined with
       * {@link configure}.
       *
       * May be a `ref` to a log-group component, so a hosted zone deployed
       * outside `us-east-1` can log to a component in a `us-east-1` stack.
       * Declare that component as a dependency of the hosted zone.
       */
      logGroupArn?: Resolvable<string>;
    };

const QUERY_LOG_REGION = "us-east-1";
const QUERY_LOGGING_REGION_ANNOTATION = "@composurecdk/route53:query-logging-region";
const QUERY_LOGGING_NAME_ANNOTATION = "@composurecdk/route53:query-logging-name";

interface ResolvedQueryLogging {
  /** The log group created for this hosted zone, or `undefined` when query logging is disabled or user-supplied. */
  queryLogGroup?: LogGroup;
  /** ARN to write into `PublicHostedZoneProps.queryLogsLogGroupArn`, or `undefined` when query logging is disabled. */
  queryLogsLogGroupArn?: string;
  /**
   * The shared `ResourcePolicy` covering this log group, or `undefined` when
   * query logging is disabled or the user supplied their own log group. The
   * caller wires the hosted zone's `DependsOn` against this so Route 53 does
   * not race the policy on first write.
   */
  policy?: ResourcePolicy;
}

/**
 * Resolve the query-logging configuration for a hosted zone build, creating
 * the auxiliary `LogGroup` and shared `ResourcePolicy` constructs as needed.
 *
 * @internal
 */
export function resolveQueryLogging(
  scope: Construct,
  id: string,
  zoneName: string,
  config: QueryLoggingConfig | undefined,
  context?: Record<string, object>,
): ResolvedQueryLogging {
  if (config === undefined || config === false) return {};
  const cfg = config === true ? {} : config;

  if (cfg.logGroupArn !== undefined) {
    if (cfg.configure !== undefined) {
      throw new Error(
        `queryLogging: 'configure' cannot be combined with 'logGroupArn' — ` +
          `the log group is user-managed and not built by this builder.`,
      );
    }
    const logGroupArn = resolve(cfg.logGroupArn, context);
    warnIfArnNotUsEast1(scope, logGroupArn);
    return { queryLogsLogGroupArn: logGroupArn };
  }

  errorIfStackNotUsEast1(scope);

  const defaultLogGroupName = `${QUERY_LOGGING_LOG_GROUP_NAME_PREFIX}/${stripTrailingDot(zoneName)}`;
  let subBuilder: ILogGroupBuilder = createLogGroupBuilder().logGroupName(defaultLogGroupName);
  if (cfg.configure) {
    subBuilder = cfg.configure(subBuilder);
  }

  // Pass the build context down: `ILogGroupBuilder` widens `encryptionKey` to a
  // `Resolvable`, so a `configure` callback may hand it a `ref()` to a sibling
  // KMS key. Without the context that ref resolves against an empty record and
  // throws "component not found".
  const queryLogGroup = subBuilder.build(scope, `${id}QueryLogs`, context).logGroup;
  warnIfLogGroupNameOutsidePrefix(scope, id, subBuilder.logGroupName());

  return {
    queryLogGroup,
    queryLogsLogGroupArn: queryLogGroup.logGroupArn,
    policy: ensureSharedResourcePolicy(scope),
  };
}

function stripTrailingDot(name: string): string {
  return name.endsWith(".") ? name.slice(0, -1) : name;
}

function ensureSharedResourcePolicy(scope: IConstruct): ResourcePolicy {
  const stack = Stack.of(scope);
  const existing = findExistingResourcePolicy(stack);
  if (existing) return existing;

  return new ResourcePolicy(stack, QUERY_LOGGING_RESOURCE_POLICY_ID, {
    resourcePolicyName: QUERY_LOGGING_RESOURCE_POLICY_NAME,
    policyStatements: [
      new PolicyStatement({
        sid: "AllowRoute53QueryLogging",
        effect: Effect.ALLOW,
        principals: [new ServicePrincipal("route53.amazonaws.com")],
        actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [
          `arn:${Aws.PARTITION}:logs:${QUERY_LOG_REGION}:${Aws.ACCOUNT_ID}:log-group:${QUERY_LOGGING_LOG_GROUP_NAME_PREFIX}/*:*`,
        ],
        conditions: {
          StringEquals: { "aws:SourceAccount": Aws.ACCOUNT_ID },
        },
      }),
    ],
  });
}

/**
 * Find the shared query-logging policy an earlier hosted zone already created
 * on this stack, identified by its L1's `cfnResourceType`.
 *
 * Deliberately not `instanceof ResourcePolicy`, which is realm-bound: the
 * `ResourcePolicy` class an earlier zone constructed can be a different class
 * object from the one this module imported, so the dedup is skipped and the
 * rebuild fails synth on a duplicate construct id. Same hazard, same jsii-safe
 * idiom, and the same reasoning spelled out in full as
 * {@link findExistingLogGroup} in `cross-account-delegation-provider-logging.ts`.
 */
function findExistingResourcePolicy(stack: Stack): ResourcePolicy | undefined {
  const existing = stack.node.tryFindChild(QUERY_LOGGING_RESOURCE_POLICY_ID);
  const l1 = existing?.node.defaultChild;
  if (!CfnResource.isCfnResource(l1)) return undefined;
  if (l1.cfnResourceType !== CfnResourcePolicy.CFN_RESOURCE_TYPE_NAME) return undefined;
  return existing as ResourcePolicy;
}

function errorIfStackNotUsEast1(scope: IConstruct): void {
  const region = Stack.of(scope).region;
  if (Token.isUnresolved(region)) {
    checkEnvAgnosticRegion(scope);
    return;
  }
  if (region === QUERY_LOG_REGION) return;
  throw new Error(buildRegionErrorMessage(region));
}

// Env-agnostic stacks have no concrete region in the synthesised template, so
// fall back to CDK_DEFAULT_REGION — the same env var the CDK toolkit uses to
// fill the deploy region. Unset means we can't verify at synth time and warn
// instead, so deploying outside us-east-1 still surfaces a clear synth-time
// signal rather than the obscure CFN error.
function checkEnvAgnosticRegion(scope: IConstruct): void {
  const envRegion = process.env.CDK_DEFAULT_REGION;
  if (envRegion === undefined || envRegion === "") {
    Annotations.of(scope).addWarningV2(
      QUERY_LOGGING_REGION_ANNOTATION,
      `Route 53 query logging is enabled and requires the CloudWatch log ` +
        `group to live in ${QUERY_LOG_REGION}. This stack is env-agnostic and CDK_DEFAULT_REGION ` +
        `is not set, so the deploy region cannot be verified at synth time. Deploying ` +
        `outside ${QUERY_LOG_REGION} will fail with "InvalidInputException - The ARN for the ` +
        `CloudWatch Logs log group is invalid". To silence this warning, either pin ` +
        `env: { region: '${QUERY_LOG_REGION}' } on the stack, pass queryLogging({ logGroupArn }) ` +
        `referencing a log group you own in ${QUERY_LOG_REGION}, or queryLogging(false) to opt out.`,
    );
    return;
  }
  if (envRegion === QUERY_LOG_REGION) return;
  throw new Error(buildRegionErrorMessage(envRegion));
}

function buildRegionErrorMessage(region: string): string {
  return (
    `Route 53 accepts DNS query logs only in ${QUERY_LOG_REGION}, but this stack is deployed in "${region}". ` +
    `Without this check, the deploy fails late with "InvalidInputException - The ARN for the ` +
    `CloudWatch Logs log group is invalid" after CloudFormation has already started rolling forward. ` +
    `Either:\n` +
    `  1. Deploy the stack containing this hosted zone in ${QUERY_LOG_REGION}, or\n` +
    `  2. Pass queryLogging({ logGroupArn }) referencing a log group you own in ${QUERY_LOG_REGION}, ` +
    `either an ARN or a ref to a log-group component in a ${QUERY_LOG_REGION} stack, or\n` +
    `  3. Set queryLogging(false) to opt out.`
  );
}

function warnIfArnNotUsEast1(scope: IConstruct, arn: string): void {
  const region = Token.isUnresolved(arn) ? referencedStackRegion(arn) : parseLogGroupArnRegion(arn);
  if (region === undefined || region === QUERY_LOG_REGION) return;
  Annotations.of(scope).addWarningV2(
    QUERY_LOGGING_REGION_ANNOTATION,
    `queryLogging.logGroupArn references a log group in "${region}", but Route 53 query logs ` +
      `are accepted only in ${QUERY_LOG_REGION}. The deploy will fail unless this ARN is corrected.`,
  );
}

function warnIfLogGroupNameOutsidePrefix(
  scope: IConstruct,
  id: string,
  logGroupName: string | undefined,
): void {
  if (logGroupName === undefined || Token.isUnresolved(logGroupName)) return;
  if (logGroupName.startsWith(`${QUERY_LOGGING_LOG_GROUP_NAME_PREFIX}/`)) return;
  Annotations.of(scope).addWarningV2(
    QUERY_LOGGING_NAME_ANNOTATION,
    `Hosted zone "${id}" query log group is named "${logGroupName}", which is outside the ` +
      `"${QUERY_LOGGING_LOG_GROUP_NAME_PREFIX}/*" prefix that the auto-managed resource policy ` +
      `covers. Add a resource policy on this log group granting route53.amazonaws.com permission ` +
      `to logs:CreateLogStream and logs:PutLogEvents, or change the name back to the default prefix.`,
  );
}

/**
 * The region of the stack holding the resource an ARN token points at, when
 * the token is a single reference to one, such as a `ref` to a log-group
 * component's `logGroupArn`. `undefined` for any other token, or when that
 * stack's region is itself unresolved.
 */
function referencedStackRegion(arn: string): string | undefined {
  const token = Tokenization.reverse(arn);
  if (!Reference.isReference(token)) return undefined;
  const region = Stack.of(token.target).region;
  return Token.isUnresolved(region) ? undefined : region;
}

function parseLogGroupArnRegion(arn: string): string | undefined {
  // arn:partition:logs:region:account:log-group:name
  const parts = arn.split(":");
  if (parts.length < 6 || parts[0] !== "arn" || parts[2] !== "logs") return undefined;
  return parts[3];
}
