import {
  normalizeFebboxToken,
  isPlausibleToken,
  encodeConfigToken,
  decodeConfigToken,
  hashToken,
} from './config/crypto.js';
import { resolveFebboxEngine, checkFebboxQuota, PLAYBACK_MODE } from './providers/febbox.js';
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

function deduplicateStreams(streams) {
  const seen = new Set();
  const out = [];
  for (const s of streams) {
    if (!s?.url) continue;
    const key = s.url.split('?')[0];
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const pathname = url.pathname;
    const baseUrl = `${url.protocol}//${url.host}`;

    // Health check
    if (pathname === '/health') {
      return jsonResponse({
        ok: true,
        service: 'FebShow',
        runtime: 'Cloudflare Workers',
        secretConfigured: Boolean(env.CONFIG_SECRET),
      });
    }

    // Redirect /configure and /:token/configure to root config page
    if (pathname === '/configure' || /^\/[^/]+\/configure$/.test(pathname)) {
      return Response.redirect(`${baseUrl}/`, 302);
    }

    // Root unconfigured manifest
    if (pathname === '/manifest.json') {
      return jsonResponse(buildManifest({ isConfigured: false, baseUrl }));
    }

    // API: Validate FebBox UI cookie & fetch remaining quota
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

    // API: Generate encrypted AES-256-GCM config token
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

    // Route: /:configToken/manifest.json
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

    // Route: /:configToken/subtitles/:type/:id.json
    const subsMatch = pathname.match(/^\/([^/]+)\/subtitles\/(movie|series)\/([^/]+?)\.json$/);
    if (subsMatch) {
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
    }

    // Route: /:configToken/stream/:type/:id.json
    const streamMatch = pathname.match(/^\/([^/]+)\/stream\/(movie|series)\/([^/]+?)\.json$/);
    if (streamMatch) {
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

      const cacheKey = `${tokenHash}:${meta.tmdbId}:${type}:${parsedId.season || ''}:${parsedId.episode || ''}:${playbackMode}:${engineMode}`;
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
        const altTitles = await getAlternativeTitles(meta.tmdbId, meta.tmdbType, env.TMDB_API_KEY);
        const tmdbInfo = { ...meta, altTitles };

        const tasks = [];
        if (engineMode === 'dual' || engineMode === 'febbox') {
          tasks.push(
            resolveFebboxEngine({
              token: cfg.t,
              tmdbInfo,
              stremioType: type,
              season: parsedId.season,
              episode: parsedId.episode,
              playbackMode,
            })
          );
        }
        if (engineMode === 'dual' || engineMode === 'showbox') {
          tasks.push(
            resolveNuvioShowboxEngine({
              token: cfg.t,
              tmdbInfo,
              stremioType: type,
              season: parsedId.season,
              episode: parsedId.episode,
              ossGroup: cfg.oss || '',
            })
          );
        }

        const settled = await Promise.allSettled(tasks);
        const combined = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
        rawStreams = sortStreamsByStarTier(deduplicateStreams(combined));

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
    }

    // Serve static frontend assets (index.html, styles.css, app.js, logo.png)
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not Found', { status: 404 });
  },
};
