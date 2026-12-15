import {
  type Integration,
  type MethodOptions,
  RestApi,
  type RestApiBase,
  type RestApiProps,
} from "aws-cdk-lib/aws-apigateway";
import { type Construct } from "constructs";
import { COPY_STATE, type Lifecycle, resolve, type Resolvable } from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import {
  type AlarmConfigurer,
  AlarmDefinitionBuilder,
  type WithCustomAlarms,
} from "@composurecdk/cloudwatch";
import type { RestApiBuilderPropsBase, RestApiBuilderResultBase } from "./builder-common.js";
import { REST_API_DEFAULTS } from "./defaults.js";
import { resolveDeployOptions } from "./deploy-options.js";
import { findBasePathMapping, resolveDomainName } from "./domain-name.js";
import { resolveExecutionLogGroup } from "./execution-logging.js";
import { ResourceBuilder } from "./resource-builder.js";
import { createRestApiAlarms } from "./rest-api-alarms.js";

/**
 * Configuration properties for the REST API builder.
 *
 * Extends the CDK {@link RestApiProps} with additional builder-specific options.
 */
export interface RestApiBuilderProps
  extends Omit<RestApiProps, "policy" | "domainName">, RestApiBuilderPropsBase {}

/**
 * The build output of a {@link IRestApiBuilder}. Contains the CDK constructs
 * created during {@link Lifecycle.build}, keyed by role.
 */
export type RestApiBuilderResult = RestApiBuilderResultBase<RestApi>;

/**
 * A fluent builder for configuring and creating an API Gateway REST API.
 *
 * Configuration properties from CDK {@link RestApiProps} are exposed as
 * overloaded getter/setter methods via the builder proxy. The resource tree
 * (paths and HTTP methods) is defined using {@link addResource} and
 * {@link addMethod}, which accept the same arguments as their CDK equivalents.
 *
 * The builder implements {@link Lifecycle}, so it can be used directly as a
 * component in a {@link compose | composed system}. When built, it creates
 * a REST API with the configured properties and resource tree, and returns
 * a {@link RestApiBuilderResult}.
 *
 * @example
 * ```ts
 * const api = createRestApiBuilder()
 *   .restApiName("My Service")
 *   .description("Public API")
 *   .addResource("users", users => users
 *     .addMethod("GET", listUsersIntegration)
 *     .addResource("{id}", user => user
 *       .addMethod("GET", getUserIntegration)
 *     )
 *   );
 * ```
 */
export type IRestApiBuilder = ITaggedBuilder<RestApiBuilderProps, RestApiBuilder>;

class RestApiBuilder implements Lifecycle<WithCustomAlarms<RestApiBuilderResult, string>> {
  props: Partial<RestApiBuilderProps> = {};
  readonly #root = new ResourceBuilder();
  readonly #customAlarms: AlarmDefinitionBuilder<RestApiBase>[] = [];

  addAlarm(key: string, configure: AlarmConfigurer<RestApiBase>): this {
    this.#customAlarms.push(configure(new AlarmDefinitionBuilder<RestApiBase>(key)));
    return this;
  }

  /**
   * Adds a set of custom alarms in one call: each entry exactly as if by
   * `addAlarm(key, configure)`, in the record's iteration order.
   */
  addAlarms(alarms: Record<string, AlarmConfigurer<RestApiBase>>): this {
    for (const [key, configure] of Object.entries(alarms)) {
      this.addAlarm(key, configure);
    }
    return this;
  }

  /**
   * Adds an HTTP method to the API root resource (`/`).
   *
   * @param httpMethod - The HTTP verb (GET, POST, PUT, DELETE, etc.).
   * @param integration - The backend integration for this method. Accepts a concrete
   *   {@link Integration} or a {@link Ref} that resolves to one at build time.
   * @param options - Additional method configuration such as authorization or method responses.
   * @returns This builder for chaining.
   */
  addMethod(
    httpMethod: string,
    integration?: Resolvable<Integration>,
    options?: MethodOptions,
  ): this {
    this.#root.addMethod(httpMethod, integration, options);
    return this;
  }

