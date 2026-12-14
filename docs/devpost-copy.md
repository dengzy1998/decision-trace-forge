# Devpost copy — Decision Trace (paste-ready)

## Project name
Decision Trace

## Tagline
Keep the decision. Refresh the context.

## Category
Software Teams

## Bonus prizes entered
- **Best Rovo Agent** — Decision Trace includes a Rovo agent (`rovo:agent`) with four actions — `get-issue-context`, `create-decision-page`, `list-linked-pages`, and `sync-decision-page` — that run the same permission-checked decision service as the Jira panel. The agent can look up an issue, create a decision page, list linked pages, and sync Jira context without overwriting human decision text. [OWNER: after the live install test, replace this sentence with the confirmed result, e.g. "Verified live on our Atlassian dev site on <date>: the agent completed all four actions against a real Jira issue and Confluence space."]
- **Best MCP app** — The same four operations are implemented as MCP tools sharing the identical validation and authorization service as the panel and Rovo actions, so tool callers get the same permission checks and sync-preservation behavior. [OWNER: after a successful authenticated MCP tool call on the installed app, replace this sentence with the confirmed result and the client used. If the live MCP call does not succeed before the deadline, remove this bonus claim rather than submitting it unproven.]

> Honesty note for the owner (delete before submitting): as of this draft, the Rovo and MCP modules are implemented and locally tested with mocked Forge responses; live invocation is to be confirmed after installation on an Atlassian site. The demo video is a labeled local simulation. Update the two bracketed sentences above — and the "What's next" section — once the live smoke test passes, and re-record a real demo if time allows.

## Inspiration
Every engineering team has lived this: an issue ships, and six months later nobody can reconstruct *why* it was done that way. The reasoning is scattered across chat threads, closed pull requests, and the memory of whoever happened to be in the room. Jira shows what shipped; Confluence is where the "why" should live — but decision pages go stale the moment the issue moves, and refreshing them by hand usually means overwriting the very reasoning you wanted to keep.

Decision Trace is built on one separation: **durable reasoning** (context, options, decision, consequences — owned by humans) versus **changing delivery context** (status, assignee, priority — owned by Jira). Keep the decision. Refresh the context.

## What it does

> Status disclosure: the demo video is a local simulation using mocked Jira, Confluence, and Forge responses (labeled on screen throughout). The app is implemented and tested locally; installation and end-to-end behavior on an Atlassian site are being verified before submission. [OWNER: update/remove this disclosure after the live smoke test and re-record.]
- **Jira issue panel** — From any issue, capture a decision where the work happens: pick a Confluence space, write the context, options considered, the chosen decision, and its consequences. Before creating, you preview exactly which Jira details will be copied into the selected space — because Jira and Confluence audiences can differ, the copy is explicit, never silent. The description excerpt is opt-in.
- **Confluence decision page** — The created page has a clearly labeled managed section, "Jira context — updated by Decision Trace" (issue link, summary, status, assignee, priority, sync time), above four human-owned sections: Context, Options considered, Decision, and Consequences.
- **Sync that preserves reasoning** — When the issue moves (say, In Progress → Done), one Sync click refreshes only the managed Jira context. A teammate's hand-edited decision paragraph survives word for word. If the page changed underneath the sync, or the managed section was altered, sync stops safely and explains why instead of overwriting anyone's work.
- **Confluence macro** — Embed the live status of a Jira issue in any Confluence page; it fetches fresh on render, so launch notes and rollout pages never show a stale copy.
- **Rovo agent + MCP tools** — The same four operations (get issue context, create decision page, list linked pages, sync) are exposed to a Rovo agent and as MCP tools, all calling one shared, permission-checked service — so an agent asking "what did we decide on PAY-128, and is it done?" gets the same authorization and preservation guarantees as the panel. [OWNER: confirm live invocation after install; see bonus notes above.]

## How we built it
Decision Trace is an Atlassian Forge app with one domain service behind every interface:

- `jira:issuePanel` (UI Kit, native render) for the create/link/sync flow; the source issue is derived from trusted panel context, never from a browser-supplied key.
- A Confluence `macro` with a configured issue key that performs its own permission-checked Jira read.
- A `rovo:agent` with four `action` modules, and the same operations exposed as MCP tools — thin transport adapters over the shared service, so validation and authorization cannot drift between interfaces.
- Forge KVS stores only relationships and sync metadata (issue ↔ page links, last-sync hash/status, operation receipts); Confluence owns the decision text. We deliberately do not keep a second editable copy.
- Pages are generated in Confluence storage format from escaped plain text (Jira ADF is extracted to text, never pasted raw). Sync parses the page, updates only the managed context fields, and submits the next page version; on a version conflict it refetches and recomputes once against the latest body — never retrying a stale whole-page payload.
- Scoped permissions: Jira read, Confluence page read/write, space read, and app storage — no Jira write, no delete, no external egress — with permission checks enforced in the shared service on every interface. User-authorized requests throughout; inaccessible issues/pages return generic errors that don't leak titles or details.
- Local tests (Vitest, mocked Forge APIs) cover the behavior that matters: human-edited decision text surviving sync, missing/duplicate managed sections failing safely, version-conflict recovery, permission denial without disclosure, duplicate-create recovery, and transport parity across panel, agent, and MCP adapters.

