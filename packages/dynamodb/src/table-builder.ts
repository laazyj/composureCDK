import { type ITable, Table, TableEncryption, type TableProps } from "aws-cdk-lib/aws-dynamodb";
import { type IConstruct } from "constructs";
import { COPY_STATE, type Lifecycle, resolve, type Resolvable } from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import {
  type AlarmConfigurer,
  AlarmDefinitionBuilder,
  type AlarmsOf,
  type WithCustomAlarms,
} from "@composurecdk/cloudwatch";
import type { TableAlarmConfig, TableAlarmKey } from "./table-alarm-config.js";
import { createTableAlarms } from "./table-alarms.js";
import { TABLE_DEFAULTS } from "./defaults.js";

/**
 * Configuration properties for the DynamoDB table builder.
 *
 * Extends the CDK {@link TableProps} with additional builder-specific options.
 */
export interface TableBuilderProps extends Omit<TableProps, "encryptionKey" | "resourcePolicy"> {
  /**
   * The customer-managed KMS key used to encrypt the table at rest.
   *
   * Accepts a concrete key or a {@link Resolvable} — typically a {@link Ref}
   * to a composed `@composurecdk/kms` key builder, so the key is a component
   * of the system rather than a construct built outside it.
   *
   * Supplying a key implies `TableEncryption.CUSTOMER_MANAGED`: the
   * `AWS_MANAGED` default is mutually exclusive with a customer key, so
   * `build()` drops it rather than making you set both (ADR-0009).
   *
   * The inner type is read from CDK's own prop rather than named as `IKey`, so
   * it tracks the `kms.IKey` → `kms.IKeyRef` migration in either direction
   * (ADR-0018) — see the table in `@composurecdk/kms`'s README.
   *
   * @default - no customer managed key; the table is encrypted with the AWS managed
   * key (`TableEncryption.AWS_MANAGED`)
   */
  encryptionKey?: Resolvable<NonNullable<TableProps["encryptionKey"]>>;

  /**
   * The table's resource policy.
   *
   * Accepts a concrete `PolicyDocument` or a {@link Resolvable} — a {@link ref}
   * or {@link combine} that builds one from sibling components, such as the
   * interface VPC endpoint in an `aws:SourceVpce` condition. See the README's
   * "Resource policy" section.
   *
   * The policy is part of the table resource, so a statement cannot name the
   * table's own ARN: use `resources: ["*"]`, which means this table.
   *
   * @default - no resource policy
   */
  resourcePolicy?: Resolvable<NonNullable<TableProps["resourcePolicy"]>>;

  /**
   * Configuration for AWS-recommended CloudWatch alarms.
   *
   * Individual alarms can be customized or disabled. Set to `false` to disable
   * the recommended alarms; custom alarms added via `addAlarm()` are still
   * created.
   *
   * No alarm actions are configured by default since notification methods are
   * user-specific. Access alarms from the build result or use an `afterBuild`
   * hook to apply actions.
   *
   * @default - system-error, read-throttle and write-throttle alarms
   *
   * @see https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Best_Practice_Recommended_Alarms_AWS_Services.html#DynamoDB
   */
  recommendedAlarms?: TableAlarmConfig | false;
}

/**
 * The build output of an {@link ITableBuilder}. Contains the CDK constructs
 * created during {@link Lifecycle.build}, keyed by role.
 */
export interface TableBuilderResult {
  /** The classic DynamoDB {@link Table} construct created by the builder. */
  table: Table;

  /**
   * The table's DynamoDB Streams ARN. Surfaced directly so a downstream
   * consumer (e.g. a Lambda `DynamoEventSource`) can be wired via `ref()`.
   *
   * @default - absent when no stream is configured
   */
  tableStreamArn?: string;

  /**
   * CloudWatch alarms created for the table, keyed by alarm name — both the
   * AWS-recommended alarms and any added via {@link ITableBuilder.addAlarm}.
   * Access individual alarms by key (e.g. `result.alarms.systemErrors`). A
   * recommended alarm is `Alarm | undefined`, because it may be disabled. Any
   * other key is a compile error; read a custom alarm through
   * {@link WithCustomAlarms}. No alarm actions are configured.
   */
  alarms: AlarmsOf<TableAlarmKey>;
}

/**
 * A fluent builder for configuring and creating an AWS DynamoDB table.
 *
 * Wraps the classic {@link Table} construct (`AWS::DynamoDB::Table`). For new
 * tables, prefer {@link createTableV2Builder} ({@link TableV2}) — AWS recommends
 * it, and it lets you add cross-region replicas later without replacing the
 * table. Reach for this classic builder when you need an `importSource` (S3 bulk
 * import, V1-only) or parity with existing classic tables. Note the two are
 * different CloudFormation resources and cannot be migrated in place.
 *
 * Each configuration property from the CDK {@link TableProps} is exposed as an
 * overloaded method: call with a value to set it (returns the builder for
 * chaining), or call with no arguments to read the current value.
 *
 * The builder implements {@link Lifecycle}, so it can be used directly as a
 * component in a {@link compose | composed system}. When built, it creates a
 * DynamoDB table with the configured properties — merged with secure,
 * AWS-recommended {@link TABLE_DEFAULTS} — and returns a {@link TableBuilderResult}.
 *
 * The builder also creates AWS-recommended CloudWatch alarms by default. Alarms
 * can be customized or disabled via the `recommendedAlarms` property. Custom
 * alarms can be added via the {@link addAlarm} method.
 *
 * @see https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_dynamodb.Table.html
 *
 * @example
 * ```ts
 * import { AttributeType, StreamViewType } from "aws-cdk-lib/aws-dynamodb";
 *
 * const orders = createTableBuilder()
 *   .partitionKey({ name: "pk", type: AttributeType.STRING })
 *   .sortKey({ name: "sk", type: AttributeType.STRING })
 *   .stream(StreamViewType.NEW_AND_OLD_IMAGES);
 * ```
 */
