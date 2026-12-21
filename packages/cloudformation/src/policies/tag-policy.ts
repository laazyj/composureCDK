import { Aspects, TagManager } from "aws-cdk-lib";
import { type IConstruct } from "constructs";
import { tagKeyViolation, tagValueViolation } from "../tag-validator.js";
import { concrete } from "./concrete.js";
import { warn } from "./warn.js";

/**
 * The warning id `warn` mode annotates with, where the running `aws-cdk-lib`
 * supports acknowledgeable warnings. Pass it to
 * `Annotations.of(scope).acknowledgeWarning(...)` to silence a known case.
 */
export const TAG_POLICY_WARNING_NAME = "composurecdk:tag";

/**
 * What the policy does with a tag AWS would reject.
 *
 * - `throw` — fail synth, listing every violation with its construct path,
 *   tag key and the limit it breaks.
 * - `warn` — annotate every violation and carry on, to adopt on an existing
 *   estate: run `warn`, fix the list, then switch.
 *
 * There is no `sanitize`: the package README says why.
 */
export type TagViolationMode = "throw" | "warn";

/** Configuration for {@link tagPolicy}. */
export interface TagPolicyConfig {
  /**
   * How to handle a violation.
   * @default "throw"
   */
  onViolation?: TagViolationMode;
}

/** The one `TagManager` member the policy reads. */
interface TagValues {
  tagValues: () => Record<string, string>;
}

/**
 * Duck-typed rather than `instanceof TagManager`: the ESM and CJS copies of
 * aws-cdk-lib can both be loaded in one process.
 */
function isTagManager(value: unknown): value is TagValues {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Partial<TagValues>).tagValues === "function"
  );
}

/**
 * The tag manager `node` renders its tags from, in the order
 * `TagManager.of` checks. `ITaggableV2`'s `cdkTagManager` is read by name:
 * it and `TagManager.of` arrived after this package's aws-cdk-lib floor of
 * 2.1.0, and many current L1s implement only it.
 */
function tagManagerOf(node: IConstruct): TagValues | undefined {
  const v2: unknown = (node as { cdkTagManager?: unknown }).cdkTagManager;
  if (isTagManager(v2)) return v2;
  return TagManager.isTaggable(node) ? node.tags : undefined;
}

/**
 * Each rule a tag on `node` breaks, key and value both. A key or value that
 * resolves to a CloudFormation intrinsic is skipped: its text is not known at
 * synth.
 */
function violations(node: IConstruct, tags: TagValues): string[] {
  const messages: string[] = [];
  for (const [rawKey, rawValue] of Object.entries(tags.tagValues())) {
    const key = concrete(node, rawKey);
    const keyViolation = key === undefined ? undefined : tagKeyViolation(key);
    if (keyViolation !== undefined) messages.push(keyViolation);

    const value = concrete(node, rawValue);
    const valueViolation = value === undefined ? undefined : tagValueViolation(value);
    if (valueViolation !== undefined)
      messages.push(`${valueViolation} (tag key "${key ?? rawKey}")`);
  }
  return messages;
}

/**
 * Fails synth when a construct would deploy with a tag AWS rejects. That is a
 * tag whose key is over 128 characters, whose value is over 256, which uses a
 * character outside the tag character set, or whose key starts with `aws:`.
 * It checks every tag, however it was set — `Tags.of(...).add(...)`, an
 * L1's `tags` prop, a third-party construct's own tags — not only those
 * `.tag()`, `.tags()` and the `tags()` hook validate.
 *
 * The check runs as construct validation, after every Aspect — `Tags` is one —
 * has applied, so it sees each construct's final tags. Call it once on any
 * scope, before `app.synth()`; constructs added afterwards are still covered.
 * The package README lists what it does not cover.
 *
 * @param scope - Any construct; the policy applies to its whole subtree.
 * @param config - The mode.
 *
 * @example
 * ```ts
 * // Fail synth on a tag that would fail the deploy.
 * tagPolicy(app);
 *
 * // Adopting on an existing estate: list everything first.
 * tagPolicy(app, { onViolation: "warn" });
 * ```
 */
export function tagPolicy(scope: IConstruct, config: TagPolicyConfig = {}): void {
  const { onViolation = "throw" } = config;
  // Aspects can run more than once on one tree — a forced re-synth — so each
  // construct is given its validation only once.
  const registered = new WeakSet<IConstruct>();

  Aspects.of(scope).add({
    visit(node: IConstruct): void {
      if (registered.has(node)) return;
      const tags = tagManagerOf(node);
      if (tags === undefined) return;
      registered.add(node);

      // Validation rather than the visit itself, so it runs after every
      // Aspect: at this package's floor `Aspects.add` takes no priority.
      node.node.addValidation({
        validate(): string[] {
          const messages = violations(node, tags);
          if (onViolation === "throw") return messages;
          for (const message of messages) warn(node, TAG_POLICY_WARNING_NAME, message);
          return [];
        },
      });
    },
  });
}
