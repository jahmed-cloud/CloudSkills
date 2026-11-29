# CloudSkills

CloudSkills helps you design Azure services using your application's code, your team's defaults and the Azure Policy assignments visible at the target scope. You can also run architecture and cost assessments from the command line. Azure is supported today. AWS and GCP adapters are planned.

The skills guide the design interview and keep a decision record in your application. The local Model Context Protocol (MCP) server supplies Azure inventory, policy evidence and Terraform templates. The command-line reports can run without an AI client.

| What you want to do | Start here |
| --- | --- |
| Design a service in VS Code with Copilot or in Claude Code | [Install CloudSkills for an application](#install-cloudskills-for-an-application) |
| Generate a report locally without an AI client or Azure login | [Run the offline demo](#run-the-offline-demo) |
| Review a live subscription's architecture, cost and governance | [Assess an Azure subscription](#assess-an-azure-subscription) |
| Connect Visual Studio, Cursor or another MCP client | [Client setup guide](docs/CLIENTS.md) |

## Get CloudSkills

Install **Node.js 24.x** with npm. Verify that `node --version` starts with `v24.`. Clone the toolkit, or download and extract a ZIP from this repository.

```sh
git clone https://github.com/jahmed-cloud/CloudSkills.git
cd CloudSkills
```

Run the commands below from the **CloudSkills checkout**. For service design you will also select the **application folder** containing the app you want to build infrastructure for. Keep the checkout at a stable path because the application connects to its local server.

## Install CloudSkills for an application

For Copilot, sign in to GitHub Copilot in VS Code and make the `code` command available on your PATH. For Claude Code, sign in to Claude Code and make the `claude` command available. The launcher installs npm dependencies in the toolkit checkout when required.

**Windows with VS Code Copilot**

1. In File Explorer, double-click `Start-CloudBuild.cmd` inside the extracted or cloned CloudSkills folder.
2. Choose your existing application folder. On a first install, leave the subscription box blank to start offline, or enter the comma-separated UUIDs of the Azure subscriptions you want the server to read.
3. In the Copilot agent session opened for your application, enable or trust the project MCP server if prompted. [Windows launcher](Start-CloudBuild.cmd)

**Terminal installation on Windows, macOS or Linux**

Choose the line for your client. Replace `"/path/to/application"` with your application's actual folder. Windows paths such as `"C:/src/orders-api"` work too.

```sh
# VS Code with Copilot
node scripts/start-cloud-build.js "/path/to/application"

# Claude Code
node scripts/start-cloud-build.js --client claude "/path/to/application"
```

Add `--install-only` to prepare the folder without opening the client. For live reads, add `--subscriptions "YOUR_SUBSCRIPTION_UUID"` before the folder argument. Rerunning the launcher with a blank subscription box or omitting `--subscriptions` preserves an existing allowlist. Supply new UUIDs to replace the installer-managed list or `--subscriptions=` to clear it.

The installer adds both `cloudskills` and `cloud-build` to the application's `.github/skills/` (Copilot) or `.claude/skills/` (Claude Code), registers a local STDIO server in `.mcp.json`, and creates `.cloudskills/profile.json`. An existing profile is preserved. [Installer options and manual setup](docs/SERVICE-BUILDER.md)

### Verify the connection

In the application folder, run this prompt in agent chat. It works offline:

> Call the CloudSkills `terraform_generate` tool with kind `storage` and name `demoexports`. Show me the required inputs and deployment checklist.

Check the tool activity for a successful `terraform_generate` call. You can do this before signing in to Azure. To check **live** access, authenticate in the same environment as the MCP server. For a local Azure CLI login:

```sh
az login
az account list --query "[].{Subscription:name,ID:id}" --output table
```

Choose the intended UUID, add it to the installer-managed allowlist, restart the MCP server, then ask:

> Call `azure_policy_scope` for subscription `<UUID>` and resource group `<group>`. List the first page of assignments and show the scope you queried.

The Azure identity also needs the relevant read permissions. CloudSkills obtains short-lived Azure tokens through `DefaultAzureCredential`. CloudSkills records no access tokens in the profile or generated reports. Azure CLI can retain its own sign-in cache. [Policy tool contract](docs/MCP.md#azure-policy-for-a-design) · [Credentials and saved data](docs/SERVICE-BUILDER.md#understand-tokens-and-saved-data)

### Personalize and use the interview

In the application's `.cloudskills/profile.json`, fill in the fields your team uses. For example, an orders team might set the following values:

```json
{
  "team": "Orders",
  "environments": {
    "production": { "resourceGroup": "rg-orders-prod", "region": "westeurope" }
  },
  "tags": { "owner": "orders-team" },
  "monthlyBudget": { "amount": 350, "currency": "EUR" }
}
```

You can also specify the default subscription, naming conventions, approved Terraform modules and shared resources. Profile values are design preferences. Access is controlled separately by Azure permissions and the server allowlist. [Complete profile template](examples/cloudskills-profile.json)

Start in Claude Code with `/cloudskills` or ask Copilot to use the skill by name:

> Use the cloudskills skill to design a private API for this repository in production. Check our Azure Policy and shared resources. Ask me one unresolved question at a time. When the design is ready, generate Terraform HCL for review.

The interview combines the profile and repository with visible assignments, initiative definitions, exemptions and previously imported organization controls. It records supported constraints and gaps in `services/<workload>/<run>/` under your application. Open `requirements.md`, `decisions.md` and `policy-review.md` to review or resume the interview. The `cloud-build` skill uses those decisions to write infrastructure files, validation notes and a deployment checklist. Ask for a parameterized Azure PowerShell script if that is your preferred deliverable. Deployment requires a separate action. [Interview walkthrough](docs/SKILLS.md#chat-with-cloudskills) · [Build outputs](docs/SERVICE-BUILDER.md)

## Run the offline demo

In the CloudSkills checkout, install the locked dependencies and run the synthetic example:

```sh
npm ci
npm run demo
```

Open **`reports/demo/report.html`**. The same folder contains JSON evidence, three Mermaid diagrams, two Terraform JSON examples and an artifact manifest. Use a fresh output directory on subsequent runs:

```sh
npm run audit -- --input examples/subscription.json --output reports/demo-2
```

![Example CloudSkills report showing six synthetic resources and the findings from their configuration review](docs/images/report-preview.png)

## Assess an Azure subscription

After `npm ci`, sign in as an Azure identity with read access and set the explicit subscription allowlist. In PowerShell:

```powershell
$env:AZURE_SUBSCRIPTIONS = "YOUR_SUBSCRIPTION_UUID"
npm run audit -- --subscription $env:AZURE_SUBSCRIPTIONS --assessment --output reports/live-assessment
```

For Bash or Zsh:

```sh
export AZURE_SUBSCRIPTIONS="YOUR_SUBSCRIPTION_UUID"
npm run audit -- --subscription "$AZURE_SUBSCRIPTIONS" --assessment --output reports/live-assessment
```

Open `reports/live-assessment/assessment.md` for cost, RBAC, resource PIM, policy compliance and Advisor evidence. Open `report.html` for inventory findings. Costs are month-to-date actuals by currency. When a supplemental source denies access, the assessment records that gap and continues with the available evidence. Omit `--assessment` for an inventory-only review.

To compare a snapshot against an organization baseline, supply a controls file. The example below uses synthetic controls:

```sh
npm run audit -- --input examples/subscription.json --policy examples/organization-controls.json --output reports/with-policy
```

Read `organization-policy.json` for the comparison. In CI, `--fail-on-findings` returns exit code 2 for supported built-in or organization control failures. Input or collection errors return 1. [Policy learning and supported rules](docs/POLICY-LEARNING.md)

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| The skills appear, but the tools are missing | Open the selected **application** folder, check its `.mcp.json`, then enable or restart the `cloudskills` server in the client. If the checkout moved, update the absolute server and policy database paths. |
| The installer finishes, but chat does not open | Open your application manually in the client. Check that `code` or `claude` is on PATH, then use the `cloudskills` skill by name. |
| Azure reports the subscription is outside the allowlist | Rerun the installer with the intended UUID. For a custom MCP configuration, edit `AZURE_SUBSCRIPTIONS` in that server entry and restart it. |
| Policy collection returns HTTP 403 | Check the server identity and its Azure read access at the requested scope. Record any inaccessible evidence in the design. |
| A skill already exists and differs | Compare the installed folder with the source skill. Preserve your edits before replacing an older copy, then rerun the launcher. |
| An audit reports that a file already exists | Use a fresh `--output` directory to preserve the existing report. |

## MCP and Docker

For a manually configured STDIO client, use `node` with the absolute path to `src/server.js`. Set `POLICY_DATABASE` to the absolute path of the intended store and `AZURE_SUBSCRIPTIONS` to the allowed UUIDs. Current Copilot and Claude Code project configs use `mcpServers` in `.mcp.json`. Editor-managed VS Code configs use `servers` in `.vscode/mcp.json`. [Client configuration examples](docs/CLIENTS.md) · [MCP contracts](docs/MCP.md)

To run the HTTP server locally in Docker, use PowerShell from the checkout:

```powershell
$env:MCP_AUTH_TOKEN = node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
docker compose up --build -d
docker compose logs --tail 50
```

Connect your MCP client to `http://127.0.0.1:3000/mcp` and supply the `Authorization: Bearer <token>` header. Compose publishes the server on loopback and keeps the SQLite policy database in a volume. For live Azure reads, configure an allowed subscription and Azure credentials in the container environment. Stop the service with `docker compose down`.

To use PostgreSQL, supply `POSTGRES_PASSWORD` through the environment and start with `docker compose -f docker-compose.yml -f docker/postgres.compose.yml up --build -d`. Use the same Compose files when stopping. HTTP uses a shared bearer token for the configured identity and policy store. [Security boundaries](docs/SECURITY.md)

## Development and supported capabilities

Run the repository checks after `npm ci`:

```sh
npm run check
npm run typecheck
npm test
```

The CLI and MCP server share a provider-neutral core for reports, diagrams, caching and organization policy storage. The Azure adapter implements Resource Graph inventory, targeted configuration reviews, Azure Policy evidence and FinOps collection. Terraform templates cover Storage, Key Vault, virtual networks, App Service, Linux VMs, Azure SQL, PostgreSQL, AKS and Container Apps. Generated templates require workload-specific inputs and validation. AWS and GCP have reserved provider directories for future implementation.

[Architecture and roadmap](docs/ARCHITECTURE.md) · [MCP tools and limits](docs/MCP.md) · [All agent skills](docs/SKILLS.md) · [Validation](docs/VALIDATION.md)
