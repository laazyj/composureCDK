import { describe, it, expect } from "vitest";
import { App, type CfnResource, Duration, Lazy, RemovalPolicy, Stack } from "aws-cdk-lib";
import { ReadWriteType, type TrailProps } from "aws-cdk-lib/aws-cloudtrail";
import { Key } from "aws-cdk-lib/aws-kms";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import { Bucket, ObjectLockRetention } from "aws-cdk-lib/aws-s3";
import { Match, Template } from "aws-cdk-lib/assertions";
import {
  assertAssignable,
  buildFixture,
  newStack,
  tagsPerResource,
  TEST_ACCOUNT,
  testEnv,
  warnings,
} from "@composurecdk/cdk-testing";
import { compose, ref } from "@composurecdk/core";
import { createBucketBuilder, type BucketBuilderResult } from "@composurecdk/s3";
import {
  constraints,
  createTrailBuilder,
  LOG_BUCKET_NOT_GRANTED_WARNING_ID,
  TRAIL_KEY_NOT_GRANTED_WARNING_ID,
  type TrailBuilderProps,
  type TrailLogBucketConfig,
} from "../src/index.js";

const TRAIL = "AWS::CloudTrail::Trail";
const BUCKET_POLICY = "AWS::S3::BucketPolicy";
const ORGANIZATION_ID = "o-exampleorgid";
const REGION = "eu-west-1";

const synth = buildFixture(createTrailBuilder, "Trail", { stackProps: { env: testEnv(REGION) } });

interface Statement {
  Sid?: string;
  Effect: string;
  Action: string | string[];
  Principal: { Service?: string };
  Resource: unknown;
  Condition?: Record<string, Record<string, unknown>>;
}

/** The statements that allow CloudTrail something, across every policy of `type`. */
function cloudTrailStatements(template: Template, type: string, document: string): Statement[] {
  const resources = template.findResources(type) as Record<
    string,
    { Properties: Record<string, { Statement: Statement[] }> }
  >;
  return Object.values(resources)
    .flatMap((r) => r.Properties[document].Statement)
    .filter((s) => s.Principal.Service === "cloudtrail.amazonaws.com");
}

const bucketStatements = (template: Template) =>
  cloudTrailStatements(template, BUCKET_POLICY, "PolicyDocument");

/** The name of the template's one trail. */
const trailName = (template: Template) => {
  const [trail] = Object.values(template.findResources(TRAIL)) as {
    Properties: { TrailName: string };
  }[];
  return trail.Properties.TrailName;
};

const trailArn = (name: string) => ({
  "Fn::Join": [
    "",
    ["arn:", { Ref: "AWS::Partition" }, `:cloudtrail:${REGION}:${TEST_ACCOUNT}:trail/${name}`],
  ],
});

/** The key pattern of an object ARN, which CDK renders as a join of the bucket's. */
const keyPattern = (s: Statement) => {
  const parts = (s.Resource as { "Fn::Join": [string, unknown[]] })["Fn::Join"][1];
  return parts.at(-1);
};

