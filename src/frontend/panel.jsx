import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Button,
  Checkbox,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  TextArea,
  Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const newOperationId = () =>
  `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const valueOf = (e) => (e && e.target ? e.target.value : e);
const selectValue = (v) => (v && typeof v === 'object' ? v.value : v);
const TITLE_MAX = 200;
const EXCERPT_OPTIONS = [
  { label: 'No — omit description excerpt', value: 'no' },
  { label: 'Yes — include a short excerpt', value: 'yes' },
];

function App() {
  const [model, setModel] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [refreshWarning, setRefreshWarning] = useState(null);
  const [spaceId, setSpaceId] = useState('');
  const [title, setTitle] = useState('');
  const [context, setContext] = useState('');
  const [options, setOptions] = useState('');
  const [decision, setDecision] = useState('');
  const [consequences, setConsequences] = useState('');
  const [includeExcerpt, setIncludeExcerpt] = useState('no');
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [operationId, setOperationId] = useState(newOperationId);
  // Exact payload of a create whose outcome is unconfirmed. While set, the
  // form is locked: the only create actions are checking/retrying this exact
  // snapshot or explicitly starting a new decision.
  const [pendingCreate, setPendingCreate] = useState(null);
  // Link-repair opportunity, kept outside the transient notice so a later
  // sync/create notice can never strand it.
  const [recover, setRecover] = useState(null);
  const [formOpen, setFormOpen] = useState(true);
  const hasModelRef = useRef(false);
  const inFlightRef = useRef(false);

  // Background refresh failures must not replace the panel (or hide a
  // success notice): only the initial load gets the full error view.
  const load = useCallback(async () => {
    try {
      const result = await invoke('getPanelModel');
      if (!result.ok) {
        if (hasModelRef.current) {
          setRefreshWarning('Could not refresh the panel data. What you see may be out of date.');
        } else {
          setLoadError(result.error);
        }
        return false;
      }
      hasModelRef.current = true;
      setLoadError(null);
      setRefreshWarning(null);
      setModel(result.data);
      setTitle((prev) =>
        prev || `Decision: ${result.data.issue.issueKey} ${result.data.issue.summary}`.slice(0, TITLE_MAX),
      );
      return true;
    } catch {
      if (hasModelRef.current) {
        setRefreshWarning('Could not refresh the panel data. What you see may be out of date.');
      } else {
        setLoadError({ message: 'Decision Trace could not load. Refresh the issue and try again.' });
      }
      return false;
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (loadError) {
    return (
      <Stack space="space.100">
        <SectionMessage appearance="error" title="Decision Trace unavailable">
          <Text>{loadError.message}</Text>
        </SectionMessage>
        <Button onClick={load}>Retry</Button>
      </Stack>
    );
  }
  if (!model) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" />
        <Text>Loading decision context…</Text>
      </Inline>
    );
  }

  const { issue, linked, spaces } = model;
  const spaceOptions = (spaces.spaces || []).map((s) => ({
    label: s.key ? `${s.name} (${s.key})` : s.name,
    value: s.id,
  }));
  const selectedSpace = spaceOptions.find((s) => s.value === spaceId) || null;
  const noSpaces = !spaces.error && spaceOptions.length === 0;
  const formLocked = busy || pendingCreate !== null;
  const titleTrimmed = title.trim();
  const titleError = !titleTrimmed
    ? 'A decision title is required.'
    : titleTrimmed.length > TITLE_MAX
      ? `Title is ${titleTrimmed.length} characters; the limit is ${TITLE_MAX}.`
      : null;

  const resetForm = () => {
    setSpaceId('');
    setTitle(`Decision: ${issue.issueKey} ${issue.summary}`.slice(0, TITLE_MAX));
    setContext('');
    setOptions('');
    setDecision('');
    setConsequences('');
    setIncludeExcerpt('no');
    setAcknowledged(false);
  };

  const submitCreate = async (snapshot) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const result = await invoke('createDecisionPage', snapshot);
      if (result.ok) {
        setPendingCreate(null);
        setOperationId(newOperationId());
        setNotice({
          appearance: result.data.linkState === 'pending' ? 'warning' : 'success',
          title: 'Decision page created',
          text: result.data.warning
            ? `${result.data.title} — ${result.data.warning.message}`
            : result.data.title,
          url: result.data.url,
        });
        if (result.data.linkState === 'pending') {
          // The operation that actually created this page — only ever set
          // from the create path, never borrowed by sync.
          setRecover({ pageId: result.data.pageId, operationId: snapshot.operationId });
        }
        resetForm();
        setFormOpen(false);
        await load();
      } else if (result.error.code === 'CREATE_OUTCOME_UNKNOWN') {
        setPendingCreate(snapshot);
        setNotice({
          appearance: 'warning',
          title: 'Create outcome unconfirmed',
          text: `${result.error.message} We couldn't confirm whether a page was created. `
            + 'Check/retry this exact operation, or check the Confluence space before starting a new decision — '
            + 'starting a new one may create a duplicate if the first attempt succeeded.',
        });
      } else {
        // Definite failure: no page was created, so the form unlocks and a
        // fresh operation ID lets the user edit before retrying.
        setPendingCreate(null);
        setOperationId(newOperationId());
        setNotice({ appearance: 'error', title: 'Could not create the decision page', text: result.error.message });
      }
    } catch {
      setPendingCreate(snapshot);
      setNotice({
        appearance: 'warning',
        title: 'Create outcome unconfirmed',
        text: "We couldn't confirm the outcome. Retry without changing this form so we can check the same operation, "
          + 'or check the Confluence space before starting a new decision — starting a new one may create a duplicate '
          + 'if the first attempt succeeded.',
      });
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  const create = () => {
    if (formLocked || !acknowledged || titleError) return;
    // Snapshot the exact submitted payload with its operation ID; retries
    // of an unconfirmed outcome reuse this snapshot verbatim.
    submitCreate({
      spaceId,
      decisionTitle: title,
      context,
      options,
      decision,
      consequences,
      includeExcerpt: includeExcerpt === 'yes',
      operationId,
      confirmCopy: acknowledged === true,
    });
  };

  const startNewDecision = () => {
    setPendingCreate(null);
    setOperationId(newOperationId());
    setAcknowledged(false);
    setFormOpen(true);
    setNotice({
      appearance: 'warning',
      title: 'Starting a new decision',
      text: 'The previous operation may still have created a page. Check the Confluence space and the linked '
        + 'pages above before creating another one, to avoid a duplicate.',
    });
  };

  const sync = async (pageId) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const result = await invoke('syncDecisionPage', { pageId });
      if (!result.ok) {
        setNotice({ appearance: 'error', title: 'Sync stopped', text: result.error.message });
      } else {
        setNotice({
          appearance: 'success',
          title: result.data.outcome === 'unchanged' ? 'Already up to date' : 'Jira context refreshed',
          text: result.data.outcome === 'unchanged'
            ? 'The Jira context has not changed since the last sync.'
            : `Status is now ${result.data.status}. Sync targeted only the managed Jira context table.`,
          url: result.data.url,
          // No repair fields here: sync has no create operation ID, and a
          // pending link after sync is not repaired with an unrelated one.
        });
        await load();
      }
    } catch {
      setNotice({
        appearance: 'warning',
        title: 'Sync outcome unconfirmed',
        text: "We couldn't confirm whether the refresh completed. Check the page or retry to fetch the latest state.",
      });
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  const repairLink = async () => {
    if (inFlightRef.current || !recover) return;
    const { pageId: recoverPageId, operationId: repairOperationId } = recover;
    inFlightRef.current = true;
    setBusy(true);
    try {
      const recovered = await invoke('recoverCreatedPageLink', {
        pageId: recoverPageId,
        operationId: repairOperationId,
      });
      if (recovered.ok) {
        setRecover(null);
        setNotice({ appearance: 'success', title: 'Link repaired', text: recovered.data.title, url: recovered.data.url });
        await load();
      } else {
        // `recover` stays set: the repair opportunity survives a failure.
        setNotice({
          appearance: 'error',
          title: 'Repair failed',
          text: `${recovered.error.message} You can try repairing the link again.`,
        });
      }
    } catch {
      setNotice({
        appearance: 'warning',
        title: 'Repair outcome unconfirmed',
        text: "We couldn't confirm whether the link was repaired. Try Repair link again to check.",
      });
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Heading size="small">Source issue</Heading>
        <Inline space="space.100" alignBlock="center">
          <Text>{issue.issueKey} — {issue.summary}</Text>
          <Lozenge>{issue.status}</Lozenge>
        </Inline>
        <Text>
          Assignee: {issue.assignee || 'Unassigned'} · Priority: {issue.priority || 'Not set'}
        </Text>
      </Stack>

      {refreshWarning && (
        <SectionMessage appearance="warning" title="Refresh failed">
          <Text>{refreshWarning}</Text>
        </SectionMessage>
      )}

      {notice && (
        <SectionMessage appearance={notice.appearance} title={notice.title}>
          <Text>{notice.text}</Text>
          {notice.url && <Link href={notice.url}>Open decision page</Link>}
        </SectionMessage>
      )}

      {pendingCreate && (
        <SectionMessage appearance="warning" title="Unconfirmed create operation">
          <Text>
            The form is locked to the exact submitted operation. Check/retry it, or start a new
            decision after checking the Confluence space — the first attempt may have created a page.
          </Text>
          <Button isDisabled={busy} onClick={() => submitCreate(pendingCreate)}>
            {busy ? 'Working…' : 'Check/retry this operation'}
          </Button>
          <Button isDisabled={busy} onClick={startNewDecision}>
            Start a new decision
          </Button>
        </SectionMessage>
      )}

      {recover && (
        <SectionMessage appearance="warning" title="Link repair pending">
          <Text>A created page is not linked to this issue yet. Repairing re-checks that the page belongs to this issue before linking it.</Text>
          <Button isDisabled={busy} onClick={repairLink}>
            {busy ? 'Working…' : 'Repair link'}
          </Button>
        </SectionMessage>
      )}

      <Stack space="space.100">
        <Heading size="small">Linked decision pages</Heading>
        {linked.error && (
          <SectionMessage appearance="warning" title="Linked pages unavailable">
            <Text>{linked.error.message}</Text>
          </SectionMessage>
        )}
        {!linked.error && linked.pages.length === 0 && (
          <Text>No decision page yet. Create the first one below.</Text>
        )}
        {linked.pages.map((page, index) => (
          <Stack key={page.pageId || `inaccessible-${index}`} space="space.050">
            {page.accessible ? (
              <>
                <Inline space="space.100" alignBlock="center">
                  {page.url ? <Link href={page.url}>{page.title}</Link> : <Text>{page.title}</Text>}
                  {page.sourceChanged && <Lozenge appearance="moved">Jira changed</Lozenge>}
                </Inline>
                <Text>Last synced: {page.lastSyncedAt}</Text>
                <Button isDisabled={busy} onClick={() => sync(page.pageId)}>
                  Sync Jira context
                </Button>
              </>
            ) : (
              <Text>{page.transient ? 'A linked page could not be checked due to a temporary error.' : 'A linked page is unavailable with your current access.'}</Text>
            )}
          </Stack>
        ))}
      </Stack>

      <Stack space="space.100">
        <Heading size="small">Create decision page</Heading>
        {!formOpen ? (
          <>
            <Text>The form is closed so the same decision is not created twice by accident.</Text>
            <Button
              isDisabled={busy}
              onClick={() => { setOperationId(newOperationId()); setFormOpen(true); }}
            >
              Create another decision page
            </Button>
          </>
        ) : (
          <>
            {spaces.error && (
              <SectionMessage appearance="warning" title="Confluence unavailable">
                <Text>
                  {spaces.error.message} Creation is disabled until Confluence spaces can be listed — check the
                  app is installed and connected in Confluence on this site.
                </Text>
              </SectionMessage>
            )}
            {noSpaces && (
              <SectionMessage appearance="warning" title="No Confluence spaces available">
                <Text>
                  No spaces you can access were returned, so there is nowhere to create the page yet. Ask a
                  Confluence admin for space access, or check the app is connected in Confluence on this site.
                </Text>
              </SectionMessage>
            )}
            <Label labelFor="dt-space">Confluence space *</Label>
            <Select
              inputId="dt-space"
              options={spaceOptions}
              value={selectedSpace}
              placeholder="Select a space"
              isDisabled={formLocked || Boolean(spaces.error) || noSpaces}
              onChange={(v) => { setSpaceId(selectValue(v) || ''); setAcknowledged(false); }}
            />
            <Label labelFor="dt-title">Decision title *</Label>
            <Textfield
              id="dt-title"
              value={title}
              isDisabled={formLocked}
              onChange={(e) => setTitle(valueOf(e))}
            />
            <Text>
              {titleError || `Required, at most ${TITLE_MAX} characters (${titleTrimmed.length}/${TITLE_MAX}).`}
            </Text>
            <Label labelFor="dt-context">Context</Label>
            <TextArea id="dt-context" value={context} isDisabled={formLocked} onChange={(e) => setContext(valueOf(e))} />
            <Label labelFor="dt-options">Options considered (one per line)</Label>
            <TextArea id="dt-options" value={options} isDisabled={formLocked} onChange={(e) => setOptions(valueOf(e))} />
            <Label labelFor="dt-decision">Decision *</Label>
            <TextArea id="dt-decision" value={decision} isDisabled={formLocked} onChange={(e) => setDecision(valueOf(e))} />
            {!decision.trim() && <Text>Required — Decision Trace never invents the decision.</Text>}
            <Label labelFor="dt-consequences">Consequences</Label>
            <TextArea id="dt-consequences" value={consequences} isDisabled={formLocked} onChange={(e) => setConsequences(valueOf(e))} />
            <Label labelFor="dt-excerpt">Copy description excerpt?</Label>
            <Select
              inputId="dt-excerpt"
              options={EXCERPT_OPTIONS}
              value={EXCERPT_OPTIONS.find((o) => o.value === includeExcerpt)}
              isDisabled={formLocked}
              onChange={(v) => { setIncludeExcerpt(selectValue(v) || 'no'); setAcknowledged(false); }}
            />
            <SectionMessage appearance="information" title="What gets copied">
              <Text>
                These Jira details will be copied into the selected Confluence space: issue key,
                summary, status, assignee, priority{includeExcerpt === 'yes' ? ', and a description excerpt' : ''}.
                Check the space audience before creating the page. Later syncs refresh only that
                context table — your decision text is not rewritten by sync.
              </Text>
            </SectionMessage>
            <Checkbox
              label={selectedSpace
                ? `I understand these Jira details will be copied to ${selectedSpace.label}, whose audience may differ from this issue's.`
                : 'I understand these Jira details will be copied to the selected space, whose audience may differ from this issue\'s.'}
              isChecked={acknowledged}
              isDisabled={formLocked || !spaceId}
              onChange={(e) => setAcknowledged(Boolean(e?.target?.checked ?? e?.currentTarget?.checked))}
            />
            <Button
              appearance="primary"
              isDisabled={formLocked || !spaceId || !decision.trim() || !acknowledged || Boolean(titleError)}
              onClick={create}
            >
              {busy ? 'Working…' : 'Create decision page'}
            </Button>
          </>
        )}
      </Stack>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
