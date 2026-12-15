import type { NodejsFunction, NodejsFunctionProps } from "aws-cdk-lib/aws-lambda-nodejs";
import { type ITaggedBuilder, taggedBuilder } from "@composurecdk/cloudformation";
import {
  FunctionBuilder,
  type FunctionBuilderCommonProps,
  type FunctionBuilderResult,
} from "./function-builder.js";
import type { FunctionKind } from "./function-kinds.js";

/**
 * Configuration properties for the Node.js Lambda function builder.
 *
 * Extends the CDK {@link NodejsFunctionProps} with the options every function
 * builder shares — see {@link FunctionBuilderCommonProps}.
 *
 * `entry` and `runtime` are optional in the type, as in CDK's, but the builder
 * requires both and throws at build time without them:
 *
 * - **`entry`**: `NodejsFunction` derives a missing entry from the file that
 *   constructs it, which here is this library, not your code. A relative
 *   `entry` is resolved against the process's working directory, not against
 *   the file that names it.
 * - **`runtime`**: `NodejsFunction`'s own default depends on the
 *   `@aws-cdk/aws-lambda-nodejs:useLatestRuntimeVersion` feature flag, and is a
 *   deprecated Node.js 16 runtime without it. A pinned library default ages
 *   into deprecation too, and the Node.js version changes how a handler
 *   behaves, so the choice is yours to make.
 *
 * `code` is left out: setting it makes `NodejsFunction` skip bundling, which
 * leaves a plain `Function`. Use {@link createFunctionBuilder} for code built
 * elsewhere.
 */
export interface NodejsFunctionBuilderProps
  extends
    Omit<NodejsFunctionProps, "role" | "environmentEncryption" | "environment" | "code">,
    FunctionBuilderCommonProps {}

/**
 * The build output of a {@link INodejsFunctionBuilder}: a
 * {@link FunctionBuilderResult} whose function is a {@link NodejsFunction}.
 */
export interface NodejsFunctionBuilderResult extends FunctionBuilderResult {
  /**
   * The Node.js Lambda function construct created by the builder. A
   * `NodejsFunction` is a `Function`, so it goes anywhere an `IFunction` does.
   */
  function: NodejsFunction;
}

/**
 * A fluent builder for a Lambda function whose handler is TypeScript or
 * JavaScript source, bundled with esbuild when the app is synthesised —
 * CDK's {@link NodejsFunction}.
 *
 * It is {@link IFunctionBuilder} in every respect but the code: the same
 * least-privilege execution role and its three override seams, managed log
 * group, recommended alarms, event sources, grants and `invokeOnDeploy`, over
 * a prop surface that takes an `entry` file in place of `code`, and esbuild
 * options under `bundling`.
 *
 * Bundling needs esbuild installed where the app is synthesised (add it as a
 * dev dependency); without it, CDK falls back to bundling in Docker. It runs
 * on every synthesis, unit tests included. esbuild strips TypeScript types
 * rather than checking them, so type-check handlers separately.
 *
 * Defaults are {@link NODEJS_FUNCTION_DEFAULTS}: {@link FUNCTION_DEFAULTS},
 * plus the AWS SDK bundled with the handler rather than taken from the
 * runtime.
 *
 * @see https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_lambda_nodejs-readme.html
 *
 * @example
 * ```ts
 * const handler = createNodejsFunctionBuilder()
 *   .entry(fileURLToPath(new URL("./handlers/orders.ts", import.meta.url)))
 *   .runtime(Runtime.NODEJS_22_X)
 *   .timeout(Duration.seconds(30));
 * ```
 */
export type INodejsFunctionBuilder = ITaggedBuilder<
  NodejsFunctionBuilderProps,
  FunctionBuilder<NodejsFunctionBuilderResult>
>;

/**
 * Creates a new {@link INodejsFunctionBuilder} for configuring a Lambda
 * function built from TypeScript or JavaScript source.
 *
 * @returns A fluent builder for a Node.js Lambda function.
 *
 * @example
 * ```ts
 * const handler = createNodejsFunctionBuilder()
 *   .entry(fileURLToPath(new URL("./handlers/orders.ts", import.meta.url)))
 *   .runtime(Runtime.NODEJS_22_X)
 *   .environment({ TABLE_NAME: ref("table", (r: TableBuilderResult) => r.table.tableName) });
 *
 * const system = compose(
 *   { handler, table: createTableBuilder() },
 *   { handler: ["table"], table: [] },
 * );
 * ```
 */
export function createNodejsFunctionBuilder(): INodejsFunctionBuilder {
  const builder = taggedBuilder<
    NodejsFunctionBuilderProps,
    FunctionBuilder<NodejsFunctionBuilderResult>
  >(FunctionBuilder);
  // The kind is an internal prop, absent from the public surface: set it
  // through the untyped setter every prop has.
  (builder as unknown as { functionKind(kind: FunctionKind): unknown }).functionKind("nodejs");
  return builder;
}
