import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Button,
  Inline,
  Label,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  Textfield,
  useConfig,
} from '@forge/react';
import { invoke } from '@forge/bridge';

function App() {
  const config = useConfig();
  const issueKey = config?.issueKey?.trim();
  const [state, setState] = useState({ kind: 'idle' });
  // Stale-response guard: only the most recent request for the currently
  // configured issue key may update state, so a slow response for issue A
  // cannot overwrite issue B after the configuration changes.
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    if (!issueKey) return;
    const requestId = ++requestRef.current;
    const requestedKey = issueKey;
    const isCurrent = () => requestRef.current === requestId;
    setState({ kind: 'loading', issueKey: requestedKey });
    try {
      const result = await invoke('getMacroStatus', { issueKey: requestedKey });
      if (!isCurrent()) return;
      setState(result.ok
        ? { kind: 'ready', issueKey: requestedKey, issue: result.data }
        : { kind: 'error', issueKey: requestedKey, error: result.error });
    } catch {
      if (!isCurrent()) return;
      setState({ kind: 'error', issueKey: requestedKey, error: { message: 'Could not load the Jira status. Try Refresh.' } });
    }
  }, [issueKey]);

  useEffect(() => { load(); }, [load]);

  if (!issueKey) {
    return (
      <SectionMessage appearance="information" title="Decision Trace status">
        <Text>Configure a Jira issue key (for example ENG-123) in this macro's settings.</Text>
      </SectionMessage>
    );
  }
  if (state.kind === 'loading' || state.kind === 'idle' || state.issueKey !== issueKey) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" />
        <Text>Loading {issueKey}…</Text>
      </Inline>
    );
  }
  if (state.kind === 'error') {
    return (
      <Stack space="space.100">
        <SectionMessage appearance="warning" title="Issue unavailable">
          <Text>{state.error.message}</Text>
        </SectionMessage>
        <Button onClick={load}>Refresh</Button>
      </Stack>
    );
  }
  const { issue } = state;
  return (
    <Stack space="space.050">
      <Inline space="space.100" alignBlock="center">
        {issue.sourceUrl
          ? <Link href={issue.sourceUrl}>{issue.issueKey}</Link>
          : <Text>{issue.issueKey}</Text>}
        <Text>{issue.summary}</Text>
        <Lozenge>{issue.status}</Lozenge>
        <Button onClick={load}>Refresh</Button>
      </Inline>
      <Text>Jira status fetched on render and Refresh (fetched {issue.fetchedAt}). Assignee: {issue.assignee || 'Unassigned'}.</Text>
    </Stack>
  );
}

// Macro configuration has a restricted component set: fragment + Label +
// Textfield only, no layout wrappers such as Stack.
function Config() {
  const config = useConfig();
  return (
    <>
      <Label labelFor="dt-config-issue">Jira issue key</Label>
      <Textfield
        id="dt-config-issue"
        name="issueKey"
        placeholder="ENG-123"
        defaultValue={config?.issueKey || ''}
        isRequired
      />
    </>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
ForgeReconciler.addConfig(<Config />);
