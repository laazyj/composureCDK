# @composurecdk/apigateway

> **For coding agents:** before writing or reviewing code with this package, read `docs/agent-rules.md` in `@composurecdk/core` ([online](https://github.com/laazyj/composureCDK/blob/main/packages/core/docs/agent-rules.md)).

API Gateway builders for [ComposureCDK](https://github.com/laazyj/composureCDK/blob/main/README.md).

This package provides a fluent builder for API Gateway REST APIs with secure, AWS-recommended defaults. It wraps the CDK [RestApi](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_apigateway.RestApi.html) construct — refer to the CDK documentation for the full set of configurable properties.

## REST API Builder

```ts
import { createRestApiBuilder } from "@composurecdk/apigateway";

const api = createRestApiBuilder()
  .restApiName("My Service")
  .description("Public API")
  .addResource("users", (users) =>
    users
      .addMethod("GET", listUsersIntegration)
      .addResource("{id}", (user) => user.addMethod("GET", getUserIntegration)),
  )
  .build(stack, "MyApi");
```

Every [RestApiProps](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_apigateway.RestApiProps.html) property is available as a fluent setter on the builder.

### Integrations

`addMethod` accepts any CDK [Integration](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_apigateway.Integration.html) — `LambdaIntegration`, `MockIntegration`, `HttpIntegration`, or `AwsIntegration` to call an AWS service directly with no Lambda in the request path. To wire an integration to a sibling builder (e.g. a DynamoDB table's name and an IAM role for API Gateway to assume), assemble it with `ref`/`combine` so the integration resolves once its dependencies are built:

- [**CrudApiStack**](https://github.com/laazyj/composureCDK/blob/main/packages/examples/src/crud-api-app.ts) — a complete CRUD REST API wired straight to DynamoDB via `AwsIntegration` and VTL mapping templates (`Scan`/`PutItem`/`GetItem`/`DeleteItem`), with the credentials role assembled from sibling builders using `combine` and granted via consumer-side `tableGrants`. Start here for the `AwsIntegration` → DynamoDB pattern.

## Spec REST API Builder

`createSpecRestApiBuilder` builds a [SpecRestApi](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_apigateway.SpecRestApi.html) — a REST API whose resources, methods and integrations come entirely from an OpenAPI specification rather than from `addResource`/`addMethod` calls. Every [SpecRestApiProps](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_apigateway.SpecRestApiProps.html) property is a fluent setter, and the same secure defaults, access logging and recommended alarms apply as for `createRestApiBuilder`.

```ts
const api = createSpecRestApiBuilder()
  .restApiName("PetStore")
  .apiDefinition(ApiDefinition.fromInline(petstoreSpec))
  .build(stack, "PetStoreApi");
```

### Specs that reference sibling resources

A model-first spec — a Smithy or OpenAPI export, or a hand-written document — usually names the resources its integrations call: the ARN of the Lambda to invoke, the role API Gateway assumes to invoke it. Those values do not exist while the builder is being configured. They exist only once the siblings have been built.

`apiDefinition` therefore accepts a `Resolvable<ApiDefinition>` — a concrete definition, or a `ref`/`combine` that produces one at build time. For the common shape of that — an inline document whose placeholders stand for sibling resources — `inlineSpecDefinition` is the whole wiring in one call:

```ts
compose(
  {
    handler: createFunctionBuilder().handler("index.handler").code(code),

    // The role API Gateway assumes to invoke the handler — an ordinary
    // sibling, wired with a consumer-side grant (ADR-0013).
    gatewayRole: createServiceRoleBuilder("apigateway.amazonaws.com").grant(
      functionGrants.invoke(ref("handler", (r: FunctionBuilderResult) => r.function)),
    ),

    api: createSpecRestApiBuilder()
      .restApiName("PetStore")
      .apiDefinition(
        inlineSpecDefinition(petstoreSpec, {
          "${PetFunction.Arn}": ref(
            "handler",
            (r: FunctionBuilderResult) => r.function.functionArn,
          ),
          "${ApiGatewayRole.Arn}": ref("gatewayRole", (r: RoleBuilderResult) => r.role.roleArn),
        }),
      ),
  },
  { handler: [], gatewayRole: ["handler"], api: ["handler", "gatewayRole"] },
);
```

The specification stays declarative, the API stays inside `compose`, and [OpenApiPetstoreStack](https://github.com/laazyj/composureCDK/blob/main/packages/examples/src/openapi-petstore-app.ts) is the same thing as a deployable stack.

No placeholder syntax is imposed — keys are replaced literally, so `${Function.Arn}`, `{{functionArn}}` and `__FUNCTION_ARN__` all work, and all of them are matched in a single pass so declaration order cannot matter. A key that appears nowhere in the document throws, since it is nearly always a typo. Note the reverse is undetectable without a syntax to scan for: a placeholder **in the document** that you never map is substituted by nothing and deploys verbatim.

`inlineSpecDefinition` is `combine` + `substituteSpec` + `ApiDefinition.fromInline` in one call. Both halves are exported, so anything it does not cover composes from the parts — an asset- or bucket-backed definition, a substitution that is not a string replacement, or a document completed some other way, each passed to the same `apiDefinition` ([ADR-0015](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0015-combine-multi-ref-combinator.md)):

```ts
// The same thing, written out
.apiDefinition(
  combine({ handler: ref<FunctionBuilderResult>("handler") }, ({ handler }) =>
    ApiDefinition.fromInline(
      substituteSpec(petstoreSpec, { "${PetFunction.Arn}": handler.function.functionArn }),
    ),
  ),
)
```

Two things to know either way:

- **Reach for the account, region or partition via `Aws.*`.** A transform receives the build context, not a construct scope, so `Stack.of(scope)` is not available to it — see [Resolvable](https://github.com/laazyj/composureCDK/blob/main/docs/architecture.md#resolvable). `Aws.PARTITION` and `Aws.REGION` need no scope and resolve correctly inside the API body.
- **An inline body is embedded in the CloudFormation template.** A large generated specification counts against the template size limit; load it from S3 with `ApiDefinition.fromBucket` if it grows (at the cost of the in-process substitution shown here).

## Invoke grants

To let a principal call an IAM-authorized API (`authorizationType: AuthorizationType.IAM`), `restApiGrants` provides a consumer-side grant helper — the mirror of DynamoDB's `tableGrants`. Declare it on the **grantee** (the caller), pointing at the API via a `ref`, exactly as you would any other grant ([ADR-0013](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0013-consumer-side-grants.md)):

```ts
import { compose, ref } from "@composurecdk/core";
import {
  createRestApiBuilder,
  restApiGrants,
  type RestApiBuilderResult,
} from "@composurecdk/apigateway";
import { createRoleBuilder } from "@composurecdk/iam";

compose(
  {
    api: createRestApiBuilder().restApiName("Internal"),
    caller: createRoleBuilder()
      .assumedBy(principal)
      .grant(restApiGrants.invoke(ref("api", (r: RestApiBuilderResult) => r.api))),
  },
  { api: [], caller: ["api"] }, // caller → api; the grant edge follows the data flow
);
```

`restApiGrants.invoke(api)` adds `execute-api:Invoke` on the API's `arnForExecuteApi()` (all methods, paths, and stages). `IRestApi` is implemented by both `RestApi` and `SpecRestApi`, so the same helper serves either builder's result.

Unlike most resources, `IRestApi` exposes no native `grant*` method to delegate to — the grant is assembled from the single `execute-api:Invoke` action plus the construct's own ARN builder ([ADR-0013 addendum](https://github.com/laazyj/composureCDK/blob/main/docs/adr/0013-consumer-side-grants.md#addendum-2026-07-24-resources-with-no-native-grant-method)).

### Scoping the grant

Pass a `RestApiInvokeScope` to narrow the ARN to a specific method, path, and/or stage; each field defaults to `*`:

```ts
// Only GET /items on the prod stage
restApiGrants.invoke(
  ref("api", (r: RestApiBuilderResult) => r.api),
  {
    method: "GET",
    path: "/items",
    stage: "prod",
  },
);
```

Each field is independent, so any subset yields a partial wildcard — `{ method: "GET" }` allows `GET` on any path and stage, `{ path: "/items" }` allows any method on `/items`. Paths themselves accept `*` (e.g. `{ path: "/items/*" }`), matching the `arn:…:execute-api:…:<api>/<stage>/<method>/<path>` structure.

## Resource policy

`.policy(document)` sets the API's resource policy on either builder. It accepts a `PolicyDocument` or a `ref`/`combine` that builds one from siblings. Here, a private API accepts calls only through an interface endpoint built in the same system:

```ts
import { EndpointType } from "aws-cdk-lib/aws-apigateway";
import { AnyPrincipal, Effect, PolicyDocument, PolicyStatement } from "aws-cdk-lib/aws-iam";
import {
  createInterfaceEndpointBuilder,
  type InterfaceEndpointBuilderResult,
} from "@composurecdk/ec2";

compose(
  {
    endpoint: createInterfaceEndpointBuilder() /* … */,
    api: createRestApiBuilder()
      .endpointTypes([EndpointType.PRIVATE])
      .policy(
        ref(
          "endpoint",
          (r: InterfaceEndpointBuilderResult) =>
            new PolicyDocument({
              statements: [
                new PolicyStatement({
                  principals: [new AnyPrincipal()],
                  actions: ["execute-api:Invoke"],
                  resources: ["execute-api:/*"],
                }),
                new PolicyStatement({
                  effect: Effect.DENY,
                  principals: [new AnyPrincipal()],
                  actions: ["execute-api:Invoke"],
                  resources: ["execute-api:/*"],
                  conditions: { StringNotEquals: { "aws:SourceVpce": r.endpoint.vpcEndpointId } },
                }),
              ],
            }),
        ),
      ),
  },
  { endpoint: [], api: ["endpoint"] },
);
```

- **Name resources in the relative `execute-api:/stage/METHOD/path` form.** The policy is a property of the API resource itself, so `api.arnForExecuteApi()` would make the API depend on its own id, which CloudFormation rejects as a circular dependency. API Gateway expands the relative form to the API's own ARN.
- **A component that depends on the API cannot be named here:** `compose` rejects the cycle. Grant an IAM principal access on the principal's side with [`restApiGrants`](#invoke-grants) instead.

## Custom domain

`.domainName(options)` gives either builder a custom domain, mapped to the API's root. It takes CDK's `DomainNameOptions`, but `certificate` also accepts a `ref`, so a certificate built in the same system can be wired in. The alias record is a stock `createARecordBuilder()` from `@composurecdk/route53`, pointed at the API:

```ts
import { EndpointType } from "aws-cdk-lib/aws-apigateway";
import { createCertificateBuilder, type CertificateBuilderResult } from "@composurecdk/acm";
import {
  apiGatewayAliasTarget,
  createARecordBuilder,
  createHostedZoneBuilder,
  type HostedZoneBuilderResult,
} from "@composurecdk/route53";

const zone = ref("zone", (r: HostedZoneBuilderResult) => r.hostedZone);

compose(
  {
    zone: createHostedZoneBuilder().zoneName("example.com"),
    certificate: createCertificateBuilder().domainName("api.example.com").validationZone(zone),
    api: createRestApiBuilder()
      .endpointTypes([EndpointType.REGIONAL])
      .domainName({
        domainName: "api.example.com",
        certificate: ref("certificate", (r: CertificateBuilderResult) => r.certificate),
      }),
    record: createARecordBuilder()
      .zone(zone)
      .recordName("api.example.com")
      .target(apiGatewayAliasTarget(ref("api", (r: RestApiBuilderResult) => r.api))),
  },
  { zone: [], certificate: ["zone"], api: ["certificate"], record: ["zone", "api"] },
);
```

- **`securityPolicy` defaults to `TLS_1_2`**; see [Secure Defaults](#secure-defaults).
- **`endpointType` defaults to the API's own**, from `endpointConfiguration.types`, else `endpointTypes`, else `EDGE`, rather than CDK's `REGIONAL`. An explicit `endpointType` wins, even when it differs from the API's.
- **The certificate's region follows the domain's endpoint type.** A `REGIONAL` domain needs its certificate in the API's region, as in the example above. An `EDGE` domain needs it in `us-east-1`: when the API is elsewhere, build the certificate in a `us-east-1` stack ([a Stack per Region](https://github.com/laazyj/composureCDK/blob/main/docs/stack-management.md#groupedstacks)), and set `crossRegionReferences` on both stacks so the `ref` can cross.
- **The build throws when the domain cannot follow the API.** A private API cannot be mapped to the public domain `.domainName()` creates; create a private custom domain name for it yourself. An API with several endpoint types needs `endpointType` set.
- **A spec's own endpoint type is not read.** A `createSpecRestApiBuilder()` whose OpenAPI document sets `x-amazon-apigateway-endpoint-configuration` should set `endpointTypes` on the builder too, or `endpointType` on the domain.
- **The domain is on the result as `api.domainName`, and its mapping to the API as `basePathMapping`.** For several domains or base paths, create CDK `DomainName`s yourself and alias them with `apiGatewayDomainAliasTarget`.
- **Moving a deployed domain onto `.domainName()`** gives the domain and its mapping new logical IDs, and the deploy fails because the domain's name is fixed. This happens if the domain was made with `api.addDomainName(id, …)` under any id other than `CustomDomain`, or by a construct of its own. Keep the deployed IDs with [`overrideLogicalIds`](https://github.com/laazyj/composureCDK/blob/main/packages/cloudformation/README.md#overridelogicalids), selecting `r.api.domainName` and `r.basePathMapping`. `cdk diff` shows both old IDs as removed.

## Secure Defaults

`createRestApiBuilder` applies the following defaults. Each can be overridden via the builder's fluent API.

| Property                    | Default   | Rationale                                                                                                                                                |
| --------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `accessLogging`             | `true`    | Auto-creates a CloudWatch log group for access logging with structured JSON output; customise it with `{ configure }`.                                   |
| `executionLogging`          | `true`    | Creates the stage's execution log group in the stack, with a retention policy.                                                                           |
| `tracingEnabled`            | `true`    | Enables X-Ray distributed tracing on the stage.                                                                                                          |
| `loggingLevel`              | `INFO`    | Enables CloudWatch execution logging for all methods.                                                                                                    |
| `dataTraceEnabled`          | `false`   | Prevents sensitive request/response bodies from appearing in logs.                                                                                       |
| `domainName.securityPolicy` | `TLS_1_2` | Makes the custom domain's TLS floor explicit in the template. Applies only when `domainName` is set; exported as `DOMAIN_NAME_DEFAULTS`.                 |
| `domainName.endpointType`   | the API's | Fronts the API with a domain of its own endpoint type, not CDK's `REGIONAL`. Applies only when `domainName` is set; see [Custom domain](#custom-domain). |

These defaults are guided by the [AWS Well-Architected Serverless Applications Lens](https://docs.aws.amazon.com/wellarchitected/latest/serverless-applications-lens/opex-distributed-tracing.html).

The defaults are exported as `REST_API_DEFAULTS` for visibility and testing:

```ts
import { REST_API_DEFAULTS } from "@composurecdk/apigateway";
```

### Overriding defaults

```ts
import { MethodLoggingLevel } from "aws-cdk-lib/aws-apigateway";

const api = createRestApiBuilder()
  .restApiName("My Service")
  .accessLogging(false)
  .deployOptions({ tracingEnabled: false, loggingLevel: MethodLoggingLevel.ERROR })
  .build(stack, "MyApi");
```

### Access logging

By default, the builder creates a CloudWatch log group (using `@composurecdk/logs` with its secure defaults) and configures it as the stage's access log destination. The created log group is returned in the build result:

```ts
const result = createRestApiBuilder()
  .restApiName("My Service")
  .addMethod("GET", integration, methodResponse)
  .build(stack, "MyApi");

result.api; // RestApi
result.accessLogGroup; // LogGroup | undefined
```

Customise the log group with `configure`, which receives its `@composurecdk/logs` builder. The stage's destination and JSON format are unchanged:

```ts
const result = createRestApiBuilder()
  .restApiName("My Service")
  .accessLogging({
    configure: (lg) =>
      lg
        .retention(RetentionDays.THREE_MONTHS)
        .encryptionKey(ref("logsKey", (r: KeyBuilderResult) => r.key)),
  })
  .addMethod("GET", integration, methodResponse)
  .build(stack, "MyApi");
```

To provide your own destination instead, set `deployOptions.accessLogDestination` — the auto-created log group is skipped, and combining it with `configure` throws. To disable access logging entirely, set `.accessLogging(false)`.

The auto-created destination renders the log group's ARN without the trailing `:*`, which is the form API Gateway stores, so drift detection reports the stage as `IN_SYNC`. A `LogGroupLogDestination` you supply yourself still depends on the `@aws-cdk/aws-apigateway:logGroupDestinationArnWithoutWildcard` feature flag for that. Stacks that already use the auto-created destination see an in-place stage update on their next deploy.

### Execution logging

When the stage's `loggingLevel` (or any method's, via `deployOptions.methodOptions`) is anything other than `OFF`, API Gateway writes execution logs to `API-Gateway-Execution-Logs_<restApiId>/<stageName>`. Left alone, API Gateway creates that group on first write, outside the stack: it never expires, and is not encrypted, tagged or removed with the stack.

So the builder creates it, through `@composurecdk/logs` with its secure defaults, and makes the stage depend on it. It is returned as `executionLogGroup`. Customise it with `configure`, which receives the log group builder pre-seeded with the group's name — leave the name alone, since API Gateway writes only to that group:

```ts
const result = createRestApiBuilder()
  .restApiName("My Service")
  .executionLogging({
    configure: (lg) =>
      lg
        .retention(RetentionDays.THREE_MONTHS)
        .encryptionKey(ref("logsKey", (r: KeyBuilderResult) => r.key)),
  })
  .addMethod("GET", integration, methodResponse)
  .build(stack, "MyApi");

result.executionLogGroup; // LogGroup | undefined
```

The name comes from the configured `deployOptions.stageName` (default `prod`), not from the deployed stage, which would make the group and the stage depend on each other. `.executionLogging(false)` leaves the group to API Gateway.

An API that has already served traffic with execution logging on has a group API Gateway created, and CloudFormation cannot create one of the same name. Delete that group before deploying (its logs go with it), or set `.executionLogging(false)`.

## Recommended Alarms

Both builders create [AWS-recommended CloudWatch alarms](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Best_Practice_Recommended_Alarms_AWS_Services.html#ApiGateway) by default. No alarm actions are configured — access alarms from the build result to add SNS topics or other actions.

| Alarm         | Metric                    | Default threshold | Created when |
| ------------- | ------------------------- | ----------------- | ------------ |
| `clientError` | 4XXError (Average, 1 min) | > 0.05 (5%)       | Always       |
| `serverError` | 5XXError (Average, 1 min) | > 0.05 (5%)       | Always       |
| `latency`     | Latency (p90, 1 min)      | >= 2500ms         | Always       |

Alarm metrics include both `ApiName` and `Stage` dimensions, targeting the deployment stage created by the builder.

The defaults are exported as `REST_API_ALARM_DEFAULTS` for visibility and testing:

```ts
import { REST_API_ALARM_DEFAULTS } from "@composurecdk/apigateway";
```

### Customizing thresholds

Override individual alarm properties via `recommendedAlarms`. Unspecified fields keep their defaults.

```ts
const api = createRestApiBuilder()
  .restApiName("My Service")
  .addMethod("GET", integration, methodResponse)
  .recommendedAlarms({
    serverError: { threshold: 0.1 }, // 10% error rate
    latency: { threshold: 1000 }, // 1 second p90
    clientError: { evaluationPeriods: 3 }, // fewer evaluation periods
  });
```

### Disabling alarms

Disable all recommended alarms:

```ts
builder.recommendedAlarms(false);
// or
builder.recommendedAlarms({ enabled: false });
```

Disable individual alarms:

```ts
builder.recommendedAlarms({ clientError: false, latency: false });
```

### Custom alarms

Add custom alarms alongside the recommended ones via `addAlarm`. The callback receives an `AlarmDefinitionBuilder` typed to `RestApiBase`, so the metric factory has access to the API's properties.

```ts
import { Metric } from "aws-cdk-lib/aws-cloudwatch";

const api = createRestApiBuilder()
  .restApiName("My Service")
  .addMethod("GET", integration, methodResponse)
  .addAlarm("integrationLatency", (alarm) =>
    alarm
      .metric(
        (api) =>
          new Metric({
            namespace: "AWS/ApiGateway",
            metricName: "IntegrationLatency",
            dimensionsMap: {
              ApiName: api.restApiName,
              Stage: api.deploymentStage.stageName,
            },
            statistic: "p90",
            period: Duration.minutes(1),
          }),
      )
      .threshold(2000)
      .greaterThanOrEqual()
      .description("Integration latency is elevated"),
  );
```

### Reading alarms by key

`RestApiBuilderResult` and `SpecRestApiBuilderResult` type `alarms` by key, so a misspelled key is a compile error rather than `undefined` at synth. Both builders create the same recommended alarms, so the two results share one key union. A recommended alarm is `Alarm | undefined`, because it can be disabled. To read a custom alarm, name its key with `WithCustomAlarms`, from `@composurecdk/cloudwatch`, and it is typed `Alarm`:

```ts
ref("api", (r: RestApiBuilderResult) => r.alarms.serverError); // Alarm | undefined
ref(
  "api",
  (r: WithCustomAlarms<RestApiBuilderResult, "integrationLatency">) => r.alarms.integrationLatency,
); // Alarm
ref("api", (r: RestApiBuilderResult) => r.alarms.serverErrors); // compile error
```

The custom keys you name are not checked against the builder's `addAlarm` calls. The result of a builder's own `build()` accepts any key, as `WithCustomAlarms<…, string>`. The recommended keys are exported as `RestApiAlarmKey`.

### Applying alarm actions

Alarms are returned in the build result's `alarms`, keyed by alarm:

```ts
const result = api.build(stack, "MyApi");

const alertTopic = new Topic(stack, "AlertTopic");
for (const alarm of Object.values(result.alarms)) {
  alarm.addAlarmAction(new SnsAction(alertTopic));
}
```

## Examples

- [CrudApiStack](https://github.com/laazyj/composureCDK/blob/main/packages/examples/src/crud-api-app.ts) — CRUD REST API backed directly by DynamoDB via `AwsIntegration`, with no Lambda in the request path
- [MockApiStack](https://github.com/laazyj/composureCDK/blob/main/packages/examples/src/mock-api-app.ts) — CRUD REST API with mock integrations and recommended alarms with custom thresholds
- [MultiStackApp](https://github.com/laazyj/composureCDK/blob/main/packages/examples/src/multi-stack-app.ts) — REST API + Lambda split across stacks via `.withStacks()`, wired with `ref`
- [OpenApiPetstoreStack](https://github.com/laazyj/composureCDK/blob/main/packages/examples/src/openapi-petstore-app.ts) — spec-driven REST API whose Lambda integration is resolved into the OpenAPI document at build time
