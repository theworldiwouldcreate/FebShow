import { parseQualityFromLabel, parseQualityListHtml, parseSizeToBytes } from './febbox.js';

const DEFAULT_API_BASE = 'https://id-mapping-api-showbox-proxy.hf.space/api/media';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function formatFileSize(sizeStr) {
  if (!sizeStr) return null;
  if (typeof sizeStr === 'string' && /(GB|MB|KB)/i.test(sizeStr)) return sizeStr;
  if (typeof sizeStr === 'number') {
    const gb = sizeStr / (1024 * 1024 * 1024);
    if (gb >= 1) return `${gb.toFixed(2)} GB`;
    return `${(sizeStr / (1024 * 1024)).toFixed(2)} MB`;
  }
  return String(sizeStr);
}

async function extractDirectShareByMid(showboxId, mediaType, seasonNum, episodeNum, token) {
  const streams = [];
  try {
    const boxType = mediaType === 'tv' ? 2 : 1;
    const sharePageUrl = `https://www.febbox.com/mbp/to_share_page?box_type=${boxType}&mid=${encodeURIComponent(showboxId)}&json=1`;
    const shareRes = await fetch(sharePageUrl, { headers: { 'User-Agent': USER_AGENT } }).then((r) => r.json());
    if (!shareRes || shareRes.code !== 1 || !shareRes.data) return [];

    const shareLink = shareRes.data.share_link || shareRes.data.shareLink;
    if (!shareLink) return [];
    const shareKey = shareLink.split('/').filter(Boolean).pop();

    const listUrl = `https://www.febbox.com/file/file_share_list?share_key=${encodeURIComponent(shareKey)}`;
    const listRes = await fetch(listUrl, { headers: { 'Accept-Language': 'en', 'User-Agent': USER_AGENT } }).then((r) => r.json());
    if (!listRes || listRes.code !== 1 || !Array.isArray(listRes.data?.file_list)) return [];

    let fids = [];
    if (mediaType === 'movie') {
      fids = listRes.data.file_list;
    } else {
      const seasonName = `season ${seasonNum}`;
      const seasonFolder = listRes.data.file_list.find(
        (f) => f.file_name && f.file_name.toLowerCase() === seasonName
      );
      if (!seasonFolder) return [];
      const seasonListUrl = `https://www.febbox.com/file/file_share_list?share_key=${encodeURIComponent(shareKey)}&parent_id=${seasonFolder.fid}&page=1`;
      const seasonRes = await fetch(seasonListUrl, { headers: { 'Accept-Language': 'en', 'User-Agent': USER_AGENT } }).then((r) => r.json());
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
      'User-Agent': USER_AGENT,
    };

    for (const file of fids) {
      const qualityUrl = `https://www.febbox.com/console/video_quality_list?fid=${encodeURIComponent(file.fid)}&share_key=${encodeURIComponent(shareKey)}`;
      const qualityRes = await fetch(qualityUrl, {
        headers: { Cookie: `ui=${token}`, 'User-Agent': USER_AGENT },
      })
        .then((r) => r.json())
        .catch(() => null);

      if (!qualityRes || !qualityRes.html) continue;
      const parsed = parseQualityListHtml(qualityRes.html);
      for (const q of parsed) {
        const isHls = /\.m3u8(\?|$)/i.test(q.url);
        const sizeStr = q.size || formatFileSize(file.file_size) || null;
        const sizeBytes = parseSizeToBytes(sizeStr);
        streams.push({
          url: q.url,
          quality: q.quality,
          isOrg: q.rawQuality === 'ORG' || q.quality === 'ORG' || !isHls,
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

export async function resolveNuvioShowboxEngine({ token, tmdbInfo, stremioType, season, episode, ossGroup }) {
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
    const resp = await fetch(proxyUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
    });
    if (resp.ok) {
      const data = await resp.json();
      showboxId = data.id || data.mid || data.data?.id || data.data?.mid || null;

      if (data?.success && Array.isArray(data.versions)) {
        let fallbackName = tmdbInfo.title || 'ShowBox';
        if (mediaType === 'tv' && season && episode) {
          fallbackName += `.S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
        }

        for (const version of data.versions) {
          const verSize = version.size || null;
          if (!Array.isArray(version.links)) continue;
          for (const link of version.links) {
            if (!link.url) continue;
            const isHls = /\.m3u8(\?|$)/i.test(link.url);
            const normQual = parseQualityFromLabel(link.quality || version.name || 'ORG');
            const sizeStr = formatFileSize(link.size || verSize);
            const sizeBytes = parseSizeToBytes(sizeStr);
            streams.push({
              url: link.url,
              quality: normQual,
              isOrg: String(link.quality || '').toUpperCase() === 'ORG' || normQual === 'ORG' || !isHls,
              size: sizeStr,
              videoSizeBytes: Number.isFinite(sizeBytes) && sizeBytes < Number.MAX_SAFE_INTEGER ? sizeBytes : undefined,
              filename: version.name || fallbackName,
              engine: 'ShowBox',
              isHls,
            });
          }
        }
      }
    }
  } catch {
    // Proxy unavailable
  }

  if (showboxId) {
    const directStreams = await extractDirectShareByMid(showboxId, mediaType, season, episode, token);
    streams.push(...directStreams);
  }

  return streams;
}
