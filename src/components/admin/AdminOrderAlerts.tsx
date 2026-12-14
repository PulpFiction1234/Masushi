import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/router';
import { useUserProfile } from '@/context/UserContext';
import { fmt, paymentLabel, type PaymentMethod } from '@/utils/checkout';

type OrderItem = {
  nombre?: string;
  codigo?: string;
  cantidad?: number;
  valor?: number;
  opcion?: { label?: string } | null;
};

type Order = {
  id: number | string;
  items: OrderItem[];
  total: number | string;
  delivery_type: number | string;
  address: string | null;
  created_at: string;
  admin_seen_at: string | null;
  admin_order_details: {
    customer_name?: string;
    customer_phone?: string;
    customer_name_from_profile?: boolean;
    customer_phone_from_profile?: boolean;
    payment_method?: PaymentMethod | null;
    pagar_con?: number | string | null;
    extras?: string;
    extras_detalle?: Record<string, number | string | null> | null;
    observations?: string;
    discount_label?: string | null;
    discount_amount?: number;
    gift_card_amount?: number;
  };
};

const EXTRA_LABELS: Record<string, string> = {
  soya: 'Soya',
  teriyaki: 'Teriyaki',
  jengibreGratis: 'Jengibre',
  wasabiGratis: 'Wasabi',
  palitosGratis: 'Palitos',
  palitosExtra: 'Palitos extra',
  ayudaPalitos: 'Ayuda palitos',
};
const SOUNDED_ORDERS_KEY = 'masushi.admin.soundedOrders';

function OrderCard({ order, onAcknowledge, busy }: {
  order: Order;
  onAcknowledge: (order: Order) => void;
  busy: boolean;
}) {
  const details = order.admin_order_details;
  const extras = Object.entries(details.extras_detalle || {})
    .filter(([key, value]) => EXTRA_LABELS[key] && Number(value) > 0)
    .map(([key, value]) => `${EXTRA_LABELS[key]}: ${value}`).join(' · ');
  const payment = details.payment_method ? paymentLabel(details.payment_method) : '';

  return (
    <article className="rounded-xl border border-white/15 bg-black/50 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
        <strong className="text-base text-white">Pedido #{order.id}</strong>
        <span className="text-gray-400">{new Date(order.created_at).toLocaleString('es-CL', { timeZone: 'America/Santiago' })}</span>
      </div>
      <div className="mt-3 grid gap-2 text-gray-200 sm:grid-cols-2">
        <p><strong>Cliente:</strong> {details.customer_name || 'No registrado'}{details.customer_name_from_profile ? ' (perfil actual)' : ''}</p>
        <p><strong>Teléfono:</strong> {details.customer_phone || 'Sin teléfono'}{details.customer_phone_from_profile ? ' (perfil actual)' : ''}</p>
        <p><strong>Entrega:</strong> {Number(order.delivery_type) === 1 ? 'Delivery' : 'Retiro en local'}{order.address ? ` — ${order.address}` : ''}</p>
        <p><strong>Pago:</strong> {payment || 'No indicado'}{details.pagar_con ? ` · Paga con ${fmt(Number(details.pagar_con))}` : ''}</p>
      </div>
      <p className="mt-4 font-semibold text-white">Productos</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-gray-200">
        {Array.isArray(order.items) && order.items.map((item, index) => (
          <li key={index}>
            {item.cantidad ?? 1} × {item.codigo ? `${item.codigo} ` : ''}{item.nombre || 'Producto'}
            {item.opcion?.label ? ` — ${item.opcion.label}` : ''}
            {typeof item.valor === 'number' ? ` · ${fmt(item.valor)} c/u` : ''}
          </li>
        ))}
      </ul>
      <p className="mt-3 whitespace-pre-line"><strong>Extras:</strong> {details.extras || extras || 'Sin extras indicados'}</p>
      <p className="mt-2 whitespace-pre-line"><strong>Observaciones:</strong> {details.observations || 'Sin observaciones'}</p>
      {Boolean(details.discount_amount) && <p>{details.discount_label || 'Descuento'}: −{fmt(details.discount_amount || 0)}</p>}
      {Boolean(details.gift_card_amount) && <p>Gift card: −{fmt(details.gift_card_amount || 0)}</p>}
      <p className="mt-2 font-bold">Total: {fmt(Number(order.total))}</p>
      {!order.admin_seen_at && (
        <button type="button" disabled={busy} onClick={() => onAcknowledge(order)}
          className="mt-3 rounded-lg bg-[#93C021] px-4 py-2 font-bold text-black disabled:opacity-50">
          {busy ? 'Guardando…' : 'Confirmar pedido visto'}
        </button>
      )}
    </article>
  );
}

