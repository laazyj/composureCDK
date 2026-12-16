import { describe, it, expect } from "vitest";
import { App, Duration, Stack } from "aws-cdk-lib";
import { Annotations, Match, Template } from "aws-cdk-lib/assertions";
import { Key } from "aws-cdk-lib/aws-kms";
import { Bucket } from "aws-cdk-lib/aws-s3";
import { HttpOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import {
  type AddBehaviorOptions,
  type BehaviorOptions,
  CachePolicy,
  type Distribution,
  type DistributionProps,
  type FunctionProps,
  PriceClass,
  ResponseHeadersPolicy,
  SecurityPolicyProtocol,
  ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { Metric } from "aws-cdk-lib/aws-cloudwatch";
import { Certificate } from "aws-cdk-lib/aws-certificatemanager";
import { buildFixture } from "@composurecdk/cdk-testing";
import { compose, ref } from "@composurecdk/core";
import { assertCopyPreservesState } from "@composurecdk/core/testing";
import { type BucketBuilderResult } from "@composurecdk/s3";
import {
  type AdditionalBehaviorConfig,
  createDistributionBuilder,
  type DefaultBehaviorConfig,
  type DistributionBuilderProps,
  type InlineFunctionDefinition,
} from "../src/distribution-builder.js";
import {
  createResponseHeadersPolicyBuilder,
  type IResponseHeadersPolicyBuilder,
  type ResponseHeadersPolicyBuilderResult,
} from "../src/response-headers-policy-builder.js";

const buildAndSynth = buildFixture(createDistributionBuilder, "TestDistribution");

const CERT_ARN = "arn:aws:acm:us-east-1:123456789012:certificate/abc";

function withCertificate(stack: Stack) {
  return Certificate.fromCertificateArn(stack, "Cert", CERT_ARN);
}

function withBucketOrigin(stack: Stack) {
  const bucket = new Bucket(stack, "TestBucket");
  return new HttpOrigin(bucket.bucketRegionalDomainName);
}

describe("DistributionBuilder", () => {
  describe("props", () => {
    it("accept everything CDK's own DistributionProps accepts (type-level guard)", () => {
      // A re-declared prop must widen what CDK takes, never narrow it: pinning
      // `certificate` to `ICertificate` rejected a certificate CDK itself
      // takes, once CDK widened `DistributionProps.certificate` to
      // `ICertificateRef` in 2.235.0. Asserted over the whole interface, so a
      // prop re-declared later cannot reintroduce the narrowing. Structural
      // assignment ignores the props the builder replaces outright, so they
      // need no exemption here — and a prop that is merely widened must never
      // be given one.
      const _props: DistributionBuilderProps = undefined as unknown as DistributionProps;
    });

    it("accept every key-value store CDK's own FunctionProps accepts (type-level guard)", () => {
      const _keyValueStore: NonNullable<InlineFunctionDefinition["keyValueStore"]> =
        undefined as unknown as NonNullable<FunctionProps["keyValueStore"]>;
    });

    it("accept every response headers policy CDK's own behavior options accept (type-level guard)", () => {
      const _default: NonNullable<DefaultBehaviorConfig["responseHeadersPolicy"]> =
        undefined as unknown as NonNullable<AddBehaviorOptions["responseHeadersPolicy"]>;
      const _additional: NonNullable<AdditionalBehaviorConfig["responseHeadersPolicy"]> =
        undefined as unknown as NonNullable<BehaviorOptions["responseHeadersPolicy"]>;
    });
  });

  describe("build", () => {
    it("returns a DistributionBuilderResult with a distribution property", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const bucket = new Bucket(stack, "TestBucket");
      const origin = new HttpOrigin(bucket.bucketRegionalDomainName);

      const builder = createDistributionBuilder().origin(origin).accessLogs(false);
      const result = builder.build(stack, "TestDistribution");

      expect(result).toBeDefined();
      expect(result.distribution).toBeDefined();
    });

    it("throws when no origin is provided", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const builder = createDistributionBuilder();

      expect(() => builder.build(stack, "TestDistribution")).toThrow(/requires an origin/);
    });
  });

  describe("synthesised output", () => {
    it("creates a CloudFront distribution", () => {
      const { template } = buildAndSynth((b, stack) => b.origin(withBucketOrigin(stack)));

      template.resourceCountIs("AWS::CloudFront::Distribution", 1);
    });

    it("creates a distribution with a comment", () => {
      const { template } = buildAndSynth((b, stack) =>
        b.origin(withBucketOrigin(stack)).comment("My website"),
      );

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          Comment: "My website",
        }),
      });
    });

    it("creates a distribution with custom error responses", () => {
      const { template } = buildAndSynth((b, stack) =>
        b.origin(withBucketOrigin(stack)).errorResponses([
          {
            httpStatus: 404,
            responsePagePath: "/index.html",
            responseHttpStatus: 200,
          },
        ]),
      );

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          CustomErrorResponses: [
            {
              ErrorCode: 404,
              ResponseCode: 200,
              ResponsePagePath: "/index.html",
            },
          ],
        }),
      });
    });

    it("allows the user to enable or disable the distribution", () => {
      const { template } = buildAndSynth((b, stack) =>
        b.origin(withBucketOrigin(stack)).enabled(false),
      );

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          Enabled: false,
        }),
      });
    });
  });

  describe("secure defaults", () => {
    it("uses PriceClass 100 by default", () => {
      const { template } = buildAndSynth((b, stack) => b.origin(withBucketOrigin(stack)));

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          PriceClass: "PriceClass_100",
        }),
      });
    });

    it("redirects HTTP to HTTPS by default", () => {
      const { template } = buildAndSynth((b, stack) => b.origin(withBucketOrigin(stack)));

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          DefaultCacheBehavior: Match.objectLike({
            ViewerProtocolPolicy: "redirect-to-https",
          }),
        }),
      });
    });

    it("sets index.html as default root object", () => {
      const { template } = buildAndSynth((b, stack) => b.origin(withBucketOrigin(stack)));

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          DefaultRootObject: "index.html",
        }),
      });
    });

    it("uses HTTP/2 and HTTP/3 by default", () => {
      const { template } = buildAndSynth((b, stack) => b.origin(withBucketOrigin(stack)));

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          HttpVersion: "http2and3",
        }),
      });
    });

    it("requires TLS 1.2 minimum protocol version by default", () => {
      const { template } = buildAndSynth((b, stack) => {
        const cert = withCertificate(stack);
        b.origin(withBucketOrigin(stack)).certificate(cert).domainNames(["example.com"]);
      });

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          ViewerCertificate: Match.objectLike({
            MinimumProtocolVersion: "TLSv1.2_2021",
          }),
        }),
      });
    });

    it("does not set a minimum protocol version without a certificate", () => {
      // #724: CDK ignores the setting without a certificate, and warns.
      const { stack } = buildAndSynth((b, stack) => b.origin(withBucketOrigin(stack)));

      Annotations.fromStack(stack).hasNoWarning(
        "*",
        Match.stringLikeRegexp("minimumProtocolVersion"),
      );
    });

    it("lets the user's minimum protocol version override the TLS default", () => {
      const { template } = buildAndSynth((b, stack) => {
        const cert = withCertificate(stack);
        b.origin(withBucketOrigin(stack))
          .certificate(cert)
          .domainNames(["example.com"])
          .minimumProtocolVersion(SecurityPolicyProtocol.TLS_V1_2_2019);
      });

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          ViewerCertificate: Match.objectLike({
            MinimumProtocolVersion: "TLSv1.2_2019",
          }),
        }),
      });
    });

    it("applies security response headers policy by default", () => {
      const { template } = buildAndSynth((b, stack) => b.origin(withBucketOrigin(stack)));

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          DefaultCacheBehavior: Match.objectLike({
            ResponseHeadersPolicyId: "67f7725c-6f97-4210-82d7-5512b31e9d03",
          }),
        }),
      });
    });

    it("enables access logging by default", () => {
      const { template } = buildAndSynth((b, stack) => b.origin(withBucketOrigin(stack)));

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          Logging: Match.objectLike({
            Bucket: Match.anyValue(),
          }),
        }),
      });
    });

    it("creates a logging bucket with secure defaults", () => {
      const { template } = buildAndSynth((b, stack) => b.origin(withBucketOrigin(stack)));

      // The auto-created logging bucket should have secure defaults from BucketBuilder
      template.hasResourceProperties("AWS::S3::Bucket", {
        PublicAccessBlockConfiguration: {
          BlockPublicAcls: true,
          BlockPublicPolicy: true,
          IgnorePublicAcls: true,
          RestrictPublicBuckets: true,
        },
        BucketEncryption: Match.objectLike({
          ServerSideEncryptionConfiguration: Match.anyValue(),
        }),
      });
    });

    it("expires access log objects after 2 years on the auto-created logging bucket", () => {
      const { template } = buildAndSynth((b, stack) => b.origin(withBucketOrigin(stack)));

      template.hasResourceProperties("AWS::S3::Bucket", {
        LifecycleConfiguration: {
          Rules: Match.arrayWith([
            Match.objectLike({
              Status: "Enabled",
              ExpirationInDays: 731,
            }),
          ]),
        },
      });
      template.hasResourceProperties("AWS::S3::Bucket", {
        LifecycleConfiguration: {
          Rules: Match.arrayWith([
            Match.objectLike({
              Status: "Enabled",
              AbortIncompleteMultipartUpload: { DaysAfterInitiation: 7 },
            }),
          ]),
        },
      });
    });

    it("returns the access logs bucket in the build result", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const bucket = new Bucket(stack, "TestBucket");
      const origin = new HttpOrigin(bucket.bucketRegionalDomainName);

      const result = createDistributionBuilder().origin(origin).build(stack, "TestDistribution");

      expect(result.accessLogsBucket).toBeDefined();
    });

    it("skips access logging when disabled", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const bucket = new Bucket(stack, "TestBucket");
      const origin = new HttpOrigin(bucket.bucketRegionalDomainName);

      const result = createDistributionBuilder()
        .origin(origin)
        .accessLogs(false)
        .build(stack, "TestDistribution");

      expect(result.accessLogsBucket).toBeUndefined();
    });

    it("skips auto-created logging bucket when destination is provided", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const bucket = new Bucket(stack, "TestBucket");
      const logBucket = new Bucket(stack, "LogBucket");
      const origin = new HttpOrigin(bucket.bucketRegionalDomainName);

      const result = createDistributionBuilder()
        .origin(origin)
        .accessLogs({ destination: logBucket })
        .build(stack, "TestDistribution");

      expect(result.accessLogsBucket).toBeUndefined();
    });

    it("uses the default 'logs/' prefix on the log bucket", () => {
      const { template } = buildAndSynth((b, stack) => b.origin(withBucketOrigin(stack)));

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          Logging: Match.objectLike({ Prefix: "logs/" }),
        }),
      });
    });

    it("applies a custom prefix on the auto-created log bucket", () => {
      const { template } = buildAndSynth((b, stack) =>
        b.origin(withBucketOrigin(stack)).accessLogs({ prefix: "cdn/" }),
      );

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          Logging: Match.objectLike({ Prefix: "cdn/" }),
        }),
      });
    });

    it("applies a custom prefix on a user-provided destination", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const bucket = new Bucket(stack, "TestBucket");
      const logBucket = new Bucket(stack, "LogBucket");
      const origin = new HttpOrigin(bucket.bucketRegionalDomainName);

      createDistributionBuilder()
        .origin(origin)
        .accessLogs({ destination: logBucket, prefix: "cdn/" })
        .build(stack, "TestDistribution");

      const template = Template.fromStack(stack);
      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          Logging: Match.objectLike({ Prefix: "cdn/" }),
        }),
      });
    });

    it("forwards includeCookies to logIncludesCookies", () => {
      const { template } = buildAndSynth((b, stack) =>
        b.origin(withBucketOrigin(stack)).accessLogs({ includeCookies: true }),
      );

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          Logging: Match.objectLike({ IncludeCookies: true }),
        }),
      });
    });

    it("applies a configure callback to the auto-created log bucket", () => {
      const { template } = buildAndSynth((b, stack) =>
        b
          .origin(withBucketOrigin(stack))
          .accessLogs({ configure: (lb) => lb.bucketName("my-cdn-logs") }),
      );

      template.hasResourceProperties("AWS::S3::Bucket", {
        BucketName: "my-cdn-logs",
      });
    });

    it("configure callback can reach a sibling component through a ref", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const key = new Key(stack, "LogsKey");

      createDistributionBuilder()
        .origin(withBucketOrigin(stack))
        .accessLogs({
          configure: (lb) =>
            lb.bucketName("my-cdn-logs").encryptionKey(ref<{ key: Key }>("logsKey").get("key")),
        })
        .build(stack, "TestDistribution", { logsKey: { key } });

      Template.fromStack(stack).hasResourceProperties("AWS::S3::Bucket", {
        BucketName: "my-cdn-logs",
        BucketEncryption: {
          ServerSideEncryptionConfiguration: [
            {
              ServerSideEncryptionByDefault: {
                SSEAlgorithm: "aws:kms",
                KMSMasterKeyID: { "Fn::GetAtt": [Match.stringLikeRegexp("LogsKey"), "Arn"] },
              },
            },
          ],
        },
      });
    });

    it("throws when destination and configure are combined", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const bucket = new Bucket(stack, "TestBucket");
      const logBucket = new Bucket(stack, "LogBucket");
      const origin = new HttpOrigin(bucket.bucketRegionalDomainName);

      expect(() =>
        createDistributionBuilder()
          .origin(origin)
          .accessLogs({ destination: logBucket, configure: (lb) => lb })
          .build(stack, "TestDistribution"),
      ).toThrow(/configure.*cannot be combined with.*destination/);
    });

    it("allows the user to override price class", () => {
      const { template } = buildAndSynth((b, stack) =>
        b.origin(withBucketOrigin(stack)).priceClass(PriceClass.PRICE_CLASS_ALL),
      );

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          PriceClass: "PriceClass_All",
        }),
      });
    });
  });

  describe("defaultBehavior override", () => {
    it("preserves user-provided behavior options alongside secure defaults", () => {
      const { template } = buildAndSynth((b, stack) =>
        b.origin(withBucketOrigin(stack)).defaultBehavior({
          cachePolicy: CachePolicy.CACHING_OPTIMIZED,
          compress: true,
        }),
      );

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          DefaultCacheBehavior: Match.objectLike({
            // User-provided
            Compress: true,
            // Secure default still applied
            ViewerProtocolPolicy: "redirect-to-https",
          }),
        }),
      });
    });

    it("allows overriding viewer protocol policy", () => {
      const { template } = buildAndSynth((b, stack) =>
        b.origin(withBucketOrigin(stack)).defaultBehavior({
          viewerProtocolPolicy: ViewerProtocolPolicy.ALLOW_ALL,
        }),
      );

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          DefaultCacheBehavior: Match.objectLike({
            ViewerProtocolPolicy: "allow-all",
          }),
        }),
      });
    });
  });

  describe("ref support", () => {
    it("resolves origin from context when using a Ref", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const bucket = new Bucket(stack, "TestBucket");

      const builder = createDistributionBuilder()
        .origin(
          ref<BucketBuilderResult>("site").map(
            (r) => new HttpOrigin(r.bucket.bucketRegionalDomainName),
          ),
        )
        .accessLogs(false);

      const result = builder.build(stack, "TestDistribution", {
        site: { bucket },
      });

      expect(result.distribution).toBeDefined();
      const template = Template.fromStack(stack);
      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          Origins: Match.arrayWith([
            Match.objectLike({
              CustomOriginConfig: Match.anyValue(),
            }),
          ]),
        }),
      });
    });

    it("resolves certificate from context when using a Ref", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const cert = withCertificate(stack);

      const builder = createDistributionBuilder()
        .origin(withBucketOrigin(stack))
        .certificate(ref<{ certificate: typeof cert }>("tls").map((r) => r.certificate))
        .domainNames(["example.com"])
        .accessLogs(false);

      const result = builder.build(stack, "TestDistribution", {
        tls: { certificate: cert },
      });

      expect(result.distribution).toBeDefined();
      const template = Template.fromStack(stack);
      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          Aliases: ["example.com"],
          ViewerCertificate: Match.objectLike({
            AcmCertificateArn: CERT_ARN,
          }),
        }),
      });
    });

    it("accepts a concrete certificate without a Ref", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const cert = withCertificate(stack);

      const builder = createDistributionBuilder()
        .origin(withBucketOrigin(stack))
        .certificate(cert)
        .domainNames(["example.com"])
        .accessLogs(false);

      const result = builder.build(stack, "TestDistribution");

      expect(result.distribution).toBeDefined();
      const template = Template.fromStack(stack);
      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          ViewerCertificate: Match.objectLike({
            AcmCertificateArn: CERT_ARN,
          }),
        }),
      });
    });
  });

  describe("web ACL", () => {
    const WEB_ACL_ARN = "arn:aws:wafv2:us-east-1:123456789012:global/webacl/edge/abc";

    it("resolves webAclId from context when using a Ref", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");

      createDistributionBuilder()
        .origin(withBucketOrigin(stack))
        .webAclId(ref<{ arn: string }>("waf").map((r) => r.arn))
        .accessLogs(false)
        .build(stack, "TestDistribution", { waf: { arn: WEB_ACL_ARN } });

      Template.fromStack(stack).hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({ WebACLId: WEB_ACL_ARN }),
      });
    });

    it("accepts a concrete web ACL ARN", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");

      createDistributionBuilder()
        .origin(withBucketOrigin(stack))
        .webAclId(WEB_ACL_ARN)
        .accessLogs(false)
        .build(stack, "TestDistribution");

      Template.fromStack(stack).hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({ WebACLId: WEB_ACL_ARN }),
      });
    });
  });

  describe("access logging", () => {
    it("creates distribution dependency on access logs bucket for proper deletion order", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const bucket = new Bucket(stack, "TestBucket");
      const origin = new HttpOrigin(bucket.bucketRegionalDomainName);

      const builder = createDistributionBuilder().origin(origin);
      builder.build(stack, "TestDistribution");

      const template = Template.fromStack(stack);
      const resources = template.toJSON().Resources as Record<
        string,
        { Type: string; DependsOn?: string[] }
      >;
      const distribution = Object.entries(resources).find(
        ([, r]) => r.Type === "AWS::CloudFront::Distribution",
      );
      const accessLogsBucket = Object.entries(resources).find(
        ([id, r]) => id.includes("AccessLogs") && r.Type === "AWS::S3::Bucket",
      );

      expect(distribution).toBeDefined();
      expect(accessLogsBucket).toBeDefined();

      if (!distribution || !accessLogsBucket) return;

      const [, distResource] = distribution;
      const [bucketId] = accessLogsBucket;

      expect(distResource.DependsOn).toBeDefined();
      expect(distResource.DependsOn).toContain(bucketId);
    });

    it("does not create dependency when access logging is disabled", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const bucket = new Bucket(stack, "TestBucket");
      const origin = new HttpOrigin(bucket.bucketRegionalDomainName);

      const builder = createDistributionBuilder().origin(origin).accessLogs(false);
      builder.build(stack, "TestDistribution");

      const template = Template.fromStack(stack);
      const resources = template.toJSON().Resources as Record<
        string,
        { Type: string; DependsOn?: string[] }
      >;
      const distribution = Object.entries(resources).find(
        ([, r]) => r.Type === "AWS::CloudFront::Distribution",
      );

      expect(distribution).toBeDefined();
      if (!distribution) return;

      const [, distResource] = distribution;
      expect(distResource.DependsOn).toBeUndefined();
    });
  });

  describe("responseHeaders", () => {
    const MANAGED_ID = ResponseHeadersPolicy.SECURITY_HEADERS.responseHeadersPolicyId;
    const CORS_ID = ResponseHeadersPolicy.CORS_ALLOW_ALL_ORIGINS.responseHeadersPolicyId;
    const REVALIDATE = "public, max-age=0, must-revalidate";
    const pathOrigin = new HttpOrigin("api.example.com");
    const revalidate = (b: IResponseHeadersPolicyBuilder) =>
      b.customHeader("Cache-Control", REVALIDATE);

    /** The `ResponseHeadersPolicyId` of the default behavior, then of each path behavior. */
    function policyIds(template: Template): unknown[] {
      const [dist] = Object.values(template.findResources("AWS::CloudFront::Distribution")) as [
        {
          Properties: {
            DistributionConfig: {
              DefaultCacheBehavior: { ResponseHeadersPolicyId: unknown };
              CacheBehaviors?: { ResponseHeadersPolicyId: unknown }[];
            };
          };
        },
      ];
      const config = dist.Properties.DistributionConfig;
      return [
        config.DefaultCacheBehavior.ResponseHeadersPolicyId,
        ...(config.CacheBehaviors ?? []).map((cb) => cb.ResponseHeadersPolicyId),
      ];
    }

    /** A `Ref` to the template's one custom response headers policy. */
    function customPolicyRef(template: Template): { Ref: string | undefined } {
      return {
        Ref: Object.keys(template.findResources("AWS::CloudFront::ResponseHeadersPolicy"))[0],
      };
    }

    it("leaves every behavior on the managed policy, and builds none, when unset", () => {
      // Custom policies count against a per-account quota; the default must not spend it.
      const { template, result } = buildAndSynth((b, stack) =>
        b.origin(withBucketOrigin(stack)).behavior("/api/*", { origin: pathOrigin }),
      );

      template.resourceCountIs("AWS::CloudFront::ResponseHeadersPolicy", 0);
      expect(policyIds(template)).toStrictEqual([MANAGED_ID, MANAGED_ID]);
      expect(MANAGED_ID).toBe("67f7725c-6f97-4210-82d7-5512b31e9d03");
      expect(result.responseHeadersPolicy).toBeUndefined();
    });

    it("builds one policy that extends the managed headers, on every behavior", () => {
      const { template, result } = buildAndSynth((b, stack) =>
        b
          .origin(withBucketOrigin(stack))
          .responseHeaders(revalidate)
          .behavior("/api/*", { origin: pathOrigin })
          .behavior("/img/*", { origin: pathOrigin }),
      );

      template.resourceCountIs("AWS::CloudFront::ResponseHeadersPolicy", 1);
      template.hasResourceProperties("AWS::CloudFront::ResponseHeadersPolicy", {
        ResponseHeadersPolicyConfig: {
          CustomHeadersConfig: {
            Items: [{ Header: "Cache-Control", Value: REVALIDATE, Override: false }],
          },
          SecurityHeadersConfig: {
            ContentTypeOptions: { Override: true },
            FrameOptions: { FrameOption: "SAMEORIGIN", Override: false },
            ReferrerPolicy: { ReferrerPolicy: "strict-origin-when-cross-origin", Override: false },
            StrictTransportSecurity: { AccessControlMaxAgeSec: 31536000, Override: false },
            XSSProtection: { Protection: true, ModeBlock: true, Override: false },
          },
        },
      });
      const ref = customPolicyRef(template);
      expect(ref.Ref).toBeDefined();
      expect(policyIds(template)).toStrictEqual([ref, ref, ref]);
      expect(result.responseHeadersPolicy?.node.id).toBe("TestDistributionResponseHeaders");
    });

    it("keeps the other behavior defaults alongside the custom policy", () => {
      const { template } = buildAndSynth((b, stack) =>
        b
          .origin(withBucketOrigin(stack))
          .responseHeaders(revalidate)
          .behavior("/api/*", { origin: pathOrigin }),
      );

      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({
          DefaultCacheBehavior: Match.objectLike({
            ViewerProtocolPolicy: "redirect-to-https",
          }),
          CacheBehaviors: [
            Match.objectLike({
              ViewerProtocolPolicy: "redirect-to-https",
            }),
          ],
        }),
      });
    });

    it("yields to the default behavior's own policy", () => {
      const { template, result } = buildAndSynth((b, stack) =>
        b
          .origin(withBucketOrigin(stack))
          .responseHeaders(revalidate)
          .defaultBehavior({ responseHeadersPolicy: ResponseHeadersPolicy.CORS_ALLOW_ALL_ORIGINS })
          .behavior("/api/*", { origin: pathOrigin }),
      );

      template.resourceCountIs("AWS::CloudFront::ResponseHeadersPolicy", 1);
      const [defaultId, pathId] = policyIds(template);
      expect(defaultId).toBe(CORS_ID);
      expect(pathId).toStrictEqual(customPolicyRef(template));
      expect(result.responseHeadersPolicy).toBeDefined();
    });

    it("yields to a path behavior's own policy", () => {
      const { template } = buildAndSynth((b, stack) =>
        b.origin(withBucketOrigin(stack)).responseHeaders(revalidate).behavior("/api/*", {
          origin: pathOrigin,
          responseHeadersPolicy: ResponseHeadersPolicy.CORS_ALLOW_ALL_ORIGINS,
        }),
      );

      template.resourceCountIs("AWS::CloudFront::ResponseHeadersPolicy", 1);
      const [defaultId, pathId] = policyIds(template);
      expect(defaultId).toStrictEqual(customPolicyRef(template));
      expect(pathId).toBe(CORS_ID);
    });

    it("builds nothing when every behavior sets its own policy", () => {
      const { template, result } = buildAndSynth((b, stack) =>
        b
          .origin(withBucketOrigin(stack))
          .responseHeaders(revalidate)
          .defaultBehavior({ responseHeadersPolicy: ResponseHeadersPolicy.CORS_ALLOW_ALL_ORIGINS })
          .behavior("/api/*", {
            origin: pathOrigin,
            responseHeadersPolicy: ResponseHeadersPolicy.SECURITY_HEADERS,
          }),
      );

      template.resourceCountIs("AWS::CloudFront::ResponseHeadersPolicy", 0);
      expect(policyIds(template)).toStrictEqual([CORS_ID, MANAGED_ID]);
      expect(result.responseHeadersPolicy).toBeUndefined();
    });

    it("builds nothing when the only behavior opts out with an explicit undefined", () => {
      const { template, result } = buildAndSynth((b, stack) =>
        b
          .origin(withBucketOrigin(stack))
          .responseHeaders(revalidate)
          .defaultBehavior({ responseHeadersPolicy: undefined }),
      );

      template.resourceCountIs("AWS::CloudFront::ResponseHeadersPolicy", 0);
      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: {
          DefaultCacheBehavior: { ResponseHeadersPolicyId: Match.absent() },
        },
      });
      expect(result.responseHeadersPolicy).toBeUndefined();
    });

    it("keeps an explicit undefined policy, which leaves the behavior without one", () => {
      const { template } = buildAndSynth((b, stack) =>
        b
          .origin(withBucketOrigin(stack))
          .defaultBehavior({ responseHeadersPolicy: undefined })
          .behavior("/api/*", { origin: pathOrigin, responseHeadersPolicy: undefined }),
      );

      expect(policyIds(template)).toStrictEqual([undefined, undefined]);
    });

    describe("a behavior's policy by ref", () => {
      const sharedHeaders = ref(
        "headers",
        (r: ResponseHeadersPolicyBuilderResult) => r.responseHeadersPolicy,
      );

      function newStack(): Stack {
        return new Stack(new App(), "TestStack");
      }

      function site(origin: HttpOrigin) {
        return createDistributionBuilder()
          .origin(origin)
          .accessLogs(false)
          .defaultBehavior({ responseHeadersPolicy: sharedHeaders });
      }

      it("resolves a ref to a composed response headers policy", () => {
        const stack = newStack();
        compose(
          {
            headers: createResponseHeadersPolicyBuilder().customHeader("Cache-Control", REVALIDATE),
            site: site(new HttpOrigin("a.example.com")),
          },
          { headers: [], site: ["headers"] },
        ).build(stack, "Sites");

        const template = Template.fromStack(stack);
        template.resourceCountIs("AWS::CloudFront::ResponseHeadersPolicy", 1);
        template.hasResourceProperties("AWS::CloudFront::ResponseHeadersPolicy", {
          ResponseHeadersPolicyConfig: Match.objectLike({
            CustomHeadersConfig: {
              Items: [{ Header: "Cache-Control", Value: REVALIDATE, Override: false }],
            },
          }),
        });
        expect(policyIds(template)).toStrictEqual([customPolicyRef(template)]);
      });

      it("shares one policy between two distributions", () => {
        const stack = newStack();
        compose(
          {
            headers: createResponseHeadersPolicyBuilder().customHeader("Cache-Control", REVALIDATE),
            siteA: site(new HttpOrigin("a.example.com")),
            siteB: site(new HttpOrigin("b.example.com")),
          },
          { headers: [], siteA: ["headers"], siteB: ["headers"] },
        ).build(stack, "Sites");

        const template = Template.fromStack(stack);
        template.resourceCountIs("AWS::CloudFront::Distribution", 2);
        template.resourceCountIs("AWS::CloudFront::ResponseHeadersPolicy", 1);
        template.allResourcesProperties("AWS::CloudFront::Distribution", {
          DistributionConfig: Match.objectLike({
            DefaultCacheBehavior: Match.objectLike({
              ResponseHeadersPolicyId: customPolicyRef(template),
            }),
          }),
        });
      });

      it("resolves a ref on a path behavior", () => {
        const stack = newStack();
        createDistributionBuilder()
          .origin(withBucketOrigin(stack))
          .accessLogs(false)
          .behavior("/api/*", { origin: pathOrigin, responseHeadersPolicy: sharedHeaders })
          .build(stack, "TestDistribution", {
            headers: {
              responseHeadersPolicy: ResponseHeadersPolicy.CORS_ALLOW_ALL_ORIGINS,
            },
          });

        expect(policyIds(Template.fromStack(stack))).toStrictEqual([MANAGED_ID, CORS_ID]);
      });

      it("counts as the behavior's own policy, so responseHeaders builds nothing", () => {
        const stack = newStack();
        const result = createDistributionBuilder()
          .origin(withBucketOrigin(stack))
          .accessLogs(false)
          .responseHeaders(revalidate)
          .defaultBehavior({ responseHeadersPolicy: sharedHeaders })
          .build(stack, "TestDistribution", {
            headers: {
              responseHeadersPolicy: ResponseHeadersPolicy.CORS_ALLOW_ALL_ORIGINS,
            },
          });

        const template = Template.fromStack(stack);
        template.resourceCountIs("AWS::CloudFront::ResponseHeadersPolicy", 0);
        expect(policyIds(template)).toStrictEqual([CORS_ID]);
        expect(result.responseHeadersPolicy).toBeUndefined();
      });
    });
  });

  describe("[COPY_STATE]", () => {
    it("preserves #origin, #additionalBehaviors, and #customAlarms across .copy()", () => {
      const requestMetric = (dist: Distribution): Metric =>
        new Metric({
          namespace: "AWS/CloudFront",
          metricName: "Requests",
          dimensionsMap: { DistributionId: dist.distributionId, Region: "Global" },
          statistic: "Sum",
          period: Duration.minutes(5),
        });

      assertCopyPreservesState({
        factory: () =>
          createDistributionBuilder()
            .origin(new HttpOrigin("origin.example.com"))
            .accessLogs(false)
            .recommendedAlarms(false),
        configure: (b) => {
          b.behavior("/api/*", {
            origin: new HttpOrigin("api.example.com"),
          }).addAlarm("firstCustom", (a) =>
            a.metric(requestMetric).threshold(1000).greaterThanOrEqual(),
          );
        },
        mutate: (b) => {
          b.behavior("/cdn/*", {
            origin: new HttpOrigin("cdn.example.com"),
          }).addAlarm("secondCustom", (a) =>
            a.metric(requestMetric).threshold(2000).greaterThanOrEqual(),
          );
        },
        build: (b) => b.build(new Stack(new App(), "S"), "Distribution"),
        inspect: (r) => {
          const stack = Stack.of(r.distribution);
          const template = Template.fromStack(stack);
          const dists = Object.values(template.findResources("AWS::CloudFront::Distribution")) as {
            Properties: { DistributionConfig: { CacheBehaviors?: { PathPattern: string }[] } };
          }[];
          const patterns = (dists[0]?.Properties.DistributionConfig.CacheBehaviors ?? [])
            .map((cb) => cb.PathPattern)
            .sort();
          return { patterns, alarms: Object.keys(r.alarms).sort() };
        },
      });
    });
  });
});
