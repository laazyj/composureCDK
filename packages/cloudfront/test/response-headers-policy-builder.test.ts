import { describe, expect, it } from "vitest";
import { Annotations as CdkAnnotations, App, Duration, Stack } from "aws-cdk-lib";
import { Annotations, Match, Template } from "aws-cdk-lib/assertions";
import { HeadersFrameOption } from "aws-cdk-lib/aws-cloudfront";
import { assertUntaggable, buildFixture, newStack } from "@composurecdk/cdk-testing";
import { assertCopyPreservesState } from "@composurecdk/core/testing";
import { SECURITY_HEADERS_BEHAVIOR } from "../src/defaults.js";
import {
  createResponseHeadersPolicyBuilder,
  RESPONSE_HEADERS_QUOTA_WARNING_ID,
} from "../src/response-headers-policy-builder.js";

const buildAndSynth = buildFixture(createResponseHeadersPolicyBuilder, "Headers");

const REVALIDATE = "public, max-age=0, must-revalidate";

/**
 * The managed `SecurityHeadersPolicy`, as CloudFormation renders it. Written
 * out rather than derived from SECURITY_HEADERS_BEHAVIOR, so a wrong value in
 * the constant fails here. Checked against the AWS page: note
 * `X-Content-Type-Options` overrides the origin, and the others do not.
 * https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-response-headers-policies.html#managed-response-headers-policies-security
 */
const MANAGED_SECURITY_HEADERS = {
  ContentTypeOptions: { Override: true },
  FrameOptions: { FrameOption: "SAMEORIGIN", Override: false },
  ReferrerPolicy: { ReferrerPolicy: "strict-origin-when-cross-origin", Override: false },
  StrictTransportSecurity: { AccessControlMaxAgeSec: 31536000, Override: false },
  XSSProtection: { Protection: true, ModeBlock: true, Override: false },
};

function policyConfig(template: Template): Record<string, unknown> {
  const [policy] = Object.values(template.findResources("AWS::CloudFront::ResponseHeadersPolicy"));
  return (policy as { Properties: { ResponseHeadersPolicyConfig: Record<string, unknown> } })
    .Properties.ResponseHeadersPolicyConfig;
}

