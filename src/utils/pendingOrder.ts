type OrderStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function preparePendingOrder(
  storage: OrderStorage,
  storageKey: string,
  fingerprint: string,
  createKey: () => string,
): { key: string; isRetry: boolean } {
  const savedKey = storage.getItem(storageKey);
  const isRetry = !!savedKey && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(savedKey);
  const key = isRetry ? savedKey : createKey();
  const fingerprintKey = `${storageKey}.fingerprint`;
  const savedFingerprint = storage.getItem(fingerprintKey);

  if (isRetry && savedFingerprint && savedFingerprint !== fingerprint) {
    throw new Error('Hay un pedido anterior pendiente de confirmación. Restablece sus datos y vuelve a intentarlo o contacta al local antes de hacer otro pedido.');
  }

  storage.setItem(storageKey, key);
  storage.setItem(fingerprintKey, fingerprint);
  return { key, isRetry };
}

export function clearPendingOrder(storage: OrderStorage, storageKey: string, key: string): void {
  if (storage.getItem(storageKey) === key) {
    storage.removeItem(storageKey);
    storage.removeItem(`${storageKey}.fingerprint`);
  }
}
