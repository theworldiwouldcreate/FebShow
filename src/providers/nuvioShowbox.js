import CryptoJS from 'crypto-js';

const TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';
const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const DEFAULT_API_BASE = 'https://id-mapping-api-showbox-proxy.hf.space/api/media';
const SHOWBOX_ORIGIN = 'https://www.showbox.media';
const FEBBOX_ORIGIN = 'https://www.febbox.com';

const WORKING_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json',
  'Accept-Language': 'en-US,en;q=0.9',
  'Content-Type': 'application/json',
};

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

const VIDEO_HEADERS = {
  Accept: '*/*',
  'Accept-Language': 'en-US,en;q=0.8',
  Connection: 'keep-alive',
  Range: 'bytes=0-',
  Referer: 'https://www.febbox.com/',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
};

function decryptUiToken(rawToken) {
  const t = String(rawToken || '').trim().replace(/^ui=/i, '');
  if (!t) return '';
  if (t.startsWith('eyJ')) {
    try {
      const parsedWords = CryptoJS.enc.Base64.parse(t);
      const decodedStr = parsedWords.toString(CryptoJS.enc.Utf8);
      const parsed = JSON.parse(decodedStr);
      if (parsed && parsed.encrypt_data) {
        const key = CryptoJS.enc.Utf8.parse('123d6cedf626dy54233aa1w6');
        const iv = CryptoJS.enc.Utf8.parse('wEiphTn!');
        const decrypted = CryptoJS.TripleDES.decrypt(parsed.encrypt_data, key, {
          iv,
          mode: CryptoJS.mode.CBC,
          padding: CryptoJS.pad.Pkcs7,
        });
        const decryptedJson = JSON.parse(decrypted.toString(CryptoJS.enc.Utf8));
        if (decryptedJson && decryptedJson.uid) {
          return String(decryptedJson.uid);
        }
      }
    } catch {
      // Keep raw token if not an encrypted payload
    }
  }
  return t;
}

