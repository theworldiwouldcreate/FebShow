import { subtitleCache } from '../utils/cache.js';

const OPENSUBS_V3_BASE = 'https://opensubtitles-v3.strem.io/subtitles';
const WYZIE_BASE = 'https://sub.wyzie.ru/search';
const TTL_6H = 6 * 60 * 60 * 1000;

const LANG_NAMES = {
  eng: 'English',
  en: 'English',
  tel: 'Telugu',
  te: 'Telugu',
  hin: 'Hindi',
  hi: 'Hindi',
  tam: 'Tamil',
  ta: 'Tamil',
  mal: 'Malayalam',
  ml: 'Malayalam',
  kan: 'Kannada',
  kn: 'Kannada',
  spa: 'Spanish',
  es: 'Spanish',
  fre: 'French',
  fra: 'French',
  fr: 'French',
  ger: 'German',
  deu: 'German',
  de: 'German',
  kor: 'Korean',
  ko: 'Korean',
  jpn: 'Japanese',
  ja: 'Japanese',
  ara: 'Arabic',
  ar: 'Arabic',
  por: 'Portuguese',
  pt: 'Portuguese',
};

function normalizeLangCode(code) {
  const c = String(code || '').toLowerCase().trim();
  const map2to3 = {
    en: 'eng',
    te: 'tel',
    hi: 'hin',
    ta: 'tam',
    ml: 'mal',
    kn: 'kan',
    es: 'spa',
    fr: 'fra',
    de: 'deu',
    ko: 'kor',
    ja: 'jpn',
    ar: 'ara',
    pt: 'por',
  };
  return map2to3[c] || c || 'eng';
}

export function getLanguageDisplay(code) {
  const c = String(code || '').toLowerCase().trim();
  return LANG_NAMES[c] || c.toUpperCase();
}

async function fetchWithTimeout(url, ms = 3500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchSubtitlesForMedia({ stremioType, imdbId, season, episode, preferredLangs = [] }) {
  if (!imdbId || !imdbId.startsWith('tt')) return [];

  const resourceType = stremioType === 'series' ? 'series' : 'movie';
  const lookupId =
    resourceType === 'series' && season != null && episode != null
      ? `${imdbId}:${Number(season)}:${Number(episode)}`
      : imdbId;

  const cacheKey = `subs:${resourceType}:${lookupId}`;
  let subs = subtitleCache.get(cacheKey);

  if (!subs) {
    subs = [];

    const osData = await fetchWithTimeout(`${OPENSUBS_V3_BASE}/${resourceType}/${encodeURIComponent(lookupId)}.json`, 3500);
    if (osData && Array.isArray(osData.subtitles)) {
      for (const s of osData.subtitles) {
        if (!s?.url) continue;
        subs.push({
          id: String(s.id || `os-${subs.length + 1}`),
          url: s.url,
          lang: normalizeLangCode(s.lang),
        });
      }
    }

    if (subs.length === 0) {
      const wyzieUrl =
        resourceType === 'series' && season != null && episode != null
          ? `${WYZIE_BASE}?id=${encodeURIComponent(imdbId)}&season=${Number(season)}&episode=${Number(episode)}`
          : `${WYZIE_BASE}?id=${encodeURIComponent(imdbId)}`;
      const wyzieData = await fetchWithTimeout(wyzieUrl, 3500);
      if (Array.isArray(wyzieData)) {
        for (const item of wyzieData) {
          if (!item?.url) continue;
          subs.push({
            id: String(item.id || `wyzie-${subs.length + 1}`),
            url: item.url,
            lang: normalizeLangCode(item.language || item.lang),
          });
        }
      }
    }

    if (subs.length > 0) {
      subtitleCache.set(cacheKey, subs, TTL_6H);
    }
  }

  const prefSet = new Set((preferredLangs || []).map(normalizeLangCode));
  const sorted = [...subs].sort((a, b) => {
    const aPref = prefSet.has(a.lang) ? 0 : 1;
    const bPref = prefSet.has(b.lang) ? 0 : 1;
    if (aPref !== bPref) return aPref - bPref;
    if (a.lang === 'eng' && b.lang !== 'eng') return -1;
    if (b.lang === 'eng' && a.lang !== 'eng') return 1;
    return 0;
  });

  const perLangCount = new Map();
  const filtered = [];
  for (const sub of sorted) {
    if (prefSet.size > 0 && !prefSet.has(sub.lang)) continue;
    const count = perLangCount.get(sub.lang) || 0;
    if (count >= 3) continue;
    perLangCount.set(sub.lang, count + 1);
    filtered.push(sub);
    if (filtered.length >= 18) break;
  }

  return filtered.length > 0 ? filtered : sorted.slice(0, 12);
}