export default function AdminOrderAlerts() {
  const router = useRouter();
  const { isAdmin, loading } = useUserProfile();
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [pending, setPending] = useState<Order[]>([]);
  const [recent, setRecent] = useState<Order[]>([]);
  const [open, setOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [soundError, setSoundError] = useState('');
  const [connectionError, setConnectionError] = useState('');
  const [actionError, setActionError] = useState('');
  const [storageError, setStorageError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const knownIds = useRef(new Set<string>());
  const acknowledgedIds = useRef(new Set<string>());
  const soundedIds = useRef(new Set<string>());

  useEffect(() => {
    setTarget(document.getElementById('admin-order-alerts'));
  }, [router.asPath, isAdmin, loading]);

  useEffect(() => {
    const restoreSoundHistory = () => {
      try {
        const saved = window.localStorage.getItem(SOUNDED_ORDERS_KEY);
        const ids: unknown = saved ? JSON.parse(saved) : [];
        if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string')) throw new Error('Invalid saved IDs');
        for (const id of ids) soundedIds.current.add(id);
      } catch (error) {
        console.error('[admin:order-alerts] Could not restore sound history', error);
        setStorageError('No se pudo recordar qué pedidos ya sonaron; podrían volver a sonar al recargar.');
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === SOUNDED_ORDERS_KEY) restoreSoundHistory();
    };
    restoreSoundHistory();
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const markSounded = useCallback((id: string) => {
    soundedIds.current.add(id);
    try {
      const saved = window.localStorage.getItem(SOUNDED_ORDERS_KEY);
      const previous: unknown = saved ? JSON.parse(saved) : [];
      if (!Array.isArray(previous) || !previous.every(item => typeof item === 'string')) throw new Error('Invalid saved IDs');
      for (const item of previous) soundedIds.current.add(item);
      const ids = Array.from(soundedIds.current).slice(-5000);
      window.localStorage.setItem(SOUNDED_ORDERS_KEY, JSON.stringify(ids));
      soundedIds.current = new Set(ids);
      setStorageError('');
    } catch (error) {
      console.error('[admin:order-alerts] Could not save sound history', error);
      setStorageError('No se pudo recordar qué pedidos ya sonaron; podrían volver a sonar al recargar.');
    }
  }, []);

  const playSound = useCallback(async () => {
    try {
      if (!audio.current) audio.current = new AudioContext();
      const context = audio.current;
      if (context.state !== 'running') await context.resume();
      if (context.state !== 'running') throw new Error('Audio unavailable');
      const now = context.currentTime;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = 880;
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.setValueAtTime(0, now + 0.35);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(now);
      oscillator.stop(now + 0.36);
      setSoundError('');
      return true;
    } catch (error) {
      console.error('[admin:order-alerts] Audio failed', error);
      setSoundEnabled(false);
      setSoundError('No se pudo reproducir el sonido. Pulsa “Activar sonido” y revisa el volumen.');
      return false;
    }
  }, []);

  useEffect(() => {
    if (loading || !isAdmin) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | null = null;
    const poll = async () => {
      controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 15000);
      try {
        const response = await fetch('/api/admin/order-alerts', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) {
          const errorBody: { code?: string } = await response.json().catch(() => ({}));
          if (errorBody.code === 'ALERTS_DISABLED') {
            throw new Error('ALERTS_DISABLED');
          }
          throw new Error(`HTTP ${response.status}`);
        }
        const data: { pending: Order[]; recent: Order[]; profileWarning?: string } = await response.json();
        if (!Array.isArray(data.pending) || !Array.isArray(data.recent)) throw new Error('Invalid response');
        if (!active) return;
        const fresh = data.pending.filter(order => !acknowledgedIds.current.has(String(order.id)));
        if (fresh.some(order => !knownIds.current.has(String(order.id)))) setOpen(true);
        knownIds.current = new Set(fresh.map(order => String(order.id)));
        setPending(fresh);
        setRecent(data.recent);
        setConnectionError(data.profileWarning || '');
      } catch (error) {
        if (!active) return;
        console.error('[admin:order-alerts] Poll failed', error);
        setConnectionError(error instanceof Error && error.message === 'ALERTS_DISABLED'
          ? 'Los avisos de pedidos no están habilitados en el servidor.'
          : 'No se pueden actualizar los pedidos. Revisa la conexión y la sesión.');
      } finally {
        clearTimeout(timeout);
        if (active) timer = setTimeout(poll, 20000);
      }
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [isAdmin, loading]);

  useEffect(() => {
    if (loading || !isAdmin || !soundEnabled || pending.length === 0) return;
    let cancelled = false;
    const soundNewOrders = async () => {
      for (const order of pending) {
        const id = String(order.id);
        if (cancelled) return;
        if (soundedIds.current.has(id)) continue;
        if (!await playSound()) return;
        markSounded(id);
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    };
    void soundNewOrders();
    return () => { cancelled = true; };
  }, [isAdmin, loading, soundEnabled, pending, playSound, markSounded]);

  useEffect(() => () => {
    if (audio.current) {
      void audio.current.close();
      audio.current = null;
    }
  }, []);

  const acknowledge = async (order: Order) => {
    const id = String(order.id);
    setBusyId(id);
    setActionError('');
    try {
      const response = await fetch('/api/admin/order-alerts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      acknowledgedIds.current.add(id);
      setPending(current => current.filter(item => String(item.id) !== id));
      setRecent(current => [{ ...order, admin_seen_at: new Date().toISOString() }, ...current.filter(item => String(item.id) !== id)].slice(0, 20));
    } catch (error) {
      console.error('[admin:order-alerts] Acknowledgement failed', error);
      setActionError('No se pudo confirmar. Puede que otro administrador ya lo haya confirmado; espera la actualización.');
    } finally {
      setBusyId(null);
    }
  };

  const enableSound = async () => {
    if (!await playSound()) return;
    const firstUnheard = pending.find(order => !soundedIds.current.has(String(order.id)));
    if (firstUnheard) markSounded(String(firstUnheard.id));
    setSoundEnabled(true);
  };

  if (loading || !isAdmin || !target) return null;

  return createPortal(
    <section aria-label="Avisos de pedidos" className="rounded-2xl border border-[#93C021]/50 bg-black/70 text-white shadow-xl">
      <div className="flex flex-wrap items-center justify-between gap-2 p-3">
        <button type="button" onClick={() => setOpen(value => !value)} aria-expanded={open} className="font-bold">
          Pedidos pendientes: {pending.length}{pending.length === 100 ? '+' : ''} {open ? '▾' : '▴'}
        </button>
        <button type="button" onClick={() => { void enableSound(); }}
          className="rounded-lg border border-[#93C021] px-3 py-1 text-sm font-semibold">
          {soundEnabled ? 'Probar sonido' : 'Activar sonido'}
        </button>
      </div>
      <div aria-live="polite" className="px-3 text-xs">
        {!soundEnabled && <p className="pb-2 text-yellow-300">Activa el sonido en este dispositivo y mantén el panel abierto.</p>}
        {soundError && <p className="pb-2 text-red-300">{soundError}</p>}
        {storageError && <p className="pb-2 text-yellow-300">{storageError}</p>}
        {connectionError && <p className="pb-2 text-red-300">{connectionError}</p>}
        {actionError && <p className="pb-2 text-red-300">{actionError}</p>}
      </div>
      {open && (
        <div className="max-h-[65vh] space-y-3 overflow-y-auto border-t border-white/10 p-3">
          <p className="text-xs text-gray-400">Cada pedido suena una vez. Actualización aproximada: 20 segundos.</p>
          {pending.length === 0 && <p className="text-sm text-gray-300">No hay pedidos pendientes de confirmar.</p>}
          {pending.map(order => <OrderCard key={order.id} order={order} onAcknowledge={acknowledge} busy={busyId !== null} />)}
          {recent.length > 0 && (
            <details>
              <summary className="cursor-pointer text-sm text-gray-300">Últimos pedidos confirmados</summary>
              <div className="mt-3 space-y-3">
                {recent.map(order => <OrderCard key={order.id} order={order} onAcknowledge={acknowledge} busy={false} />)}
              </div>
            </details>
          )}
        </div>
      )}
    </section>,
    target,
  );
}
