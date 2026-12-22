import {
  type StringConstraint,
  stringConstraint,
  validateString,
} from "@composurecdk/cloudformation";

/** The CloudFormation reference for `AWS::Organizations::OrganizationalUnit`. */
export const ORGANIZATIONAL_UNIT_SOURCE =
  "https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-organizations-organizationalunit.html";

const ORGANIZATIONAL_UNIT_NAME: StringConstraint = stringConstraint({
  name: "Organizations organizational unit Name",
  charClass: "\\s\\S",
  minLength: 1,
  maxLength: 128,
  allowed: "1 to 128 characters",
  source: ORGANIZATIONAL_UNIT_SOURCE,
});

/** Validates an organizational unit's name. @throws on invalid input. */
export function validateOrganizationalUnitName(value: string): void {
  validateString(value, ORGANIZATIONAL_UNIT_NAME);
}
