# Board proposal format

`generate_board_brief` and `npm run board-report` take one JSON object. Fields marked required must be present. Every other list can be empty. See the complete synthetic example in the CloudSkills folder at `examples/board-proposal.json`.

| Field | Required | Content |
|---|---|---|
| `schemaVersion` | Yes | `"1.0"` |
| `workload` | Yes | Short workload name, used as the brief title. |
| `summary` | Yes | One paragraph: what the workload does, who uses it and how it is built. |
| `decisionRequested` | Yes | The decision the board is asked to make, in one or two sentences. |
| `requestedOutcome` | Yes | `approve`, `approve-with-conditions`, `guidance` or `defer`. |
| `preparedBy`, `preparedAt`, `environment`, `scope`, `region` | No | Shown in the brief header. `scope` is the subscription and resource group in words, such as `contoso-prod / rg-orders-prod`. |
| `conditions` | No | Proposed conditions of approval, one sentence each. |
| `requirements` | No | `topic`, `requirement` and optional `source` from requirements.md. Use measurable values. |
| `architecture` | Yes | `description` paragraph and `components`, each with `name`, `purpose`, `provisioning` (`new`, `reused` or `changed`) and an optional `reference` such as an existing resource name. |
| `decisions` | No | `id`, `topic`, `decision`, `status` (`confirmed`, `assumed`, `from-evidence`, `open` or `superseded`), optional `rationale` and `alternatives`. Superseded decisions are counted but not shown. |
| `policy` | No | `constraint`, `source`, optional `effect`, `status` (`satisfied by design`, `conflict`, `exception needed` or `unknown`) and optional `notes`, from policy-review.md. |
| `risks` | No | `id`, `risk`, `impact` (`high`, `medium` or `low`), optional `likelihood`, `mitigation` and optional `owner`. |
| `cost` | No | `currency` (three-letter code), `basis` (where the figures come from and what they exclude), optional `monthlyBudget` and `items`, each with `item`, `monthly` and optional `notes`. Use one currency. |
| `openQuestions` | No | `question`, optional `owner` and `blocking` (true when the board should not approve until it is answered). |
| `sources` | No | Paths of the files the proposal was built from. |
| `limitations` | No | Evidence that was missing, unreadable or synthetic. |

The brief lists these as items for the board to resolve:

- Every decision with status `open`.
- Every policy constraint that is not `satisfied by design`.
- Every open question with `blocking` set to true.
- A cost estimate above `monthlyBudget`.

When `requestedOutcome` is `approve` and unresolved items remain, the brief tells the board that approval with conditions or a deferral may fit better.

Write every value as plain text. Do not put HTML, Markdown, emoji or bracketed labels such as [HIGH] in the fields. The brief escapes all values, so markup would appear as literal characters.
