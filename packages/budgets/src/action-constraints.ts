import { type StringConstraint, validateString } from "@composurecdk/cloudformation";

/*
 * The AWS-property constraints on a budget action's definition (ADR-0010).
 * The package's `constraints` namespace is their public surface; the
 * constraint definitions stay module-private.
 */

const SCP_POLICY_ID: StringConstraint = {
  name: "Budgets action SCP PolicyId",
  pattern: /^p-[0-9a-zA-Z_]{8,128}$/,
  allowed: '"p-" followed by 8 to 128 letters, digits or underscores',
  source:
    "https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-budgets-budgetsaction-scpactiondefinition.html",
};

// Copied from @composurecdk/organizations (src/target.ts), which this package
// does not depend on: the bodies of the root, OU and account ID formats.
const ROOT_BODY = "r-[0-9a-z]{4,32}";
const OU_BODY = "ou-[0-9a-z]{4,32}-[a-z0-9]{8,32}";
const ACCOUNT_BODY = "\\d{12}";
const ROOT_ID = new RegExp(`^${ROOT_BODY}$`);
const OU_ID = new RegExp(`^${OU_BODY}$`);

const SCP_TARGET_ID: StringConstraint = {
  name: "Budgets action SCP target ID",
  pattern: new RegExp(`^(?:${ROOT_BODY}|${OU_BODY}|${ACCOUNT_BODY})$`),
  allowed: 'a root ID ("r-…"), an organizational unit ID ("ou-…-…") or a 12-digit account ID',
  source: "https://docs.aws.amazon.com/organizations/latest/APIReference/API_AttachPolicy.html",
};

const IAM_POLICY_ARN: StringConstraint = {
  name: "Budgets action IAM PolicyArn",
  pattern:
    /^arn:aws(-eusc|-cn|-us-gov|-iso|-iso-[a-z])?:iam::(\d{12}|aws):policy(\/[\u0021-\u007F]+\/|\/)[\w+=,.@-]+$/,
  minLength: 25,
  maxLength: 684,
  allowed: "an IAM managed policy ARN",
  source:
    "https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-budgets-budgetsaction-iamactiondefinition.html",
};

const SSM_REGION: StringConstraint = {
  name: "Budgets action SSM Region",
  pattern: /^\w{2,4}-\w+(-\w+)?-\d$/,
  minLength: 9,
  maxLength: 20,
  allowed: 'a Region name such as "eu-west-2"',
  source:
    "https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-budgets-budgetsaction-ssmactiondefinition.html",
};

/** Validates the ID of the SCP a budget action applies. @throws on invalid input. */
export function validateScpPolicyId(value: string): void {
  validateString(value, SCP_POLICY_ID);
}

/** Validates an SCP budget action's target ID. @throws on invalid input. */
export function validateScpTargetId(value: string): void {
  validateString(value, SCP_TARGET_ID);
}

/** Validates the ARN of the policy an IAM budget action attaches. @throws on invalid input. */
export function validateIamPolicyArn(value: string): void {
  validateString(value, IAM_POLICY_ARN);
}

/** Validates the Region of an SSM budget action. @throws on invalid input. */
export function validateSsmRegion(value: string): void {
  validateString(value, SSM_REGION);
}

/**
 * The kind of a target {@link validateScpTargetId} accepted, named as in its
 * Organizations ARN (`…:root/…`, `…:ou/…`, `…:account/…`).
 */
export function scpTargetKind(targetId: string): "root" | "ou" | "account" {
  if (ROOT_ID.test(targetId)) return "root";
  if (OU_ID.test(targetId)) return "ou";
  return "account";
}
