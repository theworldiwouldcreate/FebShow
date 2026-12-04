import { parseQualityFromLabel, parseSizeToBytes } from '../providers/febbox.js';
import { getLanguageDisplay } from '../subtitles/fetcher.js';

export const FORMATTER_IDS = new Set([
  'star-tiers',
  'star-cinema',
  'star-compact',
  'aiostreams',
  'minimal',
  'balanced',
  'standard',
  'detailed',
  'pawplay',
  'nexus',
  'rb3',
  'cinema',
]);

export const DEFAULT_FORMATTER = 'star-tiers';

/**
 * Star Rating Rules:
 * - ORG (Original untouched file) => 5 stars
 * - 4K / 2160p                    => 4 stars
 * - 1440p / 2K                    => 3.5 stars
 * - 1080p                         => 3 stars
 * - 720p                          => 2 stars
 * - 480p                          => 1.5 stars
 * - 360p                          => 1 star
 */
export function getStarRating(stream) {
  const isOrg = Boolean(stream.isOrg) || String(stream.quality || '').toUpperCase() === 'ORG';
  const detectedFromName = stream.filename ? parseQualityFromLabel(stream.filename) : 'ORG';
  const effectiveRes =
    stream.quality && stream.quality !== 'ORG'
      ? stream.quality
      : detectedFromName !== 'ORG'
      ? detectedFromName
      : 'Original';

  if (isOrg) {
    return {
      stars: 5,
      starIcons: '★★★★★',
      starLabel: '5★ ORG',
      badge: effectiveRes !== 'Original' ? `ORG (${effectiveRes})` : 'ORG',
      effectiveRes,
    };
  }

  const q = String(effectiveRes || '').toLowerCase();
  if (q === '4k' || q === '2160p') {
    return { stars: 4, starIcons: '★★★★☆', starLabel: '4★ 4K', badge: '4K', effectiveRes: '4K' };
  }
  if (q === '1440p' || q === '2k') {
    return { stars: 3.5, starIcons: '★★★✭☆', starLabel: '3.5★ 1440p', badge: '1440p', effectiveRes: '1440p' };
  }
  if (q === '1080p') {
    return { stars: 3, starIcons: '★★★☆☆', starLabel: '3★ 1080p', badge: '1080p', effectiveRes: '1080p' };
  }
  if (q === '720p') {
    return { stars: 2, starIcons: '★★☆☆☆', starLabel: '2★ 720p', badge: '720p', effectiveRes: '720p' };
  }
  if (q === '480p') {
    return { stars: 1.5, starIcons: '★✭☆☆☆', starLabel: '1.5★ 480p', badge: '480p', effectiveRes: '480p' };
  }
  return { stars: 1, starIcons: '★☆☆☆☆', starLabel: '1★ 360p', badge: effectiveRes || '360p', effectiveRes: effectiveRes || '360p' };
}

export function extractMediaTags(stream, cleanTitle, addonLabel) {
  const filename = stream.filename || cleanTitle || 'Stream';
  const upper = filename.toUpperCase();
  const star = getStarRating(stream);

  let rip = '';
  if (upper.includes('REMUX')) rip = 'REMUX';
  else if (upper.includes('WEB-DL') || upper.includes('WEBDL')) rip = 'WEB-DL';
  else if (upper.includes('WEBRIP')) rip = 'WEBRip';
  else if (upper.includes('BLURAY') || upper.includes('BDRIP')) rip = 'BluRay';
  else if (upper.includes('HDRIP')) rip = 'HDRip';

  let codec = '';
  if (upper.includes('AV1')) codec = 'AV1';
  else if (upper.includes('H265') || upper.includes('X265') || upper.includes('HEVC')) codec = 'HEVC';
  else if (upper.includes('H264') || upper.includes('X264') || upper.includes('AVC')) codec = 'H.264';

  const hdr = [];
  if (upper.includes('.DV.') || upper.includes('DOVI') || upper.includes('DOLBY.VISION') || upper.includes('DOLBY VISION')) {
    hdr.push('DV');
  }
  if (upper.includes('HDR10+')) hdr.push('HDR10+');
  else if (upper.includes('HDR10') || upper.includes('.HDR.') || upper.includes(' HDR ')) hdr.push('HDR10');

  const audio = [];
  if (upper.includes('ATMOS')) audio.push('Atmos');
  if (upper.includes('TRUEHD')) audio.push('TrueHD');
  else if (upper.includes('DTS-HD') || upper.includes('DTSHD')) audio.push('DTS-HD');
  else if (upper.includes('DTS')) audio.push('DTS');
  else if (upper.includes('EAC3') || upper.includes('DDP') || upper.includes('DD+')) audio.push('DDP');
  else if (upper.includes('DD5.1') || upper.includes('AC3')) audio.push('DD5.1');
  else if (upper.includes('AAC')) audio.push('AAC');
  if (upper.includes('7.1')) audio.push('7.1');
  else if (upper.includes('5.1')) audio.push('5.1');

  const extMatch = filename.match(/\.(mkv|mp4|avi|m3u8|webm)$/i);
  const ext = extMatch ? extMatch[1].toUpperCase() : stream.isHls ? 'M3U8' : 'MP4';

  const langs = [];
  if (upper.includes('HINDI')) langs.push('Hindi');
  if (upper.includes('TELUGU')) langs.push('Telugu');
  if (upper.includes('TAMIL')) langs.push('Tamil');
  if (upper.includes('MALAYALAM')) langs.push('Malayalam');
  if (upper.includes('ENGLISH') || upper.includes('.ENG.')) langs.push('English');
  if (upper.includes('DUAL')) langs.push('Dual Audio');
  if (upper.includes('MULTI')) langs.push('Multi Audio');

  const groupMatch = filename.match(/-([A-Za-z0-9]+)(?:\.[a-z0-9]{2,4})?$/);
  const group = groupMatch ? groupMatch[1].toUpperCase() : '';
  const brand = addonLabel ? `FebShow (${addonLabel})` : 'FebShow';

  return {
    filename,
    star,
    quality: star.badge,
    effectiveRes: star.effectiveRes,
    size: stream.size || null,
    rip,
    codec,
    hdr,
    audio,
    ext,
    langs,
    group,
    brand,
    isHls: Boolean(stream.isHls),
  };
}

