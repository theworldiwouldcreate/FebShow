import { parseQualityFromLabel, parseSizeToBytes, cleanSizeLabel } from '../providers/febbox.js';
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
 * Star Rating & Distinct Visual Tier Rules:
 * - ORG (Original untouched file) => 5 stars (👑 ★★★★★)
 * - 4K / 2160p                    => 4 stars (💎 ★★★★☆)
 * - 1440p / 2K                    => 3.5 stars (💠 ★★★✭☆)
 * - 1080p                         => 3 stars (🔷 ★★★☆☆)
 * - 720p                          => 2 stars (🟢 ★★☆☆☆)
 * - 480p                          => 1.5 stars (🟡 ★✭☆☆☆)
 * - 360p                          => 1 star (🔸 ★☆☆☆☆)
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
      tierIcon: '👑',
      starIcons: '★★★★★',
      shortStar: '5★',
      badge: effectiveRes !== 'Original' ? `ORG (${effectiveRes})` : 'ORG',
      effectiveRes,
    };
  }

  const q = String(effectiveRes || '').toLowerCase();
  if (q === '4k' || q === '2160p') {
    return { stars: 4, tierIcon: '💎', starIcons: '★★★★☆', shortStar: '4★', badge: '4K', effectiveRes: '4K' };
  }
  if (q === '1440p' || q === '2k') {
    return { stars: 3.5, tierIcon: '💠', starIcons: '★★★✭☆', shortStar: '3.5★', badge: '1440p', effectiveRes: '1440p' };
  }
  if (q === '1080p') {
    return { stars: 3, tierIcon: '🔷', starIcons: '★★★☆☆', shortStar: '3★', badge: '1080p', effectiveRes: '1080p' };
  }
  if (q === '720p') {
    return { stars: 2, tierIcon: '🟢', starIcons: '★★☆☆☆', shortStar: '2★', badge: '720p', effectiveRes: '720p' };
  }
  if (q === '480p') {
    return { stars: 1.5, tierIcon: '🟡', starIcons: '★✭☆☆☆', shortStar: '1.5★', badge: '480p', effectiveRes: '480p' };
  }
  return { stars: 1, tierIcon: '🔸', starIcons: '★☆☆☆☆', shortStar: '1★', badge: effectiveRes || '360p', effectiveRes: effectiveRes || '360p' };
}

export function extractMediaTags(stream, cleanTitle, addonLabel) {
  const filename = stream.filename || cleanTitle || 'Stream';
  const upper = filename.toUpperCase();
  const star = getStarRating(stream);

  let rip = 'WEB';
  if (upper.includes('REMUX')) rip = 'REMUX';
  else if (upper.includes('BLURAY') || upper.includes('BDRIP')) rip = 'BluRay';
  else if (upper.includes('WEB-DL') || upper.includes('WEBDL')) rip = 'WEB-DL';
  else if (upper.includes('WEBRIP')) rip = 'WEBRip';
  else if (upper.includes('HDRIP')) rip = 'HDRip';

  let codec = 'H.264';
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
  const audioLabel = audio.length > 0 ? audio.join(' ') : 'AAC 2.0';

  const extMatch = filename.match(/\.(mkv|mp4|avi|m3u8|webm)$/i);
  const ext = extMatch ? extMatch[1].toUpperCase() : stream.isHls ? 'M3U8' : 'MP4';

  const langs = [];
  if (upper.includes('HINDI')) langs.push('Hindi');
  if (upper.includes('TELUGU')) langs.push('Telugu');
  if (upper.includes('TAMIL')) langs.push('Tamil');
  if (upper.includes('MALAYALAM')) langs.push('Malayalam');
  if (upper.includes('ENGLISH') || upper.includes('.ENG.')) langs.push('English');
  if (upper.includes('DUAL')) langs.push('Dual');
  if (upper.includes('MULTI')) langs.push('Multi');

  const groupMatch = filename.match(/-([A-Za-z0-9]+)(?:\.[a-z0-9]{2,4})?$/);
  const group = groupMatch ? groupMatch[1].toUpperCase() : stream.engine || 'FEBSHOW';
  const brand = addonLabel ? `FebShow (${addonLabel})` : 'FebShow';
  const sizeLabel = cleanSizeLabel(stream.size) || 'N/A';

  return {
    filename,
    star,
    quality: star.badge,
    effectiveRes: star.effectiveRes,
    sizeLabel,
    rip,
    codec,
    hdr,
    audioLabel,
    ext,
    langs,
    group,
    brand,
    isHls: Boolean(stream.isHls),
  };
}

