import { catalogCache } from '../utils/cache.js';

const SHOWBOX_ORIGIN = 'https://www.showbox.media';
const FEBBOX_ORIGIN = 'https://www.febbox.com';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const SEARCH_TTL_MS = 6 * 60 * 60 * 1000;
const CONTENT_ID_TTL_MS = 12 * 60 * 60 * 1000;
const SHARE_LINK_TTL_MS = 2 * 60 * 60 * 1000;

export const PLAYBACK_MODE = {
  DIRECT: 'direct',
  EXPERIMENTAL_HLS: 'experimental-hls',
  BOTH: 'both',
};

function normalizeTitle(t) {
  return String(t || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function diceSimilarity(a, b) {
  const s1 = normalizeTitle(a);
  const s2 = normalizeTitle(b);
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return 0;

  const bigrams = new Map();
  for (let i = 0; i < s1.length - 1; i++) {
    const bg = s1.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) || 0) + 1);
  }
  let matches = 0;
  for (let i = 0; i < s2.length - 1; i++) {
    const bg = s2.slice(i, i + 2);
    const count = bigrams.get(bg) || 0;
    if (count > 0) {
      bigrams.set(bg, count - 1);
      matches++;
    }
  }
  return (2 * matches) / (s1.length - 1 + (s2.length - 1));
}

function computeMatchScore(candidateTitle, candidateYear, { title, year }) {
  let score = diceSimilarity(title, candidateTitle);
  if (year && candidateYear) {
    const diff = Math.abs(Number(candidateYear) - Number(year));
    if (diff === 0) score += 0.15;
    else if (diff === 1) score -= 0.05;
    else score -= 0.35;
  }
  return score;
}

export async function searchShowboxCatalog(title) {
  if (!title) return [];
  const cleanKeyword = normalizeTitle(title);
  if (!cleanKeyword) return [];

  const cacheKey = `sbsearch:${cleanKeyword}`;
  const cached = catalogCache.get(cacheKey);
  if (cached) return cached;

  try {
    const url = `${SHOWBOX_ORIGIN}/search?keyword=${encodeURIComponent(cleanKeyword)}`;
    const resp = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (!resp.ok) return [];
    const html = await resp.text();

    const results = [];
    const seen = new Set();
    const linkRe = /href=["'](\/(movie|tv)\/(m|t)-([^"']+?)-(\d{4}))["']/gi;
    let m;
    while ((m = linkRe.exec(html)) !== null) {
      const [, path, kind, , slugTitle, yearStr] = m;
      if (seen.has(path)) continue;
      seen.add(path);
      results.push({
        title: slugTitle.replace(/-/g, ' '),
        year: Number(yearStr) || null,
        tmdbType: kind === 'tv' ? 'tv' : 'movie',
        path,
      });
    }
    if (results.length > 0) {
      catalogCache.set(cacheKey, results, SEARCH_TTL_MS);
    }
    return results;
  } catch {
    return [];
  }
}

