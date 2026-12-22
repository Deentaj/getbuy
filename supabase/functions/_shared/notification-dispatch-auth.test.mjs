import assert from 'node:assert/strict';
import test from 'node:test';
import { isInternalNewOrderDispatch } from './notification-dispatch-auth.mjs';

test('allows only service-role requests for new-order dispatch', () => {
  assert.equal(isInternalNewOrderDispatch('Bearer server-key', 'server-key', 'new_order'), true);
  assert.equal(isInternalNewOrderDispatch('Bearer user-key', 'server-key', 'new_order'), false);
  assert.equal(isInternalNewOrderDispatch('Bearer server-key', 'server-key', 'dispatch_pending'), false);
  assert.equal(isInternalNewOrderDispatch('Bearer server-key', '', 'new_order'), false);
});
