import { Annotations } from "aws-cdk-lib";
import {
  type ResponseCustomHeader,
  ResponseHeadersPolicy,
  type ResponseHeadersPolicyProps,
  type ResponseSecurityHeadersBehavior,
} from "aws-cdk-lib/aws-cloudfront";
import { type Construct } from "constructs";
import { Builder, COPY_STATE, type IBuilder, type Lifecycle } from "@composurecdk/core";
import { SECURITY_HEADERS_BEHAVIOR } from "./defaults.js";

/**
 * Suppression id for the warning that a response headers policy has more
 * custom headers than CloudFront's default quota allows. Stable and part of
 * the public surface: an account whose quota has been raised silences it with
 * `Annotations.of(stack).acknowledgeWarning(RESPONSE_HEADERS_QUOTA_WARNING_ID)`.
 */
export const RESPONSE_HEADERS_QUOTA_WARNING_ID =
  "@composurecdk/cloudfront:response-headers-custom-header-quota";

/**
 * CloudFront's default quota on custom headers in one response headers
 * policy. It can be raised on request, so exceeding it warns rather than
 * throws.
 * @see https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-limits.html#limits-custom-headers
 */
const CUSTOM_HEADERS_QUOTA = 10;

/**
 * Security headers for a response headers policy, merged header by header over
 * {@link SECURITY_HEADERS_BEHAVIOR}. A header given here replaces that
 * header's default whole, `false` leaves the header out, and a header not
 * given keeps its default.
 */
export type SecurityHeadersConfig = {
  [K in keyof ResponseSecurityHeadersBehavior]?: ResponseSecurityHeadersBehavior[K] | false;
};

/**
 * Configuration properties for the response headers policy builder, standalone
 * ({@link createResponseHeadersPolicyBuilder}) or as handed to the
 * {@link DistributionBuilderProps.responseHeaders} callback.
 *
 * The CDK {@link ResponseHeadersPolicyProps}, with `securityHeadersBehavior`
 * merged over the defaults instead of replacing them. Custom headers are added
 * with {@link IResponseHeadersPolicyBuilder.customHeader}, not a prop.
 */
export interface ResponseHeadersPolicyBuilderProps extends Omit<
  ResponseHeadersPolicyProps,
  "securityHeadersBehavior" | "customHeadersBehavior"
> {
  /**
   * Security headers, merged header by header over
   * {@link SECURITY_HEADERS_BEHAVIOR}. See {@link SecurityHeadersConfig}.
   *
   * @default - the headers of CloudFront's managed `SecurityHeadersPolicy`
   */
  securityHeadersBehavior?: SecurityHeadersConfig;
}

/** The build output of the response headers policy builder. */
export interface ResponseHeadersPolicyBuilderResult {
  /** The response headers policy created by the builder. */
  responseHeadersPolicy: ResponseHeadersPolicy;
}

/**
 * A fluent builder for a CloudFront response headers policy that starts from
 * the headers of CloudFront's managed `SecurityHeadersPolicy`
 * ({@link SECURITY_HEADERS_BEHAVIOR}), so a policy can add to them rather
 * than restate them. Created by {@link createResponseHeadersPolicyBuilder},
 * and handed to the {@link DistributionBuilderProps.responseHeaders} callback.
 */
// eslint-disable-next-line composurecdk/builder-must-be-tagged -- AWS::CloudFront::ResponseHeadersPolicy has no Tags property
export type IResponseHeadersPolicyBuilder = IBuilder<
  ResponseHeadersPolicyBuilderProps,
  ResponseHeadersPolicyBuilder
>;

class ResponseHeadersPolicyBuilder implements Lifecycle<ResponseHeadersPolicyBuilderResult> {
  props: Partial<ResponseHeadersPolicyBuilderProps> = {};
  readonly #customHeaders: ResponseCustomHeader[] = [];

  /**
   * Adds a custom header to every response the policy applies to.
   *
   * @param header - The header name, such as `Cache-Control`.
   * @param value - The header value.
   * @param override - Whether the policy's value replaces a header of the same
   *   name that the origin sent. With `false`, the origin's header wins. Either
   *   way, a viewer-response CloudFront Function runs after the policy, so it
   *   can still overwrite the header.
   */
  customHeader(header: string, value: string, override = false): this {
    this.#customHeaders.push({ header, value, override });
    return this;
  }

  /** @internal — see ADR-0005. */
  [COPY_STATE](target: ResponseHeadersPolicyBuilder): void {
    target.#customHeaders.push(...this.#customHeaders);
  }