async function getShowboxIdAndType(path, debugOut = null) {
  const cacheKey = `sbid:${path}`;
  const cached = catalogCache.get(cacheKey);
  if (cached !== undefined) return cached;

  try {
    const resp = await fetch(`${SHOWBOX_ORIGIN}${path}`, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (debugOut) debugOut.detailStatus = resp.status;
    if (!resp.ok) return null;
    const html = await resp.text();
    const m =
      html.match(/share_link[\s\S]{0,180}?['"]id['"]\s*:\s*(\d+)\s*,\s*['"]type['"]\s*:\s*(\d)/) ||
      html.match(/data-id=["'](\d+)["'][\s\S]{0,80}?data-type=["'](\d)["']/);
    const result = m ? { showboxId: m[1], boxType: Number(m[2]) } : null;
    if (result) catalogCache.set(cacheKey, result, CONTENT_ID_TTL_MS);
    return result;
  } catch {
    return null;
  }
}

async function getFebBoxShareKey(showboxId, boxType, skipCache = false, debugOut = null) {
  const cacheKey = `sblink:${showboxId}:${boxType}`;
  if (!skipCache) {
    const cached = catalogCache.get(cacheKey);
    if (cached !== undefined) return cached;
  }

  try {
    const url = `${SHOWBOX_ORIGIN}/index/share_link?id=${encodeURIComponent(showboxId)}&type=${encodeURIComponent(boxType)}`;
    const resp = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (debugOut) debugOut.shareLinkStatus = resp.status;
    if (!resp.ok) return null;
    const data = await resp.json();
    if (!data || data.code !== 1 || !data.data?.link) return null;
    const key = String(data.data.link).split('/').filter(Boolean).pop() || null;
    if (key) catalogCache.set(cacheKey, key, SHARE_LINK_TTL_MS);
    return key;
  } catch {
    return null;
  }
}

export async function resolveShareKeyForTitle(tmdbInfo, debugOut = null) {
  if (!tmdbInfo || !tmdbInfo.title) return null;
  const queries = [tmdbInfo.title, ...(tmdbInfo.altTitles || []).filter((t) => t && t !== tmdbInfo.title)];

  for (const query of queries) {
    const results = await searchShowboxCatalog(query);
    const wantType = tmdbInfo.tmdbType === 'tv' ? 'tv' : 'movie';
    const ranked = results
      .filter((r) => r.tmdbType === wantType)
      .map((r) => ({ candidate: r, score: computeMatchScore(r.title, r.year, { title: query, year: tmdbInfo.year }) }))
      .filter((x) => x.score >= 0.72)
      .sort((a, b) => b.score - a.score);

    if (debugOut && ranked.length > 0 && !debugOut.topCandidate) {
      debugOut.topCandidate = ranked[0].candidate;
    }

    for (const { candidate } of ranked) {
      const idInfo = await getShowboxIdAndType(candidate.path, debugOut);
      if (!idInfo) continue;
      if (debugOut) debugOut.idInfo = idInfo;

      const shareKey = await getFebBoxShareKey(idInfo.showboxId, idInfo.boxType, false, debugOut);
      if (shareKey) {
        if (debugOut) debugOut.shareKey = shareKey;
        return shareKey;
      }
    }
  }
  return null;
}

export function parseQualityFromLabel(label) {
  if (!label) return 'ORG';
  const l = String(label).toLowerCase().trim();
  if (l === 'org' || l === 'original') return 'ORG';
  if (l.includes('2160p') || l.includes('2160') || l.includes('4k') || l.includes('uhd')) return '4K';
  if (l.includes('1440p') || l.includes('1440') || l.includes('2k')) return '1440p';
  if (l.includes('1080p') || l.includes('1080') || l.includes('fhd')) return '1080p';
  if (l.includes('720p') || l.includes('720') || l === 'hd') return '720p';
  if (l.includes('480p') || l.includes('480') || l === 'sd') return '480p';
  if (l.includes('360p') || l.includes('360')) return '360p';
  return 'ORG';
}

export function cleanSizeLabel(sizeStr) {
  if (!sizeStr) return null;
  if (typeof sizeStr === 'number' && Number.isFinite(sizeStr) && sizeStr > 0) {
    const gb = sizeStr / (1024 * 1024 * 1024);
    if (gb >= 1) return `${gb.toFixed(2)} GB`;
    const mb = sizeStr / (1024 * 1024);
    return `${mb.toFixed(2)} MB`;
  }
  const s = String(sizeStr).trim();
  if (!s || /^(unknown|n\/a|none|null|undefined|0|0\s*b)$/i.test(s)) return null;
  return s;
}

export function parseSizeToBytes(sizeString) {
  const cleaned = cleanSizeLabel(sizeString);
  if (!cleaned) return Number.MAX_SAFE_INTEGER;
  const s = cleaned.toLowerCase();
  const units = { tb: 1024 ** 4, gb: 1024 ** 3, mb: 1024 ** 2, kb: 1024, b: 1 };
  const match = s.match(/([\d.]+)\s*(tb|gb|mb|kb|b)/);
  if (match) {
    const val = parseFloat(match[1]);
    const unit = units[match[2]];
    if (!Number.isNaN(val) && unit) return Math.floor(val * unit);
  }
  return Number.MAX_SAFE_INTEGER;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

export function parseQualityListHtml(html) {
  if (!html || typeof html !== 'string') return [];
  const out = [];
  const divOpenRe = /<div\b([^>]*\bclass\s*=\s*["'][^"']*\bfile_quality\b[^"']*["'][^>]*)>/gi;
  const matches = [];
  let m;
  while ((m = divOpenRe.exec(html)) !== null) {
    matches.push({ index: m.index, endOfOpenTag: m.index + m[0].length, attrs: m[1] });
  }

  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const nextStart = i + 1 < matches.length ? matches[i + 1].index : html.length;
    const innerHtml = html.slice(cur.endOfOpenTag, nextStart);

    const urlMatch =
      cur.attrs.match(/data-url\s*=\s*["']([^"']+)["']/i) ||
      innerHtml.match(/data-url\s*=\s*["']([^"']+)["']/i);
    if (!urlMatch) continue;
    let url = decodeHtmlEntities(urlMatch[1]).trim();
    if (url.startsWith('//')) url = `https:${url}`;
    if (!url.startsWith('http')) continue;

    const qualMatch =
      cur.attrs.match(/data-quality\s*=\s*["']([^"']+)["']/i) ||
      innerHtml.match(/data-quality\s*=\s*["']([^"']+)["']/i);
    const nameMatch = innerHtml.match(/class\s*=\s*["'][^"']*\bname\b[^"']*["'][^>]*>([^<]+)</i);
    const sizeMatch = innerHtml.match(/class\s*=\s*["'][^"']*\bsize\b[^"']*["'][^>]*>([^<]+)</i);

    const rawQual = qualMatch ? qualMatch[1].trim() : nameMatch ? nameMatch[1].trim() : 'ORG';
    out.push({
      url,
      quality: parseQualityFromLabel(rawQual),
      rawQuality: rawQual.toUpperCase(),
      name: nameMatch ? nameMatch[1].trim() : undefined,
      size: cleanSizeLabel(sizeMatch ? sizeMatch[1].trim() : null),
    });
  }
  return out;
}

async function listShareFiles({ token, shareKey, parentId = 0, debugOut = null }) {
  const url = `${FEBBOX_ORIGIN}/file/file_share_list?share_key=${encodeURIComponent(shareKey)}&pwd=&parent_id=${encodeURIComponent(parentId)}&is_html=0`;
  const resp = await fetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json, text/javascript, */*; q=0.01',
      Referer: `${FEBBOX_ORIGIN}/share/${shareKey}`,
      Cookie: `ui=${token}`,
    },
  });
  if (debugOut) debugOut.fileListStatus = resp.status;
  if (!resp.ok) return [];
  const data = await resp.json();
  if (debugOut) debugOut.fileListCode = data?.code;
  const list = data?.data?.file_list;
  if (!Array.isArray(list)) return [];
  return list.map((f) => ({
    fid: String(f.fid),
    name: f.file_name || f.name || '',
    isDir: Boolean(f.is_dir) || f.type === 'folder',
    size: cleanSizeLabel(f.file_size || f.size || null),
  }));
}

async function listAllFiles({ token, shareKey, debugOut = null }, parentId = 0, depth = 0) {
  if (depth > 4) return [];
  const entries = await listShareFiles({ token, shareKey, parentId, debugOut: depth === 0 ? debugOut : null });
  let all = [];
  for (const entry of entries) {
    if (entry.isDir) {
      all = all.concat(await listAllFiles({ token, shareKey }, entry.fid, depth + 1));
    } else {
      all.push(entry);
    }
  }
  return all;
}

/**
 * Query /console/video_quality_list?fid=<fid> (matching febbox-addon's client.js)
 * with Referer set to the share page so all transcoded tiers (4K/1080p/720p/360p)
 * plus ORG are returned. Falls back to including share_key if empty.
 */
async function getVideoQualityLinks({ token, shareKey, fid, debugOut = null }) {
  const reqHeaders = {
    'User-Agent': USER_AGENT,
    'X-Requested-With': 'XMLHttpRequest',
    Accept: 'application/json, text/javascript, */*; q=0.01',
    Referer: `${FEBBOX_ORIGIN}/share/${shareKey}`,
    Cookie: `ui=${token}`,
  };

  const primaryUrl = `${FEBBOX_ORIGIN}/console/video_quality_list?fid=${encodeURIComponent(fid)}`;
  const resp = await fetch(primaryUrl, { headers: reqHeaders });
  if (debugOut) debugOut.qualityStatus = resp.status;
  if (resp.ok) {
    const data = await resp.json();
    const html = typeof data?.html === 'string' ? data.html : '';
    if (html) {
      if (debugOut) {
        debugOut.qualityHtmlLen = html.length;
        debugOut.rawQualityHtml = html;
      }
      return html;
    }
  }

  const fallbackUrl = `${FEBBOX_ORIGIN}/console/video_quality_list?fid=${encodeURIComponent(fid)}&share_key=${encodeURIComponent(shareKey)}`;
  const fallbackResp = await fetch(fallbackUrl, { headers: reqHeaders });
  if (!fallbackResp.ok) return '';
  const fallbackData = await fallbackResp.json();
  const fallbackHtml = typeof fallbackData?.html === 'string' ? fallbackData.html : '';
  if (debugOut) {
    debugOut.qualityHtmlLen = fallbackHtml.length;
    debugOut.rawQualityHtml = fallbackHtml;
  }
  return fallbackHtml;
}

function isLikelyVideo(name) {
  return /\.(mp4|mkv|avi|mov|webm|m3u8|ts)$/i.test(String(name || ''));
}

function isSampleOrTrailer(name, sizeStr) {
  const lower = String(name || '').toLowerCase();
  if (/\b(sample|trailer|teaser|featurette|promo)\b/.test(lower)) return true;
  const bytes = parseSizeToBytes(sizeStr);
  if (bytes < 60 * 1024 * 1024) return true;
  return false;
}

function isHlsUrl(url) {
  return /\.m3u8(\?|$)/i.test(url || '');
}

function matchesEpisode(filename, season, episode) {
  if (!filename || season == null || episode == null) return false;
  const s = String(season).padStart(2, '0');
  const e = String(episode).padStart(2, '0');
  return [
    new RegExp(`s${s}e${e}`, 'i'),
    new RegExp(`\\b${Number(season)}x${e}\\b`, 'i'),
    new RegExp(`season\\s*${Number(season)}.*episode\\s*${Number(episode)}`, 'i'),
  ].some((re) => re.test(filename));
}

async function resolveFileStreams({ token, shareKey, fid, fileName, fileSize, playbackMode, debugOut = null }) {
  const html = await getVideoQualityLinks({ token, shareKey, fid, debugOut });
  const links = parseQualityListHtml(html);
  const streams = [];

  for (const l of links) {
    const hls = isHlsUrl(l.url);
    const rawUpper = String(l.rawQuality || '').toUpperCase();
    const isOrg = rawUpper === 'ORG' || rawUpper === 'ORIGINAL' || l.quality === 'ORG';

    if (playbackMode === PLAYBACK_MODE.DIRECT && !isOrg) continue;
    if (playbackMode === PLAYBACK_MODE.EXPERIMENTAL_HLS && isOrg) continue;

    const resolvedSize = cleanSizeLabel(l.size) || (isOrg ? cleanSizeLabel(fileSize) : null);
    const sizeBytes = parseSizeToBytes(resolvedSize);
    streams.push({
      url: l.url,
      quality: l.quality,
      isOrg,
      size: resolvedSize,
      videoSizeBytes: Number.isFinite(sizeBytes) && sizeBytes < Number.MAX_SAFE_INTEGER ? sizeBytes : undefined,
      filename: fileName || l.name || 'video',
      engine: 'FebBox',
      isHls: hls,
    });
  }
  return streams;
}

export async function resolveFebboxEngine({ token, tmdbInfo, stremioType, season, episode, playbackMode = PLAYBACK_MODE.BOTH, debugOut = null }) {
  const shareKey = await resolveShareKeyForTitle(tmdbInfo, debugOut);
  if (!shareKey) return [];

  if (stremioType === 'movie') {
    const files = await listAllFiles({ token, shareKey, debugOut });
    if (debugOut) debugOut.filesFound = files.length;
    const allVideos = files.filter((f) => isLikelyVideo(f.name));
    const mainVideos = allVideos.filter((f) => !isSampleOrTrailer(f.name, f.size));
    const videos = mainVideos.length > 0 ? mainVideos : allVideos;

    const allStreams = [];
    for (const f of videos) {
      const s = await resolveFileStreams({ token, shareKey, fid: f.fid, fileName: f.name, fileSize: f.size, playbackMode, debugOut });
      allStreams.push(...s);
    }
    return allStreams;
  }

  const top = await listShareFiles({ token, shareKey, parentId: 0, debugOut });
  const seasonRe = /season[^0-9]{0,3}0*(\d+)\b/i;
  const seasonFolder = top.find((e) => {
    if (!e.isDir) return false;
    const m = seasonRe.exec(e.name || '');
    return m && Number(m[1]) === Number(season);
  });

  const files = seasonFolder
    ? await listAllFiles({ token, shareKey }, seasonFolder.fid, 1)
    : await listAllFiles({ token, shareKey }, 0, 0);

  const matches = files.filter((f) => isLikelyVideo(f.name) && matchesEpisode(f.name, season, episode));
  const allStreams = [];
  for (const f of matches) {
    const s = await resolveFileStreams({ token, shareKey, fid: f.fid, fileName: f.name, fileSize: f.size, playbackMode, debugOut });
    allStreams.push(...s);
  }
  return allStreams;
}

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
