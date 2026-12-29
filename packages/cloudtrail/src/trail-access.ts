import { Annotations, Stack } from "aws-cdk-lib";
import { PolicyStatement, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import type { IKey } from "aws-cdk-lib/aws-kms";
import type { IBucket } from "aws-cdk-lib/aws-s3";
import type { IConstruct } from "constructs";

/**
 * Warning emitted when the log bucket was not created in this app, so its
 * policy cannot be added to. CloudTrail rejects a trail whose bucket policy
 * does not let it write. Acknowledge it with
 * `Annotations.of(scope).acknowledgeWarning(LOG_BUCKET_NOT_GRANTED_WARNING_ID)`
 * once the bucket's policy allows the trail.
 */
export const LOG_BUCKET_NOT_GRANTED_WARNING_ID = "@composurecdk/cloudtrail:log-bucket-not-granted";

/**
 * Warning emitted when the trail's KMS key was not created in this app, so its
 * key policy cannot be added to. Without the grant CloudTrail cannot deliver
 * logs. Acknowledge it with
 * `Annotations.of(scope).acknowledgeWarning(TRAIL_KEY_NOT_GRANTED_WARNING_ID)`
 * once the key policy allows the trail.
 */
export const TRAIL_KEY_NOT_GRANTED_WARNING_ID = "@composurecdk/cloudtrail:trail-key-not-granted";

const README = "https://github.com/laazyj/composureCDK/blob/main/packages/cloudtrail/README.md";

const cloudTrail = () => new ServicePrincipal("cloudtrail.amazonaws.com");

/** The trail as the policies that let it deliver need to name it. */
export interface TrailIdentity {
  readonly trailArn: string;
  /** @default - the trail covers one account */
  readonly organizationId?: string;
  /** @default - log files are at the bucket's root */
  readonly s3KeyPrefix?: string;
}

/**
 * Lets the trail, and no other, write to its log bucket: the policy AWS
 * documents, with `aws:SourceArn` on every statement.
 *
 * An organization trail keeps the account's own path as well as the
 * organization's, so it can still deliver if it is turned back into an account
 * trail.
 *
 * @see https://docs.aws.amazon.com/awscloudtrail/latest/userguide/create-s3-bucket-policy-for-cloudtrail.html
 */
export function grantLogDelivery(scope: IConstruct, bucket: IBucket, trail: TrailIdentity): void {
  const { trailArn, organizationId, s3KeyPrefix } = trail;
  const root = `${s3KeyPrefix ? `${s3KeyPrefix}/` : ""}AWSLogs`;
  const write = (sid: string, owner: string) =>
    new PolicyStatement({
      sid,
      principals: [cloudTrail()],
      actions: ["s3:PutObject"],
      resources: [bucket.arnForObjects(`${root}/${owner}/*`)],
      conditions: {
        StringEquals: {
          "s3:x-amz-acl": "bucket-owner-full-control",
          "aws:SourceArn": trailArn,
        },
      },
    });

  const statements = [
    new PolicyStatement({
      sid: "AWSCloudTrailAclCheck",
      principals: [cloudTrail()],
      actions: ["s3:GetBucketAcl"],
      resources: [bucket.bucketArn],
      conditions: { StringEquals: { "aws:SourceArn": trailArn } },
    }),
    write("AWSCloudTrailWrite", Stack.of(scope).account),
    ...(organizationId === undefined
      ? []
      : [write("AWSCloudTrailOrganizationWrite", organizationId)]),
  ];

  const added = statements.map((s) => bucket.addToResourcePolicy(s).statementAdded);
  if (added.includes(false)) {
    Annotations.of(scope).addWarningV2(
      LOG_BUCKET_NOT_GRANTED_WARNING_ID,
      `The trail's log bucket was not created in this app, so its bucket policy cannot be changed ` +
        `here. Let the trail write to it in that policy, or the deploy fails. ` +
        `See ${README}#a-bucket-of-your-own.`,
    );
  }
}

/**
 * Lets the trail encrypt its log and digest files with `key`: the three
 * statements AWS documents as required. `kms:Decrypt` carries no condition
 * there, and none here.
 *
 * @see https://docs.aws.amazon.com/awscloudtrail/latest/userguide/create-kms-key-policy-for-cloudtrail.html
 */
export function grantKeyUse(scope: IConstruct, key: IKey, trail: TrailIdentity): void {
  const sourceArn = { "aws:SourceArn": trail.trailArn };
  const statements = [
    new PolicyStatement({
      sid: "AllowCloudTrailEncryptLogs",
      principals: [cloudTrail()],
      actions: ["kms:GenerateDataKey*"],
      resources: ["*"],
      conditions: {
        StringEquals: sourceArn,
        StringLike: {
          "kms:EncryptionContext:aws:cloudtrail:arn": Stack.of(scope).formatArn({
            service: "cloudtrail",
            region: "*",
            resource: "trail",
            resourceName: "*",
          }),
        },
      },
    }),
    new PolicyStatement({
      sid: "AllowCloudTrailDecryptTrail",
      principals: [cloudTrail()],
      actions: ["kms:Decrypt"],
      resources: ["*"],
    }),
    new PolicyStatement({
      sid: "AllowCloudTrailDescribeKey",
      principals: [cloudTrail()],
      actions: ["kms:DescribeKey"],
      resources: ["*"],
      conditions: { StringEquals: sourceArn },
    }),
  ];

  const added = statements.map((s) => key.addToResourcePolicy(s, true).statementAdded);
  if (added.includes(false)) {
    Annotations.of(scope).addWarningV2(
      TRAIL_KEY_NOT_GRANTED_WARNING_ID,
      `The trail's KMS key was not created in this app, so its key policy cannot be changed here. ` +
        `Let CloudTrail use the key in that policy, or logs are not delivered. ` +
        `See ${README}#kms-encryption.`,
    );
  }
}