  build(
    scope: Construct,
    id: string,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- taken so a parent forwards it; no prop takes a Ref yet
    _context?: Record<string, object>,
  ): ResponseHeadersPolicyBuilderResult {
    const { securityHeadersBehavior, ...policyProps } = this.props;
    const security = mergeSecurityHeaders(securityHeadersBehavior);
    const responseHeadersPolicy = new ResponseHeadersPolicy(scope, id, {
      ...policyProps,
      ...(Object.keys(security).length > 0 ? { securityHeadersBehavior: security } : {}),
      ...(this.#customHeaders.length > 0
        ? { customHeadersBehavior: { customHeaders: [...this.#customHeaders] } }
        : {}),
    });

    if (this.#customHeaders.length > CUSTOM_HEADERS_QUOTA) {
      Annotations.of(responseHeadersPolicy).addWarningV2(
        RESPONSE_HEADERS_QUOTA_WARNING_ID,
        `Response headers policy "${id}" has ${String(this.#customHeaders.length)} custom headers; ` +
          `CloudFront's default quota is ${String(CUSTOM_HEADERS_QUOTA)} per policy, and the ` +
          `deploy fails above it unless the quota has been raised. Acknowledge ` +
          `"${RESPONSE_HEADERS_QUOTA_WARNING_ID}" if it has. ` +
          `See https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-limits.html#limits-custom-headers`,
      );
    }

    return { responseHeadersPolicy };
  }
}

/**
 * Merges `overrides` over {@link SECURITY_HEADERS_BEHAVIOR} header by header:
 * a header given replaces the default, `false` drops it, and one not given
 * (or `undefined`) keeps the default.
 */
function mergeSecurityHeaders(
  overrides: SecurityHeadersConfig = {},
): ResponseSecurityHeadersBehavior {
  const given = Object.entries(overrides as Record<string, unknown>).filter(
    ([, value]) => value !== undefined,
  );
  const merged: Record<string, unknown> = {
    ...SECURITY_HEADERS_BEHAVIOR,
    ...Object.fromEntries(given),
  };
  return Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== false));
}

/**
 * Creates a new {@link IResponseHeadersPolicyBuilder} for a CloudFront
 * response headers policy that starts from the headers of CloudFront's managed
 * `SecurityHeadersPolicy` ({@link SECURITY_HEADERS_BEHAVIOR}).
 *
 * The builder adds to those headers rather than replacing them: custom headers
 * come from {@link IResponseHeadersPolicyBuilder.customHeader}, and
 * `securityHeadersBehavior` merges header by header. It is the same builder
 * {@link DistributionBuilderProps.responseHeaders} hands its callback, as a
 * component of its own: a behavior's `responseHeadersPolicy` takes a `Ref` to
 * it, so one policy can serve several distributions.
 *
 * The policy it builds is a custom policy, so it counts against CloudFront's
 * quota of 20 custom response headers policies per account; managed policies
 * such as `ResponseHeadersPolicy.SECURITY_HEADERS` do not. One policy can be
 * attached to up to 100 distributions, so build it once and share it rather
 * than building one per distribution.
 *
 * @returns A fluent builder for a CloudFront response headers policy.
 *
 * @example Share one policy between two distributions.
 * ```ts
 * const headers = ref("headers", (r: ResponseHeadersPolicyBuilderResult) => r.responseHeadersPolicy);
 *
 * compose(
 *   {
 *     headers: createResponseHeadersPolicyBuilder().customHeader(
 *       "Cache-Control",
 *       "public, max-age=0, must-revalidate",
 *     ),
 *     siteA: createDistributionBuilder()
 *       .origin(originA)
 *       .defaultBehavior({ responseHeadersPolicy: headers }),
 *     siteB: createDistributionBuilder()
 *       .origin(originB)
 *       .defaultBehavior({ responseHeadersPolicy: headers }),
 *   },
 *   { headers: [], siteA: ["headers"], siteB: ["headers"] },
 * ).build(stack, "Sites");
 * ```
 *
 * @see https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-limits.html#limits-policies
 * @see https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/modifying-response-headers.html
 */
export function createResponseHeadersPolicyBuilder(): IResponseHeadersPolicyBuilder {
  // eslint-disable-next-line composurecdk/builder-must-be-tagged -- AWS::CloudFront::ResponseHeadersPolicy has no Tags property
  return Builder<ResponseHeadersPolicyBuilderProps, ResponseHeadersPolicyBuilder>(
    ResponseHeadersPolicyBuilder,
  );
}
