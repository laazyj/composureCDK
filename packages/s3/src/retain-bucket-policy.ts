import { Aspects, CfnDeletionPolicy, type CfnResource } from "aws-cdk-lib";
import { type Bucket, type CfnBucket } from "aws-cdk-lib/aws-s3";
import { type IConstruct } from "constructs";

/**
 * Keeps a retained bucket's policy along with the bucket.
 *
 * CDK gives a bucket's policy CloudFormation's default deletion policy, whatever
 * the bucket's own. So when a retained bucket leaves a template, CloudFormation
 * keeps the bucket and its objects but deletes the policy, and with it the
 * `enforceSSL` deny. When the bucket is retained, its policy takes the
 * bucket's deletion and update-replace policies.
 *
 * An aspect, so it sees the removal policy the bucket ends up with, after a
 * property injector or a later `applyRemovalPolicy`, and a policy created
 * after the build.
 */
export function retainPolicyWithBucket(bucket: Bucket): void {
  const { cfnOptions: bucketOptions } = bucket.node.defaultChild as CfnBucket;
  Aspects.of(bucket).add({
    visit(node: IConstruct): void {
      if (node !== bucket || !bucket.policy) return;
      const { deletionPolicy, updateReplacePolicy } = bucketOptions;
      if (
        deletionPolicy !== CfnDeletionPolicy.RETAIN &&
        deletionPolicy !== CfnDeletionPolicy.RETAIN_EXCEPT_ON_CREATE
      ) {
        return;
      }
      const { cfnOptions } = bucket.policy.node.defaultChild as CfnResource;
      cfnOptions.deletionPolicy = deletionPolicy;
      cfnOptions.updateReplacePolicy = updateReplacePolicy;
    },
  });
}
