import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import { useSupabaseClient } from '@supabase/auth-helpers-react';
import { AppLauncher } from '@capacitor/app-launcher';
import { Capacitor } from '@capacitor/core';
import { useLocalOrderPush } from '@/hooks/useLocalOrderPush';
import { enteredAt, isLocalOrder, record, whatsappPhone, type LocalOrder } from '@/utils/localOrders';
import { fmt } from '@/utils/checkout';

type Tab = 'new' | 'history';

function displayDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Fecha no disponible'
    : new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function displayText(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value.trim() : 'No disponible';
}

function price(value: unknown): string {
  const amount = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(amount) ? fmt(amount) : 'No disponible';
}

function OrderCard({ order, marking, onMark }: {
  order: LocalOrder; marking: boolean; onMark: (id: number) => void;
}) {
  const details = record(order.local_notification_data);
  const phone = whatsappPhone(details?.customerPhone);
  const entered = enteredAt(order);
  const delivery = String(order.delivery_type);
  const items = Array.isArray(order.items) ? order.items : [];
  const [contactError, setContactError] = useState('');

  async function contactCustomer() {
    if (!phone) return;
    setContactError('');
    const url = `https://wa.me/${phone}`;
    if (!Capacitor.isNativePlatform()) {
      window.location.assign(url);
      return;
    }
    try {
      const result = await AppLauncher.openUrl({ url: `whatsapp://send?phone=${phone}` });
      if (result.completed) return;
      const fallback = await AppLauncher.openUrl({ url });
      if (!fallback.completed) throw new Error('No application can open WhatsApp');
    } catch (reason) {
      console.error('[local-orders] Could not open WhatsApp', reason instanceof Error ? reason.name : 'unknown');
      setContactError('No se pudo abrir WhatsApp en este teléfono.');
    }
  }

  const gift = record(details?.giftCard);
  const payment = details?.paymentMethod === 'efectivo' ? 'Efectivo'
    : details?.paymentMethod === 'tarjeta' ? 'Tarjeta' : displayText(details?.paymentMethod);

  return (
    <article className="rounded-2xl border border-white/10 bg-[#1d1d1d] p-4 shadow-lg">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Pedido #{order.id}</h2>
          <p className="mt-1 text-xs text-neutral-400">{displayDate(order.created_at)}</p>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${entered ? 'bg-green-950 text-green-200' : 'bg-amber-950 text-amber-200'}`}>
          {entered ? 'Ingresado' : 'Pendiente'}
        </span>
      </div>

      <div className="mt-4 space-y-2 text-sm text-neutral-200">
        <p><strong className="text-neutral-400">Cliente:</strong> {displayText(details?.customerName)}</p>
        <p><strong className="text-neutral-400">Teléfono:</strong> {displayText(details?.customerPhone)}</p>
        <p><strong className="text-neutral-400">Entrega:</strong> {delivery === '1' || delivery === 'delivery' ? 'Delivery' : delivery === '0' || delivery === 'retiro' ? 'Retiro en local' : 'No disponible'}</p>
        {(delivery === '1' || delivery === 'delivery') && <p><strong className="text-neutral-400">Dirección:</strong> {displayText(order.address)}</p>}
        {details && (delivery === '1' || delivery === 'delivery') && <p><strong className="text-neutral-400">Pago:</strong> {payment}
          {details.paymentMethod === 'efectivo' && details.payWith ? ` · Paga con ${price(details.payWith)}` : ''}</p>}
      </div>

      <div className="mt-4 rounded-xl bg-black/25 p-3">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">Productos</h3>
        {items.length === 0 ? <p className="text-sm text-neutral-400">No hay productos disponibles.</p> : (
          <ul className="space-y-3">
            {items.map((raw, index) => {
              const item = record(raw);
              const option = record(item?.opcion);
              const quantity = typeof item?.cantidad === 'number' ? item.cantidad : Number(item?.cantidad);
              const unitPrice = typeof item?.valor === 'number' ? item.valor : Number(item?.valor);
              return (
                <li key={index} className="text-sm">
                  <div className="flex justify-between gap-3">
                    <span><strong>{Number.isFinite(quantity) && quantity > 0 ? `${quantity}×` : ''}</strong> {displayText(item?.nombre ?? item?.codigo)}</span>
                    <strong>{Number.isFinite(unitPrice) && Number.isFinite(quantity) ? price(unitPrice * quantity) : '—'}</strong>
                  </div>
                  {typeof item?.codigo === 'string' && <p className="text-xs text-neutral-400">Código: {item.codigo}</p>}
                  {typeof option?.label === 'string' && option.label.trim() && <p className="mt-1 text-xs text-neutral-300">{option.label}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="mt-4 space-y-2 text-sm text-neutral-200">
        <p><strong className="text-neutral-400">Extras:</strong> {displayText(details?.extras)}</p>
        <p><strong className="text-neutral-400">Observaciones:</strong> {displayText(details?.observations)}</p>
        {typeof details?.discountAmount === 'number' && details.discountAmount > 0 && (
          <p><strong className="text-neutral-400">{displayText(details.discountLabel)}:</strong> −{price(details.discountAmount)}</p>
        )}
        {gift && <p><strong className="text-neutral-400">Gift card:</strong> {displayText(gift.code)} · Usado {price(gift.amountUsed)} · Resto {price(gift.remainingAfter)}</p>}
        <p className="border-t border-white/10 pt-3 text-lg font-bold">Total: {price(order.total)}</p>
      </div>
      {!details && <p className="mt-3 text-xs text-amber-200">Este pedido es anterior a la app; algunos datos no fueron guardados.</p>}
      {entered && <p className="mt-3 text-xs text-green-300">Ingresado el {displayDate(entered)}</p>}

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={contactCustomer} disabled={!phone}
          className="flex-1 rounded-xl border border-green-500/60 px-3 py-3 text-sm font-semibold text-green-300 disabled:opacity-40">
          Abrir WhatsApp
        </button>
        {!entered && <button type="button" disabled={marking} onClick={() => onMark(order.id)}
          className="flex-1 rounded-xl bg-[#d1933e] px-3 py-3 text-sm font-semibold text-black disabled:opacity-50">
          {marking ? 'Guardando…' : 'Marcar ingresado'}
        </button>}
      </div>
      {contactError && <p role="alert" className="mt-2 text-sm text-red-300">{contactError}</p>}
    </article>
  );
}

export default function LocalOrdersPage() {
  const router = useRouter();
  const supabase = useSupabaseClient();
  const [tab, setTab] = useState<Tab>('new');
  const [orders, setOrders] = useState<LocalOrder[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [marking, setMarking] = useState<number | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const pages = useRef(1);
  const latestRequest = useRef(0);

  const refresh = useCallback(async () => {
    const sequence = ++latestRequest.current;
    try {
      const results = await Promise.all(Array.from({ length: pages.current }, async (_, page) => {
        const response = await fetch(`/api/admin/local-orders?page=${page}`, { cache: 'no-store' });
        if (response.status === 401) throw new Error('La sesión expiró. Vuelve a iniciar sesión.');
        if (response.status === 403) throw new Error('Tu cuenta ya no tiene acceso de administrador.');
        if (!response.ok) throw new Error('No se pudieron cargar los pedidos. Revisa la conexión.');
        const body: unknown = await response.json();
        const data = record(body);
        if (!data || !Array.isArray(data.orders) || !data.orders.every(isLocalOrder) || typeof data.hasMore !== 'boolean') {
          throw new Error('La respuesta de pedidos no es válida.');
        }
        return { orders: data.orders, hasMore: data.hasMore };
      }));
      if (sequence !== latestRequest.current) return;
      const unique = new Map<number, LocalOrder>();
      for (const result of results) for (const order of result.orders) unique.set(order.id, order);
      setOrders([...unique.values()]);
      setHasMore(results[results.length - 1]?.hasMore === true);
      setError('');
    } catch (reason) {
      if (sequence === latestRequest.current) {
        setError(reason instanceof Error ? reason.message : 'No se pudieron cargar los pedidos.');
      }
    } finally {
      if (sequence === latestRequest.current) setLoading(false);
    }
  }, []);

  const push = useLocalOrderPush(() => { void refresh(); });

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 12000);
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      latestRequest.current += 1;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  async function markEntered(id: number) {
    setMarking(id);
    setError('');
    try {
      const response = await fetch('/api/admin/local-orders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: id }),
      });
      if (response.status === 409) {
        await refresh();
        setError('Este pedido ya fue marcado como ingresado por otra persona.');
        return;
      }
      if (!response.ok) throw new Error('No se pudo marcar el pedido. Revisa la conexión.');
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo marcar el pedido.');
    } finally {
      setMarking(null);
    }
  }

  async function signOut() {
    setLoggingOut(true);
    try {
      try {
        await push.unregister();
      } catch (reason) {
        console.error('[local-orders] Could not unregister device', reason instanceof Error ? reason.name : 'unknown');
        window.alert('No se pudo desactivar el aviso de este teléfono. Revisa la conexión y las notificaciones de Android.');
      }
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) throw signOutError;
      await router.replace('/acceso-local');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo cerrar sesión.');
      setLoggingOut(false);
    }
  }

  const pending = orders.filter(order => !enteredAt(order));
  const visible = tab === 'new' ? pending : orders;

  return (
    <main className="min-h-screen bg-[#111111] px-4 pb-10 pt-[max(1.25rem,env(safe-area-inset-top))] text-white">
      <div className="mx-auto max-w-xl">
        <header className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#d1933e]">Masushi Local</p>
            <h1 className="mt-1 text-3xl font-bold">Pedidos</h1>
          </div>
          <button type="button" onClick={signOut} disabled={loggingOut} className="rounded-xl border border-white/15 px-3 py-2 text-sm text-neutral-300 disabled:opacity-50">
            {loggingOut ? 'Cerrando…' : 'Cerrar sesión'}
          </button>
        </header>

        <div className="mt-5 rounded-2xl border border-white/10 bg-[#1d1d1d] p-4 text-sm">
          {push.state === 'active' ? <p className="text-green-300">Avisos activados en este teléfono.</p>
            : push.state === 'unsupported' ? <p className="text-neutral-300">Para recibir avisos, usa la aplicación Android.</p>
            : push.state === 'denied' ? <p className="text-amber-200">Activa las notificaciones en los ajustes de Android.</p>
            : push.state === 'checking' || push.state === 'registering' ? <p className="text-neutral-300">Preparando avisos…</p>
            : <button type="button" onClick={() => void push.enable()} className="font-semibold text-[#e2ae62]">Activar avisos de pedidos</button>}
          {push.error && <p role="alert" className="mt-2 text-red-300">{push.error}</p>}
        </div>

        <div className="mt-5 grid grid-cols-2 rounded-xl bg-[#242424] p-1">
          <button type="button" onClick={() => setTab('new')} aria-pressed={tab === 'new'}
            className={`rounded-lg px-3 py-3 text-sm font-semibold ${tab === 'new' ? 'bg-[#d1933e] text-black' : 'text-neutral-300'}`}>
            Pendientes ({pending.length}{hasMore ? '+' : ''})
          </button>
          <button type="button" onClick={() => setTab('history')} aria-pressed={tab === 'history'}
            className={`rounded-lg px-3 py-3 text-sm font-semibold ${tab === 'history' ? 'bg-[#d1933e] text-black' : 'text-neutral-300'}`}>
            Historial · 14 días
          </button>
        </div>
        <p className="mt-3 text-xs text-neutral-400">
          Marca el pedido después de ingresarlo al sistema. La marca no lo reserva mientras otra persona trabaja en él.
        </p>

        {error && <div role="alert" className="mt-4 rounded-xl bg-red-950 p-3 text-sm text-red-100">
          {error}
          {(error.includes('sesión') || error.includes('administrador')) && <button onClick={() => void router.replace('/acceso-local')} className="ml-2 underline">Iniciar sesión</button>}
        </div>}
        <div className="mt-4 space-y-4">
          {loading ? <p className="py-8 text-center text-neutral-400">Cargando pedidos…</p>
            : visible.length === 0 && !error ? <p className="rounded-2xl border border-white/10 p-8 text-center text-neutral-400">
              {tab === 'new' ? 'No hay pedidos pendientes en las páginas cargadas.' : 'No hay pedidos en los últimos 14 días.'}
            </p>
            : visible.map(order => <OrderCard key={order.id} order={order} marking={marking === order.id} onMark={id => void markEntered(id)} />)}
        </div>
        {hasMore && <button type="button" onClick={() => { pages.current += 1; void refresh(); }}
          className="mt-4 w-full rounded-xl border border-white/15 p-3 text-sm font-semibold text-white">Cargar pedidos anteriores</button>}
        <button type="button" onClick={() => void refresh()} className="mt-4 w-full p-3 text-sm text-neutral-400 underline">
          Actualizar pedidos
        </button>
      </div>
    </main>
  );
}
