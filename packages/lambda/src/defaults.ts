import { LoggingFormat, Tracing, type FunctionProps } from "aws-cdk-lib/aws-lambda";
import type { NodejsFunctionProps } from "aws-cdk-lib/aws-lambda-nodejs";

/**
 * Secure, AWS-recommended defaults applied to every Lambda function built
 * with {@link createFunctionBuilder}. Each property can be individually
 * overridden via the builder's fluent API.
 */
export const FUNCTION_DEFAULTS: Partial<FunctionProps> = {
  /**
   * Enable AWS X-Ray active tracing for distributed request tracking.
   * @see https://docs.aws.amazon.com/wellarchitected/latest/serverless-applications-lens/opex-distributed-tracing.html
   */
  tracing: Tracing.ACTIVE,

  /**
   * Emit logs as structured JSON for CloudWatch Logs Insights auto-discovery
   * and consistent querying across services.
   * @see https://docs.aws.amazon.com/wellarchitected/latest/serverless-applications-lens/opex-logging.html
   */
  loggingFormat: LoggingFormat.JSON,
};

/**
 * Defaults applied to every function built with
 * {@link createNodejsFunctionBuilder}: {@link FUNCTION_DEFAULTS}, plus
 * bundling defaults. Each property can be individually overridden via the
 * builder's fluent API, and `bundling` is merged per key, so setting one
 * bundling option keeps the others.
 */
export const NODEJS_FUNCTION_DEFAULTS: Partial<NodejsFunctionProps> = {
  ...FUNCTION_DEFAULTS,

  bundling: {
    /**
     * Bundle the AWS SDK for JavaScript v3 with the handler instead of using
     * the copy the Lambda runtime provides. The runtime's copy is updated by
     * AWS on its own schedule, so a function that relies on it can change
     * behaviour without a deployment; packaging it pins the version the
     * handler was tested against. esbuild tree-shakes it down to the clients
     * the handler imports.
     * @see https://docs.aws.amazon.com/lambda/latest/dg/best-practices.html
     * @see https://docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html
     */
    bundleAwsSDK: true,
  },
};
