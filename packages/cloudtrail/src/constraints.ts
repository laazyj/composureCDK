import { type StringConstraint, validateString } from "@composurecdk/cloudformation";

/** @internal */
export const TRAIL_NAME_MAX_LENGTH = 128;

// A format, not a character class: the ends are narrower than the middle, and
// separators may not touch. So it is a pattern, not a stringConstraint(). The
// lookahead rejects IP addresses.
const TRAIL_NAME: StringConstraint = {
  name: "CloudTrail Trail TrailName",
  pattern: /^(?!\d{1,3}(?:\.\d{1,3}){3}$)[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*$/,
  minLength: 3,
  maxLength: TRAIL_NAME_MAX_LENGTH,
  allowed:
    "ASCII letters, digits, and single ., _ or - between them (not first, last or next to each other), and not an IP address",
  source:
    "https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-trail-naming-requirements.html",
};

const S3_KEY_PREFIX: StringConstraint = {
  name: "CloudTrail Trail S3KeyPrefix",
  pattern: /^[\s\S]*$/,
  maxLength: 200,
  allowed: "any characters, at most 200",
  source:
    "https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/aws-resource-cloudtrail-trail.html",
};

const ORGANIZATION_ID: StringConstraint = {
  name: "AWS Organizations organization ID",
  pattern: /^o-[a-z0-9]{10,32}$/,
  allowed: '"o-" followed by 10 to 32 lowercase letters or digits',
  source: "https://docs.aws.amazon.com/organizations/latest/APIReference/API_Organization.html",
};

/** Validates a trail name. @throws on invalid input. */
export function validateTrailName(value: string): void {
  validateString(value, TRAIL_NAME);
}

/** Validates the S3 key prefix of a trail's log files. @throws on invalid input. */
export function validateS3KeyPrefix(value: string): void {
  validateString(value, S3_KEY_PREFIX);
}

/** Validates an AWS Organizations organization ID (`o-…`). @throws on invalid input. */
export function validateOrganizationId(value: string): void {
  validateString(value, ORGANIZATION_ID);
}
