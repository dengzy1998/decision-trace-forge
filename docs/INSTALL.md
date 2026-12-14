# Decision Trace — owner install & submission runbook

Codegeist 2026 · Software Teams · Deadline **Dec 22, 2026, 12:00 PT**
(Dec 23, 04:00 CST). Submission needs an **installation link** and a public
**YouTube demo < 5 min**. Steps marked **[verified]** were checked against
developer.atlassian.com / official rules on 2026-12-15; **[unverified]** steps
need confirmation on your site/CLI version. Mainland China is **not** on the
official excluded list. [verified]

Everything below is free; no card, no KYC.

## 1. Free Atlassian developer site [verified]

1. Sign up for a free Atlassian Cloud developer site (Jira + Confluence,
   5 users each): https://developer.atlassian.com/cloud/ — site creation via
   http://go.atlassian.com/cloud-dev . You must be a site admin of the site
   you install into.
2. Make sure the site has both **Jira** and **Confluence**, at least one Jira
   project with an issue, and at least one Confluence space you can create
   pages in.
3. Rovo note [unverified]: Rovo features may require a plan/trial that
   includes Rovo on the site; if the agent doesn't appear after install,
   check the site's Rovo availability before debugging the app.

## 2. Forge CLI + login [verified]

Prerequisites: Node 22.x ≥ 22.23.4 or 24.x ≥ 24.22.1.

```bash
npm install -g @forge/cli@latest
forge login
```

`forge login` asks for your Atlassian account email and an API token. Create a
**scoped** token at https://id.atlassian.com/manage-profile/security/api-tokens
→ *Create API token with scopes* → app: **Forge**. (CLI 16 removed the
`--token` flag; use the prompt, `--read-token`, or
`FORGE_EMAIL` + `FORGE_API_TOKEN` environment variables.)

## 3. Register the app (fills the placeholder app ID) [verified]

From the app directory (`app/`, containing `manifest.yml`):

```bash
npm install
forge register
```

`forge register` is for existing code without an app ID: it prompts for a
Developer Space and app name and writes the real `app.id` into
`manifest.yml`, replacing the `00000000-…` placeholder. Run it **once**.
(Do not use `forge create` — that scaffolds a new app.)

## 4. Lint, deploy, install [verified]

```bash
forge lint            # add --fix to auto-add any scopes it detects
npm test              # offline tests, should be 53/53
forge deploy -e production
forge install -e production --site <your-site>.atlassian.net --product jira
forge install -e production --site <your-site>.atlassian.net --product confluence
```

- Compatibility is Jira `required: true` / Confluence `required: false`
  (exactly one required product is allowed), so **install into Jira first**,
  then connect Confluence. [verified]
- Approve the requested scopes at install: `storage:app`, `read:jira-work`,
  `read:space:confluence`, `read:page:confluence`, `write:page:confluence`.
- After later scope/manifest permission changes, re-run deploy and
  `forge install --upgrade` for each product. [verified]
- For a faster dev loop you can also `forge deploy` (development environment)
  + `forge install` + `forge tunnel`, but the sharing link in step 5 requires
  a **production** deploy. [verified]

## 5. Installation link for judges [verified]

1. `forge deploy -e production` (done above).
2. Developer Console: https://developer.atlassian.com/apps → select
   **Decision Trace**.
3. **Distribution** (left menu) → **Distribution controls** → **Edit**.
4. Select **Sharing** (anyone with the link — *not* "Sharing within
   organization"), fill in the app details, **Save**.
5. Select which Atlassian apps users install onto (Jira, then Confluence),
   and copy the **installation link**. Installers must be site admins.
6. Test the link yourself in a private window / second site if possible:
   judges must be able to install from it.

## 6. Live smoke-test checklist

Do all of these on your site before recording; note any failure verbatim.

Panel (Jira):
- [ ] Open an issue → **Decision Trace** panel loads with issue context.
- [ ] Space dropdown lists your Confluence spaces.
- [ ] Create a decision page (title, context, two options, decision,
      consequences; excerpt off, then a second page with excerpt on).
- [ ] Page opens in Confluence with the managed Jira context table + four
      sections; copy-preview notice was shown before creating.
- [ ] Edit the Decision paragraph in Confluence and save. Change the Jira
      issue status. Back in the panel: *Jira changed* indicator shows; click
      **Sync Jira context** → status table updates, your edited decision text
      is untouched.
- [ ] Sync again immediately → "Already up to date", no new page version.
- [ ] Delete the managed table on a throwaway page → Sync stops with the
      "managed section" error and does not modify the page. [unverified
      until tried live]

Macro (Confluence):
- [ ] Insert **Decision Trace status** macro, set issue key in config →
      live status + Refresh works; change Jira status, Refresh reflects it.
- [ ] Invalid issue key shows guidance, not a crash.

Rovo agent:
- [ ] Find the **Decision Trace** agent in Rovo chat; ask for an issue's
      context; ask it to list linked pages; ask it to sync a page.
- [ ] Ask it to create a decision page — confirm it asks for/confirms the
      decision text and space instead of inventing a decision.

MCP:
- [ ] In Rovo Studio, add the Decision Trace tools to a custom agent and run
      one read tool (`get-issue-context`) and, if safe, one write tool.
- [ ] (Optional, external clients) Atlassian Administration → Apps → Sites →
      your site → Connected apps → Decision Trace → enable tools; endpoint is
      `https://mcp.atlassian.com/forge/<appId-uuid>` (UUID from `app.id`
      after `ari:cloud:ecosystem::app/`). [verified endpoint shape; admin UI
      path unverified on your site]
- [ ] If `forge lint`/deploy rejects the same action keys appearing in both
      `rovo:agent.actions` and `rovo:mcp.tools` [unverified — no doc
      prohibition found], fallback: duplicate the four `action` modules with
      `-mcp` suffixed keys pointing at the same functions, and list those in
      `rovo:mcp.tools`.

Known live risks to watch: UI Kit component prop differences in
`@forge/react` 12 (panel/macro were written against documented components but
not rendered live), Confluence editor round-trip stripping the managed-table
marker attributes (sync has a heading fallback and fails safe), create-page
response possibly lacking `_links.webui` (code falls back to fetching the
page), and `app.rovo` metadata acceptance by your CLI version (required from
2027-01-05; included now — if lint rejects it, comment it out and re-add
before that date).

## 7. Demo video (< 5 min, public YouTube)

Suggested 2:45 storyline — one issue, one decision, one status change:

1. 0:00 Problem: "The issue shows what shipped. The decision page should
   explain why."
2. Open the panel on a dependency-upgrade issue; pick a space; enter two
   options and the decision; show the copy-preview notice.
3. Create → show managed context table + four sections in Confluence.
4. Edit the decision paragraph. Move the Jira issue to Done. Sync from the
   panel → only the context table changes; edited decision survives. This is
   the deciding moment — linger on it.
5. Show the Confluence macro refreshing live status.
6. Show the Rovo agent answering context / listing pages / syncing, then one
   MCP tool call (Rovo Studio or external client).
7. Close: "Keep the decision. Refresh the context."

Upload as **public** on YouTube, English narration or captions, under
5 minutes. Put the link in the Devpost submission.

## 8. Devpost submission

- Category: **Software Teams**. Opt into bonuses: **Best Rovo Agent** and
  **Best app with Atlassian MCP** (claim only what the smoke test proved).
- Provide: installation link (step 5), public YouTube demo (step 7), English
  description (README has copy you can adapt), public repo link once the
  coordinator publishes it.
- Submit before **Dec 22, 2026, 12:00 PT** — aim a day early; installation
  links and video processing are the usual last-minute failures.
