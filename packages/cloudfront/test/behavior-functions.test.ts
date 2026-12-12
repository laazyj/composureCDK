import { describe, it, expect } from "vitest";
import { App, Stack, Tags } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { Bucket } from "aws-cdk-lib/aws-s3";
import { HttpOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import {
  CachePolicy,
  Function as CfFunction,
  FunctionCode,
  FunctionEventType,
  FunctionRuntime,
  KeyValueStore,
  ResponseHeadersPolicy,
  ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { buildFixture, newStack, tagsPerResource } from "@composurecdk/cdk-testing";
import { compose, ref } from "@composurecdk/core";
import { type BucketBuilderResult } from "@composurecdk/s3";
import { createDistributionBuilder } from "../src/distribution-builder.js";
import {
  createKeyValueStoreBuilder,
  type KeyValueStoreBuilderResult,
} from "../src/key-value-store-builder.js";

const buildAndSynth = buildFixture(createDistributionBuilder, "TestDistribution");

const INLINE_CODE = `
  async function handler(event) {
    return event.request;
  }
`;

function withBucketOrigin(stack: Stack) {
  const bucket = new Bucket(stack, "TestBucket");
  return new HttpOrigin(bucket.bucketRegionalDomainName);
}

describe("default behavior inline functions", () => {
  it("creates a CloudFront Function for an inline function on the default behavior", () => {
    const { template } = buildAndSynth((b, stack) => {
      b.origin(withBucketOrigin(stack))
        .accessLogs(false)
        .recommendedAlarms(false)
        .defaultBehavior({
          functions: [
            {
              eventType: FunctionEventType.VIEWER_REQUEST,
              code: FunctionCode.fromInline(INLINE_CODE),
            },
          ],
        });
    });

    template.resourceCountIs("AWS::CloudFront::Function", 1);
  });

  it("wires the function into the default behavior's FunctionAssociations", () => {
    const { template } = buildAndSynth((b, stack) => {
      b.origin(withBucketOrigin(stack))
        .accessLogs(false)
        .recommendedAlarms(false)
        .defaultBehavior({
          functions: [
            {
              eventType: FunctionEventType.VIEWER_REQUEST,
              code: FunctionCode.fromInline(INLINE_CODE),
            },
          ],
        });
    });

    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        DefaultCacheBehavior: Match.objectLike({
          FunctionAssociations: Match.arrayWith([
            Match.objectLike({
              EventType: "viewer-request",
              FunctionARN: Match.anyValue(),
            }),
          ]),
        }),
      }),
    });
  });

  it("returns the CfFunction in the build result under the behavior+event key", () => {
    const { result } = buildAndSynth((b, stack) => {
      b.origin(withBucketOrigin(stack))
        .accessLogs(false)
        .recommendedAlarms(false)
        .defaultBehavior({
          functions: [
            {
              eventType: FunctionEventType.VIEWER_REQUEST,
              code: FunctionCode.fromInline(INLINE_CODE),
            },
          ],
        });
    });

    expect(result.functions.defaultBehaviorViewerRequest).toBeDefined();
  });

  it("defaults the runtime to cloudfront-js-2.0", () => {
    const { template } = buildAndSynth((b, stack) => {
      b.origin(withBucketOrigin(stack))
        .accessLogs(false)
        .recommendedAlarms(false)
        .defaultBehavior({
          functions: [
            {
              eventType: FunctionEventType.VIEWER_REQUEST,
              code: FunctionCode.fromInline(INLINE_CODE),
            },
          ],
        });
    });

    template.hasResourceProperties("AWS::CloudFront::Function", {
      FunctionConfig: Match.objectLike({
        Runtime: "cloudfront-js-2.0",
      }),
    });
  });

  it("honours a user-provided runtime", () => {
    const { template } = buildAndSynth((b, stack) => {
      b.origin(withBucketOrigin(stack))
        .accessLogs(false)
        .recommendedAlarms(false)
        .defaultBehavior({
          functions: [
            {
              eventType: FunctionEventType.VIEWER_REQUEST,
              code: FunctionCode.fromInline(INLINE_CODE),
              runtime: FunctionRuntime.JS_1_0,
            },
          ],
        });
    });

    template.hasResourceProperties("AWS::CloudFront::Function", {
      FunctionConfig: Match.objectLike({
        Runtime: "cloudfront-js-1.0",
      }),
    });
  });

  it("applies a provided comment to the Function", () => {
    const { template } = buildAndSynth((b, stack) => {
      b.origin(withBucketOrigin(stack))
        .accessLogs(false)
        .recommendedAlarms(false)
        .defaultBehavior({
          functions: [
            {
              eventType: FunctionEventType.VIEWER_REQUEST,
              code: FunctionCode.fromInline(INLINE_CODE),
              comment: "URI rewrite",
            },
          ],
        });
    });

    template.hasResourceProperties("AWS::CloudFront::Function", {
      FunctionConfig: Match.objectLike({ Comment: "URI rewrite" }),
    });
  });

  it("associates a KeyValueStore with the Function", () => {
    const app = new App();
    const stack = new Stack(app, "TestStack");
    // No seed source: the test asserts only the store/function association, and
    // ImportSource.fromInline postdates this package's aws-cdk-lib floor.
    const kvs = new KeyValueStore(stack, "Kvs", {});

    createDistributionBuilder()
      .origin(withBucketOrigin(stack))
      .accessLogs(false)
      .recommendedAlarms(false)
      .defaultBehavior({
        functions: [
          {
            eventType: FunctionEventType.VIEWER_REQUEST,
            code: FunctionCode.fromInline(INLINE_CODE),
            keyValueStore: kvs,
          },
        ],
      })
      .build(stack, "TestDistribution");

    const template = Template.fromStack(stack);
    template.hasResourceProperties("AWS::CloudFront::Function", {
      FunctionConfig: Match.objectLike({
        KeyValueStoreAssociations: Match.arrayWith([
          Match.objectLike({ KeyValueStoreARN: Match.anyValue() }),
        ]),
      }),
    });
  });

  it("resolves a Ref to a composed KeyValueStore", () => {
    const stack = newStack();

    compose(
      {
        redirects: createKeyValueStoreBuilder(),
        cdn: createDistributionBuilder()
          .origin(new HttpOrigin("example.com"))
          .accessLogs(false)
          .recommendedAlarms(false)
          .behavior("/old/*", {
            origin: new HttpOrigin("example.com"),
            functions: [
              {
                eventType: FunctionEventType.VIEWER_REQUEST,
                code: FunctionCode.fromInline(INLINE_CODE),
                keyValueStore: ref("redirects", (r: KeyValueStoreBuilderResult) => r.keyValueStore),
              },
            ],
          }),
      },
      { redirects: [], cdn: ["redirects"] },
    ).build(stack, "Site");

    const template = Template.fromStack(stack);
    const [storeId] = Object.keys(template.findResources("AWS::CloudFront::KeyValueStore"));
    template.hasResourceProperties("AWS::CloudFront::Function", {
      FunctionConfig: Match.objectLike({
        KeyValueStoreAssociations: [{ KeyValueStoreARN: { "Fn::GetAtt": [storeId, "Arn"] } }],
      }),
    });
  });

  it("supports functions on both viewer-request and viewer-response", () => {
    const { template } = buildAndSynth((b, stack) => {
      b.origin(withBucketOrigin(stack))
        .accessLogs(false)
        .recommendedAlarms(false)
        .defaultBehavior({
          functions: [
            {
              eventType: FunctionEventType.VIEWER_REQUEST,
              code: FunctionCode.fromInline(INLINE_CODE),
            },
            {
              eventType: FunctionEventType.VIEWER_RESPONSE,
              code: FunctionCode.fromInline(INLINE_CODE),
            },
          ],
        });
    });

    template.resourceCountIs("AWS::CloudFront::Function", 2);
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        DefaultCacheBehavior: Match.objectLike({
          FunctionAssociations: Match.arrayWith([
            Match.objectLike({ EventType: "viewer-request" }),
            Match.objectLike({ EventType: "viewer-response" }),
          ]),
        }),
      }),
    });
  });

  it("throws when two functions share the same eventType on the default behavior", () => {
    expect(() =>
      buildAndSynth((b, stack) => {
        b.origin(withBucketOrigin(stack))
          .accessLogs(false)
          .recommendedAlarms(false)
          .defaultBehavior({
            functions: [
              {
                eventType: FunctionEventType.VIEWER_REQUEST,
                code: FunctionCode.fromInline(INLINE_CODE),
              },
              {
                eventType: FunctionEventType.VIEWER_REQUEST,
                code: FunctionCode.fromInline(INLINE_CODE),
              },
            ],
          });
      }),
    ).toThrow(/default behavior has multiple functions for eventType "viewer-request"/);
  });

  it("creates no function resources when functions is omitted or empty", () => {
    const { result, template } = buildAndSynth((b, stack) => {
      b.origin(withBucketOrigin(stack))
        .accessLogs(false)
        .recommendedAlarms(false)
        .defaultBehavior({ functions: [] });
    });

    template.resourceCountIs("AWS::CloudFront::Function", 0);
    expect(Object.keys(result.functions)).toHaveLength(0);
  });

  it("emits no FunctionAssociations on the default behavior when functions is omitted", () => {
    const { template } = buildAndSynth((b, stack) => {
      b.origin(withBucketOrigin(stack)).accessLogs(false).recommendedAlarms(false);
    });

    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        DefaultCacheBehavior: Match.objectLike({
          FunctionAssociations: Match.absent(),
        }),
      }),
    });
  });

  it("throws when keyValueStore is used with a non-JS_2_0 runtime", () => {
    expect(() =>
      buildAndSynth((b, stack) => {
        const kvs = new KeyValueStore(stack, "Kvs", {});
        b.origin(withBucketOrigin(stack))
          .accessLogs(false)
          .recommendedAlarms(false)
          .defaultBehavior({
            functions: [
              {
                eventType: FunctionEventType.VIEWER_REQUEST,
                code: FunctionCode.fromInline(INLINE_CODE),
                runtime: FunctionRuntime.JS_1_0,
                keyValueStore: kvs,
              },
            ],
          });
      }),
    ).toThrow(/keyValueStore, which requires FunctionRuntime.JS_2_0/);
  });
});

