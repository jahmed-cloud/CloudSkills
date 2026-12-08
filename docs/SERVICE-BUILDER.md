# Build Azure infrastructure with CloudSkills

## Start from Windows with VS Code Copilot

Double-click `Install-CloudSkills.cmd` in your local CloudSkills checkout. `Start-CloudBuild.cmd` opens the same installer. Choose your AI client, then select the application folder. Enter the Azure subscription UUIDs to allow. Leaving the field blank starts a fresh installation offline and preserves the allowlist on an existing installation. For Copilot, the launcher copies the `cloudskills`, `cloud-build` and `architecture-board` skills into `.github/skills/`, registers CloudSkills in the application's `.mcp.json`, creates `.cloudskills/profile.json` if missing, and opens the design interview in Copilot Agent chat. Approve or enable the workspace MCP server if the client prompts. [VS Code chat command](https://code.visualstudio.com/docs/configure/command-line#_start-chat-from-the-command-line) · [Copilot workspace MCP configuration](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)

Use Node.js 24, npm, and VS Code with Copilot and the `code` command available. On first run, npm installs dependencies from the lockfile when needed. A live Azure session still needs an authenticated identity in the environment running MCP, for example an existing `az login`. The installer takes the subscription allowlist and writes local runtime paths into `.mcp.json`. Keep machine-specific config and private profile values out of shared commits.

You can also run the launcher from the CloudSkills checkout. Use `--client claude` to copy the skills into `.claude/skills/` and open Claude Code. Use `--client cursor` or `--client codex` to copy them into `.agents/skills/` and register the server in `.cursor/mcp.json` or `.codex/config.toml`. Add `--install-only` to prepare the workspace without opening chat.

```powershell
node scripts/start-cloud-build.js 'C:\src\my-application'
node scripts/start-cloud-build.js --client claude --subscriptions '00000000-0000-0000-0000-000000000001' 'C:\src\my-application'
```

You can rerun the launcher to add or change subscriptions in its existing server entry. It preserves existing profiles, other servers and customized skill files. For an older or customized skill copy, review or back up the folder before replacing it yourself, then rerun setup. Use `--subscriptions=` to clear an installer-managed allowlist. To reopen the interview later, run `/cloudskills` or ask the agent to use the `cloudskills` skill by name.

## Personalize the interview

Fill in [the project profile](../examples/cloudskills-profile.json) with your development and production targets, preferred naming and tags, budget, approved Terraform module sources, and shared Azure resources with their owners. The launcher records a default subscription in a new profile when you enter one UUID. Use project-relative module paths or vetted versioned sources. The session reads this file and the repository before asking about the environment, runtime, port or infrastructure conventions. Explicit choices take precedence over preferences. Verified policy and approved mandatory organization controls constrain the design.

> Use the cloudskills skill to design a private customer API for production in this repository. Reuse approved shared resources and generate Terraform HCL. Ask me only about unresolved decisions.

Use the saved run directory to resume. CloudSkills reviews the existing decisions and tells you which inputs or policy evidence still need attention. [Project profile field guide](../.agents/skills/cloudskills/references/project-profile.md)

## Call the skill from your application workspace

1. Open the application repository in your AI client. Make the complete `cloud-build` folder available to that client. Keep its `references/` directory alongside `SKILL.md`.
2. Invoke the skill in chat with the command below. If your client does not expose the command, ask it to use `cloud-build` by name and check that the skill is discoverable.
3. Give the agent the application goal and the file format you want. It inspects the repository, asks one unresolved decision at a time, and records decisions and rationale in a Markdown design document. Give it that document to resume the interview.

| Client | Skill location in the application repository | Invocation |
| --- | --- | --- |
| GitHub Copilot in VS Code | `.github/skills/cloud-build/` | `/cloud-build`, or select the skill from the chat menu |
| Claude Code | `.claude/skills/cloud-build/` | `/cloud-build` |
| Cursor | `.agents/skills/cloud-build/` | `/cloud-build`, or name the skill |
| Codex | `.agents/skills/cloud-build/` | `$cloud-build` |

