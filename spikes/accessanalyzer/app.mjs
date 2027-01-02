// Throwaway sandbox app for the IAM Access Analyzer tests T1–T6 in
// https://github.com/laazyj/composureCDK/issues/1084. Not for merging.
// README.md next to this file is the runbook.
//
// It uses raw CfnAnalyzer on purpose: the results must not depend on the
// builder the tests are meant to shape.
import {
  App,
  Aws,
  CfnOutput,
  Duration,
  LegacyStackSynthesizer,
  RemovalPolicy,
  Stack,
  Tags,
} from "aws-cdk-lib";
import { CfnAnalyzer } from "aws-cdk-lib/aws-accessanalyzer";
import { CfnRule } from "aws-cdk-lib/aws-events";
import { AccountPrincipal, PolicyStatement, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { Key } from "aws-cdk-lib/aws-kms";
import { LogGroup, ResourcePolicy, RetentionDays } from "aws-cdk-lib/aws-logs";
import { BlockPublicAccess, Bucket, BucketEncryption } from "aws-cdk-lib/aws-s3";
import { Topic } from "aws-cdk-lib/aws-sns";
import { createBudgetsTopicPolicies } from "@composurecdk/budgets";
import { createRoleBuilder, githubActions } from "@composurecdk/iam";

// No assets or custom resources, so neither Region needs a bootstrap.
const app = new App({ defaultStackSynthesizer: new LegacyStackSynthesizer() });
Tags.of(app).add("Project", "AaSpike");

/** Reads a context value, which must be one of `options`. */
const choice = (key, options) => {
  const value = app.node.tryGetContext(key);
  if (!options.includes(value)) {
    throw new Error(
      `Context "${key}" must be one of ${options.join(", ")} (got ${value}). See README.md.`,
    );
  }
  return value;
};

// Set on each deploy: "1" (T1, T2, T4, T5) or "2" (T3, T4).
const phase = Number(choice("phase", ["1", "2"]));
// Set once for the run, in cdk.json.
const providerMode = choice("provider", ["create", "import"]);
const externalAccount = app.node.tryGetContext("externalAccount") || undefined;
// T6 only: "rename" sets an AnalyzerName; "logicalId" moves the analyzer to a new logical ID.
const t6 = app.node.tryGetContext("t6") ?? "none";
if (!["none", "rename", "logicalId"].includes(t6)) {
  throw new Error(`Context "t6" must be rename or logicalId (got ${t6}).`);
}

const HOME_REGION = "eu-west-2";
const REGIONS = [HOME_REGION, "us-east-1"];
const LOG_GROUP_NAME = "/aa-spike/access-analyzer-events";
const RESOURCES_STACK = "AaSpikeResources";
const ROLE_PREFIX = "AaSpike-GitHub";
const GITHUB_PROVIDER_FRAGMENT = "oidc-provider/token.actions.githubusercontent.com";

const stackProps = (region) => ({
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region },
  description: "Throwaway: Access Analyzer sandbox tests, laazyj/composureCDK#1084",
});
// Built from the name: the analyzer in us-east-1 can't reference the eu-west-2
// stack without a custom resource, and role D doesn't exist in phase 1.
const roleArn = (letter) =>
  `arn:${Aws.PARTITION}:iam::${Aws.ACCOUNT_ID}:role/${ROLE_PREFIX}${letter}`;

// ---------------------------------------------------------------------------
// Resources under test: GitHub OIDC roles (T1, T3–T5) and service-principal
// grants (T2). IAM is global; the bucket, topic and key live in eu-west-2.
// ---------------------------------------------------------------------------
const resources = new Stack(app, RESOURCES_STACK, stackProps(HOME_REGION));

const provider =
  providerMode === "import"
    ? githubActions.importProvider(resources, "GitHubOidc")
    : githubActions.nativeProvider().build(resources, "GitHubOidc").provider;

// Nobody can assume these roles: the repository and its IDs are made up, the
// GitHub environment does not exist, and the roles have no permissions.
const role = (letter, { named = true } = {}) => {
  const builder = createRoleBuilder()
    .assumedBy(
      githubActions.principal({
        owner: "aa-spike-owner",
        repo: "aa-spike-repo",
        ownerId: "900000000001",
        repoId: "900000000002",
        provider,
        subjects: [githubActions.Subject.environment("aa-spike-never-exists")],
      }),
    )
    .description(`Access Analyzer sandbox test role ${letter}; has no permissions`);
  if (named) builder.roleName(`${ROLE_PREFIX}${letter}`);
  builder.build(resources, `GitHub${letter}`);
};

// What each role tests, and what to expect: see "The roles and rules" in README.md.
role("A");
if (phase === 1) role("B");
role("C");
if (phase === 2) role("D");
role("E", { named: false });

// T2: grants to service principals, which the docs say produce no findings.
const bucket = new Bucket(resources, "OacBucket", {
  encryption: BucketEncryption.S3_MANAGED,
  blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
  enforceSSL: true,
  removalPolicy: RemovalPolicy.DESTROY,
});
bucket.addToResourcePolicy(
  new PolicyStatement({
    sid: "CloudFrontOacRead",
    principals: [new ServicePrincipal("cloudfront.amazonaws.com")],
    actions: ["s3:GetObject"],
    resources: [bucket.arnForObjects("*")],
    conditions: {
      StringEquals: {
        // The policy is what is analyzed, so no real distribution is needed.
        "AWS:SourceArn": `arn:${Aws.PARTITION}:cloudfront::${Aws.ACCOUNT_ID}:distribution/EAASPIKE000000`,
      },
    },
  }),
);

