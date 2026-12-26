import { Token, Tokenization } from "aws-cdk-lib";
import { type DeclarativePolicyContent, declarativePolicyContent } from "./content.js";

/**
 * Options for {@link ec2}. The values are AWS's own. An attribute left out is
 * not in the policy, so it keeps what a parent policy or the account sets.
 */
export interface Ec2PolicyOptions {
  /**
   * Whether AMIs can be shared publicly. `"block_new_sharing"` leaves AMIs
   * that are already public as they are.
   *
   * @default - not set by this policy
   */
  readonly imageBlockPublicAccess?: "block_new_sharing" | "unblocked";
  /**
   * Whether EBS snapshots can be shared publicly. `"block_all_sharing"` also
   * makes snapshots that are already public private; `"block_new_sharing"`
   * leaves them public.
   *
   * @default - not set by this policy
   */
  readonly snapshotBlockPublicAccess?: "block_all_sharing" | "block_new_sharing" | "unblocked";
  /**
   * Whether the EC2 serial console can be used.
   *
   * @default - not set by this policy
   */
  readonly serialConsoleAccess?: "enabled" | "disabled";
  /**
   * The instance metadata service (IMDS) settings new instances launch with.
   *
   * @default - not set by this policy
   */
  readonly instanceMetadataDefaults?: Ec2InstanceMetadataDefaults;
  /**
   * VPC Block Public Access, which cuts VPCs off from the internet. **It can
   * break running workloads**, so read each mode before turning it on.
   *
   * @default - not set by this policy
   */
  readonly vpcBlockPublicAccess?: Ec2VpcBlockPublicAccess;
  /**
   * What users see when the policy blocks a request. It can hold a link, for
   * example to a page on how to ask for an exception. Leave out anything
   * sensitive.
   *
   * @default - AWS's own message
   */
  readonly exceptionMessage?: string;
}

/**
 * Instance metadata defaults, for {@link Ec2PolicyOptions}. `"no_preference"`
 * leaves a setting to other defaults, such as the AMI's.
 */
export interface Ec2InstanceMetadataDefaults {
  /**
   * `"required"` allows IMDSv2 only; `"optional"` allows IMDSv1 too. Check
   * that nothing still calls IMDSv1 before you require IMDSv2.
   *
   * @default - not set by this policy
   */
  readonly httpTokens?: "required" | "optional" | "no_preference";
  /**
   * `"enabled"` makes a launch that allows IMDSv1 fail, as does turning
   * IMDSv1 on for an existing instance. Without `httpTokens: "required"`,
   * launches fail unless IMDSv1 is turned off in the launch itself or the AMI.
   *
   * @default - not set by this policy
   */
  readonly httpTokensEnforced?: "enabled" | "disabled" | "no_preference";
  /**
   * How many network hops a metadata token can travel: a whole number up to
   * 64, or -1 for no preference. AWS recommends at least 2 when `httpTokens`
   * is `"required"`.
   *
   * @default - not set by this policy
   */
  readonly httpPutResponseHopLimit?: number;
  /**
   * Whether the metadata service can be reached at all.
   *
   * @default - not set by this policy
   */
  readonly httpEndpoint?: "enabled" | "disabled" | "no_preference";
  /**
   * Whether an instance can read its own tags from the metadata service.
   *
   * @default - not set by this policy
   */
  readonly instanceMetadataTags?: "enabled" | "disabled" | "no_preference";
}

/** VPC Block Public Access settings, for {@link Ec2PolicyOptions}. */
export interface Ec2VpcBlockPublicAccess {
  /**
   * What to block.
   *
   * - `"block_bidirectional"` blocks all traffic through internet gateways
   *   and egress-only internet gateways, so workloads lose internet egress.
   * - `"block_ingress"` allows only traffic through NAT gateways and
   *   egress-only internet gateways.
   * - `"off"` blocks nothing.
   *
   * @default - not set by this policy
   */
  readonly mode?: "block_bidirectional" | "block_ingress" | "off";
  /**
   * Whether an account can exempt a VPC or subnet from the mode. Set it along
   * with `mode`: AWS doesn't say what leaving it out means.
   *
   * @default - not set by this policy
   */
  readonly exclusionsAllowed?: "enabled" | "disabled";
}

/**
 * Content for an EC2 policy (`DECLARATIVE_POLICY_EC2`), which sets EC2, VPC
 * and EBS account attributes that the accounts then can't change.
 *
 * The policy holds only what you set: nothing is on by default.
 *
 * @throws If nothing is set, or the hop limit is out of range.
 *
 * @example
 * ```ts
 * declarative.ec2({
 *   imageBlockPublicAccess: "block_new_sharing",
 *   snapshotBlockPublicAccess: "block_all_sharing",
 *   serialConsoleAccess: "disabled",
 *   instanceMetadataDefaults: { httpTokens: "required", httpPutResponseHopLimit: 2 },
 * });
 * ```
 *
 * @see https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ec2_syntax.html
 */
export function ec2(options: Ec2PolicyOptions): DeclarativePolicyContent {
  const { instanceMetadataDefaults: imds = {}, vpcBlockPublicAccess: vpc = {} } = options;

  const attributes = settings({
    image_block_public_access: settings({ state: assign(options.imageBlockPublicAccess) }),
    snapshot_block_public_access: settings({ state: assign(options.snapshotBlockPublicAccess) }),
    serial_console_access: settings({ status: assign(options.serialConsoleAccess) }),
    instance_metadata_defaults: settings({
      http_tokens: assign(imds.httpTokens),
      http_tokens_enforced: assign(imds.httpTokensEnforced),
      http_put_response_hop_limit: assign(hopLimit(imds.httpPutResponseHopLimit)),
      http_endpoint: assign(imds.httpEndpoint),
      instance_metadata_tags: assign(imds.instanceMetadataTags),
    }),
    vpc_block_public_access: settings({
      internet_gateway_block: settings({
        mode: assign(vpc.mode),
        exclusions_allowed: assign(vpc.exclusionsAllowed),
      }),
    }),
    exception_message: assign(options.exceptionMessage),
  });
  if (attributes === undefined) {
    throw new Error("declarative.ec2: nothing is set, so the policy would do nothing.");
  }
  return declarativePolicyContent("DECLARATIVE_POLICY_EC2", { ec2_attributes: attributes });
}

/** A `@@assign` of `value`, or `undefined` when it isn't set, for {@link settings} to drop. */
function assign(value: string | undefined): object | undefined {
  return value === undefined ? undefined : { "@@assign": value };
}

/**
 * The entries that are set, or `undefined` when none is, so a group nested in
 * another group is dropped with them instead of being sent empty.
 */
function settings(entries: Record<string, object | undefined>): Record<string, object> | undefined {
  const set = Object.entries(entries).filter(
    (entry): entry is [string, object] => entry[1] !== undefined,
  );
  return set.length === 0 ? undefined : Object.fromEntries(set);
}

/** The hop limit as a string, which is how AWS's example writes it. A token isn't checked. */
function hopLimit(value: number | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!Token.isUnresolved(value) && !(Number.isInteger(value) && value >= -1 && value <= 64)) {
    throw new Error(
      `declarative.ec2: httpPutResponseHopLimit must be a whole number from -1 to 64 ` +
        `(got ${String(value)}). ` +
        `See https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ec2_syntax.html.`,
    );
  }
  return Tokenization.stringifyNumber(value);
}
