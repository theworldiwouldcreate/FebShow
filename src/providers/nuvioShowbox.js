import { parseQualityFromLabel, parseQualityListHtml, parseSizeToBytes, cleanSizeLabel } from './febbox.js';

const DEFAULT_API_BASE = 'https://id-mapping-api-showbox-proxy.hf.space/api/media';
const WORKING_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json',
  'Accept-Language': 'en-US,en;q=0.9',
  'Content-Type': 'application/json',
};

async function fetchProxyWithRetry(url) {
  let lastStatus = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const resp = await fetch(url, { headers: WORKING_HEADERS });
      lastStatus = resp.status;
      if (resp.ok) {
        const data = await resp.json();
        return { data, status: resp.status };
      }
      if ((resp.status === 429 || resp.status >= 500) && attempt < 2) {
        await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
        continue;
      }
      return { data: null, status: resp.status };
    } catch {
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
    }
  }
  return { data: null, status: lastStatus || 'network_error' };
}

function collectLinksDeep(node, inheritedQuality = null, out = [], seen = new Set()) {
  if (!node || typeof node !== 'object') return out;

  if (Array.isArray(node)) {
    for (const item of node) {
      collectLinksDeep(item, inheritedQuality, out, seen);
    }
    return out;
  }

  const rawUrl = node.url || node.file || node.src || node.link || node.streamUrl;
  const qual = node.quality || node.label || node.res || node.resolution || inheritedQuality;
  if (typeof rawUrl === 'string' && rawUrl.startsWith('http') && !seen.has(rawUrl)) {
    seen.add(rawUrl);
    out.push({
      url: rawUrl,
      quality: qual,
      size: node.size || node.fileSize || null,
    });
  }

  for (const [k, v] of Object.entries(node)) {
    if (!v || typeof v !== 'object') {
      if (typeof v === 'string' && v.startsWith('http') && !seen.has(v)) {
        seen.add(v);
        out.push({ url: v, quality: k, size: null });
      }
      continue;
    }
    const nextQual = /^(org|original|4k|2160p|1440p|2k|1080p|720p|480p|360p|hd|sd)$/i.test(k) ? k : qual;
    collectLinksDeep(v, nextQual, out, seen);
  }
  return out;
}

async function extractDirectShareByMid(showboxId, mediaType, seasonNum, episodeNum, token, debugOut = null) {
  const streams = [];
  try {
    const boxType = mediaType === 'tv' ? 2 : 1;
    const sharePageUrl = `https://www.febbox.com/mbp/to_share_page?box_type=${boxType}&mid=${encodeURIComponent(showboxId)}&json=1`;
    const authHeaders = {
      'User-Agent': WORKING_HEADERS['User-Agent'],
      'Accept': 'application/json, text/javascript, */*; q=0.01',
      'Accept-Language': 'en-US,en;q=0.9',
      'X-Requested-With': 'XMLHttpRequest',
      Cookie: `ui=${token}`,
    };

    const shareRes = await fetch(sharePageUrl, { headers: authHeaders }).then((r) => r.json());
    if (!shareRes || shareRes.code !== 1 || !shareRes.data) return [];

    const shareLink = shareRes.data.share_link || shareRes.data.shareLink;
    if (!shareLink) return [];
    const shareKey = shareLink.split('/').filter(Boolean).pop();

    const listUrl = `https://www.febbox.com/file/file_share_list?share_key=${encodeURIComponent(shareKey)}&pwd=&parent_id=0&is_html=0`;
    const listRes = await fetch(listUrl, {
      headers: { ...authHeaders, Referer: `https://www.febbox.com/share/${shareKey}` },
    }).then((r) => r.json());
    if (!listRes || listRes.code !== 1 || !Array.isArray(listRes.data?.file_list)) return [];

    let fids = [];
    if (mediaType === 'movie') {
      const files = listRes.data.file_list.filter((f) => !f.is_dir);
      const mainFiles = files.filter((f) => {
        const bytes = parseSizeToBytes(f.file_size || f.size);
        return bytes >= 60 * 1024 * 1024 && !/\b(sample|trailer|teaser)\b/i.test(f.file_name || '');
      });
      fids = mainFiles.length > 0 ? mainFiles : files;
    } else {
      const seasonName = `season ${seasonNum}`;
      const seasonFolder = listRes.data.file_list.find(
        (f) => f.file_name && f.file_name.toLowerCase() === seasonName
      );
      if (!seasonFolder) return [];
      const seasonListUrl = `https://www.febbox.com/file/file_share_list?share_key=${encodeURIComponent(shareKey)}&parent_id=${seasonFolder.fid}&page=1&is_html=0`;
      const seasonRes = await fetch(seasonListUrl, {
        headers: { ...authHeaders, Referer: `https://www.febbox.com/share/${shareKey}` },
      }).then((r) => r.json());
      if (!seasonRes || seasonRes.code !== 1 || !Array.isArray(seasonRes.data?.file_list)) return [];

      const sPad = String(seasonNum).padStart(2, '0');
      const ePad = String(episodeNum).padStart(2, '0');
      fids = seasonRes.data.file_list.filter(
        (f) =>
          f.file_name &&
          (f.file_name.toLowerCase().includes(`s${sPad}e${ePad}`) ||
            f.file_name.toLowerCase().includes(`s${seasonNum}e${episodeNum}`))
      );
    }

    const videoHeaders = {
      Accept: '*/*',
      'Accept-Language': 'en-US,en;q=0.8',
      Connection: 'keep-alive',
      Range: 'bytes=0-',
      Referer: 'https://www.febbox.com/',
      'User-Agent': WORKING_HEADERS['User-Agent'],
    };

    for (const file of fids) {
      const qualityUrl = `https://www.febbox.com/console/video_quality_list?fid=${encodeURIComponent(file.fid)}&share_key=${encodeURIComponent(shareKey)}`;
      const qualityRes = await fetch(qualityUrl, {
        headers: { ...authHeaders, Referer: `https://www.febbox.com/share/${shareKey}` },
      })
        .then((r) => r.json())
        .catch(() => null);

      if (!qualityRes || !qualityRes.html) continue;
      const parsed = parseQualityListHtml(qualityRes.html);
      for (const q of parsed) {
        const isHls = /\.m3u8(\?|$)/i.test(q.url);
        const rawUpper = String(q.rawQuality || '').toUpperCase();
        const isOrg = rawUpper === 'ORG' || rawUpper === 'ORIGINAL' || q.quality === 'ORG';
        const sizeStr = cleanSizeLabel(q.size) || (isOrg ? cleanSizeLabel(file.file_size || file.size) : null);
        const sizeBytes = parseSizeToBytes(sizeStr);
        streams.push({
          url: q.url,
          quality: q.quality,
          isOrg,
          size: sizeStr,
          videoSizeBytes: Number.isFinite(sizeBytes) && sizeBytes < Number.MAX_SAFE_INTEGER ? sizeBytes : undefined,
          filename: file.file_name || q.name || 'ShowBox Stream',
          headers: videoHeaders,
          engine: 'ShowBox',
          isHls,
        });
      }
    }
  } catch {
    // Soft fail
  }
  return streams;
}

