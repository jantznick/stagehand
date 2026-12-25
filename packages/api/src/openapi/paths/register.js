// The findings register
const security = [{ cookieAuth: [] }, { apiToken: [] }];
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema) => ({ content: { 'application/json': { schema } } });
const query = (name, description, schema = { type: 'string' }) => ({ in: 'query', name, description, schema });
const path = (name) => ({ in: 'path', name, required: true, schema: { type: 'string' } });
const flag = { type: 'string', enum: ['1'] };

const operation = (summary, { description, parameters, body, answer = { type: 'object' }, status = 200, sessionOnly } = {}) => ({
  summary,
  ...(description ? { description } : {}),
  tags: ['Findings register'],
  security: sessionOnly ? [{ cookieAuth: [] }] : security,
  ...(parameters ? { parameters } : {}),
  ...(body ? { requestBody: { required: true, ...json(body) } } : {}),
  responses: {
    [status]: { description: 'Done', ...json(answer) },
    400: { description: 'What was sent is not right', ...json(ref('Error')) },
    401: { description: 'Not signed in, or the token is not valid here', ...json(ref('Error')) },
    403: { description: 'Not allowed', ...json(ref('Error')) },
  },
});

const app = query('app', 'Project id, or "none" for what is not linked to an app');

export const registerPaths = {
  '/api/v1/import/register': {
    post: operation('Import a whole register file', {
      description: 'All or nothing. The same file twice changes nothing. A source that is in the file closes its findings that are no longer there; other sources are left alone. Verdicts given by a person here stay. Token scope: import.',
      body: ref('RegisterFile'),
    }),
  },
  '/api/v1/issues': {
    get: operation('List issues, worst first', {
      description: 'Order: severity, public before home-only, running before development-only, then the nearest deadline. Token scope: read.',
      parameters: [app, query('severity', 'One or more, separated by commas'), query('verdict', 'One or more, separated by commas'), query('source', 'One or more, separated by commas'),
        query('overdue', 'Past the deadline', flag), query('recheck', 'To be judged again', flag), query('waiting', 'Accepted risks that wait for a person', flag),
        query('status', 'Open by default', { type: 'string', enum: ['open', 'gone'] }), query('q', 'Text to look for'), query('page', 'Page', { type: 'integer' }), query('limit', 'Per page, 200 at most', { type: 'integer' })],
      answer: { type: 'object', properties: { total: { type: 'integer' }, page: { type: 'integer' }, pages: { type: 'integer' }, issues: { type: 'array', items: ref('Issue') } } },
    }),
  },
  '/api/v1/issues/{id}': { get: operation('One issue with its findings and the history of its verdicts', { parameters: [path('id')], answer: ref('Issue') }) },
  '/api/v1/verdicts': {
    post: operation('Judge issues or findings', {
      description: 'Adds an entry to the history. An accepted high or critical risk counts only when a signed-in person who may accept risks gives it. Token scope: judge.',
      body: ref('Judgement'), status: 201,
    }),
  },
  '/api/v1/summary': { get: operation('Totals per verdict, severity and source', { parameters: [app] }) },
  '/api/v1/export': { get: operation('All findings with their verdicts', { parameters: [query('format', 'json by default', { type: 'string', enum: ['json', 'csv'] }), query('status', 'Both by default', { type: 'string', enum: ['open', 'gone'] }), app] }) },
  '/api/v1/rules': { get: operation('Rules, in the order they are tried', { answer: { type: 'array', items: ref('RegisterRule') } }) },
  '/api/v1/rules/{name}': {
    put: operation('Add or change a rule; it judges everything nobody judged by hand', { parameters: [path('name')], body: ref('RegisterRule') }),
    delete: operation('Remove a rule; what it judged is open again', { parameters: [path('name')] }),
  },
  '/api/v1/assets': { get: operation('Repos, images, sites and so on, with the app each belongs to', { parameters: [app], answer: { type: 'array', items: { type: 'object' } } }) },
  '/api/v1/assets/{id}': { patch: operation('Link something to an app', { parameters: [path('id')], body: { type: 'object', properties: { projectId: { type: 'string', nullable: true } } }, sessionOnly: true }) },
  '/api/v1/tokens': {
    get: operation('Tokens for programs', { answer: { type: 'array', items: { type: 'object' } }, sessionOnly: true }),
    post: operation('Make a token; it is shown only once', {
      body: { type: 'object', required: ['name', 'scopes'], properties: { name: { type: 'string' }, scopes: { type: 'array', items: { type: 'string', enum: ['read', 'judge', 'import'] } } } }, status: 201, sessionOnly: true,
    }),
  },
  '/api/v1/tokens/{id}': { delete: operation('Revoke a token', { parameters: [path('id')], sessionOnly: true }) },
  '/api/v1/projects/{projectId}/findings': {
    get: operation('Findings of one project', { parameters: [path('projectId')], answer: { type: 'array', items: { type: 'object' } }, sessionOnly: true }),
    post: operation('Add a finding by hand, for a CVE or GHSA number', {
      parameters: [path('projectId')], body: { type: 'object', required: ['vulnerabilityId'], properties: { vulnerabilityId: { type: 'string' }, metadata: { type: 'object' } } }, status: 201, sessionOnly: true,
    }),
  },
};
