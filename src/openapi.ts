const jsonBody = (schema: Record<string, unknown>) => ({
  required: true,
  content: { 'application/json': { schema } },
});

const objectSchema = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  ...(required.length ? { required } : {}),
});

const success = { description: 'Request completed successfully.' };
const errors = {
  '400': { description: 'Invalid input.' },
  '401': { description: 'Missing or invalid bearer token.' },
  '500': { description: 'Unexpected server error.' },
};

export const openApiDocument = {
  openapi: '3.0.3',
  info: {
    title: 'Lead Desk API',
    version: '1.0.0',
    description: 'Workspace-scoped lead management API. Use the bearer token returned by register or login.',
  },
  servers: [{ url: 'http://localhost:4000' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/api/health': {
      get: { summary: 'Check API health', security: [], responses: { '200': success } },
    },
    '/api/auth/register': {
      post: {
        summary: 'Create a user and starter workspace',
        security: [],
        requestBody: jsonBody(objectSchema({
          name: { type: 'string', minLength: 2, maxLength: 80 },
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 10, maxLength: 100 },
        }, ['name', 'email', 'password'])),
        responses: { '201': success, '400': errors['400'], '409': { description: 'Email already registered.' } },
      },
    },
    '/api/auth/login': {
      post: {
        summary: 'Sign in and obtain a bearer token',
        security: [],
        requestBody: jsonBody(objectSchema({
          email: { type: 'string', format: 'email' },
          password: { type: 'string' },
        }, ['email', 'password'])),
        responses: { '200': success, '400': errors['400'], '401': errors['401'] },
      },
    },
    '/api/places/suggest': {
      get: {
        summary: 'Suggest location search centers',
        parameters: [{ in: 'query', name: 'q', required: true, schema: { type: 'string', minLength: 2 } }],
        responses: { '200': success, '401': errors['401'] },
      },
    },
    '/api/places/search': {
      post: {
        summary: 'Find nearby businesses and save new leads',
        requestBody: jsonBody(objectSchema({
          label: { type: 'string' },
          latitude: { type: 'number', minimum: -90, maximum: 90 },
          longitude: { type: 'number', minimum: -180, maximum: 180 },
          radiusMeters: { type: 'integer', minimum: 100, maximum: 10000, default: 10000 },
        }, ['label', 'latitude', 'longitude'])),
        responses: { '200': success, '400': errors['400'], '401': errors['401'] },
      },
    },
    '/api/leads': {
      get: { summary: 'List workspace leads', responses: { '200': success, '401': errors['401'] } },
    },
    '/api/leads/{id}': {
      patch: {
        summary: 'Update lead details or status',
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: jsonBody(objectSchema({
          email: { type: 'string', format: 'email', nullable: true },
          statusId: { type: 'string' },
          templateSubject: { type: 'string', maxLength: 240 },
          templateBody: { type: 'string', maxLength: 10000 },
          notes: { type: 'string', maxLength: 4000, nullable: true },
          domain: { type: 'string', maxLength: 240, nullable: true },
        })),
        responses: { '200': success, '400': errors['400'], '401': errors['401'], '404': { description: 'Lead not found.' } },
      },
    },
    '/api/leads/{id}/portfolio': {
      patch: {
        summary: 'Replace portfolio items attached to a lead',
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: jsonBody(objectSchema({ portfolioIds: { type: 'array', maxItems: 30, items: { type: 'string' } } }, ['portfolioIds'])),
        responses: { '200': success, '400': errors['400'], '401': errors['401'], '404': { description: 'Lead not found.' } },
      },
    },
    '/api/leads/{id}/send': {
      post: {
        summary: 'Send a lead email using configured SMTP',
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': success, '400': errors['400'], '401': errors['401'], '404': { description: 'Lead not found.' }, '503': { description: 'SMTP is not configured.' } },
      },
    },
    '/api/statuses': {
      get: { summary: 'List workspace lead statuses', responses: { '200': success, '401': errors['401'] } },
      post: {
        summary: 'Create a lead status',
        requestBody: jsonBody(objectSchema({
          name: { type: 'string', minLength: 2, maxLength: 32 },
          color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', default: '#6A8066' },
        }, ['name'])),
        responses: { '201': success, '400': errors['400'], '401': errors['401'] },
      },
    },
    '/api/portfolio': {
      get: { summary: 'List workspace portfolio items', responses: { '200': success, '401': errors['401'] } },
      post: {
        summary: 'Create a portfolio item',
        requestBody: jsonBody(objectSchema({
          title: { type: 'string', minLength: 1, maxLength: 100 },
          url: { type: 'string', format: 'uri', maxLength: 500 },
          description: { type: 'string', maxLength: 500 },
        }, ['title', 'url'])),
        responses: { '201': success, '400': errors['400'], '401': errors['401'] },
      },
    },
    '/api/portfolio/{id}': {
      patch: {
        summary: 'Update a portfolio item',
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: jsonBody(objectSchema({
          title: { type: 'string', maxLength: 100 },
          url: { type: 'string', format: 'uri', maxLength: 500 },
          description: { type: 'string', maxLength: 500, nullable: true },
        })),
        responses: { '200': success, '400': errors['400'], '401': errors['401'], '404': { description: 'Portfolio item not found.' } },
      },
      delete: {
        summary: 'Delete a portfolio item',
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '204': { description: 'Portfolio item deleted.' }, '401': errors['401'], '404': { description: 'Portfolio item not found.' } },
      },
    },
    '/api/activity': {
      get: { summary: 'List the latest 100 workspace activity events', responses: { '200': success, '401': errors['401'] } },
    },
  },
} as const;
