import type { NextApiRequest, NextApiResponse } from 'next';
import { createPagesServerClient } from '@supabase/auth-helpers-nextjs';
import { notifyLocalNewOrder } from '@/utils/notifyLocalNewOrder';
import { saveOrderSendResult } from '@/server/whatsappOrderDelivery';
import sendEmail from '@/utils/sendEmail';
import { sendOrderConfirmation } from '@/server/emails/orderConfirmation';
import supabaseAdmin from '@/server/supabase';
import { getCustomerOrderCount } from '@/server/customerOrderCount';
import { buildFullName } from '@/utils/name';
import { normalizePhone } from '@/utils/phone';
import { COSTO_DELIVERY, fmt, paymentLabel } from '@/utils/checkout';
import { computeBirthdayEligibility, BIRTHDAY_COUPON_CODE } from '@/server/birthdayEligibility';
import { MASUSHI_DAY_CODE, MASUSHI_DAY_PERCENT, isMasushiDayActive } from '@/utils/promos';
import { productos as staticProductos } from '@/data/productos';

const DELIVERY_MIN_TOTAL = 10_000;
const DELIVERY_START_HOUR = 18;
const DELIVERY_TIME_ZONE = process.env.STORE_TIME_ZONE || 'America/Santiago';
const WEEKDAY_DELIVERY_MESSAGE = 'Delivery lun-vie desde las 18:00 hrs (sábado horario completo).';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const supabase = createPagesServerClient({ req, res });
  const { data: { user }, error: authError } = await supabase.auth.getUser();

  if (authError || !user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const userId = user.id;

  if (req.method === 'GET') {
    // Obtener últimos 5 pedidos del usuario
    const { data, error, count } = await supabase
      .from('orders')
      .select('*', { count: 'exact' })
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(5);

    if (error) {
      console.error('Error fetching orders:', error);
      // Si la tabla no existe, devolver array vacío en vez de error
      if (error.code === '42P01') {
        return res.status(200).json({ orders: [] });
      }
      return res.status(500).json({ error: error.message, code: error.code });
    }

    return res.status(200).json({
      orders: data || [],
      totalOrders: typeof count === 'number' ? count : (data?.length ?? 0),
    });
  }

  if (req.method === 'POST') {
    // Crear nuevo pedido
    const {
      items,
      total,
      delivery_type,
      address,
      customer,
      coupon_code,
      gift_card_code,
      payment_method,
      pagar_con,
      idempotency_key,
    } = req.body;

    const idempotencyKey = typeof idempotency_key === 'string' ? idempotency_key.trim().toLowerCase() : '';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(idempotencyKey)) {
      return res.status(400).json({ error: 'A valid order idempotency key is required' });
    }

    const findExistingOrder = async () => {
      const { data: existingOrder, error: lookupError } = await supabase
        .from('orders')
        .select('*')
        .eq('user_id', userId)
        .eq('idempotency_key', idempotencyKey)
        .maybeSingle();

      if (lookupError) {
        console.error('[orders] Failed to look up idempotent order:', lookupError);
        return { order: null, error: lookupError };
      }

      return { order: existingOrder, error: null };
    };

    const existingOrderResult = await findExistingOrder();
    if (existingOrderResult.error) {
      return res.status(500).json({ error: 'Could not verify whether this order was already submitted' });
    }
    if (existingOrderResult.order) {
      return res.status(200).json({ order: existingOrderResult.order, whatsapp: [], duplicate: true });
    }

    if (!items || !total || !delivery_type) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const originalTotal = typeof total === 'number' ? total : Number(total);
    if (!Number.isFinite(originalTotal)) {
      return res.status(400).json({ error: 'Invalid total amount' });
    }

    // Validate item prices against the current product catalog
    // This prevents orders submitted with stale (outdated) prices from the cart
    if (Array.isArray(items)) {
      for (const item of items) {
        const rawCodigo = typeof item.codigo === 'string' ? item.codigo : '';
        const codigoLimpio = rawCodigo.replace(/\s*\|\s*$/, '').trim();
        if (!codigoLimpio) continue; // item without code – skip price check

        const catalogProduct = staticProductos.find(p => p.codigo === codigoLimpio);
        if (!catalogProduct) continue; // unknown product – let it pass (will be visible in order)

        if (catalogProduct.enabled === false) {
          return res.status(400).json({
            error: `El producto "${item.nombre ?? codigoLimpio}" ya no está disponible. Por favor actualiza tu carrito.`,
          });
        }

        const expectedPrice = catalogProduct.valor;
        const sentPrice = typeof item.valor === 'number' ? item.valor : Number(item.valor);
        if (Number.isFinite(sentPrice) && sentPrice !== expectedPrice) {
          console.warn(
            `[orders] Price mismatch for "${codigoLimpio}": client sent ${sentPrice}, catalog has ${expectedPrice}`
          );
          return res.status(400).json({
            error: `El precio de "${item.nombre ?? codigoLimpio}" ha cambiado. Por favor revisa la carta actualizada, vacía tu carrito e intenta nuevamente.`,
          });
        }
      }
    }

    // Map delivery_type to smallint expected by DB: 0 = retiro, 1 = delivery
    let deliveryTypeValue: number | null = null;
    if (typeof delivery_type === 'string') {
      if (delivery_type === 'delivery') deliveryTypeValue = 1;
      else if (delivery_type === 'retiro') deliveryTypeValue = 0;
      else {
        // try numeric parse
        const n = Number(delivery_type);
        deliveryTypeValue = Number.isInteger(n) ? n : null;
      }
    } else if (typeof delivery_type === 'number') {
      deliveryTypeValue = delivery_type;
    }

    if (deliveryTypeValue === null) return res.status(400).json({ error: 'Invalid delivery_type' });

    if (deliveryTypeValue === 1) {
      const now = new Date();
      const localNow = new Date(now.toLocaleString('en-US', { timeZone: DELIVERY_TIME_ZONE }));
      const day = localNow.getDay();
      const hour = localNow.getHours();
      const isWeekday = day >= 1 && day <= 5;

      if (isWeekday && hour < DELIVERY_START_HOUR) {
        return res.status(400).json({ error: WEEKDAY_DELIVERY_MESSAGE });
      }

      if (originalTotal < DELIVERY_MIN_TOTAL) {
        return res.status(400).json({ error: `El monto mínimo para delivery es ${fmt(DELIVERY_MIN_TOTAL)}.` });
      }
    }

    // Antes de insertar, validar cupón si es provisto
    const normalizedCoupon = typeof coupon_code === 'string' ? coupon_code.trim().toUpperCase() : null;
    const discountableBase = deliveryTypeValue === 1 ? Math.max(0, originalTotal - COSTO_DELIVERY) : originalTotal;
  let finalTotal = originalTotal;
  let appliedCoupon: { id: number | null; code: string; type: 'manual' | 'birthday' | 'promo-day'; percent?: number; amount?: number } | null = null;
  let appliedGiftCard: { id: number; code: string; amountUsed: number; remainingAfter: number } | null = null;
  let discountAmount = 0;
  let discountLabel: string | null = null;
    if (normalizedCoupon === MASUSHI_DAY_CODE) {
      try {
        if (!isMasushiDayActive(new Date(), DELIVERY_TIME_ZONE)) {
          return res.status(400).json({ error: 'Código expirado, válido el 18 de junio.' });
        }

        if (deliveryTypeValue !== 0) {
          return res.status(400).json({ error: `${MASUSHI_DAY_CODE} aplica solo para retiro en local.` });
        }

        const { count: usageCount, error: usageErr } = await supabaseAdmin
          .from('promo_code_usages')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', userId)
          .eq('promo_code', MASUSHI_DAY_CODE);

        if (usageErr) {
          if (usageErr.code === '42P01') {
            return res.status(500).json({ error: 'Falta la migración de promo_code_usages para validar MASUSHIDAY.' });
          }
          throw usageErr;
        }
        if ((usageCount ?? 0) > 0) {
          return res.status(400).json({ error: `Ya utilizaste el cupón ${MASUSHI_DAY_CODE} en tu cuenta.` });
        }

        const promoDiscount = Math.max(0, Math.round(discountableBase * MASUSHI_DAY_PERCENT / 100));
        finalTotal = Math.max(0, originalTotal - promoDiscount);
        discountLabel = `Cupón ${MASUSHI_DAY_CODE} (${MASUSHI_DAY_PERCENT}% desc)`;
        appliedCoupon = { id: null, code: MASUSHI_DAY_CODE, type: 'promo-day', percent: MASUSHI_DAY_PERCENT };
      } catch (error) {
        console.error('Error validating MASUSHIDAY coupon:', error);
        return res.status(500).json({ error: 'Error validando el cupón MASUSHIDAY' });
      }
    } else if (normalizedCoupon === BIRTHDAY_COUPON_CODE) {
      try {
        const eligibility = await computeBirthdayEligibility(userId);
        if (!eligibility.eligibleNow) {
          return res.status(400).json({ error: 'No cumples con los requisitos para el descuento de cumpleaños' });
        }
        const birthdayDiscount = Math.max(0, Math.round(discountableBase * eligibility.discountPercent / 100));
        finalTotal = Math.max(0, originalTotal - birthdayDiscount);
        discountLabel = `Descuento cumpleaños (${eligibility.discountPercent}%)`;
        appliedCoupon = { id: null, code: BIRTHDAY_COUPON_CODE, type: 'birthday', percent: eligibility.discountPercent };
      } catch (error) {
        console.error('Error validating birthday coupon:', error);
        return res.status(500).json({ error: 'Error validando el cupón de cumpleaños' });
      }
    } else if (normalizedCoupon) {
      try {
        const { data: coupons, error: couponErr } = await supabaseAdmin
          .from('discount_codes')
          .select('*')
          .eq('code', normalizedCoupon)
          .eq('user_id', userId)
          .limit(1);

        if (couponErr) throw couponErr;

        const coupon = coupons && coupons[0];
        const now = new Date();
        if (!coupon || coupon.used) {
          return res.status(400).json({ error: 'Cupón inválido o ya usado' });
        }
        if (coupon.expires_at && new Date(coupon.expires_at) < now) {
          return res.status(400).json({ error: 'Cupón expirado' });
        }

        if (typeof coupon.percent === 'number') {
          finalTotal = Math.max(0, Math.round(originalTotal * (100 - coupon.percent) / 100));
        } else if (typeof coupon.amount === 'number') {
          finalTotal = Math.max(0, originalTotal - coupon.amount);
        }

        const percent = typeof coupon.percent === 'number' ? coupon.percent : undefined;
        const amount = typeof coupon.amount === 'number' ? coupon.amount : undefined;
        const labelSuffix = percent != null ? ` (${percent}% desc)` : '';
        discountLabel = `Cupón ${coupon.code}${labelSuffix}`;
        appliedCoupon = { id: coupon.id, code: coupon.code, type: 'manual', percent, amount };
      } catch (e) {
        console.error('Error validating coupon:', e);
        return res.status(500).json({ error: 'Error validating coupon' });
      }
    }

    discountAmount = Math.max(0, originalTotal - finalTotal);
    if (discountAmount <= 0) {
      discountAmount = 0;
      discountLabel = null;
    }

    // Gift card (se aplica después del cupón de cumpleaños/manual)
    const normalizedGiftCode = typeof gift_card_code === 'string' ? gift_card_code.trim().toUpperCase() : null;
    if (normalizedGiftCode) {
      try {
        const { data: card, error: gcErr } = await supabaseAdmin
          .from('gift_cards')
          .select('*')
          .eq('code', normalizedGiftCode)
          .maybeSingle();

        if (gcErr) throw gcErr;
        if (!card) {
          return res.status(400).json({ error: 'Gift card no encontrada' });
        }

        if (card.status === 'pending') return res.status(400).json({ error: 'Gift card aún no activada por admin' });
        if (card.status === 'disabled') return res.status(400).json({ error: 'Gift card desactivada' });
        if (card.amount_remaining <= 0 || card.status === 'exhausted') return res.status(400).json({ error: 'Gift card agotada' });

        // Asegurar que la gift card quede asociada a la primera cuenta que la use
        if (!card.claimed_by_user_id) {
          const { data: claimed, error: claimErr } = await supabaseAdmin
            .from('gift_cards')
            .update({ claimed_by_user_id: userId, claimed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
            .eq('id', card.id)
            .is('claimed_by_user_id', null)
            .select('*')
            .maybeSingle();

          if (claimErr) throw claimErr;
          if (claimed) {
            Object.assign(card, claimed);
          } else {
            const { data: refetched } = await supabaseAdmin
              .from('gift_cards')
              .select('*')
              .eq('id', card.id)
              .maybeSingle();
            if (refetched?.claimed_by_user_id && refetched.claimed_by_user_id !== userId) {
              return res.status(400).json({ error: 'Este código ya se asoció a otra cuenta' });
            }
            Object.assign(card, refetched || {});
          }
        } else if (card.claimed_by_user_id !== userId) {
          return res.status(400).json({ error: 'Este código ya se asoció a otra cuenta' });
        }

        const giftUse = Math.min(finalTotal, card.amount_remaining);
        finalTotal = Math.max(0, finalTotal - giftUse);
        appliedGiftCard = {
          id: card.id,
          code: card.code,
          amountUsed: giftUse,
          remainingAfter: Math.max(0, card.amount_remaining - giftUse),
        };
      } catch (e) {
        console.error('Error validating gift card:', e);
        return res.status(500).json({ error: 'Error validando gift card' });
      }
    }

    const { data, error } = await supabase
      .from('orders')
      .insert({
        user_id: userId,
        idempotency_key: idempotencyKey,
        items,
        total: finalTotal,
        delivery_type: deliveryTypeValue,
        address: address || null,
        ...(process.env.ADMIN_ORDER_ALERTS_ENABLED === 'true' ? { admin_order_details: {
          customer_name: typeof customer?.name === 'string' ? customer.name.trim() : '',
          customer_phone: typeof customer?.phone === 'string' ? customer.phone.trim() : '',
          payment_method: typeof payment_method === 'string' ? payment_method : null,
          pagar_con: payment_method === 'efectivo' && pagar_con ? pagar_con : null,
          extras: typeof req.body.extras === 'string' ? req.body.extras : '',
          extras_detalle: req.body.extrasDetalle ?? null,
          observations: typeof req.body.observaciones === 'string' ? req.body.observaciones : '',
          discount_label: discountLabel,
          discount_amount: discountAmount,
          gift_card_amount: appliedGiftCard?.amountUsed ?? 0,
        } } : {}),
      })
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        const duplicateOrderResult = await findExistingOrder();
        if (duplicateOrderResult.error) {
          return res.status(500).json({ error: 'Could not verify whether this order was already submitted' });
        }
        if (duplicateOrderResult.order) {
          return res.status(200).json({ order: duplicateOrderResult.order, whatsapp: [], duplicate: true });
        }
      }
      return res.status(500).json({ error: error.message });
    }

    const mode: 'delivery' | 'retiro' = delivery_type === 'delivery' ? 'delivery' : 'retiro';
    const pickupLabel = process.env.STORE_PICKUP_LABEL || 'Retiro en local Masushi';
    const deliveryFallback = process.env.STORE_DELIVERY_FALLBACK || 'Dirección de entrega';
    
    // Construir dirección con método de pago en negrita y entre paréntesis si es delivery
    const customerAddress = (address && String(address).trim()) || (mode === 'delivery' ? deliveryFallback : pickupLabel);
    let direccionResolved = customerAddress;
    if (mode === 'delivery' && payment_method) {
      const metodoPagoLabel = paymentLabel(payment_method);
      let pagoInfo = metodoPagoLabel;
      
      // Si es efectivo y tiene monto con el que paga, agregar esa información
      if (payment_method === 'efectivo' && pagar_con) {
        const montoPago = typeof pagar_con === 'number' ? pagar_con : Number(pagar_con);
        if (!isNaN(montoPago) && montoPago > 0) {
          pagoInfo = `${metodoPagoLabel} - Paga con: ${fmt(montoPago)}`;
        }
      }
      
      direccionResolved = `${direccionResolved} *(_${pagoInfo}_)*`;
    }

    // Build template variables and send notifications to the local.
    const whatsappResults: Array<{ target: string; type: 'template-local'; result: unknown } | { warning: string }> = [];
    let customerName = '';
    try {
      // Prefer server-side profile values when available (safer than trusting client payload)
      let customerPhoneRaw = '';
      try {
        const { data: profileData, error: profileErr } = await supabaseAdmin
          .from('profiles')
          .select('full_name, phone, apellido_paterno, apellido_materno')
          .eq('id', userId)
          .single();

        if (!profileErr && profileData) {
          const fullName = (profileData as any).full_name || '';
          const apellidoPaterno = (profileData as any).apellido_paterno || '';
          const apellidoMaterno = (profileData as any).apellido_materno || '';

          customerName = buildFullName(fullName, apellidoPaterno, apellidoMaterno);
          
          customerPhoneRaw = (profileData as any).phone || '';
        }
      } catch (e) {
        console.warn('Could not fetch profile for user', userId, e);
      }

      // Allow client to override if profile lacks phone/name (but prefer DB values)
      if (!customerName && customer?.name) customerName = customer.name;
      if (!customerPhoneRaw && customer?.phone) customerPhoneRaw = customer.phone;
      const phoneNormalized = normalizePhone(customerPhoneRaw);

      const pickFirstString = (...values: unknown[]) => {
        for (const value of values) {
          if (typeof value === 'string' && value.trim()) {
            return value;
          }
        }
        return '';
      };

      const detalle = Array.isArray(items)
        ? items.map((it: unknown) => {
            const item = it as { nombre?: unknown; codigo?: unknown; cantidad?: unknown; valor?: unknown };
            const nombre = typeof item.nombre === 'string' ? item.nombre : (typeof item.codigo === 'string' ? String(item.codigo) : '');
            const cantidad = typeof item.cantidad === 'number' ? item.cantidad : 1;
            const valor = typeof item.valor === 'number' ? item.valor : '';
            return `${nombre || ''} x${cantidad} - $${valor}`;
          }).join('\n')
        : '';

  const totalResolved = typeof data.total === 'number' ? data.total : finalTotal;
  const totalText = (() => {
    const base = fmt(totalResolved);
    const pieces: string[] = [];
    if (discountAmount > 0) pieces.push(`${discountLabel ?? 'Descuento'}: -${fmt(discountAmount)}`);
    if (appliedGiftCard?.amountUsed) pieces.push(`Gift card ${appliedGiftCard.code}: -${fmt(appliedGiftCard.amountUsed)}`);
    return pieces.length ? `${base} (${pieces.join(' · ')})` : base;
  })();

      const cleanCode = (raw: unknown) => {
        if (typeof raw !== 'string') return '---';
        const trimmed = raw.trim();
        if (!trimmed) return '---';
        
        // Caso especial: Promo handrolls mantiene 4 dígitos
        if (trimmed === '0057') return '0057';
        
        // Por defecto, extraer 3 dígitos (ej: 041, 052)
        const match = trimmed.match(/\d{3}/);
        return match ? match[0] : trimmed.replace(/\|/g, '').trim() || '---';
      };

      const normalizeObservation = (raw: unknown) => {
        if (typeof raw !== 'string') return '';
        return raw
          .replace(/\b(de|en|con)\s+/gi, '')
          .replace(/\s*\bextra\b/gi, '')
          .replace(/\s+/g, ' ')
          .trim();
      };

      // Formatear precio para WhatsApp sin espacios (evita que se rompa la línea)
      const fmtWhatsApp = (n: number): string => {
        const formatted = fmt(n); // Usa el formato normal: "$ 19.800"
        return formatted.replace(/\s+/g, ''); // Quita espacios: "$19.800"
      };

      const extractBeverageFlavor = (nombre: string): string => {
        if (!nombre) return '';
        
        const lower = nombre.toLowerCase();
        
        // Mapeo de sabores/variantes comunes
        if (lower.includes('zero')) return 'Zero';
        if (lower.includes('original')) return 'Original';
        if (lower.includes('mango')) return 'Mango';
        if (lower.includes('piña') || lower.includes('pina')) {
          if (lower.includes('coco')) return 'Piña-Coco';
          return 'Piña';
        }
        if (lower.includes('sandía') || lower.includes('sandia')) return 'Sandía';
        if (lower.includes('uva')) return 'Uva';
        if (lower.includes('sprite')) return 'Sprite';
        if (lower.includes('verde')) return 'Verde';
        if (lower.includes('1.5') || lower.includes('litro')) return '1.5L';
        
        // Si no encuentra un sabor específico, intentar extraer la primera palabra relevante
        const palabras = nombre.split(' ');
        if (palabras.length >= 2) {
          // Buscar la palabra que no sea "Coca", "Cola", "Arizona", "Jumex", "Monster", "lata", "botella"
          const ignore = ['coca', 'cola', 'arizona', 'jumex', 'monster', 'lata', 'botella', 'ml', 'nectar', 'bebida', 'jugo'];
          for (const palabra of palabras) {
            const p = palabra.toLowerCase();
            if (!ignore.includes(p) && p.length > 2) {
              return palabra;
            }
          }
        }
        
        return '';
      };

      // Configuración para Redmi Note 11 (basado en pruebas reales)
      // Pruebas confirmadas: 65 guiones, 35 letras minúsculas, 29 letras mayúsculas
      const CHARS_PER_LINE = 65; // Línea base usando guiones
      
      const padLine = (text: string, charsPerLine = CHARS_PER_LINE, filler = '-') => {
        const normalized = text.replace(/\s+/g, ' ').trim();
        if (!normalized) return filler.repeat(charsPerLine);

        // Calcular el "peso" visual de cada carácter basado en pruebas reales
        // 65 guiones = 1 línea → 1 guion = 1 unidad
        // 35 minúsculas = 1 línea → 1 minúscula = 65/35 = 1.857 unidades
        // 29 mayúsculas = 1 línea → 1 mayúscula = 65/29 = 2.241 unidades
        let visualWeight = 0;
        for (const char of normalized) {
          if (char === '-' || char === '_') {
            visualWeight += 1.0; // Guion = unidad base
          } else if (char === ' ') {
            visualWeight += 0.8; // Espacios un poco menos
          } else if (/[*|:]/.test(char)) {
            visualWeight += 1.0; // Símbolos delgados
          } else if (/[a-z0-9ñáéíóúü]/.test(char)) {
            visualWeight += 1.857; // Minúsculas (65/35)
          } else if (/[A-ZÑÁÉÍÓÚÜ]/.test(char)) {
            visualWeight += 2.241; // Mayúsculas (65/29)
          } else if (/[(),.$]/.test(char)) {
            visualWeight += 1.2; // Puntuación
          } else {
            visualWeight += 1.857; // Otros caracteres = minúsculas por defecto
          }
        }

        // Calcular cuántas líneas necesitamos
        const linesNeeded = Math.ceil(visualWeight / charsPerLine);
        // Margen proporcional: 8-10% menos para evitar exceso de guiones
        // Esto deja espacio para el • y evita que se pase
        const targetWeight = (charsPerLine * linesNeeded) * 0.92;

        // Rellenar con guiones hasta completar las líneas necesarias
        let result = normalized;
        const fillerWeight = 1.0; // Peso del guion
        while (visualWeight + fillerWeight <= targetWeight) {
          result += filler;
          visualWeight += fillerWeight;
        }

        // Agregar separador pegado (sin espacio) para evitar saltos de línea
        return result + '•';
      };

      const formatLine = (parts: string[]) => parts.filter(Boolean).join(' | ').replace(/\s{2,}/g, ' ').trim();

      const normalizeArmaloSegment = (segment: string) => {
        const cleaned = segment.replace(/\s{2,}/g, ' ').trim();
        if (!cleaned) return '';

        const replacements: Array<{ regex: RegExp; label: string }> = [
          { regex: /^P:\s*/i, label: 'Prot' },
          { regex: /^A:\s*/i, label: 'Acomp' },
          { regex: /^E:\s*/i, label: 'Env' },
          { regex: /^Prot\b[:\s]*/i, label: 'Prot' },
          { regex: /^Acomp\b[:\s]*/i, label: 'Acomp' },
          { regex: /^Env\b[:\s]*/i, label: 'Env' },
        ];

        for (const { regex, label } of replacements) {
          if (regex.test(cleaned)) {
            const value = cleaned.replace(regex, '').replace(/^[:\s]+/, '').trim();
            return value ? `${label}: ${value}` : `${label}: -`;
          }
        }

        return cleaned;
      };

      const localProductLines = Array.isArray(items)
        ? (items as unknown[])
            // Ordenar: productos normales primero, "Ármalo a tu gusto" al final
            .sort((a, b) => {
              const aIsArmalo = a && typeof a === 'object' && (
                // Buscar por opcion.id que empiece con 'armalo:'
                ((a as any).opcion && typeof (a as any).opcion === 'object' && typeof (a as any).opcion.id === 'string' && String((a as any).opcion.id).startsWith('armalo:')) ||
                // O buscar por nombre del producto
                (typeof (a as any).nombre === 'string' && String((a as any).nombre).toLowerCase().includes('ármalo a tu gusto'))
              );
              const bIsArmalo = b && typeof b === 'object' && (
                // Buscar por opcion.id que empiece con 'armalo:'
                ((b as any).opcion && typeof (b as any).opcion === 'object' && typeof (b as any).opcion.id === 'string' && String((b as any).opcion.id).startsWith('armalo:')) ||
                // O buscar por nombre del producto
                (typeof (b as any).nombre === 'string' && String((b as any).nombre).toLowerCase().includes('ármalo a tu gusto'))
              );
              
              // Si a es "Ármalo a tu gusto" y b no, a va después (return 1)
              if (aIsArmalo && !bIsArmalo) return 1;
              // Si b es "Ármalo a tu gusto" y a no, a va antes (return -1)
              if (!aIsArmalo && bIsArmalo) return -1;
              // Si ambos son del mismo tipo, mantener orden original
              return 0;
            })
            .map((raw: unknown) => {
              if (!raw || typeof raw !== 'object') return '';
              const entry = raw as {
                codigo?: unknown;
                nombre?: unknown;
                cantidad?: unknown;
                valor?: unknown;
                opcion?: { id?: unknown; label?: unknown } | null;
              };

              const code = cleanCode(entry.codigo);
              const nombre = typeof entry.nombre === 'string' ? entry.nombre : '';
              const quantityRaw = typeof entry.cantidad === 'number' ? entry.cantidad : Number(entry.cantidad);
              const quantity = Number.isFinite(quantityRaw) && quantityRaw > 0 ? quantityRaw : 1;
              const unitRaw = typeof entry.valor === 'number' ? entry.valor : Number(entry.valor);
              const unitPrice = Number.isFinite(unitRaw) ? unitRaw : 0;
              const lineTotal = unitPrice * quantity;
              const pricePart = Number.isFinite(lineTotal) && lineTotal > 0 ? fmtWhatsApp(lineTotal) : '';

              const optionLabel = entry.opcion && typeof entry.opcion === 'object' && typeof (entry.opcion as any).label === 'string'
                ? String((entry.opcion as any).label)
                : '';

              const isArmalo = entry.opcion && typeof entry.opcion === 'object' && typeof (entry.opcion as any).id === 'string'
                ? String((entry.opcion as any).id).startsWith('armalo:')
                : false;

              // Para bebidas/jugos (códigos 83-89), extraer solo el sabor del nombre
              const isBeverage = code && /^8[3-9]$/.test(code); // Códigos 83-89
              const observation = !isArmalo 
                ? (isBeverage ? extractBeverageFlavor(nombre) : normalizeObservation(optionLabel)) 
                : '';
              
              // Construir líneas de forma inteligente según complejidad
              if (isArmalo) {
                // Producto "Arma tu roll" - formato en una línea con separadores
                const label = typeof optionLabel === 'string' ? optionLabel : '';
                const segments = label.split('·').map((seg) => seg.trim()).filter(Boolean);
                const normalizedSegments = segments.length ? segments : (label.trim() ? [label.trim()] : []);
                
                // Agrupar por tipo (Prot, Acomp, Env)
                const prots: string[] = [];
                const acomps: string[] = [];
                const envs: string[] = [];
                
                normalizedSegments.forEach((segment) => {
                  const formatted = normalizeArmaloSegment(segment);
                  if (!formatted) return;
                  
                  if (formatted.startsWith('Prot:')) {
                    prots.push(formatted.replace('Prot:', '').trim());
                  } else if (formatted.startsWith('Acomp:')) {
                    acomps.push(formatted.replace('Acomp:', '').trim());
                  } else if (formatted.startsWith('Env:')) {
                    envs.push(formatted.replace('Env:', '').trim());
                  }
                });

                // Construir todo en UNA línea con separadores
                const parts: string[] = [`*Cod:${code}*`, `x${quantity}`];
                
                if (prots.length > 0) {
                  parts.push(`Prot: ${prots.join('+')}`);
                }
                if (acomps.length > 0) {
                  parts.push(`Acomp: ${acomps.join('+')}`);
                }
                if (envs.length > 0) {
                  parts.push(`Env: ${envs.join('+')}`);
                }
                if (pricePart) {
                  parts.push(`Total:${pricePart}`);
                }
                
                // Sin padding para evitar límite de 1024 caracteres de WhatsApp
                return formatLine(parts);

              } else {
                // Todos los productos (con o sin observación) usan formato uniforme
                const lineParts: string[] = [`*Cod:${code}*`, `x${quantity}`];
                
                // SIEMPRE incluir campo Obs: (vacío si no hay observación)
                lineParts.push(`Obs:(${observation || ''})`);
                
                if (pricePart) lineParts.push(`Total:${pricePart}`);
                
                // Con padding para completar líneas y separar productos visualmente
                const fullLine = formatLine(lineParts);
                return fullLine ? padLine(fullLine) : '';
              }
            })
            .filter(Boolean)
        : [];

      const detailSections: string[] = [];
      if (localProductLines.length) {
        // Los productos ya están formateados, no agregar separador adicional
        detailSections.push(...localProductLines);
      } else {
        detailSections.push('Sin productos registrados');
      }
      if (discountAmount > 0) {
        const discountLine = `${discountLabel ?? 'Descuento aplicado'}: -${fmt(discountAmount)}`;
        detailSections.push('', discountLine);
      }

      if (appliedGiftCard && appliedGiftCard.amountUsed > 0) {
        const giftLine = `Gift card ${appliedGiftCard.code}: -${fmt(appliedGiftCard.amountUsed)} (resto ${fmt(appliedGiftCard.remainingAfter)})`;
        detailSections.push('', giftLine);
      }

      const localDetailText = detailSections.join('\n').replace(/\n{3,}/g, '\n\n').trim();

      let extrasText = '';
      // Priorizar el formato detallado si está disponible
      if (req.body?.extrasDetalle) {
        const det = req.body.extrasDetalle;
        const lines: string[] = [];
        
        // Salsas
        if (det.soya > 0 || det.teriyaki > 0) {
          if (det.soya > 0) lines.push(`Soya: ${det.soya}`);
          if (det.teriyaki > 0) lines.push(`Teriyaki: ${det.teriyaki}`);
        } else {
          lines.push('Sin Soya/Teriyaki');
        }
        
        // Jengibre/Wasabi (máximo 1 de cada uno gratis)
        if (det.jengibreGratis > 0 || det.wasabiGratis > 0) {
          if (det.jengibreGratis > 0) lines.push(`Jengibre: Sí`);
          if (det.wasabiGratis > 0) lines.push(`Wasabi: Sí`);
        } else {
          lines.push('Jengibre: No | Wasabi: No');
        }
        
        // Palitos
        if (det.palitosGratis > 0) lines.push(`Palitos: ${det.palitosGratis}`);
        if (det.palitosExtra > 0) lines.push(`Palitos extra: ${det.palitosExtra}`);
        if (det.ayudaPalitos > 0) lines.push(`Ayuda palitos: ${det.ayudaPalitos}`);
        
        extrasText = lines.join(' | ');
      } else if (typeof req.body?.extras === 'string') {
        extrasText = req.body.extras;
      } else if (Array.isArray(req.body?.extras)) {
        extrasText = req.body.extras
          .map((entry: unknown) =>
            typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean' ? String(entry) : ''
          )
          .filter(Boolean)
          .join('\n');
      } else if (typeof req.body?.extrasText === 'string') {
        extrasText = req.body.extrasText;
      } else if (typeof req.body?.extra_text === 'string') {
        extrasText = req.body.extra_text;
      }

      const observationsText = pickFirstString(
        req.body?.observaciones,
        req.body?.observations,
        req.body?.observation,
        req.body?.notes,
        req.body?.note,
        customer?.observacion,
        customer?.observations,
        customer?.observation,
        customer?.notes,
        customer?.note
      );

      // Debug: verificar observaciones
      console.log('[DEBUG orders.ts] observationsText:', observationsText);
      console.log('[DEBUG orders.ts] req.body.observaciones:', req.body?.observaciones);

      const localNotify = await notifyLocalNewOrder({
        orderId: data.id,
        customerName: `*${customerName}*`, // Nombre en negrita
        customerPhone: phoneNormalized || customerPhoneRaw || '',
        address: direccionResolved,
        detail: localDetailText || detalle,
        totalLabel: totalText,
        extras: extrasText,
        observations: observationsText,
      });

      try {
        await saveOrderSendResult(data.id, 'skipped' in localNotify
          ? { status: 'skipped' }
          : {
              status: localNotify.result.ok ? 'accepted' : 'rejected',
              httpStatus: localNotify.result.status,
              body: localNotify.result.body,
            });
      } catch (error) {
        console.error('[orders] Failed to save local WhatsApp delivery diagnostics', error);
        whatsappResults.push({ warning: 'Could not save WhatsApp delivery diagnostics' });
      }

      if ('skipped' in localNotify) {
        console.error('[orders] Local WhatsApp notification skipped:', localNotify.reason);
        whatsappResults.push({ warning: `Local WhatsApp skipped: ${localNotify.reason}` });
      } else {
        if (!localNotify.result.ok) {
          console.error('[orders] Local WhatsApp notification failed for order', data.id, localNotify.result.status);
        }
        whatsappResults.push({ target: localNotify.target, type: 'template-local', result: localNotify.result });
      }
    } catch (e) {
      console.error('Error sending WhatsApp notifications', e);
      whatsappResults.push({ warning: `Error sending WhatsApp notifications: ${e instanceof Error ? e.message : String(e)}` });
      try {
        await saveOrderSendResult(data.id, { status: 'exception' });
      } catch (error) {
        console.error('[orders] Failed to save local WhatsApp delivery diagnostics', error);
        whatsappResults.push({ warning: 'Could not save WhatsApp delivery diagnostics' });
      }
    }

    let emailStatus: 'sent' | 'failed' = 'failed';
    try {
      let orderCount: number | null = null;
      try {
        const { data: countProfile, error: countProfileError } = await supabaseAdmin
          .from('profiles')
          .select('legacy_order_count')
          .eq('id', userId)
          .maybeSingle();
        if (countProfileError) throw countProfileError;
        if (!countProfile) throw new Error('Customer profile not found');
        const legacyCount = countProfile.legacy_order_count ?? 0;
        const count = await getCustomerOrderCount(userId, legacyCount);
        if (count < 1) throw new Error('New order missing from customer order count');
        orderCount = count;
      } catch (error) {
        console.error('[orders] Failed to count customer orders for order', data.id, error);
      }

      await sendOrderConfirmation(user.email, {
        orderCount,
        customerName,
        address: customerAddress,
        deliveryType: mode,
      }, sendEmail);
      emailStatus = 'sent';
    } catch (error) {
      console.error('[orders] Failed to send customer confirmation email for order', data.id, error);
    }

    // Si se aplicó gift card, descontar saldo y registrar uso
    if (appliedGiftCard && data?.id) {
      try {
        const nowIso = new Date().toISOString();
        const nextStatus = appliedGiftCard.remainingAfter <= 0 ? 'exhausted' : 'active';
        await supabaseAdmin
          .from('gift_cards')
          .update({ amount_remaining: appliedGiftCard.remainingAfter, status: nextStatus, updated_at: nowIso })
          .eq('id', appliedGiftCard.id);

        await supabaseAdmin
          .from('gift_card_usages')
          .insert({
            gift_card_id: appliedGiftCard.id,
            order_id: data.id,
            user_id: userId,
            amount_used: appliedGiftCard.amountUsed,
            used_at: nowIso,
          });
      } catch (e) {
        console.error('Error updating gift card after order:', e);
      }
    }

    // Si se aplicó un cupón, marcarlo como usado y referenciar el pedido
    if (appliedCoupon?.type === 'manual' && appliedCoupon.id && data?.id) {
      try {
        await supabaseAdmin
          .from('discount_codes')
          .update({ used: true, used_at: new Date().toISOString(), used_by_order_id: data.id })
          .eq('id', appliedCoupon.id);
      } catch (e) {
        console.error('Error marking coupon used:', e);
      }
    }

    if (appliedCoupon?.type === 'promo-day' && data?.id) {
      try {
        await supabaseAdmin
          .from('promo_code_usages')
          .insert({
            user_id: userId,
            promo_code: appliedCoupon.code,
            order_id: data.id,
            discount_percent: appliedCoupon.percent ?? null,
            used_at: new Date().toISOString(),
          });
      } catch (e) {
        console.error('Error saving promo usage:', e);
      }
    }

    // Contar pedidos del usuario en el mes actual
    try {
      const now = new Date();
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
      const startOfNextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();

      const { data: monthData, count, error: countErr } = await supabase
        .from('orders')
        .select('id', { count: 'exact' })
        .eq('user_id', userId)
        .gte('created_at', startOfMonth)
        .lt('created_at', startOfNextMonth);

      if (countErr) console.error('Error counting monthly orders:', countErr);

      const ordersThisMonth = typeof count === 'number' ? count : (Array.isArray(monthData) ? monthData.length : 0);

      // Si justo alcanzó 7 pedidos este mes, generar código y enviarlo por correo
      if (ordersThisMonth === 7) {
        try {
          const generateCode = (len = 8) => {
            const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
            let s = '';
            for (let i = 0; i < len; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
            return s;
          };

          let newCode = generateCode(8);
          // asegurar unicidad simple (re-intentar si existe)
          let attempts = 0;
          while (attempts < 5) {
            const { data: existing } = await supabaseAdmin.from('discount_codes').select('id').eq('code', newCode).limit(1);
            if (!existing || existing.length === 0) break;
            newCode = generateCode(8);
            attempts++;
          }

          // insertar código (10% por defecto, expira en 30 días)
          const expiresAt = new Date();
          expiresAt.setDate(expiresAt.getDate() + 30);

          const { data: insertedCode, error: insertErr } = await supabaseAdmin
            .from('discount_codes')
            .insert({ user_id: userId, code: newCode, percent: 10, single_use: true, expires_at: expiresAt.toISOString() })
            .select()
            .single();

          if (insertErr) throw insertErr;

          // Enviar correo al usuario con el código
          const userEmail = user.email;
          if (userEmail) {
            const subject = '¡Gracias! Aquí está tu código de descuento';
            const html = `<p>¡Felicitaciones! Has completado 7 pedidos este mes. Aquí tienes un código de descuento del 10% para tu próxima compra:</p>
<h2 style="font-family:monospace;">${newCode}</h2>
<p>Este código es de uso único y está vinculado a tu cuenta. Expira en 30 días.</p>`;
            try {
              await sendEmail(userEmail, subject, html, `Tu código: ${newCode}`);
            } catch (e) {
              console.error('Error sending discount email:', e);
            }
          }
        } catch (e) {
          console.error('Error generating/sending discount code:', e);
        }
      }
    } catch (e) {
      console.error('Error checking monthly orders:', e);
    }

    return res.status(200).json({ order: data, whatsapp: whatsappResults, email: { status: emailStatus } });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
