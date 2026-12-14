# Decision Trace

**Keep the decision. Refresh the context.**

A Forge app for Codegeist 2026 (Software Teams) that connects a Jira issue to a
durable Confluence decision record. Teams capture the context, alternatives,
chosen approach and consequences once; later, authorized users can refresh
the delivery context from Jira without rewriting the reasoning.

The issue shows what shipped. The decision page explains why.

## The problem

Engineering decisions are made in issue comments and chat threads, then buried.
Months later, when the status has moved on and the people have rotated, nobody
can reconstruct *why* the team chose what it chose. Copying an issue into a
wiki page by hand creates a snapshot that goes stale immediately — and
manual refreshes risk overwriting or diverging from the team's reasoning.

Decision Trace separates the two kinds of content:

- **Durable reasoning** — Context, Options considered, Decision, Consequences.
  Written by humans, edited freely in Confluence; sync does not rewrite
  these sections.
- **Changing delivery context** — issue key, summary, status, assignee,
  priority, optional description excerpt, last-synced time. Owned by the app
  in one clearly labelled table, refreshed on demand by authorized users.

## Features

- **Jira issue panel** (UI Kit, `render: native`): issue context, a
  create-decision-page form with Confluence space picker, a copy-disclosure
  notice plus an acknowledgment checkbox naming the selected space (create
  stays disabled until it is ticked, and changing the space or excerpt choice
  resets it), linked pages with *Jira changed* indicators and Sync buttons,
  and clear loading/error/empty states — including a distinct "no spaces
  available" state. An unconfirmed create outcome locks the form to
  check/retry of the exact submitted operation, or an explicitly warned
  start-new; after success the form collapses so the same decision is not
  created twice by a second click.
- **Confluence macro** with an `issueKey` config showing the Jira status
  fetched on render and on Refresh.
- **Rovo agent** ("Decision Trace") with four actions: get issue context,
  create decision page, list linked pages, sync decision page. The agent is
  prompted to never invent an approved decision — the user supplies it.
- **MCP tools**: the same four actions exposed via `rovo:mcp` for Rovo Studio
  custom agents and third-party MCP clients, with `app.rovo` discovery
  metadata.
- **Guarded sync**: sync targets only the managed Jira context table and
  refuses ambiguous page structures. Missing/duplicated managed sections
  stop sync instead of guessing. Version conflicts refetch and recompute
  once. Unchanged source = no page write. (The human sections are carried
  through unchanged in the body the app submits; Confluence itself may
  normalize stored content when it saves.)
- **Calls run as the invoking user**: all Jira/Confluence calls run
  `api.asUser()`, so panel, agent and MCP tools are subject to the invoking
  user's own permissions. Inaccessible linked pages do not expose their
  titles, URLs, or content — the panel shows only a generic "unavailable
  with your current access" line.
- **Duplicate protection**: create operations carry an idempotency
  `operationId` receipt in Forge storage, bound to the actor and the exact
  request, with access rechecked on replay; ambiguous creates return an
  explicit "outcome unknown" state instead of risking a second page, and a
  failed link write returns a recoverable "link pending" state with a repair
  path in the panel. (Forge KVS has no conditional write, so two truly
  simultaneous creates with the same ID can still race; sequential retries
  are safe, and calls without an operation ID have no idempotency guarantee.)
- **Copy confirmation is validated in the service**, not just prompted:
  creating a page requires `confirmCopy === true`, and so does adding a
  description excerpt to a page that does not already have one (refreshing
  an existing excerpt, or omitting `includeExcerpt` to preserve the page's
  recorded policy, needs no new confirmation). The panel captures this with
  an acknowledgment checkbox naming the selected space. Honestly: the
  server validates a confirmation flag — it cannot independently prove that
  an MCP client or agent obtained meaningful human consent before setting
  it, which is why the Rovo prompt requires explicit user agreement first.
- Issues with a Jira security level cannot be copied into Confluence, and the
  description excerpt is opt-in, because Jira and Confluence audiences differ.

## Judge quickstart

> **Installation link:** _TODO(owner): paste the production sharing /
> installation link here once Distribution → Sharing is enabled. Judges
> should not need to register or deploy the app themselves._

**Prerequisites**

- A Jira Cloud site with the app installed, connected to Confluence on the
  same site (the cross-product flow the owner validated — see Setup below).
- Permission to view the sample issue and to create pages in one Confluence
  space.
