const ALLOWED_PAIRS = new Set([
  'USD-BRL', 'EUR-BRL', 'GBP-BRL', 'ARS-BRL', 'BTC-BRL', 'LTC-BRL',
  'JPY-BRL', 'CHF-BRL', 'CAD-BRL', 'AUD-BRL', 'CNY-BRL', 'ILS-BRL',
  'ETH-BRL', 'XRP-BRL', 'DOGE-BRL'
]);

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=900');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'GET') {
    res.status(405).json({ message: 'Metodo nao permitido.' });
    return;
  }

  const token = process.env.AWESOMEAPI_TOKEN;
  if (!token) {
    res.status(503).json({ message: 'AWESOMEAPI_TOKEN nao configurado no servidor.' });
    return;
  }

  const requestedPairs = String(req.query?.pairs || 'USD-BRL')
    .split(',')
    .map((pair) => pair.trim().toUpperCase())
    .filter((pair) => ALLOWED_PAIRS.has(pair));
  const pairs = [...new Set(requestedPairs)];
  if (!pairs.length) {
    res.status(400).json({ message: 'Nenhum par de moedas valido.' });
    return;
  }

  const url = new URL(`https://economia.awesomeapi.com.br/json/last/${pairs.join(',')}`);
  url.searchParams.set('token', token);

  try {
    const response = await fetch(url);
    const body = await response.json();
    if (!response.ok) {
      res.status(response.status).json({ message: 'Falha ao consultar a AwesomeAPI.' });
      return;
    }
    res.status(200).json(body);
  } catch {
    res.status(502).json({ message: 'Nao foi possivel consultar a AwesomeAPI.' });
  }
}
