import { Duration, Stack } from "aws-cdk-lib";
import {
  AwsIntegration,
  PassthroughBehavior,
  type MethodOptions,
} from "aws-cdk-lib/aws-apigateway";
import { AttributeType } from "aws-cdk-lib/aws-dynamodb";
import { Runtime } from "aws-cdk-lib/aws-lambda";
import { compose, combine, ref } from "@composurecdk/core";
import { createRestApiBuilder, type RestApiBuilderResult } from "@composurecdk/apigateway";
import { createNodejsFunctionBuilder } from "@composurecdk/lambda";
import { createTableBuilder, tableGrants, type TableBuilderResult } from "@composurecdk/dynamodb";
import { createServiceRoleBuilder, type RoleBuilderResult } from "@composurecdk/iam";
import { createKeyBuilder, type KeyBuilderResult } from "@composurecdk/kms";
import { createWebAclBuilder } from "@composurecdk/wafv2";
import { exampleApp } from "./app-context.js";
import { CLIENT_ID_HEADER } from "./crud-api/client-id-header.js";

export { CLIENT_ID_HEADER };

/** Every method here returns a bare `200` — no error mapping. A production
 * API would add `selectionPattern` integration responses (e.g. matching
 * DynamoDB's `ConditionalCheckFailedException`) to translate backend
 * failures into 4xx/5xx status codes. */
const OK: MethodOptions = { methodResponses: [{ statusCode: "200" }] };

const THROTTLED = { json: { message: "Too many requests; slow down and retry." } };

type DynamoAction = "GetItem" | "PutItem" | "DeleteItem" | "Scan";

/**
 * A single `Ref` to the `AwsIntegration` for one DynamoDB action, assembled
 * from the two siblings it needs at once — the `table` to call (its name is
 * interpolated into the VTL request template) and the `apiRole` to call it
 * as. {@link combine} merges both into one `Ref` (ADR-0015); a plain `ref`
 * reaches only a single component. The DynamoDB action and VTL mapping for
 * each verb stays declared inline at its `addMethod` call, in
 * `createCrudApiApp` below.
 */
function gadgetIntegration(
  action: DynamoAction,
  requestTemplate: (tableName: string) => object,
  responseTemplate: string,
) {
  return combine(
    {
      tableName: ref("table", (r: TableBuilderResult) => r.table.tableName),
      role: ref("apiRole", (r: RoleBuilderResult) => r.role),
    },
    ({ tableName, role }) =>
      new AwsIntegration({
        service: "dynamodb",
        action,
        options: {
          credentialsRole: role,
          requestTemplates: { "application/json": JSON.stringify(requestTemplate(tableName)) },
          // Reject a request whose Content-Type has no matching request
          // template with a 415, rather than passing its unmapped body straight
          // to DynamoDB (the WHEN_NO_MATCH default) and masking the failure as
          // a 200 via the response template below.
          passthroughBehavior: PassthroughBehavior.NEVER,
          integrationResponses: [
            { statusCode: "200", responseTemplates: { "application/json": responseTemplate } },
          ],
        },
      }),
  );
}

const LIST_OPERATION = gadgetIntegration(
  "Scan",
  (tableName) => ({ TableName: tableName }),
  `{
  "gadgets": [
    #foreach($item in $input.path('$.Items'))
    { "id": "$item.id.S", "name": "$item.name.S", "description": "$item.description.S" }#if($foreach.hasNext),#end
    #end
  ]
}`,
);

const CREATE_OPERATION = gadgetIntegration(
  "PutItem",
  (tableName) => ({
    TableName: tableName,
    Item: {
      id: { S: "$context.requestId" },
      name: { S: "$input.path('$.name')" },
      description: { S: "$input.path('$.description')" },
    },
  }),
  `{ "id": "$context.requestId" }`,
);

const READ_OPERATION = gadgetIntegration(
  "GetItem",
  (tableName) => ({
    TableName: tableName,
    Key: { id: { S: "$input.params('id')" } },
    ConsistentRead: true,
  }),
  `{
  "id": "$input.path('$.Item.id.S')",
  "name": "$input.path('$.Item.name.S')",
  "description": "$input.path('$.Item.description.S')"
}`,
);

const UPDATE_OPERATION = gadgetIntegration(
  "PutItem",
  (tableName) => ({
    TableName: tableName,
    Item: {
      id: { S: "$input.params('id')" },
      name: { S: "$input.path('$.name')" },
      description: { S: "$input.path('$.description')" },
    },
  }),
  `{ "id": "$input.params('id')", "updated": true }`,
);

const DELETE_OPERATION = gadgetIntegration(
  "DeleteItem",
  (tableName) => ({
    TableName: tableName,
    Key: { id: { S: "$input.params('id')" } },
  }),
  `{ "id": "$input.params('id')", "deleted": true }`,
);

/**
 * The catalogue seeder's source: a TypeScript module that
 * `createNodejsFunctionBuilder` bundles at synth time.
 *
 * Relative, so resolved against the working directory, which is this package
 * for `cdk` and the tests alike — as the static website's asset path is. An
 * app usually builds the path from `import.meta.url` instead, but this one
 * runs from `dist/`, where the `.ts` source is not.
 */
const SEED_CATALOGUE_ENTRY = "src/crud-api/seed-catalogue.ts";

