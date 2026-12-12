import { describe, expect, it } from "vitest";
import { Template } from "aws-cdk-lib/assertions";
import { Role, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { Activity, DefinitionBody, Pass, StateMachine } from "aws-cdk-lib/aws-stepfunctions";
import { assertCapabilitiesCovered, newStack, policyJson } from "@composurecdk/cdk-testing";
import { ref } from "@composurecdk/core";
import { activityGrants, stateMachineGrants } from "../src/grants.js";

function setup() {
  const stack = newStack();
  const stateMachine = new StateMachine(stack, "Workflow", {
    definitionBody: DefinitionBody.fromChainable(new Pass(stack, "Pass")),
  });
  const role = new Role(stack, "Caller", {
    assumedBy: new ServicePrincipal("lambda.amazonaws.com"),
  });
  return { stack, stateMachine, role };
}

const CAPABILITIES = [
  ["startExecution", "states:StartExecution"],
  ["startSyncExecution", "states:StartSyncExecution"],
  ["listExecutions", "states:ListExecutions"],
  ["read", "states:DescribeExecution"],
  ["taskResponse", "states:SendTaskSuccess"],
  ["redriveExecution", "states:RedriveExecution"],
] as const;

describe("stateMachineGrants", () => {
  it("covers every capability stateMachineGrants exposes", () => {
    assertCapabilitiesCovered(stateMachineGrants, CAPABILITIES);
  });

  it.each(CAPABILITIES)("%s delegates to the native grant method", (capability, action) => {
    const { stack, stateMachine, role } = setup();

    stateMachineGrants[capability](stateMachine).applyTo(role, {});

    const template = Template.fromStack(stack);
    expect(JSON.stringify(template.toJSON())).toContain(action);
    template.resourceCountIs("AWS::IAM::Policy", 1);
  });

  it("listExecutions grants only states:ListExecutions, on the state machine", () => {
    const { stack, stateMachine, role } = setup();

    stateMachineGrants.listExecutions(stateMachine).applyTo(role, {});

    Template.fromStack(stack).hasResourceProperties("AWS::IAM::Policy", {
      PolicyDocument: {
        Statement: [
          {
            Action: "states:ListExecutions",
            Effect: "Allow",
            Resource: stack.resolve(stateMachine.stateMachineArn) as unknown,
          },
        ],
      },
    });
  });

  it("resolves a Resolvable state machine from the build context before granting", () => {
    const { stack, stateMachine, role } = setup();

    stateMachineGrants
      .startExecution(ref<{ stateMachine: StateMachine }>("workflow").get("stateMachine"))
      .applyTo(role, { workflow: { stateMachine } });

    expect(policyJson(stack)).toContain("states:StartExecution");
  });
});

describe("activityGrants", () => {
  it("covers every capability activityGrants exposes", () => {
    assertCapabilitiesCovered(activityGrants, ["worker"]);
  });

  it("worker lets the grantee poll for tasks and report their result", () => {
    const stack = newStack();
    const activity = new Activity(stack, "Review");
    const role = new Role(stack, "Worker", {
      assumedBy: new ServicePrincipal("lambda.amazonaws.com"),
    });

    activityGrants
      .worker(ref<{ activity: Activity }>("review").get("activity"))
      .applyTo(role, { review: { activity } });

    const json = policyJson(stack);
    for (const action of [
      "GetActivityTask",
      "SendTaskSuccess",
      "SendTaskFailure",
      "SendTaskHeartbeat",
    ]) {
      expect(json).toContain(`states:${action}`);
    }
  });
});
