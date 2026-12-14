import { KeyValueStore, type KeyValueStoreProps } from "aws-cdk-lib/aws-cloudfront";
import { type IConstruct } from "constructs";
import { type Lifecycle, resolve, type Resolvable } from "@composurecdk/core";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";

/**
 * Configuration properties for the CloudFront KeyValueStore builder.
 *
 * The CDK {@link KeyValueStoreProps} surface, with `source` widened so the
 * import source can be built from a composed component.
 */
export interface KeyValueStoreBuilderProps extends Omit<KeyValueStoreProps, "source"> {
  /**
   * The key-value pairs to load into the store: a JSON file of the form
   * `{ "data": [{ "key": "…", "value": "…" }] }`.
   *
   * Accepts a concrete `ImportSource` or a {@link Resolvable} — typically a
   * {@link Ref} that builds `ImportSource.fromBucket(...)` from a composed
   * bucket.
   *
   * **CloudFront imports the source only when it creates the store**, so
   * editing it after the first deploy does not change the store's data. See
   * the package README for how to change it.
   *
   * @default - no data is imported; the store starts empty
   * @see https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/kvs-with-functions-create.html
   */
  source?: Resolvable<NonNullable<KeyValueStoreProps["source"]>>;
}

/**
 * The build output of an {@link IKeyValueStoreBuilder}. Contains the CDK
 * constructs created during {@link Lifecycle.build}, keyed by role.
 */
export interface KeyValueStoreBuilderResult {
  /** The CloudFront KeyValueStore construct created by the builder. */
  keyValueStore: KeyValueStore;
}

/**
 * A fluent builder for configuring and creating a CloudFront KeyValueStore.
 *
 * Each configuration property from the CDK {@link KeyValueStoreProps} is
 * exposed as an overloaded method: call with a value to set it (returns the
 * builder for chaining), or call with no arguments to read the current value.
 *
 * An inline function on a distribution takes a {@link Ref} to the store.
 *
 * @example
 * ```ts
 * const redirects = createKeyValueStoreBuilder()
 *   .comment("Path redirects")
 *   .source(ImportSource.fromAsset("redirects.json"));
 * ```
 */
export type IKeyValueStoreBuilder = ITaggedBuilder<KeyValueStoreBuilderProps, KeyValueStoreBuilder>;

class KeyValueStoreBuilder implements Lifecycle<KeyValueStoreBuilderResult> {
  props: Partial<KeyValueStoreBuilderProps> = {};

  build(
    scope: IConstruct,
    id: string,
    context?: Record<string, object>,
  ): KeyValueStoreBuilderResult {
    const { source, ...storeProps } = this.props;

    return {
      keyValueStore: new KeyValueStore(scope, id, {
        ...storeProps,
        ...(source !== undefined ? { source: resolve(source, context) } : {}),
      }),
    };
  }
}

/**
 * Creates a new {@link IKeyValueStoreBuilder} for configuring a CloudFront
 * KeyValueStore.
 *
 * @returns A fluent builder for a CloudFront KeyValueStore.
 *
 * @example
 * ```ts
 * const redirects = createKeyValueStoreBuilder().source(ImportSource.fromAsset("redirects.json"));
 *
 * // In the distribution's inline function, with `redirects` as a dependency:
 * keyValueStore: ref("redirects", (r: KeyValueStoreBuilderResult) => r.keyValueStore),
 * ```
 *
 * @see https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/kvs-with-functions.html
 */
export function createKeyValueStoreBuilder(): IKeyValueStoreBuilder {
  return taggedBuilder<KeyValueStoreBuilderProps, KeyValueStoreBuilder>(KeyValueStoreBuilder);
}
