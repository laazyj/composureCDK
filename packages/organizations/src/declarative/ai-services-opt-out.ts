import { type DeclarativePolicyContent, declarativePolicyContent } from "./content.js";

/**
 * A service that supports AI services opt-out policies, by its key in the
 * policy. `default` isn't one: AWS uses it for every service, and
 * {@link AiServicesOptOutOptions.optOut} writes it for `"all"`.
 *
 * A closed union, so a typo fails to compile. AWS adds services over time;
 * for one that isn't here yet, write the document with `declarative.raw`.
 *
 * @see https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ai-opt-out_syntax.html
 */
export type AiService =
  | "aidevops"
  | "aiops"
  | "assurance"
  | "awssupplychain"
  | "biodiscovery"
  | "chimesdkvoiceanalytics"
  | "cloudwatch"
  | "codeguruprofiler"
  | "codewhisperer"
  | "comprehend"
  | "config"
  | "connect"
  | "connectamd"
  | "connectdecision"
  | "connecthealth::operations"
  | "connecthealth::training"
  | "connectoptimization"
  | "connecttalent"
  | "contactlens"
  | "continuum"
  | "datazone"
  | "dms"
  | "entityresolution"
  | "finopsagent"
  | "frauddetector"
  | "glue"
  | "greenlight"
  | "guardduty"
  | "lex"
  | "polly"
  | "q"
  | "quicksightq"
  | "rekognition"
  | "scenariodiscovery"
  | "securityhub"
  | "securitylake"
  | "textract"
  | "transcribe"
  | "transform"
  | "translate"
  | "workspaces";

/** Options for {@link aiServicesOptOut}. */
export interface AiServicesOptOutOptions {
  /**
   * The services to opt out. `"all"` covers every service, including those
   * AWS adds later, except any in `optIn`. Pass `[]` for a child policy that
   * only opts services in.
   *
   * @default "all"
   */
  readonly optOut?: "all" | readonly AiService[];
  /**
   * The services to opt in, so that AWS may use their content.
   *
   * @default - none
   */
  readonly optIn?: readonly AiService[];
  /**
   * What policies attached lower in the organization can change.
   *
   * - `"none"`: nothing. They can't change a service this policy names, or
   *   add one it doesn't.
   * - `"unlisted-services"`: they can add services this policy doesn't name,
   *   but not change the ones it does. **With `optOut: "all"` they can still
   *   opt a service in**, by naming it.
   * - `"any"`: everything.
   *
   * @default "none"
   */
  readonly childOverrides?: "none" | "unlisted-services" | "any";
}

/** Stops child policies changing the object it is spread into, or adding a key to it. */
const LOCK = { "@@operators_allowed_for_child_policies": ["@@none"] };

/**
 * Content for an AI services opt-out policy (`AISERVICES_OPT_OUT_POLICY`),
 * which stops AWS's AI services storing and using your content to improve
 * themselves.
 *
 * With no options, every service is opted out and no child policy can change
 * that, which is AWS's own first example. AWS puts the lock in three places,
 * and each stops something different: on `services`, adding a service; on a
 * service, adding a setting to it; and on `opt_out_policy`, changing the
 * value. Without the first, a child policy could opt a service in by naming
 * it, whatever `default` says.
 *
 * @throws If no service is named, or one is both opted out and opted in.
 *
 * @example
 * ```ts
 * createDeclarativePolicyBuilder()
 *   .name("AiOptOut")
 *   .content(declarative.aiServicesOptOut())
 *   .attachTo([target.root("r-ab12")]);
 * ```
 *
 * @see https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ai-opt-out_syntax.html
 */
export function aiServicesOptOut({
  optOut = "all",
  optIn = [],
  childOverrides = "none",
}: AiServicesOptOutOptions = {}): DeclarativePolicyContent {
  const out: readonly string[] = optOut === "all" ? ["default"] : optOut;
  if (out.length + optIn.length === 0) {
    throw new Error("declarative.aiServicesOptOut: no service is opted out or in.");
  }
  const both = optIn.filter((service) => out.includes(service));
  if (both.length > 0) {
    throw new Error(
      `declarative.aiServicesOptOut: ${both.join(", ")} can't be in both optOut and optIn.`,
    );
  }

  const lockNamed = childOverrides === "any" ? {} : LOCK;
  const entry = (value: "optOut" | "optIn") => (service: string) =>
    [service, { ...lockNamed, opt_out_policy: { ...lockNamed, "@@assign": value } }] as const;
  return declarativePolicyContent("AISERVICES_OPT_OUT_POLICY", {
    services: {
      ...(childOverrides === "none" ? LOCK : {}),
      ...Object.fromEntries([...out.map(entry("optOut")), ...optIn.map(entry("optIn"))]),
    },
  });
}