function summarizeSubs(subtitles) {
  if (!Array.isArray(subtitles) || subtitles.length === 0) return '';
  const uniqueLangs = [...new Set(subtitles.map((s) => getLanguageDisplay(s.lang)))].slice(0, 4);
  return `💬 Subs: ${uniqueLangs.join(', ')}`;
}

function cleanDisplayFilename(filename) {
  return String(filename || '')
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatStreamCard(stream, { formatter = DEFAULT_FORMATTER, cleanTitle = '', addonLabel = '', subtitles = [] } = {}) {
  const m = extractMediaTags(stream, cleanTitle, addonLabel);
  const subSummary = summarizeSubs(subtitles);
  const modeTag = m.isHls ? '📡 HLS' : '⚡ Direct';

  switch (formatter) {
    case 'star-tiers': {
      const specLine = [m.size ? `💾 ${m.size}` : null, m.rip, m.codec, ...m.hdr, m.audio.length ? `🔊 ${m.audio.join(' ')}` : null]
        .filter(Boolean)
        .join(' • ');
      const footLine = [modeTag, subSummary, m.langs.length ? `🎧 ${m.langs.join('/')}` : null].filter(Boolean).join(' • ');
      return {
        name: `${m.brand}\n${m.star.starIcons} ${m.star.badge}`,
        title: [cleanTitle || cleanDisplayFilename(m.filename), specLine, footLine].filter(Boolean).join('\n'),
      };
    }

    case 'star-cinema': {
      const visualLine = [m.star.badge, m.rip, m.codec, ...m.hdr].filter(Boolean).join(' · ');
      const soundLine = [...m.audio, ...m.langs].filter(Boolean).join(' · ');
      const metaLine = [m.size ? `📦 ${m.size}` : null, `💿 ${m.ext}`, m.group ? `🏷️ ${m.group}` : null, subSummary]
        .filter(Boolean)
        .join('  ');
      return {
        name: `${m.star.starIcons} ${m.star.badge}\n${m.brand}`,
        title: [`🎞️ ${visualLine}`, soundLine ? `🔊 ${soundLine}` : null, metaLine, `📄 ${m.filename}`]
          .filter(Boolean)
          .join('\n'),
      };
    }

    case 'star-compact': {
      const details = [m.size, m.codec, ...m.hdr, subSummary].filter(Boolean).join(' · ');
      return {
        name: `${m.star.starIcons} ${m.star.badge}`,
        title: [cleanTitle || m.brand, details].filter(Boolean).join('\n'),
      };
    }

    case 'aiostreams': {
      const topSpecs = [m.star.starIcons, m.size, m.rip, m.codec, ...m.hdr].filter(Boolean).join(' • ');
      const audioSpecs = [...m.audio, ...m.langs, subSummary].filter(Boolean).join(' • ');
      return {
        name: `${modeTag} | ${m.brand}\n${m.star.badge}`,
        title: [cleanTitle ? `🎬 ${cleanTitle}` : null, `📊 ${topSpecs}`, audioSpecs ? `🎧 ${audioSpecs}` : null, `📁 ${m.filename}`]
          .filter(Boolean)
          .join('\n'),
      };
    }

    case 'minimal':
      return { name: m.effectiveRes, title: '' };

    case 'balanced':
      return { name: cleanTitle || m.brand, title: m.effectiveRes };

    case 'standard': {
      const extras = [m.size, ...m.hdr, m.codec, ...m.audio, subSummary].filter(Boolean).join(' · ');
      return {
        name: cleanTitle || m.brand,
        title: [m.effectiveRes + (m.isHls ? ' · HLS' : ''), extras, m.isHls ? '⚠ HLS stream may not seek cleanly' : null]
          .filter(Boolean)
          .join('\n'),
      };
    }

    case 'detailed': {
      const extras = [m.size, ...m.hdr, m.codec, ...m.audio, subSummary].filter(Boolean).join(' · ');
      return {
        name: `${m.brand} ${m.effectiveRes}${m.isHls ? ' · HLS' : ''}`.trim(),
        title: [cleanDisplayFilename(m.filename), extras, m.isHls ? '⚠ HLS stream may not seek cleanly' : null]
          .filter(Boolean)
          .join('\n'),
      };
    }

    case 'pawplay': {
      const tags = [m.quality, m.rip, m.codec, m.ext].filter(Boolean);
      const lines = [
        `🍿 ${m.filename}`,
        `🎞️ ${tags.join(' • ')}`,
        `🚀 Source: ${m.brand}`,
        m.size ? `💾 ${m.size}` : null,
        m.langs.length ? `🎧 Audio: ${m.langs.join(', ')}` : null,
        subSummary || null,
      ].filter(Boolean);
      return {
        name: `🎬 ${m.brand} • ${m.quality}`,
        title: lines.join('\n'),
      };
    }

    case 'nexus': {
      const upperLabel = addonLabel ? addonLabel.toUpperCase() : 'FEBSHOW';
      const specLine = [m.rip, m.codec, ...m.hdr].filter(Boolean).join(' • ');
      const audioLine = [...m.audio, ...m.langs].filter(Boolean).join(' ');
      const lines = [
        `🚀 INSTANT ✅ FEBBOX${m.group ? ` 🏷️ ${m.group}` : ''}`,
        specLine ? `🎬 🍿 ${specLine}` : `🎬 🍿 ${m.ext || 'STREAM'}`,
        audioLine ? `🎛️ 🎶 ${audioLine}` : null,
        `📁 ${m.filename}`,
        `${m.size ? `💾 ${m.size} ` : ''}${subSummary ? `${subSummary} ` : ''}🔍 ${m.brand}`,
      ].filter(Boolean);
      return {
        name: `🖥️ ${m.effectiveRes.toUpperCase()} ⚡ ${upperLabel}`,
        title: lines.join('\n'),
      };
    }

    case 'rb3': {
      const videoLine = [...m.hdr, m.codec, m.ext].filter(Boolean).join(' • ');
      const audioLine = [...m.audio, ...m.langs].filter(Boolean).join(' ');
      const lines = [
        `📁 ${m.filename}`,
        videoLine ? `🎬 ${videoLine}` : null,
        audioLine ? `🔮 ${audioLine}` : null,
        `${m.size ? `💾 ${m.size}` : '💾 Direct'}${m.group ? ` 🏷️ ${m.group}` : ''}${subSummary ? ` • ${subSummary}` : ''}`,
        `🔍 ${m.brand}`,
      ].filter(Boolean);
      return {
        name: `FS ⚡ ${m.quality}${m.rip ? ` ${m.rip}` : ''}`,
        title: lines.join('\n'),
      };
    }

    case 'cinema':
    default: {
      const visualLine = [m.quality, m.rip, m.codec, ...m.hdr].filter(Boolean).join(' · ');
      const soundLine = [...m.audio, ...m.langs].filter(Boolean).join(' · ');
      const footParts = [
        m.size ? `📦 ${m.size}` : null,
        m.ext ? `💿 ${m.ext}` : null,
        m.group ? `🏷️ ${m.group}` : null,
        subSummary || null,
      ].filter(Boolean);
      return {
        name: `🎬 ${m.brand}`,
        title: [`🎞️ ${visualLine}`, soundLine ? `🔊 ${soundLine}` : null, footParts.length ? footParts.join('  ') : null, `📄 ${m.filename}`]
          .filter(Boolean)
          .join('\n'),
      };
    }
  }
}

export function sortStreamsByStarTier(streams) {
  return [...streams].sort((a, b) => {
    const sa = getStarRating(a).stars;
    const sb = getStarRating(b).stars;
    if (sb !== sa) return sb - sa;
    if (Boolean(a.isHls) !== Boolean(b.isHls)) return a.isHls ? 1 : -1;
    return parseSizeToBytes(b.size) - parseSizeToBytes(a.size);
  });
}
