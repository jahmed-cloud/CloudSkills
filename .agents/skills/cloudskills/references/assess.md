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
| Security | `azure_security_audit`, which includes the network and identity checks | No |
| Network | `azure_network_audit`, `generate_network_diagram` | No |
| Identity and access | `azure_identity_audit`, `generate_identity_diagram`, `azure_rbac_audit`, `azure_pim_review` | RBAC and PIM |
| Policy | `azure_policy_audit`, `azure_policy_scope` (assignments and exemptions at the resource group when given), `search_organization_policy`, then `compare_policy_baseline` when controls exist | Policy states and scope |
| Reliability | `azure_waf_review` | No |
| Cost | `azure_cost_analysis` | Yes |

When a tool fails or Azure returns 403, record the area as not assessed with the reason and continue with the others.

## 3. Check that nothing is missing

Do this before you write anything, and fix a gap before you go on.

1. `resourceCount` equals the number of resources in the snapshot file or in `azure_inventory`.
2. Every entry in `checklist.problems` and `checklist.couldNotConfirm` has a place in the assessment. `checklist` is never paged. If a result has no `checklist`, the CloudSkills server is an older version: tell the user to update it.
3. For a snapshot file, compare each resource with [the settings list](settings.md). Report a value that is not safe and has no finding as "Found by reading the input, not by a CloudSkills check".
4. Every `unreviewedSettings` entry, and every `resourceTypes` entry with `checked` false, goes under "Not checked".
5. A password, key or connection string found in the evidence is never repeated. Report where it is, and recommend replacing it.

Never call something secure or compliant when it was not confirmed or not checked.

## 4. Write the assessment

Create `assessments/<target>/<UTC timestamp>/` in the working folder. Use the environment name, subscription name or snapshot file name for `<target>`, in a form that is safe as a folder name. Never overwrite an earlier run. Save:

- `assessment.md`, with these sections:
  1. **Summary.** Two or three plain sentences: how many resources were reviewed, how many settings need fixing by severity, how many could not be confirmed, and month-to-date cost by currency. Add scope, collection time and snapshot hash on one line under it.
  2. **Fix first.** A table with Severity, What is wrong, Where, Why it matters, What to do and Setting, ordered by severity. Take the wording from the `problem` and `impact` of each finding. Setting is the proof in one line, such as `properties.publicNetworkAccess` is `Enabled`, should be `Disabled`. Put missing tags in one short list after the table, so they do not hide security problems.
  3. **Evidence gaps.** One row per unknown check or area not assessed, with one line on what would close it.
  4. **Not checked.** The `unreviewedSettings` entries, which are security-related settings that no check reads, and a table of the review tools' `resourceTypes` entries with `checked` false: resource type and resource count. No service check covers them, so never describe them as passing.
  5. **Policy and access.** Evaluated policy states, assignments and exemptions at the scope, privileged role assignments and PIM assignments without an end time. Present roles as review candidates, not violations.
  6. **Cost.** Totals by currency and the top resources. Do not add currencies together or claim savings without a measured baseline.
  7. **Diagrams.** Links to the diagram files, noting that missing edges do not prove isolation.
  8. **What was and was not assessed.**

  End the file with a horizontal rule and "Generated by CloudSkills (cloudskills skill): [github.com/jahmed-cloud/CloudSkills](https://github.com/jahmed-cloud/CloudSkills)".
- `architecture.mmd`, `network.mmd` and `identity.mmd` from the diagram tools.

The evaluated pass rate covers evaluated checks only. Never present it as a security or compliance score.

## 5. Report back

Give the folder path, the three most important findings in one sentence each, and the areas not assessed. Offer `/cloudskills report review` for the standalone HTML report, and `/cloudskills design` when a finding needs a new or changed service.

The CLI equivalent, without an AI client, is `npm run audit -- --subscription <UUID> --assessment --output <folder>` from the CloudSkills folder.
