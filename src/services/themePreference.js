export const THEME_METADATA_KEY = 'followuper_theme';
export const DEFAULT_THEME = 'classic';
export const isValidTheme = value => value === 'classic' || value === 'clean';

export function themeStorageKey(userId) {
  return `followuper.theme.v1:${userId || 'local'}`;
}

export function readThemePreference(user, { accountMode, storage } = {}) {
  // Account metadata is authoritative across devices. Never inherit another user's local theme.
  if (accountMode) {
    const value = user?.user_metadata?.[THEME_METADATA_KEY];
    return isValidTheme(value) ? value : DEFAULT_THEME;
  }
  try {
    const value = storage?.getItem(themeStorageKey(user?.id));
    return isValidTheme(value) ? value : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

export async function saveThemePreference(theme, { user, accountMode, storage, saveAccountPreference }) {
  if (!isValidTheme(theme)) throw new Error('Tema inválido.');
  if (accountMode) {
    if (!user?.id) throw new Error('Entre na sua conta para salvar o tema.');
    await saveAccountPreference({ [THEME_METADATA_KEY]: theme });
  }
  try {
    if (!storage && !accountMode) throw new Error('Armazenamento indisponível.');
    storage?.setItem(themeStorageKey(user?.id), theme);
  } catch {
    if (!accountMode) throw new Error('Não foi possível salvar o tema neste navegador.');
    // The account preference is already saved; local caching is optional.
  }
}
