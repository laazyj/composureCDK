import { describe, expect, it } from "vitest";
import { SecretValue, Stack } from "aws-cdk-lib";
import { Annotations, Match, Template } from "aws-cdk-lib/assertions";
import { PublicHostedZone } from "aws-cdk-lib/aws-route53";
import { EasyDkimSigningKeyLength, MailFromBehaviorOnMxFailure } from "aws-cdk-lib/aws-ses";
import { newStack, testEnv } from "@composurecdk/cdk-testing";
import { createEmailIdentityBuilder } from "../src/email-identity-builder.js";

function newZone(stack: Stack, id = "Zone"): PublicHostedZone {
  return new PublicHostedZone(stack, id, { zoneName: "example.com" });
}

describe("EmailIdentityBuilder", () => {
  it("verifies a domain with Easy DKIM by default", () => {
    const stack = newStack({ env: testEnv("us-east-1") });
    const { emailIdentity, dkim } = createEmailIdentityBuilder()
      .domain("ask.example.com")
      .build(stack, "MailIdentity");

    expect(emailIdentity).toBeDefined();
    expect(dkim).toHaveLength(3);
    expect(dkim[0].name).toBeDefined();
    Template.fromStack(stack).hasResourceProperties("AWS::SES::EmailIdentity", {
      EmailIdentity: "ask.example.com",
    });
  });

  it("verifies an email address", () => {
    const stack = newStack({ env: testEnv("us-east-1") });
    createEmailIdentityBuilder().email("info@example.com").build(stack, "MailIdentity");
    Template.fromStack(stack).hasResourceProperties("AWS::SES::EmailIdentity", {
      EmailIdentity: "info@example.com",
    });
  });

  it("verifies a public hosted zone and auto-publishes DKIM", () => {
    const stack = newStack({ env: testEnv("us-east-1") });
    const { emailIdentity } = createEmailIdentityBuilder()
      .publicHostedZone(newZone(stack))
      .build(stack, "MailIdentity");
    expect(emailIdentity).toBeDefined();
    // CDK auto-publishes 3 DKIM CNAME record sets into the zone.
    Template.fromStack(stack).resourceCountIs("AWS::Route53::RecordSet", 3);
  });

  it("accepts a non-default Easy DKIM signing key length", () => {
    const stack = newStack({ env: testEnv("us-east-1") });
    createEmailIdentityBuilder()
      .domain("example.com")
      .easyDkim(EasyDkimSigningKeyLength.RSA_2048_BIT)
      .build(stack, "MailIdentity");
    Template.fromStack(stack).hasResourceProperties("AWS::SES::EmailIdentity", {
      DkimSigningAttributes: Match.objectLike({ NextSigningKeyLength: "RSA_2048_BIT" }),
    });
  });

  it("publishes Easy DKIM as three absolute CNAMEs", () => {
    const stack = newStack({ env: testEnv("us-east-1") });
    const { dkimRecords } = createEmailIdentityBuilder()
      .domain("ask.example.com")
      .publishDkim(newZone(stack))
      .build(stack, "MailIdentity");
    expect(dkimRecords).toBeDefined();
    const template = Template.fromStack(stack);
    template.resourceCountIs("AWS::Route53::RecordSet", 3);
    template.hasResourceProperties("AWS::Route53::RecordSet", Match.objectLike({ Type: "CNAME" }));
  });

  it("publishes BYODKIM as a single TXT record", () => {
    const stack = newStack({ env: testEnv("us-east-1") });
    createEmailIdentityBuilder()
      .domain("ask.example.com")
      .byoDkim({
        selector: "sel",
        privateKey: SecretValue.unsafePlainText("private"),
        publicKey: "PUBLICKEY",
      })
      .publishDkim(newZone(stack))
      .build(stack, "MailIdentity");
    const template = Template.fromStack(stack);
    template.resourceCountIs("AWS::Route53::RecordSet", 1);
    template.hasResourceProperties(
      "AWS::Route53::RecordSet",
      Match.objectLike({ Type: "TXT", Name: "sel._domainkey.ask.example.com." }),
    );
  });

  it("defaults MAIL FROM to reject on MX failure", () => {
    const stack = newStack({ env: testEnv("us-east-1") });
    createEmailIdentityBuilder()
      .domain("example.com")
      .mailFromDomain("mail.example.com")
      .build(stack, "MailIdentity");
    Template.fromStack(stack).hasResourceProperties("AWS::SES::EmailIdentity", {
      MailFromAttributes: Match.objectLike({
        MailFromDomain: "mail.example.com",
        BehaviorOnMxFailure: "REJECT_MESSAGE",
      }),
    });
  });

  it("respects an explicit MAIL FROM behaviour", () => {
    const stack = newStack({ env: testEnv("us-east-1") });
    createEmailIdentityBuilder()
      .domain("example.com")
      .mailFromDomain("mail.example.com")
      .mailFromBehaviorOnMxFailure(MailFromBehaviorOnMxFailure.USE_DEFAULT_VALUE)
      .build(stack, "MailIdentity");
    Template.fromStack(stack).hasResourceProperties("AWS::SES::EmailIdentity", {
      MailFromAttributes: Match.objectLike({ BehaviorOnMxFailure: "USE_DEFAULT_VALUE" }),
    });
  });

  it("publishes the inbound MX for a subdomain at the subdomain", () => {
    const stack = newStack({ env: testEnv("eu-west-1") });
    const { inboundMxRecords } = createEmailIdentityBuilder()
      .domain("ask.example.com")
      .publishInboundMx(newZone(stack))
      .build(stack, "MailIdentity");
    expect(inboundMxRecords).toBeDefined();
    Template.fromStack(stack).hasResourceProperties("AWS::Route53::RecordSet", {
      Type: "MX",
      Name: "ask.example.com.",
      ResourceRecords: ["10 inbound-smtp.eu-west-1.amazonaws.com"],
    });
  });

  it("publishes the inbound MX at the apex of a public hosted zone", () => {
    const stack = newStack({ env: testEnv("us-east-1") });
    const zone = newZone(stack);
    createEmailIdentityBuilder()
      .publicHostedZone(zone)
      .publishInboundMx(zone, { priority: 5 })
      .build(stack, "MailIdentity");
    Template.fromStack(stack).hasResourceProperties("AWS::Route53::RecordSet", {
      Type: "MX",
      Name: "example.com.",
      ResourceRecords: ["5 inbound-smtp.us-east-1.amazonaws.com"],
    });
  });

  it("derives the inbound endpoint from an environment-agnostic stack's Region token", () => {
    const stack = newStack();
    createEmailIdentityBuilder()
      .domain("ask.example.com")
      .publishInboundMx(newZone(stack))
      .build(stack, "MailIdentity");
    const template = Template.fromStack(stack);
    template.hasResourceProperties("AWS::Route53::RecordSet", {
      Type: "MX",
      ResourceRecords: [
        { "Fn::Join": ["", ["10 inbound-smtp.", { Ref: "AWS::Region" }, ".amazonaws.com"]] },
      ],
    });
    expect(Annotations.fromStack(stack).findWarning("*", Match.anyValue())).toHaveLength(0);
  });

  it("warns when publishing the inbound MX in a Region that cannot receive mail", () => {
    const stack = newStack({ env: testEnv("eu-south-1") });
    createEmailIdentityBuilder()
      .domain("ask.example.com")
      .publishInboundMx(newZone(stack))
      .build(stack, "MailIdentity");
    Annotations.fromStack(stack).hasWarning(
      "*",
      Match.stringLikeRegexp("SES email receiving is not available in eu-south-1"),
    );
  });

  it("copies configured state independently", () => {
    const stack = newStack({ env: testEnv("us-east-1") });
    const zone = newZone(stack);
    const base = createEmailIdentityBuilder()
      .domain("example.com")
      .publishDkim(zone)
      .publishInboundMx(zone);
    const copy = base.copy();
    const { dkimRecords, inboundMxRecords } = copy.build(stack, "MailIdentity");
    expect(dkimRecords).toBeDefined();
    expect(inboundMxRecords).toBeDefined();
  });

  it("tags the identity", () => {
    const stack = newStack();
    createEmailIdentityBuilder()
      .domain("ask.example.com")
      .tag("CostCentre", "platform")
      .build(stack, "MailIdentity");

    Template.fromStack(stack).hasResourceProperties("AWS::SES::EmailIdentity", {
      Tags: Match.arrayWith([{ Key: "CostCentre", Value: "platform" }]),
    });
  });

  describe("validation", () => {
    it("throws when no identity is set", () => {
      const stack = newStack({ env: testEnv("us-east-1") });
      expect(() => createEmailIdentityBuilder().build(stack, "MailIdentity")).toThrow(
        /set an identity with \.domain\(\), \.email\(\), or \.publicHostedZone\(\)/,
      );
    });

    it("throws when publishing DKIM for an email identity", () => {
      const stack = newStack({ env: testEnv("us-east-1") });
      const builder = createEmailIdentityBuilder()
        .email("info@example.com")
        .publishDkim(newZone(stack));
      expect(() => builder.build(stack, "MailIdentity")).toThrow(/needs a domain identity/);
    });

    it("throws when publishing DKIM over a public hosted zone", () => {
      const stack = newStack({ env: testEnv("us-east-1") });
      const zone = newZone(stack);
      const builder = createEmailIdentityBuilder().publicHostedZone(zone).publishDkim(zone);
      expect(() => builder.build(stack, "MailIdentity")).toThrow(
        /redundant with \.publicHostedZone\(\)/,
      );
    });

    it("throws when publishing the inbound MX for an email identity", () => {
      const stack = newStack({ env: testEnv("us-east-1") });
      const builder = createEmailIdentityBuilder()
        .email("info@example.com")
        .publishInboundMx(newZone(stack));
      expect(() => builder.build(stack, "MailIdentity")).toThrow(
        /\.publishInboundMx\(\) needs a domain identity/,
      );
    });

    it("throws when publishing BYODKIM without a public key", () => {
      const stack = newStack({ env: testEnv("us-east-1") });
      const builder = createEmailIdentityBuilder()
        .domain("example.com")
        .byoDkim({ selector: "sel", privateKey: SecretValue.unsafePlainText("private") })
        .publishDkim(newZone(stack));
      expect(() => builder.build(stack, "MailIdentity")).toThrow(/needs a publicKey/);
    });
  });
});
