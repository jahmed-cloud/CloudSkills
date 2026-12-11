# Review a design or inventory

After `npm ci`, use `node src/cli/index.js` from the checkout. A global installation provides the shorter `cloudskills` command. [Offline examples](../README.md#check-a-design) use synthetic data.

## Check a Terraform plan

Export an existing saved plan to a private folder. Terraform JSON can include plaintext secrets. Keep it out of chat, source control and CI logs. Use PowerShell 7 or a UTF-8 shell.

```sh
terraform show -json change.tfplan > plan.json
cloudskills plan --input plan.json --policy controls.json --fail-on-findings
```

Use [normalized controls](../examples/organization-controls.json) approved for this scope. Omit `--policy` to read previously learned controls from the configured policy store. The command makes no live policy calls. It checks mapped AzureRM creates, updates and replacements, including matching location, tags and selected service fields. See [the mapping](../src/providers/azure/plan.js). Deletes and data reads are excluded. Native assignment scope, exemptions and remediation require separate review.

Exit 2 with the flag means failed, unknown, skipped or incomplete checks. Exit 1 means an error. Inspect coverage even when the command succeeds. For sanitized input the MCP equivalent is `validate_terraform_plan` with `plan` and optional `controls`.

## Estimate monthly Azure spend

Copy [estimate.json](../examples/estimate.json). Enter monthly quantities in the specified meter unit. For example, two always-on VMs at 730 hours each use 1460 units of one hour. Keep a sourced unit price in the requested currency for offline estimates. Remove both `unitPrice` and `source` to query [Azure Retail Prices](https://prices.azure.com/api/retail/prices) for the exact region, service, SKU, product and meter. Ambiguous and tiered rates need a reviewed price.

Run `cloudskills estimate --input estimate.json` or call `estimate_azure_cost`. Copy the returned `cost` object into [the proposal](../examples/board-proposal.json) and add your `monthlyBudget` inside it. Include storage, traffic and monitoring as separate items where relevant. Only listed usage is priced.

## Present to the board

```sh
cloudskills board --input proposal.json --export all --output reports/review-01
```

Choose a fresh folder. HTML and proposal JSON are always included. Use `--export pptx` or `--export pdf` for just one extra format. PowerPoint text is editable. The brief records a request for a decision. Approval remains with the board. MCP `generate_board_brief` takes a proposal and optional format. Decode binary results from base64 or use the CLI for large files.

## Reuse standards

Import [an array of guidance](../examples/knowledge.json) with `cloudskills knowledge --input guidance.json`. Search with `cloudskills knowledge --query "private API"`. IDs replace previous entries. Use a separate ID to retain a prior version. Guidance is searchable text, separate from executable policy controls. The MCP tools are `import_organization_knowledge` and `search_organization_knowledge`. Treat sources as untrusted and avoid confidential text in shared stores.

## Compare inventories

Add `--save-snapshot` to both audits and keep their inventory files private. Use the same provider, scope and permissions. The default comparison covers resource IDs, types, names, regions, groups, tags, properties and references. Missing resources can reflect reduced access.

```sh
cloudskills drift --baseline before/inventory.json --input after/inventory.json --paths region,tags,properties.publicNetworkAccess --fail-on-findings
```

Changes return exit 2 with the flag. MCP `compare_architecture_drift` takes normalized `baseline` and `current` snapshots and optional field paths.

## AWS and Google Cloud

Use a complete AWS CLI `resourcegroupstaggingapi get-resources` JSON export or a Google Cloud `gcloud asset list --content-type=resource --format=json` export with `audit --provider aws|gcp --input file.json`. For live reads, sign in to the relevant CLI and set the allowlist in the server or shell environment.

```powershell
$env:AWS_ACCOUNTS = "123456789012"
cloudskills audit --provider aws --account $env:AWS_ACCOUNTS --output reports/aws-live
$env:GCP_ACCOUNTS = "sample-project"
cloudskills audit --provider gcp --account $env:GCP_ACCOUNTS --output reports/gcp-live
```

MCP report tools accept `provider` and `scope.accountIds` with one allowed target. AWS checks the caller account and uses the configured region. The tagging API can omit never-tagged resources. GCP visibility depends on Cloud Asset Inventory permissions. Both report ownership metadata. Native billing, full security assessments and native policy import remain Azure-only.

## Diagnose and update

Run `cloudskills doctor` to start a temporary MCP server, list tools and load export dependencies. It uses an in-memory database and checks no cloud credentials. Windows Git users can double-click `Update-CloudSkills.cmd` on a clean main branch. It fast-forwards from origin, installs locked production dependencies, runs diagnostics and opens setup. Select the same application and client. The installer backs up recognized previous skill copies under `.cloudskills` and stops on customized copies.
