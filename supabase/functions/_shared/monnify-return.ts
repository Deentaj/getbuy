export type MonnifyReturnTarget =
  | { kind: 'browser'; url: null }
  | { kind: 'app'; url: URL };

export function parseMonnifyReturnTarget(value: string): MonnifyReturnTarget | null {
  if (value === 'browser') return { kind: 'browser', url: null };

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  if (url.search || url.hash) return null;
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const isGetBuyScheme = url.protocol === 'getbuy:'
    && ((url.hostname === 'monnify-return' && path === '/')
      || (!url.hostname && path === '/monnify-return'));
  const isExpoGoScheme = ['exp:', 'exps:'].includes(url.protocol)
    && Boolean(url.hostname)
    && path === '/--/monnify-return';

  return isGetBuyScheme || isExpoGoScheme
    ? { kind: 'app', url }
    : null;
}
