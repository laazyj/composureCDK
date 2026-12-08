import { charSets } from "./char-sets.js";
import { stringConstraint, validateString } from "./string-constraint.js";

/**
 * A CloudFormation logical ID: letters and digits, at most 255 of them. CDK
 * treats an empty override as none, so the minimum is one.
 */
const LOGICAL_ID = stringConstraint({
  name: "CloudFormation logical ID",
  charClass: charSets.ALNUM,
  minLength: 1,
  maxLength: 255,
  allowed: "letters and digits",
  source:
    "https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/resources-section-structure.html",
});

/** Validates a CloudFormation logical ID against {@link LOGICAL_ID}. @throws on invalid input. */
export function validateLogicalId(value: string): void {
  validateString(value, LOGICAL_ID);
}