Use the current folder directly if the client already discovers it. For other clients or troubleshooting, see the [client setup guide](CLIENTS.md). [VS Code agent skills](https://code.visualstudio.com/docs/agent-customization/agent-skills) · [Claude Code skills](https://code.claude.com/docs/en/skills)

```text
Use the cloud-build skill. Read this application and any deployment files.
Grill me one infrastructure decision at a time. Recommend an option and explain
the trade-off. Record confirmed answers and open questions in infra/design.md.
Once the design is ready, generate Terraform in infra/ and validate it locally.
```

The interview can start from your files without Azure access. Connect the CloudSkills MCP server for Azure evidence, stored organization controls, and built-in Terraform templates. Configure the connection in the application workspace or at the client level. Point it to `src/server.js` in your CloudSkills checkout and use an absolute `POLICY_DATABASE` path to reuse the intended policy store. [MCP setup by client](CLIENTS.md)

## Read Azure Policy for a design

Authenticate in the same environment that runs the MCP server. For a local session using Azure CLI, run `az login` if needed. The subscription UUID must be in the server's `AZURE_SUBSCRIPTIONS` allowlist. Assignments, definitions, initiatives, exemptions and existing Policy Insights results depend on the identity's read permissions. [Azure credential chain](https://learn.microsoft.com/en-us/azure/developer/javascript/sdk/authentication/credential-chains)

`azure_policy_scope` collects read-only policy evidence for a subscription or resource group. It includes visible inherited assignments, assignment parameters, enforcement settings, exclusions and exemptions. The interview reads relevant definitions and initiative members and records the policy evidence behind each constraint. Use the target resource group for a new workload whenever possible, since subscription-level results omit child scopes. A read failure or ambiguous rule stays open in the decision record. [MCP policy contract](MCP.md#azure-policy-for-a-design)

```text
Use cloud-build and call azure_policy_audit for subscription <UUID>.
Report Azure's policy state counts, evaluation timestamps, affected resources,
and policy assignment IDs where available. Search our imported controls for
requirements relevant to the proposed design. Record coverage gaps in the doc.
```

`azure_policy_audit` reads evaluation records for existing resources. Those results can lag configuration changes. Follow the tool's `nextOffset` for additional evidence. A proposed deployment still needs plan and policy review. [Azure Policy compliance data](https://learn.microsoft.com/en-us/azure/governance/policy/how-to/get-compliance-data)

Use `search_organization_policy` to retrieve imported standards and `compare_policy_baseline` to check a resource snapshot. `learn_organization_policy` saves approved controls when you request an import. [Policy learning guide](POLICY-LEARNING.md)

## Understand tokens and saved data

| Item | How CloudSkills handles it |
| --- | --- |
| Azure access token | The server gets a short-lived ARM token from `DefaultAzureCredential` and uses it in Azure requests. CloudSkills does not write that token to the policy database or generated report. The Azure SDK may cache tokens in memory, and Azure CLI can retain its own sign-in cache when you use `az login`. |
| MCP HTTP bearer token | A separate credential supplied by the operator for CloudSkills HTTP mode. A local STDIO connection does not use it. For HTTP, store it in your approved client secret mechanism and inject `MCP_AUTH_TOKEN` into the server environment. |
| Organization controls | Explicit imports persist in the configured SQLite or PostgreSQL policy store. Reports and design documents are saved where the CLI or AI client writes them. |

Paginated findings and summaries can reduce the amount of Azure evidence sent to the model compared with pasting a full inventory. Actual AI token usage depends on the client, model and requested evidence. CloudSkills does not track or guarantee model token savings. [Azure SDK token caching](https://learn.microsoft.com/en-us/javascript/api/overview/azure/identity-readme?view=azure-node-latest#token-caching) · [CloudSkills security](SECURITY.md)

## Generate Terraform or PowerShell

| Format | How it is generated |
| --- | --- |
| Terraform JSON (`.tf.json`) | The `terraform_generate` MCP tool returns a starting file plus required inputs and prerequisites for supported Azure services. Ask your agent to save the returned content. |
| Terraform HCL (`.tf`) | Ask the agent to write or adapt HCL in the workspace. Use the repository's existing module and state conventions. Verify formatting and provider-backed validation when available. |
| Azure PowerShell (`.ps1`) | Ask the agent to write a parameterized script using `Az` modules and the target subscription. PowerShell generation uses the client's file editing, so there is no PowerShell generator MCP tool to enable. |

```text
Use cloud-build to design private Azure Storage. Check the available
organization controls, save the design, and generate infra/main.tf.json with the
required inputs. Run available local validation and summarize the results.
```

```text
Use cloud-build to write scripts/New-WorkloadResourceGroup.ps1 using
Az PowerShell. Require subscription ID, resource group name and approved region.
Check the Azure context, check for the existing group, support -WhatIf through
ShouldProcess, and save the script for review without running Azure writes.
```

Ask for a read-only verification script if you already deploy with Terraform. Avoid managing the same Azure resources through both Terraform and a separate mutating script. Azure PowerShell authentication runs in the script's `Az` session. A generated file is ready for review after the agent reports what it validated and any remaining prerequisites. Deployment is a separate action. [PowerShell `ShouldProcess` and `-WhatIf`](https://learn.microsoft.com/en-us/powershell/scripting/learn/deep-dives/everything-about-shouldprocess)