function summarizeSubs(subtitles) {
  if (!Array.isArray(subtitles) || subtitles.length === 0) return '💬 Subs: None';
  const uniqueLangs = [...new Set(subtitles.map((s) => getLanguageDisplay(s.lang)))].slice(0, 3);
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
  const videoSpecs = [m.rip, m.codec, ...m.hdr].filter(Boolean).join(' • ');

  switch (formatter) {
    // 1. DEFAULT: Star Rating Tiers (Distinct Tier Icons + Uniform 3-Line Layout)
    case 'star-tiers': {
      return {
        name: `${m.star.tierIcon} ${m.star.shortStar} ${m.star.badge} • ${m.brand}\n${m.star.starIcons}`,
        title: [
          `🎬 ${cleanTitle || cleanDisplayFilename(m.filename)}`,
          `💾 ${m.sizeLabel}  |  🎞️ ${videoSpecs}  |  🔊 ${m.audioLabel}`,
          `${modeTag}  •  ${subSummary}  •  🏷️ ${m.group}`,
        ].join('\n'),
      };
    }

    // 2. Star Cinema Pro (Full Technical Specs + Release Filename)
    case 'star-cinema': {
      return {
        name: `${m.star.tierIcon} ${m.star.starIcons} ${m.star.badge}\n${m.brand}`,
        title: [
          `🎞️ ${m.star.badge} · ${videoSpecs} · 🔊 ${m.audioLabel}`,
          `📦 ${m.sizeLabel}  💿 ${m.ext}  🏷️ ${m.group}  ${subSummary}`,
          `📄 ${m.filename}`,
        ].join('\n'),
      };
    }

    // 3. Star Compact Badge
    case 'star-compact': {
      return {
        name: `${m.star.tierIcon} ${m.star.shortStar} ${m.star.badge}`,
        title: [
          cleanTitle || m.brand,
          `💾 ${m.sizeLabel} • ${videoSpecs} • ${m.audioLabel}`,
          `${modeTag} • ${subSummary}`,
        ].join('\n'),
      };
    }

    // 4. AIOStreams / Debrid Pro
    case 'aiostreams': {
      return {
        name: `${m.star.tierIcon} ${modeTag} | ${m.star.badge}\n${m.brand} (${m.star.shortStar})`,
        title: [
          `🎬 ${cleanTitle || cleanDisplayFilename(m.filename)}`,
          `📊 ${m.star.starIcons} • 💾 ${m.sizeLabel} • ${videoSpecs}`,
          `🎧 ${m.audioLabel}${m.langs.length ? ` (${m.langs.join('/')})` : ''} • ${subSummary}`,
          `📁 ${m.filename}`,
        ].join('\n'),
      };
    }

    // 5. FebBox Repo: Minimal
    case 'minimal':
      return { name: `${m.star.tierIcon} ${m.effectiveRes}`, title: '' };

    // 6. FebBox Repo: Balanced
    case 'balanced':
      return { name: cleanTitle || m.brand, title: `${m.star.tierIcon} ${m.effectiveRes} • 💾 ${m.sizeLabel}` };

    // 7. FebBox Repo: Standard
    case 'standard': {
      return {
        name: `${m.star.tierIcon} ${cleanTitle || m.brand}`,
        title: [
          `${m.effectiveRes}${m.isHls ? ' · HLS' : ''} • 💾 ${m.sizeLabel}`,
          `${videoSpecs} • 🔊 ${m.audioLabel}`,
          subSummary,
        ].join('\n'),
      };
    }

    // 8. FebBox Repo: Detailed
    case 'detailed': {
      return {
        name: `${m.star.tierIcon} ${m.brand} ${m.effectiveRes}${m.isHls ? ' · HLS' : ''}`.trim(),
        title: [
          cleanDisplayFilename(m.filename),
          `💾 ${m.sizeLabel} · ${videoSpecs} · ${m.audioLabel}`,
          subSummary,
        ].join('\n'),
      };
    }

    // 9. Nuvio ShowBox Repo: PawPlay OTT Style
    case 'pawplay': {
      return {
        name: `${m.star.tierIcon} ${m.brand} • ${m.quality}`,
        title: [
          `🍿 ${m.filename}`,
          `🎞️ ${m.quality} • ${videoSpecs} • ${m.ext}`,
          `💾 ${m.sizeLabel} • 🔊 ${m.audioLabel}`,
          `${subSummary} • 🚀 ${m.brand}`,
        ].join('\n'),
      };
    }

    // 10. Nuvio ShowBox Repo: Core Nexus Uniform
    case 'nexus': {
      const upperLabel = addonLabel ? addonLabel.toUpperCase() : 'FEBSHOW';
      return {
        name: `${m.star.tierIcon} ${m.effectiveRes.toUpperCase()} ⚡ ${upperLabel}`,
        title: [
          `🚀 INSTANT ✅ FEBBOX 🏷️ ${m.group}`,
          `🎬 🍿 ${videoSpecs} • 💿 ${m.ext}`,
          `🎛️ 🎶 ${m.audioLabel}${m.langs.length ? ` ${m.langs.join(' ')}` : ''}`,
          `📁 ${m.filename}`,
          `💾 ${m.sizeLabel} • ${subSummary} • 🔍 ${m.brand}`,
        ].join('\n'),
      };
    }

    // 11. Nuvio ShowBox Repo: RB3 Clean V4
    case 'rb3': {
      return {
        name: `${m.star.tierIcon} FS ⚡ ${m.quality} ${m.rip}`,
        title: [
          `📁 ${m.filename}`,
          `🎬 ${videoSpecs} • ${m.ext}`,
          `🔮 ${m.audioLabel}`,
          `💾 ${m.sizeLabel} 🏷️ ${m.group} • ${subSummary}`,
          `🔍 ${m.brand}`,
        ].join('\n'),
      };
    }

    // 12. Nuvio ShowBox Repo: Cinema Card
    case 'cinema':
    default: {
      return {
        name: `${m.star.tierIcon} ${m.brand} (${m.quality})`,
        title: [
          `🎞️ ${m.quality} · ${videoSpecs}`,
          `🔊 ${m.audioLabel}${m.langs.length ? ` · ${m.langs.join(' · ')}` : ''}`,
          `📦 ${m.sizeLabel}  💿 ${m.ext}  🏷️ ${m.group}  ${subSummary}`,
          `📄 ${m.filename}`,
        ].join('\n'),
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
