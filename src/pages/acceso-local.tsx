import { useState } from 'react';
import { useRouter } from 'next/router';
import { useSupabaseClient } from '@supabase/auth-helpers-react';
import { getSupabasePasswordCandidates } from '@/utils/strings';

export default function LocalLogin() {
  const router = useRouter();
  const supabase = useSupabaseClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function signIn(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      let authenticated = false;
      for (const candidate of getSupabasePasswordCandidates(password)) {
        const result = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password: candidate });
        if (!result.error && result.data.user) {
          authenticated = true;
          break;
        }
      }
      if (!authenticated) {
        setError('No pudimos iniciar sesión. Revisa tus datos.');
        return;
      }
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user) throw new Error('No se pudo verificar la sesión.');
      const { data: profile, error: profileError } = await supabase
        .from('profiles').select('role, is_admin').eq('id', user.id).maybeSingle();
      if (profileError) throw new Error('No se pudo verificar el acceso. Inténtalo nuevamente.');
      if (!profile || (profile.role !== 'admin' && profile.is_admin !== true)) {
        setError('Esta aplicación es solo para administradores del local.');
        return;
      }
      await router.replace('/admin/pedidos-local');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo iniciar sesión.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#111111] px-5 py-10 text-white">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/web-app-manifest-192x192.png" alt="Masushi" className="mx-auto h-24 w-24 rounded-2xl" />
          <h1 className="mt-4 text-3xl font-bold">Masushi Local</h1>
          <p className="mt-2 text-sm text-neutral-400">Acceso para quienes reciben los pedidos.</p>
        </div>
        <form onSubmit={signIn} className="space-y-4 rounded-3xl border border-white/10 bg-[#1c1c1c] p-6">
          <label className="block text-sm font-medium">
            Correo de administrador
            <input type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)}
              className="mt-2 w-full rounded-xl border border-white/15 bg-[#111111] px-4 py-3 text-white outline-none focus:border-[#d1933e]" />
          </label>
          <label className="block text-sm font-medium">
            Contraseña o PIN
            <input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)}
              className="mt-2 w-full rounded-xl border border-white/15 bg-[#111111] px-4 py-3 text-white outline-none focus:border-[#d1933e]" />
          </label>
          {error && <p role="alert" className="rounded-xl bg-red-950 p-3 text-sm text-red-100">{error}</p>}
          <button type="submit" disabled={busy} className="w-full rounded-xl bg-[#d1933e] px-4 py-3 font-semibold text-black disabled:opacity-50">
            {busy ? 'Ingresando…' : 'Ingresar'}
          </button>
        </form>
      </div>
    </main>
  );
}
