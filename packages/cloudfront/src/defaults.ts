import { Duration } from "aws-cdk-lib";
import {
  type AddBehaviorOptions,
  FunctionRuntime,
  HeadersFrameOption,
  HeadersReferrerPolicy,
  HttpVersion,
  PriceClass,
  ResponseHeadersPolicy,
  type ResponseSecurityHeadersBehavior,
  SecurityPolicyProtocol,
  ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import type { DistributionBuilderProps, InlineFunctionDefinition } from "./distribution-builder.js";
import type { StandardLoggingOutputFormat } from "./standard-logging.js";

/**
 * Defaults applied to every cache behavior — the default behavior and each
 * path behavior added with `.behavior(pathPattern, config)`. User-provided
 * properties take precedence.
 *
 * Set explicitly so the guarantee holds regardless of the
 * `@aws-cdk/aws-cloudfront:defaultViewerProtocolPolicyRedirectToHttps`
 * feature flag, without which CDK falls back to `ALLOW_ALL`.
 */
export const BEHAVIOR_DEFAULTS: Partial<AddBehaviorOptions> = {
  /**
   * Redirect HTTP to HTTPS — ensures all viewer traffic is encrypted in transit.
   * @see https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/protecting-data-in-transit.html
   */
  viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,

  /**
   * Apply the managed security headers policy (HSTS, X-Content-Type-Options,
   * X-Frame-Options, etc.). Its headers are exported as
   * {@link SECURITY_HEADERS_BEHAVIOR}, for a policy that adds to them.
   * @see https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-response-headers-policies.html
   */
  responseHeadersPolicy: ResponseHeadersPolicy.SECURITY_HEADERS,
};

/** Defaults applied to every distribution, with or without a certificate. */
const BASE_DEFAULTS: Partial<DistributionBuilderProps> = {
  /**
   * Auto-create a dedicated logging bucket and write CloudFront's legacy
   * standard access logs to it under the `logs/` prefix. Access logging
   * provides an audit trail of all viewer requests for security monitoring
   * and troubleshooting. Replaced in `us-east-1`; see
   * {@link effectiveDistributionDefaults}.
   * @see https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/sec_detect_investigate_events_app_service_logging.html
   */
  accessLogs: { prefix: "logs/" },

  /**
   * Use the cheapest price class — edge locations in North America and Europe.
   * Sufficient for most small websites and avoids costs from global edge locations.
   * @see https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/PriceClass.html
   */
  priceClass: PriceClass.PRICE_CLASS_100,

  /**
   * Enable HTTP/2 and HTTP/3 (QUIC) for improved performance. HTTP/3 is
   * backwards-compatible — viewers that don't support it fall back to HTTP/2.
   * @see https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/distribution-web-values-specify.html#DownloadDistValuesSupportedHTTPVersions
   */
  httpVersion: HttpVersion.HTTP2_AND_3,

  /**
   * Serve index.html for the root path.
   * Standard for static website hosting.
   */
  defaultRootObject: "index.html",

  defaultBehavior: { ...BEHAVIOR_DEFAULTS },
};

/**
 * Defaults that only apply when the distribution has a custom `certificate`
 * (and so a custom domain). CloudFront's default `*.cloudfront.net`
 * certificate has a fixed security policy: CDK ignores these without one,
 * and warns.
 */
const CUSTOM_CERTIFICATE_DEFAULTS: Partial<DistributionBuilderProps> = {
  /**
   * Require TLS 1.2 (2021 policy) as the minimum protocol version.
   * Prevents negotiation of older, less secure TLS versions.
   * @see https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/protecting-data-in-transit.html
   */
  minimumProtocolVersion: SecurityPolicyProtocol.TLS_V1_2_2021,
};

/**
 * Defaults that only apply when the distribution's stack can hold its
 * standard logging (v2) delivery; see {@link effectiveDistributionDefaults}.
 */
const US_EAST_1_DEFAULTS: Partial<DistributionBuilderProps> = {
  /**
   * Deliver access logs through standard logging (v2) to an auto-created
   * bucket with ACLs disabled, in W3C format
   * ({@link STANDARD_LOGGING_S3_OUTPUT_FORMAT}).
   * @see https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/standard-logging.html
   * @see https://docs.aws.amazon.com/AmazonS3/latest/userguide/about-object-ownership.html
   */
  accessLogs: { v2: {} },
};

/**
 * Secure, AWS-recommended defaults applied to CloudFront distributions
 * built with {@link createDistributionBuilder}. Each property can be individually
 * overridden via the builder's fluent API.
 *
 * The `defaultBehavior` defaults (viewer protocol policy, response headers
 * policy) are deep-merged with user-provided behavior options in `build()`,
 * then the resolved origin is injected. `minimumProtocolVersion` is applied
 * only when a custom `certificate` is set — a TLS floor needs a custom domain
 * and certificate. `accessLogs` is replaced in `us-east-1`; see
 * {@link effectiveDistributionDefaults}.
 */
export const DISTRIBUTION_DEFAULTS: Partial<DistributionBuilderProps> = {
  ...BASE_DEFAULTS,
  ...CUSTOM_CERTIFICATE_DEFAULTS,
};

/**
 * Returns the distribution defaults that apply given whether a custom
 * certificate is set ({@link CUSTOM_CERTIFICATE_DEFAULTS}) and whether the
 * stack can hold a standard logging (v2) delivery
 * ({@link US_EAST_1_DEFAULTS}).
 *
 * @param inDeliveryRegion - The stack's region is a concrete `us-east-1`, the
 *   one region CloudWatch Logs accepts a CloudFront delivery source in. An
 *   env-agnostic stack's region is unknown at synth, and the default is never
 *   taken from `CDK_DEFAULT_REGION`, so such a stack keeps legacy logging and
 *   synthesises the same template whoever runs it.
 */
export function effectiveDistributionDefaults(
  hasCertificate: boolean,
  inDeliveryRegion: boolean,
): Partial<DistributionBuilderProps> {
  return {
    ...(hasCertificate ? DISTRIBUTION_DEFAULTS : BASE_DEFAULTS),
    ...(inDeliveryRegion ? US_EAST_1_DEFAULTS : {}),
  };
}

/**
 * Defaults applied to every inline CloudFront Function declared on a cache
 * behavior. User-provided properties take precedence.
 */
export const INLINE_FUNCTION_DEFAULTS: Partial<InlineFunctionDefinition> = {
  /**
   * Use the `cloudfront-js-2.0` runtime by default. It is a superset of
   * `cloudfront-js-1.0` (async/await, `crypto.subtle`, KeyValueStore support).
   * @see https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/functions-javascript-runtime-20.html
   */
  runtime: FunctionRuntime.JS_2_0,
};

/**
 * The `outputFormat` standard logging (v2) writes to an S3 destination when
 * none is set: W3C extended log format, the closest match to the files legacy
 * logging writes, so tools that read legacy logs need the fewest changes.
 * @see https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/standard-logging.html#supported-log-file-format
 */
export const STANDARD_LOGGING_S3_OUTPUT_FORMAT: StandardLoggingOutputFormat = "w3c";

/**
 * The security headers of CloudFront's managed `SecurityHeadersPolicy`
 * (`ResponseHeadersPolicy.SECURITY_HEADERS`), as data. A managed policy is
 * only an id: it can be attached, but not extended. A custom
 * `ResponseHeadersPolicy` that should keep these headers sets
 * `securityHeadersBehavior: SECURITY_HEADERS_BEHAVIOR` instead of restating
 * them, and the distribution builder's `responseHeaders` starts from them.
 *
 * This is a copy of the managed policy, so it does not follow AWS if the
 * managed policy changes; a scheduled CI job compares the two. A behavior
 * left on the default still attaches the managed policy itself.
 *
 * | Header                      | Value                             | Override origin |
 * | --------------------------- | --------------------------------- | --------------- |
 * | `Referrer-Policy`           | `strict-origin-when-cross-origin` | No              |
 * | `Strict-Transport-Security` | `max-age=31536000`                | No              |
 * | `X-Content-Type-Options`    | `nosniff`                         | Yes             |
 * | `X-Frame-Options`           | `SAMEORIGIN`                      | No              |
 * | `X-XSS-Protection`          | `1; mode=block`                   | No              |
 *
 * @see https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-response-headers-policies.html#managed-response-headers-policies-security
 */
export const SECURITY_HEADERS_BEHAVIOR: ResponseSecurityHeadersBehavior = {
  contentTypeOptions: { override: true },
  frameOptions: { frameOption: HeadersFrameOption.SAMEORIGIN, override: false },
  referrerPolicy: {
    referrerPolicy: HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
    override: false,
  },
  strictTransportSecurity: { accessControlMaxAge: Duration.days(365), override: false },
  xssProtection: { protection: true, modeBlock: true, override: false },
};