export async function resolveNuvioShowboxEngine({ token, tmdbInfo, stremioType, season, episode, ossGroup, debugOut = null }) {
  if (!tmdbInfo?.tmdbId || !token) return [];
  const mediaType = stremioType === 'series' ? 'tv' : 'movie';

  let proxyUrl;
  if (mediaType === 'tv' && season && episode) {
    proxyUrl = ossGroup
      ? `${DEFAULT_API_BASE}/tv/${tmdbInfo.tmdbId}/oss=${encodeURIComponent(ossGroup)}/${season}/${episode}?cookie=${encodeURIComponent(token)}`
      : `${DEFAULT_API_BASE}/tv/${tmdbInfo.tmdbId}/${season}/${episode}?cookie=${encodeURIComponent(token)}`;
  } else {
    proxyUrl = `${DEFAULT_API_BASE}/movie/${tmdbInfo.tmdbId}?cookie=${encodeURIComponent(token)}`;
  }

  const streams = [];
  let showboxId = null;

  try {
    const resp = await fetch(proxyUrl, { headers: WORKING_HEADERS });
    const rawText = await resp.text();
    let data = null;
    try {
      data = JSON.parse(rawText);
    } catch {
      data = null;
    }

    if (debugOut) {
      debugOut.proxyStatus = resp.status;
      debugOut.proxySnippet = rawText.slice(0, 400);
    }

    if (data) {
      showboxId = data.id || data.mid || data.data?.id || data.data?.mid || null;
      const versionsList = Array.isArray(data.versions)
        ? data.versions
        : data.versions && typeof data.versions === 'object'
        ? Object.values(data.versions)
        : [];

      let fallbackName = tmdbInfo.title || 'ShowBox';
      if (mediaType === 'tv' && season && episode) {
        fallbackName += `.S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
      }

      for (const version of versionsList) {
        const verSize = cleanSizeLabel(version?.size);
        const linkList = collectLinksDeep(version);
        const knownOrgSize =
          verSize ||
          linkList.map((l) => cleanSizeLabel(l.size)).find((s) => s !== null) ||
          null;

        for (const link of linkList) {
          if (!link.url) continue;
          const isHls = /\.m3u8(\?|$)/i.test(link.url);
          const rawQualUpper = String(link.quality || '').toUpperCase();
          const normQual = parseQualityFromLabel(link.quality || version?.name || 'ORG');
          const isOrg = rawQualUpper === 'ORG' || rawQualUpper === 'ORIGINAL' || normQual === 'ORG';
          const sizeStr = cleanSizeLabel(link.size) || (isOrg ? knownOrgSize : null);
          const sizeBytes = parseSizeToBytes(sizeStr);

          if (mediaType === 'movie' && sizeBytes < 60 * 1024 * 1024) continue;

          streams.push({
            url: link.url,
            quality: normQual,
            isOrg,
            size: sizeStr,
            videoSizeBytes: Number.isFinite(sizeBytes) && sizeBytes < Number.MAX_SAFE_INTEGER ? sizeBytes : undefined,
            filename: version?.name || fallbackName,
            engine: 'ShowBox',
            isHls,
          });
        }
      }
    }
  } catch (err) {
    if (debugOut) debugOut.proxyError = String(err?.message || err);
  }

  if (showboxId) {
    const directStreams = await extractDirectShareByMid(showboxId, mediaType, season, episode, token, debugOut);
    streams.push(...directStreams);
  }

  return streams;
}
