const DEFAULT_API_BASE = 'https://id-mapping-api-showbox-proxy.hf.space/api/media';
const WORKING_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json',
  'Accept-Language': 'en-US,en;q=0.9',
  'Content-Type': 'application/json',
};

const VIDEO_HEADERS = {
  'Accept': '*/*',
  'Accept-Language': 'en-US,en;q=0.8',
  'Connection': 'keep-alive',
  'Range': 'bytes=0-',
  'Referer': 'https://www.febbox.com/',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
};

export function normalizeQuality(qualityStr) {
  if (!qualityStr) return 'ORG';
  const q = String(qualityStr).toUpperCase().trim();
  if (q === 'ORG' || q === 'ORIGINAL') return 'ORG';
  if (q === '4K' || q === '2160P' || q === 'UHD') return '4K';
  if (q === '1440P' || q === '2K') return '1440p';
  if (q === '1080P' || q === 'FHD') return '1080p';
  if (q === '720P' || q === 'HD') return '720p';
  if (q === '480P' || q === 'SD') return '480p';
  if (q === '360P') return '360p';
  if (q === '240P') return '240p';
  const match = q.match(/(\d{3,4})[pP]?/);
  if (match) {
    const res = parseInt(match[1], 10);
    if (res >= 2160) return '4K';
    if (res >= 1440) return '1440p';
    if (res >= 1080) return '1080p';
    if (res >= 720) return '720p';
    if (res >= 480) return '480p';
    if (res >= 360) return '360p';
    return '240p';
  }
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

function parseQualityHtml(html) {
  if (!html || typeof html !== 'string') return [];
  const out = [];
  const divRe = /<div\b[^>]*\bclass\s*=\s*["'][^"']*\bfile_quality\b[^"']*["'][^>]*>/gi;
  const matches = [];
  let m;
  while ((m = divRe.exec(html)) !== null) {
    matches.push({ index: m.index, endTag: m.index + m[0].length, tag: m[0] });
  }

  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const nextIdx = i + 1 < matches.length ? matches[i + 1].index : html.length;
    const inner = html.slice(cur.endTag, nextIdx);

    const urlMatch = cur.tag.match(/data-url\s*=\s*["']([^"']+)["']/i);
    if (!urlMatch) continue;
    let url = decodeHtmlEntities(urlMatch[1]).trim();
    if (url.startsWith('//')) url = `https:${url}`;
    if (!url.startsWith('http')) continue;

    const qualMatch = cur.tag.match(/data-quality\s*=\s*["']([^"']+)["']/i);
    const sizeMatch = inner.match(/class\s*=\s*["'][^"']*\bsize\b[^"']*["'][^>]*>([^<]+)</i);
    const nameMatch = inner.match(/class\s*=\s*["'][^"']*\bname\b[^"']*["'][^>]*>([^<]+)</i);

    const rawQual = qualMatch ? qualMatch[1].trim() : nameMatch ? nameMatch[1].trim() : 'ORG';
    out.push({
      url,
      rawQuality: rawQual.toUpperCase(),
      quality: normalizeQuality(rawQual),
      size: cleanSizeLabel(sizeMatch ? sizeMatch[1].trim() : null),
    });
  }
  return out;
}

async function fetchJsonSafe(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...options, signal: controller.signal });
    if (!resp.ok) return { ok: false, status: resp.status, data: null };
    const data = await resp.json();
    return { ok: true, status: resp.status, data };
  } catch (err) {
    return { ok: false, status: 'error', data: null, error: String(err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

async function extractFebBoxShare(showboxId, mediaType, seasonNum, episodeNum, uiToken) {
  const streams = [];
  try {
    const boxType = mediaType === 'tv' ? 2 : 1;
    const sharePageUrl = `https://www.febbox.com/mbp/to_share_page?box_type=${boxType}&mid=${encodeURIComponent(showboxId)}&json=1`;
    const { ok: shareOk, data: shareRes } = await fetchJsonSafe(sharePageUrl, {}, 7000);
    if (!shareOk || !shareRes || shareRes.code !== 1 || !shareRes.data) return [];

    const shareLink = shareRes.data.share_link || shareRes.data.shareLink;
    if (!shareLink) return [];
    const shareKey = shareLink.split('/').filter(Boolean).pop();

    const listUrl = `https://www.febbox.com/file/file_share_list?share_key=${encodeURIComponent(shareKey)}`;
    const { ok: listOk, data: listRes } = await fetchJsonSafe(listUrl, { headers: { 'Accept-Language': 'en' } }, 7000);
    if (!listOk || !listRes || listRes.code !== 1 || !Array.isArray(listRes.data?.file_list)) return [];

    let fids = [];
    if (mediaType === 'movie') {
      fids = listRes.data.file_list.filter((f) => !f.is_dir);
    } else {
      const seasonName = `season ${seasonNum}`;
      const seasonFolder = listRes.data.file_list.find(
        (f) => f.file_name && f.file_name.toLowerCase() === seasonName
      );
      if (!seasonFolder) return [];
      const seasonListUrl = `https://www.febbox.com/file/file_share_list?share_key=${encodeURIComponent(shareKey)}&parent_id=${seasonFolder.fid}&page=1`;
      const { ok: sOk, data: seasonRes } = await fetchJsonSafe(seasonListUrl, { headers: { 'Accept-Language': 'en' } }, 7000);
      if (!sOk || !seasonRes || seasonRes.code !== 1 || !Array.isArray(seasonRes.data?.file_list)) return [];

      const seasonSlug = String(seasonNum).padStart(2, '0');
      const episodeSlug = String(episodeNum).padStart(2, '0');
      fids = seasonRes.data.file_list.filter(
        (f) =>
          f.file_name &&
          (f.file_name.toLowerCase().includes(`s${seasonSlug}e${episodeSlug}`) ||
            f.file_name.toLowerCase().includes(`s${seasonNum}e${episodeNum}`))
      );
    }

    const formattedCookie = uiToken.startsWith('ui=') ? uiToken : `ui=${uiToken}`;
    for (const file of fids) {
      const qualityUrl = `https://www.febbox.com/console/video_quality_list?fid=${encodeURIComponent(file.fid)}&share_key=${encodeURIComponent(shareKey)}`;
      const { ok: qOk, data: qualityRes } = await fetchJsonSafe(
        qualityUrl,
        { headers: { Cookie: formattedCookie } },
        7000
      );

      if (!qOk || !qualityRes || !qualityRes.html) continue;
      const parsed = parseQualityHtml(qualityRes.html);
      for (const q of parsed) {
        const isHls = /\.m3u8(\?|$)/i.test(q.url);
        const isOrg = q.rawQuality === 'ORG' || q.rawQuality === 'ORIGINAL' || q.quality === 'ORG';
        const sizeStr = q.size || cleanSizeLabel(file.file_size || file.size);
        const sizeBytes = parseSizeToBytes(sizeStr);
        streams.push({
          url: q.url,
          quality: q.quality,
          isOrg,
          size: sizeStr,
          videoSizeBytes: Number.isFinite(sizeBytes) && sizeBytes < Number.MAX_SAFE_INTEGER ? sizeBytes : undefined,
          filename: file.file_name || 'ShowBox Stream',
          headers: VIDEO_HEADERS,
          isHls,
        });
      }
    }
  } catch {
    // Soft fail
  }
  return streams;
}

export async function getNuvioShowboxStreams({ token, tmdbInfo, stremioType, season, episode, ossGroup, playbackMode = 'both', debugOut = null }) {
  if (!tmdbInfo?.tmdbId || !token) return [];
  const mediaType = stremioType === 'series' ? 'tv' : 'movie';

  let proxyUrl;
  if (mediaType === 'tv' && season && episode) {
    if (ossGroup) {
      proxyUrl = `${DEFAULT_API_BASE}/tv/${tmdbInfo.tmdbId}/oss=${encodeURIComponent(ossGroup)}/${season}/${episode}?cookie=${encodeURIComponent(token)}`;
    } else {
      proxyUrl = `${DEFAULT_API_BASE}/tv/${tmdbInfo.tmdbId}/${season}/${episode}?cookie=${encodeURIComponent(token)}`;
    }
  } else {
    proxyUrl = `${DEFAULT_API_BASE}/movie/${tmdbInfo.tmdbId}?cookie=${encodeURIComponent(token)}`;
  }

  let showboxId = null;
  let streams = [];

  const { ok, status, data, error } = await fetchJsonSafe(proxyUrl, { headers: WORKING_HEADERS }, 9000);
  if (debugOut) {
    debugOut.proxyStatus = status;
    debugOut.proxyError = error || null;
    debugOut.proxySuccess = Boolean(data?.success);
    debugOut.versionsCount = Array.isArray(data?.versions) ? data.versions.length : 0;
  }

  if (ok && data) {
    if (data.id || data.mid) {
      showboxId = data.id || data.mid;
    } else if (data.data && (data.data.id || data.data.mid)) {
      showboxId = data.data.id || data.data.mid;
    }

    if (data.success && Array.isArray(data.versions)) {
      let fallbackTitle = tmdbInfo.title || 'ShowBox';
      if (mediaType === 'tv' && season && episode) {
        fallbackTitle = `${tmdbInfo.title || 'ShowBox'}.S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
      }

      for (const version of data.versions) {
        const versionName = version.name || fallbackTitle;
        const versionSize = cleanSizeLabel(version.size);
        if (!Array.isArray(version.links)) continue;

        for (const link of version.links) {
          if (!link.url) continue;
          const isHls = /\.m3u8(\?|$)/i.test(link.url);
          const rawQual = String(link.quality || '').toUpperCase().trim();
          const normalizedQuality = normalizeQuality(link.quality || 'ORG');
          const isOrg = rawQual === 'ORG' || rawQual === 'ORIGINAL' || normalizedQuality === 'ORG';
          const linkSize = cleanSizeLabel(link.size) || (isOrg ? versionSize : null);
          const sizeBytes = parseSizeToBytes(linkSize);

          streams.push({
            url: link.url,
            quality: normalizedQuality,
            isOrg,
            size: linkSize,
            videoSizeBytes: Number.isFinite(sizeBytes) && sizeBytes < Number.MAX_SAFE_INTEGER ? sizeBytes : undefined,
            filename: versionName,
            headers: VIDEO_HEADERS,
            isHls,
          });
        }
      }
    }
  }

  if (showboxId) {
    const directStreams = await extractFebBoxShare(showboxId, mediaType, season, episode, token);
    if (directStreams.length > 0) {
      streams = streams.concat(directStreams);
    }
  }

  const seenUrls = new Set();
  const deduped = [];
  for (const s of streams) {
    if (!s?.url) continue;
    const key = s.url.split('?')[0];
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);

    if (playbackMode === 'direct' && !s.isOrg) continue;
    if (playbackMode === 'experimental-hls' && s.isOrg) continue;

    deduped.push(s);
  }

  return deduped;
}
