import { describe, expect, it } from "vitest";
import { CfnParameter } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { newStack } from "@composurecdk/cdk-testing";
import {
  createDeclarativePolicyBuilder,
  declarative,
  type DeclarativePolicyContent,
} from "../src/index.js";

/** The policy's `Content` as CloudFormation receives it. */
function synthContent(content: DeclarativePolicyContent, stack = newStack()): unknown {
  createDeclarativePolicyBuilder().name("P").content(content).detached().build(stack, "Policy");
  const [policy] = Object.values(
    Template.fromStack(stack).findResources("AWS::Organizations::Policy"),
  );
  return (policy as { Properties: { Content: unknown } }).Properties.Content;
}

describe("declarative.s3", () => {
  it.each(["all", "none"] as const)("assigns %s to all four settings at once", (value) => {
    const content = declarative.s3({ blockPublicAccess: value });
    expect(content.type).toBe("S3_POLICY");
    expect(content.document).toEqual({
      s3_attributes: { public_access_block_configuration: { "@@assign": value } },
    });
  });
});

describe("declarative.ec2", () => {
  it("writes every attribute in AWS's syntax", () => {
    const content = declarative.ec2({
      imageBlockPublicAccess: "block_new_sharing",
      snapshotBlockPublicAccess: "block_all_sharing",
      serialConsoleAccess: "disabled",
      instanceMetadataDefaults: {
        httpTokens: "required",
        httpTokensEnforced: "enabled",
        httpPutResponseHopLimit: 2,
        httpEndpoint: "enabled",
        instanceMetadataTags: "no_preference",
      },
      vpcBlockPublicAccess: { mode: "block_ingress", exclusionsAllowed: "enabled" },
      exceptionMessage: "Blocked. See https://wiki.example.com/ec2",
    });

    expect(content.type).toBe("DECLARATIVE_POLICY_EC2");
    expect(synthContent(content)).toEqual({
      ec2_attributes: {
        image_block_public_access: { state: { "@@assign": "block_new_sharing" } },
        snapshot_block_public_access: { state: { "@@assign": "block_all_sharing" } },
        serial_console_access: { status: { "@@assign": "disabled" } },
        instance_metadata_defaults: {
          http_tokens: { "@@assign": "required" },
          http_tokens_enforced: { "@@assign": "enabled" },
          // A string, as in AWS's example.
          http_put_response_hop_limit: { "@@assign": "2" },
          http_endpoint: { "@@assign": "enabled" },
          instance_metadata_tags: { "@@assign": "no_preference" },
        },
        vpc_block_public_access: {
          internet_gateway_block: {
            mode: { "@@assign": "block_ingress" },
            exclusions_allowed: { "@@assign": "enabled" },
          },
        },
        exception_message: { "@@assign": "Blocked. See https://wiki.example.com/ec2" },
      },
    });
  });

  it("leaves out what isn't set, and a group with nothing set", () => {
    const { document } = declarative.ec2({
      serialConsoleAccess: "disabled",
      instanceMetadataDefaults: { httpTokens: undefined },
      vpcBlockPublicAccess: {},
    });
    expect(document).toEqual({
      ec2_attributes: { serial_console_access: { status: { "@@assign": "disabled" } } },
    });
    expect(Object.keys(document.ec2_attributes as object)).toEqual(["serial_console_access"]);
  });

  it.each([
    {},
    { imageBlockPublicAccess: undefined },
    { instanceMetadataDefaults: {}, vpcBlockPublicAccess: {} },
  ])("throws when nothing is set: %j", (options) => {
    expect(() => declarative.ec2(options)).toThrow(/declarative\.ec2: nothing is set/);
  });

  describe("httpPutResponseHopLimit", () => {
    const withHops = (hops: number) =>
      declarative.ec2({ instanceMetadataDefaults: { httpPutResponseHopLimit: hops } });

    it.each([-1, 64])("accepts %d", (hops) => {
      expect(JSON.stringify(withHops(hops).document)).toContain(`{"@@assign":"${String(hops)}"}`);
    });

    it.each([-2, 65, 1.5, NaN])("rejects %d", (hops) => {
      expect(() => withHops(hops)).toThrow(/a whole number from -1 to 64/);
    });

    it("passes a token through unchecked", () => {
      const stack = newStack();
      const hops = new CfnParameter(stack, "Hops", { type: "Number" });
      expect(synthContent(withHops(hops.valueAsNumber), stack)).toEqual({
        ec2_attributes: {
          instance_metadata_defaults: {
            http_put_response_hop_limit: { "@@assign": { Ref: "Hops" } },
          },
        },
      });
    });
  });
});

