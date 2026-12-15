/**
 * Thrown when an {@link at} pin is built under a different construct id, or an
 * `at.relative` pin under an id that does not end in its segment. Carries both
 * ids so callers can inspect or report the mismatch.
 *
 * Catch this by `name`, not `instanceof`: under the dual ESM/CJS build
 * (ADR-0007) the copy that threw may not be the copy the catching module
 * imported, and `instanceof` is realm-bound.
 */
export class BuildIdMismatchError extends Error {
  /**
   * @param pinnedId - The id the component was pinned to with `at()`, or the
   *   segment it was pinned to with `at.relative()`.
   * @param buildId - The id it was built under instead.
   * @param relative - Whether the pin came from `at.relative()`, for the message.
   */
  constructor(
    public readonly pinnedId: string,
    public readonly buildId: string,
    relative = false,
  ) {
    const pin = relative ? "at.relative" : "at";
    super(
      `${pin}("${pinnedId}") was built under "${buildId}", so its pin would be lost and its ` +
        `resources replaced. compose() reads an ${pin}() pin only on a component's ` +
        `outermost object: make ${pin}() the outermost wrapper, or build the wrapper with wrap().`,
    );
    this.name = "BuildIdMismatchError";
  }
}