describe("additional path-pattern behaviors", () => {
  it("creates an additional cache behavior with its own origin", () => {
    const { template } = buildAndSynth((b, stack) => {
      b.origin(withBucketOrigin(stack))
        .accessLogs(false)
        .recommendedAlarms(false)
        .behavior("/api/*", {
          origin: new HttpOrigin("api.example.com"),
          cachePolicy: CachePolicy.CACHING_DISABLED,
        });
    });

    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        CacheBehaviors: Match.arrayWith([
          Match.objectLike({
            PathPattern: "/api/*",
            ViewerProtocolPolicy: "redirect-to-https",
            ResponseHeadersPolicyId: "67f7725c-6f97-4210-82d7-5512b31e9d03",
          }),
        ]),
      }),
    });
  });

  it("lets an additional behavior override the viewer protocol policy", () => {
    const { template } = buildAndSynth((b, stack) => {
      b.origin(withBucketOrigin(stack))
        .accessLogs(false)
        .recommendedAlarms(false)
        .behavior("/api/*", {
          origin: new HttpOrigin("api.example.com"),
          viewerProtocolPolicy: ViewerProtocolPolicy.ALLOW_ALL,
        });
    });

    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        CacheBehaviors: [
          Match.objectLike({ PathPattern: "/api/*", ViewerProtocolPolicy: "allow-all" }),
        ],
      }),
    });
  });

  it("lets an additional behavior override the response headers policy", () => {
    const { template } = buildAndSynth((b, stack) => {
      b.origin(withBucketOrigin(stack))
        .accessLogs(false)
        .recommendedAlarms(false)
        .behavior("/api/*", {
          origin: new HttpOrigin("api.example.com"),
          responseHeadersPolicy:
            ResponseHeadersPolicy.CORS_ALLOW_ALL_ORIGINS_WITH_PREFLIGHT_AND_SECURITY_HEADERS,
        });
    });

    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        CacheBehaviors: [
          Match.objectLike({
            PathPattern: "/api/*",
            ResponseHeadersPolicyId: "eaab4381-ed33-4a86-88ca-d9558dc6cd63",
          }),
        ],
      }),
    });
  });

  it("creates an inline function on an additional behavior", () => {
    const { result, template } = buildAndSynth((b, stack) => {
      b.origin(withBucketOrigin(stack))
        .accessLogs(false)
        .recommendedAlarms(false)
        .behavior("/api/*", {
          origin: new HttpOrigin("api.example.com"),
          functions: [
            {
              eventType: FunctionEventType.VIEWER_REQUEST,
              code: FunctionCode.fromInline(INLINE_CODE),
            },
          ],
        });
    });

    template.resourceCountIs("AWS::CloudFront::Function", 1);
    expect(result.functions.behaviorApiSlashStarViewerRequest).toBeDefined();
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        CacheBehaviors: Match.arrayWith([
          Match.objectLike({
            PathPattern: "/api/*",
            FunctionAssociations: Match.arrayWith([
              Match.objectLike({ EventType: "viewer-request" }),
            ]),
          }),
        ]),
      }),
    });
  });

  it("supports multiple additional behaviors with independent functions", () => {
    const { result, template } = buildAndSynth((b, stack) => {
      b.origin(withBucketOrigin(stack))
        .accessLogs(false)
        .recommendedAlarms(false)
        .behavior("/api/*", {
          origin: new HttpOrigin("api.example.com"),
          functions: [
            {
              eventType: FunctionEventType.VIEWER_REQUEST,
              code: FunctionCode.fromInline(INLINE_CODE),
            },
          ],
        })
        .behavior("*.html", {
          origin: new HttpOrigin("pages.example.com"),
          functions: [
            {
              eventType: FunctionEventType.VIEWER_RESPONSE,
              code: FunctionCode.fromInline(INLINE_CODE),
            },
          ],
        });
    });

    template.resourceCountIs("AWS::CloudFront::Function", 2);
    expect(result.functions.behaviorApiSlashStarViewerRequest).toBeDefined();
    expect(result.functions.behaviorStarHtmlViewerResponse).toBeDefined();
  });

  it("throws when the same path pattern is added twice", () => {
    const app = new App();
    const stack = new Stack(app, "TestStack");
    const builder = createDistributionBuilder()
      .origin(withBucketOrigin(stack))
      .accessLogs(false)
      .recommendedAlarms(false)
      .behavior("/api/*", { origin: new HttpOrigin("api.example.com") });

    expect(() =>
      builder.behavior("/api/*", { origin: new HttpOrigin("api-2.example.com") }),
    ).toThrow(/behavior for path pattern "\/api\/\*" is already defined/);
  });

  it("throws when two path patterns produce the same alarm/construct slug", () => {
    const app = new App();
    const stack = new Stack(app, "TestStack");
    const builder = createDistributionBuilder()
      .origin(withBucketOrigin(stack))
      .accessLogs(false)
      .recommendedAlarms(false)
      .behavior("/*.html", { origin: new HttpOrigin("pages.example.com") });

    // `/*.html` and `*.html` both slug to "StarHtml"; the collision must be
    // surfaced at registration time, not deferred to createAlarms.
    expect(() =>
      builder.behavior("*.html", { origin: new HttpOrigin("pages-2.example.com") }),
    ).toThrow(/produces the same alarm\/construct slug \("StarHtml"\)/);
  });

  it("applies an explicit functionName when provided", () => {
    const { template } = buildAndSynth((b, stack) => {
      b.origin(withBucketOrigin(stack))
        .accessLogs(false)
        .recommendedAlarms(false)
        .defaultBehavior({
          functions: [
            {
              eventType: FunctionEventType.VIEWER_REQUEST,
              code: FunctionCode.fromInline(INLINE_CODE),
              functionName: "example-redirect-fn",
            },
          ],
        });
    });

    template.hasResourceProperties("AWS::CloudFront::Function", {
      Name: "example-redirect-fn",
    });
  });

  it("throws when two functions on the same additional behavior share an eventType", () => {
    expect(() =>
      buildAndSynth((b, stack) => {
        b.origin(withBucketOrigin(stack))
          .accessLogs(false)
          .recommendedAlarms(false)
          .behavior("/api/*", {
            origin: new HttpOrigin("api.example.com"),
            functions: [
              {
                eventType: FunctionEventType.VIEWER_REQUEST,
                code: FunctionCode.fromInline(INLINE_CODE),
              },
              {
                eventType: FunctionEventType.VIEWER_REQUEST,
                code: FunctionCode.fromInline(INLINE_CODE),
              },
            ],
          });
      }),
    ).toThrow(/behavior "\/api\/\*" has multiple functions for eventType "viewer-request"/);
  });

  it("resolves a Resolvable origin on an additional behavior from compose context", () => {
    const app = new App();
    const stack = new Stack(app, "TestStack");
    const apiBucket = new Bucket(stack, "ApiBucket");

    const result = createDistributionBuilder()
      .origin(withBucketOrigin(stack))
      .accessLogs(false)
      .recommendedAlarms(false)
      .behavior("/api/*", {
        origin: ref<BucketBuilderResult>("api").map(
          (r) => new HttpOrigin(r.bucket.bucketRegionalDomainName),
        ),
      })
      .build(stack, "TestDistribution", {
        api: { bucket: apiBucket },
      });

    expect(result.distribution).toBeDefined();
    const template = Template.fromStack(stack);
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        CacheBehaviors: Match.arrayWith([Match.objectLike({ PathPattern: "/api/*" })]),
      }),
    });
  });

  it("creates no CacheBehaviors when no additional behaviors are added", () => {
    const { template } = buildAndSynth((b, stack) => {
      b.origin(withBucketOrigin(stack)).accessLogs(false).recommendedAlarms(false);
    });

    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        CacheBehaviors: Match.absent(),
      }),
    });
  });
});

