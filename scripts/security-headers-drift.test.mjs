import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath, URL } from "node:url";
import { diff, liveSecurityHeaders, normalize } from "./security-headers-drift.mjs";

// SECURITY_HEADERS_BEHAVIOR as CDK renders it into CloudFormation.
const RENDERED = {
  ContentTypeOptions: { Override: true },
  FrameOptions: { FrameOption: "SAMEORIGIN", Override: false },
  ReferrerPolicy: { Override: false, ReferrerPolicy: "strict-origin-when-cross-origin" },
  StrictTransportSecurity: { AccessControlMaxAgeSec: 31536000, Override: false },
  XSSProtection: { ModeBlock: true, Override: false, Protection: true },
};

// The real response of `aws cloudfront get-response-headers-policy --id
// 67f7725c-…` in the sandbox account (#1032). Note `"ContentSecurityPolicy": {}`
// for an unset header, and XSSProtection listed first.
const FIXTURE = readFileSync(
  fileURLToPath(new URL("./security-headers-drift.fixture.json", import.meta.url)),
  "utf8",
);
const RESPONSE = JSON.parse(FIXTURE);

/** A fresh copy of the live response, with `edit` applied to its SecurityHeadersConfig. */
const liveWith = (edit) => {
  const response = JSON.parse(FIXTURE);
  edit?.(response.ResponseHeadersPolicy.ResponseHeadersPolicyConfig.SecurityHeadersConfig);
  return response;
};

const compare = (response) => diff(normalize(RENDERED), normalize(liveSecurityHeaders(response)));

describe("normalize", () => {
  it("sorts keys at every level", () => {
    assert.deepEqual(Object.keys(normalize({ b: 1, a: { d: 1, c: 2 } })), ["a", "b"]);
    assert.deepEqual(Object.keys(normalize({ a: { d: 1, c: 2 } }).a), ["c", "d"]);
  });

  it("drops false, null and undefined, which CloudFront reads as unset", () => {
    assert.deepEqual(normalize({ a: false, b: null, c: undefined, d: 0, e: "" }), { d: 0, e: "" });
  });

  it("treats an empty object as an absent key", () => {
    assert.deepEqual(
      normalize({ ContentSecurityPolicy: {}, ContentTypeOptions: { Override: true } }),
      {
        ContentTypeOptions: { Override: true },
      },
    );
    assert.deepEqual(normalize({ ContentSecurityPolicy: {} }), normalize({}));
  });

  it("keeps a header whose fields are all unset, since its presence matters", () => {
    assert.deepEqual(normalize({ ContentTypeOptions: { Override: false } }), {
      ContentTypeOptions: {},
    });
  });

  it("normalizes inside arrays", () => {
    assert.deepEqual(normalize([{ b: false, a: 1 }]), [{ a: 1 }]);
  });
});

describe("drift", () => {
  it("finds none against the live managed policy", () => {
    assert.deepEqual(compare(RESPONSE), []);
  });

  it("ignores the live policy's empty ContentSecurityPolicy, which CDK leaves out", () => {
    const live = RESPONSE.ResponseHeadersPolicy.ResponseHeadersPolicyConfig.SecurityHeadersConfig;
    assert.deepEqual(live.ContentSecurityPolicy, {});
    assert.equal("ContentSecurityPolicy" in RENDERED, false);
    assert.deepEqual(compare(RESPONSE), []);
  });

  it("ignores a flag spelled false where CDK leaves it out", () => {
    const response = liveWith((h) => {
      h.StrictTransportSecurity.Preload = false;
    });
    assert.deepEqual(compare(response), []);
  });

  it("names a changed value", () => {
    const response = liveWith((h) => {
      h.StrictTransportSecurity.AccessControlMaxAgeSec = 63072000;
    });
    assert.deepEqual(compare(response), [
      "SecurityHeadersConfig.StrictTransportSecurity.AccessControlMaxAgeSec: " +
        "SECURITY_HEADERS_BEHAVIOR has 31536000, the managed policy has 63072000",
    ]);
  });

  it("names a flag the managed policy turned on", () => {
    const response = liveWith((h) => {
      h.StrictTransportSecurity.IncludeSubdomains = true;
    });
    assert.deepEqual(compare(response), [
      "SecurityHeadersConfig.StrictTransportSecurity.IncludeSubdomains: " +
        "SECURITY_HEADERS_BEHAVIOR has nothing, the managed policy has true",
    ]);
  });

  it("names an override the managed policy turned off", () => {
    const response = liveWith((h) => {
      h.ContentTypeOptions.Override = false;
    });
    assert.deepEqual(compare(response), [
      "SecurityHeadersConfig.ContentTypeOptions.Override: " +
        "SECURITY_HEADERS_BEHAVIOR has true, the managed policy has nothing",
    ]);
  });

  it("names a header the managed policy set", () => {
    const response = liveWith((h) => {
      h.ContentSecurityPolicy = { Override: false, ContentSecurityPolicy: "default-src 'self'" };
    });
    assert.deepEqual(compare(response), [
      "SecurityHeadersConfig.ContentSecurityPolicy: SECURITY_HEADERS_BEHAVIOR has nothing, " +
        `the managed policy has {"ContentSecurityPolicy":"default-src 'self'"}`,
    ]);
  });

  it("names a header the managed policy dropped", () => {
    const response = liveWith((h) => {
      delete h.XSSProtection;
    });
    assert.deepEqual(compare(response), [
      "SecurityHeadersConfig.XSSProtection: SECURITY_HEADERS_BEHAVIOR has " +
        `{"ModeBlock":true,"Protection":true}, the managed policy has nothing`,
    ]);
  });
});

describe("liveSecurityHeaders", () => {
  it("reads an empty config when the policy has no security headers", () => {
    const response = liveWith();
    delete response.ResponseHeadersPolicy.ResponseHeadersPolicyConfig.SecurityHeadersConfig;
    assert.deepEqual(liveSecurityHeaders(response), {});
  });

  it("throws on a response without a policy config", () => {
    assert.throws(() => liveSecurityHeaders({ ETag: "x" }), /ResponseHeadersPolicyConfig/);
  });
});
