#!/usr/bin/env node

/**
 * `security-headers:drift` — fail when `SECURITY_HEADERS_BEHAVIOR` in
 * `@composurecdk/cloudfront` no longer matches CloudFront's live managed
 * `SecurityHeadersPolicy`. See docs/ci.md#security-headers-drift.
 *
 * The constant is a snapshot of the managed policy. A distribution left on the
 * default attaches the managed policy itself and follows AWS; one built with
 * `responseHeaders`, or from the constant, keeps the snapshot. Nothing else
 * would notice if AWS changed the policy.
 *
 * The constant is rendered through CDK, in a throwaway stack, so the comparison
 * is in the CloudFormation shape the API also uses, rather than in a mapping
 * written by hand. The live policy comes from
 * `aws cloudfront get-response-headers-policy`, which needs AWS credentials
 * allowed `cloudfront:GetResponseHeadersPolicy`.
 *
 * Usage (builds @composurecdk/cloudfront first):
 *   npx nx run @composurecdk/cloudfront:security-headers:drift
 *   node scripts/security-headers-drift.mjs [--from-file <response.json>]
 *
 * `--from-file` reads a saved `get-response-headers-policy` response instead
 * of calling AWS.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The id of CloudFront's managed `SecurityHeadersPolicy`. */
const MANAGED_POLICY_ID = "67f7725c-6f97-4210-82d7-5512b31e9d03";

/**
 * Puts a `SecurityHeadersConfig` into a canonical form, so the CloudFormation
 * rendering and the API response compare equal when they mean the same thing.
 *
 * - Keys are sorted: the API lists `XSSProtection` first, CDK does not.
 * - An empty object is dropped, like an absent key: the API returns
 *   `"ContentSecurityPolicy": {}` for a header the policy does not set, where
 *   CDK leaves the key out.
 * - `null`, `undefined` and `false` are dropped: CloudFront reads a missing
 *   flag (`IncludeSubdomains`, `Preload`) as `false`. A header whose fields
 *   were all `false` stays, as `{}`: only an object that was empty to begin
 *   with counts as absent.
 */
export function normalize(value) {
  if (Array.isArray(value)) return value.map(normalize);
  if (value === null || typeof value !== "object") return value;
  const unset = (v) =>
    v === null ||
    v === undefined ||
    v === false ||
    (typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .filter((key) => !unset(value[key]))
      .map((key) => [key, normalize(value[key])]),
  );
}

/**
 * Lists the differences between two normalized values, one line per leaf,
 * each naming the path and both values. Empty when they are equal.
 */
export function diff(expected, live, path = "SecurityHeadersConfig") {
  const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  if (isObject(expected) && isObject(live)) {
    const keys = [...new Set([...Object.keys(expected), ...Object.keys(live)])].sort();
    return keys.flatMap((key) => diff(expected[key], live[key], `${path}.${key}`));
  }
  if (JSON.stringify(expected) === JSON.stringify(live)) return [];
  const show = (v) => (v === undefined ? "nothing" : JSON.stringify(v));
  return [
    `${path}: SECURITY_HEADERS_BEHAVIOR has ${show(expected)}, the managed policy has ${show(live)}`,
  ];
}

/** Reads the `SecurityHeadersConfig` out of a `get-response-headers-policy` response. */
export function liveSecurityHeaders(response) {
  const config = response?.ResponseHeadersPolicy?.ResponseHeadersPolicyConfig;
  if (!config) {
    throw new Error("The response has no ResponseHeadersPolicy.ResponseHeadersPolicyConfig.");
  }
  return config.SecurityHeadersConfig ?? {};
}

/**
 * Renders `SECURITY_HEADERS_BEHAVIOR` as CloudFormation and returns the
 * policy's `SecurityHeadersConfig`. Imported lazily, so the tests of the
 * functions above need neither aws-cdk-lib nor a build.
 */
async function renderedSecurityHeaders() {
  const { App, Stack } = await import("aws-cdk-lib");
  const { CfnResponseHeadersPolicy, ResponseHeadersPolicy } =
    await import("aws-cdk-lib/aws-cloudfront");
  const { SECURITY_HEADERS_BEHAVIOR } = await import("@composurecdk/cloudfront");

  const app = new App();
  const stack = new Stack(app, "SecurityHeadersDrift");
  new ResponseHeadersPolicy(stack, "Policy", {
    securityHeadersBehavior: SECURITY_HEADERS_BEHAVIOR,
  });
  const { Resources } = app.synth().getStackArtifact(stack.artifactId).template;
  const [policy] = Object.values(Resources).filter(
    (r) => r.Type === CfnResponseHeadersPolicy.CFN_RESOURCE_TYPE_NAME,
  );
  return policy.Properties.ResponseHeadersPolicyConfig.SecurityHeadersConfig;
}

function fetchManagedPolicy(fromFile) {
  const json = fromFile
    ? readFileSync(fromFile, "utf8")
    : execFileSync(
        "aws",
        [
          "cloudfront",
          "get-response-headers-policy",
          "--id",
          MANAGED_POLICY_ID,
          "--output",
          "json",
        ],
        { encoding: "utf8" },
      );
  return JSON.parse(json);
}

async function main() {
  const fileFlag = process.argv.indexOf("--from-file");
  const fromFile = fileFlag === -1 ? undefined : process.argv[fileFlag + 1];

  const expected = normalize(await renderedSecurityHeaders());
  const live = normalize(liveSecurityHeaders(fetchManagedPolicy(fromFile)));
  const differences = diff(expected, live);

  if (differences.length === 0) {
    console.log(
      `SECURITY_HEADERS_BEHAVIOR matches the managed SecurityHeadersPolicy (${MANAGED_POLICY_ID}).`,
    );
    return;
  }
  for (const line of differences) console.error(`::error::${line}`);
  console.error(
    "\nSECURITY_HEADERS_BEHAVIOR has drifted from the managed SecurityHeadersPolicy. Update it in " +
      "packages/cloudfront/src/defaults.ts, and its tests and README, to match. See " +
      "docs/ci.md#security-headers-drift.\n\n" +
      `SECURITY_HEADERS_BEHAVIOR, rendered:\n${JSON.stringify(expected, null, 2)}\n\n` +
      `Managed policy:\n${JSON.stringify(live, null, 2)}`,
  );
  process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
