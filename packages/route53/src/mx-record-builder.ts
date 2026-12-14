import { MxRecord, type MxRecordProps } from "aws-cdk-lib/aws-route53";
import { type IConstruct } from "constructs";
import {
  Builder,
  type IBuilder,
  type Lifecycle,
  resolve,
  type Resolvable,
} from "@composurecdk/core";
import { MX_RECORD_DEFAULTS } from "./defaults.js";

/**
 * Configuration properties for the Route53 MX record builder.
 *
 * Extends the CDK {@link MxRecordProps} but replaces `zone` with a
 * {@link Resolvable} so it can be wired from composed components.
 *
 * `zone` reads its inner type from CDK's own prop rather than naming
 * `IHostedZone`, so it keeps tracking the installed `aws-cdk-lib` (ADR-0018).
 */
export interface MxRecordBuilderProps extends Omit<MxRecordProps, "zone"> {
  /**
   * The hosted zone in which to create the record.
   *
   * @default - none; `build()` throws without one
   */
  zone?: Resolvable<NonNullable<MxRecordProps["zone"]>>;
}

/**
 * The build output of an {@link IMxRecordBuilder}.
 */
export interface MxRecordBuilderResult {
  /** The Route53 MX record construct created by the builder. */
  record: MxRecord;
}

/**
 * A fluent builder for configuring and creating a Route53 MX record.
 *
 * MX records direct inbound mail to the host(s) responsible for accepting it.
 * Each value pairs a priority (lower wins) with a fully-qualified mail-server
 * host name. Pair with SPF/DKIM/DMARC TXT records for authenticated email.
 */
// eslint-disable-next-line composurecdk/builder-must-be-tagged -- AWS::Route53::RecordSet has no Tags property
export type IMxRecordBuilder = IBuilder<MxRecordBuilderProps, MxRecordBuilder>;

class MxRecordBuilder implements Lifecycle<MxRecordBuilderResult> {
  props: Partial<MxRecordBuilderProps> = {};

  build(scope: IConstruct, id: string, context?: Record<string, object>): MxRecordBuilderResult {
    const { zone, values, ...rest } = this.props;
    if (!zone) {
      throw new Error(`MxRecordBuilder "${id}" requires a zone. Call .zone() with an IHostedZone.`);
    }
    if (!values || values.length === 0) {
      throw new Error(
        `MxRecordBuilder "${id}" requires non-empty values. ` +
          `Call .values() with one or more { priority, hostName } entries.`,
      );
    }

    const mergedProps = {
      ...MX_RECORD_DEFAULTS,
      ...rest,
      values,
      zone: resolve(zone, context),
    } as MxRecordProps;

    const record = new MxRecord(scope, id, mergedProps);
    return { record };
  }
}

/**
 * Creates a new {@link IMxRecordBuilder} for configuring a Route53 MX record.
 *
 * @returns A fluent builder for a Route53 MX record.
 */
export function createMxRecordBuilder(): IMxRecordBuilder {
  // eslint-disable-next-line composurecdk/builder-must-be-tagged -- AWS::Route53::RecordSet has no Tags property
  return Builder<MxRecordBuilderProps, MxRecordBuilder>(MxRecordBuilder);
}
