import { describe, it, expect } from "vitest";
import { email } from "../src/email.js";
import { constraints } from "../src/index.js";

describe("email", () => {
  it("returns the trimmed address", () => {
    expect(email("  finops@example.com ")).toBe("finops@example.com");
  });

  it.each(["not-an-email", "a@b", "a b@example.com", "@example.com"])("rejects %s", (value) => {
    expect(() => email(value)).toThrow(/Cost Anomaly Detection subscriber email/);
  });

  it("accepts an address longer than Budgets' 50 characters", () => {
    const long = `${"a".repeat(60)}@example.com`;
    expect(email(long)).toBe(long);
  });

  it("rejects an address over 302 characters", () => {
    expect(() => email(`${"a".repeat(300)}@example.com`)).toThrow(/302/);
  });
});

describe("constraints", () => {
  it("validates account IDs", () => {
    expect(() => {
      constraints.validate.accountId("111122223333");
    }).not.toThrow();
    expect(() => {
      constraints.validate.accountId("1111-2222-3333");
    }).toThrow(/12 digits/);
  });

  it("validates monitor and subscription names", () => {
    expect(() => {
      constraints.validate.monitorName("x".repeat(1024));
    }).not.toThrow();
    expect(() => {
      constraints.validate.subscriptionName("x".repeat(1025));
    }).toThrow(/1024-character/);
  });
});
