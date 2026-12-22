import { expect, it } from "vitest";
import { POLICY_TYPES } from "../src/policy-types.js";

// Each figure is written out, so changing one in the source fails here.
it("POLICY_TYPES holds AWS's quotas for each type", () => {
  const declarative = { maxAttachments: 10, maxCharacters: 10_000 };
  expect(POLICY_TYPES).toEqual({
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
    DECLARATIVE_POLICY_EC2: declarative,
    BACKUP_POLICY: declarative,
    TAG_POLICY: declarative,
    CHATBOT_POLICY: { maxAttachments: 5, maxCharacters: 10_000 },
    AISERVICES_OPT_OUT_POLICY: { maxAttachments: 5, maxCharacters: 2_500 },
    SECURITYHUB_POLICY: declarative,
    INSPECTOR_POLICY: declarative,
    BEDROCK_POLICY: declarative,
    UPGRADE_ROLLOUT_POLICY: declarative,
    S3_POLICY: declarative,
  });
});
