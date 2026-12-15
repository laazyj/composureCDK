import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Stage, type Stack } from "aws-cdk-lib";

/**
 * The bundled `index.js` of every asset CDK staged for a stack's app, such as
 * the code a `NodejsFunction` bundled at synth time.
 *
 * Assets are staged in the app's output directory when their construct is
 * created, so call this after building. A fresh app per test (see `newStack`)
 * keeps other tests' assets out of the result; find a handler's bundle among
 * it by a string its code contains.
 */
export function stagedBundles(stack: Stack): string[] {
  const outdir = Stage.of(stack)?.outdir;
  if (outdir === undefined) {
    throw new Error("stagedBundles: the stack is not in a Stage, so it has no output directory.");
  }
  return readdirSync(outdir)
    .filter((entry) => entry.startsWith("asset."))
    .map((entry) => join(outdir, entry, "index.js"))
    .filter((file) => existsSync(file))
    .map((file) => readFileSync(file, "utf8"));
}