describe("ResponseHeadersPolicyBuilder", () => {
  describe("security headers", () => {
    it("start from exactly the managed SecurityHeadersPolicy's headers", () => {
      const { template } = buildAndSynth();

      template.resourceCountIs("AWS::CloudFront::ResponseHeadersPolicy", 1);
      const config = policyConfig(template);
      expect(config.SecurityHeadersConfig).toStrictEqual(MANAGED_SECURITY_HEADERS);
      expect(config.CustomHeadersConfig).toBeUndefined();
    });

    it("merge header by header: replace one, drop one, add one, keep the rest", () => {
      const { template } = buildAndSynth((b) =>
        b.securityHeadersBehavior({
          strictTransportSecurity: {
            accessControlMaxAge: Duration.days(730),
            includeSubdomains: true,
            preload: true,
            override: true,
          },
          xssProtection: false,
          contentSecurityPolicy: { contentSecurityPolicy: "default-src 'self'", override: true },
        }),
      );

      expect(policyConfig(template).SecurityHeadersConfig).toStrictEqual({
        ContentSecurityPolicy: { ContentSecurityPolicy: "default-src 'self'", Override: true },
        ContentTypeOptions: MANAGED_SECURITY_HEADERS.ContentTypeOptions,
        FrameOptions: MANAGED_SECURITY_HEADERS.FrameOptions,
        ReferrerPolicy: MANAGED_SECURITY_HEADERS.ReferrerPolicy,
        StrictTransportSecurity: {
          AccessControlMaxAgeSec: 63072000,
          IncludeSubdomains: true,
          Preload: true,
          Override: true,
        },
      });
    });

    it("replace a header whole, not field by field", () => {
      const { template } = buildAndSynth((b) =>
        b.securityHeadersBehavior({
          frameOptions: { frameOption: HeadersFrameOption.DENY, override: true },
        }),
      );

      expect(policyConfig(template).SecurityHeadersConfig).toMatchObject({
        FrameOptions: { FrameOption: "DENY", Override: true },
      });
    });

    it("keep a header's default when its override is undefined", () => {
      const { template } = buildAndSynth((b) =>
        b.securityHeadersBehavior({ xssProtection: undefined }),
      );

      expect(policyConfig(template).SecurityHeadersConfig).toStrictEqual(MANAGED_SECURITY_HEADERS);
    });

    it("leave SecurityHeadersConfig out when every header is dropped", () => {
      const { template } = buildAndSynth((b) =>
        b
          .securityHeadersBehavior({
            contentTypeOptions: false,
            frameOptions: false,
            referrerPolicy: false,
            strictTransportSecurity: false,
            xssProtection: false,
          })
          .customHeader("Cache-Control", REVALIDATE),
      );

      expect(policyConfig(template).SecurityHeadersConfig).toBeUndefined();
    });

    it("do not change SECURITY_HEADERS_BEHAVIOR", () => {
      const before = JSON.stringify(SECURITY_HEADERS_BEHAVIOR);
      buildAndSynth((b) =>
        b.securityHeadersBehavior({ xssProtection: false, frameOptions: false }),
      );

      expect(JSON.stringify(SECURITY_HEADERS_BEHAVIOR)).toBe(before);
    });
  });

  describe("custom headers", () => {
    it("are added in order, and do not override the origin's by default", () => {
      const { template } = buildAndSynth((b) =>
        b.customHeader("Cache-Control", REVALIDATE).customHeader("X-Robots-Tag", "noindex", true),
      );

      expect(policyConfig(template).CustomHeadersConfig).toStrictEqual({
        Items: [
          { Header: "Cache-Control", Value: REVALIDATE, Override: false },
          { Header: "X-Robots-Tag", Value: "noindex", Override: true },
        ],
      });
    });

    it("warn above CloudFront's default quota of ten per policy", () => {
      const { stack } = buildAndSynth((b) => {
        for (let i = 0; i < 11; i++) b.customHeader(`X-Header-${String(i)}`, "1");
      });

      Annotations.fromStack(stack).hasWarning(
        "*",
        Match.stringLikeRegexp(`has 11 custom headers.*${RESPONSE_HEADERS_QUOTA_WARNING_ID}`),
      );
    });

    it("do not warn at the quota", () => {
      const { stack } = buildAndSynth((b) => {
        for (let i = 0; i < 10; i++) b.customHeader(`X-Header-${String(i)}`, "1");
      });

      Annotations.fromStack(stack).hasNoWarning("*", Match.anyValue());
    });

    it("do not warn above the quota once the warning is acknowledged", () => {
      const { stack } = buildAndSynth((b, stack) => {
        CdkAnnotations.of(stack).acknowledgeWarning(RESPONSE_HEADERS_QUOTA_WARNING_ID);
        for (let i = 0; i < 11; i++) b.customHeader(`X-Header-${String(i)}`, "1");
      });

      Annotations.fromStack(stack).hasNoWarning("*", Match.anyValue());
    });
  });

  it("passes the other ResponseHeadersPolicyProps through", () => {
    const { template } = buildAndSynth((b) =>
      b.responseHeadersPolicyName("site-headers").comment("Site headers"),
    );

    expect(policyConfig(template)).toMatchObject({ Name: "site-headers", Comment: "Site headers" });
  });

  describe("[COPY_STATE]", () => {
    it("preserves #customHeaders across .copy()", () => {
      assertCopyPreservesState({
        factory: () => createResponseHeadersPolicyBuilder(),
        configure: (b) => b.customHeader("Cache-Control", REVALIDATE),
        mutate: (b) => b.customHeader("X-Extra", "1"),
        build: (b) => {
          const stack = new Stack(new App(), "S");
          b.build(stack, "Headers");
          return Template.fromStack(stack);
        },
        inspect: (template) => policyConfig(template).CustomHeadersConfig,
      });
    });
  });
});

describe("tagging", () => {
  it("creates nothing aws-cdk-lib can tag", () => {
    assertUntaggable(createResponseHeadersPolicyBuilder().build(newStack(), "Headers"));
  });
});
