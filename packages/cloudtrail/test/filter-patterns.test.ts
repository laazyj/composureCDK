import { describe, expect, it } from "vitest";
import type { IFilterPattern } from "aws-cdk-lib/aws-logs";
import { IAM_IDENTITY_CHANGES_FILTER_PATTERN, SECURITY_HUB_FILTER_PATTERNS } from "../src/index.js";

/** The event names a pattern matches. */
const eventsOf = ({ logPatternString }: IFilterPattern) =>
  [...logPatternString.matchAll(/\$\.eventName=(\w+)/g)].map(([, name]) => name);

it.each(
  Object.entries({ ...SECURITY_HUB_FILTER_PATTERNS, IAM_IDENTITY_CHANGES_FILTER_PATTERN }).map(
    ([name, { logPatternString }]) => ({ name, pattern: logPatternString }),
  ),
)("$name is a well-formed JSON pattern within AWS's limit", ({ pattern }) => {
  expect(pattern).toMatch(/^\{.*\}$/);
  expect(pattern.length).toBeLessThanOrEqual(1024);
  expect(pattern.split("(")).toHaveLength(pattern.split(")").length);
  expect(pattern.split('"').length % 2).toBe(1);
});

describe("SECURITY_HUB_FILTER_PATTERNS", () => {
  it("has one distinct pattern for each of CloudWatch.1 to CloudWatch.14", () => {
    const patterns = Object.values(SECURITY_HUB_FILTER_PATTERNS).map((p) => p.logPatternString);

    expect(new Set(patterns).size).toBe(14);
  });

  // AWS's list, from CloudWatch.4: a copying error here is a missed alert.
  it("iamPolicyChanges matches the 16 IAM policy events AWS lists", () => {
    const { iamPolicyChanges } = SECURITY_HUB_FILTER_PATTERNS;

    expect(iamPolicyChanges.logPatternString).toContain("($.eventSource=iam.amazonaws.com) && (");
    expect(eventsOf(iamPolicyChanges)).toEqual([
      "DeleteGroupPolicy",
      "DeleteRolePolicy",
      "DeleteUserPolicy",
      "PutGroupPolicy",
      "PutRolePolicy",
      "PutUserPolicy",
      "CreatePolicy",
      "DeletePolicy",
      "CreatePolicyVersion",
      "DeletePolicyVersion",
      "AttachRolePolicy",
      "DetachRolePolicy",
      "AttachUserPolicy",
      "DetachUserPolicy",
      "AttachGroupPolicy",
      "DetachGroupPolicy",
    ]);
  });
});

describe("IAM_IDENTITY_CHANGES_FILTER_PATTERN", () => {
  it("matches IAM events for roles, users, credentials and identity providers", () => {
    expect(IAM_IDENTITY_CHANGES_FILTER_PATTERN.logPatternString).toContain(
      "($.eventSource=iam.amazonaws.com) && (",
    );
    expect(eventsOf(IAM_IDENTITY_CHANGES_FILTER_PATTERN)).toEqual(
      expect.arrayContaining([
        "UpdateAssumeRolePolicy",
        "CreateUser",
        "CreateAccessKey",
        "CreateLoginProfile",
        "CreateSAMLProvider",
        "SetDefaultPolicyVersion",
      ]),
    );
  });

  it("has no event in common with iamPolicyChanges", () => {
    const policyEvents = eventsOf(SECURITY_HUB_FILTER_PATTERNS.iamPolicyChanges);

    expect(
      eventsOf(IAM_IDENTITY_CHANGES_FILTER_PATTERN).filter((e) => policyEvents.includes(e)),
    ).toEqual([]);
  });
});
