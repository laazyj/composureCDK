import { FilterPattern, type IFilterPattern } from "aws-cdk-lib/aws-logs";

/**
 * The CloudTrail filter patterns behind Security Hub's CloudWatch.1 to
 * CloudWatch.14 controls, for a metric filter on a trail's log group.
 *
 * They are copied from AWS character for character. All but CloudWatch.4 and
 * CloudWatch.13 fail unless the pattern is exactly the one AWS prescribes, so
 * to match more events, add a second metric filter instead of changing one of
 * these.
 *
 * @see https://docs.aws.amazon.com/securityhub/latest/userguide/cloudwatch-controls.html
 */
export const SECURITY_HUB_FILTER_PATTERNS = {
  /** CloudWatch.1: use of the root user. */
  rootUserUsage: FilterPattern.literal(
    '{$.userIdentity.type="Root" && $.userIdentity.invokedBy NOT EXISTS && $.eventType !="AwsServiceEvent"}',
  ),

  /** CloudWatch.2: API calls denied for lack of permission. */
  unauthorizedApiCalls: FilterPattern.literal(
    '{($.errorCode="*UnauthorizedOperation") || ($.errorCode="AccessDenied*")}',
  ),

  /** CloudWatch.3: console sign-ins by an IAM user without MFA. */
  consoleSignInWithoutMfa: FilterPattern.literal(
    '{ ($.eventName = "ConsoleLogin") && ($.additionalEventData.MFAUsed != "Yes") && ($.userIdentity.type = "IAMUser") && ($.responseElements.ConsoleLogin = "Success") }',
  ),

  /**
   * CloudWatch.4: changes to IAM policies. It leaves out changes to roles, users
   * and credentials: see `IAM_IDENTITY_CHANGES_FILTER_PATTERN`.
   */
  iamPolicyChanges: FilterPattern.literal(
    "{($.eventSource=iam.amazonaws.com) && (($.eventName=DeleteGroupPolicy) || ($.eventName=DeleteRolePolicy) || ($.eventName=DeleteUserPolicy) || ($.eventName=PutGroupPolicy) || ($.eventName=PutRolePolicy) || ($.eventName=PutUserPolicy) || ($.eventName=CreatePolicy) || ($.eventName=DeletePolicy) || ($.eventName=CreatePolicyVersion) || ($.eventName=DeletePolicyVersion) || ($.eventName=AttachRolePolicy) || ($.eventName=DetachRolePolicy) || ($.eventName=AttachUserPolicy) || ($.eventName=DetachUserPolicy) || ($.eventName=AttachGroupPolicy) || ($.eventName=DetachGroupPolicy))}",
  ),

  /** CloudWatch.5: trails created, changed, deleted, started or stopped. */
  cloudTrailChanges: FilterPattern.literal(
    "{($.eventName=CreateTrail) || ($.eventName=UpdateTrail) || ($.eventName=DeleteTrail) || ($.eventName=StartLogging) || ($.eventName=StopLogging)}",
  ),

  /** CloudWatch.6: failed console sign-ins. */
  consoleSignInFailures: FilterPattern.literal(
    '{($.eventName=ConsoleLogin) && ($.errorMessage="Failed authentication")}',
  ),

  /** CloudWatch.7: customer managed keys disabled or scheduled for deletion. */
  kmsKeyDisabledOrDeleted: FilterPattern.literal(
    "{($.eventSource=kms.amazonaws.com) && (($.eventName=DisableKey) || ($.eventName=ScheduleKeyDeletion))}",
  ),

  /** CloudWatch.8: changes to S3 bucket policies, ACLs, CORS, lifecycle and replication. */
  s3BucketPolicyChanges: FilterPattern.literal(
    "{($.eventSource=s3.amazonaws.com) && (($.eventName=PutBucketAcl) || ($.eventName=PutBucketPolicy) || ($.eventName=PutBucketCors) || ($.eventName=PutBucketLifecycle) || ($.eventName=PutBucketReplication) || ($.eventName=DeleteBucketPolicy) || ($.eventName=DeleteBucketCors) || ($.eventName=DeleteBucketLifecycle) || ($.eventName=DeleteBucketReplication))}",
  ),

  /** CloudWatch.9: changes to AWS Config recording and delivery. */
  configChanges: FilterPattern.literal(
    "{($.eventSource=config.amazonaws.com) && (($.eventName=StopConfigurationRecorder) || ($.eventName=DeleteDeliveryChannel) || ($.eventName=PutDeliveryChannel) || ($.eventName=PutConfigurationRecorder))}",
  ),

  /** CloudWatch.10: changes to security groups. */
  securityGroupChanges: FilterPattern.literal(
    "{($.eventName=AuthorizeSecurityGroupIngress) || ($.eventName=AuthorizeSecurityGroupEgress) || ($.eventName=RevokeSecurityGroupIngress) || ($.eventName=RevokeSecurityGroupEgress) || ($.eventName=CreateSecurityGroup) || ($.eventName=DeleteSecurityGroup)}",
  ),

  /** CloudWatch.11: changes to network ACLs. */
  networkAclChanges: FilterPattern.literal(
    "{($.eventName=CreateNetworkAcl) || ($.eventName=CreateNetworkAclEntry) || ($.eventName=DeleteNetworkAcl) || ($.eventName=DeleteNetworkAclEntry) || ($.eventName=ReplaceNetworkAclEntry) || ($.eventName=ReplaceNetworkAclAssociation)}",
  ),

  /** CloudWatch.12: changes to customer and internet gateways. */
  networkGatewayChanges: FilterPattern.literal(
    "{($.eventName=CreateCustomerGateway) || ($.eventName=DeleteCustomerGateway) || ($.eventName=AttachInternetGateway) || ($.eventName=CreateInternetGateway) || ($.eventName=DeleteInternetGateway) || ($.eventName=DetachInternetGateway)}",
  ),

  /** CloudWatch.13: changes to route tables. */
  routeTableChanges: FilterPattern.literal(
    "{($.eventSource=ec2.amazonaws.com) && (($.eventName=CreateRoute) || ($.eventName=CreateRouteTable) || ($.eventName=ReplaceRoute) || ($.eventName=ReplaceRouteTableAssociation) || ($.eventName=DeleteRouteTable) || ($.eventName=DeleteRoute) || ($.eventName=DisassociateRouteTable))}",
  ),

  /** CloudWatch.14: changes to VPCs, VPC peering and ClassicLink. */
  vpcChanges: FilterPattern.literal(
    "{($.eventName=CreateVpc) || ($.eventName=DeleteVpc) || ($.eventName=ModifyVpcAttribute) || ($.eventName=AcceptVpcPeeringConnection) || ($.eventName=CreateVpcPeeringConnection) || ($.eventName=DeleteVpcPeeringConnection) || ($.eventName=RejectVpcPeeringConnection) || ($.eventName=AttachClassicLinkVpc) || ($.eventName=DetachClassicLinkVpc) || ($.eventName=DisableVpcClassicLink) || ($.eventName=EnableVpcClassicLink)}",
  ),
} as const satisfies Record<string, IFilterPattern>;