/**
 * A minimal CRUD REST API backed directly by DynamoDB — no Lambda in the
 * request path. Each HTTP verb is wired straight to a DynamoDB action via
 * `AwsIntegration` and a VTL mapping template:
 *
 * - `GET  /gadgets`      → `Scan`
 * - `POST /gadgets`      → `PutItem`
 * - `GET  /gadgets/{id}` → `GetItem`
 * - `PUT  /gadgets/{id}` → `PutItem`
 * - `DELETE /gadgets/{id}` → `DeleteItem`
 *
 * The role API Gateway assumes to call DynamoDB is an explicit
 * `createServiceRoleBuilder("apigateway.amazonaws.com")` sibling, granted
 * read/write access with a consumer-side grant (ADR-0013):
 * `apiRole.grant(tableGrants.readWrite(ref("table", …)))`. The grant edge
 * runs from the role (the consumer) to the table, matching the data flow —
 * no reverse edge, no cycle.
 *
 * The table is encrypted with a customer-managed KMS key that is itself a
 * component: `tableKey` is a `createKeyBuilder()` sibling the table depends on
 * by name, so the key is placed by the stack strategy and ordered by the
 * graph rather than built imperatively before `compose`. Supplying the key is
 * the whole of it — the builder infers `TableEncryption.CUSTOMER_MANAGED`,
 * because its `AWS_MANAGED` default is mutually exclusive with a customer key
 * (ADR-0009).
 *
 * This stack uses the classic `Table` rather than `TableV2` for one reason:
 * `TableV2` encodes SSE per replica, which CDK cannot render in a
 * region-agnostic stack, and every example here is region-agnostic so CI can
 * deploy it anywhere. A `TableV2` with a customer-managed key needs a stack
 * bound to an explicit `env`.
 *
 * Note what does **not** appear here: any KMS grant. `tableGrants.readWrite`
 * already reaches the key, because CDK's own `grantReadWriteData` extends to
 * the table's `encryptionKey`. `keyGrants` exists for what a resource grant
 * cannot infer — a principal decrypting ciphertext it fetched elsewhere, say —
 * and adding one here would be redundant permission, not extra safety.
 *
 * The API sits behind an AWS WAF web ACL, `waf`, associated with its stage by
 * `ref`, that identifies and rate-limits each client by its
 * {@link CLIENT_ID_HEADER}. Three choices in it are not obvious from the code:
 *
 * - the IP reputation group only counts, the way a managed group is rolled
 *   out: watch what it would catch before trusting it to block;
 * - WAF does not rate-limit a request missing the header it aggregates on,
 *   so `RequireClientId` is what makes `PerClientRate` hold;
 * - the per-IP limit is a backstop set well above the per-client one, since
 *   many clients may share a NAT address.
 *
 * Logging with credentials redacted, metrics and per-rule alarms are the
 * builder's defaults.
 */
export function createCrudApiApp(app = exampleApp()) {
  const stack = new Stack(app, "ComposureCDK-CrudApiStack");

  compose(
    {
      tableKey: createKeyBuilder()
        .description("Encrypts the gadgets table at rest.")
        .alias("composurecdk-examples/crud-api/gadgets"),

      table: createTableBuilder()
        .partitionKey({ name: "id", type: AttributeType.STRING })
        .encryptionKey(ref<KeyBuilderResult>("tableKey").get("key")),

      apiRole: createServiceRoleBuilder("apigateway.amazonaws.com")
        .description("Assumed by API Gateway to call DynamoDB directly for the gadgets table")
        .grant(tableGrants.readWrite(ref("table", (r: TableBuilderResult) => r.table))),

      api: createRestApiBuilder()
        .restApiName("CrudApi")
        .description("Minimal REST API backed directly by DynamoDB - no Lambda in the request path")
        .addResource("gadgets", (gadgets) =>
          gadgets
            .addMethod("GET", LIST_OPERATION, OK)
            .addMethod("POST", CREATE_OPERATION, OK)
            .addResource("{id}", (gadget) =>
              gadget
                .addMethod("GET", READ_OPERATION, OK)
                .addMethod("PUT", UPDATE_OPERATION, OK)
                .addMethod("DELETE", DELETE_OPERATION, OK),
            ),
        ),

      seedCatalogue: createNodejsFunctionBuilder()
        .entry(SEED_CATALOGUE_ENTRY)
        .runtime(Runtime.NODEJS_22_X)
        .timeout(Duration.seconds(30))
        // `api.url` does not exist until the API is built, so the value is a
        // `ref` resolved at build time while `LOG_LEVEL` stays literal.
        .environment({
          API_URL: ref("api", (r: RestApiBuilderResult) => r.api.url),
          LOG_LEVEL: "info",
        })
        // The whole component, not one construct out of it: the call needs the
        // stage deployed, not merely the RestApi created.
        .invokeOnDeploy({ after: [ref<RestApiBuilderResult>("api")] }),

      waf: createWebAclBuilder()
        .description("Identifies and rate-limits the client integrations of the gadget API")
        .associateWith(ref("api", (r: RestApiBuilderResult) => r.api.deploymentStage))
        .addRule("IpReputation", (rule) =>
          rule.managedRuleGroup("AWSManagedRulesAmazonIpReputationList").count(),
        )
        .addRule("RequireClientId", (rule) =>
          rule
            .blockUnlessHeader(CLIENT_ID_HEADER)
            .respond(401, { json: { message: `Send an ${CLIENT_ID_HEADER} header.` } }),
        )
        .addRule("PerClientRate", (rule) =>
          rule
            .rateLimit(300, Duration.minutes(1))
            .aggregateOnHeader(CLIENT_ID_HEADER)
            .respond(429, THROTTLED, { "Retry-After": "60" }),
        )
        .addRule("PerIpRate", (rule) =>
          rule.rateLimit(3000).respond(429, THROTTLED, { "Retry-After": "300" }),
        ),
    },
    {
      tableKey: [],
      table: ["tableKey"],
      apiRole: ["table"],
      api: ["table", "apiRole"],
      seedCatalogue: ["api"],
      waf: ["api"],
    },
  ).build(stack, "CrudApiApp");

  return { stack };
}