const topic = new Topic(resources, "ServiceTopic", { enforceSSL: true });
// The unconditioned budgets.amazonaws.com grant @composurecdk/budgets ships.
createBudgetsTopicPolicies(resources, "Budgets", [topic]);
topic.addToResourcePolicy(
  new PolicyStatement({
    sid: "EventsPublishSourceAccount",
    principals: [new ServicePrincipal("events.amazonaws.com")],
    actions: ["SNS:Publish"],
    resources: [topic.topicArn],
    conditions: { StringEquals: { "aws:SourceAccount": Aws.ACCOUNT_ID } },
  }),
);
if (externalAccount) {
  // Positive control: a grant to a real account outside the zone of trust
  // should produce a finding, which shows the topic was analyzed.
  topic.addToResourcePolicy(
    new PolicyStatement({
      sid: "ExternalAccountControl",
      principals: [new AccountPrincipal(externalAccount)],
      actions: ["SNS:GetTopicAttributes"],
      resources: [topic.topicArn],
    }),
  );
}

const key = new Key(resources, "LogsKey", {
  description: "Access Analyzer sandbox test key",
  // Free while pending deletion; 7 days is the shortest window.
  pendingWindow: Duration.days(7),
  removalPolicy: RemovalPolicy.DESTROY,
});
key.addToResourcePolicy(
  new PolicyStatement({
    sid: "CloudWatchLogsUse",
    principals: [new ServicePrincipal(`logs.${HOME_REGION}.amazonaws.com`)],
    actions: [
      "kms:Encrypt*",
      "kms:Decrypt*",
      "kms:ReEncrypt*",
      "kms:GenerateDataKey*",
      "kms:Describe*",
    ],
    resources: ["*"],
    conditions: {
      ArnLike: {
        "kms:EncryptionContext:aws:logs:arn": `arn:${Aws.PARTITION}:logs:${HOME_REGION}:${Aws.ACCOUNT_ID}:log-group:*`,
      },
    },
  }),
);

// ---------------------------------------------------------------------------
// One account analyzer per Region (T5), with every Access Analyzer event
// captured to a log group (T4).
// ---------------------------------------------------------------------------
const githubRule = (ruleName, resourceCriterion, extra = []) => ({
  ruleName,
  filter: [
    { property: "resourceType", eq: ["AWS::IAM::Role"] },
    { property: "resource", ...resourceCriterion },
    { property: "principal.Federated", contains: [GITHUB_PROVIDER_FRAGMENT] },
    { property: "isPublic", eq: ["false"] },
    ...extra,
  ],
});

for (const region of REGIONS) {
  const stack = new Stack(app, `AaSpikeAnalyzer-${region}`, stackProps(region));
  // T1 needs the roles to exist before the analyzer's first scan.
  stack.addDependency(resources);

  const logGroup = new LogGroup(stack, "Events", {
    logGroupName: LOG_GROUP_NAME,
    retention: RetentionDays.ONE_MONTH,
    removalPolicy: RemovalPolicy.DESTROY,
  });
  const logsPolicy = new ResourcePolicy(stack, "EventsToLogs", {
    resourcePolicyName: "AaSpikeEventsToLogs",
    policyStatements: [
      new PolicyStatement({
        principals: [
          new ServicePrincipal("events.amazonaws.com"),
          new ServicePrincipal("delivery.logs.amazonaws.com"),
        ],
        actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [logGroup.logGroupArn],
      }),
    ],
  });
  const capture = new CfnRule(stack, "CaptureAll", {
    description: "Every Access Analyzer event, with no status filter (T4)",
    eventPattern: { source: ["aws.access-analyzer"] },
    targets: [{ id: "Logs", arn: logGroup.logGroupArn }],
  });
  capture.node.addDependency(logsPolicy);

  const rules = [
    githubRule("GitHubABD", { eq: [roleArn("A"), roleArn("B"), roleArn("D")] }),
    githubRule("GitHubGeneratedName", { contains: [`:role/${RESOURCES_STACK}-GitHubE`] }, [
      { property: "resourceOwnerAccount", eq: [Aws.ACCOUNT_ID] },
    ]),
  ];
  if (phase === 2) rules.push(githubRule("GitHubC", { eq: [roleArn("C")] }));

  // Both T6 variants need a replacement: "logicalId" as a switch from a raw
  // CfnAnalyzer to the builder would, "rename" by setting a name it didn't have.
  const analyzer = new CfnAnalyzer(stack, t6 === "logicalId" ? "AnalyzerMoved" : "Analyzer", {
    type: "ACCOUNT",
    analyzerName: t6 === "rename" ? `AaSpikeRenamed-${region}` : undefined,
    archiveRules: rules,
  });
  // Capture events from the analyzer's first scan onwards.
  analyzer.node.addDependency(capture);

  new CfnOutput(stack, "AnalyzerArn", { value: analyzer.attrArn });
}

app.synth();