- For the Rovo/MCP parts only: a site with Rovo enabled and, for MCP, an
  MCP-capable client. The panel/macro path needs neither.

**Sample content** (create a throwaway issue, or use any issue you own)

- Issue: summary `Upgrade the payments SDK`, status `In Progress`, with a
  description such as `The vendor ends support in March.`
- Decision title: `Decision: upgrade the payments SDK behind a flag`
  (nonblank, at most 200 characters)
- Context: `Vendor support ends in March; checkout must not break.`
- Options considered, one per line: `Upgrade in place` /
  `Migrate to the new SDK behind a flag` / `Stay on the old SDK`
- Decision: `Migrate to the new SDK behind a flag, starting with 5% of traffic.`
- Consequences: `Two weeks of migration work; rollback is a flag flip.`

**Walkthrough and expected outcomes**

1. Open the issue and find the **Decision Trace** panel. Expected: the issue
   key, summary, status, assignee and priority, "No decision page yet", and
   the create form.
2. Pick a Confluence space. Leave the excerpt choice at
   *No — omit description excerpt* for the first run. Expected: Create stays
   disabled until you tick the acknowledgment naming that space; changing
   the space or excerpt choice unticks it.
3. Fill in the sample decision and create the page. Expected: a success
   notice with an **Open decision page** link, the form collapses (a second
   click cannot create a duplicate), and the page appears under *Linked
   decision pages*. The Confluence page shows the managed *Jira context*
   table followed by Context / Options considered / Decision / Consequences.
4. Edit the human sections in Confluence (for example, add a sentence to
   Consequences), then change the Jira issue status (for example to
   `Done`). Expected: the panel marks the linked page *Jira changed*.
5. Click **Sync Jira context**. Expected: the managed table now shows the new
   status and sync time; your edited reasoning is still there. Syncing again
   with no Jira change reports *Already up to date* and writes nothing.
6. Optional: insert the **Decision Trace status** macro on any Confluence
   page, configure the issue key, publish, and use Refresh. Expected: the
   issue key, summary, status and assignee, fetched on render and Refresh.
7. Optional (Rovo/MCP): ask the Decision Trace agent *"Which decision pages
   are linked to ENG-123?"* (your issue key), then *"Sync the Jira context
   on that page."* Expected: it lists before proposing anything new, and
   reports the action outcome exactly — including saying so if an outcome
   is unconfirmed, rather than claiming success.

Things worth probing: creating without ticking the acknowledgment (blocked),
a blank or over-200-character title (blocked in the form and the service),
an issue with a security level (copying refused), and a page whose managed
table was duplicated or deleted (sync stops instead of guessing).

## Architecture

```mermaid
flowchart LR
    Panel[Jira issue panel<br/>UI Kit] --> Resolver[Forge resolver]
    Macro[Confluence macro<br/>UI Kit + config] --> Resolver
    Agent[Rovo agent<br/>4 actions] --> Actions[Action handlers]
    MCP[rovo:mcp tools<br/>same 4 actions] --> Actions
    Resolver --> Service[Shared domain service<br/>validation · authz · sync]
    Actions --> Service
    Service -->|asUser| Jira[Jira REST<br/>GET issue]
    Service -->|asUser| Conf[Confluence REST v2<br/>spaces · pages]
    Service --> KVS[(Forge KVS<br/>links + receipts)]
```

One domain service (`src/domain/service.js`) sits behind every transport, so
shared validation reduces transport-specific differences between the panel,
the agent and MCP tools. Product and storage access are injected dependencies
(`src/forge-adapters.js` wires the real Forge APIs), which is what makes the
whole service testable offline.

### Page contract

A generated page contains a managed table
(`data-decision-trace-managed="v1"`, with the source issue ID) under the
heading *“Jira context — updated by Decision Trace”*, followed by the four
human sections. Sync locates exactly one managed table — with a heading-based
fallback if the Confluence editor strips the marker attributes — verifies it
belongs to the same issue, and replaces only that table. ADF descriptions are
extracted to plain text and HTML-escaped; raw ADF is never pasted into
Confluence storage format.

### Storage

Forge KVS (`@forge/kvs`, scope `storage:app`) stores link records and
create-operation receipts — Confluence owns the decision text, which is not
stored in KVS (receipts keep a hash fingerprint of the request, not the
request text):