  /**
   * Adds a child resource under the API root resource (`/`).
   *
   * @param pathPart - The path segment for the resource (e.g. "users" or "\{id\}").
   * @param configure - Optional callback to configure the resource's methods and nested resources.
   * @returns This builder for chaining.
   */
  addResource(pathPart: string, configure?: (resource: ResourceBuilder) => void): this {
    this.#root.addResource(pathPart, configure);
    return this;
  }

  /**
   * Copies non-`props` state onto a freshly cloned builder. The resource
   * tree is deep-cloned via `ResourceBuilder.copyInto` so mutations on
   * either side after `.copy()` do not leak; the alarm-builder array is
   * spread into a fresh container with elements shared by reference per
   * ADR-0005's shallow-clone stance.
   *
   * @internal
   */
  [COPY_STATE](target: RestApiBuilder): void {
    this.#root.copyInto(target.#root);
    target.#customAlarms.push(...this.#customAlarms);
  }

  build(
    scope: Construct,
    id: string,
    context?: Record<string, object>,
  ): WithCustomAlarms<RestApiBuilderResult, string> {
    const {
      accessLogging,
      executionLogging,
      recommendedAlarms: alarmConfig,
      policy,
      domainName,
      ...restApiProps
    } = this.props;
    // Resolved before anything is created, so an unresolvable ref fails
    // without leaving a half-built access log group in the scope.
    const resolvedPolicy = policy === undefined ? undefined : resolve(policy, context);
    const resolvedDomainName = resolveDomainName(
      domainName,
      restApiProps,
      context,
      `RestApiBuilder "${id}"`,
    );
    const { accessLogGroup, deployOptions } = resolveDeployOptions(
      scope,
      id,
      accessLogging,
      REST_API_DEFAULTS.deployOptions,
      restApiProps.deployOptions ?? {},
      context,
    );

    const api = new RestApi(scope, id, {
      ...restApiProps,
      policy: resolvedPolicy,
      domainName: resolvedDomainName,
      deployOptions,
    });
    this.#root.applyTo(api.root, context ?? {});

    const executionLogGroup = resolveExecutionLogGroup(
      scope,
      id,
      api,
      executionLogging,
      deployOptions,
      context,
    );

    const alarms = createRestApiAlarms(scope, id, api, alarmConfig, this.#customAlarms);

    const basePathMapping = findBasePathMapping(api);
    return { api, accessLogGroup, executionLogGroup, basePathMapping, alarms };
  }
}

/**
 * Creates a new {@link IRestApiBuilder} for configuring an API Gateway REST API.
 *
 * This is the entry point for defining a REST API component. The returned
 * builder exposes every {@link RestApiProps} property as a fluent setter/getter,
 * plus {@link IRestApiBuilder.addResource | addResource} and
 * {@link IRestApiBuilder.addMethod | addMethod} for defining the resource tree.
 * It implements {@link Lifecycle} for use with {@link compose}.
 *
 * @returns A fluent builder for an API Gateway REST API.
 *
 * @example
 * ```ts
 * const api = createRestApiBuilder()
 *   .restApiName("My Service")
 *   .description("Public API")
 *   .addResource("users", users => users
 *     .addMethod("GET", listUsersIntegration)
 *     .addResource("{id}", user => user
 *       .addMethod("GET", getUserIntegration)
 *     )
 *   );
 *
 * // Use standalone:
 * const result = api.build(stack, "MyApi");
 *
 * // Or compose into a system:
 * const system = compose(
 *   { api, handler: createFunctionBuilder() },
 *   { api: ["handler"], handler: [] },
 * );
 * ```
 */
export function createRestApiBuilder(): IRestApiBuilder {
  return taggedBuilder<RestApiBuilderProps, RestApiBuilder>(RestApiBuilder);
}
