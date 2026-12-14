import type { BasePathMapping, RestApiBase, RestApiBaseProps } from "aws-cdk-lib/aws-apigateway";
import type { CfnApiMapping } from "aws-cdk-lib/aws-apigatewayv2";
import type { LogGroup } from "aws-cdk-lib/aws-logs";
import type { AlarmsOf } from "@composurecdk/cloudwatch";
import type { Resolvable } from "@composurecdk/core";
import type { RestApiAlarmConfig, RestApiAlarmKey } from "./alarm-config.js";
import type { AccessLoggingConfig } from "./deploy-options.js";
import type { ExecutionLoggingConfig } from "./execution-logging.js";

/**
 * Builder-specific properties shared by both {@link RestApiBuilderProps}
 * and {@link SpecRestApiBuilderProps}.
 */
export interface RestApiBuilderPropsBase {
  /**
   * The API's resource policy.
   *
   * Accepts a concrete `PolicyDocument` or a {@link Resolvable} — a {@link ref}
   * or {@link combine} that builds one from sibling components, such as the
   * interface VPC endpoint a private API admits. See the README's "Resource
   * policy" section.
   *
   * The policy is part of the API resource, so a statement cannot name the
   * API's own ARN: use the relative `execute-api:/stage/METHOD/path` form.
   *
   * @default - no resource policy
   */
  policy?: Resolvable<NonNullable<RestApiBaseProps["policy"]>>;

  /**
   * A custom domain name mapped to the API's root: CDK's `DomainNameOptions`,
   * with `certificate` widened to a {@link Resolvable}. `securityPolicy`
   * defaults per {@link DOMAIN_NAME_DEFAULTS}, and `endpointType` to the API's
   * own endpoint type. The build throws for a private API, and for an API with
   * several endpoint types unless `endpointType` is set. See the README's
   * "Custom domain" section.
   *
   * @default - no custom domain name
   */
  domainName?: Omit<NonNullable<RestApiBaseProps["domainName"]>, "certificate"> & {
    certificate: Resolvable<NonNullable<RestApiBaseProps["domainName"]>["certificate"]>;
  };

  /**
   * Whether to automatically create a CloudWatch log group for access logging,
   * and how to configure it; see {@link AccessLoggingConfig}.
   *
   * When `true` (or an object), the builder creates a log group using
   * {@link createLogGroupBuilder} (with its secure defaults) and configures it
   * as the stage's access log destination with JSON-formatted output. The
   * created log group is returned in the build result as `accessLogGroup`.
   * Pass `{ configure }` to customize the log group's sub-builder.
   *
   * When `false`, no access log group is created. You can still provide your
   * own destination via `deployOptions.accessLogDestination`.
   *
   * This setting is ignored when `deployOptions.accessLogDestination` is
   * provided — the user-supplied destination takes precedence.
   *
   * @default true
   */
  accessLogging?: AccessLoggingConfig;

  /**
   * Whether the builder manages the stage's execution log group; see
   * {@link ExecutionLoggingConfig}. The group is returned in the build result
   * as `executionLogGroup`.
   *
   * @default true
   */
  executionLogging?: ExecutionLoggingConfig;

  /**
   * Configuration for AWS-recommended CloudWatch alarms.
   *
   * Individual alarms can be customized or disabled. Set to `false` to disable
   * the recommended alarms; custom alarms added via `addAlarm()` are still
   * created.
   *
   * No alarm actions are configured by default since notification
   * methods are user-specific. Access alarms from the build result
   * or use an `afterBuild` hook to apply actions.
   *
   * @default - client error rate, server error rate and latency alarms
   *
   * @see https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Best_Practice_Recommended_Alarms_AWS_Services.html#ApiGateway
   */
  recommendedAlarms?: RestApiAlarmConfig | false;
}

/**
 * Build result properties shared by both {@link RestApiBuilderResult}
 * and {@link SpecRestApiBuilderResult}.
 *
 * @typeParam T - The concrete REST API type (`RestApi` or `SpecRestApi`).
 */
export interface RestApiBuilderResultBase<T extends RestApiBase> {
  /** The REST API construct created by the builder. */
  api: T;

  /**
   * The CloudWatch log group created for access logging.
   *
   * @default - absent when access logging is disabled or the user provided their own
   * destination
   */
  accessLogGroup?: LogGroup;

  /**
   * The CloudWatch log group created for the stage's execution logs.
   *
   * @default - absent when execution logging is off or `executionLogging` is `false`
   */
  executionLogGroup?: LogGroup;

  /**
   * The mapping of the custom domain (`api.domainName`) to the API. CDK maps a
   * multi-level `basePath` (`"a/b"`) with a `CfnApiMapping`, and any other with
   * a `BasePathMapping`.
   *
   * @default - absent when no `domainName` is set
   */
  basePathMapping?: BasePathMapping | CfnApiMapping;

  /**
   * CloudWatch alarms created for the API, keyed by alarm name.
   *
   * Includes both AWS-recommended alarms and any custom alarms added
   * via `addAlarm()`. Access individual alarms by key
   * (e.g., `result.alarms.serverError`). A recommended alarm is
   * `Alarm | undefined`: it may be disabled. Any other key is a compile
   * error; read a custom alarm through `WithCustomAlarms`, from
   * `@composurecdk/cloudwatch`.
   *
   * No alarm actions are configured — apply them via the result or an
   * `afterBuild` hook.
   *
   * @see https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Best_Practice_Recommended_Alarms_AWS_Services.html#ApiGateway
   */
  alarms: AlarmsOf<RestApiAlarmKey>;
}
