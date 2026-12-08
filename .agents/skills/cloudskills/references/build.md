# Build command

`/cloudskills build [terraform | hcl | powershell] [run folder]` turns a recorded design into reviewable infrastructure code. It never deploys.

## 1. Find the design

Use the run folder the user names. Otherwise use the latest `services/<workload>/<run>/` whose `requirements.md` says `Status: ready for build`, and confirm it in one sentence. If there is no design record, say so and offer `/cloudskills design` first. When the request itself states every input a small service needs, run a short design pass that asks only about unresolved inputs, records them, and then builds.

## 2. Check readiness

Read `requirements.md`, `decisions.md` and `policy-review.md`. List, in one message:

- Decisions with status `open`.
- Policy rows marked `conflict`, `exception needed` or `unknown`.
- Template inputs from `terraform_generate` that the record does not answer.

Build with open items only when the user agrees. Each open item then becomes a required variable without a default, plus a line in `validation.md`. Never settle an open item by assumption.

## 3. Choose the format

| Word | Output |
|---|---|
| `terraform` (default) | Terraform JSON from `terraform_generate`, one root module per independently deployable component, filled with the recorded names, region, tags and sizing |
| `hcl` | `.tf` files that follow the repository's Terraform conventions and the approved modules in the profile's `terraformModules` |
| `powershell` | A parameterized Azure PowerShell script that checks the active subscription and protects each change with `SupportsShouldProcess`, so `-WhatIf` works |

Follow the cloud-build workflow for the implementation details, the reuse of shared resources and [its deliverable contract](../../cloud-build/references/deliverables.md) when that skill is installed alongside this one. Never hardcode passwords, keys, tokens or connection strings.

## 4. Save and validate

Write into the same run folder: `infrastructure/`, `design.md`, `validation.md`, `deployment-checklist.md` and `operations.md`. Keep earlier files. Run `terraform_analyze` and `terraform_security_scan` on Terraform JSON. Run `terraform fmt -check` and `terraform validate` when Terraform is installed, and a PowerShell parser check for scripts. Record each check, its command and its result in `validation.md`. A check that did not run is pending, not passed.

Set `Status: built` in `requirements.md` and add a dated line naming the format and the validation state.

## 5. Report back

List the files created, the inputs still required, the checks that passed and the checks still pending. The next steps are a plan review in an authorized environment and, if the board must approve, `/cloudskills report board`. Generated code is not a deployed service, and this command does not authorize `terraform apply` or any Azure change.
