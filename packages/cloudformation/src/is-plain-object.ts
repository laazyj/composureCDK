/**
 * Whether `value` is an object literal: neither an array nor a class instance,
 * which also rules out every CDK token. Accepts both `{...}` literals and
 * `Object.create(null)` dictionaries — the latter is a common idiom for
 * prototype-pollution-safe key/value maps and would otherwise be skipped.
 *
 * @internal
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === null || proto === Object.prototype;
}