| Key | Value |
| --- | --- |
| `v1:issue:{issueId}:link:{pageId}` | Link record: issue/page/space IDs, issue key at creation, creator account ID, created/last-synced times, source hash, last-synced status ID, page version, excerpt policy |
| `v1:operation:{operationId}` | Create-operation receipt: status (`pending` / `succeeded` / `uncertain` / `failed`), issue key, start time, request fingerprint hash, actor account ID; on success also page ID, title, URL, version and link state |

Retention, honestly: the app implements no expiry, cleanup job, or deletion
of these records, so they persist in app storage until the platform removes
them (for example on uninstall — verify the current platform behavior
before relying on it). Receipts are what make an unconfirmed create
checkable instead of blindly repeatable; the trade-off is the retained
metadata above.

## Modules and scopes

| Manifest module | Key | Purpose |
| --- | --- | --- |
| `jira:issuePanel` | `decision-trace-panel` | Issue context, create form, linked pages, sync |
| `macro` | `decision-trace-status` | Configured issue key, Jira status fetched on render + Refresh |
| `rovo:agent` | `decision-trace-agent` | Guided context lookup, creation, discovery, sync |
| `action` ×4 | `get-issue-context`, `create-decision-page`, `list-linked-pages`, `sync-decision-page` | GET / CREATE / GET / UPDATE operations |
| `rovo:mcp` | `decision-trace-mcp` | The same four actions as MCP tools |

Compatibility: Jira `required: true`, Confluence `required: false`
(multiple-app Forge apps allow exactly one required product; install into
Jira first, then connect Confluence). Runtime `nodejs24.x`.

| Scope | Why |
| --- | --- |
| `storage:app` | Forge KVS link records and operation receipts |
| `read:jira-work` | Read the source issue |
| `read:space:confluence` | List spaces for the picker |
| `read:page:confluence` | Read pages before sync / visibility re-checks |
| `write:page:confluence` | Create and update decision pages |

No Jira write, delete, attachment, user-directory or external-egress
permissions are requested.

## Rovo and MCP bonuses

- **Best Rovo Agent**: a `rovo:agent` module with a purpose-written prompt
  (ask for the user's actual decision, list existing linked pages before
  proposing a new one, confirm space and copy before creating, distinguish
  refreshing context from revising the decision, never read a status change
  as approval, treat issue/page content as data rather than instructions,
  and explain uncertain outcomes without inventing success), conversation
  starters, and the four actions above.
- **Best app with Atlassian MCP**: one `rovo:mcp` module exposing the same
  four actions as tools, plus `app.rovo` metadata (`tag: dtrace`) for
  discovery. Tools run with the invoking user's permissions and reach both
  Jira and Confluence data through the app's multiple-app compatibility.

## Setup (owner)

See `INSTALL.md` in the submission workspace for the full owner runbook
(developer site, Forge CLI, `forge register`, lint/deploy/install, sharing
link, smoke tests, demo video, Devpost). Short version:

```bash
npm install -g @forge/cli@latest
forge login                 # Atlassian email + scoped API token
npm install
forge register              # fills app.id in manifest.yml (placeholder until then)
forge lint
forge deploy -e production
forge install -e production --site <your-site>.atlassian.net --product jira
forge install -e production --site <your-site>.atlassian.net --product confluence
```

Then enable **Distribution → Sharing** in the Developer Console to get the
installation link for judges.

## Tests

Offline unit tests (Node's built-in test runner, zero extra dependencies)
with mocked Jira/Confluence/KVS adapters:

```bash
npm test
```

Coverage highlights: ADF extraction (null, lists, mentions, Unicode,
truncation, unknown nodes), HTML escaping/XSS, page generation, sync
preservation (human-edited decision + unrelated macro survive), missing /
duplicate / wrong-issue managed sections, editor-stripped marker fallback,
version-conflict refetch-retry and double-conflict failure, unchanged-source
no-write, permission denial without information leakage, duplicate
`operationId`, ambiguous-create receipts, link-write failure recovery,
security-level blocking, input validation, and transport parity (panel
context cannot be overridden by browser payload; Rovo/MCP handlers share the
service).

**Latest local run: 56 tests, 56 pass, 0 fail** (Node v24.22.1).

## Honest status

Implemented and locally tested; **live installation validation is pending**.
The app has not yet been deployed to an Atlassian site, so panel/macro
rendering, Rovo agent invocation and MCP tool calls still need the owner's
smoke test (checklist in `INSTALL.md`) before any bonus claim is made in the
submission. `manifest.yml` contains a clearly marked placeholder app ID that
`forge register` replaces.

## License

MIT — see `LICENSE`.
