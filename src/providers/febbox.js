const FEBBOX_ORIGIN = 'https://www.febbox.com';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export async function checkFebboxQuota(token) {
  const resp = await fetch(`${FEBBOX_ORIGIN}/console/user_cards`, {
    headers: {
      'User-Agent': USER_AGENT,
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json, text/javascript, */*; q=0.01',
      Cookie: `ui=${token}`,
    },
  });
  if (resp.status === 401 || resp.status === 403) {
    return { isValid: false, message: 'FebBox rejected this UI cookie (unauthorized or expired).' };
  }
  if (!resp.ok) {
    return { isValid: false, message: `FebBox returned HTTP ${resp.status}.` };
  }
  const data = await resp.json();
  const flow = data?.data?.flow;
  if (!flow) {
    return { isValid: false, message: 'Could not read FebBox account quota — check your ui cookie.' };
  }
  const limitMB = Number(flow.traffic_limit_mb) || 0;
  const usageMB = Number(flow.traffic_usage_mb) || 0;
  return {
    isValid: true,
    quota: {
      limitMB,
      usageMB,
      remainingMB: Math.max(0, limitMB - usageMB),
      isVip: Boolean(flow.is_vip),
    },
  };
}
