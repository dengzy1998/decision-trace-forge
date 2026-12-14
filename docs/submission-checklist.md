# Submission checklist — Decision Trace (Codegeist 2026)

**Deadline: Dec 22, 2026, 12:00 PT** (Dec 23, 04:00 Asia/Shanghai). Submit early — leave at least a few hours of buffer for Devpost/YouTube processing. Do the steps in order; steps 1–4 unblock everything else.

## 1. Atlassian dev site (owner, ~15 min)
- [ ] Create/confirm an Atlassian developer site with both Jira and Confluence (free dev site from the Atlassian developer console).
- [ ] Create a Jira project (e.g. PAY) and a Confluence space (e.g. Payments Engineering) for testing.
- [ ] Create the fixture issue: "Upgrade payment SDK to v4" (any key; PAY-128 in the demo is illustrative).

## 2. Forge deploy + install
- [ ] In `../app/`: install dependencies, run the test suite, and `forge lint` — fix any manifest/scope complaints before deploying (especially the `rovo:mcp` fragment; if its contract isn't accepted, keep the core app valid without it and drop the MCP bonus claim).
- [ ] `forge deploy` (development environment first).
- [ ] `forge install` into the dev site for **both** Jira and Confluence; accept the consent/scopes prompt.
- [ ] Confirm the panel appears on an issue and the macro is insertable in Confluence.

## 3. Live smoke test (the gate for every claim)
Run each step on the real site and note pass/fail + date:
- [ ] Panel loads issue context; space dropdown lists real spaces.
- [ ] Create a decision page from the issue (copy preview shown first).
- [ ] Edit the Decision paragraph in Confluence (editor save round-trip).
- [ ] Move the issue In Progress → Done; Sync from the panel; confirm context updated and your edited decision text is byte-for-byte unchanged.
- [ ] Insert the status macro on a page, configure the issue key, refresh — shows Done.
- [ ] Failure check: edit the page during/just before a sync, or remove the managed section — sync stops with a clear message, nothing overwritten.
- [ ] **Rovo**: invoke the Decision Trace agent live; run get-context, list-linked-pages, sync (and create if safe). Record the result.
- [ ] **MCP**: make one authenticated MCP tool call from a real client. Record the client + result. If this fails and can't be fixed before the deadline, remove the Best MCP app claim from the Devpost copy (keep the honest implementation description).
- [ ] Update `devpost-copy.md`: replace both bracketed bonus sentences with confirmed results + date, remove the status-disclosure blockquote and owner notes, update "Challenges"/"What's next".

## 4. Installation link for judges
- [ ] Generate the app installation/distribution link from the Forge developer console (share/install link for the deployed environment judges should use — production environment if required by the rules; check the Codegeist rules for which environment/link type is expected).
- [ ] Test the link in a private/incognito window or a second site if possible.
- [ ] Paste it into `devpost-copy.md` (replace the placeholder) and into the Devpost form.

## 5. Demo video
- [ ] Preferred: re-record the same storyline against the live site (≤3 min): problem → panel create → page → human edit + status change + sync preserves decision → macro → real Rovo/MCP invocation → failure state → close. Keep it under 3:00; judges may stop watching at 3:00.
- [ ] Fallback if live recording isn't possible: use `demo.mp4` in this folder (2:45, labeled local simulation on every frame). Do not remove the simulation label.
- [ ] Upload to YouTube as **public** (not unlisted/private unless the rules explicitly allow unlisted), title e.g. "Decision Trace — Keep the decision. Refresh the context. (Codegeist 2026)".
- [ ] Paste the YouTube link into `devpost-copy.md` and the Devpost form; verify it plays logged-out.

## 6. Devpost submission form (map from devpost-copy.md)
- [ ] Project name: **Decision Trace**
- [ ] Tagline: **Keep the decision. Refresh the context.**
- [ ] Category: **Software Teams**
- [ ] Bonus prizes: **Best Rovo Agent** (+ **Best MCP app** only if step 3 MCP call succeeded live)
- [ ] Description: paste Inspiration / What it does / How we built it / Challenges / Accomplishments / What we learned / What's next
- [ ] Built with: paste the list from devpost-copy.md
- [ ] Try it out: installation link + judge test instructions
- [ ] Video: YouTube link from step 5
- [ ] Screenshots (optional but recommended): panel form, decision page, sync-preserved edit, macro — from the live site if available; never present simulation frames as live screenshots without the label.
- [ ] Final read-through: no bracketed [OWNER: …] notes left, no claim that isn't backed by step 3, links all open logged-out.
- [ ] Submit before **Dec 22, 2026, 12:00 PT**; screenshot the confirmation page.

## If time runs short (priority order)
1. Live install + core smoke test (panel → create → edit → sync) — without this, nothing else is credible.
2. Installation link + Devpost form submitted with the labeled simulation video.
3. Rovo live verification (primary bonus).
4. MCP live verification (stretch bonus — drop the claim rather than submit it unproven).
5. Live re-recorded video replacing the simulation.