/**
 * Whether the installed aws-cdk-lib renders tags onto `AWS::CloudFront::Function`.
 * The resource only became taggable in aws-cdk-lib 2.251.0 — far above this
 * package's floor — so below that, builder tags are silently dropped rather
 * than failing synth (documented graceful degradation). Probing by synthesis
 * (rather than `TagManager.isTaggable`, which only detects the v1 taggable
 * interface) keeps the test correct across the whole supported range.
 */
function cloudFrontFunctionsAreTaggable(): boolean {
  const probe = new Stack(new App(), "TagProbe");
  const fn = new CfFunction(probe, "Probe", { code: FunctionCode.fromInline(INLINE_CODE) });
  Tags.of(fn).add("probe", "1");
  const probed = Object.values(
    Template.fromStack(probe).findResources("AWS::CloudFront::Function"),
  )[0] as { Properties?: { Tags?: unknown } } | undefined;
  return probed?.Properties?.Tags !== undefined;
}

describe("builder-level tags reach inline CloudFront Functions", () => {
  it("applies .tag()/.tags() to every CloudFront Function created by the builder", () => {
    const { template } = buildAndSynth((b, stack) => {
      b.origin(withBucketOrigin(stack))
        .accessLogs(false)
        .recommendedAlarms(false)
        .tag("Project", "claude-rig")
        .tags({ Owner: "platform" })
        .defaultBehavior({
          functions: [
            {
              eventType: FunctionEventType.VIEWER_REQUEST,
              code: FunctionCode.fromInline(INLINE_CODE),
            },
          ],
        })
        .behavior("/api/*", {
          origin: new HttpOrigin("api.example.com"),
          functions: [
            {
              eventType: FunctionEventType.VIEWER_REQUEST,
              code: FunctionCode.fromInline(INLINE_CODE),
            },
          ],
        });
    });

    const fnTags = tagsPerResource(template, "AWS::CloudFront::Function");
    expect(fnTags).toHaveLength(2);
    if (cloudFrontFunctionsAreTaggable()) {
      for (const tags of fnTags) {
        expect(tags).toEqual(
          expect.arrayContaining([
            { Key: "Project", Value: "claude-rig" },
            { Key: "Owner", Value: "platform" },
          ]),
        );
      }
    } else {
      // Below aws-cdk-lib 2.251.0 the L1 carries no Tags; the builder's tags
      // are silently dropped rather than breaking synth. Absent is the whole
      // assertion here, so it goes through a matcher rather than the helper,
      // which normalises absent tags to an empty array.
      template.allResourcesProperties("AWS::CloudFront::Function", { Tags: Match.absent() });
    }
  });
});
