import { FilterPattern, type IFilterPattern } from "aws-cdk-lib/aws-logs";

const EVENTS = [
  // Roles
  "CreateRole",
  "DeleteRole",
  "UpdateAssumeRolePolicy",
  "PutRolePermissionsBoundary",
  "DeleteRolePermissionsBoundary",
  // Users and group membership
  "CreateUser",
  "DeleteUser",
  "PutUserPermissionsBoundary",
  "DeleteUserPermissionsBoundary",
  "AddUserToGroup",
  "RemoveUserFromGroup",
  // Credentials
  "CreateAccessKey",
  "UpdateAccessKey",
  "DeleteAccessKey",
  "CreateLoginProfile",
  "UpdateLoginProfile",
  "DeleteLoginProfile",
  "DeactivateMFADevice",
  // Identity providers
  "CreateSAMLProvider",
  "UpdateSAMLProvider",
  "DeleteSAMLProvider",
  "CreateOpenIDConnectProvider",
  "DeleteOpenIDConnectProvider",
  "AddClientIDToOpenIDConnectProvider",
  // The one policy change CloudWatch.4 leaves out
  "SetDefaultPolicyVersion",
];

/**
 * Matches CloudTrail events that change who can get into an account: roles and
 * their trust policies, users, access keys, console passwords and identity
 * providers. It has no event in common with
 * `SECURITY_HUB_FILTER_PATTERNS.iamPolicyChanges`, so use a metric filter for
 * each to cover both.
 *
 * This is ComposureCDK's own list, not one AWS prescribes. It nearly fills the
 * 1,024 characters a pattern can have, so it leaves out rarer changes, such as
 * SSH keys and service-specific credentials. The list can change between
 * releases, as IAM adds actions.
 *
 * @see https://docs.aws.amazon.com/IAM/latest/APIReference/API_Operations.html
 */
export const IAM_IDENTITY_CHANGES_FILTER_PATTERN: IFilterPattern = FilterPattern.literal(
  `{($.eventSource=iam.amazonaws.com) && (${EVENTS.map((name) => `($.eventName=${name})`).join(" || ")})}`,
);
