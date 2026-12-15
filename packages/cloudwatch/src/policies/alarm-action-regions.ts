import {
  CfnResource,
  DefaultTokenResolver,
  type IPostProcessor,
  type IResolvable,
  type IResolveContext,
  Reference,
  Stack,
  StringConcat,
  Tokenization,
} from "aws-cdk-lib";
import type { CfnAlarm, CfnCompositeAlarm } from "aws-cdk-lib/aws-cloudwatch";
import type { IConstruct } from "constructs";

/**
 * A concrete AWS region, such as `eu-west-2`; not a token. Copied from
 * `REGION_PATTERN` in `@composurecdk/bedrock`'s `inference-profile.ts`.
 */
const REGION = /^[a-z]{2}(-[a-z]+)+-\d+$/;

/**
 * Resolves a token, recording the target of every `Reference` in it. A
 * reference resolves to a constant instead, so CDK's own cross-environment
 * resolution, which throws a misleading error for a topic in another region,
 * never runs.
 */
class ReferenceRecorder extends DefaultTokenResolver {
  readonly targets: IConstruct[] = [];

  constructor() {
    super(new StringConcat());
  }

  override resolveToken(
    token: IResolvable,
    context: IResolveContext,
    postProcessor: IPostProcessor,
  ): unknown {
    if (!Reference.isReference(token)) return super.resolveToken(token, context, postProcessor);
    this.targets.push(token.target);
    return "«ref»";
  }
}

/** An L1's path, or its L2's when it is that L2's default child. */
function pathOf(cfn: IConstruct): string {
  const { scope } = cfn.node;
  return (scope?.node.defaultChild === cfn ? scope : cfn).node.path;
}

/** The SNS topics an alarm's actions notify, by name and region. */
function topicsOf(cfn: CfnAlarm | CfnCompositeAlarm): { name: string; region: string }[] {
  const recorder = new ReferenceRecorder();
  const actions: unknown = Tokenization.resolve(
    [cfn.alarmActions, cfn.okActions, cfn.insufficientDataActions],
    { scope: cfn, resolver: recorder, preparing: true },
  );
  const topics = recorder.targets
    .filter((t) => CfnResource.isCfnResource(t) && t.cfnResourceType === "AWS::SNS::Topic")
    .map((t) => ({ name: pathOf(t), region: Stack.of(t).region }));
  // A literal ARN, such as one a lookup gave: arn:partition:sns:region:account:name.
  for (const entry of [actions].flat(2)) {
    const parts = typeof entry === "string" ? entry.split(":") : [];
    if (parts.length === 6 && parts[0] === "arn" && parts[2] === "sns") {
      topics.push({ name: parts[5], region: parts[3] });
    }
  }
  return topics;
}

/**
 * One message for each action of an alarm that notifies an SNS topic in
 * another region. CloudWatch rejects these when the alarm is created, naming
 * neither the alarm nor the topic. Regions that are tokens are not compared.
 */
function actionRegionErrors(cfn: CfnAlarm | CfnCompositeAlarm): string[] {
  const alarmRegion = Stack.of(cfn).region;
  if (!REGION.test(alarmRegion)) return [];
  return topicsOf(cfn)
    .filter(({ region }) => REGION.test(region) && region !== alarmRegion)
    .map(
      (topic) =>
        `Alarm ${pathOf(cfn)} (${alarmRegion}) notifies ${topic.name} in ${topic.region}. ` +
        `An alarm can only notify a topic in its own region, and CloudFormation would fail ` +
        `with "Invalid region ${topic.region} specified. Only ${alarmRegion} is supported." ` +
        `Add a topic in ${alarmRegion} and route this region's alarms to it.`,
    );
}

/**
 * Marks an alarm whose validation is registered, so a second policy over the
 * same alarm doesn't register another. `Symbol.for`, so the ESM and CommonJS
 * copies of this package share it (ADR-0007).
 */
const VALIDATED = Symbol.for("composurecdk.cloudwatch.alarmActionRegionsValidated");

/**
 * Fails synthesis for an action that notifies an SNS topic in another region.
 *
 * It throws during each policy's visit, after that policy's actions are added:
 * CDK resolves cross-stack references after Aspects but before validations,
 * and for a topic built in another region's stack it throws an error about
 * physical names first. A validation, registered once per alarm, then catches
 * an action added after the last visit, such as by a later Aspect.
 */
export function checkActionRegions(cfn: CfnAlarm | CfnCompositeAlarm): void {
  const errors = actionRegionErrors(cfn);
  if (errors.length > 0) throw new Error(errors.join("\n"));

  const marked = cfn as { [VALIDATED]?: true };
  if (marked[VALIDATED]) return;
  marked[VALIDATED] = true;
  cfn.node.addValidation({ validate: () => actionRegionErrors(cfn) });
}
