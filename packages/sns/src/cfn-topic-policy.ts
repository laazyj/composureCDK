import { CfnResource } from "aws-cdk-lib";
import { CfnTopicInlinePolicy, CfnTopicPolicy } from "aws-cdk-lib/aws-sns";
import type { IConstruct } from "constructs";

/** Narrows to an `AWS::SNS::TopicPolicy` L1 without `instanceof` — see ADR-0007/ADR-0011. */
export function isCfnTopicPolicy(node: IConstruct | undefined): node is CfnTopicPolicy {
  return (
    node !== undefined &&
    CfnResource.isCfnResource(node) &&
    node.cfnResourceType === CfnTopicPolicy.CFN_RESOURCE_TYPE_NAME
  );
}

/** Narrows to an `AWS::SNS::TopicInlinePolicy` L1 without `instanceof` — see ADR-0007/ADR-0011. */
export function isCfnTopicInlinePolicy(node: IConstruct): node is CfnTopicInlinePolicy {
  return (
    CfnResource.isCfnResource(node) &&
    node.cfnResourceType === CfnTopicInlinePolicy.CFN_RESOURCE_TYPE_NAME
  );
}
