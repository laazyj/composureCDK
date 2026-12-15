import { describe, it, expect } from "vitest";
import { App, Duration, RemovalPolicy, Stack, Tags } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { Alarm, Metric } from "aws-cdk-lib/aws-cloudwatch";
import { PolicyStatement, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { Key } from "aws-cdk-lib/aws-kms";
import {
  Bucket,
  BucketEncryption,
  type BucketProps,
  type CfnBucket,
  type IBucket,
} from "aws-cdk-lib/aws-s3";
import { S3_SERVER_ACCESS_LOGS_USE_BUCKET_POLICY } from "aws-cdk-lib/cx-api";
import { buildFixture, newStack, tagsPerResource } from "@composurecdk/cdk-testing";
import { ref } from "@composurecdk/core";
import { assertCopyPreservesState } from "@composurecdk/core/testing";
import {
  createAccessLogsBucketBuilder,
  createBucketBuilder,
  type BucketBuilderProps,
} from "../src/bucket-builder.js";
import { DEFAULT_BUCKET_LIFECYCLE_RULES } from "../src/defaults.js";

const buildAndSynth = buildFixture(createBucketBuilder, "TestBucket");

/**
 * Whether the installed aws-cdk-lib renders tags onto `AWS::CloudWatch::Alarm`.
 * The resource only became taggable in aws-cdk-lib 2.138.0 — above this
 * package's floor — so below that, builder tags are silently dropped rather
 * than failing synth (documented graceful degradation). Probing by synthesis
 * (rather than `TagManager.isTaggable`, which only detects the v1 taggable
 * interface) keeps the test correct across the whole supported range.
 */
function alarmsAreTaggable(): boolean {
  const probe = new Stack(new App(), "TagProbe");
  const alarm = new Alarm(probe, "Probe", {
    metric: new Metric({ namespace: "AWS/S3", metricName: "AllRequests" }),
    threshold: 1,
    evaluationPeriods: 1,
  });
  Tags.of(alarm).add("probe", "1");
  const probed = Object.values(
    Template.fromStack(probe).findResources("AWS::CloudWatch::Alarm"),
  )[0] as { Properties?: { Tags?: unknown } } | undefined;
  return probed?.Properties?.Tags !== undefined;
}

/** A resource, or one of its lifecycle rules, as rendered into a synthesised template. */
type Synthesised = Record<string, unknown>;

/** Lifecycle rules on a synthesised bucket, or `[]` when it declares none. */
function lifecycleRulesOf(bucket: { Properties: Synthesised }): Synthesised[] {
  const lifecycle = bucket.Properties.LifecycleConfiguration as
    { Rules?: Synthesised[] } | undefined;
  return lifecycle?.Rules ?? [];
}

/** An `s3:ListBucket` grant to an AWS service on `resources`. */
function listStatement(resources: string[], service = "logging.s3.amazonaws.com") {
  return new PolicyStatement({
    principals: [new ServicePrincipal(service)],
    actions: ["s3:ListBucket"],
    resources,
  });
}

/** The statements in a bucket's own policy, or `[]` when it has none. */
function policyStatements(bucket: IBucket | undefined): { Action: unknown }[] {
  const document = bucket?.policy?.document.toJSON() as
    { Statement: { Action: unknown }[] } | undefined;
  return document?.Statement ?? [];
}

/** Disables access logging so tests that don't need it get a single-bucket template. */
function withoutLogging(builder: ReturnType<typeof createBucketBuilder>) {
  return builder.serverAccessLogs(false);
}

/** The template's only bucket. */
function onlyBucket(template: Template): { Properties: Synthesised } {
  const buckets = Object.values(template.findResources("AWS::S3::Bucket"));
  expect(buckets).toHaveLength(1);
  return buckets[0] as { Properties: Synthesised };
}

/** Returns the auto-created logging bucket — the one without a LoggingConfiguration. */
function findLogBucket(template: Template): {
  Properties: Record<string, unknown>;
  DeletionPolicy?: string;
} {
  const buckets = template.findResources("AWS::S3::Bucket", {
    Properties: { LoggingConfiguration: Match.absent() },
  });
  return Object.values(buckets)[0] as {
    Properties: Record<string, unknown>;
    DeletionPolicy?: string;
  };
}

describe("BucketBuilder", () => {
  describe("build", () => {
    it("returns a BucketBuilderResult with a bucket property", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const builder = createBucketBuilder();

      const result = builder.build(stack, "TestBucket");

      expect(result).toBeDefined();
      expect(result.bucket).toBeDefined();
    });

    it("returns the auto-created access logs bucket in the result", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const builder = createBucketBuilder();

      const result = builder.build(stack, "TestBucket");

      expect(result.accessLogsBucket).toBeDefined();
    });

    it("returns undefined accessLogsBucket when access logging is disabled", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const builder = createBucketBuilder();

      withoutLogging(builder);

      const result = builder.build(stack, "TestBucket");

      expect(result.accessLogsBucket).toBeUndefined();
    });

    it("returns undefined accessLogsBucket when user provides their own destination", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const userLogBucket = new Bucket(stack, "UserLogBucket");
      const builder = createBucketBuilder();

      builder.serverAccessLogs({ destination: userLogBucket });

      const result = builder.build(stack, "TestBucket");

      expect(result.accessLogsBucket).toBeUndefined();
    });
  });

  describe("props", () => {
    it("accept everything CDK's own BucketProps accepts (type-level guard)", () => {
      // A re-declared prop must accept everything CDK's own prop accepts, so a
      // later re-declaration cannot silently narrow the builder's surface
      // (ADR-0018). A `tsc`-only assertion — vitest does not typecheck.
      const _props: BucketBuilderProps = undefined as unknown as BucketProps;
    });
  });

  describe("synthesised output", () => {
    it("creates exactly one S3 bucket when access logging is disabled", () => {
      const { template } = buildAndSynth((b) => withoutLogging(b));

      template.resourceCountIs("AWS::S3::Bucket", 1);
    });

    it("creates a bucket with a custom name", () => {
      const { template } = buildAndSynth((b) => withoutLogging(b).bucketName("my-custom-bucket"));

      template.hasResourceProperties("AWS::S3::Bucket", {
        BucketName: "my-custom-bucket",
      });
    });
  });

  describe("secure defaults", () => {
    it("blocks all public access by default", () => {
      const { template } = buildAndSynth((b) => withoutLogging(b));

      template.hasResourceProperties("AWS::S3::Bucket", {
        PublicAccessBlockConfiguration: {
          BlockPublicAcls: true,
          BlockPublicPolicy: true,
          IgnorePublicAcls: true,
          RestrictPublicBuckets: true,
        },
      });
    });

    it("enables S3-managed encryption by default", () => {
      const { template } = buildAndSynth((b) => withoutLogging(b));

      template.hasResourceProperties("AWS::S3::Bucket", {
        BucketEncryption: {
          ServerSideEncryptionConfiguration: [
            {
              ServerSideEncryptionByDefault: {
                SSEAlgorithm: "AES256",
              },
            },
          ],
        },
      });
    });

    it("enforces SSL by default", () => {
      const { template } = buildAndSynth((b) => withoutLogging(b));

      template.hasResourceProperties("AWS::S3::BucketPolicy", {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({
              Effect: "Deny",
              Condition: {
                Bool: { "aws:SecureTransport": "false" },
              },
            }),
          ]),
        },
      });
    });

    it("enables versioning by default", () => {
      const { template } = buildAndSynth((b) => withoutLogging(b));

      template.hasResourceProperties("AWS::S3::Bucket", {
        VersioningConfiguration: {
          Status: "Enabled",
        },
      });
    });

    it("retains the bucket on stack deletion by default", () => {
      const { template } = buildAndSynth((b) => withoutLogging(b));

      template.hasResource("AWS::S3::Bucket", {
        DeletionPolicy: "Retain",
        UpdateReplacePolicy: "Retain",
      });
    });

    it("allows the user to disable versioning", () => {
      const { template } = buildAndSynth((b) => withoutLogging(b).versioned(false));

      // When versioned is false, CDK does not emit VersioningConfiguration
      template.hasResourceProperties("AWS::S3::Bucket", {});
    });

    /**
     * Regression guard for #440. `noncurrentVersionExpiration` acts only on versions
     * already superseded by a newer PUT or a delete marker, so it can never remove
     * live content. A current-version `expiration` rule can: on a bucket serving a
     * CloudFront origin it would delete the objects still being served, needing no
     * deployment to fire. It asserts the absence of such a rule, not the exact
     * default list, so it outlives a change to the other defaults.
     */
    it("adds no current-version expiration rule by default", () => {
      const { template } = buildAndSynth((b) => withoutLogging(b));

      for (const rule of lifecycleRulesOf(onlyBucket(template))) {
        expect(rule.ExpirationInDays).toBeUndefined();
        expect(rule.ExpirationDate).toBeUndefined();
      }
    });

    /** Pins the same intent at the source, so it survives the synth assertion being relaxed. */
    it("declares no current-version expiration in DEFAULT_BUCKET_LIFECYCLE_RULES", () => {
      for (const rule of DEFAULT_BUCKET_LIFECYCLE_RULES) {
        expect(rule.expiration).toBeUndefined();
        expect(rule.expirationDate).toBeUndefined();
      }
    });

    it("puts the abort rule ahead of the default retention rule", () => {
      const { template } = buildAndSynth((b) => withoutLogging(b));

      expect(lifecycleRulesOf(onlyBucket(template))).toEqual([
        {
          Id: "AbortIncompleteMultipartUploadAfter7Days",
          Status: "Enabled",
          AbortIncompleteMultipartUpload: { DaysAfterInitiation: 7 },
        },
        {
          Id: "ExpireNoncurrentVersionsAfter365Days",
          Status: "Enabled",
          NoncurrentVersionExpiration: { NoncurrentDays: 365 },
        },
      ]);
    });

    /** Regression guard for #907: replacing the retention rules used to drop the abort rule too. */
    it("keeps the abort rule when the user replaces the lifecycle rules", () => {
      const { template } = buildAndSynth((b) =>
        withoutLogging(b).lifecycleRules([{ id: "CustomExpire", expiration: Duration.days(30) }]),
      );

      expect(lifecycleRulesOf(onlyBucket(template))).toEqual([
        expect.objectContaining({
          Id: "AbortIncompleteMultipartUploadAfter7Days",
          AbortIncompleteMultipartUpload: { DaysAfterInitiation: 7 },
        }),
        expect.objectContaining({ Id: "CustomExpire", ExpirationInDays: 30 }),
      ]);
    });

    it("keeps the abort rule when the user sets no lifecycle rules at all", () => {
      const { template } = buildAndSynth((b) => withoutLogging(b).lifecycleRules([]));

      expect(lifecycleRulesOf(onlyBucket(template))).toEqual([
        expect.objectContaining({ AbortIncompleteMultipartUpload: { DaysAfterInitiation: 7 } }),
      ]);
    });

    it("aborts incomplete multipart uploads after the duration the user sets", () => {
      const { template } = buildAndSynth((b) =>
        withoutLogging(b).abortIncompleteMultipartUploads(Duration.days(1)),
      );

      expect(lifecycleRulesOf(onlyBucket(template))[0]).toEqual({
        Id: "AbortIncompleteMultipartUploadAfter1Day",
        Status: "Enabled",
        AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 },
      });
    });

    it("adds no abort rule when the user sets it to false", () => {
      const { template } = buildAndSynth((b) =>
        withoutLogging(b).abortIncompleteMultipartUploads(false),
      );

      expect(lifecycleRulesOf(onlyBucket(template))).toEqual([
        expect.objectContaining({ Id: "ExpireNoncurrentVersionsAfter365Days" }),
      ]);
    });

    /**
     * An app that copied the old default rule into its own list keeps its id,
     * and S3 rejects a lifecycle configuration with duplicate rule ids.
     */
    it("defers to a user rule that already aborts incomplete multipart uploads", () => {
      const { template } = buildAndSynth((b) =>
        withoutLogging(b).lifecycleRules([
          {
            id: "AbortIncompleteMultipartUploadAfter7Days",
            abortIncompleteMultipartUploadAfter: Duration.days(7),
          },
          {
            id: "ExpireNoncurrentVersionsAfter90Days",
            noncurrentVersionExpiration: Duration.days(90),
          },
        ]),
      );

      expect(lifecycleRulesOf(onlyBucket(template))).toEqual([
        expect.objectContaining({ Id: "AbortIncompleteMultipartUploadAfter7Days" }),
        expect.objectContaining({ Id: "ExpireNoncurrentVersionsAfter90Days" }),
      ]);
    });
  });

  describe("access logging", () => {
    it("creates an access logging bucket by default", () => {
      const { template } = buildAndSynth((b) => b.bucketName("main"));

      template.resourceCountIs("AWS::S3::Bucket", 2);
    });

    it("configures server access logs on the main bucket with the default prefix", () => {
      const { template } = buildAndSynth((b) => b.bucketName("main"));

      template.hasResourceProperties("AWS::S3::Bucket", {
        LoggingConfiguration: {
          DestinationBucketName: Match.anyValue(),
          LogFilePrefix: "logs/",
        },
      });
    });

    it("allows the user to override the access logs prefix", () => {
      const { template } = buildAndSynth((b) =>
        b.bucketName("main").serverAccessLogs({ prefix: "custom/" }),
      );

      template.hasResourceProperties("AWS::S3::Bucket", {
        LoggingConfiguration: {
          DestinationBucketName: Match.anyValue(),
          LogFilePrefix: "custom/",
        },
      });
    });

    it("creates no logging bucket when access logging is disabled", () => {
      const { template } = buildAndSynth((b) => withoutLogging(b));

      template.resourceCountIs("AWS::S3::Bucket", 1);
    });

    it("disables ACLs on the logging bucket even with the app flag off (#502)", () => {
      const { template } = buildAndSynth((_, stack) => {
        stack.node.setContext(S3_SERVER_ACCESS_LOGS_USE_BUCKET_POLICY, false);
      });
      const logBucket = findLogBucket(template);

      expect(logBucket.Properties.OwnershipControls).toEqual({
        Rules: [{ ObjectOwnership: "BucketOwnerEnforced" }],
      });
      expect(logBucket.Properties.AccessControl).toBeUndefined();
      template.hasResourceProperties("AWS::S3::BucketPolicy", {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({
              Principal: { Service: "logging.s3.amazonaws.com" },
              Action: "s3:PutObject",
            }),
          ]),
        },
      });
    });

    it("keeps the logging bucket's logical ID stable across the scoped flag", () => {
      const { template } = buildAndSynth();
      const direct = new Bucket(newStack(), "TestBucketAccessLogs");
      const directId = direct.stack.getLogicalId(direct.node.defaultChild as CfnBucket);

      template.templateMatches({ Resources: { [directId]: { Type: "AWS::S3::Bucket" } } });
    });

    it("skips auto logging bucket when user provides their own destination", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const userLogBucket = new Bucket(stack, "UserLogBucket");
      const builder = createBucketBuilder();
      builder.serverAccessLogs({ destination: userLogBucket });
      builder.build(stack, "TestBucket");
      const template = Template.fromStack(stack);

      // Only the user-provided log bucket + the main bucket exist, no auto-created one
      template.resourceCountIs("AWS::S3::Bucket", 2);
    });

    it("wires the user-provided destination and prefix onto the main bucket", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const userLogBucket = new Bucket(stack, "UserLogBucket");
      const builder = createBucketBuilder();
      builder.serverAccessLogs({ destination: userLogBucket, prefix: "byo/" });
      builder.build(stack, "TestBucket");
      const template = Template.fromStack(stack);

      template.hasResourceProperties("AWS::S3::Bucket", {
        LoggingConfiguration: {
          DestinationBucketName: Match.anyValue(),
          LogFilePrefix: "byo/",
        },
      });
    });

    /**
     * Load-bearing for the 2-year expiry below, not merely a cost preference: the
     * access-log rule set carries no `noncurrentVersionExpiration`, so on a versioned
     * bucket `ExpirationInDays` would write delete markers instead of deleting, and
     * every log object would be retained indefinitely.
     */
    it("leaves the auto-created logging bucket unversioned, so its expiry deletes", () => {
      const { template } = buildAndSynth((b) => b.bucketName("main"));

      const logBucket = findLogBucket(template);
      expect(logBucket.Properties.VersioningConfiguration).toBeUndefined();
    });

    it("disables access logging on the auto-created logging bucket", () => {
      const { template } = buildAndSynth((b) => b.bucketName("main"));

      // Only the main bucket should have a LoggingConfiguration
      const bucketsWithLogging = template.findResources("AWS::S3::Bucket", {
        Properties: {
          LoggingConfiguration: Match.anyValue(),
        },
      });
      expect(Object.keys(bucketsWithLogging)).toHaveLength(1);
    });

    it("applies secure defaults to the auto-created logging bucket", () => {
      const { template } = buildAndSynth((b) => b.bucketName("main"));

      const logBucket = findLogBucket(template);
      expect(logBucket.Properties.PublicAccessBlockConfiguration).toEqual({
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      });
      expect(logBucket.DeletionPolicy).toBe("Retain");
    });

    it("expires access log objects after 2 years on the auto-created logging bucket", () => {
      const { template } = buildAndSynth((b) => b.bucketName("main"));

      const buckets = template.findResources("AWS::S3::Bucket", {
        Properties: {
          LoggingConfiguration: Match.absent(),
        },
      });
      const logBucket = Object.values(buckets)[0] as { Properties: Synthesised };
      const rules = lifecycleRulesOf(logBucket);

      const expirationRule = rules.find((r) => r.ExpirationInDays !== undefined);
      expect(expirationRule).toBeDefined();
      expect(expirationRule?.ExpirationInDays).toBe(731);

      const abortRule = rules.find((r) => r.AbortIncompleteMultipartUpload !== undefined);
      expect(abortRule).toBeDefined();
      expect(abortRule?.AbortIncompleteMultipartUpload).toEqual({ DaysAfterInitiation: 7 });

      // Logging bucket is not versioned, so the noncurrent-version rule should not apply.
      const noncurrentRule = rules.find((r) => r.NoncurrentVersionExpiration !== undefined);
      expect(noncurrentRule).toBeUndefined();
    });
  });

  describe("createAccessLogsBucketBuilder", () => {
    it("is the setup the auto-created logging bucket starts from", () => {
      const { template } = buildFixture(createAccessLogsBucketBuilder, "Logs")();

      template.resourceCountIs("AWS::S3::Bucket", 1);
      expect(findLogBucket(template)).toEqual(findLogBucket(buildAndSynth().template));
    });

    it("receives server access logs by bucket policy even with the app flag off", () => {
      const { template } = buildAndSynth((b, stack) => {
        stack.node.setContext(S3_SERVER_ACCESS_LOGS_USE_BUCKET_POLICY, false);
        // Through copy(), so the preset's log-delivery setting must survive it.
        const logs = createAccessLogsBucketBuilder().copy().build(stack, "Logs").bucket;
        b.serverAccessLogs({ destination: logs });
      });

      expect(findLogBucket(template).Properties.AccessControl).toBeUndefined();
      template.hasResourceProperties("AWS::S3::BucketPolicy", {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({ Principal: { Service: "logging.s3.amazonaws.com" } }),
          ]),
        },
      });
    });
  });

  describe("validation", () => {
    it("throws when serverAccessLogs combines a destination with a configure callback", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      const userLogBucket = new Bucket(stack, "UserLogBucket");
      const builder = createBucketBuilder().serverAccessLogs({
        destination: userLogBucket,
        configure: (b) => b,
      });

      expect(() => builder.build(stack, "TestBucket")).toThrow(
        /'configure' cannot be combined with 'destination'/,
      );
    });
  });

  describe("serverAccessLogs configure callback", () => {
    it("applies user-supplied lifecycle rules to the auto-created logging bucket, keeping the abort rule", () => {
      const { template } = buildAndSynth((b) =>
        b.bucketName("main").serverAccessLogs({
          configure: (sub) =>
            sub.lifecycleRules([{ id: "ShortLogs", expiration: Duration.days(30) }]),
        }),
      );

      expect(lifecycleRulesOf(findLogBucket(template))).toEqual([
        expect.objectContaining({ AbortIncompleteMultipartUpload: { DaysAfterInitiation: 7 } }),
        expect.objectContaining({ Id: "ShortLogs", ExpirationInDays: 30 }),
      ]);
    });

    it("allows the configure callback to override the removal policy", () => {
      const { template } = buildAndSynth((b) =>
        b.bucketName("main").serverAccessLogs({
          configure: (sub) => sub.removalPolicy(RemovalPolicy.DESTROY),
        }),
      );

      expect(findLogBucket(template).DeletionPolicy).toBe("Delete");
    });

    it("allows the configure callback to override encryption on the logging bucket", () => {
      const { template } = buildAndSynth((b) =>
        b.bucketName("main").serverAccessLogs({
          configure: (sub) => sub.encryption(BucketEncryption.KMS_MANAGED),
        }),
      );

      const encryption = findLogBucket(template).Properties.BucketEncryption as {
        ServerSideEncryptionConfiguration: {
          ServerSideEncryptionByDefault: { SSEAlgorithm: string };
        }[];
      };
      expect(
        encryption.ServerSideEncryptionConfiguration[0].ServerSideEncryptionByDefault.SSEAlgorithm,
      ).toBe("aws:kms");
    });

    it("configure callback can reach a sibling component through a ref", () => {
      const stack = newStack();
      const key = new Key(stack, "LogsKey");

      createBucketBuilder()
        .bucketName("main")
        .serverAccessLogs({
          configure: (sub) => sub.encryptionKey(ref<{ key: Key }>("logsKey").get("key")),
        })
        .build(stack, "TestBucket", { logsKey: { key } });

      const encryption = findLogBucket(Template.fromStack(stack)).Properties.BucketEncryption as {
        ServerSideEncryptionConfiguration: {
          ServerSideEncryptionByDefault: { SSEAlgorithm: string; KMSMasterKeyID: unknown };
        }[];
      };
      const byDefault =
        encryption.ServerSideEncryptionConfiguration[0].ServerSideEncryptionByDefault;
      expect(byDefault.SSEAlgorithm).toBe("aws:kms");
      expect(byDefault.KMSMasterKeyID).toMatchObject({
        "Fn::GetAtt": [expect.stringContaining("LogsKey"), "Arn"],
      });
    });
  });

  describe("bucket policy removal", () => {
    it("leaves the policy to be deleted with a destroyed bucket", () => {
      const { template } = buildAndSynth((b) =>
        withoutLogging(b).removalPolicy(RemovalPolicy.DESTROY),
      );

      template.hasResource("AWS::S3::BucketPolicy", { DeletionPolicy: Match.absent() });
    });

    it("retains the policies of a retained bucket and its access-logs bucket", () => {
      const { template } = buildAndSynth();

      template.resourceCountIs("AWS::S3::BucketPolicy", 2);
      template.allResources("AWS::S3::BucketPolicy", {
        DeletionPolicy: "Retain",
        UpdateReplacePolicy: "Retain",
      });
    });

    it("retains a policy created after the build", () => {
      const stack = newStack();
      const { bucket } = withoutLogging(createBucketBuilder()).enforceSSL(false).build(stack, "B");
      bucket.addToResourcePolicy(listStatement([bucket.bucketArn]));

      Template.fromStack(stack).hasResource("AWS::S3::BucketPolicy", {
        DeletionPolicy: "Retain",
      });
    });

    it("follows a removal policy applied after the build", () => {
      const stack = newStack();
      const { bucket } = withoutLogging(createBucketBuilder()).build(stack, "B");
      bucket.applyRemovalPolicy(RemovalPolicy.DESTROY);

      Template.fromStack(stack).hasResource("AWS::S3::BucketPolicy", {
        DeletionPolicy: Match.absent(),
      });
    });
  });

  describe("autoDeleteObjects", () => {
    it("enables autoDeleteObjects when removalPolicy is DESTROY", () => {
      const { template } = buildAndSynth((b) =>
        withoutLogging(b).removalPolicy(RemovalPolicy.DESTROY),
      );

      template.hasResource("AWS::S3::Bucket", {
        DeletionPolicy: "Delete",
        UpdateReplacePolicy: "Delete",
      });
      // autoDeleteObjects adds a custom resource for object cleanup
      template.resourceCountIs("Custom::S3AutoDeleteObjects", 1);
    });

    it("does not enable autoDeleteObjects when removalPolicy is RETAIN", () => {
      const { template } = buildAndSynth((b) => withoutLogging(b));

      template.resourceCountIs("Custom::S3AutoDeleteObjects", 0);
    });

    it("respects explicit autoDeleteObjects(false) with DESTROY policy", () => {
      const { template } = buildAndSynth((b) =>
        withoutLogging(b).removalPolicy(RemovalPolicy.DESTROY).autoDeleteObjects(false),
      );

      template.resourceCountIs("Custom::S3AutoDeleteObjects", 0);
    });
  });

  describe("tagging", () => {
    it("applies builder tags to the primary bucket", () => {
      const { template } = buildAndSynth((b) =>
        withoutLogging(b).tag("Project", "claude-rig").tag("Owner", "platform"),
      );

      const tags = tagsPerResource(template, "AWS::S3::Bucket")[0];
      expect(tags).toEqual(
        expect.arrayContaining([
          { Key: "Project", Value: "claude-rig" },
          { Key: "Owner", Value: "platform" },
        ]),
      );
    });

    it("does not crash when a sibling result field is undefined", () => {
      const { template } = buildAndSynth((b) => withoutLogging(b).tag("Project", "claude-rig"));

      const bucketTags = tagsPerResource(template, "AWS::S3::Bucket");
      expect(bucketTags).toHaveLength(1);
      expect(bucketTags[0]).toEqual(
        expect.arrayContaining([{ Key: "Project", Value: "claude-rig" }]),
      );
    });

    it("applies builder tags to the auto-created access logs bucket sibling", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      createBucketBuilder().tag("Project", "claude-rig").build(stack, "TestBucket");

      const template = Template.fromStack(stack);
      // Both buckets — the primary and the auto-created access-logs sibling — carry the tag.
      const bucketTags = tagsPerResource(template, "AWS::S3::Bucket");
      expect(bucketTags).toHaveLength(2);
      for (const tags of bucketTags) {
        expect(tags).toEqual(expect.arrayContaining([{ Key: "Project", Value: "claude-rig" }]));
      }
    });

    it("applies builder tags to alarm constructs in the result", () => {
      const app = new App();
      const stack = new Stack(app, "TestStack");
      createBucketBuilder()
        .serverAccessLogs(false)
        .tag("Owner", "platform")
        .addAlarm("requests", (alarm) =>
          alarm.metric(
            (bucket) =>
              new Metric({
                namespace: "AWS/S3",
                metricName: "AllRequests",
                dimensionsMap: { BucketName: bucket.bucketName },
              }),
          ),
        )
        .build(stack, "TestBucket");

      const template = Template.fromStack(stack);
      const alarmTags = tagsPerResource(template, "AWS::CloudWatch::Alarm");
      expect(alarmTags.length).toBeGreaterThan(0);
      if (alarmsAreTaggable()) {
        for (const tags of alarmTags) {
          expect(tags).toEqual(expect.arrayContaining([{ Key: "Owner", Value: "platform" }]));
        }
      } else {
        // Below aws-cdk-lib 2.138.0 the L1 carries no Tags; the builder's tags
        // are silently dropped rather than breaking synth. Absent is the whole
        // assertion here, so it goes through a matcher rather than the helper,
        // which normalises absent tags to an empty array.
        template.allResourcesProperties("AWS::CloudWatch::Alarm", { Tags: Match.absent() });
      }
    });

    it("supports the .tags({...}) shorthand", () => {
      const { template } = buildAndSynth((b) =>
        withoutLogging(b).tags({ Owner: "platform", Environment: "prod" }),
      );

      const tags = tagsPerResource(template, "AWS::S3::Bucket")[0];
      expect(tags).toEqual(
        expect.arrayContaining([
          { Key: "Owner", Value: "platform" },
          { Key: "Environment", Value: "prod" },
        ]),
      );
    });
  });

  describe("[COPY_STATE]", () => {
    it("preserves #customAlarms across .copy()", () => {
      const sizeMetric = (bucket: Bucket): Metric =>
        new Metric({
          namespace: "AWS/S3",
          metricName: "BucketSizeBytes",
          dimensionsMap: { BucketName: bucket.bucketName, StorageType: "StandardStorage" },
          statistic: "Average",
          period: Duration.days(1),
        });

      assertCopyPreservesState({
        factory: () => createBucketBuilder().serverAccessLogs(false),
        configure: (b) => {
          b.addAlarm("firstCustom", (a) => a.metric(sizeMetric).threshold(1e9).greaterThan());
        },
        mutate: (b) => {
          b.addAlarm("secondCustom", (a) => a.metric(sizeMetric).threshold(5e9).greaterThan());
        },
        build: (b) => b.build(new Stack(new App(), "S"), "Bucket"),
        inspect: (r) => Object.keys(r.alarms).sort(),
      });
    });

    it("preserves #policyStatements across .copy()", () => {
      assertCopyPreservesState({
        factory: () => createBucketBuilder().serverAccessLogs(false),
        configure: (b) => {
          b.addToResourcePolicy(listStatement(["*"], "first.amazonaws.com"));
        },
        mutate: (b) => {
          b.addToResourcePolicy(listStatement(["*"], "second.amazonaws.com"));
        },
        build: (b) => b.build(new Stack(new App(), "S"), "Bucket"),
        inspect: (r) => policyStatements(r.bucket).length,
      });
    });
  });

  describe("addToResourcePolicy", () => {
    const LIST_STATEMENT = {
      Effect: "Allow",
      Principal: { Service: "logging.s3.amazonaws.com" },
      Action: "s3:ListBucket",
    };

    it("adds a concrete statement to the bucket's own policy, beside enforceSSL", () => {
      const { template } = buildAndSynth((b) =>
        withoutLogging(b).addToResourcePolicy(listStatement(["*"])),
      );

      template.hasResourceProperties("AWS::S3::BucketPolicy", {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({
              Effect: "Deny",
              Condition: { Bool: { "aws:SecureTransport": "false" } },
            }),
            Match.objectLike({ ...LIST_STATEMENT, Resource: "*" }),
          ]),
        },
      });
    });

    it("passes the built bucket to a function, so the statement can name its ARN", () => {
      const { template, result, stack } = buildAndSynth((b) =>
        withoutLogging(b).addToResourcePolicy((bucket) => listStatement([bucket.bucketArn])),
      );

      template.hasResourceProperties("AWS::S3::BucketPolicy", {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({
              ...LIST_STATEMENT,
              Resource: stack.resolve(result.bucket.bucketArn) as unknown,
            }),
          ]),
        },
      });
    });

    it("resolves a ref against the build context, including one a function returns", () => {
      const sourceArn = "arn:aws:cloudtrail:us-east-1:123456789012:trail/audit";
      const statementFor = (resources: string[]) =>
        ref<{ arn: string }, PolicyStatement>("trail", (r) => {
          const statement = listStatement(resources);
          statement.addCondition("StringEquals", { "AWS:SourceArn": r.arn });
          return statement;
        });

      const { template, result, stack } = buildAndSynth(
        (b) =>
          withoutLogging(b)
            .addToResourcePolicy(statementFor(["*"]))
            .addToResourcePolicy((bucket) => statementFor([bucket.bucketArn])),
        { context: { trail: { arn: sourceArn } } },
      );

      const condition = { StringEquals: { "AWS:SourceArn": sourceArn } };
      template.hasResourceProperties("AWS::S3::BucketPolicy", {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({ ...LIST_STATEMENT, Resource: "*", Condition: condition }),
            Match.objectLike({
              ...LIST_STATEMENT,
              Resource: stack.resolve(result.bucket.bucketArn) as unknown,
              Condition: condition,
            }),
          ]),
        },
      });
    });

    it("leaves the access logs bucket's policy alone", () => {
      const { template, result } = buildAndSynth((b) =>
        b.addToResourcePolicy((bucket) => listStatement([bucket.bucketArn])),
      );

      const listStatements = (bucket: IBucket | undefined) =>
        policyStatements(bucket).filter((s) => s.Action === "s3:ListBucket");
      expect(listStatements(result.bucket)).toHaveLength(1);
      expect(listStatements(result.accessLogsBucket)).toHaveLength(0);
      template.resourceCountIs("AWS::S3::BucketPolicy", 2);
    });
  });

  describe("encryptionKey", () => {
    /** The SSE-KMS rule a bucket encrypted with `Key` (logical id `Key961B73FD`) renders. */
    const SSE_KMS_WITH_KEY = {
      BucketEncryption: {
        ServerSideEncryptionConfiguration: [
          {
            ServerSideEncryptionByDefault: {
              SSEAlgorithm: "aws:kms",
              KMSMasterKeyID: { "Fn::GetAtt": ["Key961B73FD", "Arn"] },
            },
          },
        ],
      },
    };

    it("infers SSE-KMS from a supplied key", () => {
      const stack = newStack();
      const key = new Key(stack, "Key");

      createBucketBuilder().serverAccessLogs(false).encryptionKey(key).build(stack, "TestBucket");

      Template.fromStack(stack).hasResourceProperties("AWS::S3::Bucket", SSE_KMS_WITH_KEY);
    });

    it("resolves a Resolvable key from the build context", () => {
      const stack = newStack();
      const key = new Key(stack, "Key");

      createBucketBuilder()
        .serverAccessLogs(false)
        .encryptionKey(ref<{ key: Key }, Key>("bucketKey", (r) => r.key))
        .build(stack, "TestBucket", { bucketKey: { key } });

      Template.fromStack(stack).hasResourceProperties("AWS::S3::Bucket", SSE_KMS_WITH_KEY);
    });

    it("does not override an explicitly configured encryption mode, so CDK rejects a mismatch", () => {
      const stack = newStack();
      const key = new Key(stack, "Key");

      expect(() =>
        createBucketBuilder()
          .serverAccessLogs(false)
          .encryption(BucketEncryption.KMS_MANAGED)
          .encryptionKey(key)
          .build(stack, "TestBucket"),
      ).toThrow(/encryptionKey is specified, so 'encryption' must be set to KMS/);
    });
  });
});
