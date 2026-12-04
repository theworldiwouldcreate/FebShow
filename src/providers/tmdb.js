import { catalogCache } from '../utils/cache.js';

const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const DEFAULT_TMDB_KEY = '439c478a771f35c05022f9feabcca01c';
const TTL_24H = 24 * 60 * 60 * 1000;

export function parseStremioId(stremioId) {
  const clean = String(stremioId || '').replace(/\.json$/i, '');
  const parts = clean.split(':');
  if (clean.startsWith('tmdb:')) {
    return {
      source: 'tmdb',
      tmdbId: parts[1] || null,
      imdbId: null,
      season: parts[2] ? Number(parts[2]) : null,
      episode: parts[3] ? Number(parts[3]) : null,
    };
  }
  return {
    source: 'imdb',
    imdbId: parts[0] || null,
    tmdbId: null,
    season: parts[1] ? Number(parts[1]) : null,
    episode: parts[2] ? Number(parts[2]) : null,
  };
}

export async function resolveMediaMeta(parsedId, stremioType, apiKey) {
  const key = apiKey || DEFAULT_TMDB_KEY;
  const wantTv = stremioType === 'series' || stremioType === 'tv';

  if (parsedId.source === 'tmdb' && parsedId.tmdbId) {
    const cacheKey = `tmdb:id:${parsedId.tmdbId}:${wantTv ? 'tv' : 'movie'}`;
    const cached = catalogCache.get(cacheKey);
    if (cached !== undefined) return cached;

    const endpoint = wantTv ? 'tv' : 'movie';
    try {
      const resp = await fetch(`${TMDB_BASE_URL}/${endpoint}/${parsedId.tmdbId}?api_key=${key}`);
      if (!resp.ok) return null;
      const data = await resp.json();
      const dateStr = wantTv ? data.first_air_date : data.release_date;
      const result = {
        tmdbId: String(data.id),
        imdbId: data.imdb_id || null,
        tmdbType: wantTv ? 'tv' : 'movie',
        title: wantTv ? (data.name || data.original_name) : (data.title || data.original_title),
        year: dateStr ? Number(dateStr.slice(0, 4)) : null,
      };
      catalogCache.set(cacheKey, result, TTL_24H);
      return result;
    } catch {
      return null;
    }
  }

  if (!parsedId.imdbId || !parsedId.imdbId.startsWith('tt')) return null;
  const cacheKey = `tmdb:find:${parsedId.imdbId}:${wantTv ? 'tv' : 'movie'}`;
  const cached = catalogCache.get(cacheKey);
  if (cached !== undefined) return cached;

  try {
    const resp = await fetch(`${TMDB_BASE_URL}/find/${parsedId.imdbId}?api_key=${key}&external_source=imdb_id`);
    if (!resp.ok) return null;
    const data = await resp.json();
    const yearOf = (d) => (d && /^\d{4}/.test(d) ? Number(d.slice(0, 4)) : null);

    let result = null;
    if (wantTv && data.tv_results?.length) {
      const r = data.tv_results[0];
      result = { tmdbId: String(r.id), imdbId: parsedId.imdbId, tmdbType: 'tv', title: r.name || r.original_name, year: yearOf(r.first_air_date) };
    } else if (!wantTv && data.movie_results?.length) {
      const r = data.movie_results[0];
      result = { tmdbId: String(r.id), imdbId: parsedId.imdbId, tmdbType: 'movie', title: r.title || r.original_title, year: yearOf(r.release_date) };
    } else if (data.movie_results?.length) {
      const r = data.movie_results[0];
      result = { tmdbId: String(r.id), imdbId: parsedId.imdbId, tmdbType: 'movie', title: r.title || r.original_title, year: yearOf(r.release_date) };
    } else if (data.tv_results?.length) {
      const r = data.tv_results[0];
      result = { tmdbId: String(r.id), imdbId: parsedId.imdbId, tmdbType: 'tv', title: r.name || r.original_name, year: yearOf(r.first_air_date) };
    }

    if (result) catalogCache.set(cacheKey, result, TTL_24H);
    return result;
  } catch {
    return null;
  }
}

export async function getAlternativeTitles(tmdbId, tmdbType, apiKey) {
  if (!tmdbId) return [];
  const key = apiKey || DEFAULT_TMDB_KEY;
  const cacheKey = `tmdb:alt:${tmdbId}:${tmdbType}`;
  const cached = catalogCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const kind = tmdbType === 'tv' ? 'tv' : 'movie';
  try {
    const resp = await fetch(`${TMDB_BASE_URL}/${kind}/${tmdbId}/alternative_titles?api_key=${key}`);
    if (!resp.ok) return [];
    const data = await resp.json();
    const raw = data.titles || data.results || [];
    const isAscii = (s) => /^[\x20-\x7E]+$/.test(s || '');
    const seen = new Set();
    const out = [];
    for (const item of raw) {
      const title = (item && item.title) || '';
      if (!isAscii(title)) continue;
      const lower = title.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      out.push(title);
    }
    catalogCache.set(cacheKey, out, TTL_24H);
    return out;
  } catch {
    return [];
  }
}
