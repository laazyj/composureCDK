# Cost Anomaly Detection sandbox tests

These tests check what [PR #1088](https://github.com/laazyj/composureCDK/pull/1088) assumes about AWS against a real account, where the AWS docs leave it unclear. They run in an AWS Organizations **member** account, so they cover the AWS services monitor and subscriptions only. Monitors on linked accounts, tags and cost categories need a management account. Here, only the error a member account gets is checked.

Most of this is written for an agent to follow. A human starts it, answers its questions, and approves anything it would delete.

## Rules

- **Touch only stacks named `CeSandbox-*`,** and only monitors and subscriptions this run created. Before you delete, import or change anything that existed before step 0, stop and ask the human.
- **Check the account before every phase.** It must match the account ID recorded in step 0. If it doesn't, stop.
- **Never pass `--force` or `--require-approval never` to `destroy`.** Show the human what will be removed.
- **Expected failures are results, not problems.** Many steps are meant to fail. Record the exact error from the stack events, let the rollback finish, then delete the stack. Don't work around a failure unless a step says to.
- **Record each result in `sandbox/cdk.out/RESULTS.md` as you go:** the observed behaviour, and the evidence. The evidence is the error text, the event, or the CLI output. Don't paraphrase it.
- **Run `aws ce` commands with `--region us-east-1`.** Cost Explorer has one endpoint.

Run every `cdk` command from the repository root, through nx:

```sh
npx nx sandbox costexplorer -- <cdk args>
# e.g.
npx nx sandbox costexplorer -- deploy CeSandbox-Thresholds -c monitorArn=<arn> -c email=<address>
```

`<cdk args>` are ordinary CDK CLI arguments. The app reads its settings from `-c key=value`:

| Context       | Used by                                    | Meaning                                               |
| ------------- | ------------------------------------------ | ----------------------------------------------------- |
| `accountId`   | `MemberAccount-CustomLinkedAccountMonitor` | the account ID from step 0                            |
| `monitorArn`  | every subscription stack                   | the monitor the subscriptions attach to               |
| `email`       | `Thresholds`, `Forbidden-ImmediateEmail`   | where DAILY and WEEKLY digests go                     |
| `monitorName` | `ServicesMonitor`                          | the monitor's name; `CeSandbox-Services` if unset     |
| `tagValue`    | `ServicesMonitor`                          | adds the tag `ce-sandbox=<value>`                     |
| `removal`     | `ServicesMonitor`                          | `retain` or `destroy`; the builder's default if unset |
| `withMonitor` | `ServicesMonitor`                          | `false` leaves the monitor out of the stack           |

A stack that needs a context value it wasn't given is left out of the app: `cdk ls` won't list it.

The app uses `LegacyStackSynthesizer` and turns off CDK metadata, so no stack needs a bootstrapped account. Deploys run with your own credentials, which need CloudFormation, Cost Explorer (`ce:*`), SNS and KMS permissions.

## 0. Preflight

1. Ask the human for:
   - the AWS profile and region to use;
   - an email address for digests, where a plus address is fine.
2. Run these commands. Record the account ID, the region, and the full monitor and subscription lists, as the baseline in `RESULTS.md` (see the end of this file).

   ```sh
   aws sts get-caller-identity
   aws organizations describe-organization --query 'Organization.MasterAccountId'
   aws ce get-anomaly-monitors --region us-east-1
   aws ce get-anomaly-subscriptions --region us-east-1
   npx nx sandbox costexplorer -- synth --quiet
   ```

   The baseline is how you restore the account in step 7. It also tells you which monitors and subscriptions to leave alone.

3. Check that the account is a member account: the management account ID must differ from the caller's. If they're the same, tell the human, because the plan below is written for a member account.
4. Check that Cost Explorer works. If `get-anomaly-monitors` is denied, the organization may have turned off Cost Explorer for member accounts. Stop and tell the human.
5. Find out whether AWS created a services monitor: look for `MonitorType: DIMENSIONAL`, `MonitorDimension: SERVICE` in the baseline. Record its ARN as `DEFAULT_ARN`, along with its subscriptions.
   - **If it exists,** it's the monitor every subscription test attaches to, as `-c monitorArn=$DEFAULT_ARN`. That's safe, because subscriptions don't change the monitor.
   - **If none exists,** record it as a finding, because the README says AWS creates one. Deploy `CeSandbox-ServicesMonitor` with no context, and use its ARN as `DEFAULT_ARN` from `get-anomaly-monitors`. Skip step 1.

## 1. A services monitor that already exists

| Test | Do                                                                                                                                                                                                                                                                                                              | Expected                                                               |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 1.1  | `deploy CeSandbox-ServicesMonitor`                                                                                                                                                                                                                                                                              | create fails on the one-services-monitor quota; record the exact error |
| 1.2  | Check the type: `aws cloudformation describe-type --type RESOURCE --type-name AWS::CE::AnomalyMonitor`. Then check whether the [resource types that support import](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/resource-import-supported-resources.html) include `AWS::CE::AnomalyMonitor`. | unknown                                                                |

Delete the failed stack (`cdk destroy CeSandbox-ServicesMonitor`), then go on.

**Stop and ask the human** before 1.3. It puts the AWS-created monitor under this stack's control.

| Test | Do                                                                                                                                                                                                                 | Expected                                                                                                                                       |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.3  | Map logical ID `Monitor` (from `sandbox/cdk.out/assembly/CeSandbox-ServicesMonitor.template.json`) to the monitor's ARN in a JSON file, then `import CeSandbox-ServicesMonitor --resource-mapping <absolute path>` | unknown: whether `cdk import` adopts the existing services monitor. If it does, the README gets a better answer than "subscribe to it by ARN". |
| 1.4  | After a successful import: `diff CeSandbox-ServicesMonitor`, then `deploy CeSandbox-ServicesMonitor`                                                                                                               | the name changes to `CeSandbox-Services` in place, with no replacement                                                                         |

If import isn't supported, record that and skip to step 2. Step 5 then needs the human's go-ahead to delete the AWS-created monitor.

## 2. Subscriptions and thresholds

`-c monitorArn=$DEFAULT_ARN -c email=<address>` on each.

| Test | Do                                                    | Expected                                                                                                                             |
| ---- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 2.1  | `deploy CeSandbox-Thresholds`                         | all four subscriptions are created: absolute only, percentage only, both (the default), and either with `WEEKLY`                     |
| 2.2  | `aws ce get-anomaly-subscriptions --region us-east-1` | each `ThresholdExpression` comes back as synthesised. Record any normalisation, such as `Threshold` filled in or the JSON reordered. |
| 2.3  | `destroy CeSandbox-Thresholds`                        | the subscriptions are deleted; the monitor is untouched                                                                              |

## 3. SNS topics

`-c monitorArn=$DEFAULT_ARN`. The four stacks are independent: deploy them together with `deploy CeSandbox-PlainTopic CeSandbox-EncryptedTopic CeSandbox-NoTopicPolicy CeSandbox-FifoTopic --concurrency 4`, record each stack's result from its events, then destroy all four.

| Test | Stack                                 | Expected                                                                                                                                                                                                               |
| ---- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3.1  | `CeSandbox-PlainTopic`                | succeeds. Record the topic policy (`aws sns get-topic-attributes`).                                                                                                                                                    |
| 3.2  | `CeSandbox-EncryptedTopic`            | succeeds. Record the topic and key policies (`aws kms get-key-policy --policy-name default`). The KMS key is scheduled for deletion after 7 days when the stack is destroyed, and costs about $1 a month until then.   |
| 3.3  | `CeSandbox-NoTopicPolicy`             | unknown: whether AWS checks, when the subscription is created, that `costalerts.amazonaws.com` can publish. If it does, a missing policy fails the deploy and doesn't pass unnoticed.                                  |
| 3.4  | `CeSandbox-FifoTopic`                 | unknown: whether a FIFO topic is accepted                                                                                                                                                                              |
| 3.5  | Record the region you deployed 3.1 to | unknown: whether the topic can be outside us-east-1. If 3.1 failed only because of the region, repeat it with `AWS_REGION=us-east-1`. If the human's region is us-east-1, ask whether to repeat 3.1 in another region. |

Cost Anomaly Detection may show a subscriber's status as `CONFIRMED` or `DECLINED`. Record the `Status` of each SNS subscriber from `aws ce get-anomaly-subscriptions --region us-east-1`.

The builder doesn't make a subscription wait for its topic policy: CloudFormation may create both at once. If 3.3 shows that AWS checks publish access when a subscription is created, 3.1 and 3.2 can fail intermittently. Record any failure whose error mentions permissions, and redeploy once to see whether it recurs.

## 4. Pairs the builder's types forbid

These stacks use the L1 directly, and create the subscription last. Deploy both together: `deploy 'CeSandbox-Forbidden-*' -c monitorArn=$DEFAULT_ARN -c email=<address> --concurrency 2`.

| Test | Stack                                | Expected                                                          |
| ---- | ------------------------------------ | ----------------------------------------------------------------- |
| 4.1  | `CeSandbox-Forbidden-DailySns`       | unknown: whether AWS rejects SNS on a `DAILY` subscription        |
| 4.2  | `CeSandbox-Forbidden-ImmediateEmail` | unknown: whether AWS rejects email on an `IMMEDIATE` subscription |

If AWS accepts either, record that and destroy the stack. The types are then stricter than AWS. That's fine, but the README shouldn't claim AWS forbids it.

## 5. The services monitor's lifecycle

These tests need `CeSandbox-ServicesMonitor` to own the account's services monitor. That's true after step 1.3, or when step 0 found none.

If neither applies, **stop and ask the human** whether to delete the AWS-created monitor. Its ARN, name and subscriptions are in the baseline, so step 7 can restore it. Delete its subscriptions first: `aws ce delete-anomaly-subscription --region us-east-1`, then `aws ce delete-anomaly-monitor --region us-east-1`. Then `deploy CeSandbox-ServicesMonitor`.

| Test | Do                                                                                                                                               | Expected                                                                                                                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5.1  | `diff`, then `deploy CeSandbox-ServicesMonitor -c monitorName=CeSandbox-Renamed`                                                                 | the update happens in place: no replacement in the diff, and the same ARN afterwards                                                                                                                     |
| 5.2  | `diff`, then `deploy CeSandbox-ServicesMonitor -c tagValue=v1`                                                                                   | the diff shows the monitor replaced. The deploy fails because CloudFormation creates the replacement first and the quota allows one. Record the error, and that the stack rolls back to the old monitor. |
| 5.3  | `destroy CeSandbox-ServicesMonitor`, then `aws ce get-anomaly-monitors --region us-east-1`                                                       | the stack goes, and the monitor stays (`RETAIN` is the default for AWS managed monitors)                                                                                                                 |
| 5.4  | `deploy CeSandbox-ServicesMonitor`                                                                                                               | fails on the quota, because the retained monitor is still there. Record the error. Then destroy the failed stack.                                                                                        |
| 5.5  | Adopt the retained monitor again: step 1.3's import, if import works. Otherwise **ask the human** whether to delete it by hand and deploy again. | the README needs a recovery path for 5.4; this tests it                                                                                                                                                  |

Then test the replacement procedure the README should describe. A retained monitor can't be removed and added back: removing it from the stack leaves it in the account, as 5.3 showed. The procedure needs `DESTROY` first:

| Test | Do                                                                         | Expected                                                                   |
| ---- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 5.6  | `deploy CeSandbox-ServicesMonitor -c removal=destroy`                      | the `DeletionPolicy` changes with no replacement, and the ARN is unchanged |
| 5.7  | `deploy CeSandbox-ServicesMonitor -c removal=destroy -c withMonitor=false` | the monitor is deleted from the account                                    |
| 5.8  | `deploy CeSandbox-ServicesMonitor -c tagValue=v1`                          | a new, tagged monitor is created                                           |

## 6. Monitors only a management account can create

Deploy all six together: `deploy 'CeSandbox-MemberAccount-*' -c accountId=<id> --concurrency 6`. The CLI exits non-zero, but each stack still runs to its own result. Record each stack's error from its events, then destroy all six.

| Test | Stack                                                | Expected                                         |
| ---- | ---------------------------------------------------- | ------------------------------------------------ |
| 6.1  | `CeSandbox-MemberAccount-LinkedAccountMonitor`       | create fails                                     |
| 6.2  | `CeSandbox-MemberAccount-TagMonitor`                 | create fails                                     |
| 6.3  | `CeSandbox-MemberAccount-CostCategoryMonitor`        | create fails                                     |
| 6.4  | `CeSandbox-MemberAccount-CustomTagMonitor`           | create fails                                     |
| 6.5  | `CeSandbox-MemberAccount-CustomCostCategoryMonitor`  | create fails                                     |
| 6.6  | `CeSandbox-MemberAccount-CustomLinkedAccountMonitor` | create fails. It lists the caller's own account. |

The error text goes in the README, so that someone who deploys from the wrong account can find it.

## 7. Clean up and restore

1. `destroy` every remaining `CeSandbox-*` stack: `npx nx sandbox costexplorer -- ls`, then each by name.
2. Compare `aws ce get-anomaly-monitors --region us-east-1` and `aws ce get-anomaly-subscriptions --region us-east-1` with the baseline. **Ask the human** before deleting what this run left, such as retained monitors, or recreating what it removed. If a services monitor existed at baseline, the account should end with one, plus its daily email subscription at the baseline's thresholds and addresses.
3. Note the KMS keys pending deletion from step 3.2 (`aws kms list-keys`, then `describe-key`), so the human knows they'll go after 7 days.

## RESULTS.md

Create `cdk.out/RESULTS.md` in this folder with this shape, and fill it in as you go. `cdk.out` is gitignored, so the file stays out of commits, formatting checks and nx's cache inputs. Copy it somewhere durable when you're done, because the next synth can clear the folder.

```markdown
# Sandbox results — <date>

Account: <id> (member of <management account id>) · Region: <region> · aws-cdk-lib: <version> · branch commit: <sha>

## Baseline

<monitors and subscriptions from step 0>

## Results

| Test | Expected | Observed | Evidence |
| ---- | -------- | -------- | -------- |
| 1.1  | ...      | ...      | ...      |

## Changes this suggests

- README: ...
- Code: ...

## Left in the account

<anything not restored, and the KMS keys pending deletion>
```

When you're done, show the human `RESULTS.md` and the "Changes this suggests" list. Don't open pull requests or edit the package from these results. That is the human's call.
