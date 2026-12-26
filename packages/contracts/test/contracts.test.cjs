const assert = require('node:assert/strict');
const test = require('node:test');
const { apiErrorSchema, apiSuccessSchema, liveSchema, requestIdSchema, createOrganizationSchema,
  workspaceSlugSchema, organizationSettingsInputSchema } = require('@supplygrid/contracts');

test('contracts validate the envelope, pagination and nested response data', () => {
  const schema = apiSuccessSchema(liveSchema);
  const response = {
    success: true,
    data: { status: 'ok' },
    requestId: 'req_123',
    pagination: { limit: 10, nextCursor: null, hasMore: false },
  };
  assert.deepEqual(schema.parse(response), response);
  assert.equal(schema.safeParse({ ...response, data: { status: 'ok', extra: true } }).success, false);
  assert.equal(schema.safeParse({ ...response, pagination: { ...response.pagination, limit: 0 } }).success, false);
});

test('the error envelope rejects unrecognized error codes and invalid request IDs', () => {
  const response = { success: false, error: { code: 'NOT_FOUND', message: 'Missing', details: {} }, requestId: 'req_123' };
  assert.deepEqual(apiErrorSchema.parse(response), response);
  assert.equal(apiErrorSchema.safeParse({ ...response, error: { ...response.error, code: 'UNRECOGNIZED' } }).success, false);
  assert.equal(requestIdSchema.safeParse('a'.repeat(65)).success, false);
  assert.equal(requestIdSchema.safeParse('first, second').success, false);
});

test('workspace creation normalizes navigation and locale fields and rejects arbitrary ownership', () => {
  const input = { name: ' Example Warehouse ', slug: ' North Warehouse ', currency: 'inr', timezone: 'Asia/Kolkata' };
  assert.deepEqual(createOrganizationSchema.parse(input), { name: 'Example Warehouse', slug: 'north-warehouse', currency: 'INR', timezone: 'Asia/Kolkata' });
  for (const slug of ['Admin', 'settings', 'bad/slugs', 'a--b', '☀']) {
    assert.equal(createOrganizationSchema.safeParse({ ...input, slug }).success, false);
  }
  assert.equal(createOrganizationSchema.safeParse({ ...input, ownerId: 'untrusted' }).success, false);
  assert.equal(workspaceSlugSchema.safeParse('North-Warehouse').success, false);
});

test('organization settings reject invalid locale values, control characters and slug changes', () => {
  const input = { name: 'Warehouse', currency: 'INR', timezone: 'UTC' };
  assert.deepEqual(organizationSettingsInputSchema.parse(input), input);
  for (const malformed of [{ name: 'Bad\u0000name' }, { currency: 'ZZZ' }, { timezone: 'Space/Mars' }, { slug: 'new-slug' }]) {
    assert.equal(organizationSettingsInputSchema.safeParse({ ...input, ...malformed }).success, false);
  }
});
