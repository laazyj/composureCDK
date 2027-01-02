#!/usr/bin/env bash
# ./check.sh <label>       Saves each test analyzer's findings and captured events
#                          under results/<label>/, and prints a summary.
# ./check.sh apply <rule>  Applies an archive rule to existing findings, in both Regions.
set -euo pipefail

regions=(eu-west-2 us-east-1)
log_group=/aa-spike/access-analyzer-events # LOG_GROUP_NAME in app.mjs

# Prints the test analyzer's ARN and status, found by its Project tag.
analyzer() {
  aws accessanalyzer list-analyzers --region "$1" --type ACCOUNT --output text \
    --query "analyzers[?tags.Project=='AaSpike'] | [0].[arn, status]"
}

if [[ "${1:-}" == apply ]]; then
  rule="${2:?usage: ./check.sh apply <rule>}"
  for region in "${regions[@]}"; do
    read -r arn _ < <(analyzer "${region}")
    aws accessanalyzer apply-archive-rule --region "${region}" --analyzer-arn "${arn}" --rule-name "${rule}"
    echo "Applied ${rule} in ${region}."
  done
  exit 0
fi

label="${1:?usage: ./check.sh <label> | ./check.sh apply <rule>}"
out="results/${label}"
mkdir -p "${out}"

for region in "${regions[@]}"; do
  read -r arn status < <(analyzer "${region}")
  aws accessanalyzer list-findings --region "${region}" \
    --analyzer-arn "${arn}" --output json >"${out}/${region}-findings.json"
  aws logs filter-log-events --region "${region}" \
    --log-group-name "${log_group}" --output json >"${out}/${region}-events.json"

  echo "=== ${region}: analyzer ${arn##*/} (${status})"
  echo "--- findings (resource, status, principal, condition keys, error)"
  jq -r '.findings | sort_by(.resource)[] |
    [(.resource | split(":") | last), .status, (.principal // {} | tostring),
     (.condition // {} | keys | join(",")), (.error // "")] | @tsv' \
    "${out}/${region}-findings.json"
  echo "--- events (time, detail-type, resource, status, isDeleted)"
  jq -r '.events[].message | fromjson |
    [.time, ."detail-type", ((.detail.resource // "") | split(":") | last),
     (.detail.status // ""), (.detail.isDeleted // false | tostring)] | @tsv' \
    "${out}/${region}-events.json" | sort
done

echo
echo "Saved to ${out}/. Replace your account ID before posting anything publicly."
