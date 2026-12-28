import type { NextApiRequest, NextApiResponse } from 'next';
import { createPagesServerClient } from '@supabase/auth-helpers-nextjs';
import { localOrderExtrasAndObservations } from '@/server/localOrderDetails';
import { notifyLocalOrderDevices } from '@/server/localOrderPush';
import sendEmail from '@/utils/sendEmail';
import { sendOrderConfirmation } from '@/server/emails/orderConfirmation';
import supabaseAdmin from '@/server/supabase';
import { getCustomerOrderCount } from '@/server/customerOrderCount';
import { buildFullName } from '@/utils/name';
import { normalizePhone } from '@/utils/phone';
import { COSTO_DELIVERY, fmt } from '@/utils/checkout';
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

    let customerName = '';
    let customerPhoneRaw = '';
    try {
      const { data: profileData, error: profileError } = await supabaseAdmin
        .from('profiles')
        .select('full_name, phone, apellido_paterno, apellido_materno')
        .eq('id', userId)
        .single();
      if (profileError) {
        console.error('[orders] Failed to load customer profile', profileError);
      } else if (profileData) {
        customerName = buildFullName(profileData.full_name, profileData.apellido_paterno, profileData.apellido_materno);
        customerPhoneRaw = typeof profileData.phone === 'string' ? profileData.phone.trim() : '';
      }
    } catch (error) {
      console.error('[orders] Failed to load customer profile', error);
    }
    if (!customerName && typeof customer?.name === 'string') customerName = customer.name.trim();
    if (!customerPhoneRaw && typeof customer?.phone === 'string') customerPhoneRaw = customer.phone.trim();

    const { extras: extrasText, observations: observationsText } = localOrderExtrasAndObservations(req.body);
    const phoneNormalized = normalizePhone(customerPhoneRaw);
    const { data, error } = await supabase
      .from('orders')
      .insert({
        user_id: userId,
        idempotency_key: idempotencyKey,
        items,
        total: finalTotal,
        delivery_type: deliveryTypeValue,
        address: address || null,
        local_notification_data: {
          customerName,
          customerPhone: phoneNormalized || customerPhoneRaw,
          paymentMethod: typeof payment_method === 'string' ? payment_method : null,
          payWith: typeof pagar_con === 'number' || typeof pagar_con === 'string' ? pagar_con : null,
          extras: extrasText,
          observations: observationsText,
          discountAmount,
          discountLabel,
          giftCard: appliedGiftCard ? {
            code: appliedGiftCard.code,
            amountUsed: appliedGiftCard.amountUsed,
            remainingAfter: appliedGiftCard.remainingAfter,
          } : null,
        },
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

    const pushNotification = notifyLocalOrderDevices().catch(pushError => {
      console.error('[orders] Failed to send local order notifications',
        pushError instanceof Error ? pushError.name : 'Unknown error');
    });

    const mode: 'delivery' | 'retiro' = delivery_type === 'delivery' ? 'delivery' : 'retiro';
    const pickupLabel = process.env.STORE_PICKUP_LABEL || 'Retiro en local Masushi';
    const deliveryFallback = process.env.STORE_DELIVERY_FALLBACK || 'Dirección de entrega';

    const customerAddress = (address && String(address).trim()) || (mode === 'delivery' ? deliveryFallback : pickupLabel);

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

    await pushNotification;
    return res.status(200).json({ order: data, whatsapp: [], email: { status: emailStatus } });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