describe("declarative.aiServicesOptOut", () => {
  const LOCK = { "@@operators_allowed_for_child_policies": ["@@none"] };

  it("opts every service out and locks it, as AWS's root example does", () => {
    const content = declarative.aiServicesOptOut();
    expect(content.type).toBe("AISERVICES_OPT_OUT_POLICY");
    expect(synthContent(content)).toEqual({
      services: {
        ...LOCK,
        default: { ...LOCK, opt_out_policy: { ...LOCK, "@@assign": "optOut" } },
      },
    });
  });

  it("opts named services in alongside the default", () => {
    expect(declarative.aiServicesOptOut({ optIn: ["lex"] }).document).toEqual({
      services: {
        ...LOCK,
        default: { ...LOCK, opt_out_policy: { ...LOCK, "@@assign": "optOut" } },
        lex: { ...LOCK, opt_out_policy: { ...LOCK, "@@assign": "optIn" } },
      },
    });
  });

  it("lets child policies add services, but not change the named ones", () => {
    // AWS's second example.
    expect(declarative.aiServicesOptOut({ childOverrides: "unlisted-services" }).document).toEqual({
      services: { default: { ...LOCK, opt_out_policy: { ...LOCK, "@@assign": "optOut" } } },
    });
  });

  it("writes no lock when child policies can change anything", () => {
    expect(
      declarative.aiServicesOptOut({
        optOut: ["rekognition"],
        optIn: ["lex"],
        childOverrides: "any",
      }).document,
    ).toEqual({
      services: {
        rekognition: { opt_out_policy: { "@@assign": "optOut" } },
        lex: { opt_out_policy: { "@@assign": "optIn" } },
      },
    });
  });

  it("writes a child policy that only opts a service in", () => {
    const { document } = declarative.aiServicesOptOut({ optOut: [], optIn: ["lex"] });
    expect(document.services).not.toHaveProperty("default");
    expect(document.services).toHaveProperty(["lex", "opt_out_policy", "@@assign"], "optIn");
  });

  it("rejects a service that is both opted out and in", () => {
    expect(() =>
      declarative.aiServicesOptOut({ optOut: ["lex", "polly"], optIn: ["polly"] }),
    ).toThrow(/polly can't be in both optOut and optIn/);
  });

  it("throws when no service is named", () => {
    expect(() => declarative.aiServicesOptOut({ optOut: [] })).toThrow(
      /no service is opted out or in/,
    );
  });
});

describe("declarative.raw", () => {
  it("sends the document as written, empty lists included", () => {
    // AWS requires both Inspector lists, even when one is empty.
    const document = {
      inspector: {
        enablement: {
          ec2_scanning: {
            enable_in_regions: { "@@assign": ["eu-west-2"] },
            disable_in_regions: { "@@assign": [] },
          },
        },
      },
    };
    const content = declarative.raw("INSPECTOR_POLICY", document);
    expect(content.type).toBe("INSPECTOR_POLICY");
    expect(synthContent(content)).toEqual(document);
  });

  it("allows a type this package doesn't know", () => {
    expect(declarative.raw("FUTURE_POLICY", {}).type).toBe("FUTURE_POLICY");
  });

  it("rejects the types that hold IAM statements, saying what to use", () => {
    expect(() => declarative.raw("SERVICE_CONTROL_POLICY", {})).toThrow(
      /hold IAM statements.*Use createServiceControlPolicyBuilder\(\)/,
    );
    expect(() => declarative.raw("RESOURCE_CONTROL_POLICY", {})).toThrow(
      /hold IAM statements.*Use createResourceControlPolicyBuilder\(\)/,
    );
  });
});
