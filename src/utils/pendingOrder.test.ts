import test from 'node:test';
import assert from 'node:assert/strict';
import { clearPendingOrder, preparePendingOrder } from './pendingOrder';

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

test('a retry keeps its order key and rejects changed order details', () => {
  const store = storage();
  const key = '12345678-1234-1234-1234-123456789abc';
  assert.deepEqual(preparePendingOrder(store, 'order', 'original', () => key), { key, isRetry: false });
  assert.deepEqual(preparePendingOrder(store, 'order', 'original', () => 'unexpected'), { key, isRetry: true });
  assert.throws(() => preparePendingOrder(store, 'order', 'changed', () => 'unexpected'), /pendiente de confirmación/);
  assert.equal(store.getItem('order.fingerprint'), 'original');
});

test('a completed order can be cleared without deleting another attempt', () => {
  const store = storage();
  const key = '12345678-1234-1234-1234-123456789abc';
  preparePendingOrder(store, 'order', 'original', () => key);
  clearPendingOrder(store, 'order', 'another-key');
  assert.equal(store.getItem('order'), key);
  clearPendingOrder(store, 'order', key);
  assert.equal(store.getItem('order'), null);
  assert.equal(store.getItem('order.fingerprint'), null);
  assert.equal(preparePendingOrder(store, 'order', 'new', () => key).isRetry, false);
});
