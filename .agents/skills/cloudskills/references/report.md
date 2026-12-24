# Report command

`/cloudskills report [review | board] [source]` produces a standalone report from evidence that CloudSkills has already recorded.

| Kind | Source | Output |
|---|---|---|
| `review` | An assessment folder, a subscription UUID or a snapshot file | `report.html` and `report.json`: inventory configuration findings, evidence, resource types not checked and limitations |
| `board` | A workload description or a design run folder | `board/board-brief.html` and `board/board-proposal.json` for the Architecture Board |

An explicit kind wins. Without one, use `review` when only an assessment exists and `board` when only a design run exists. When both or neither exist, ask which report the user wants in one question.

## Review report

1. Use the same input as the assessment: `subscriptions: ["<UUID>"]` for a live target, or the snapshot file's content as `snapshot`. Never pass a paginated review response as `report`. It is not a complete report object.
2. Call `generate_html_report` and `generate_json_report` with that same input.
3. Save both files in the assessment folder. If that folder already has a `report.html`, create a new timestamped folder instead.
4. Tell the user the file path, how many settings need fixing, how many could not be confirmed, and any settings listed as not reviewed. Say that the HTML covers inventory configuration checks only. RBAC, PIM, policy states and cost stay in `assessment.md`. The percentage of settings that are fine is not a compliance score.

Without an assessment, run the review for the target the user names. Offer `/cloudskills assess` for the wider evidence.

## Board brief

For a new team, start directly from its description, even without a subscription. Use the architecture-board intake workflow, request guidance by default, and record unknowns as review questions. Save both artifacts and give the team the path to the HTML file for presentation or printing to PDF.

Follow the architecture-board workflow. It builds a proposal from `requirements.md`, `decisions.md`, `policy-review.md` and any cloud-build files, keeps every recorded status, and calls `generate_board_brief`. Ask only for the decision requested of the board and the requested outcome when the record does not state them. If the architecture-board skill is not installed, build the proposal in the format that `generate_board_brief` describes and call the tool directly.

## Writing style

The generated HTML opens with the result in plain sentences, followed by headline numbers and charts. Each problem then says what is wrong, why it matters and what to do, with the setting as proof. It states status, severity and outcome in words, and its footer links to the CloudSkills repository as the source. Match it in chat and in any Markdown you write about the report: the result in a sentence or two, then one item per problem, with no preamble or recap. Do not add tag-style labels such as badges, pills, chips, colored labels, hashtags, bracketed markers such as [HIGH] or emoji status icons.

Reports are local files. Sharing them is the user's decision, and this command does not send them anywhere.

The CLI equivalents, without an AI client, are `npm run audit -- --input <snapshot.json> --output <folder>` for a review report and `npm run board-report -- --input <proposal.json> --output <folder>` for a board brief.
