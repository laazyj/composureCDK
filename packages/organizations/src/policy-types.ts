/** What AWS Organizations allows for one policy type. */
export interface PolicyTypeQuotas {
  /** Most policies of the type attached directly to one root, OU or account. */
  readonly maxAttachments: number;
  /** Most characters in one policy document. */
  readonly maxCharacters: number;
  /**
   * The AWS-managed policy that takes a slot on every target.
   *
   * @default - none takes a slot
   */
  readonly managedPolicy?: string;
}

/**
 * The policy types AWS publishes quotas for, keyed by the policy's `Type`.
 * Kept in one place so a quota change is a one-line edit.
 *
 * Two values of `Type` are left out:
 * - `GUARDDUTY_POLICY`. AWS says limits apply, but gives no figures, and a
 *   guess could fail an app that AWS would accept.
 * - `NETWORK_SECURITY_DIRECTOR_POLICY`. AWS has
 *   [withdrawn it](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_network_security_director.html).
 *
 * @see https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies.html
 */
export const POLICY_TYPES = {
  SERVICE_CONTROL_POLICY: {
    maxAttachments: 10,
    maxCharacters: 10_240,
    managedPolicy: "FullAWSAccess",
  },
  RESOURCE_CONTROL_POLICY: {
    maxAttachments: 5,
    maxCharacters: 5_120,
    managedPolicy: "RCPFullAWSAccess",
  },
  DECLARATIVE_POLICY_EC2: { maxAttachments: 10, maxCharacters: 10_000 },
  BACKUP_POLICY: { maxAttachments: 10, maxCharacters: 10_000 },
  TAG_POLICY: { maxAttachments: 10, maxCharacters: 10_000 },
  CHATBOT_POLICY: { maxAttachments: 5, maxCharacters: 10_000 },
  AISERVICES_OPT_OUT_POLICY: { maxAttachments: 5, maxCharacters: 2_500 },
  SECURITYHUB_POLICY: { maxAttachments: 10, maxCharacters: 10_000 },
  INSPECTOR_POLICY: { maxAttachments: 10, maxCharacters: 10_000 },
  BEDROCK_POLICY: { maxAttachments: 10, maxCharacters: 10_000 },
  UPGRADE_ROLLOUT_POLICY: { maxAttachments: 10, maxCharacters: 10_000 },
  S3_POLICY: { maxAttachments: 10, maxCharacters: 10_000 },
} as const satisfies Record<string, PolicyTypeQuotas>;

/** The quotas for a policy `Type`, or `undefined` for one {@link POLICY_TYPES} leaves out. */
export function quotasFor(type: string): PolicyTypeQuotas | undefined {
  return Object.hasOwn(POLICY_TYPES, type)
    ? POLICY_TYPES[type as keyof typeof POLICY_TYPES]
    : undefined;
}
