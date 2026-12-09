import { useEffect, useRef, useState } from 'react';
import { Palette } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../services/supabaseClient';
import { readThemePreference, saveThemePreference, THEME_METADATA_KEY } from '../services/themePreference';

function browserStorage() {
  try { return window.localStorage; } catch { return undefined; }
}

export function ThemeControl({ user }) {
  const [theme, setTheme] = useState(() => readThemePreference(user, {
    accountMode: isSupabaseConfigured, storage: browserStorage(),
  }));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const scope = user?.id || 'local';
  const scopeRef = useRef(scope);
  const mounted = useRef(false);
  scopeRef.current = scope;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; delete document.documentElement.dataset.theme; };
  }, []);

  useEffect(() => {
    setTheme(readThemePreference(user, { accountMode: isSupabaseConfigured, storage: browserStorage() }));
    setSaving(false);
    setMessage('');
    setFailed(false);
  }, [scope, user?.user_metadata?.[THEME_METADATA_KEY]]);

  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);

  useEffect(() => {
    if (!message || saving || failed) return undefined;
    const timeout = window.setTimeout(() => setMessage(''), 4000);
    return () => window.clearTimeout(timeout);
  }, [message, saving, failed]);

  async function changeTheme(event) {
    const nextTheme = event.target.value;
    if (saving || nextTheme === theme) return;
    const previousTheme = theme;
    const requestedScope = scope;
    setTheme(nextTheme);
    setSaving(true);
    setFailed(false);
    setMessage('Salvando tema…');
    try {
      await saveThemePreference(nextTheme, {
        user, accountMode: isSupabaseConfigured, storage: browserStorage(),
        saveAccountPreference: async data => {
          const { error } = await supabase.auth.updateUser({ data });
          if (error) throw error;
        },
      });
      if (mounted.current && scopeRef.current === requestedScope) {
        setMessage(isSupabaseConfigured ? 'Tema salvo na sua conta.' : 'Tema salvo neste navegador.');
      }
    } catch {
      if (mounted.current && scopeRef.current === requestedScope) {
        setTheme(previousTheme);
        setFailed(true);
        setMessage('Não foi possível salvar o tema. Tente novamente.');
      }
    } finally {
      if (mounted.current && scopeRef.current === requestedScope) setSaving(false);
    }
  }

  return (
    <div className="theme-control">
      <label className="theme-selector">
        <Palette size={16} aria-hidden="true" />
        <span>Tema</span>
        <select aria-label="Tema visual" value={theme} onChange={changeTheme} disabled={saving}>
          <option value="classic">Clássico</option>
          <option value="clean">Clean</option>
        </select>
      </label>
      <span className={`theme-feedback${failed ? ' error' : ''}`} role={failed ? 'alert' : 'status'}>{message}</span>
    </div>
  );
}
