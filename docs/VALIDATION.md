# Validation record

CloudSkills uses deterministic fixtures and mocked Azure HTTP responses for local validation. Run the checks from the project root with Node.js 24:

On November 29, 2026, all 15 bundled skills passed the skill validator. A clean Windows installation installed the locked dependencies, configured a synthetic application for Copilot and Claude Code, and started the generated MCP connection. The server advertised 23 tools and generated a storage template offline.

All nine generated service configurations passed `terraform validate` using Terraform 1.15.8 and AzureRM 4.81.0. After the examples gained settings for encryption at host, Cilium network policies, cross-tenant replication and remote debugging, all nine passed again on December 24, 2026 with Terraform 1.17.2 and AzureRM 4.81.0. Both Compose configurations passed syntax validation. The synthetic CLI assessment produced 22 passing checks, four failures and one unknown from its fixture, and its HTML report rendered in Chrome.

```sh
npm ci
npm run check
npm run typecheck
npm test
npm run demo
```

The check command covers source syntax and skill frontmatter. The separate typecheck command covers the TypeScript provider-contract boundary with `tsc --noEmit`. TypeScript runs natively under Node 24 for erasable syntax; a successful type check does not prove cloud permissions or service compatibility.

The test suite covers selected configuration rules, unknown evidence, NSG exposure, normalized policy imports/atomic persistence, concurrent SQLite ingestion, Terraform JSON analysis, omission of secret values, explicit-reference diagrams, HTML escaping, currency separation, guarded Azure requests, pagination, caching and CLI artifacts/error codes. Refactor-specific tests exercise a non-Azure fixture provider through generic reporting/policy/diagram paths, provider registration and cache/collection bounds.

MCP integration tests launch a real STDIO server with the official SDK client, discover the retained tools and call review/policy/report capabilities. HTTP integration uses an ephemeral loopback listener and Streamable HTTP client, including rejected authentication, Origin and Host requests. These tests establish local protocol behavior rather than end-to-end compatibility with every agent client.

`tests/estate.js` holds a hand-written Azure estate with every checked service set up badly and set up well. The audit tests mark the rules against it: the bad estate must fail every check, the good one must raise no false alarm, and every setting that differs between the two must be reported or named as not reviewed. When you add a check, add its bad and good values there, typed from the Microsoft reference rather than copied from the rule, and run `npm run docs:checks`.

The installer replaces a skill in an application folder only when it is an unchanged earlier release, and keeps the old files under `.cloudskills/previous-skills-*`. It recognizes releases by the list in `src/core/skill-versions.json`. After changing `cloudskills`, `cloud-build` or `architecture-board`, run `npm run skills:record`; a test fails when it was forgotten. With the full Git history, another test upgrades every version that was ever released.

System tests use the MCP server, the HTTP process and the command line the way a client does. They cover paging, refused subscriptions, secrets that must never be repeated, raw Azure exports, clear error messages and whether the Terraform examples pass the audit.

The supplied synthetic subscription has six resources. Example/demo reports are synthetic evidence and do not represent a tenant assessment. Repeat a demo into a fresh directory because prior artifact files are preserved.

## What remains environment-dependent

- Live Azure endpoint access, permissions, real subscription sizes and tenant behavior need a run with the intended read identity.
- Docker image execution and the optional PostgreSQL service require their corresponding local services. Unit tests alone do not validate them.
- Optional PostgreSQL integration runs when `TEST_POSTGRES_URL` points to a disposable test database and adds uniquely named controls.
- Each push runs the Windows and Linux checks, PostgreSQL integration and Docker image build. Open the run for the commit you are testing to see each result. [GitHub Actions validation runs](https://github.com/jahmed-cloud/CloudSkills/actions/workflows/ci.yml)
- Copilot setup follows current official documentation. Live Copilot skill/tool discovery with your organization configuration and Azure context needs a client session.
- Terraform provider validation checks configuration against the installed provider schema. Review a plan, applicable policies and deployment prerequisites for the intended subscription and inputs.
- AWS and GCP tests use native export fixtures. Live CLI access requires separate account verification.

Record the exact command outputs when validating a deployment. Do not equate a passing fixture test suite or a generated report with full security, architecture or FinOps coverage.