## Challenges we ran into
- **Preservation vs. freshness.** The whole product hinges on updating part of a page a human also edits. That forced a strict page contract — one managed section, located by structure and source identity — and a hard rule: if the managed section is missing or ambiguous, stop and explain rather than guess.
- **Cross-product trust boundaries.** Jira and Confluence audiences differ, so copying issue details into a space is a disclosure decision. We made the copy preview explicit, the description excerpt opt-in, and permission checks run on every transport, every time. A stored link is never treated as permission to disclose a page.
- **Exactly-once illusions.** Page creation plus a storage write isn't transactional. Operation receipts and explicit "created but link not saved" / "outcome unknown" recovery states keep retries honest instead of silently duplicating pages.
- **No live site during the build.** We built and tested against mocked Jira, Confluence, and Forge responses, and labeled the demo as a local simulation throughout. Live installation validation — consent, space selection, editor round-trips, real Rovo/MCP invocation — is the immediate next step before submission. [OWNER: update after the live test.]

## Accomplishments that we're proud of
- The deciding moment is covered by mocked tests: sync preserves human-authored decision sections exactly while the context above refreshes, and conflict handling stops safely. Live Confluence editing and version behavior are validated in the install smoke test. That single behavior is the product.
- One permission-checked service behind the panel, the Rovo agent, and the MCP tools — agent access didn't become a side door around authorization.
- Safe failure as a feature: version conflicts, altered managed sections, and inaccessible pages all stop with a clear explanation and zero overwritten content.
- An honest demo: every frame is labeled "Local simulation — mocked Jira, Confluence, and Forge responses," with a simulated tool trace instead of a fake chat window presented as proof.

## What we learned
- Separating "what the team decided" from "where delivery stands" is a data-modeling decision before it's a UI decision; once the page contract was right, the panel, macro, agent, and tools all became thin views over it.
- Agent and MCP interfaces are only as trustworthy as the service behind them — sharing authorization and sync logic mattered more than adding more tools.
- Designing the failure states (conflict, uncertain creation, inaccessible page) early made the happy path simpler, not harder.

## What's next
- Install on an Atlassian dev site, run the full live smoke test (both products, consent, create → edit → sync, macro render, real Rovo and MCP invocation), and re-record the demo against the real thing. [OWNER: mark done / describe results after the test.]
- Automatic status refresh via Jira issue events, so sync doesn't need a click — with the same preservation guarantees.
- Decision templates per team (architecture, rollout, dependency upgrade), and a "stale decision" view listing pages whose Jira context has drifted.
- Marketplace publication once live validation and listing requirements are confirmed.

## Built with
Atlassian Forge, Forge UI Kit, Rovo agent (`rovo:agent` + actions), MCP tools, Jira REST API, Confluence REST API (v2 pages/spaces), Forge KVS (`@forge/kvs`), TypeScript, Vitest

## Try it out / installation
- Installation link: [OWNER: paste the Forge installation link for judges here after `forge deploy` + install on the dev site]
- Demo video: [OWNER: paste the public YouTube link here — ≤3 minutes]

### Judge test instructions
1. Install the app from the installation link into a Jira + Confluence site where you can create issues and pages.
2. Create (or open) a Jira issue, e.g. "Upgrade payment SDK to v4", and open the **Decision Trace** panel on the issue.
3. Choose a Confluence space, fill in Context / Options considered / Decision / Consequences, review the copy preview, and create the decision page.
4. Open the page in Confluence and edit the Decision paragraph in your own words.
5. Move the Jira issue to a new status (e.g. Done), return to the panel, and click **Sync**. Confirm the Jira context section updated and your edited decision text is unchanged.
6. Insert the **Decision Trace status** macro into any Confluence page, configure it with the issue key, and refresh to see the live status.
7. Ask the Decision Trace Rovo agent what was decided on the issue, or call the MCP tools (`get-issue-context`, `list-linked-pages`, `sync-decision-page`) from your MCP client. [OWNER: keep step 7 only for the interfaces verified live.]
