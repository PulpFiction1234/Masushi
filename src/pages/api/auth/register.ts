import type { NextApiRequest, NextApiResponse } from 'next';
import supabaseAdmin from '@/server/supabase';
import createAndSendCustomVerification from '@/server/customVerification';
import { buildFullName } from '@/utils/name';
import { ensureSupabasePassword } from '@/utils/strings';
import { isValidBirthday } from '@/utils/birthday';

const attemptVerificationSend = async (userId: string, email: string) => {
  const normalized = email.trim().toLowerCase();
  try {
    const { error: resendErr } = await supabaseAdmin.auth.resend({ type: 'signup', email: normalized });
    if (!resendErr) {
      console.log('[register] Supabase resend succeeded', { userId });
      return { method: 'supabase' as const };
    }
    console.warn('[register] Supabase resend reported error, using fallback', resendErr);
  } catch (resendCatch) {
    console.warn('[register] Supabase resend threw, using fallback', resendCatch);
  }

  const fallback = await createAndSendCustomVerification(userId, normalized);
  console.log('[register] custom verification dispatched', { userId, expires_at: fallback.expiresAt.toISOString() });
  return { method: 'custom' as const, expires_at: fallback.expiresAt.toISOString() };
};

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { email, password, name, phone, apellidoPaterno, apellidoMaterno, birthday } = req.body as {
    email?: string;
    password?: string;
    name?: string;
    phone?: string;
    apellidoPaterno?: string;
    apellidoMaterno?: string;
    birthday?: unknown;
  };

  const normalizedEmail = (email || '').trim().toLowerCase();
  const rawPassword = String(password ?? '').trim();

  if (!normalizedEmail || !rawPassword) {
    return res.status(400).json({ error: 'Email y contraseña son obligatorios' });
  }

  if (!/^\d{4}$/.test(rawPassword)) {
    return res.status(400).json({ error: 'El pin debe tener exactamente 4 dígitos.' });
  }

  if (birthday != null && birthday !== '' && (typeof birthday !== 'string' || !isValidBirthday(birthday))) {
    return res.status(400).json({ error: 'Ingresa una fecha de cumpleaños válida que no sea futura.' });
  }

  const safePassword = ensureSupabasePassword(rawPassword);

  try {
    const saveBirthday = async (userId: string, fullName: string, phoneNumber: string, date: string | null) => {
      if (!date) return;
      const { error: insertError } = await supabaseAdmin.from('profiles').upsert(
        { id: userId, full_name: fullName, phone: phoneNumber, birthday: date },
        { onConflict: 'id', ignoreDuplicates: true },
      );
      if (insertError) throw insertError;

      const { error: updateError } = await supabaseAdmin.from('profiles')
        .update({ birthday: date }).eq('id', userId).is('birthday', null);
      if (updateError) throw updateError;
    };

    const findUserByEmail = async () => {
      let page = 1;
      const perPage = 200;
      while (true) {
        const { data, error } = await supabaseAdmin.auth.admin.listUsers({ perPage, page });
        if (error) throw error;
        const collection = (data as any)?.users ?? data ?? [];
        if (Array.isArray(collection)) {
          const match = collection.find((u: any) => (u?.email || '').toLowerCase() === normalizedEmail);
          if (match) return match;
          if (collection.length < perPage) return null;
        } else {
          return null;
        }
        page += 1;
      }
    };

    const existingUser = await findUserByEmail();

    if (existingUser) {
      if (existingUser?.email_confirmed_at) {
        return res.status(409).json({ error: 'El correo ya está registrado y verificado' });
      }

      // Construir nombre completo de forma segura evitando duplicados
      const nombreCompleto = buildFullName(name?.trim() || '', apellidoPaterno?.trim() || '', apellidoMaterno?.trim() || '') || 'Usuario';
      const savedBirthday = typeof existingUser.user_metadata?.registration_birthday === 'string'
        && isValidBirthday(existingUser.user_metadata.registration_birthday)
        ? existingUser.user_metadata.registration_birthday : null;

      const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(existingUser.id, {
        password: safePassword,
        email_confirm: false,
        user_metadata: {
          full_name: nombreCompleto,
          phone: phone || existingUser?.user_metadata?.phone || '',
          apellido_paterno: apellidoPaterno || existingUser?.user_metadata?.apellido_paterno || '',
          apellido_materno: apellidoMaterno || existingUser?.user_metadata?.apellido_materno || '',
          ...(savedBirthday ? { registration_birthday: savedBirthday } : {}),
        },
      });

      if (updateErr) {
        console.error('[register] update existing user error', updateErr);
        return res.status(500).json({ error: 'No pudimos actualizar el usuario existente' });
      }

      await saveBirthday(existingUser.id, nombreCompleto, phone || existingUser?.user_metadata?.phone || '', savedBirthday);
      const verification = await attemptVerificationSend(existingUser.id, existingUser.email || normalizedEmail);

      return res.status(200).json({
        ok: true, userId: existingUser.id, status: 'existing', verification,
        birthdayNotSaved: Boolean(birthday && birthday !== savedBirthday),
      });
    }

    // Construir nombre completo de forma segura evitando duplicados
    const nombreCompleto = buildFullName(name?.trim() || '', apellidoPaterno?.trim() || '', apellidoMaterno?.trim() || '') || 'Usuario';

    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email: normalizedEmail,
      password: safePassword,
      email_confirm: false,
      user_metadata: {
        full_name: nombreCompleto,
        phone: phone || '',
        apellido_paterno: apellidoPaterno || '',
        apellido_materno: apellidoMaterno || '',
        ...(typeof birthday === 'string' && birthday ? { registration_birthday: birthday } : {}),
      },
    });

    if (createErr) {
      console.error('[register] createUser error', createErr);
      return res.status(500).json({ error: createErr.message || String(createErr) });
    }

    const userId = (created as any)?.user?.id || (created as any)?.id || null;
    if (!userId) {
      return res.status(500).json({ error: 'No pudimos crear tu usuario' });
    }

    await saveBirthday(userId, nombreCompleto, phone || '', typeof birthday === 'string' ? birthday : null);
    const verification = await attemptVerificationSend(userId, normalizedEmail);

    return res.status(200).json({ ok: true, userId, status: 'created', verification });
  } catch (err: any) {
    console.error('[register] unexpected error', err);
    return res.status(500).json({ error: 'Error registrando usuario. Intenta nuevamente.' });
  }
}
