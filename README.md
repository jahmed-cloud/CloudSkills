# CloudSkills

Design Azure infrastructure from your application code, team preferences and Azure Policy. CloudSkills asks one design question at a time, records your answers, and helps generate Terraform or PowerShell for review.

## Install CloudSkills for an application

Install **Node.js 24.x with npm** and sign in to your AI client. [Download CloudSkills as a ZIP](https://github.com/jahmed-cloud/CloudSkills/archive/refs/heads/main.zip) and extract it, or clone this repository. Keep the CloudSkills folder in place after installation. Your application connects to its local MCP server.

**On Windows**, double-click `Install-CloudSkills.cmd` in the CloudSkills folder and choose your AI client and **application** folder. The installer sets up the skills and their tools. Leave the subscription field blank for a first offline installation.

**In PowerShell**, run the line for your client from the CloudSkills folder. Replace `C:\src\my-app` with the folder containing your application.

```powershell
# VS Code with GitHub Copilot
.\Install-CloudSkills.ps1 'C:\src\my-app'

# Claude Code
.\Install-CloudSkills.ps1 'C:\src\my-app' -Client claude
```

If PowerShell reports that script execution is disabled, run `.\Install-CloudSkills.cmd --client claude "C:\src\my-app"` from the same prompt.

**On macOS or Linux**, run the installer with Node. For Copilot, omit `--client claude`.

```sh
node scripts/start-cloud-build.js --client claude "/path/to/my-app"
```

Use `-InstallOnly` in PowerShell or `--install-only` with Node to set up the application without starting chat. Then open the application folder in your client and enable the `cloudskills` MCP server if prompted. [Client setup and troubleshooting](docs/CLIENTS.md)

For Cursor or Codex, select `-Client cursor` or `-Client codex`. Other clients that support local MCP servers can run `node` with the absolute path to CloudSkills' `src/server.js` as its argument. [Other client configurations](docs/CLIENTS.md)

### Install as an npm package

With Node.js 24, you can install CloudSkills globally from GitHub instead of keeping a downloaded folder:

```powershell
npm install -g github:jahmed-cloud/CloudSkills
```

Then set up each application folder. `--client` accepts `copilot`, `claude`, `cursor` or `codex`, and `--install-only` skips opening the client:

```powershell
cloudskills-install --client claude C:\src\my-app
```

The package adds three commands:

| Command | What it does |
| --- | --- |
| `cloudskills-install` | Installs the skills and MCP configuration in an application folder, like the Windows installer |
| `cloudskills-mcp` | Starts the MCP server. Add `--transport http` for HTTP. |
| `cloudskills` | Runs `cloudskills audit` and `cloudskills board` from the command line, with the options in [Run without an AI client](#run-without-an-ai-client) |

The package keeps your organization policy store in your user data folder, `%APPDATA%\CloudSkills` on Windows, so upgrades keep your imported controls. Set `CLOUDSKILLS_HOME` to use another folder. To upgrade, run the install command again. Use a global install rather than `npx`, because `npx` runs from a cache that npm may clear.

## Use it

Open chat in your application folder. Type `/cloudskills`, a command and your request. Codex uses `$cloudskills` instead. You can also ask in plain words, such as "Use cloudskills to assess our production subscription".

| Command | What it does | Saves to |
| --- | --- | --- |
| `design` | Asks one design question at a time and records each answer. This is the default when you give no command. | `services/<workload>/<run>/` |
| `assess` | Reviews an existing subscription, resource group or snapshot file named by UUID, profile environment or path: architecture, security, network, identity, policy, access and cost. Read-only. | `assessments/<target>/<run>/` |
| `build` | Generates Terraform JSON, Terraform HCL or Azure PowerShell from the recorded design, with validation notes and a deployment checklist. | The design run folder |
| `report review` | Produces a standalone HTML architecture review and matching JSON evidence. | The assessment folder |
| `report board` | Produces a standalone HTML brief for an Architecture Board from the recorded design. | `board/` in the design run folder |
| `help` | Lists the commands with an example of each. | Nothing |

No command deploys, changes or deletes anything in Azure. Reports lead with headline numbers and charts, then give each finding one line of evidence and one line of suggestion. Status, severity and impact are plain words, such as "Failed, high severity" or "Open", rather than badges or tags. Each report ends by naming CloudSkills as its source, with a link to this repository.

### Design a service

```text
/cloudskills design a private API for partner order tracking with PostgreSQL in production
```

CloudSkills reads `.cloudskills/profile.json`, your repository, the organization controls and the Azure Policy assignments for the target. It then asks the first open question with a recommendation, for example whether partners should reach the private app through the existing hub Application Gateway or a new Front Door. Answer each question, or reply "use your recommendation" or "skip to defaults" to record the recommendations as assumptions. Each answer updates the record:

```text
services/partner-orders/20261208/
  requirements.md     current requirements, evidence read and open questions
  decisions.md        one entry per decision, with options and consequences
  policy-review.md    each policy constraint and whether the design meets it
```

Stop at any time. Run `/cloudskills design` again later and it continues from the first open decision.

### Assess an existing subscription

```text
/cloudskills assess production
/cloudskills assess 00000000-0000-0000-0000-000000000001 security
/cloudskills assess C:\tools\CloudSkills\examples\subscription.json
```

The first line assesses every area of the `production` subscription and resource group in your profile. The second assesses only security for one subscription UUID. The third uses the synthetic snapshot that ships with CloudSkills, so it works offline. Replace `C:\tools\CloudSkills` with your CloudSkills folder.

```text
assessments/production/20261208T0930Z/
  assessment.md       summary, findings by severity, evidence gaps, policy and access, cost, coverage
  architecture.mmd    diagrams of the resources and their explicit references
  network.mmd
  identity.mmd
```

Live reads need `az login` and the subscription UUID in the server allowlist. See [Read live Azure Policy](#read-live-azure-policy). Areas that Azure refuses to return are listed as not assessed. The rest of the assessment continues.

### Build the infrastructure

```text
/cloudskills build terraform
/cloudskills build hcl services/partner-orders/20261208
/cloudskills build powershell
```

`build` uses the latest design run unless you name one. Before writing anything, it lists open decisions, policy constraints that are not met and template inputs with no answer. It builds with open items only if you agree, and then each one becomes a required variable. `terraform` writes Terraform JSON from the built-in templates, `hcl` follows your repository's Terraform conventions and approved modules, and `powershell` writes a script that supports `-WhatIf`.

```text
services/partner-orders/20261208/
  infrastructure/main.tf.json
  design.md
  validation.md            each check that ran, its result, and the checks still pending
  deployment-checklist.md
  operations.md
```

Review a Terraform plan in an authorized environment before deploying it yourself.

### Generate a report

```text
/cloudskills report review
/cloudskills report board
```

`report review` adds `report.html` and `report.json` to the latest assessment folder. The HTML opens with headline numbers and three charts: check results, failed checks by severity and checks by area. Each failed control then gets one row with its resource, one line of evidence and one line of suggestion, followed by the checks that need more evidence. Its pass rate covers evaluated checks only and is not a compliance score.

`report board` turns the design run into `board/board-brief.html` and `board/board-proposal.json`. The brief opens with the decision requested, headline numbers and charts for decisions, policy constraints, risks and cost against budget. Compact tables for the requirements, architecture, decisions, policy, risks and open questions follow. It lists the items the board must resolve, such as an open decision or a constraint that needs an exception. The brief is not an approval.

Without a command word, `report` uses whichever of the two you have, and asks when you have both.

![Architecture Board brief for a synthetic partner order tracking service, showing the decision requested, headline numbers, charts of decisions, policy constraints and risks, and the cost against budget](docs/images/board-preview.png)

### Put it together

A typical sequence for a new partner portal in an existing subscription:

```text
/cloudskills assess production
/cloudskills design a private partner portal that reuses the hub gateway and shared Log Analytics
/cloudskills build terraform
/cloudskills report board
```

The assessment shows what already exists and what to reuse. The design records each decision against your policy. The build turns those decisions into code you can review, and the board brief summarizes it all for approval.

### Personalize and connect

Put team defaults such as regions, owners, tags, budget and shared resources in `.cloudskills/profile.json`. Every command reads it first. [Profile example](examples/cloudskills-profile.json) · [Service design guide](docs/SERVICE-BUILDER.md)

#### Read live Azure Policy

Sign in with `az login` in the environment running the server. Enter the subscription UUID in the Windows installer, or add `-Subscriptions 'YOUR_SUBSCRIPTION_UUID'` to the PowerShell command. Restart the MCP server, then run `/cloudskills assess` for that subscription. Your Azure identity needs read access at that scope. [Policy tool details](docs/MCP.md#azure-policy-for-a-design)

To check the connection offline, ask your client to call `terraform_generate` with kind `storage` and name `demoexports`. A successful tool call returns a template and its required inputs.

## Run without an AI client

To try CloudSkills without an AI client or Azure login, run these commands from the CloudSkills folder.

```sh
npm ci
npm run demo
```

Open `reports/demo/report.html` to see the sample review report. Each command writes to a new folder and stops rather than overwrite an earlier report, so choose a fresh `--output` folder on each run.

| Chat command | Command line from the CloudSkills folder |
| --- | --- |
| `report review` from a snapshot | `npm run audit -- --input examples/subscription.json --output reports/demo-2` |
| `report board` | `npm run board-report -- --input examples/board-proposal.json --output reports/board-review` |
| `assess` with live evidence | `npm run audit -- --subscription YOUR_SUBSCRIPTION_UUID --assessment --output reports/live` |

With the npm package installed, use `cloudskills audit` and `cloudskills board` in place of `npm run audit --` and `npm run board-report --`, with paths to your own input files.

The board example uses a synthetic proposal, [examples/board-proposal.json](examples/board-proposal.json). Copy it to describe your own workload. [Proposal format](.agents/skills/architecture-board/references/proposal-format.md)

![CloudSkills architecture review showing headline numbers, charts of check results by status, severity and area, and four failed checks with one line of evidence and one line of suggestion each](docs/images/report-preview.png)

<details>
<summary>Live subscription assessment and Docker commands</summary>

For a live architecture and cost assessment from the command line, sign in to Azure and run these commands in PowerShell. Open `reports/live/assessment.md` for the findings.

```powershell
$env:AZURE_SUBSCRIPTIONS = 'YOUR_SUBSCRIPTION_UUID'
npm run audit -- --subscription $env:AZURE_SUBSCRIPTIONS --assessment --output reports/live
```

To run the local HTTP server in Docker, set its token and start Compose.

```powershell
$env:MCP_AUTH_TOKEN = node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
docker compose up --build -d
```

Connect to `http://127.0.0.1:3000/mcp` using the `Authorization: Bearer <token>` header. Stop the server with `docker compose down`. [MCP configuration](docs/MCP.md)

</details>

[Available skills](docs/SKILLS.md) · [Validation](docs/VALIDATION.md) · [Architecture and roadmap](docs/ARCHITECTURE.md)