export type ITableBuilder = ITaggedBuilder<TableBuilderProps, TableBuilder>;

class TableBuilder implements Lifecycle<WithCustomAlarms<TableBuilderResult, string>> {
  props: Partial<TableBuilderProps> = {};
  readonly #customAlarms: AlarmDefinitionBuilder<ITable>[] = [];

  addAlarm(key: string, configure: AlarmConfigurer<ITable>): this {
    this.#customAlarms.push(configure(new AlarmDefinitionBuilder<ITable>(key)));
    return this;
  }

  /**
   * Adds a set of custom alarms in one call: each entry exactly as if by
   * `addAlarm(key, configure)`, in the record's iteration order.
   */
  addAlarms(alarms: Record<string, AlarmConfigurer<ITable>>): this {
    for (const [key, configure] of Object.entries(alarms)) {
      this.addAlarm(key, configure);
    }
    return this;
  }

  /** @internal — see ADR-0005. */
  [COPY_STATE](target: TableBuilder): void {
    target.#customAlarms.push(...this.#customAlarms);
  }

  build(
    scope: IConstruct,
    id: string,
    context?: Record<string, object>,
  ): WithCustomAlarms<TableBuilderResult, string> {
    const {
      recommendedAlarms: alarmConfig,
      encryptionKey,
      resourcePolicy,
      ...tableProps
    } = this.props;

    const mergedProps = mergeTableDefaults({
      ...tableProps,
      ...(encryptionKey !== undefined ? { encryptionKey: resolve(encryptionKey, context) } : {}),
      ...(resourcePolicy !== undefined ? { resourcePolicy: resolve(resourcePolicy, context) } : {}),
    });

    const table = new Table(scope, id, mergedProps);

    const alarms = createTableAlarms(scope, id, table, alarmConfig, this.#customAlarms);

    return { table, tableStreamArn: table.tableStreamArn, alarms };
  }
}

/**
 * Merges {@link TABLE_DEFAULTS} under the user's props, then resolves the two
 * cases where a default is mutually exclusive with a sibling the user set
 * (ADR-0009): the `billingMode` default yields to provisioned capacity, and
 * the `encryption` default yields to a customer-managed key.
 */
function mergeTableDefaults(props: Partial<TableProps>): TableProps {
  const merged = { ...TABLE_DEFAULTS, ...props };

  // billingMode (default PAY_PER_REQUEST) is mutually exclusive with
  // readCapacity / writeCapacity. If the user set capacity but not the mode,
  // drop the on-demand default so CDK falls back to PROVISIONED. Setting both
  // explicitly is left for CDK to reject.
  const userSetCapacity = props.readCapacity !== undefined || props.writeCapacity !== undefined;
  if (userSetCapacity && props.billingMode === undefined) {
    delete merged.billingMode;
  }

  // encryption (default AWS_MANAGED) is mutually exclusive with a user-supplied
  // encryptionKey, which CDK only accepts under CUSTOMER_MANAGED. Providing a
  // key is an unambiguous request for customer-managed encryption, so infer the
  // mode rather than forcing the user to set both.
  if (props.encryptionKey !== undefined && props.encryption === undefined) {
    merged.encryption = TableEncryption.CUSTOMER_MANAGED;
  }

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- `as TableProps` is load-bearing on the supported aws-cdk-lib floor, where `partitionKey` is required and the spread of Partials is not assignable without it; current devDeps make `partitionKey` optional (multi-attribute `partitionKeys` was added), so it only looks redundant against the latest CDK.
  return merged as TableProps;
}

/**
 * Creates a new {@link ITableBuilder} for configuring an AWS DynamoDB table.
 *
 * This is the entry point for defining a DynamoDB table component. The returned
 * builder exposes every {@link TableBuilderProps} property as a fluent
 * setter/getter and implements {@link Lifecycle} for use with {@link compose}.
 *
 * @returns A fluent builder for an AWS DynamoDB table.
 *
 * @example
 * ```ts
 * import { AttributeType } from "aws-cdk-lib/aws-dynamodb";
 *
 * const orders = createTableBuilder().partitionKey({
 *   name: "orderId",
 *   type: AttributeType.STRING,
 * });
 *
 * // Use standalone:
 * const result = orders.build(stack, "Orders");
 *
 * // Or compose into a system, wiring the stream into a Lambda:
 * const system = compose(
 *   { orders, processor: createFunctionBuilder() },
 *   { orders: [], processor: ["orders"] },
 * );
 * ```
 */
export function createTableBuilder(): ITableBuilder {
  return taggedBuilder<TableBuilderProps, TableBuilder>(TableBuilder);
}
