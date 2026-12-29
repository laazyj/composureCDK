## 0.18.5 (2026-12-29)

### 🚀 Features

- **cloudtrail:** add a trail builder, with organization trail support ([#1127](https://github.com/laazyj/composureCDK/pull/1127), [#1074](https://github.com/laazyj/composureCDK/issues/1074))
- **cloudtrail:** add filter patterns for Security Hub and IAM changes ([#1130](https://github.com/laazyj/composureCDK/pull/1130), [#1128](https://github.com/laazyj/composureCDK/issues/1128))
- **logs:** add a metric filter builder, with alarms ([#1129](https://github.com/laazyj/composureCDK/pull/1129))

### 💀 Thank You

- Jason Duffett

## 0.18.4 (2026-12-28)

### 🚀 Features

- **costexplorer:** add Cost Anomaly Detection monitor and subscription builders ([#1088](https://github.com/laazyj/composureCDK/pull/1088), [#1085](https://github.com/laazyj/composureCDK/issues/1085))

### 💀 Thank You

- Jason Duffett

## 0.18.3 (2026-12-26)

### 🚀 Features

- **budgets:** add budget actions that apply an SCP or IAM policy, or stop instances ([#1087](https://github.com/laazyj/composureCDK/pull/1087), [#1086](https://github.com/laazyj/composureCDK/issues/1086))
- **budgets:** tag budgets, their actions and alarms with .tag() ([#1095](https://github.com/laazyj/composureCDK/pull/1095))
- **events:** tag rules and their alarms with .tag() ([#1097](https://github.com/laazyj/composureCDK/pull/1097))
- **organizations:** add organizationsPolicy, which checks policy attachments across the app ([#1089](https://github.com/laazyj/composureCDK/pull/1089), [#1083](https://github.com/laazyj/composureCDK/issues/1083))
- **organizations:** an organizational unit builder that policies attach to by ref ([#1106](https://github.com/laazyj/composureCDK/pull/1106), [#1081](https://github.com/laazyj/composureCDK/issues/1081))
- **organizations:** rename guardrails to scpGuardrails ([#1109](https://github.com/laazyj/composureCDK/pull/1109))
- **organizations:** add a declarative policy builder, with S3 policies ([#1110](https://github.com/laazyj/composureCDK/pull/1110), [#1078](https://github.com/laazyj/composureCDK/issues/1078))
- **organizations:** add EC2 declarative policy content ([#1111](https://github.com/laazyj/composureCDK/pull/1111), [#1079](https://github.com/laazyj/composureCDK/issues/1079))
- **organizations:** add AI services opt-out policy content ([#1112](https://github.com/laazyj/composureCDK/pull/1112), [#1080](https://github.com/laazyj/composureCDK/issues/1080))
- **organizations:** add a resource control policy builder ([#1113](https://github.com/laazyj/composureCDK/pull/1113))
- **ses:** tag email identities with .tag() ([#1099](https://github.com/laazyj/composureCDK/pull/1099))
- **ses:** tag receipt rule sets' activation log group with .tag() ([#1103](https://github.com/laazyj/composureCDK/pull/1103))

### 🩹 Fixes

- **organizations:** count S3, Bedrock, Inspector and upgrade rollout policies in organizationsPolicy ([#1107](https://github.com/laazyj/composureCDK/pull/1107))

### 💀 Thank You

- Jason Duffett

## 0.18.2 (2026-12-18)

### 🚀 Features

- **iam:** pin GitHub repository and owner IDs in githubActions.principal ([#1055](https://github.com/laazyj/composureCDK/pull/1055), [#1053](https://github.com/laazyj/composureCDK/issues/1053))
- **iam:** let githubActions.principal survive a repository rename ([#1061](https://github.com/laazyj/composureCDK/pull/1061), [#1057](https://github.com/laazyj/composureCDK/issues/1057))
- **iam:** add permissionsBoundaryPolicy, which bounds the roles CDK adds after aspects run ([#1070](https://github.com/laazyj/composureCDK/pull/1070), [#1069](https://github.com/laazyj/composureCDK/issues/1069))

### 🩹 Fixes

- **cloudformation:** check a response headers policy's comment in templateTextPolicy ([#1054](https://github.com/laazyj/composureCDK/pull/1054), [#1047](https://github.com/laazyj/composureCDK/issues/1047))

### 💀 Thank You

- Jason Duffett

## 0.18.1 (2026-12-16)

### 🚀 Features

- **cloudfront:** extend the default security headers instead of replacing them ([#1034](https://github.com/laazyj/composureCDK/pull/1034))
- **cloudfront:** share a response headers policy across distributions by ref ([#1035](https://github.com/laazyj/composureCDK/pull/1035), [#1033](https://github.com/laazyj/composureCDK/issues/1033))
- **iam:** add a builder for the native OIDC provider ([#1044](https://github.com/laazyj/composureCDK/pull/1044), [#1036](https://github.com/laazyj/composureCDK/issues/1036))

### 💀 Thank You

- Jason Duffett

## 0.18.0 (2026-12-15)

### 🚀 Features

- type the scope builders and helpers build into as Construct ([#1006](https://github.com/laazyj/composureCDK/pull/1006))
- ⚠️ **apigateway:** default a REST API custom domain's endpointType to the API's own ([#1015](https://github.com/laazyj/composureCDK/pull/1015), [#898](https://github.com/laazyj/composureCDK/issues/898))
- **cloudformation:** let templateTextPolicy check nested fields such as DistributionConfig.Comment ([#995](https://github.com/laazyj/composureCDK/pull/995), [#922](https://github.com/laazyj/composureCDK/issues/922))
- **cloudformation:** add tagPolicy, which validates every synthesised tag ([#1014](https://github.com/laazyj/composureCDK/pull/1014), [#931](https://github.com/laazyj/composureCDK/issues/931))
- ⚠️ **cloudfront:** default access logs to standard logging (v2) in us-east-1 ([#973](https://github.com/laazyj/composureCDK/pull/973), [#793](https://github.com/laazyj/composureCDK/issues/793))
- **cloudfront:** add a KeyValueStore builder, and take a ref to one on an inline function ([#997](https://github.com/laazyj/composureCDK/pull/997), [#910](https://github.com/laazyj/composureCDK/issues/910))
- ⚠️ **cloudwatch:** let an alarm's definition carry labels a policy can match on ([#978](https://github.com/laazyj/composureCDK/pull/978), [#951](https://github.com/laazyj/composureCDK/issues/951))
- **cloudwatch:** let an alarmActionsPolicy rule build its actions from the alarm it matched ([#990](https://github.com/laazyj/composureCDK/pull/990), [#950](https://github.com/laazyj/composureCDK/issues/950))
- **cloudwatch:** let alarmActionsPolicy take a ref to a component ([#1016](https://github.com/laazyj/composureCDK/pull/1016), [#908](https://github.com/laazyj/composureCDK/issues/908))
- **cloudwatch:** fail synth when an alarm action targets a topic in another region ([#1023](https://github.com/laazyj/composureCDK/pull/1023), [#1017](https://github.com/laazyj/composureCDK/issues/1017))
- **core:** type the scope a component builds into as Construct ([#1002](https://github.com/laazyj/composureCDK/pull/1002))
- **core:** add at.relative() to pin a component's id inside a subsystem ([#1013](https://github.com/laazyj/composureCDK/pull/1013), [#943](https://github.com/laazyj/composureCDK/issues/943))
- **ec2:** expose the VPC builder's subnets, by group, on VpcBuilderResult ([#1000](https://github.com/laazyj/composureCDK/pull/1000), [#906](https://github.com/laazyj/composureCDK/issues/906))
- ⚠️ **eslint-plugin:** ban IStackSynthesizer.bootstrapQualifier below 2.54.0 ([#999](https://github.com/laazyj/composureCDK/pull/999))
- ⚠️ **eslint-plugin:** trace no-cdk-api-above-floor's instance members through a const ([#1001](https://github.com/laazyj/composureCDK/pull/1001))
- **eslint-plugin:** port awslint's duration-prop-type and duration-prop-name rules ([#1007](https://github.com/laazyj/composureCDK/pull/1007), [#1004](https://github.com/laazyj/composureCDK/issues/1004))
- **eslint-plugin:** add props-default-doc and props-no-undefined-default rules ([#1008](https://github.com/laazyj/composureCDK/pull/1008), [#1003](https://github.com/laazyj/composureCDK/issues/1003))
- **eslint-plugin:** add construct-ctor, a port of awslint's rule ([#1011](https://github.com/laazyj/composureCDK/pull/1011))
- **iam:** add cdkBootstrapGrants for CI roles that assume CDK bootstrap roles ([#998](https://github.com/laazyj/composureCDK/pull/998), [#921](https://github.com/laazyj/composureCDK/issues/921))
- **lambda:** add createNodejsFunctionBuilder ([#1020](https://github.com/laazyj/composureCDK/pull/1020), [#68](https://github.com/laazyj/composureCDK/issues/68))
- **route53:** accept a ref for queryLogging.logGroupArn ([#994](https://github.com/laazyj/composureCDK/pull/994), [#923](https://github.com/laazyj/composureCDK/issues/923))
- **s3:** keep the abort-incomplete-uploads rule when lifecycleRules is replaced ([#1021](https://github.com/laazyj/composureCDK/pull/1021), [#907](https://github.com/laazyj/composureCDK/issues/907))
- **stepfunctions:** a list-executions grant on stateMachineGrants ([#996](https://github.com/laazyj/composureCDK/pull/996), [#940](https://github.com/laazyj/composureCDK/issues/940))
- ⚠️ **wafv2:** remove the deprecated rule.ipSet() ([#917](https://github.com/laazyj/composureCDK/pull/917))

### 🩹 Fixes

- **budgets:** honour a configured alarmName on the EstimatedCharges alarm ([#980](https://github.com/laazyj/composureCDK/pull/980), [#977](https://github.com/laazyj/composureCDK/issues/977))
- **eslint-plugin:** resolve construct-ctor's Construct through its import ([#1024](https://github.com/laazyj/composureCDK/pull/1024))

### ⚠️ Breaking Changes

- **apigateway:** default a REST API custom domain's endpointType to the API's own ([#1015](https://github.com/laazyj/composureCDK/pull/1015), [#898](https://github.com/laazyj/composureCDK/issues/898))
  a custom domain set with `.domainName()` and no `endpointType`,
  on an API with no endpoint configuration, changes from `REGIONAL` to `EDGE`.
  Its certificate must then be in `us-east-1`, and its alias target becomes a
  CloudFront domain. To keep a deployed regional domain, set
  `endpointType: EndpointType.REGIONAL` on it. An API with endpoint type
  `REGIONAL` is unaffected. A domain on an API with several endpoint types
  now needs `endpointType` set, and a domain on a private API now fails the
  build.
- **eslint-plugin:** trace no-cdk-api-above-floor's instance members through a const ([#1001](https://github.com/laazyj/composureCDK/pull/1001))
  no-cdk-api-above-floor now reports an instance member
  reached through a `const` bound to an aws-cdk-lib call, such as
  `const a = Annotations.of(x); a.addWarningV2(...)`, below the member's
  version. It also stops reporting a read that is the operand of `typeof`,
  or that a `typeof ... === "function"` test guards, on a direct chain such
  as `Annotations.of(x).addWarningV2`.
- **eslint-plugin:** ban IStackSynthesizer.bootstrapQualifier below 2.54.0 ([#999](https://github.com/laazyj/composureCDK/pull/999))
  no-cdk-api-above-floor now reports
  IStackSynthesizer.bootstrapQualifier where the configured floor is below
  2.54.0, and everywhere when no floor is set.
- **cloudwatch:** let an alarm's definition carry labels a policy can match on ([#978](https://github.com/laazyj/composureCDK/pull/978), [#951](https://github.com/laazyj/composureCDK/issues/951))
  `AlarmDefinition` now requires a `labels` field, and
  `AlarmMatchContext` has a required `labels` field. A builder that constructs
  `AlarmDefinition` objects itself must set `labels`, normally from
  `resolveAlarmConfig`'s result or as `{}`. Code that constructs an
  `AlarmMatchContext`, such as a test of a matcher, must set `labels` too.
- **cloudfront:** default access logs to standard logging (v2) in us-east-1 ([#973](https://github.com/laazyj/composureCDK/pull/973), [#793](https://github.com/laazyj/composureCDK/issues/793))
  a CloudFront distribution in a us-east-1 stack that does not call .accessLogs() switches from legacy logging to standard logging (v2). Its next deploy turns legacy logging off, creates the delivery and a new ACL-free bucket at <id>LogDelivery/Bucket, and drops the old <id>AccessLogs bucket from the stack, which retains it with its logs, lifecycle rules and bucket policy; delete it once you no longer need its logs. Logs then land in the new bucket under AWSLogs/<account-id>/CloudFront/, so point anything that reads them there, and the build result's accessLogsBucket returns the new bucket. CloudFront's edge locations switch to the new bucket a few minutes after the deploy. To keep legacy logging, call .accessLogs({ prefix: "logs/" }).
- **wafv2:** remove the deprecated rule.ipSet() ([#917](https://github.com/laazyj/composureCDK/pull/917))
  the wafv2 rule builder no longer has `ipSet()`. Replace
  `rule.ipSet(arn, forwardedIp)` with
  `rule.statement(ruleStatements.ipSet(arn, forwardedIp))`, importing
  `ruleStatements` from @composurecdk/wafv2. The arguments, the statement
  and the checks are unchanged.

### 💀 Thank You

- Jason Duffett

## 0.17.1 (2026-12-11)

### 🚀 Features

- point coding agents to the rules from package READMEs, core's type docs and errors ([#911](https://github.com/laazyj/composureCDK/pull/911))
- **apigateway:** return the custom domain's mapping on the result ([#965](https://github.com/laazyj/composureCDK/pull/965))
- **cloudformation:** add tagStack to tag a stack the app built ([#905](https://github.com/laazyj/composureCDK/pull/905), [#896](https://github.com/laazyj/composureCDK/issues/896))
- **cloudformation:** pin logical IDs with overrideLogicalIds ([#966](https://github.com/laazyj/composureCDK/pull/966), [#952](https://github.com/laazyj/composureCDK/issues/952))
- **cloudformation:** keep an at() pin inside overrideLogicalIds ([#968](https://github.com/laazyj/composureCDK/pull/968))
- **cloudfront:** add standard logging v2 access-log delivery ([#797](https://github.com/laazyj/composureCDK/pull/797))
- **cloudfront:** deliver standard logs (v2) for distributions outside us-east-1 ([#971](https://github.com/laazyj/composureCDK/pull/971), [#725](https://github.com/laazyj/composureCDK/issues/725))
- **core:** add wrap() so a combinator outside core keeps an at() pin ([#967](https://github.com/laazyj/composureCDK/pull/967))
- **s3:** export createAccessLogsBucketBuilder, an access-logs bucket preset ([#862](https://github.com/laazyj/composureCDK/pull/862))
- **wafv2:** typed geo, byte, size, regex and IP set match statements ([#903](https://github.com/laazyj/composureCDK/pull/903))
- **wafv2:** and, or and not statement combinators ([#904](https://github.com/laazyj/composureCDK/pull/904), [#865](https://github.com/laazyj/composureCDK/issues/865))

### 🩹 Fixes

- **ci:** stop /squash failing when GitHub closes the issue first ([#901](https://github.com/laazyj/composureCDK/pull/901))
- **cloudfront:** stop losing standard logs (v2) when an S3 log path changes ([#975](https://github.com/laazyj/composureCDK/pull/975))
- **s3:** retain a retained bucket's policy along with the bucket ([#970](https://github.com/laazyj/composureCDK/pull/970))

### 💀 Thank You

- Jason Duffett

## 0.17.0 (2026-11-25)

### 🚀 Features

- **apigateway:** accept a resolvable certificate for a REST API's custom domain ([#899](https://github.com/laazyj/composureCDK/pull/899), [#897](https://github.com/laazyj/composureCDK/issues/897))
- ⚠️ **cloudformation:** remove the deprecated singleStack and groupedStacks ([#887](https://github.com/laazyj/composureCDK/pull/887))

### 🩹 Fixes

- ⚠️ **cloudformation:** tag only the named component with tags() byComponent ([#886](https://github.com/laazyj/composureCDK/pull/886), [#882](https://github.com/laazyj/composureCDK/issues/882))

### ⚠️ Breaking Changes

- **cloudformation:** remove the deprecated singleStack and groupedStacks ([#887](https://github.com/laazyj/composureCDK/pull/887))
  @composurecdk/cloudformation no longer exports
  singleStack or groupedStacks. Import them from @composurecdk/core
  instead. Replace singleStack() with singleStack(createStackBuilder()),
  and singleStack(builder) with singleStack(builder). Replace
  groupedStacks(classify, builder) with groupedStacks(groups, placement):
  name a stack source for each group, and map every component key to its
  group.
- **cloudformation:** tag only the named component with tags() byComponent ([#886](https://github.com/laazyj/composureCDK/pull/886), [#882](https://github.com/laazyj/composureCDK/issues/882))
  a byComponent tag no longer reaches a component's
  siblings when they share a scope, and in a shared scope it reaches only
  the constructs in the component's build result. A deployed stack that
  relied on the old reach loses those tags on its next deploy. To keep
  tagging the whole scope, use system tags, or give the component a stack
  of its own. tags() also applies its tags below CDK's default
  priority now, so a tag added with Tags.of(...).add(...) at the default
  priority wins over a system or byComponent tag with the same key, even
  from a wider scope. Pass a lower priority there to keep the old result.

### 💀 Thank You

- Jason Duffett

## 0.16.0 (2026-11-23)

### 🚀 Features

- ⚠️ **core:** route every build through a typed stack strategy ([#880](https://github.com/laazyj/composureCDK/pull/880), [#855](https://github.com/laazyj/composureCDK/issues/855))
- **eslint-plugin:** add error-name-matches-class rule ([#873](https://github.com/laazyj/composureCDK/pull/873))

### ⚠️ Breaking Changes

- **core:** route every build through a typed stack strategy ([#880](https://github.com/laazyj/composureCDK/pull/880), [#855](https://github.com/laazyj/composureCDK/issues/855))
  StackStrategy.resolve(scope, systemId, componentKey) is
  replaced by place(scope, systemId, keys), which returns the scope for
  every key. A withStacks map must list every component; mark one that
  should stay in the scope passed to build() with BUILD_SCOPE. Core's
  groupedStacks(classify, factory) becomes groupedStacks(groups,
  placement), and singleStack(factory) becomes singleStack(source).
  ScopeFactory is removed: pass a built stack, or a Lifecycle such as
  { build: (scope, id) => ({ stack: new MyStack(scope, id) }) }.

### 💀 Thank You

- Jason Duffett

## 0.15.0 (2026-11-22)

### 🚀 Features

- ⚠️ type the sqs and lambda builder results' alarms by key ([#799](https://github.com/laazyj/composureCDK/pull/799), [#796](https://github.com/laazyj/composureCDK/issues/796))
- ⚠️ **acm:** type the certificate builder result's alarms by key ([#828](https://github.com/laazyj/composureCDK/pull/828), [#809](https://github.com/laazyj/composureCDK/issues/809))
- ⚠️ **apigateway:** type the API builder results' alarms by key ([#835](https://github.com/laazyj/composureCDK/pull/835), [#810](https://github.com/laazyj/composureCDK/issues/810))
- ⚠️ **bedrock:** type the bedrock builder results' alarms by key ([#838](https://github.com/laazyj/composureCDK/pull/838), [#811](https://github.com/laazyj/composureCDK/issues/811))
- ⚠️ **bedrockagentcore:** type the AgentCore builder results' alarms by key ([#841](https://github.com/laazyj/composureCDK/pull/841), [#812](https://github.com/laazyj/composureCDK/issues/812))
- ⚠️ **budgets:** type the budget builder results' alarms by key ([#832](https://github.com/laazyj/composureCDK/pull/832), [#813](https://github.com/laazyj/composureCDK/issues/813))
- ⚠️ **cloudfront:** type the cloudfront builder results' alarms by key ([#806](https://github.com/laazyj/composureCDK/pull/806))
- **cloudfront:** accept a ref for the distribution's web ACL ([#850](https://github.com/laazyj/composureCDK/pull/850))
- **cloudwatch:** add a composite alarm builder ([#795](https://github.com/laazyj/composureCDK/pull/795), [#785](https://github.com/laazyj/composureCDK/issues/785))
- **cloudwatch:** add requireAlarms to fail at synth on an absent alarm ([#805](https://github.com/laazyj/composureCDK/pull/805))
- **core:** declare a component's deploy-time dependencies with dependsOn() ([#751](https://github.com/laazyj/composureCDK/pull/751), [#732](https://github.com/laazyj/composureCDK/issues/732))
- ⚠️ **core:** throw when an at() pin is built under another id ([#854](https://github.com/laazyj/composureCDK/pull/854), [#853](https://github.com/laazyj/composureCDK/issues/853))
- ⚠️ **dynamodb:** type the table builder results' alarms by key ([#834](https://github.com/laazyj/composureCDK/pull/834), [#814](https://github.com/laazyj/composureCDK/issues/814))
- ⚠️ **ec2:** type the ec2 builder results' alarms by key ([#839](https://github.com/laazyj/composureCDK/pull/839), [#815](https://github.com/laazyj/composureCDK/issues/815))
- ⚠️ **eslint-plugin:** move constraint-metadata-required to the recommended preset ([#863](https://github.com/laazyj/composureCDK/pull/863), [#803](https://github.com/laazyj/composureCDK/issues/803))
- ⚠️ **events:** type the rule builder result's alarms by key ([#831](https://github.com/laazyj/composureCDK/pull/831), [#816](https://github.com/laazyj/composureCDK/issues/816))
- **examples:** check the fulfilment workflow's DynamoDB expressions at synth ([#786](https://github.com/laazyj/composureCDK/pull/786))
- **examples:** put the CRUD API behind a WAF web ACL ([#851](https://github.com/laazyj/composureCDK/pull/851), [#708](https://github.com/laazyj/composureCDK/issues/708))
- ⚠️ **kinesis:** type the stream builder results' alarms by key ([#833](https://github.com/laazyj/composureCDK/pull/833), [#817](https://github.com/laazyj/composureCDK/issues/817))
- ⚠️ **kms:** type the key builder result's alarms by key ([#827](https://github.com/laazyj/composureCDK/pull/827), [#818](https://github.com/laazyj/composureCDK/issues/818))
- ⚠️ **neptune:** type the cluster builder result's alarms by key ([#829](https://github.com/laazyj/composureCDK/pull/829), [#819](https://github.com/laazyj/composureCDK/issues/819))
- **organizations:** add the service control policy builder ([#682](https://github.com/laazyj/composureCDK/pull/682))
- **organizations:** add the guardrails SCP statement library ([#683](https://github.com/laazyj/composureCDK/pull/683), [#25](https://github.com/laazyj/composureCDK/issues/25))
- ⚠️ **route53:** type the health-check builder results' alarms by key ([#836](https://github.com/laazyj/composureCDK/pull/836), [#820](https://github.com/laazyj/composureCDK/issues/820))
- ⚠️ **s3:** type the bucket builder result's alarms by key ([#825](https://github.com/laazyj/composureCDK/pull/825), [#821](https://github.com/laazyj/composureCDK/issues/821))
- **sns:** stop shipping topic alarms that cannot fire or be heard ([#781](https://github.com/laazyj/composureCDK/pull/781), [#779](https://github.com/laazyj/composureCDK/issues/779), [#780](https://github.com/laazyj/composureCDK/issues/780))
- ⚠️ **sns:** type the topic builder result's alarms by key ([#830](https://github.com/laazyj/composureCDK/pull/830), [#822](https://github.com/laazyj/composureCDK/issues/822))
- ⚠️ **stepfunctions:** type the stepfunctions builder results' alarms by key ([#840](https://github.com/laazyj/composureCDK/pull/840), [#823](https://github.com/laazyj/composureCDK/issues/823))
- ⚠️ **wafv2:** type the web ACL builder result's alarms by key ([#837](https://github.com/laazyj/composureCDK/pull/837), [#824](https://github.com/laazyj/composureCDK/issues/824))
- **wafv2:** add typed rule helpers for rate limits, headers, managed groups and IP sets ([#848](https://github.com/laazyj/composureCDK/pull/848))

### 🩹 Fixes

- ⚠️ sanitise user-supplied keys in construct ids ([#849](https://github.com/laazyj/composureCDK/pull/849), [#807](https://github.com/laazyj/composureCDK/issues/807))
- **s3:** disable ACLs on the auto-created access-logs bucket ([#603](https://github.com/laazyj/composureCDK/pull/603), [#502](https://github.com/laazyj/composureCDK/issues/502))
- **wafv2:** reject a web ACL description CloudFormation would reject ([#852](https://github.com/laazyj/composureCDK/pull/852))

### ⚠️ Breaking Changes

- **eslint-plugin:** move constraint-metadata-required to the recommended preset ([#863](https://github.com/laazyj/composureCDK/pull/863), [#803](https://github.com/laazyj/composureCDK/issues/803))
  composurecdk/constraint-metadata-required moves from
  the internal preset to recommended, so a consumer extending recommended
  now gets it at error. It also stops reporting on stringConstraint calls
  that do not come from @composurecdk/cloudformation, and its
  missing-field message is reworded.
- **core:** throw when an at() pin is built under another id ([#854](https://github.com/laazyj/composureCDK/pull/854), [#853](https://github.com/laazyj/composureCDK/issues/853))
  a component whose at() pin is hidden by a wrapper, or
  that carries two different at() pins, now fails at synth instead of
  building under the outer id. If such a component is already deployed,
  its resources live at the outer id: remove the inner at() to keep them.
  Otherwise move at() outermost so the component builds under its pin.
- sanitise user-supplied keys in construct ids ([#849](https://github.com/laazyj/composureCDK/pull/849), [#807](https://github.com/laazyj/composureCDK/issues/807))
  a deployed alarm, volume attachment, SNS subscription
  or gateway target whose key contains `/` or a control character gets a
  new logical id, so CloudFormation replaces it. Previously constructs
  rewrote `/` to `--`; the id now uses `-`. To keep the old resource,
  rename the key, or for an alarm pin its id with
  `.constructId("<old id>")`. A key containing `{ } [ ]` now throws. A
  gateway target factory that used its second argument as the target
  name now receives the sanitised key; name the target from the key you
  passed to addTarget instead.
- **bedrockagentcore:** type the AgentCore builder results' alarms by key ([#841](https://github.com/laazyj/composureCDK/pull/841), [#812](https://github.com/laazyj/composureCDK/issues/812))
- **stepfunctions:** type the stepfunctions builder results' alarms by key ([#840](https://github.com/laazyj/composureCDK/pull/840), [#823](https://github.com/laazyj/composureCDK/issues/823))
- **ec2:** type the ec2 builder results' alarms by key ([#839](https://github.com/laazyj/composureCDK/pull/839), [#815](https://github.com/laazyj/composureCDK/issues/815))
- **bedrock:** type the bedrock builder results' alarms by key ([#838](https://github.com/laazyj/composureCDK/pull/838), [#811](https://github.com/laazyj/composureCDK/issues/811))
- **wafv2:** type the web ACL builder result's alarms by key ([#837](https://github.com/laazyj/composureCDK/pull/837), [#824](https://github.com/laazyj/composureCDK/issues/824))
- **route53:** type the health-check builder results' alarms by key ([#836](https://github.com/laazyj/composureCDK/pull/836), [#820](https://github.com/laazyj/composureCDK/issues/820))
- **apigateway:** type the API builder results' alarms by key ([#835](https://github.com/laazyj/composureCDK/pull/835), [#810](https://github.com/laazyj/composureCDK/issues/810))
- **dynamodb:** type the table builder results' alarms by key ([#834](https://github.com/laazyj/composureCDK/pull/834), [#814](https://github.com/laazyj/composureCDK/issues/814))
- **kinesis:** type the stream builder results' alarms by key ([#833](https://github.com/laazyj/composureCDK/pull/833), [#817](https://github.com/laazyj/composureCDK/issues/817))
- **budgets:** type the budget builder results' alarms by key ([#832](https://github.com/laazyj/composureCDK/pull/832), [#813](https://github.com/laazyj/composureCDK/issues/813))
- **events:** type the rule builder result's alarms by key ([#831](https://github.com/laazyj/composureCDK/pull/831), [#816](https://github.com/laazyj/composureCDK/issues/816))
- **sns:** type the topic builder result's alarms by key ([#830](https://github.com/laazyj/composureCDK/pull/830), [#822](https://github.com/laazyj/composureCDK/issues/822))
- **acm:** type the certificate builder result's alarms by key ([#828](https://github.com/laazyj/composureCDK/pull/828), [#809](https://github.com/laazyj/composureCDK/issues/809))
- **neptune:** type the cluster builder result's alarms by key ([#829](https://github.com/laazyj/composureCDK/pull/829), [#819](https://github.com/laazyj/composureCDK/issues/819))
- **kms:** type the key builder result's alarms by key ([#827](https://github.com/laazyj/composureCDK/pull/827), [#818](https://github.com/laazyj/composureCDK/issues/818))
- **s3:** type the bucket builder result's alarms by key ([#825](https://github.com/laazyj/composureCDK/pull/825), [#821](https://github.com/laazyj/composureCDK/issues/821))
- **cloudfront:** type the cloudfront builder results' alarms by key ([#806](https://github.com/laazyj/composureCDK/pull/806))
- type the sqs and lambda builder results' alarms by key ([#799](https://github.com/laazyj/composureCDK/pull/799), [#796](https://github.com/laazyj/composureCDK/issues/796))

### 💀 Thank You

- Jason Duffett

## 0.14.0 (2026-11-15)

### 🚀 Features

- ⚠️ **apigateway:** manage the stage's execution log group ([#712](https://github.com/laazyj/composureCDK/pull/712), [#707](https://github.com/laazyj/composureCDK/issues/707))
- **apigateway:** add a configure hook to accessLogging ([#717](https://github.com/laazyj/composureCDK/pull/717), [#716](https://github.com/laazyj/composureCDK/issues/716))
- **apigateway:** accept a Resolvable for the REST API resource policy ([#760](https://github.com/laazyj/composureCDK/pull/760))
- **cloudfront:** acknowledge CDK's list-bucket warning when a default root object is set ([#737](https://github.com/laazyj/composureCDK/pull/737))
- **cloudwatch:** add addAlarms() to every builder that has addAlarm ([#711](https://github.com/laazyj/composureCDK/pull/711))
- **dynamodb:** accept a Resolvable for the table resource policy ([#764](https://github.com/laazyj/composureCDK/pull/764))
- **eslint-plugin:** add add-alarm-requires-add-alarms rule ([#714](https://github.com/laazyj/composureCDK/pull/714))
- **iam:** add a general conditions option to openIdConnectPrincipal ([#721](https://github.com/laazyj/composureCDK/pull/721), [#715](https://github.com/laazyj/composureCDK/issues/715))
- **kinesis:** declarative stream resource-policy statements ([#749](https://github.com/laazyj/composureCDK/pull/749))
- **kms:** declarative key-policy statements ([#748](https://github.com/laazyj/composureCDK/pull/748))
- **lambda:** accept a bucket as a stream source's onFailure, with a least-privilege grant ([#710](https://github.com/laazyj/composureCDK/pull/710), [#642](https://github.com/laazyj/composureCDK/issues/642))
- **s3:** accept a Resolvable for BucketDeploymentBuilder sources ([#727](https://github.com/laazyj/composureCDK/pull/727), [#726](https://github.com/laazyj/composureCDK/issues/726))
- **s3:** declarative bucket resource-policy statements ([#734](https://github.com/laazyj/composureCDK/pull/734))
- **sns:** declarative topic resource-policy statements ([#768](https://github.com/laazyj/composureCDK/pull/768))
- **sqs:** declarative queue resource-policy statements ([#747](https://github.com/laazyj/composureCDK/pull/747))
- **stepfunctions:** add account-level quota alarms ([#770](https://github.com/laazyj/composureCDK/pull/770), [#601](https://github.com/laazyj/composureCDK/issues/601))
- **wafv2:** add @composurecdk/wafv2 with createWebAclBuilder ([#730](https://github.com/laazyj/composureCDK/pull/730))
- **wafv2:** log web ACL traffic by default, redacted ([#731](https://github.com/laazyj/composureCDK/pull/731))
- **wafv2:** add web ACL metrics and alarms ([#750](https://github.com/laazyj/composureCDK/pull/750))

### 🩹 Fixes

- **cloudfront:** apply the TLS minimumProtocolVersion default only with a certificate ([#728](https://github.com/laazyj/composureCDK/pull/728), [#724](https://github.com/laazyj/composureCDK/issues/724))
- **iam:** pass fully-qualified condition keys through openIdConnectPrincipal ([#709](https://github.com/laazyj/composureCDK/pull/709), [#705](https://github.com/laazyj/composureCDK/issues/705))
- **iam:** reject an openIdConnectPrincipal issuerHost that is a URL ([#741](https://github.com/laazyj/composureCDK/pull/741), [#738](https://github.com/laazyj/composureCDK/issues/738))
- **iam:** reject oidcClaim under operators that do not substitute policy variables ([#742](https://github.com/laazyj/composureCDK/pull/742), [#739](https://github.com/laazyj/composureCDK/issues/739))

### ⚠️ Breaking Changes

- **apigateway:** manage the stage's execution log group ([#712](https://github.com/laazyj/composureCDK/pull/712), [#707](https://github.com/laazyj/composureCDK/issues/707))
  an API that has already served traffic with execution
  logging on (the default loggingLevel is INFO) already has a group of
  that name, created by API Gateway, and the deploy fails because
  CloudFormation cannot create it. Delete the existing group before
  deploying, or set .executionLogging(false).

### 💀 Thank You

- Jason Duffett

## 0.13.0 (2026-11-10)

### 🚀 Features

- **core:** add scoped() to build a composed system under its own construct ([#702](https://github.com/laazyj/composureCDK/pull/702), [#644](https://github.com/laazyj/composureCDK/issues/644))

### 💀 Thank You

- Jason Duffett

## 0.12.1 (2026-11-10)

### 🚀 Features

- **dynamodb:** add an update-only table grant ([#698](https://github.com/laazyj/composureCDK/pull/698), [#669](https://github.com/laazyj/composureCDK/issues/669))
- **events:** scope sqsTarget's grants to the rule when the queue has a KMS key ([#701](https://github.com/laazyj/composureCDK/pull/701), [#648](https://github.com/laazyj/composureCDK/issues/648))
- **sns:** create the topic redrive alarms only when a subscription has a dead-letter queue ([#697](https://github.com/laazyj/composureCDK/pull/697), [#678](https://github.com/laazyj/composureCDK/issues/678))

### 🩹 Fixes

- **cloudwatch:** include construct path in default alarm names ([#700](https://github.com/laazyj/composureCDK/pull/700), [#649](https://github.com/laazyj/composureCDK/issues/649))
- **ec2:** condition the default VPC flow-log role's trust policy ([#699](https://github.com/laazyj/composureCDK/pull/699), [#661](https://github.com/laazyj/composureCDK/issues/661))
- **sqs:** resolve a Resolvable deadLetterQueue at build ([#696](https://github.com/laazyj/composureCDK/pull/696), [#695](https://github.com/laazyj/composureCDK/issues/695))

### 💀 Thank You

- Jason Duffett

## 0.12.0 (2026-11-09)

### 🚀 Features

- **examples:** add Kinesis telemetry pipeline example ([#676](https://github.com/laazyj/composureCDK/pull/676))
- **kinesis:** add @composurecdk/kinesis with createStreamBuilder ([#672](https://github.com/laazyj/composureCDK/pull/672))
- **kinesis:** add recommended stream alarms ([#689](https://github.com/laazyj/composureCDK/pull/689))
- **kinesis:** add createStreamConsumerBuilder for enhanced fan-out ([#690](https://github.com/laazyj/composureCDK/pull/690))
- **lambda:** add kinesisEventSource and kinesisConsumerEventSource ([#691](https://github.com/laazyj/composureCDK/pull/691))

### 🩹 Fixes

- **apigateway:** avoid false drift on access logs ([#667](https://github.com/laazyj/composureCDK/pull/667), [#665](https://github.com/laazyj/composureCDK/issues/665))
- **ci:** move the zizmor pin out of .github/ so Dependabot can bump it ([#659](https://github.com/laazyj/composureCDK/pull/659), [#651](https://github.com/laazyj/composureCDK/issues/651))
- **ci:** only fail on net-new advisories ([#668](https://github.com/laazyj/composureCDK/pull/668), [#666](https://github.com/laazyj/composureCDK/issues/666))
- **cloudfront:** redirect HTTP to HTTPS on path behaviors ([#655](https://github.com/laazyj/composureCDK/pull/655), [#654](https://github.com/laazyj/composureCDK/issues/654))
- **cloudfront:** apply security response headers on path behaviors ([#656](https://github.com/laazyj/composureCDK/pull/656))
- **ec2:** grant flow-log DescribeLogStreams on the bare log-group ARN ([#658](https://github.com/laazyj/composureCDK/pull/658), [#652](https://github.com/laazyj/composureCDK/issues/652))
- **sns:** grant SNS the KMS key of a subscription dead-letter queue ([#680](https://github.com/laazyj/composureCDK/pull/680), [#679](https://github.com/laazyj/composureCDK/issues/679))

### 💀 Thank You

- Jason Duffett

## 0.11.2 (2026-10-26)

### 🚀 Features

- **bedrock:** grant model ids that arrive as strings ([#629](https://github.com/laazyj/composureCDK/pull/629))
- **dynamodb:** add a put-only table grant ([#630](https://github.com/laazyj/composureCDK/pull/630), [#625](https://github.com/laazyj/composureCDK/issues/625))
- **events:** accept a Resolvable eventPattern on the rule builder ([#640](https://github.com/laazyj/composureCDK/pull/640), [#637](https://github.com/laazyj/composureCDK/issues/637))
- **events:** create the rule DLQ alarms only when a target has a dead-letter queue ([#639](https://github.com/laazyj/composureCDK/pull/639), [#636](https://github.com/laazyj/composureCDK/issues/636))
- **kms:** add a keyGrants helper for GetPublicKey ([#631](https://github.com/laazyj/composureCDK/pull/631), [#624](https://github.com/laazyj/composureCDK/issues/624))

### 💀 Thank You

- Jason Duffett

## 0.11.1 (2026-10-16)

### 🚀 Features

- **route53:** make DNS query logging opt-in ([#610](https://github.com/laazyj/composureCDK/pull/610), [#142](https://github.com/laazyj/composureCDK/issues/142))
- **stepfunctions:** publish versions and route aliases to them ([#607](https://github.com/laazyj/composureCDK/pull/607))

### 💀 Thank You

- Jason Duffett

## 0.11.0 (2026-10-04)

### 🚀 Features

- ⚠️ **eslint-plugin:** compare no-cdk-api-above-floor against a configured floor ([25f2569](https://github.com/laazyj/composureCDK/commit/25f2569))
- **examples:** give CDK's helper Lambdas stack-owned log groups under cleanDeskPolicy ([dd33906](https://github.com/laazyj/composureCDK/commit/dd33906))
- **examples:** add the fulfilment workflow example ([#599](https://github.com/laazyj/composureCDK/pull/599))
- **ses:** publish the inbound MX record with .publishInboundMx() ([#571](https://github.com/laazyj/composureCDK/pull/571))
- **stepfunctions:** add the state machine builder ([#596](https://github.com/laazyj/composureCDK/pull/596))
- **stepfunctions:** add recommended state machine alarms ([#597](https://github.com/laazyj/composureCDK/pull/597))
- **stepfunctions:** add the activity builder ([#598](https://github.com/laazyj/composureCDK/pull/598))

### 🩹 Fixes

- **build:** build dependencies before lint ([fd7b0d7](https://github.com/laazyj/composureCDK/commit/fd7b0d7))
- **ci:** run PR checks whatever the base branch ([#359](https://github.com/laazyj/composureCDK/issues/359))
- **ci:** install zizmor in release-prepare ([#604](https://github.com/laazyj/composureCDK/pull/604))
- **cloudformation:** skip unresolved tokens in validateString ([#532](https://github.com/laazyj/composureCDK/issues/532))
- **module-compat:** measure the consumer checks' coverage again ([#592](https://github.com/laazyj/composureCDK/pull/592))
- **neptune:** accept any @aws-cdk/aws-neptune-alpha in the peer range ([#587](https://github.com/laazyj/composureCDK/pull/587))
- **route53:** give nested-stack delegation provider log group a literal name ([#531](https://github.com/laazyj/composureCDK/issues/531))
- **scripts:** derive cdk-floors across the peer graph ([#570](https://github.com/laazyj/composureCDK/pull/570), [#377](https://github.com/laazyj/composureCDK/issues/377))
- **ses:** give the activation provider a declared log group and activate after the rules ([#591](https://github.com/laazyj/composureCDK/pull/591))
- **test:** count every source file in coverage, not only loaded ones ([#594](https://github.com/laazyj/composureCDK/pull/594))

### ⚠️ Breaking Changes

- **eslint-plugin:** compare no-cdk-api-above-floor against a configured floor ([25f2569](https://github.com/laazyj/composureCDK/commit/25f2569))
  no-cdk-api-above-floor now reports `Match.stringLikeRegexp`,
  `Annotations.addWarningV2` and `Annotations` imported from
  `aws-cdk-lib/assertions`. With no `floor` set it reports them everywhere,
  as it always has its ban list; set `floor` to the bottom of your
  aws-cdk-lib peer range to report only what postdates it. The message
  text changes to name the floor it compared against.
  Refs #408

### 💀 Thank You

- Jason Duffett

## 0.10.3 (2026-09-26)

### 🚀 Features

- **bedrockagentcore:** add the runtime builder ([be86321](https://github.com/laazyj/composureCDK/commit/be86321))
- **bedrockagentcore:** add the memory builder ([568c6a0](https://github.com/laazyj/composureCDK/commit/568c6a0))
- **bedrockagentcore:** add the gateway builder ([67c59ab](https://github.com/laazyj/composureCDK/commit/67c59ab))
- **bedrockagentcore:** add evaluators and online evaluation ([e2bf75e](https://github.com/laazyj/composureCDK/commit/e2bf75e))
- **bedrockagentcore:** add session quota alarms ([204143c](https://github.com/laazyj/composureCDK/commit/204143c))
- **budgets:** add topicPolicy(false) to opt out of the topic grant ([a60fe85](https://github.com/laazyj/composureCDK/commit/a60fe85))
- **sns:** add topicPolicyConflictPolicy ([7237062](https://github.com/laazyj/composureCDK/commit/7237062))
- **sns:** let the topic builder own its access policy ([7f85416](https://github.com/laazyj/composureCDK/commit/7f85416))
- **xray:** add the Transaction Search builder ([#543](https://github.com/laazyj/composureCDK/issues/543))

### 🩹 Fixes

- **budgets:** add the Budgets publish statement to the topic's own policy ([#551](https://github.com/laazyj/composureCDK/issues/551))
- **budgets:** keep the topic policy change within the aws-cdk-lib 2.93 floor ([257fee8](https://github.com/laazyj/composureCDK/commit/257fee8))
- **ci:** skip coverage comment for cancelled runs ([9cf9ffd](https://github.com/laazyj/composureCDK/commit/9cf9ffd))

### 💀 Thank You

- Jason Duffett

## 0.10.2 (2026-09-25)

### 🚀 Features

- **bedrock:** add model grants, profiles and alarms ([e9ab369](https://github.com/laazyj/composureCDK/commit/e9ab369))
- **bedrock:** add model invocation logging builder ([602c1dd](https://github.com/laazyj/composureCDK/commit/602c1dd))
- **bedrock:** add guardrails and require them on model grants ([65a77b6](https://github.com/laazyj/composureCDK/commit/65a77b6))
- **bedrock:** add application inference profiles ([1def3c7](https://github.com/laazyj/composureCDK/commit/1def3c7))
- **examples:** triage order notes with a Bedrock model ([9c32e92](https://github.com/laazyj/composureCDK/commit/9c32e92))
- **examples:** log the order processor's model invocations ([82708d9](https://github.com/laazyj/composureCDK/commit/82708d9))
- **examples:** apply a guardrail to the order processor's model calls ([958edc3](https://github.com/laazyj/composureCDK/commit/958edc3))
- **examples:** tag the order processor's model usage by profile ([dca4d62](https://github.com/laazyj/composureCDK/commit/dca4d62))

### 🩹 Fixes

- **cloudwatch:** give nested-stack alarms a literal default name ([#525](https://github.com/laazyj/composureCDK/issues/525))
- **examples:** raise order queue visibility to 3 minutes ([d5c9322](https://github.com/laazyj/composureCDK/commit/d5c9322))
- **lint:** ignore tshy's build intermediates ([7dd3bc3](https://github.com/laazyj/composureCDK/commit/7dd3bc3))

### 💀 Thank You

- Jason Duffett

## 0.10.1 (2026-09-21)

### 🚀 Features

- record a decision for every in-scope CDK feature flag ([d93129c](https://github.com/laazyj/composureCDK/commit/d93129c))
- ⚠️ **eslint-plugin:** split the preset into four tiers ([#491](https://github.com/laazyj/composureCDK/pull/491))
- **eslint-plugin:** add assumeNeverInstalledAsADependency to no-realm-bound-instanceof ([#494](https://github.com/laazyj/composureCDK/pull/494), [#450](https://github.com/laazyj/composureCDK/issues/450))
- ⚠️ **eslint-plugin:** publish the package ([#496](https://github.com/laazyj/composureCDK/pull/496))
- **examples:** set cross-stack reference strength explicitly to weak ([#412](https://github.com/laazyj/composureCDK/pull/412))
- **examples:** seed the CRUD catalogue at deploy time ([e593eb6](https://github.com/laazyj/composureCDK/commit/e593eb6))
- **lambda:** invoke a function during deployment with .invokeOnDeploy() ([c1d47ef](https://github.com/laazyj/composureCDK/commit/c1d47ef))
- **lambda:** widen environment values to Resolvable ([af720d4](https://github.com/laazyj/composureCDK/commit/af720d4))

### 🩹 Fixes

- measure cdk-flags no-effect verdicts honestly ([22f1ff6](https://github.com/laazyj/composureCDK/commit/22f1ff6))
- **cloudformation:** preserve stack-level tags ([890fc5c](https://github.com/laazyj/composureCDK/commit/890fc5c))
- **eslint-plugin:** make rule messages actionable for consumers ([#495](https://github.com/laazyj/composureCDK/pull/495))
- **examples:** stop cleanDeskPolicy retaining API Gateway roles ([#501](https://github.com/laazyj/composureCDK/pull/501))

### ⚠️ Breaking Changes

- **eslint-plugin:** publish the package ([#496](https://github.com/laazyj/composureCDK/pull/496))
  @composurecdk/eslint-plugin is now published. Its rule
  names, messages, preset names, option names and default severities are
  public API from this release."
  M docs/adr/0007-dual-esm-cjs-publishing.md
  M docs/ci.md
  M packages/eslint-plugin/README.md
  M packages/eslint-plugin/package.json
- **eslint-plugin:** split the preset into four tiers ([#491](https://github.com/laazyj/composureCDK/pull/491))
  `configs.recommended` no longer enables
  lifecycle-build-must-forward-context, no-typescript-private-modifier,
  redeclared-prop-must-track-cdk-type or no-cjs-incompatible-syntax. Extend
  `libraryAuthor` and `dualPublishing` alongside it to keep them.
  - refactor(lint): scope the examples to the recommended tier
    The examples are CDK applications: they publish nothing, emit no `.d.ts`
    anyone compiles against, and ship one module format. They were taking
    all four tiers plus a rule override silencing
    lifecycle-build-must-forward-context across the whole package.
    Give them the one tier that describes them, and delete the override. The
    other rules were inert there anyway — no Builder imports, no
    stringConstraint calls, no import.meta, and the single isCfn* use is the
    portable guard the floor rule allows.
  - refactor(lint): scope cdk-testing to the tiers that describe it
    It is built by plain `tsc` to one format, so the dual-publishing rules
    do not apply. The rest do: 17 packages compile against its `.d.ts`, and
    since their `test` target depends on `^build`, its code also runs under
    every one of their aws-cdk-lib floors — it declares none itself but
    inherits the strictest of theirs."
    A docs/adr/0019-lint-rules-as-public-contract.md
    M docs/adr/README.md
    M eslint.config.mjs
    M packages/eslint-plugin/README.md
    M packages/eslint-plugin/docs/rules/builder-must-be-tagged.md
    M packages/eslint-plugin/docs/rules/builder-must-implement-copy-state.md
    M packages/eslint-plugin/docs/rules/constraint-metadata-required.md
    M packages/eslint-plugin/docs/rules/lifecycle-build-context-required.md
    M packages/eslint-plugin/docs/rules/lifecycle-build-must-forward-context.md
    M packages/eslint-plugin/docs/rules/no-cdk-api-above-floor.md
    M packages/eslint-plugin/docs/rules/no-cjs-incompatible-syntax.md
    M packages/eslint-plugin/docs/rules/no-realm-bound-instanceof.md
    M packages/eslint-plugin/docs/rules/no-typescript-private-modifier.md
    M packages/eslint-plugin/docs/rules/redeclared-prop-must-track-cdk-type.md
    A packages/eslint-plugin/src/configs/presets.ts
    D packages/eslint-plugin/src/configs/recommended.ts
    M packages/eslint-plugin/src/index.ts
    A packages/eslint-plugin/test/configs/presets.test.ts
    D packages/eslint-plugin/test/configs/recommended.test.ts
    M packages/eslint-plugin/test/docs.test.ts

### 💀 Thank You

- Jason Duffett

## 0.10.0 (2026-09-19)

### 🚀 Features

- **cdk-testing:** add private shared test-helper package ([2720ed8](https://github.com/laazyj/composureCDK/commit/2720ed8))
- **cdk-testing:** add buildFixture, the Tier B build-and-synthesise helper ([dc02651](https://github.com/laazyj/composureCDK/commit/dc02651))
- **cloudformation:** check AWS::CloudFront::Function functionCode by default ([#415](https://github.com/laazyj/composureCDK/pull/415), [#414](https://github.com/laazyj/composureCDK/issues/414))
- **cloudformation:** check AWS::CloudFront::KeyValueStore comment by default ([#417](https://github.com/laazyj/composureCDK/pull/417), [#416](https://github.com/laazyj/composureCDK/issues/416))
- **cloudfront:** warn on bucket-wide expiry on an origin bucket ([#443](https://github.com/laazyj/composureCDK/pull/443), [#440](https://github.com/laazyj/composureCDK/issues/440))
- **ec2:** make InstanceBuilder a grantee builder ([#487](https://github.com/laazyj/composureCDK/pull/487), [#486](https://github.com/laazyj/composureCDK/issues/486))
- **eslint-plugin:** flag a re-declared prop that pins a CDK interface ([bb4c581](https://github.com/laazyj/composureCDK/commit/bb4c581))
- **eslint-plugin:** add no-typescript-private-modifier ([#490](https://github.com/laazyj/composureCDK/pull/490))
- ⚠️ **neptune:** migrate cluster access to consumer-side grants ([#420](https://github.com/laazyj/composureCDK/pull/420), [#372](https://github.com/laazyj/composureCDK/issues/372))

### 🩹 Fixes

- ship LICENSE with every published package ([2a4568a](https://github.com/laazyj/composureCDK/commit/2a4568a))
- **apigateway:** read apiDefinition type from CDK's own prop ([c2c31fb](https://github.com/laazyj/composureCDK/commit/c2c31fb))
- **ci:** install peer deps in cdk-floors enforce ([ba5c90c](https://github.com/laazyj/composureCDK/commit/ba5c90c))
- **dynamodb:** read encryptionKey and encryption types from CDK's own props ([6f90b9d](https://github.com/laazyj/composureCDK/commit/6f90b9d))
- **ec2:** read cross-component prop types from CDK's own props ([b3c1a7a](https://github.com/laazyj/composureCDK/commit/b3c1a7a))
- **eslint-plugin:** make configs.recommended a real flat config ([#484](https://github.com/laazyj/composureCDK/pull/484), [#480](https://github.com/laazyj/composureCDK/issues/480))
- **events:** accept every log group CDK's own CloudWatchLogGroup target takes ([86a4a09](https://github.com/laazyj/composureCDK/commit/86a4a09))
- **events:** read every target helper's resource type from CDK's own constructor ([#451](https://github.com/laazyj/composureCDK/pull/451))
- **iam:** read assumedBy and permissionsBoundary types from CDK's own props ([dfe4d35](https://github.com/laazyj/composureCDK/commit/dfe4d35))
- **lambda:** read role and stream onFailure types from CDK's own props ([455bed0](https://github.com/laazyj/composureCDK/commit/455bed0))
- **lambda:** read the log group ARN from wherever the installed CDK keeps it ([#436](https://github.com/laazyj/composureCDK/issues/436))
- **neptune:** read securityGroups and vpc types from CDK's own props ([7499d25](https://github.com/laazyj/composureCDK/commit/7499d25))
- **route53:** accept every role CDK's own delegation record takes ([8e79294](https://github.com/laazyj/composureCDK/commit/8e79294))
- **route53:** read alias-target resource types from CDK's own constructors ([#452](https://github.com/laazyj/composureCDK/pull/452))
- **s3:** accept every distribution CDK's own BucketDeploymentProps takes ([f7fa645](https://github.com/laazyj/composureCDK/commit/f7fa645))
- **ses:** read the receipt rule action type from CDK's own prop ([f7f2317](https://github.com/laazyj/composureCDK/commit/f7f2317))
- **ses:** read action and zone types from CDK's own props ([6d752ac](https://github.com/laazyj/composureCDK/commit/6d752ac))
- **ses:** build the provider Runtime inside the function ([b484385](https://github.com/laazyj/composureCDK/commit/b484385))
- **sns:** read TopicBuilderProps.masterKey type from CDK's own prop ([ddc8e0c](https://github.com/laazyj/composureCDK/commit/ddc8e0c))
- **sqs:** read encryptionMasterKey type from CDK's own prop ([7feaf82](https://github.com/laazyj/composureCDK/commit/7feaf82))

### 🔥 Performance

- **nx:** exclude test files from dependents' build inputs ([#474](https://github.com/laazyj/composureCDK/pull/474), [#467](https://github.com/laazyj/composureCDK/issues/467))

### ⚠️ Breaking Changes

- **neptune:** migrate cluster access to consumer-side grants ([#420](https://github.com/laazyj/composureCDK/pull/420), [#372](https://github.com/laazyj/composureCDK/issues/372))
  `allowAccessFrom(peer)` and the exported `ClusterAccessor`
  type are removed. Declare the two halves separately — the network path on
  the cluster, the IAM grant on the grantee:
  ```ts
  // Before
  graph: createClusterBuilder().allowAccessFrom(
    ref<InstanceBuilderResult>("bastion").get("instance"),
  ),
  // { graph: ["network", "bastion"] }
  // After
  graph: createClusterBuilder().allowDefaultPortFrom(
    ref<SecurityGroupBuilderResult>("bastionSg").get("securityGroup"),
  ),
  bastionRole: createServiceRoleBuilder("ec2.amazonaws.com").grant(
    clusterGrants.connect(ref<ClusterBuilderResult>("graph").get("cluster")),
  ),
  // { graph: ["network", "bastionSg"], bastionRole: ["graph"] }
  ```
  `allowDefaultPortFrom` takes a plain `IConnectable` — prefer the peer's
  security group over the peer itself, since naming a compute component
  makes the cluster depend on it. The IAM grant must go on a builder that
  accepts grants, so where the old call granted a construct that owns a role
  (an EC2 instance), give that construct an explicit role component and put
  the grant there. Deployed permissions are unchanged — the same
  `neptune-db:*` and the same ingress rule — only the logical IDs move. With
  `.iamAuthentication(false)` the network rule is the whole grant: drop the
  `clusterGrants.connect` call, which the alpha L2 rejects at synth rather
  than emitting an inert policy.

### 💀 Thank You

- Claude
- Jason Duffett

## 0.9.5 (2026-08-21)

### 🚀 Features

- **cloudformation:** add templateTextPolicy, an opt-in guard for template text ([14df9b8](https://github.com/laazyj/composureCDK/commit/14df9b8))
- **eslint-plugin:** ban realm-bound instanceof in dual-published source ([#404](https://github.com/laazyj/composureCDK/pull/404))

### 🩹 Fixes

- **cloudformation:** keep the policy tests inside the 2.1.0 CDK floor ([7bed666](https://github.com/laazyj/composureCDK/commit/7bed666))
- **cloudfront:** read certificate and keyValueStore types from CDK's own props ([#411](https://github.com/laazyj/composureCDK/pull/411), [#402](https://github.com/laazyj/composureCDK/issues/402))
- **events:** read RuleBuilderProps.eventBus type from CDK's own prop ([#410](https://github.com/laazyj/composureCDK/pull/410), [#401](https://github.com/laazyj/composureCDK/issues/401))

### 💀 Thank You

- Claude
- Jason Duffett

## 0.9.4 (2026-08-15)

### 🚀 Features

- **eslint-plugin:** add lifecycle-build-must-forward-context ([#398](https://github.com/laazyj/composureCDK/pull/398))
- **examples:** encrypt the crud-api table with a composed customer-managed key ([#383](https://github.com/laazyj/composureCDK/pull/383))
- **kms:** add @composurecdk/kms and widen key-consuming props to Resolvable ([#375](https://github.com/laazyj/composureCDK/pull/375), [#373](https://github.com/laazyj/composureCDK/issues/373))
- **lambda:** widen environmentEncryption to Resolvable so a composed CMK can be referenced ([#387](https://github.com/laazyj/composureCDK/pull/387), [#379](https://github.com/laazyj/composureCDK/issues/379))
- **neptune:** widen kmsKey to Resolvable so a composed CMK can be referenced ([#389](https://github.com/laazyj/composureCDK/pull/389), [#380](https://github.com/laazyj/composureCDK/issues/380))
- **route53:** add consumer-side hostedZoneGrants.delegation ([#376](https://github.com/laazyj/composureCDK/pull/376), [#374](https://github.com/laazyj/composureCDK/issues/374))
- **route53:** add a CrossAccountZoneDelegationRecord builder ([#381](https://github.com/laazyj/composureCDK/pull/381), [#378](https://github.com/laazyj/composureCDK/issues/378))

### 🩹 Fixes

- **apigateway:** forward the build context to the access-log sub-builder ([#396](https://github.com/laazyj/composureCDK/pull/396))
- **cloudfront:** pass the build context to the access-log sub-builder ([#395](https://github.com/laazyj/composureCDK/pull/395))
- **ec2:** pass the build context to the flow-log and endpoint sub-builders ([#393](https://github.com/laazyj/composureCDK/pull/393))
- **iam:** brand StatementBuilder so the wildcard guard survives a realm crossing ([#392](https://github.com/laazyj/composureCDK/pull/392), [#385](https://github.com/laazyj/composureCDK/issues/385))
- **route53:** pass the build context to the query-log sub-builder ([#390](https://github.com/laazyj/composureCDK/pull/390))
- **route53:** dedup the shared query-logging policy by L1 type, not instanceof ([#391](https://github.com/laazyj/composureCDK/pull/391), [#381](https://github.com/laazyj/composureCDK/issues/381), [#384](https://github.com/laazyj/composureCDK/issues/384))
- **s3:** pass the build context to the access-log sub-builder ([#394](https://github.com/laazyj/composureCDK/pull/394))
- **scripts:** restore the workspace after a local cdk-floors enforce ([#367](https://github.com/laazyj/composureCDK/pull/367))

### 💀 Thank You

- Jason Duffett

## 0.9.3 (2026-08-04)

### 🚀 Features

- **apigateway:** accept a resolvable apiDefinition on the spec REST API builder ([#356](https://github.com/laazyj/composureCDK/pull/356), [#355](https://github.com/laazyj/composureCDK/issues/355))
- **apigateway:** add inlineSpecDefinition for placeholder-bearing specs ([#358](https://github.com/laazyj/composureCDK/pull/358), [#355](https://github.com/laazyj/composureCDK/issues/355))
- **ci:** comment on issues a release addressed ([#346](https://github.com/laazyj/composureCDK/pull/346), [#123](https://github.com/laazyj/composureCDK/issues/123))

### 🩹 Fixes

- strip non-ASCII from descriptions emitted into templates ([#351](https://github.com/laazyj/composureCDK/pull/351), [#336](https://github.com/laazyj/composureCDK/issues/336))

### 💀 Thank You

- Jason Duffett

## 0.9.2 (2026-07-27)

### 🚀 Features

- **lambda:** harden dynamo stream event source failure handling ([3436376](https://github.com/laazyj/composureCDK/commit/3436376))

### 🩹 Fixes

- **examples:** address PR feedback on dynamo stream example ([5f3bea6](https://github.com/laazyj/composureCDK/commit/5f3bea6))
- **examples:** make the dynamo stream smoke check survive LATEST ([ec8477b](https://github.com/laazyj/composureCDK/commit/ec8477b))

### 💀 Thank You

- Claude
- Claude Opus 4.8
- Jason Duffett

## 0.9.1 (2026-07-25)

### 🚀 Features

- **apigateway:** add restApiGrants.invoke consumer-side grant helper ([#327](https://github.com/laazyj/composureCDK/pull/327), [#326](https://github.com/laazyj/composureCDK/issues/326))
- **custom-resources:** add AwsCustomResource builder ([#294](https://github.com/laazyj/composureCDK/pull/294), [#280](https://github.com/laazyj/composureCDK/issues/280))
- **eslint:** forbid aws-cdk-lib and sibling imports in core ([#297](https://github.com/laazyj/composureCDK/pull/297))
- **eslint:** enforce package boundaries via nx project graph ([00f4d8b](https://github.com/laazyj/composureCDK/commit/00f4d8b))
- **examples:** add Dynamo backed CRUD API example with combine + consumer-side grants ([#302](https://github.com/laazyj/composureCDK/pull/302))
- **ses:** receiving-side builders (new @composurecdk/ses) ([#301](https://github.com/laazyj/composureCDK/pull/301), [#279](https://github.com/laazyj/composureCDK/issues/279))

### 🩹 Fixes

- **acm:** keep custom alarms when recommended alarms are disabled ([#319](https://github.com/laazyj/composureCDK/pull/319))
- **apigateway:** keep custom alarms when recommended alarms are disabled ([#320](https://github.com/laazyj/composureCDK/pull/320))
- **dynamodb:** keep custom alarms when recommended alarms are disabled ([#316](https://github.com/laazyj/composureCDK/pull/316))
- **ec2:** keep custom alarms when recommended alarms are disabled ([#322](https://github.com/laazyj/composureCDK/pull/322))
- **events:** keep custom alarms when recommended alarms are disabled ([#318](https://github.com/laazyj/composureCDK/pull/318))
- **lambda:** keep custom alarms when recommended alarms are disabled ([#317](https://github.com/laazyj/composureCDK/pull/317))
- **neptune:** keep custom alarms when recommended alarms are disabled ([#321](https://github.com/laazyj/composureCDK/pull/321))
- **s3:** keep custom alarms when recommended alarms are disabled ([#315](https://github.com/laazyj/composureCDK/pull/315))
- **sns:** keep custom alarms when recommended alarms are disabled ([#313](https://github.com/laazyj/composureCDK/pull/313))
- **sqs:** keep custom alarms when recommended alarms are disabled ([#314](https://github.com/laazyj/composureCDK/pull/314))

### 💀 Thank You

- Jason Duffett

## 0.9.0 (2026-07-09)

### 🚀 Features

- **core:** add consumer-side grant primitives ([#269](https://github.com/laazyj/composureCDK/issues/269))
- **core:** add combine() multi-ref combinator ([#270](https://github.com/laazyj/composureCDK/issues/270), [#276](https://github.com/laazyj/composureCDK/issues/276))
- **dynamodb:** add tableGrants capability helpers ([#269](https://github.com/laazyj/composureCDK/issues/269))
- **iam:** add consumer-side role.grant() ([#269](https://github.com/laazyj/composureCDK/issues/269))
- **iam:** accept a Resolvable principal in RoleBuilder.assumedBy ([e619485](https://github.com/laazyj/composureCDK/commit/e619485))
- **iam:** add general-purpose OIDC provider builder and principal helper ([#278](https://github.com/laazyj/composureCDK/issues/278))
- **iam:** add GitHub Actions OIDC convenience layer ([#278](https://github.com/laazyj/composureCDK/issues/278))
- **lambda:** add consumer-side function.grant() ([#269](https://github.com/laazyj/composureCDK/issues/269))
- **lambda:** add functionGrants invoke helpers ([#269](https://github.com/laazyj/composureCDK/issues/269))
- **route53:** support absolute and token record names in the zone DSL ([#281](https://github.com/laazyj/composureCDK/issues/281), [#279](https://github.com/laazyj/composureCDK/issues/279))
- **s3:** add bucketGrants capability helpers ([#269](https://github.com/laazyj/composureCDK/issues/269))
- **sns:** add topicGrants capability helpers ([#269](https://github.com/laazyj/composureCDK/issues/269))
- **sqs:** add queueGrants capability helpers ([#269](https://github.com/laazyj/composureCDK/issues/269))
- **sqs:** add queue roles for FIFO and dead-letter queues ([#255](https://github.com/laazyj/composureCDK/pull/255))

### 🩹 Fixes

- ⚠️ **core:** reject leaked tokens in construct IDs ([#283](https://github.com/laazyj/composureCDK/pull/283))

### ⚠️ Breaking Changes

- **core:** reject leaked tokens in construct IDs ([#283](https://github.com/laazyj/composureCDK/pull/283))
  sanitizeConstructId and constructId now throw on inputs
  containing { } [ ] instead of passing them through. Callers that relied
  on those characters surviving into a construct ID must supply a stable,
  static ID instead."
  M packages/core/src/construct-id.ts
  M packages/core/test/construct-id.test.ts

### ❤️ Thank You

- Jason Duffett

## 0.8.7 (2026-06-29)

### 🚀 Features

- **core:** add at() to pin a component's construct id ([#248](https://github.com/laazyj/composureCDK/pull/248), [#245](https://github.com/laazyj/composureCDK/issues/245))

### ❤️ Thank You

- Jason Duffett

## 0.8.6 (2026-06-28)

### 🚀 Features

- **lambda:** add dynamoEventSource() and stream IteratorAge alarm ([#231](https://github.com/laazyj/composureCDK/pull/231))
- **lambda:** guard SQS visibility-timeout against function timeout ([#122](https://github.com/laazyj/composureCDK/issues/122), [#198](https://github.com/laazyj/composureCDK/issues/198), [#195](https://github.com/laazyj/composureCDK/issues/195), [#123](https://github.com/laazyj/composureCDK/issues/123))
- **route53:** make NsRecordBuilder values Resolvable ([#243](https://github.com/laazyj/composureCDK/pull/243))

### ❤️ Thank You

- Jason Duffett

## 0.8.5 (2026-06-20)

### 🚀 Features

- **cloudwatch:** add alarm threshold token guard ([#196](https://github.com/laazyj/composureCDK/issues/196))
- **dynamodb:** add @composurecdk/dynamodb with Table and TableV2 builders ([#221](https://github.com/laazyj/composureCDK/pull/221), [#121](https://github.com/laazyj/composureCDK/issues/121))
- **ec2:** VPC interface-endpoint builder ([#194](https://github.com/laazyj/composureCDK/pull/194), [#201](https://github.com/laazyj/composureCDK/pull/201))

### 🩹 Fixes

- remove duplicate security entry from issue config ([#218](https://github.com/laazyj/composureCDK/pull/218))
- **ci:** grant deploy-test role Neptune smoke-test permissions ([#202](https://github.com/laazyj/composureCDK/pull/202))
- **deps:** raise aws-cdk-lib floor to 2.93.0 for addWarningV2 ([0942766](https://github.com/laazyj/composureCDK/commit/0942766))
- **dynamodb:** stabilise alarms test lint across Node matrix ([8e991d4](https://github.com/laazyj/composureCDK/commit/8e991d4))
- **lambda:** guard token-valued alarm thresholds ([#196](https://github.com/laazyj/composureCDK/issues/196))

### ❤️ Thank You

- Claude
- Jason Duffett

## 0.8.4 (2026-06-10)

### 🚀 Features

- **constraints:** AWS-property constraint catalogue ([#188](https://github.com/laazyj/composureCDK/pull/188), [#166](https://github.com/laazyj/composureCDK/issues/166))
- **neptune:** add Amazon Neptune cluster builder ([#189](https://github.com/laazyj/composureCDK/pull/189), [#141](https://github.com/laazyj/composureCDK/issues/141))

### 🩹 Fixes

- **ec2:** let user-pinned availabilityZones override default maxAzs ([#187](https://github.com/laazyj/composureCDK/pull/187), [#153](https://github.com/laazyj/composureCDK/issues/153))

### ❤️ Thank You

- Jason Duffett

## 0.8.3 (2026-06-01)

### 🚀 Features

- aws-cdk-lib floor diagnostics (ADR-0008) ([#161](https://github.com/laazyj/composureCDK/pull/161))
- **ci:** per-package floor enforcement via the unit suites (ADR-0008) ([#170](https://github.com/laazyj/composureCDK/pull/170), [#146](https://github.com/laazyj/composureCDK/issues/146))
- **cloudwatch:** per-alarm constructId override ([#185](https://github.com/laazyj/composureCDK/pull/185), [#149](https://github.com/laazyj/composureCDK/issues/149))
- **examples:** exercise SG builder in Ec2Stack (avoid duplicate deploy) ([#164](https://github.com/laazyj/composureCDK/issues/164))

### 🩹 Fixes

- **budgets:** raise aws-cdk-lib floor to 2.93.0 ([#179](https://github.com/laazyj/composureCDK/pull/179))
- **cloudformation:** raise aws-cdk-lib floor to 2.1.0 ([4a5290c](https://github.com/laazyj/composureCDK/commit/4a5290c))
- **cloudfront:** bump aws-cdk-lib floor to 2.124.0 ([5d0fe84](https://github.com/laazyj/composureCDK/commit/5d0fe84))
- **ec2:** raise aws-cdk-lib floor to 2.140.0 ([13e2f95](https://github.com/laazyj/composureCDK/commit/13e2f95))
- **events:** raise aws-cdk-lib floor to 2.85.0 ([#181](https://github.com/laazyj/composureCDK/pull/181))
- **iam:** raise aws-cdk-lib floor to 2.26.0 ([#180](https://github.com/laazyj/composureCDK/pull/180))
- **s3:** raise aws-cdk-lib floor to 2.123.0 ([4620ec3](https://github.com/laazyj/composureCDK/commit/4620ec3))
- **sns:** raise aws-cdk-lib floor to 2.178.0 ([541dc10](https://github.com/laazyj/composureCDK/commit/541dc10))
- **sqs:** raise aws-cdk-lib floor to 2.93.0 ([#178](https://github.com/laazyj/composureCDK/pull/178))

### ❤️ Thank You

- Jason Duffett

## 0.8.2 (2026-05-28)

### 🚀 Features

- per-package aws-cdk-lib peer floors (ADR-0008) ([#146](https://github.com/laazyj/composureCDK/issues/146))
- **ec2:** SecurityGroup builder with closed-egress default ([#152](https://github.com/laazyj/composureCDK/issues/152))

### ❤️ Thank You

- Jason Duffett

## 0.8.1 (2026-05-26)

### 🚀 Features

- **cloudwatch:** accept MathExpression in AlarmDefinition metric ([#144](https://github.com/laazyj/composureCDK/issues/144))
- **eslint-plugin:** ban CDK APIs above the floor ([#151](https://github.com/laazyj/composureCDK/pull/151), [#146](https://github.com/laazyj/composureCDK/issues/146))
- **sqs:** warn when redrive maxReceiveCount is below 5 ([#124](https://github.com/laazyj/composureCDK/issues/124))

### 🩹 Fixes

- **cloudwatch:** support older aws-cdk-lib ([#146](https://github.com/laazyj/composureCDK/issues/146))
- **release:** hoist nx release git config to release.git ([91dc0ae](https://github.com/laazyj/composureCDK/commit/91dc0ae))
- **release:** break nx git-config deadlock between CI and local preview ([#71](https://github.com/laazyj/composureCDK/issues/71))

### ❤️ Thank You

- Jason Duffett

## 0.8.0 (2026-05-16)

### 🚀 Features

- dual ESM/CJS publishing as an enforced project-wide standard ([#126](https://github.com/laazyj/composureCDK/pull/126), [#119](https://github.com/laazyj/composureCDK/issues/119))
- **eslint-plugin:** ban CJS-incompatible syntax in library src ([#119](https://github.com/laazyj/composureCDK/issues/119))
- ⚠️ **lambda:** scope execution-role logs permissions to the function's own log group ([#105](https://github.com/laazyj/composureCDK/pull/105), [#41](https://github.com/laazyj/composureCDK/issues/41))
- **lambda:** SQS event source wiring with contextual alarms ([#125](https://github.com/laazyj/composureCDK/pull/125), [#118](https://github.com/laazyj/composureCDK/issues/118))
- **route53:** default-on DNS query logging with shared resource policy ([#101](https://github.com/laazyj/composureCDK/pull/101), [#44](https://github.com/laazyj/composureCDK/issues/44))
- **sns:** protocol-specific subscription defaults ([#116](https://github.com/laazyj/composureCDK/pull/116), [#35](https://github.com/laazyj/composureCDK/issues/35))
- **sqs:** add @composurecdk/sqs with QueueBuilder ([#115](https://github.com/laazyj/composureCDK/pull/115), [#112](https://github.com/laazyj/composureCDK/issues/112))

### 🩹 Fixes

- **ci:** trigger release.yml via tag push instead of workflow_call ([7a6eeb4](https://github.com/laazyj/composureCDK/commit/7a6eeb4))
- ⚠️ **sns:** route SubscriptionBuilder through ITopicSubscription.bind() ([#39](https://github.com/laazyj/composureCDK/issues/39), [#38](https://github.com/laazyj/composureCDK/issues/38))

### ⚠️ Breaking Changes

- **sns:** route SubscriptionBuilder through ITopicSubscription.bind() ([#39](https://github.com/laazyj/composureCDK/issues/39), [#38](https://github.com/laazyj/composureCDK/issues/38))
- **lambda:** scope execution-role logs permissions to the function's own log group ([#105](https://github.com/laazyj/composureCDK/pull/105), [#41](https://github.com/laazyj/composureCDK/issues/41))
  the IAM role's CloudFormation logical id changes from
  "<id>ServiceRole<hash>" (nested under the function) to
  "<id>ExecutionRole<hash>" (sibling). Existing stacks will replace the
  role on upgrade. Use .useCdkAutoRole() to opt back into CDK's prior
  behaviour during a phased migration.
  BREAKING CHANGE: FunctionBuilderProps.role is widened from IRole to
  Resolvable<IRole>; the .role() setter is mutually exclusive with
  .configureRole() and .useCdkAutoRole().
  Closes #41

### ❤️ Thank You

- Claude (laazyj)
- Claude Opus 4.7 (1M context)
- Jason Duffett

## 0.7.0 (2026-05-08)

### 🚀 Features

- ⚠️ roll taggedBuilder out across remaining builders + lint enforcement ([1e6a517](https://github.com/laazyj/composureCDK/commit/1e6a517))
- **acm:** add [COPY_STATE] hook to CertificateBuilder ([#88](https://github.com/laazyj/composureCDK/pull/88), [#84](https://github.com/laazyj/composureCDK/issues/84))
- **apigateway:** add [COPY_STATE] to RestApi/SpecRestApiBuilder ([#89](https://github.com/laazyj/composureCDK/pull/89), [#84](https://github.com/laazyj/composureCDK/issues/84))
- **budgets:** add [COPY_STATE] to Budget/BudgetAlarmBuilder ([#90](https://github.com/laazyj/composureCDK/pull/90), [#84](https://github.com/laazyj/composureCDK/issues/84))
- **cloudformation:** add taggedBuilder wrapper, tag validator, and result-walker ([#66](https://github.com/laazyj/composureCDK/issues/66))
- ⚠️ **cloudformation:** route StackBuilder through taggedBuilder, drop bespoke #tags ([5246f65](https://github.com/laazyj/composureCDK/commit/5246f65))
- **cloudformation:** add tags() afterBuild helper, ADR-0006, docs, example ([76b302b](https://github.com/laazyj/composureCDK/commit/76b302b))
- **cloudfront:** add [COPY_STATE] to Distribution/CloudFrontAlarmBuilder ([#91](https://github.com/laazyj/composureCDK/pull/91), [#84](https://github.com/laazyj/composureCDK/issues/84))
- **core:** add assertCopyPreservesState test helper at /testing subpath ([55911a0](https://github.com/laazyj/composureCDK/commit/55911a0))
- **ec2:** createVolumeBuilder with well-architected defaults ([#76](https://github.com/laazyj/composureCDK/issues/76))
- **ec2:** InstanceBuilder.attachVolume with synth-time AZ validation ([#76](https://github.com/laazyj/composureCDK/issues/76))
- **ec2:** add [COPY_STATE] to Instance/VolumeBuilder ([#92](https://github.com/laazyj/composureCDK/pull/92), [#84](https://github.com/laazyj/composureCDK/issues/84))
- **eslint:** add builder-must-implement-copy-state rule ([#98](https://github.com/laazyj/composureCDK/pull/98), [#84](https://github.com/laazyj/composureCDK/issues/84))
- **events:** add @composurecdk/events with RuleBuilder, target helpers, alarms ([#85](https://github.com/laazyj/composureCDK/pull/85), [#67](https://github.com/laazyj/composureCDK/issues/67))
- **iam:** add [COPY_STATE] to Role/ManagedPolicyBuilder ([#93](https://github.com/laazyj/composureCDK/pull/93), [#84](https://github.com/laazyj/composureCDK/issues/84))
- **lambda:** add [COPY_STATE] to FunctionBuilder ([#94](https://github.com/laazyj/composureCDK/pull/94), [#84](https://github.com/laazyj/composureCDK/issues/84))
- **route53:** add [COPY_STATE] to HealthCheck/HealthCheckAlarmBuilder ([#95](https://github.com/laazyj/composureCDK/pull/95), [#84](https://github.com/laazyj/composureCDK/issues/84))
- ⚠️ **s3:** wire BucketBuilder to taggedBuilder for builder-level .tag() / .tags() ([a8bd4d0](https://github.com/laazyj/composureCDK/commit/a8bd4d0))
- **s3:** add [COPY_STATE] to Bucket/BucketDeploymentBuilder ([#96](https://github.com/laazyj/composureCDK/pull/96), [#84](https://github.com/laazyj/composureCDK/issues/84))
- **sns:** add [COPY_STATE] to TopicBuilder ([#97](https://github.com/laazyj/composureCDK/pull/97), [#84](https://github.com/laazyj/composureCDK/issues/84))

### ⚠️ Breaking Changes

- roll taggedBuilder out across remaining builders + lint enforcement ([1e6a517](https://github.com/laazyj/composureCDK/commit/1e6a517))
  the migrated builders' `IXxxBuilder` aliases now
  structurally extend `ITaggedBuilder` instead of `IBuilder`. Pure
  consumers that destructure or annotate against the old shape need to
  recompile. Pre-1.0; release-please will pick up the bump.
- **cloudformation:** route StackBuilder through taggedBuilder, drop bespoke #tags ([5246f65](https://github.com/laazyj/composureCDK/commit/5246f65))
  `StackBuilder.tag()`'s duplicate-key behaviour: previously
  silent (last-wins observable in CFN tags), now last-wins with a
  `process.emitWarning`. Functionally compatible; previously-quiet duplicate
  calls now emit a warning. Pre-1.0; release-please will pick up the bump.
- **s3:** wire BucketBuilder to taggedBuilder for builder-level .tag() / .tags() ([a8bd4d0](https://github.com/laazyj/composureCDK/commit/a8bd4d0))
  the `IBucketBuilder` alias structurally extends
  `ITaggedBuilder` instead of `IBuilder`. Pre-1.0; release-please will
  pick up the bump.

### ❤️ Thank You

- Claude (laazyj)
- Claude Opus 4.7 (1M context)
- Jason Duffett

## 0.6.0 (2026-05-07)

### 🚀 Features

- ⚠️ **budgets:** encode service constraints in NotifySubscribers + Email ([#75](https://github.com/laazyj/composureCDK/pull/75))
- ⚠️ **cloudformation:** consume Lifecycle<StackBuilderResult> in singleStack/groupedStacks; drop toScopeFactory ([#78](https://github.com/laazyj/composureCDK/issues/78))
- **core:** add .copy() to Builder via COPY_STATE hook ([cfc9d02](https://github.com/laazyj/composureCDK/commit/cfc9d02))

### 🩹 Fixes

- **release-tag:** allow GitHub squash-merge `(#NN)` suffix ([#73](https://github.com/laazyj/composureCDK/pull/73), [#72](https://github.com/laazyj/composureCDK/issues/72))

### ⚠️ Breaking Changes

- **cloudformation:** consume Lifecycle<StackBuilderResult> in singleStack/groupedStacks; drop toScopeFactory ([#78](https://github.com/laazyj/composureCDK/issues/78))
  singleStack and groupedStacks in
  @composurecdk/cloudformation now take a Lifecycle<StackBuilderResult>
  instead of a ScopeFactory. StackBuilder.toScopeFactory() is removed.
  Pre-1.0; release-please will pick up the major bump on the
  cloudformation package.
- **budgets:** encode service constraints in NotifySubscribers + Email ([#75](https://github.com/laazyj/composureCDK/pull/75))
  `notifyOnActual`, `notifyOnForecasted`,
  `withRecommendedThresholds`, and `NotificationEntry.subscribers` now
  take a `NotifySubscribers` object instead of variadic
  `BudgetSubscriber` arguments. Email addresses must be constructed via
  `email("addr@host")`. The `BudgetSubscriber` type is removed.
  Migration:
  before: .notifyOnActual(100, alertTopic, "ops@example.com")
  after: .notifyOnActual(100, { sns: alertTopic, emails: [email("ops@example.com")] })

### ❤️ Thank You

- Jason Duffett

## 0.5.1 (2026-05-02)

### 🚀 Features

- **ec2:** add InstanceBuilder and VpcBuilder with well-architected d… ([#48](https://github.com/laazyj/composureCDK/pull/48), [#33](https://github.com/laazyj/composureCDK/issues/33))

### 🩹 Fixes

- **release:** move git config under version/changelog subcommands ([#71](https://github.com/laazyj/composureCDK/pull/71))

### ❤️ Thank You

- Jason Duffett

## 0.5.0 (2026-04-30)

### 🚀 Features

- ⚠️ **cloudfront:** collapse access-log props into accessLogs config ([#63](https://github.com/laazyj/composureCDK/pull/63))
- ⚠️ **s3:** collapse access-log props into serverAccessLogs config ([7d01550](https://github.com/laazyj/composureCDK/commit/7d01550))
- ⚠️ **s3,cloudfront:** add default bucket lifecycle rules ([e82dff0](https://github.com/laazyj/composureCDK/commit/e82dff0))

### ⚠️ Breaking Changes

- **s3,cloudfront:** add default bucket lifecycle rules ([e82dff0](https://github.com/laazyj/composureCDK/commit/e82dff0))
  buckets created with createBucketBuilder now have
  LifecycleConfiguration applied by default. Consumers upgrading with
  existing versioned buckets will start expiring noncurrent versions
  older than 365 days on the next lifecycle pass; pass an explicit
  .lifecycleRules([...]) to opt out or supply different rules.
- **cloudfront:** collapse access-log props into accessLogs config ([#63](https://github.com/laazyj/composureCDK/pull/63))
  DistributionBuilder no longer accepts accessLogging,
  logBucket, logFilePrefix, or logIncludesCookies. Migration:
  .accessLogging(true) -> (remove; default)
  .accessLogging(false) -> .accessLogs(false)
  .logBucket(b) -> .accessLogs({ destination: b })
  .logBucket(b).logFilePrefix("x/") -> .accessLogs({ destination: b, prefix: "x/" })
  .logFilePrefix("x/") -> .accessLogs({ prefix: "x/" })
  .logIncludesCookies(true) -> .accessLogs({ includeCookies: true })
- **s3:** collapse access-log props into serverAccessLogs config ([7d01550](https://github.com/laazyj/composureCDK/commit/7d01550))
  BucketBuilder no longer accepts accessLogging,
  accessLogsPrefix, serverAccessLogsBucket, or serverAccessLogsPrefix.
  Migration:
  .accessLogging(false) -> .serverAccessLogs(false)
  .accessLogging(true) -> (remove; default)
  .accessLogsPrefix("x/") -> .serverAccessLogs({ prefix: "x/" })
  .serverAccessLogsBucket(b) -> .serverAccessLogs({ destination: b })
  .serverAccessLogsBucket(b)
  .serverAccessLogsPrefix("x/") -> .serverAccessLogs({ destination: b, prefix: "x/" })

### ❤️ Thank You

- Jason Duffett

## 0.4.8 (2026-04-29)

### 🚀 Features

- **budgets:** add BudgetBuilder with recommended thresholds and alarms ([#40](https://github.com/laazyj/composureCDK/pull/40))

### ❤️ Thank You

- Jason Duffett

## 0.4.7 (2026-04-28)

### 🚀 Features

- **cloudwatch:** explicit, readable alarm names with override seam ([#62](https://github.com/laazyj/composureCDK/pull/62))

### ❤️ Thank You

- Jason Duffett

## 0.4.6 (2026-04-27)

### 🚀 Features

- **route53:** add health check builder with recommended alarm ([#59](https://github.com/laazyj/composureCDK/pull/59), [#58](https://github.com/laazyj/composureCDK/issues/58), [#45](https://github.com/laazyj/composureCDK/issues/45))

### ❤️ Thank You

- Jason Duffett

## 0.4.5 (2026-04-25)

### 🚀 Features

- **cloudfront:** standalone alarm builder ([#58](https://github.com/laazyj/composureCDK/pull/58), [#55](https://github.com/laazyj/composureCDK/issues/55))

### 🩹 Fixes

- **core:** propagate parent context into nested compose ([#57](https://github.com/laazyj/composureCDK/pull/57), [#51](https://github.com/laazyj/composureCDK/issues/51))

### ❤️ Thank You

- Jason Duffett

## 0.4.4 (2026-04-24)

### 🚀 Features

- **cloudfront:** first-class cache behaviors and inline functions ([#53](https://github.com/laazyj/composureCDK/pull/53), [#32](https://github.com/laazyj/composureCDK/issues/32))

### 🩹 Fixes

- **ci:** trigger sandbox-cleanup after Release workflow ([1e60f1b](https://github.com/laazyj/composureCDK/commit/1e60f1b))
- **examples:** close access-logs teardown race ([d7f1bab](https://github.com/laazyj/composureCDK/commit/d7f1bab))

### ❤️ Thank You

- Jason Duffett

## 0.4.3 (2026-04-23)

### 🚀 Features

- **cloudwatch:** add alarmActionsPolicy helper ([37cb0f2](https://github.com/laazyj/composureCDK/commit/37cb0f2))

### 🩹 Fixes

- **ci:** grant ListStackResources to sandbox cleanup role ([1aee8ee](https://github.com/laazyj/composureCDK/commit/1aee8ee))

### ❤️ Thank You

- Jason Duffett

## 0.4.2 (2026-04-22)

### 🚀 Features

- **route53:** add ALIAS helper to the zone DSL ([59dddb7](https://github.com/laazyj/composureCDK/commit/59dddb7))

### ❤️ Thank You

- Jason Duffett

## 0.4.1 (2026-04-22)

### 🩹 Fixes

- **release:** include @composurecdk/examples in the release group ([58b5d69](https://github.com/laazyj/composureCDK/commit/58b5d69))

### ❤️ Thank You

- Jason Duffett

## 0.4.0 (2026-04-22)

### 🚀 Features

- **cloudformation:** route outputs per-stack via OutputDefinition.scope ([6dcf748](https://github.com/laazyj/composureCDK/commit/6dcf748))
- ⚠️ **core:** pass per-component scopes to afterBuild hooks ([f08a7fa](https://github.com/laazyj/composureCDK/commit/f08a7fa))

### 🩹 Fixes

- re-export \*BuilderProps from package barrels ([364926d](https://github.com/laazyj/composureCDK/commit/364926d))
- use ECMAScript private fields in builder classes ([ec79283](https://github.com/laazyj/composureCDK/commit/ec79283))
- **route53:** bump @composurecdk/core peer dep to ^0.3.6 ([e5538e8](https://github.com/laazyj/composureCDK/commit/e5538e8))
- **route53:** use ECMAScript private fields in ZoneRecordsBuilder ([84c01e8](https://github.com/laazyj/composureCDK/commit/84c01e8))
- **route53:** use readable "Apex" as apex record construct id ([05b7345](https://github.com/laazyj/composureCDK/commit/05b7345))

### ⚠️ Breaking Changes

- **core:** pass per-component scopes to afterBuild hooks ([f08a7fa](https://github.com/laazyj/composureCDK/commit/f08a7fa))
  AfterBuildHook<T> now requires a fourth parameter
  componentScopes: { readonly [K in keyof T]: IConstruct }. Custom
  hook implementations must add this parameter to their signature;
  hooks that do not need it can accept it as \_componentScopes.

### ❤️ Thank You

- Jason Duffett

## 0.3.6 (2026-04-21)

### 🚀 Features

- **core:** add constructId sanitizer ([#54](https://github.com/laazyj/composureCDK/pull/54))
- **route53:** add BIND-style zone DSL ([#50](https://github.com/laazyj/composureCDK/pull/50))

### ❤️ Thank You

- Jason Duffett

## 0.3.5 (2026-04-20)

### 🚀 Features

- **route53:** add support for additional record types ([2a5a23a](https://github.com/laazyj/composureCDK/commit/2a5a23a))

### ❤️ Thank You

- Jason Duffett

## 0.3.4 (2026-04-19)

### 🚀 Features

- **route53:** add hosted zone and record builders ([#46](https://github.com/laazyj/composureCDK/pull/46), [#44](https://github.com/laazyj/composureCDK/issues/44), [#45](https://github.com/laazyj/composureCDK/issues/45), [#30](https://github.com/laazyj/composureCDK/issues/30))

### ❤️ Thank You

- Jason Duffett

## 0.3.3 (2026-04-19)

### 🚀 Features

- **acm:** add CertificateBuilder with DaysToExpiry alarm ([#43](https://github.com/laazyj/composureCDK/pull/43), [#31](https://github.com/laazyj/composureCDK/issues/31))

### ❤️ Thank You

- Jason Duffett

## 0.3.2 (2026-04-18)

### 🚀 Features

- **cloudfront:** accept Resolvable<ICertificate> on DistributionBuilder ([#22](https://github.com/laazyj/composureCDK/pull/22))

### 🩹 Fixes

- **cloudfront:** add dependency to control deletion order ([88443a2](https://github.com/laazyj/composureCDK/commit/88443a2))

### ❤️ Thank You

- Jason Duffett

## 0.3.1 (2026-04-18)

### 🚀 Features

- **iam:** add RoleBuilder, ManagedPolicyBuilder, and StatementBuilder ([#36](https://github.com/laazyj/composureCDK/pull/36), [#28](https://github.com/laazyj/composureCDK/issues/28), [#29](https://github.com/laazyj/composureCDK/issues/29))
- **sns:** add SubscriptionBuilder ([#19](https://github.com/laazyj/composureCDK/pull/19))
- **sns:** add TopicBuilder.addSubscription via ITopicSubscription.bind() ([#39](https://github.com/laazyj/composureCDK/pull/39), [#38](https://github.com/laazyj/composureCDK/issues/38))

### 🩹 Fixes

- **ci:** make deploy-test more resilient when destroying stacks ([cc0ccf9](https://github.com/laazyj/composureCDK/commit/cc0ccf9))
- **s3:** disable versioning on access logging buckets ([4f7473a](https://github.com/laazyj/composureCDK/commit/4f7473a))

### ❤️ Thank You

- Jason Duffett

## 0.3.0 (2026-04-10)

### 🚀 Features

- **apigateway:** add AWS recommended alarms ([#13](https://github.com/laazyj/composureCDK/issues/13))
- **cloudwatch:** add cloudwatch package for working with Alarms ([#13](https://github.com/laazyj/composureCDK/issues/13))
- **cloudwatch:** add AWS recommended alarms ([30bbd98](https://github.com/laazyj/composureCDK/commit/30bbd98))
- **lambda:** add AWS recommended alarms ([d7dadef](https://github.com/laazyj/composureCDK/commit/d7dadef))
- **s3:** add AWS recommended alarms ([0b3f95f](https://github.com/laazyj/composureCDK/commit/0b3f95f))
- **sns:** add TopicBuilder with recommended alarms ([#16](https://github.com/laazyj/composureCDK/issues/16))

### ❤️ Thank You

- Jason Duffett

## 0.2.0 (2026-04-06)

### 🚀 Features

- **apigateway:** add SpecRestApiBuilder ([4924565](https://github.com/laazyj/composureCDK/commit/4924565))
- **examples:** clean-desk-policy auto deletes S3 objects ([d76c310](https://github.com/laazyj/composureCDK/commit/d76c310))
- **examples:** add Static Website example ([09a1ffb](https://github.com/laazyj/composureCDK/commit/09a1ffb))
- **examples:** demonstrate ApiGateway from OpenAPI specification ([5e8360a](https://github.com/laazyj/composureCDK/commit/5e8360a))

### 🩹 Fixes

- **cloudfront:** enable ACLs on Access Logging bucket ([31beb8b](https://github.com/laazyj/composureCDK/commit/31beb8b))

### ❤️ Thank You

- Jason Duffett

## 0.1.3 (2026-04-03)

### 🚀 Features

- **cloudformation:** add extension for CfnOutputs ([bd1f6ea](https://github.com/laazyj/composureCDK/commit/bd1f6ea))
- **core:** add afterBuild extensions ([a79f809](https://github.com/laazyj/composureCDK/commit/a79f809))
- **examples:** add a CleanDeskPolicy to clear examples on destroy ([d9a19d7](https://github.com/laazyj/composureCDK/commit/d9a19d7))
- **lambda:** add managed LogGroup to FunctionBuilder ([87afac0](https://github.com/laazyj/composureCDK/commit/87afac0))
- **s3:** add BucketDeploymentBuilder ([2845a7d](https://github.com/laazyj/composureCDK/commit/2845a7d))

### 🩹 Fixes

- **ci:** regenerate lockfile with cross-platform bindings ([8a010e6](https://github.com/laazyj/composureCDK/commit/8a010e6))
- **examples:** update snapshots with managed Lambda log groups ([54b74c0](https://github.com/laazyj/composureCDK/commit/54b74c0))

### ❤️ Thank You

- Jason Duffett

## 0.1.2 (2026-04-01)

### 🚀 Features

- **cloudfront:** add CloudFront Distribution builder ([7eaae0e](https://github.com/laazyj/composureCDK/commit/7eaae0e))
- **s3:** add S3 package ([9b3518f](https://github.com/laazyj/composureCDK/commit/9b3518f))

### 🩹 Fixes

- **ci:** create GitHub release after successful publish ([7cac1eb](https://github.com/laazyj/composureCDK/commit/7cac1eb))

### ❤️ Thank You

- Jason Duffett

## 0.1.1 (2026-03-30)

### 🚀 Features

- **apigateway:** add RestApi support ([5f9d025](https://github.com/laazyj/composureCDK/commit/5f9d025))
- **apigateway:** add "Well-Architected" defaults to RestApiBuilder ([cd6e8c5](https://github.com/laazyj/composureCDK/commit/cd6e8c5))
- **cloudformation:** add StackBuilder ([aa1f33d](https://github.com/laazyj/composureCDK/commit/aa1f33d))
- **core:** add initial lifecycle and compose function ([1c45788](https://github.com/laazyj/composureCDK/commit/1c45788))
- **core:** add Builder interface ([e514a1b](https://github.com/laazyj/composureCDK/commit/e514a1b))
- **core:** add refs to glue dependencies at build time ([bcce3db](https://github.com/laazyj/composureCDK/commit/bcce3db))
- **core:** add stack management extension ([6ca60f5](https://github.com/laazyj/composureCDK/commit/6ca60f5))
- **core:** add Stack Stategy support ([d9ef020](https://github.com/laazyj/composureCDK/commit/d9ef020))
- **examples:** add examples package demonstrating usage ([1b3cd0d](https://github.com/laazyj/composureCDK/commit/1b3cd0d))
- **examples:** add support for deploying example apps ([b0a7280](https://github.com/laazyj/composureCDK/commit/b0a7280))
- **lambda:** create lambda package with basic functionality ([558f1f5](https://github.com/laazyj/composureCDK/commit/558f1f5))
- **lambda:** add "well-architected" defaults ([a7a1ea5](https://github.com/laazyj/composureCDK/commit/a7a1ea5))
- **logs:** add LogGroupBuilder with secure defaults ([4108918](https://github.com/laazyj/composureCDK/commit/4108918))

### 🩹 Fixes

- ci must build monorepo before lint ([636976c](https://github.com/laazyj/composureCDK/commit/636976c))
- **ci:** add ListStacks permission for smoke test ([#3](https://github.com/laazyj/composureCDK/issues/3))
- **ci:** use list-stacks then per-stack describe in smoke test ([#3](https://github.com/laazyj/composureCDK/issues/3))

### ❤️ Thank You

- Jason Duffett
