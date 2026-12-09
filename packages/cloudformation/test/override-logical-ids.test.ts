import { describe, it, expect } from "vitest";
import { type Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { type CfnTopic, Topic } from "aws-cdk-lib/aws-sns";
import { Construct } from "constructs";
import { newStack } from "@composurecdk/cdk-testing";
import { at, compose, type Lifecycle } from "@composurecdk/core";
import { overrideLogicalIds } from "../src/override-logical-ids.js";

interface Topics {
  topic: Topic;
  other: Topic;
}

/** A component that creates two topics, the first under a nested construct. */
const topics: Lifecycle<Topics> = {
  build: (scope, id) => ({
    topic: new Topic(new Construct(scope, `${id}Inner`), "Topic"),
    other: new Topic(scope, `${id}Other`),
  }),
};

function logicalIds(stack: Stack): string[] {
  return Object.keys(Template.fromStack(stack).findResources("AWS::SNS::Topic")).sort();
}

describe("overrideLogicalIds", () => {
  it("pins an L2's default child, and leaves resources it does not select alone", () => {
    const stack = newStack();

    const result = overrideLogicalIds(topics, (r) => ({ DeployedTopic: r.topic })).build(
      stack,
      "Topics",
    );

    const otherId = stack.getLogicalId(result.other.node.defaultChild as CfnTopic);
    expect(logicalIds(stack)).toEqual(["DeployedTopic", otherId].sort());
  });

  it("pins a selected L1", () => {
    const stack = newStack();

    overrideLogicalIds(topics, (r) => ({ DeployedTopic: r.topic.node.defaultChild })).build(
      stack,
      "Topics",
    );

    expect(logicalIds(stack)).toContain("DeployedTopic");
  });

  it.each(["", "Not-Alphanumeric", "A".repeat(256)])(
    "throws on a logical ID CloudFormation rejects: %j",
    (logicalId) => {
      expect(() =>
        overrideLogicalIds(topics, (r) => ({ [logicalId]: r.topic })).build(newStack(), "Topics"),
      ).toThrow(/CloudFormation logical ID/);
    },
  );

  it("throws, naming the ID, when the selected resource was not created", () => {
    expect(() =>
      overrideLogicalIds(topics, () => ({ Deployed: undefined })).build(newStack(), "Topics"),
    ).toThrow(/"Deployed" selects undefined/);
  });

  it("throws when the selection is not a CloudFormation resource", () => {
    expect(() =>
      overrideLogicalIds(topics, (r) => ({ Deployed: r.topic.node.scope })).build(
        newStack(),
        "Topics",
      ),
    ).toThrow(/"Deployed" selects .*TopicsInner, which is not a CloudFormation resource/);
  });

  it("throws when the selection existed before the component built", () => {
    const stack = newStack();
    const passedIn = new Topic(stack, "PassedIn");
    const user: Lifecycle<{ topic: Topic }> = { build: () => ({ topic: passedIn }) };

    expect(() =>
      overrideLogicalIds(user, (r) => ({ Deployed: r.topic })).build(stack, "User"),
    ).toThrow(/"Deployed" selects .*PassedIn.*existed before the component built/);
  });

  it("keeps an at() pin placed outside it", () => {
    const stack = newStack();

    compose(
      {
        topics: at(
          "Pinned",
          overrideLogicalIds(topics, (r) => ({ Deployed: r.topic })),
        ),
      },
      { topics: [] },
    ).build(stack, "System");

    expect(stack.node.tryFindChild("PinnedOther")).toBeDefined();
    expect(logicalIds(stack)).toContain("Deployed");
  });

  it("throws at synth when an at() pin is hidden inside it", () => {
    expect(() =>
      compose(
        { topics: overrideLogicalIds(at("Pinned", topics), (r) => ({ Deployed: r.topic })) },
        { topics: [] },
      ).build(newStack(), "System"),
    ).toThrow(expect.objectContaining({ name: "BuildIdMismatchError" }));
  });
});
