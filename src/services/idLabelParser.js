export function parseIdLabel(rawValue) {
  const tokens = String(rawValue || '').match(/\S+/g) || [];
  const partNumber = tokens[0] && /^\d{3}$/.test(tokens[0]) && /^\d{3}$/.test(tokens[1] || '')
    ? `${tokens[0]} ${tokens[1]}`
    : '';
  const id = tokens.slice(partNumber ? 2 : 0).find((token) => /^\d{9}$/.test(token)) || '';
  return { partNumber, id };
}
