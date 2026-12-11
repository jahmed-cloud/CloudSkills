# CloudSkills

Design Azure services, review existing resources, or prepare a proposal for your Architecture Board. You can start with a description of your idea before you have an Azure subscription.

## Install

1. Install [Node.js 24 with npm](https://nodejs.org/en/download) and sign in to your AI client.
2. [Download CloudSkills](https://github.com/jahmed-cloud/CloudSkills/archive/refs/heads/main.zip) and extract it. Keep the folder where you want the local server to run.
3. On Windows, double-click **Install-CloudSkills.cmd**. Choose your client and application folder. Leave the subscription field blank for a first offline install. Enable the CloudSkills MCP server in your client when prompted.

**PowerShell** users can run one of these commands from the extracted folder. Replace the application path.

```powershell
.\Install-CloudSkills.cmd --client claude "C:\src\my-app"
.\Install-CloudSkills.ps1 "C:\src\my-app" -Client copilot
```

**macOS or Linux** users can run the same installer with Node.

```sh
node scripts/start-cloud-build.js --client claude "/path/to/my-app"
```

Choose `copilot`, `claude`, `cursor` or `codex`. For another local MCP client, select `generic` and import the server entry from your application's `.cloudskills/mcp.json`. [Client setup and troubleshooting](docs/CLIENTS.md)

## Ask in chat

Open your application folder. Type `/cloudskills` in Claude Code or `$cloudskills` in Codex. You can also ask your agent to “Use the cloudskills skill” followed by your request.

| Goal | Example |
| --- | --- |
| Onboard a team | `/cloudskills report board We need a private orders API with PostgreSQL. Ask the board for guidance on connectivity.` |
| Design a workload | `/cloudskills design an internal API. Ask one question at a time.` |
| Generate infrastructure | `/cloudskills build Terraform from the recorded design` |
| Review Azure | `/cloudskills assess production` |
| Present the findings | `/cloudskills report review` |

The design and board files go under `services/<workload>/<run>/`. Open `board/board-brief.html` to present or print to PDF. Keep `board-proposal.json` to update the proposal. Reviews go under `assessments/<target>/<run>/`. [Workflow guide](docs/SKILLS.md)

**Live Azure reads** require an authenticated identity with read access. Run `az login`, enter the intended subscription UUID in the installer, then restart the MCP server. Set team preferences and the production target in `.cloudskills/profile.json`. [Azure Policy and team settings](docs/SERVICE-BUILDER.md)

## Generate reports without AI

From the extracted folder, run `npm ci` once. Start a board brief with your team's own words.

```sh
npm run board-report -- --team "Orders" --workload "Partner API" --describe "Partners need to track orders through a private API." --output reports/intake
```

Open **reports/intake/board-brief.html**. Add `--approach` and `--decision` to describe your design and the question for the board. For a detailed brief with policy, risks and costs, edit a copy of [the sample proposal](examples/board-proposal.json) and pass it with `--input`. Choose a fresh output folder for each run.

```sh
npm run board-report -- --input examples/board-proposal.json --export all --output reports/board
npm run demo
```

**Open `reports/board/board-brief.pptx` to present or share the PDF.** The same folder contains HTML and editable proposal JSON. In chat, ask for `/cloudskills report board export PowerPoint and PDF`.

The demo writes a synthetic Azure review to `reports/demo/report.html`. It lists failures, missing evidence and resource types outside the current checks. [Service coverage](docs/CHECKS.md)

![Example Azure architecture review showing findings and coverage](docs/images/report-preview.png)

## Check a design

Run these from the CloudSkills folder after `npm ci`. All examples work offline. The sample plan deliberately fails one policy.

```sh
node src/cli/index.js doctor
node src/cli/index.js plan --input examples/plan.json --policy examples/organization-controls.json
node src/cli/index.js estimate --input examples/estimate.json
node src/cli/index.js knowledge --input examples/knowledge.json
node src/cli/index.js knowledge --query "private API"
node src/cli/index.js audit --provider aws --input examples/aws.json --output reports/aws --save-snapshot
node src/cli/index.js audit --provider gcp --input examples/gcp.json --output reports/gcp
node src/cli/index.js drift --baseline reports/aws/inventory.json --input examples/aws.json --provider aws
```

Keep real Terraform plans private. AWS and GCP cover inventory and ownership. [Use real inputs, Azure retail prices, and CI checks](docs/REVIEW.md).

**Update** a clean Git clone on Windows by double-clicking **Update-CloudSkills.cmd**. For ZIP installs, extract the new ZIP over the original folder and run the installer again. Restart the MCP client.

<details>
<summary>Install globally, assess a subscription or start Docker</summary>

```powershell
npm install -g github:jahmed-cloud/CloudSkills
cloudskills-install --client claude "C:\src\my-app"
```

Use `--install-only` to skip opening chat. With the global package, use `cloudskills board` and `cloudskills audit` from any folder. To assess a live subscription with the global package, sign in and set the allowed subscription.

```powershell
$env:AZURE_SUBSCRIPTIONS = 'YOUR_SUBSCRIPTION_UUID'
cloudskills audit --subscription $env:AZURE_SUBSCRIPTIONS --assessment --output reports/live
```

Open `reports/live/assessment.md`. For a local HTTP server, run Docker Compose from the extracted folder.

```powershell
$env:MCP_AUTH_TOKEN = node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
docker compose up --build -d
```

Connect to `http://127.0.0.1:3000/mcp` with the bearer token. Stop with `docker compose down`. [MCP setup](docs/MCP.md)

</details>

[Architecture](docs/ARCHITECTURE.md) · [Validation](docs/VALIDATION.md) · [Security](docs/SECURITY.md)