describe("TrailBuilder", () => {
  describe("defaults", () => {
    it("logs management events in every Region, with file validation", () => {
      const { template } = synth();
      template.hasResourceProperties(TRAIL, {
        IsLogging: true,
        IsMultiRegionTrail: true,
        IncludeGlobalServiceEvents: true,
        EnableLogFileValidation: true,
        IsOrganizationTrail: false,
        EventSelectors: [{ IncludeManagementEvents: true, ReadWriteType: "All" }],
        KMSKeyId: Match.absent(),
        CloudWatchLogsLogGroupArn: Match.absent(),
      });
    });

    it("lets each default be overridden", () => {
      const { template } = synth((b) =>
        b
          .isMultiRegionTrail(false)
          .includeGlobalServiceEvents(false)
          .enableFileValidation(false)
          .managementEvents(ReadWriteType.WRITE_ONLY),
      );
      template.hasResourceProperties(TRAIL, {
        IsMultiRegionTrail: false,
        IncludeGlobalServiceEvents: false,
        EnableLogFileValidation: false,
        EventSelectors: [{ IncludeManagementEvents: true, ReadWriteType: "WriteOnly" }],
      });
    });

    it("creates no CloudWatch Logs resources", () => {
      const { result, template } = synth();
      expect(result.logGroup).toBeUndefined();
      expect(result.logsRole).toBeUndefined();
      template.resourceCountIs("AWS::Logs::LogGroup", 0);
      template.resourceCountIs("AWS::IAM::Role", 0);
    });
  });

  describe("trail name", () => {
    it("derives a unique name from the stack's name and construct path", () => {
      const nameIn = (stackName: string) => {
        const stack = new Stack(new App(), "Audit", { stackName });
        compose({ trail: createTrailBuilder() }, { trail: [] }).build(stack, "System");
        return trailName(Template.fromStack(stack));
      };
      expect(nameIn("audit-dev")).toMatch(/^auditdevSystemtrail[0-9A-F]{8}$/);
      expect(nameIn("audit-prod")).toMatch(/^auditprodSystemtrail[0-9A-F]{8}$/);
    });

    it("gives the policy the derived name too", () => {
      const { template } = synth();
      expect(bucketStatements(template)[0].Condition?.StringEquals["aws:SourceArn"]).toEqual(
        trailArn(trailName(template)),
      );
    });

    it.each(["ab", "-audit", "my--trail", "my trail", "192.168.5.4", "a".repeat(129)])(
      "rejects %j",
      (name) => {
        expect(() => synth((b) => b.trailName(name))).toThrow(/TrailName/);
      },
    );
  });

  describe("created log bucket", () => {
    it("has the s3 defaults, versioned, with access logs of its own", () => {
      const { result, template } = synth();
      expect(result.bucket).toBeDefined();
      expect(result.accessLogsBucket).toBeDefined();
      template.hasResource("AWS::S3::Bucket", {
        DeletionPolicy: "Retain",
        Properties: {
          VersioningConfiguration: { Status: "Enabled" },
          LoggingConfiguration: Match.anyValue(),
          PublicAccessBlockConfiguration: { BlockPublicAcls: true, RestrictPublicBuckets: true },
          LifecycleConfiguration: {
            Rules: Match.arrayWith([
              Match.objectLike({
                Id: "ExpireTrailLogsAfter2Years",
                ExpirationInDays: 731,
                NoncurrentVersionExpiration: { NoncurrentDays: 90 },
              }),
            ]),
          },
        },
      });
    });

    it("can be configured", () => {
      const { result, template } = synth((b) =>
        b.logBucket({
          configure: (bucket) =>
            bucket.serverAccessLogs(false).removalPolicy(RemovalPolicy.DESTROY).bucketName("audit"),
        }),
      );
      expect(result.accessLogsBucket).toBeUndefined();
      template.resourceCountIs("AWS::S3::Bucket", 1);
      template.hasResourceProperties("AWS::S3::Bucket", { BucketName: "audit" });
    });

    it("can lock log files, keeping the default expiry and the trail's access", () => {
      const { template } = synth((b) =>
        b.logBucket({
          configure: (bucket) =>
            bucket.objectLockDefaultRetention(ObjectLockRetention.compliance(Duration.days(365))),
        }),
      );
      template.hasResourceProperties("AWS::S3::Bucket", {
        ObjectLockEnabled: true,
        ObjectLockConfiguration: {
          Rule: { DefaultRetention: { Mode: "COMPLIANCE", Days: 365 } },
        },
        LifecycleConfiguration: {
          Rules: Match.arrayWith([Match.objectLike({ Id: "ExpireTrailLogsAfter2Years" })]),
        },
      });
      // Object Lock is not allowed on a bucket that receives server access logs.
      template.resourcePropertiesCountIs("AWS::S3::Bucket", { ObjectLockEnabled: true }, 1);
      expect(bucketStatements(template)).toHaveLength(2);
    });

    it("lets only this trail write to it", () => {
      const { template } = synth((b) => b.trailName("audit"));
      const statements = bucketStatements(template);

      expect(statements.map((s) => s.Action)).toEqual(["s3:GetBucketAcl", "s3:PutObject"]);
      for (const statement of statements) {
        expect(statement.Condition?.StringEquals["aws:SourceArn"]).toEqual(trailArn("audit"));
      }
      expect(statements[1].Condition?.StringEquals["s3:x-amz-acl"]).toBe(
        "bucket-owner-full-control",
      );
      expect(keyPattern(statements[1])).toBe(`/AWSLogs/${TEST_ACCOUNT}/*`);
    });

    it("makes the trail wait for the bucket policy", () => {
      const { stack, result, template } = synth();
      const policyId = stack.getLogicalId(result.bucket?.policy?.node.defaultChild as CfnResource);
      template.hasResource(TRAIL, { DependsOn: Match.arrayWith([policyId]) });
    });
  });

  describe("organization trail", () => {
    it("covers the organization, and lets it write under the organization's ID", () => {
      const { stack, template } = synth((b) => b.trailName("org").organizationId(ORGANIZATION_ID));
      template.hasResourceProperties(TRAIL, { IsOrganizationTrail: true, TrailName: "org" });

      const statements = bucketStatements(template);
      expect(statements.slice(1).map(keyPattern)).toEqual([
        `/AWSLogs/${TEST_ACCOUNT}/*`,
        `/AWSLogs/${ORGANIZATION_ID}/*`,
      ]);
      for (const statement of statements) {
        expect(statement.Condition?.StringEquals["aws:SourceArn"]).toEqual(trailArn("org"));
      }
      expect(warnings(stack)).toEqual([]);
    });

    it("puts the key prefix before both paths", () => {
      const { template } = synth((b) =>
        b.organizationId(ORGANIZATION_ID).s3KeyPrefix("cloudtrail"),
      );
      template.hasResourceProperties(TRAIL, { S3KeyPrefix: "cloudtrail" });
      expect(bucketStatements(template).slice(1).map(keyPattern)).toEqual([
        `/cloudtrail/AWSLogs/${TEST_ACCOUNT}/*`,
        `/cloudtrail/AWSLogs/${ORGANIZATION_ID}/*`,
      ]);
    });

    it("takes the ID from a ref", () => {
      const { template } = synth(
        (b) => b.organizationId(ref<{ id: string }>("organization").get("id")),
        { context: { organization: { id: ORGANIZATION_ID } } },
      );
      template.hasResourceProperties(TRAIL, { IsOrganizationTrail: true });
    });

    it.each(["exampleorgid", "o-short", "o-EXAMPLEORGID", "r-exampleorgid"])("rejects %j", (id) => {
      expect(() => synth((b) => b.organizationId(id))).toThrow(/organization ID/);
    });
  });

  it("leaves a name, ID or prefix that is a token unchecked", () => {
    const token = Lazy.string({ produce: () => "resolved at synth" });
    for (const validate of Object.values(constraints.validate)) {
      expect(() => {
        validate(token);
      }).not.toThrow();
    }
  });

  it("rejects an S3 key prefix over 200 characters", () => {
    expect(() => synth((b) => b.s3KeyPrefix("a".repeat(201)))).toThrow(/S3KeyPrefix/);
  });

  describe("a log bucket of your own", () => {
    it("adds the trail's statements to a composed bucket's policy", () => {
      const stack = newStack({ env: testEnv(REGION) });
      const { trail } = compose(
        {
          archive: createBucketBuilder().serverAccessLogs(false),
          trail: createTrailBuilder()
            .trailName("audit")
            .logBucket({ bucket: ref<BucketBuilderResult>("archive").get("bucket") }),
        },
        { archive: [], trail: ["archive"] },
      ).build(stack, "System");

      expect(trail.bucket).toBeUndefined();
      const template = Template.fromStack(stack);
      template.resourceCountIs("AWS::S3::Bucket", 1);
      expect(bucketStatements(template)).toHaveLength(2);
      expect(warnings(stack)).toEqual([]);
    });

    it("names the trail's account in the policy of a bucket in another account", () => {
      const app = new App();
      const archive = new Stack(app, "Archive", {
        env: { account: "210987654321", region: REGION },
      });
      const bucket = new Bucket(archive, "Logs", { bucketName: "org-log-archive" });
      const management = new Stack(app, "Management", { env: testEnv(REGION) });
      createTrailBuilder().trailName("audit").logBucket({ bucket }).build(management, "Trail");

      Template.fromStack(management).hasResourceProperties(TRAIL, {
        S3BucketName: "org-log-archive",
      });
      const statements = bucketStatements(Template.fromStack(archive));
      expect(keyPattern(statements[1])).toBe(`/AWSLogs/${TEST_ACCOUNT}/*`);
      expect(statements[1].Condition?.StringEquals["aws:SourceArn"]).toEqual(trailArn("audit"));
    });

    it("warns when the bucket is imported", () => {
      const { stack } = synth((b, s) =>
        b.logBucket({ bucket: Bucket.fromBucketName(s, "Imported", "org-log-archive") }),
      );
      expect(warnings(stack)).toHaveLength(1);
      expect(warnings(stack)[0].message).toContain(LOG_BUCKET_NOT_GRANTED_WARNING_ID);
    });

    it("cannot be combined with configure", () => {
      expect(() =>
        synth((b, s) => b.logBucket({ bucket: new Bucket(s, "Own"), configure: (x) => x })),
      ).toThrow(/'configure' cannot be combined with 'bucket'/);
    });
  });

  describe("encryption key", () => {
    it("lets only this trail encrypt with the key", () => {
      const { template } = synth((b, s) => b.trailName("audit").encryptionKey(new Key(s, "Key")));
      template.hasResourceProperties(TRAIL, { KMSKeyId: Match.anyValue() });

      const [encrypt, decrypt, describeKey] = cloudTrailStatements(
        template,
        "AWS::KMS::Key",
        "KeyPolicy",
      );
      expect(encrypt).toMatchObject({
        Action: "kms:GenerateDataKey*",
        Resource: "*",
        Condition: {
          StringEquals: { "aws:SourceArn": trailArn("audit") },
          StringLike: {
            "kms:EncryptionContext:aws:cloudtrail:arn": {
              "Fn::Join": [
                "",
                ["arn:", { Ref: "AWS::Partition" }, `:cloudtrail:*:${TEST_ACCOUNT}:trail/*`],
              ],
            },
          },
        },
      });
      expect(decrypt.Action).toBe("kms:Decrypt");
      expect(describeKey).toMatchObject({
        Action: "kms:DescribeKey",
        Condition: { StringEquals: { "aws:SourceArn": trailArn("audit") } },
      });
    });

    it("warns when the key is imported", () => {
      const { stack } = synth((b, s) =>
        b.encryptionKey(
          Key.fromKeyArn(s, "Imported", `arn:aws:kms:${REGION}:${TEST_ACCOUNT}:key/abc`),
        ),
      );
      expect(warnings(stack)).toHaveLength(1);
      expect(warnings(stack)[0].message).toContain(TRAIL_KEY_NOT_GRANTED_WARNING_ID);
    });
  });

  describe("CloudWatch Logs", () => {
    it.each([true, {}])("creates a log group and role for %j", (config) => {
      const { result, template } = synth((b) => b.cloudWatchLogs(config));
      expect(result.logGroup).toBeDefined();
      expect(result.logsRole).toBeDefined();
      template.hasResource("AWS::Logs::LogGroup", {
        DeletionPolicy: "Retain",
        Properties: { RetentionInDays: 731 },
      });
      template.hasResourceProperties(TRAIL, {
        CloudWatchLogsLogGroupArn: Match.anyValue(),
        CloudWatchLogsRoleArn: Match.anyValue(),
      });
      template.hasResourceProperties("AWS::IAM::Policy", {
        PolicyDocument: {
          Statement: [
            {
              Action: ["logs:PutLogEvents", "logs:CreateLogStream"],
              Effect: "Allow",
              Resource: { "Fn::GetAtt": [Match.stringLikeRegexp("^TrailLogGroup"), "Arn"] },
            },
          ],
        },
      });
    });

    it("lets the log group be configured", () => {
      const { template } = synth((b) =>
        b.cloudWatchLogs({ configure: (logs) => logs.retention(RetentionDays.ONE_MONTH) }),
      );
      template.hasResourceProperties("AWS::Logs::LogGroup", { RetentionInDays: 30 });
    });

    it("delivers to a log group of your own", () => {
      const { result, template } = synth((b, s) =>
        b.cloudWatchLogs({ logGroup: new LogGroup(s, "Own") }),
      );
      expect(result.logGroup).toBeUndefined();
      expect(result.logsRole).toBeDefined();
      template.resourceCountIs("AWS::Logs::LogGroup", 1);
    });

    it("cannot combine logGroup with configure", () => {
      expect(() =>
        synth((b, s) =>
          b.cloudWatchLogs({ logGroup: new LogGroup(s, "Own"), configure: (x) => x }),
        ),
      ).toThrow(/'configure' cannot be combined with 'logGroup'/);
    });
  });

  it("tags the trail and everything created with it", () => {
    const { template } = synth((b) => b.cloudWatchLogs(true).tag("Owner", "security"));
    for (const type of [TRAIL, "AWS::S3::Bucket", "AWS::Logs::LogGroup", "AWS::IAM::Role"]) {
      const tags = tagsPerResource(template, type);
      expect(tags.length).toBeGreaterThan(0);
      for (const resource of tags) {
        expect(resource).toContainEqual({ Key: "Owner", Value: "security" });
      }
    }
  });

  it("accepts everything CDK's own props accept (type-level guard)", () => {
    assertAssignable<TrailBuilderProps["encryptionKey"], TrailProps["encryptionKey"]>();
    assertAssignable<TrailLogBucketConfig["bucket"], TrailProps["bucket"]>();
  });
});
