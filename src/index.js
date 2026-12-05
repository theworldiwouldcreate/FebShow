import {
  normalizeFebboxToken,
  isPlausibleToken,
  encodeConfigToken,
  decodeConfigToken,
  hashToken,
} from './config/crypto.js';
import { checkFebboxQuota } from './providers/febbox.js';
import { getNuvioShowboxStreams } from './providers/nuvioShowbox.js';
import { parseStremioId, resolveMediaMeta } from './providers/tmdb.js';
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
        const playbackMode = ['both', 'direct', 'experimental-hls'].includes(body?.playbackMode)
          ? body.playbackMode
          : 'both';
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
          includeSubs,
        });
      } catch {
        return jsonResponse({ error: 'Failed to encode configuration.' }, 500);
      }
    }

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
        const debugOut = {};

        const [streamsRaw, subtitles] = await Promise.all([
          meta
            ? getNuvioShowboxStreams({
                token: cfg.t,
                tmdbInfo: meta,
                stremioType: testType,
                season: parsedId.season,
                episode: parsedId.episode,
                ossGroup: cfg.oss || '',
                playbackMode: cfg.pm || 'both',
                tmdbApiKey: env.TMDB_API_KEY,
                debugOut,
              })
            : Promise.resolve([]),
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

        const sorted = sortStreamsByStarTier(streamsRaw);

        return jsonResponse({
          ok: true,
          meta,
          streamsCount: sorted.length,
          subtitlesCount: subtitles.length,
          qualities: sorted.map((s) => `${s.isOrg ? 'ORG' : s.quality} (${s.size || 'N/A'})`),
          debugOut,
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
        const playbackMode = cfg.pm || 'both';
        const includeSubs = cfg.sub !== false;

        const cacheKey = `showbox:${tokenHash}:${meta.tmdbId}:${type}:${parsedId.season || ''}:${parsedId.episode || ''}:${playbackMode}`;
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
          const fetched = await getNuvioShowboxStreams({
            token: cfg.t,
            tmdbInfo: meta,
            stremioType: type,
            season: parsedId.season,
            episode: parsedId.episode,
            ossGroup: cfg.oss || '',
            playbackMode,
            tmdbApiKey: env.TMDB_API_KEY,
          });
          rawStreams = sortStreamsByStarTier(fetched);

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
