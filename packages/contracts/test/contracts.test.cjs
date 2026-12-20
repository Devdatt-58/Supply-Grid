const assert = require('node:assert/strict');
const test = require('node:test');
const { apiErrorSchema, apiSuccessSchema, liveSchema, requestIdSchema } = require('@supplygrid/contracts');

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
