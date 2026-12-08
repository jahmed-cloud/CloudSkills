# Assess command

`/cloudskills assess <target> [resource group] [focus]` reviews an Azure estate that already exists. It reads Azure only. It never changes, deletes or buys anything.

## 1. Resolve the target

Accept any of these targets:

- A subscription UUID.
- An environment name from the profile, such as `production`. Use that environment's `subscriptionId` and, unless the user names another, its `resourceGroup`.
- A subscription display name, such as `contoso-prod`. Ask the user to confirm its UUID. If they agree, a read-only `az account list` can resolve it, and the name must match exactly one subscription. The MCP tools take UUIDs only.
- A snapshot JSON file, such as `examples/subscription.json`. Read it and pass its content as `snapshot`. Label the result as offline evidence, and as synthetic when the file says so.

A resource group narrows the policy scope and the narrative. A focus such as `security`, `network`, `identity`, `policy` or `cost` limits the areas collected. Without a focus, assess every area.

If a tool reports that the UUID is outside the allowlist, stop live collection. Explain that the user can rerun the installer with `-Subscriptions '<UUID>'` and restart the MCP server. Never ask for broader Azure roles or switch accounts.

## 2. Collect

Use `subscriptions: ["<UUID>"]` on the review tools so the full inventory stays on the server. Follow each `nextOffset` for failed and unknown evidence. Keep one snapshot hash for the whole run. With a snapshot file, run only the tools that accept `snapshot` and list the live-only areas as not assessed.

| Area | Tools | Live only |
|---|---|---|
| Architecture | `azure_architecture_review`, `generate_architecture_diagram` | No |
| Security | `azure_security_audit` | No |
| Network | `azure_network_audit`, `generate_network_diagram` | No |
| Identity and access | `azure_identity_audit`, `generate_identity_diagram`, `azure_rbac_audit`, `azure_pim_review` | RBAC and PIM |
| Policy | `azure_policy_audit`, `azure_policy_scope` (assignments and exemptions at the resource group when given), `search_organization_policy`, then `compare_policy_baseline` when controls exist | Policy states and scope |
| Reliability | `azure_waf_review` | No |
| Cost | `azure_cost_analysis` | Yes |

When a tool fails or Azure returns 403, record the area as not assessed with the reason and continue with the others.

## 3. Write the assessment

Create `assessments/<target>/<UTC timestamp>/` in the working folder. Use the environment name, subscription name or snapshot file name for `<target>`, in a form that is safe as a folder name. Never overwrite an earlier run. Save:

- `assessment.md`, with these sections:
  1. **Summary.** One table row of headline numbers: resources reviewed, failed checks, checks needing evidence, the evaluated pass rate and month-to-date cost by currency. Add scope, collection time and snapshot hash on one line under it.
  2. **Fix first.** A table with Severity, Finding, Resource, Evidence and Suggestion, ordered by severity. Evidence is one line: the property, the observed value and the expected value, such as `properties.publicNetworkAccess` is `Enabled`, expected `Disabled`. Suggestion is one line: the next action.
  3. **Evidence gaps.** One row per unknown check or area not assessed, with one line on what would close it.
  4. **Policy and access.** Evaluated policy states, assignments and exemptions at the scope, privileged role assignments and PIM assignments without an end time. Present roles as review candidates, not violations.
  5. **Cost.** Totals by currency and the top resources. Do not add currencies together or claim savings without a measured baseline.
  6. **Diagrams.** Links to the diagram files, noting that missing edges do not prove isolation.
  7. **What was and was not assessed.**
- `architecture.mmd`, `network.mmd` and `identity.mmd` from the diagram tools.

The evaluated pass rate covers evaluated checks only. Never present it as a security or compliance score.

## 4. Report back

Give the folder path, the three most important findings in one sentence each, and the areas not assessed. Offer `/cloudskills report review` for the standalone HTML report, and `/cloudskills design` when a finding needs a new or changed service.

The CLI equivalent, without an AI client, is `npm run audit -- --subscription <UUID> --assessment --output <folder>` from the CloudSkills folder.
