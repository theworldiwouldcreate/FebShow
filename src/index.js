import {
  normalizeFebboxToken,
  isPlausibleToken,
  encodeConfigToken,
  decodeConfigToken,
  hashToken,
} from './config/crypto.js';
import { resolveFebboxEngine, checkFebboxQuota, searchShowboxCatalog, PLAYBACK_MODE } from './providers/febbox.js';
import { resolveNuvioShowboxEngine } from './providers/nuvioShowbox.js';
import { parseStremioId, resolveMediaMeta, getAlternativeTitles } from './providers/tmdb.js';
import { fetchSubtitlesForMedia } from './subtitles/fetcher.js';
import {
  FORMATTER_IDS,
  DEFAULT_FORMATTER,
  formatStreamCard,
  sortStreamsByStarTier,
} from './stremio/formatters.js';
import { buildManifest } from './stremio/manifest.js';
import { playbackCache } from './utils/cache.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

function buildCleanTitle(meta, stremioType, season, episode) {
  const title = meta?.title || 'Unknown Title';
  if (stremioType === 'series' && season != null && episode != null) {
    return `${title} S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
  }
  return meta?.year ? `${title} (${meta.year})` : title;
}

function deduplicateAndEnrichStreams(streams) {
  const byPath = new Map();
  const list = [];

  for (const s of streams) {
    if (!s?.url) continue;
    const urlKey = s.url.split('?')[0];
    const existing = byPath.get(urlKey);
    if (existing) {
      if (!existing.size && s.size) {
        existing.size = s.size;
        existing.videoSizeBytes = s.videoSizeBytes;
      }
      if (!existing.headers && s.headers) {
        existing.headers = s.headers;
      }
      continue;
    }
    const clone = { ...s };
    byPath.set(urlKey, clone);
    list.push(clone);
  }

  const sizeByFileQual = new Map();
  for (const s of list) {
    if (s.size) {
      const k = `${String(s.filename || '').toLowerCase()}|${s.quality}|${Boolean(s.isOrg)}`;
      if (!sizeByFileQual.has(k)) {
        sizeByFileQual.set(k, { size: s.size, videoSizeBytes: s.videoSizeBytes });
      }
    }
  }
  for (const s of list) {
    if (!s.size) {
      const k = `${String(s.filename || '').toLowerCase()}|${s.quality}|${Boolean(s.isOrg)}`;
      const found = sizeByFileQual.get(k);
      if (found) {
        s.size = found.size;
        s.videoSizeBytes = found.videoSizeBytes;
      }
    }
  }

  const seenCard = new Set();
  const unique = [];
  for (const s of list) {
    const cardKey = `${String(s.filename || '').toLowerCase()}|${s.quality}|${Boolean(s.isOrg)}|${s.size || ''}`;
    if (seenCard.has(cardKey)) continue;
    seenCard.add(cardKey);
    unique.push(s);
  }

  return unique;
}

/**
 * Resolve streams using the user's selected engine mode:
 * - 'showbox': Nuvio ShowBox engine only
 * - 'febbox':  FebBox direct catalog engine only
 * - 'dual':    Nuvio ShowBox first; if it fails or returns 0 streams, falls back to FebBox
 */
async function resolveByEngineMode({
  engineMode,
  token,
  meta,
  stremioType,
  season,
  episode,
  playbackMode,
  ossGroup,
  tmdbApiKey,
  febboxDebug = null,
  showboxDebug = null,
}) {
  let showboxStreams = [];
  let febboxStreams = [];

  if (engineMode === 'showbox') {
    showboxStreams = await resolveNuvioShowboxEngine({
      token,
      tmdbInfo: meta,
      stremioType,
      season,
      episode,
      ossGroup,
      debugOut: showboxDebug,
    }).catch(() => []);
    return { streams: showboxStreams, showboxStreams, febboxStreams };
  }

  if (engineMode === 'febbox') {
    const altTitles = await getAlternativeTitles(meta.tmdbId, meta.tmdbType, tmdbApiKey);
    febboxStreams = await resolveFebboxEngine({
      token,
      tmdbInfo: { ...meta, altTitles },
      stremioType,
      season,
      episode,
      playbackMode,
      debugOut: febboxDebug,
    }).catch(() => []);
    return { streams: febboxStreams, showboxStreams, febboxStreams };
  }

  // Default ('dual'): Try Nuvio ShowBox first; if it fails or returns empty, let FebBox handle it
  showboxStreams = await resolveNuvioShowboxEngine({
    token,
    tmdbInfo: meta,
    stremioType,
    season,
    episode,
    ossGroup,
    debugOut: showboxDebug,
  }).catch(() => []);

  if (showboxStreams.length > 0) {
    return { streams: showboxStreams, showboxStreams, febboxStreams };
  }

  const altTitles = await getAlternativeTitles(meta.tmdbId, meta.tmdbType, tmdbApiKey);
  febboxStreams = await resolveFebboxEngine({
    token,
    tmdbInfo: { ...meta, altTitles },
    stremioType,
    season,
    episode,
    playbackMode,
    debugOut: febboxDebug,
  }).catch(() => []);

  return { streams: febboxStreams, showboxStreams, febboxStreams };
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const pathname = url.pathname;
    const baseUrl = `${url.protocol}//${url.host}`;

    if (pathname === '/health') {
      return jsonResponse({
        ok: true,
        service: 'FebShow',
        runtime: 'Cloudflare Workers',
        secretConfigured: Boolean(env.CONFIG_SECRET),
      });
    }

    if (pathname === '/configure' || /^\/[^/]+\/configure$/.test(pathname)) {
      return Response.redirect(`${baseUrl}/`, 302);
    }

    if (pathname === '/manifest.json') {
      return jsonResponse(buildManifest({ isConfigured: false, baseUrl }));
    }

    if (pathname === '/api/validate-token' && request.method === 'POST') {
      try {
        const body = await request.json();
        const normalized = normalizeFebboxToken(body?.token || '');
        if (!isPlausibleToken(normalized)) {
          return jsonResponse({ isValid: false, message: 'Invalid FebBox UI cookie format.' }, 400);
        }
        const check = await checkFebboxQuota(normalized);
        return jsonResponse(check, 200);
      } catch {
        return jsonResponse({ isValid: false, message: 'Could not reach FebBox to validate key.' }, 502);
      }
    }

    if (pathname === '/api/create-config' && request.method === 'POST') {
      try {
        const body = await request.json();
        const normalized = normalizeFebboxToken(body?.token || '');
        if (!isPlausibleToken(normalized)) {
          return jsonResponse({ error: 'Please enter a valid FebBox UI cookie.' }, 400);
        }

        const formatter = FORMATTER_IDS.has(body?.formatter) ? body.formatter : DEFAULT_FORMATTER;
        const playbackMode = Object.values(PLAYBACK_MODE).includes(body?.playbackMode)
          ? body.playbackMode
          : PLAYBACK_MODE.BOTH;
        const engineMode = ['dual', 'febbox', 'showbox'].includes(body?.engineMode) ? body.engineMode : 'dual';
        const includeSubs = body?.includeSubs !== false;
        const preferredLangs = Array.isArray(body?.preferredLangs) ? body.preferredLangs.slice(0, 8) : [];
        const label = String(body?.label || '').trim().slice(0, 32);
        const ossGroup = String(body?.ossGroup || '').trim().slice(0, 32);

        const configToken = await encodeConfigToken(
          {
            t: normalized,
            n: label,
            f: formatter,
            pm: playbackMode,
            em: engineMode,
            sub: includeSubs,
            langs: preferredLangs,
            oss: ossGroup,
          },
          env.CONFIG_SECRET
        );

        return jsonResponse({
          configToken,
          formatter,
          playbackMode,
          engineMode,
          includeSubs,
        });
      } catch {
        return jsonResponse({ error: 'Failed to encode configuration.' }, 500);
      }
    }

    // Diagnostic route: /:configToken/debug?id=tt1819509:1:1&type=series
    const debugMatch = pathname.match(/^\/([^/]+)\/debug$/);
    if (debugMatch) {
      try {
        const cfg = await decodeConfigToken(debugMatch[1], env.CONFIG_SECRET);
        if (!cfg?.t) {
          return jsonResponse({ ok: false, reason: 'Token decryption failed.' });
        }
        const testId = url.searchParams.get('id') || 'tt1819509:1:1';
        const testType = url.searchParams.get('type') || (testId.includes(':') ? 'series' : 'movie');
        const parsedId = parseStremioId(testId);
        const meta = await resolveMediaMeta(parsedId, testType, env.TMDB_API_KEY);
        const quota = await checkFebboxQuota(cfg.t);
        const searchHits = meta ? await searchShowboxCatalog(meta.title) : [];
        const febboxDebug = {};
        const showboxDebug = {};
        const engineMode = cfg.em || 'dual';

        const [engineRes, subsRes] = await Promise.allSettled([
          meta
            ? resolveByEngineMode({
                engineMode,
                token: cfg.t,
                meta,
                stremioType: testType,
                season: parsedId.season,
                episode: parsedId.episode,
                playbackMode: cfg.pm || 'both',
                ossGroup: cfg.oss || '',
                tmdbApiKey: env.TMDB_API_KEY,
                febboxDebug,
                showboxDebug,
              })
            : Promise.resolve({ streams: [], showboxStreams: [], febboxStreams: [] }),
          meta
            ? fetchSubtitlesForMedia({
                stremioType: testType,
                imdbId: meta.imdbId || parsedId.imdbId,
                season: parsedId.season,
                episode: parsedId.episode,
                preferredLangs: cfg.langs || [],
              })
            : Promise.resolve([]),
        ]);

        const resolved =
          engineRes.status === 'fulfilled'
            ? engineRes.value
            : { streams: [], showboxStreams: [], febboxStreams: [] };

        const merged = sortStreamsByStarTier(deduplicateAndEnrichStreams(resolved.streams));

        return jsonResponse({
          ok: true,
          engineMode,
          formatter: cfg.f || DEFAULT_FORMATTER,
          quota,
          meta,
          showboxCatalogHits: searchHits.length,
          showboxCount: resolved.showboxStreams.length,
          febboxCount: resolved.febboxStreams.length,
          subtitlesCount: subsRes.status === 'fulfilled' ? subsRes.value.length : 0,
          mergedQualities: merged.map((s) => `${s.isOrg ? 'ORG' : s.quality} (${s.size || 'N/A'}) [${s.engine}]`),
          febboxRawHtml: febboxDebug.rawQualityHtml || null,
          febboxDebug,
          showboxDebug,
        });
      } catch (err) {
        return jsonResponse({ ok: false, error: String(err?.message || err) }, 500);
      }
    }

    const manifestMatch = pathname.match(/^\/([^/]+)\/manifest\.json$/);
    if (manifestMatch) {
      const cfg = await decodeConfigToken(manifestMatch[1], env.CONFIG_SECRET);
      return jsonResponse(
        buildManifest({
          isConfigured: Boolean(cfg?.t),
          baseUrl,
          addonName: cfg?.n || '',
        })
      );
    }

    // Matches both /:token/subtitles/:type/:id.json AND /:token/subtitles/:type/:id/:extraArgs.json
    const subsMatch = pathname.match(/^\/([^/]+)\/subtitles\/(movie|series)\/([^/]+)(?:\/[^/]+)?\.json$/);
    if (subsMatch) {
      try {
        const [, configToken, type, rawId] = subsMatch;
        const cfg = await decodeConfigToken(configToken, env.CONFIG_SECRET);
        if (!cfg?.t || cfg.sub === false) {
          return jsonResponse({ subtitles: [] });
        }

        const parsedId = parseStremioId(decodeURIComponent(rawId));
        let imdbId = parsedId.imdbId;
        if (!imdbId && parsedId.tmdbId) {
          const meta = await resolveMediaMeta(parsedId, type, env.TMDB_API_KEY);
          imdbId = meta?.imdbId || null;
        }

        const subtitles = await fetchSubtitlesForMedia({
          stremioType: type,
          imdbId,
          season: parsedId.season,
          episode: parsedId.episode,
          preferredLangs: cfg.langs || [],
        });

        return jsonResponse({ subtitles });
      } catch {
        return jsonResponse({ subtitles: [] });
      }
    }

    // Matches both /:token/stream/:type/:id.json AND /:token/stream/:type/:id/:extraArgs.json
    const streamMatch = pathname.match(/^\/([^/]+)\/stream\/(movie|series)\/([^/]+)(?:\/[^/]+)?\.json$/);
    if (streamMatch) {
      try {
        const [, configToken, type, rawId] = streamMatch;
        const cfg = await decodeConfigToken(configToken, env.CONFIG_SECRET);
        if (!cfg?.t) {
          return jsonResponse({ streams: [] });
        }

        const parsedId = parseStremioId(decodeURIComponent(rawId));
        const meta = await resolveMediaMeta(parsedId, type, env.TMDB_API_KEY);
        if (!meta) {
          return jsonResponse({ streams: [] });
        }

        const cleanTitle = buildCleanTitle(meta, type, parsedId.season, parsedId.episode);
        const tokenHash = await hashToken(cfg.t);
        const playbackMode = cfg.pm || PLAYBACK_MODE.BOTH;
        const engineMode = cfg.em || 'dual';
        const includeSubs = cfg.sub !== false;

        const cacheKey = `v4:${tokenHash}:${meta.tmdbId}:${type}:${parsedId.season || ''}:${parsedId.episode || ''}:${playbackMode}:${engineMode}`;
        let rawStreams = playbackCache.get(cacheKey);

        const subtitlePromise = includeSubs
          ? fetchSubtitlesForMedia({
              stremioType: type,
              imdbId: meta.imdbId || parsedId.imdbId,
              season: parsedId.season,
              episode: parsedId.episode,
              preferredLangs: cfg.langs || [],
            })
          : Promise.resolve([]);

        if (!rawStreams) {
          const resolved = await resolveByEngineMode({
            engineMode,
            token: cfg.t,
            meta,
            stremioType: type,
            season: parsedId.season,
            episode: parsedId.episode,
            playbackMode,
            ossGroup: cfg.oss || '',
            tmdbApiKey: env.TMDB_API_KEY,
          });

          rawStreams = sortStreamsByStarTier(deduplicateAndEnrichStreams(resolved.streams));

          if (rawStreams.length > 0) {
            playbackCache.set(cacheKey, rawStreams, 5 * 60 * 1000);
          }
        }

        const subtitles = await subtitlePromise;
        const formatter = FORMATTER_IDS.has(cfg.f) ? cfg.f : DEFAULT_FORMATTER;

        const streams = rawStreams.map((s) => {
          const card = formatStreamCard(s, {
            formatter,
            cleanTitle,
            addonLabel: cfg.n || '',
            subtitles,
          });

          const streamObj = {
            name: card.name,
            title: card.title,
            url: s.url,
            behaviorHints: {
              filename: s.filename,
              bingeGroup: `febshow-${s.quality || 'org'}${s.isHls ? '-hls' : ''}`,
              notWebReady: Boolean(s.isHls),
              ...(s.videoSizeBytes ? { videoSize: s.videoSizeBytes } : {}),
              ...(s.headers ? { proxyHeaders: { request: s.headers } } : {}),
            },
          };

          if (includeSubs && subtitles.length > 0) {
            streamObj.subtitles = subtitles;
          }

          return streamObj;
        });

        return jsonResponse({ streams });
      } catch {
        return jsonResponse({ streams: [] });
      }
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not Found', { status: 404 });
  },
};
