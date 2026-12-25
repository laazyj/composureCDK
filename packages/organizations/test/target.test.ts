import { describe, expect, it } from "vitest";
import { Aws } from "aws-cdk-lib";
import { TEST_ACCOUNT } from "@composurecdk/cdk-testing";
import { constraints, target } from "../src/index.js";

describe("target", () => {
  it.each([
    ["root", "r-ab12"],
    ["root", `r-${"a".repeat(32)}`],
    ["ou", "ou-ab12-cdef3456"],
    ["account", TEST_ACCOUNT],
  ] as const)("accepts a valid %s ID %s", (kind, id) => {
    expect(target[kind](id)).toBe(id);
    expect(() => {
      constraints.validate.policyTargetId(id);
    }).not.toThrow();
  });

  it.each([
    ["root", "r-ab1"],
    ["root", "r-AB12"],
    ["root", "ou-ab12-cdef3456"],
    ["ou", "ou-ab12-cdef345"],
    ["ou", "ou-ab12"],
    ["account", "12345678901"],
    ["account", "1234567890123"],
  ] as const)("rejects a malformed %s ID %s", (kind, id) => {
    expect(() => target[kind](id)).toThrow(/is invalid\. Allowed: /);
  });

  it("brands an unresolved token unchecked", () => {
    expect(target.account(Aws.ACCOUNT_ID)).toBe(Aws.ACCOUNT_ID);
    expect(() => {
      constraints.validate.policyTargetId(Aws.ACCOUNT_ID);
    }).not.toThrow();
  });

  it("validates an organizational unit's parent as a root or an OU, not an account", () => {
    expect(() => {
      constraints.validate.organizationalUnitParentId("ou-ab12-cdef3456");
    }).not.toThrow();
    expect(() => {
      constraints.validate.organizationalUnitParentId(TEST_ACCOUNT);
    }).toThrow(/ParentId .* is invalid\. Allowed: a root ID/);
  });

  it("rejects a value that is no kind of target", () => {
    expect(() => {
      constraints.validate.policyTargetId("arn:aws:organizations::1:ou/o-1/ou-1");
    }).toThrow(/a root ID .*, an organizational unit ID .* or a 12-digit account ID/);
  });
});
