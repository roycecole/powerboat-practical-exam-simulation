// 即時風況：Open-Meteo（免金鑰、可跨網域）。查美堤碼頭座標目前的 10 m 風速、風向、陣風。
// 結果存在 localStorage 30 分鐘，離線時用上次的資料。

export const WIND_SOURCE = {
  name: 'Open-Meteo 即時天氣',
  page: 'https://open-meteo.com/en/docs',
};

export function windUrl(lat, lon) {
  return `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=kn&timezone=Asia%2FTaipei`;
}

/** 解析 Open-Meteo 回應 → { windKn, windFromDeg, gustKn, gustPct, time } */
export function parseWind(j) {
  const c = j?.current;
  if (!c || typeof c.wind_speed_10m !== 'number') throw new Error('風況資料格式不對');
  const windKn = Math.max(0, c.wind_speed_10m), gustKn = typeof c.wind_gusts_10m === 'number' ? c.wind_gusts_10m : windKn;
  return {
    windKn: Math.round(windKn * 10) / 10,
    windFromDeg: Math.round(((c.wind_direction_10m % 360) + 360) % 360),
    gustKn: Math.round(gustKn * 10) / 10,
    gustPct: windKn > 0.5 ? Math.min(60, Math.round(((gustKn - windKn) / windKn) * 100)) : 0,
    time: c.time,
  };
}

const KEY = 'sim.liveWind';
export async function fetchLiveWind(lat, lon, { maxAgeMin = 30, signal } = {}) {
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* 忽略 */ }
  if (cached && Date.now() - cached.fetchedAt < maxAgeMin * 60000) return { ...cached, fromCache: true };
  try {
    const r = await fetch(windUrl(lat, lon), { signal, cache: 'no-store' });
    if (!r.ok) throw new Error(`風況服務回應 ${r.status}`);
    const w = { ...parseWind(await r.json()), fetchedAt: Date.now(), url: windUrl(lat, lon) };
    try { localStorage.setItem(KEY, JSON.stringify(w)); } catch { /* 忽略 */ }
    return w;
  } catch (err) {
    if (cached) return { ...cached, fromCache: true, stale: true };
    throw err;
  }
}
