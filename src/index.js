import ResolverModule from '@forge/resolver';
const Resolver = ResolverModule.default || ResolverModule;
import { createService } from './domain/service.js';
import { forgeDeps } from './forge-adapters.js';
import { makeHandlers } from './transports.js';

const service = createService(forgeDeps());
const { actions, resolvers } = makeHandlers(service);

const resolver = new Resolver();
for (const [key, fn] of Object.entries(resolvers)) {
  resolver.define(key, ({ payload, context }) => fn(payload || {}, context || {}));
}

export const handler = resolver.getDefinitions();

// Rovo agent actions; the same keys are exposed as MCP tools in manifest.yml.
export const getIssueContext = actions.getIssueContext;
export const createDecisionPage = actions.createDecisionPage;
export const listLinkedPages = actions.listLinkedPages;
export const syncDecisionPage = actions.syncDecisionPage;