export function normalizeQuality(qualityStr) {
  if (!qualityStr) return 'ORG';
  const quality = String(qualityStr).toUpperCase().trim();
  if (quality === 'ORG' || quality === 'ORIGINAL') return 'ORG';
  if (quality === '4K' || quality === '2160P') return '4K';
  if (quality === '1440P' || quality === '2K') return '1440p';
  if (quality === '1080P' || quality === 'FHD') return '1080p';
  if (quality === '720P' || quality === 'HD') return '720p';
  if (quality === '480P' || quality === 'SD') return '480p';
  if (quality === '360P') return '360p';
  if (quality === '240P') return '240p';
  const match = qualityStr.match(/(\d{3,4})[pP]?/);
  if (match) {
    const resolution = parseInt(match[1], 10);
    if (resolution >= 2160) return '4K';
    if (resolution >= 1440) return '1440p';
    if (resolution >= 1080) return '1080p';
    if (resolution >= 720) return '720p';
    if (resolution >= 480) return '480p';
    if (resolution >= 360) return '360p';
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
    const value = parseFloat(match[1]);
    const unit = units[match[2]];
    if (!Number.isNaN(value) && unit) return Math.floor(val * unit);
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

function parseQualityHtmlBlocks(html) {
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
    const rawQual = qualMatch ? qualMatch[1].trim() : 'ORG';

    out.push({
      url,
      rawQuality: rawQual.toUpperCase(),
      quality: normalizeQuality(rawQual),
      size: cleanSizeLabel(sizeMatch ? sizeMatch[1].trim() : null),
    });
  }
  return out;
}

async function fetchTMDBDetails(tmdbId, mediaType, apiKey) {
  const key = apiKey || TMDB_API_KEY;
  const endpoint = mediaType === 'tv' ? 'tv' : 'movie';
  try {
    const resp = await fetch(`${TMDB_BASE_URL}/${endpoint}/${tmdbId}?api_key=${key}`);
    if (!resp.ok) return { title: `TMDB ID ${tmdbId}`, year: null };
    const data = await resp.json();
    const title = mediaType === 'tv' ? data.name : data.title;
    const releaseDate = mediaType === 'tv' ? data.first_air_date : data.release_date;
    const year = releaseDate ? parseInt(releaseDate.split('-')[0], 10) : null;
    return { title: title || `TMDB ID ${tmdbId}`, year: Number.isNaN(year) ? null : year };
  } catch {
    return { title: `TMDB ID ${tmdbId}`, year: null };
  }
}

async function resolveFilesFromShareKey(shareKey, mediaType, seasonNum, episodeNum, uiToken) {
  const streams = [];
  if (!shareKey) return streams;
  const formattedCookie = uiToken.startsWith('ui=') ? uiToken : `ui=${uiToken}`;

  const listUrl = `${FEBBOX_ORIGIN}/file/file_share_list?share_key=${encodeURIComponent(shareKey)}&pwd=&parent_id=0&is_html=0`;
  const listRes = await fetch(listUrl, {
    headers: {
      ...BROWSER_HEADERS,
      'X-Requested-With': 'XMLHttpRequest',
      Referer: `${FEBBOX_ORIGIN}/share/${shareKey}`,
      Cookie: formattedCookie,
    },
  })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);

  if (!listRes || listRes.code !== 1 || !Array.isArray(listRes.data?.file_list)) return [];

  let targetFiles = [];
  if (mediaType === 'movie') {
    targetFiles = listRes.data.file_list.filter((f) => !f.is_dir);
  } else {
    const seasonFolder = listRes.data.file_list.find(
      (f) => f.is_dir && f.file_name && new RegExp(`season[^0-9]{0,3}0*${Number(seasonNum)}\\b`, 'i').test(f.file_name)
    );
    if (!seasonFolder) return [];
    const sUrl = `${FEBBOX_ORIGIN}/file/file_share_list?share_key=${encodeURIComponent(shareKey)}&parent_id=${encodeURIComponent(seasonFolder.fid)}&page=1&is_html=0`;
    const sRes = await fetch(sUrl, {
      headers: {
        ...BROWSER_HEADERS,
        'X-Requested-With': 'XMLHttpRequest',
        Referer: `${FEBBOX_ORIGIN}/share/${shareKey}`,
        Cookie: formattedCookie,
      },
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);

    if (!sRes || sRes.code !== 1 || !Array.isArray(sRes.data?.file_list)) return [];
    const sPad = String(seasonNum).padStart(2, '0');
    const ePad = String(episodeNum).padStart(2, '0');
    targetFiles = sRes.data.file_list.filter(
      (f) =>
        !f.is_dir &&
        f.file_name &&
        (f.file_name.toLowerCase().includes(`s${sPad}e${ePad}`) ||
          f.file_name.toLowerCase().includes(`s${seasonNum}e${episodeNum}`))
    );
  }

  for (const file of targetFiles) {
    const qUrl = `${FEBBOX_ORIGIN}/console/video_quality_list?fid=${encodeURIComponent(file.fid)}&share_key=${encodeURIComponent(shareKey)}`;
    const qRes = await fetch(qUrl, {
      headers: {
        ...BROWSER_HEADERS,
        'X-Requested-With': 'XMLHttpRequest',
        Referer: `${FEBBOX_ORIGIN}/share/${shareKey}`,
        Cookie: formattedCookie,
      },
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);

    if (!qRes || !qRes.html) continue;
    const parsed = parseQualityHtmlBlocks(qRes.html);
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

  return streams;
}

async function extractFebBoxShare(showboxId, mediaType, seasonNum, episodeNum, uiToken) {
  try {
    const boxType = mediaType === 'tv' ? 2 : 1;
    const sharePageUrl = `${FEBBOX_ORIGIN}/mbp/to_share_page?box_type=${boxType}&mid=${encodeURIComponent(showboxId)}&json=1`;
    const shareRes = await fetch(sharePageUrl, { headers: BROWSER_HEADERS })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (!shareRes || shareRes.code !== 1 || !shareRes.data) return [];

    const shareLink = shareRes.data.share_link || shareRes.data.shareLink;
    if (!shareLink) return [];
    const shareKey = shareLink.split('/').filter(Boolean).pop();
    return await resolveFilesFromShareKey(shareKey, mediaType, seasonNum, episodeNum, uiToken);
  } catch {
    return [];
  }
}

async function fallbackDirectShowboxSearch(mediaInfo, mediaType, seasonNum, episodeNum, uiToken) {
  if (!mediaInfo?.title) return [];
  try {
    const cleanTitle = mediaInfo.title.replace(/[^a-z0-9]+/gi, ' ').trim();
    const searchUrl = `${SHOWBOX_ORIGIN}/search?keyword=${encodeURIComponent(cleanTitle)}`;
    const html = await fetch(searchUrl, { headers: BROWSER_HEADERS })
      .then((r) => (r.ok ? r.text() : ''))
      .catch(() => '');
    if (!html) return [];

    const pathPrefix = mediaType === 'tv' ? '/tv/t-' : '/movie/m-';
    const linkRe = /href=["'](\/(movie|tv)\/(m|t)-[^"']+?-\d{4})["']/gi;
    const candidates = [];
    let m;
    while ((m = linkRe.exec(html)) !== null) {
      if (m[1].startsWith(pathPrefix) && !candidates.includes(m[1])) {
        candidates.push(m[1]);
      }
    }

    for (const path of candidates.slice(0, 3)) {
      const detailHtml = await fetch(`${SHOWBOX_ORIGIN}${path}`, { headers: BROWSER_HEADERS })
        .then((r) => (r.ok ? r.text() : ''))
        .catch(() => '');
      const idMatch = detailHtml.match(/share_link[\s\S]{0,180}?['"]id['"]\s*:\s*(\d+)\s*,\s*['"]type['"]\s*:\s*(\d)/);
      if (!idMatch) continue;

      const shareJson = await fetch(
        `${SHOWBOX_ORIGIN}/index/share_link?id=${encodeURIComponent(idMatch[1])}&type=${encodeURIComponent(idMatch[2])}`,
        { headers: { ...BROWSER_HEADERS, 'X-Requested-With': 'XMLHttpRequest' } }
      )
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);

      const link = shareJson?.data?.link;
      if (!link) continue;
      const shareKey = String(link).split('/').filter(Boolean).pop();
      const found = await resolveFilesFromShareKey(shareKey, mediaType, seasonNum, episodeNum, uiToken);
      if (found.length > 0) return found;
    }
  } catch {
    // Soft fail
  }
  return [];
}

function processShowBoxResponse(data, mediaInfo, mediaType, seasonNum, episodeNum) {
  const streams = [];
  if (!data || !data.success || !Array.isArray(data.versions) || data.versions.length === 0) {
    return streams;
  }

  let streamTitle = mediaInfo.title || 'Unknown Title';
  if (mediaInfo.year) streamTitle += ` (${mediaInfo.year})`;
  if (mediaType === 'tv' && seasonNum && episodeNum) {
    streamTitle = `${mediaInfo.title || 'Unknown'}.S${String(seasonNum).padStart(2, '0')}E${String(episodeNum).padStart(2, '0')}`;
    if (mediaInfo.year) streamTitle += ` (${mediaInfo.year})`;
  }

  data.versions.forEach((version, versionIndex) => {
    const versionName = version.name || streamTitle;
    const versionSize = cleanSizeLabel(version.size);
    if (!Array.isArray(version.links)) return;

    for (const link of version.links) {
      if (!link || !link.url) continue;
      const rawQual = String(link.quality || '').toUpperCase().trim();
      const normalizedQuality = normalizeQuality(link.quality || 'ORG');
      const isOrg = rawQual === 'ORG' || rawQual === 'ORIGINAL' || normalizedQuality === 'ORG';
      const linkSize = cleanSizeLabel(link.size) || (isOrg ? versionSize : null);
      const sizeBytes = parseSizeToBytes(linkSize);
      const isHls = /\.m3u8(\?|$)/i.test(link.url);

      streams.push({
        url: link.url,
        quality: normalizedQuality,
        isOrg,
        size: linkSize,
        videoSizeBytes: Number.isFinite(sizeBytes) && sizeBytes < Number.MAX_SAFE_INTEGER ? sizeBytes : undefined,
        filename: data.versions.length > 1 ? `${versionName} [V${versionIndex + 1}]` : versionName,
        headers: VIDEO_HEADERS,
        isHls,
      });
    }
  });

  return streams;
}

export async function getNuvioShowboxStreams({
  token,
  tmdbInfo,
  stremioType,
  season,
  episode,
  ossGroup,
  playbackMode = 'both',
  tmdbApiKey = TMDB_API_KEY,
  proxyBase = DEFAULT_API_BASE,
  debugOut = null,
}) {
  const uiToken = decryptUiToken(token);
  if (!tmdbInfo?.tmdbId || !uiToken) return [];

  const mediaType = stremioType === 'series' ? 'tv' : 'movie';
  const mediaInfo =
    tmdbInfo.title && tmdbInfo.year
      ? { title: tmdbInfo.title, year: tmdbInfo.year }
      : await fetchTMDBDetails(tmdbInfo.tmdbId, mediaType, tmdbApiKey);

  const apiBase = String(proxyBase || DEFAULT_API_BASE).replace(/\/+$/, '');
  let proxyUrl;
  if (mediaType === 'tv' && season && episode) {
    proxyUrl = ossGroup
      ? `${apiBase}/tv/${tmdbInfo.tmdbId}/oss=${encodeURIComponent(ossGroup)}/${season}/${episode}?cookie=${encodeURIComponent(uiToken)}`
      : `${apiBase}/tv/${tmdbInfo.tmdbId}/${season}/${episode}?cookie=${encodeURIComponent(uiToken)}`;
  } else {
    proxyUrl = `${apiBase}/movie/${tmdbInfo.tmdbId}?cookie=${encodeURIComponent(uiToken)}`;
  }

  let showboxId = null;
  let streams = [];

  try {
    const response = await fetch(proxyUrl, { headers: WORKING_HEADERS });
    if (debugOut) debugOut.proxyStatus = response.status;
    if (response.ok) {
      const data = await response.json();
      if (debugOut) {
        debugOut.proxySuccess = Boolean(data?.success);
        debugOut.versionsCount = Array.isArray(data?.versions) ? data.versions.length : 0;
      }
      streams = processShowBoxResponse(data, mediaInfo, mediaType, season, episode);
      if (data.id || data.mid) {
        showboxId = data.id || data.mid;
      } else if (data.data && (data.data.id || data.data.mid)) {
        showboxId = data.data.id || data.data.mid;
      }
    }
  } catch (err) {
    if (debugOut) debugOut.proxyError = String(err?.message || err);
  }

  if (showboxId) {
    const directStreams = await extractFebBoxShare(showboxId, mediaType, season, episode, uiToken);
    if (directStreams.length > 0) {
      streams = streams.concat(directStreams);
    }
  }

  if (streams.length === 0) {
    const searchedStreams = await fallbackDirectShowboxSearch(mediaInfo, mediaType, season, episode, uiToken);
    if (debugOut) debugOut.fallbackSearchCount = searchedStreams.length;
    streams = streams.concat(searchedStreams);
  }

  const seenUrls = new Set();
  const filtered = [];
  for (const s of streams) {
    if (!s?.url) continue;
    const key = s.url.split('?')[0];
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);

    if (playbackMode === 'direct' && !s.isOrg) continue;
    if (playbackMode === 'experimental-hls' && s.isOrg) continue;

    filtered.push(s);
  }

  return filtered;
}
