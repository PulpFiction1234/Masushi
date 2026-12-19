import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { PushNotifications } from '@capacitor/push-notifications';

type PushState = 'checking' | 'available' | 'registering' | 'active' | 'denied' | 'unsupported' | 'error';

export function useLocalOrderPush(onNotification: () => void) {
  const [state, setState] = useState<PushState>('checking');
  const [error, setError] = useState('');
  const tokenRef = useRef<string | null>(null);
  const notificationIdRef = useRef(0);
  const notificationRef = useRef(onNotification);
  notificationRef.current = onNotification;

  const register = useCallback(async (askPermission: boolean) => {
    try {
      let permission = await PushNotifications.checkPermissions();
      if (permission.receive === 'prompt' && askPermission) {
        permission = await PushNotifications.requestPermissions();
      }
      if (permission.receive !== 'granted') {
        setState(permission.receive === 'denied' ? 'denied' : 'available');
        return;
      }
      setError('');
      setState('registering');
      await PushNotifications.createChannel({
        id: 'local_orders', name: 'Pedidos nuevos',
        description: 'Avisos de pedidos del local', importance: 5, visibility: 0, vibration: true,
      });
      await PushNotifications.register();
    } catch (reason) {
      console.error('[local-orders] Could not enable push notifications', reason instanceof Error ? reason.name : 'unknown');
      setError('No se pudieron activar los avisos. Revisa la conexión y vuelve a intentar.');
      setState('error');
    }
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) {
      setState('unsupported');
      return;
    }
    let active = true;
    const listeners: PluginListenerHandle[] = [];

    async function addListener(promise: Promise<PluginListenerHandle>) {
      const handle = await promise;
      if (active) listeners.push(handle);
      else await handle.remove();
    }

    async function initialize() {
      try {
        await addListener(PushNotifications.addListener('registration', token => {
          tokenRef.current = token.value;
          void (async () => {
            try {
              const response = await fetch('/api/admin/local-order-devices', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token: token.value }),
              });
              if (!response.ok) throw new Error('device registration failed');
              if (active) {
                setError('');
                setState('active');
              }
            } catch (reason) {
              console.error('[local-orders] Could not register device', reason instanceof Error ? reason.name : 'unknown');
              if (active) {
                setError('No se pudo registrar este teléfono para recibir avisos.');
                setState('error');
              }
            }
          })();
        }));
        await addListener(PushNotifications.addListener('registrationError', () => {
          if (active) {
            setError('Android no pudo registrar los avisos en este teléfono.');
            setState('error');
          }
        }));
        await addListener(PushNotifications.addListener('pushNotificationReceived', () => {
          notificationRef.current();
          notificationIdRef.current = (notificationIdRef.current + 1) % 1000;
          const id = (Date.now() % 2_000_000_000 + notificationIdRef.current) % 2_000_000_000;
          void LocalNotifications.schedule({
            notifications: [{
              id, title: 'Nuevo pedido', body: 'Abre Masushi Local para revisar el pedido.',
              channelId: 'local_orders', smallIcon: 'ic_notification',
            }],
          }).catch(reason => {
            console.error('[local-orders] Could not show notification', reason instanceof Error ? reason.name : 'unknown');
            if (active) setError('Llegó un pedido, pero Android no pudo mostrar el aviso.');
          });
        }));
        await addListener(PushNotifications.addListener('pushNotificationActionPerformed', () => notificationRef.current()));
        if (active) await register(false);
      } catch (reason) {
        console.error('[local-orders] Could not initialize push notifications', reason instanceof Error ? reason.name : 'unknown');
        if (active) {
          setError('No se pudieron preparar los avisos.');
          setState('error');
        }
      }
    }
    void initialize();
    return () => {
      active = false;
      void Promise.all(listeners.map(listener => listener.remove())).catch(reason => {
        console.error('[local-orders] Could not remove push listeners', reason instanceof Error ? reason.name : 'unknown');
      });
    };
  }, [register]);

  const unregister = useCallback(async () => {
    if (!Capacitor.isNativePlatform()) return;
    if (tokenRef.current) {
      const response = await fetch('/api/admin/local-order-devices', {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: tokenRef.current }),
      });
      if (!response.ok) throw new Error('No se pudo desvincular el teléfono de los avisos.');
      tokenRef.current = null;
    }
    await PushNotifications.unregister();
  }, []);

  return { state, error, enable: () => register(true), unregister };
}
