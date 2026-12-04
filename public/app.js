const tokenInput = document.getElementById('tokenInput');
const toggleTokenBtn = document.getElementById('toggleTokenBtn');
const checkKeyBtn = document.getElementById('checkKeyBtn');
const keyStatus = document.getElementById('keyStatus');
const labelInput = document.getElementById('labelInput');
const engineSelect = document.getElementById('engineSelect');
const formatterSelect = document.getElementById('formatterSelect');
const playbackSelect = document.getElementById('playbackSelect');
const previewList = document.getElementById('previewList');
const subsToggle = document.getElementById('subsToggle');
const langChoices = document.getElementById('langChoices');
const generateBtn = document.getElementById('generateBtn');
const genError = document.getElementById('genError');
const resultBox = document.getElementById('resultBox');
const manifestOutput = document.getElementById('manifestOutput');
const copyBtn = document.getElementById('copyBtn');
const stremioInstallBtn = document.getElementById('stremioInstallBtn');

toggleTokenBtn.addEventListener('click', () => {
  const isMasked = tokenInput.type === 'password';
  tokenInput.type = isMasked ? 'text' : 'password';
  toggleTokenBtn.textContent = isMasked ? 'Hide' : 'Show';
});

function formatQuotaMB(mb) {
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${Math.round(mb)} MB`;
}

checkKeyBtn.addEventListener('click', async () => {
  const token = tokenInput.value.trim();
  if (!token) {
    keyStatus.className = 'status-badge status-err';
    keyStatus.textContent = 'Paste your FebBox UI cookie first.';
    return;
  }

  keyStatus.className = 'status-badge status-wait';
  keyStatus.textContent = 'Checking key…';

  try {
    const resp = await fetch('/api/validate-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    const data = await resp.json();
    if (data.isValid) {
      const rem = data.quota ? formatQuotaMB(data.quota.remainingMB) : 'Active';
      const vip = data.quota?.isVip ? ' • VIP' : '';
      keyStatus.className = 'status-badge status-ok';
      keyStatus.textContent = `✓ Valid Key (${rem} remaining${vip})`;
    } else {
      keyStatus.className = 'status-badge status-err';
      keyStatus.textContent = `✕ ${data.message || 'Invalid key'}`;
    }
  } catch {
    keyStatus.className = 'status-badge status-err';
    keyStatus.textContent = '✕ Network error checking key.';
  }
});

const SAMPLE_TIERS = [
  {
    stars: '★★★★★',
    badge: 'ORG (4K)',
    res: '4K',
    size: '18.40 GB',
    rip: 'REMUX',
    codec: 'HEVC',
    hdr: ['DV', 'HDR10'],
    audio: ['Atmos', '7.1'],
    ext: 'MKV',
    group: 'FLUX',
    isHls: false,
    file: 'Silo.S02E05.2160p.WEB-DL.DV.HDR10.Atmos.HEVC-FLUX.mkv',
  },
  {
    stars: '★★★★☆',
    badge: '4K',
    res: '4K',
    size: '6.20 GB',
    rip: 'WEB-DL',
    codec: 'HEVC',
    hdr: ['HDR10'],
    audio: ['DDP', '5.1'],
    ext: 'M3U8',
    group: 'FLUX',
    isHls: true,
    file: 'Silo.S02E05.2160p.WEB-DL.HDR10.HEVC-FLUX.mkv',
  },
  {
    stars: '★★★☆☆',
    badge: '1080p',
    res: '1080p',
    size: '1.85 GB',
    rip: 'WEB-DL',
    codec: 'H.264',
    hdr: [],
    audio: ['DD5.1'],
    ext: 'M3U8',
    group: 'FLUX',
    isHls: true,
    file: 'Silo.S02E05.1080p.WEB-DL.DD5.1.H.264-FLUX.mkv',
  },
  {
    stars: '★★☆☆☆',
    badge: '720p',
    res: '720p',
    size: '820 MB',
    rip: 'WEB-DL',
    codec: 'H.264',
    hdr: [],
    audio: ['AAC'],
    ext: 'M3U8',
    group: 'FLUX',
    isHls: true,
    file: 'Silo.S02E05.720p.WEB-DL.AAC.H.264-FLUX.mkv',
  },
  {
    stars: '★☆☆☆☆',
    badge: '360p',
    res: '360p',
    size: '310 MB',
    rip: 'WEB-DL',
    codec: 'H.264',
    hdr: [],
    audio: ['AAC'],
    ext: 'M3U8',
    group: 'FLUX',
    isHls: true,
    file: 'Silo.S02E05.360p.WEB-DL.AAC.H.264-FLUX.mkv',
  },
];

function renderPreviewCard(s, style, brand, upperBrand, subLine) {
  const cleanTitle = 'Silo S02E05';
  const modeTag = s.isHls ? '📡 HLS' : '⚡ Direct';

  if (style === 'star-tiers') {
    const specs = [`💾 ${s.size}`, s.rip, s.codec, ...s.hdr, s.audio.length ? `🔊 ${s.audio.join(' ')}` : null]
      .filter(Boolean)
      .join(' • ');
    const foot = [modeTag, subLine].filter(Boolean).join(' • ');
    return {
      name: `${brand}\n${s.stars} ${s.badge}`,
      title: [cleanTitle, specs, foot].filter(Boolean).join('\n'),
    };
  }
  if (style === 'star-cinema') {
    const v = [s.badge, s.rip, s.codec, ...s.hdr].filter(Boolean).join(' · ');
    const a = s.audio.join(' · ');
    const meta = [`📦 ${s.size}`, `💿 ${s.ext}`, `🏷️ ${s.group}`, subLine].filter(Boolean).join('  ');
    return {
      name: `${s.stars} ${s.badge}\n${brand}`,
      title: [`🎞️ ${v}`, a ? `🔊 ${a}` : null, meta, `📄 ${s.file}`].filter(Boolean).join('\n'),
    };
  }
  if (style === 'star-compact') {
    return {
      name: `${s.stars} ${s.badge}`,
      title: [cleanTitle, [s.size, s.codec, ...s.hdr, subLine].filter(Boolean).join(' · ')].join('\n'),
    };
  }
  if (style === 'aiostreams') {
    return {
      name: `${modeTag} | ${brand}\n${s.badge}`,
      title: [`🎬 ${cleanTitle}`, `📊 ${[s.stars, s.size, s.rip, s.codec, ...s.hdr].filter(Boolean).join(' • ')}`, `🎧 ${[...s.audio, subLine].filter(Boolean).join(' • ')}`, `📁 ${s.file}`].join('\n'),
    };
  }
  if (style === 'minimal') return { name: s.res, title: '' };
  if (style === 'balanced') return { name: cleanTitle, title: s.res };
  if (style === 'standard') {
    return {
      name: cleanTitle,
      title: `${s.res}${s.isHls ? ' · HLS' : ''}\n${[s.size, ...s.hdr, s.codec, ...s.audio, subLine].filter(Boolean).join(' · ')}`,
    };
  }
  if (style === 'detailed') {
    return {
      name: `${brand} ${s.res}`,
      title: `${s.file.replace(/\.[a-z0-9]+$/i, '').replace(/\./g, ' ')}\n${[s.size, ...s.hdr, s.codec, ...s.audio, subLine].filter(Boolean).join(' · ')}`,
    };
  }
  if (style === 'pawplay') {
    return {
      name: `🎬 ${brand} • ${s.badge}`,
      title: [`🍿 ${s.file}`, `🎞️ ${[s.badge, s.rip, s.codec, s.ext].filter(Boolean).join(' • ')}`, `🚀 Source: ${brand}`, `💾 ${s.size}`, subLine].filter(Boolean).join('\n'),
    };
  }
  if (style === 'nexus') {
    return {
      name: `🖥️ ${s.res.toUpperCase()} ⚡ ${upperBrand}`,
      title: [`🚀 INSTANT ✅ FEBBOX 🏷️ ${s.group}`, `🎬 🍿 ${[s.rip, s.codec, ...s.hdr].filter(Boolean).join(' • ')}`, `🎛️ 🎶 ${s.audio.join(' ')}`, `📁 ${s.file}`, `💾 ${s.size} ${subLine ? subLine + ' ' : ''}🔍 ${brand}`].join('\n'),
    };
  }
  if (style === 'rb3') {
    return {
      name: `FS ⚡ ${s.badge} ${s.rip}`,
      title: [`📁 ${s.file}`, `🎬 ${[...s.hdr, s.codec, s.ext].filter(Boolean).join(' • ')}`, `🔮 ${s.audio.join(' ')}`, `💾 ${s.size} 🏷️ ${s.group}${subLine ? ' • ' + subLine : ''}`, `🔍 ${brand}`].join('\n'),
    };
  }
  return {
    name: `🎬 ${brand}`,
    title: [`🎞️ ${[s.badge, s.rip, s.codec, ...s.hdr].filter(Boolean).join(' · ')}`, `🔊 ${s.audio.join(' · ')}`, `📦 ${s.size}  💿 ${s.ext}  🏷️ ${s.group}${subLine ? '  ' + subLine : ''}`, `📄 ${s.file}`].join('\n'),
  };
}

function updateLivePreview() {
  const style = formatterSelect.value;
  const rawLabel = labelInput.value.trim();
  const brand = rawLabel ? `FebShow (${rawLabel})` : 'FebShow';
  const upperBrand = rawLabel ? rawLabel.toUpperCase() : 'FEBSHOW';
  const subLine = subsToggle.checked ? '💬 Subs: English, Telugu, Hindi' : '';

  previewList.innerHTML = '';
  for (const sample of SAMPLE_TIERS) {
    const card = renderPreviewCard(sample, style, brand, upperBrand, subLine);
    const row = document.createElement('div');
    row.className = 'preview-item';

    const left = document.createElement('div');
    left.className = 'preview-name';
    left.textContent = card.name;

    const right = document.createElement('div');
    right.className = 'preview-title';
    right.textContent = card.title || '(No secondary description in Minimal mode)';

    row.appendChild(left);
    row.appendChild(right);
    previewList.appendChild(row);
  }
}

formatterSelect.addEventListener('change', updateLivePreview);
labelInput.addEventListener('input', updateLivePreview);
subsToggle.addEventListener('change', () => {
  langChoices.style.opacity = subsToggle.checked ? '1' : '0.45';
  updateLivePreview();
});

generateBtn.addEventListener('click', async () => {
  genError.classList.add('hidden');
  const token = tokenInput.value.trim();
  if (!token) {
    genError.textContent = 'Please paste your FebBox UI cookie before generating a link.';
    genError.classList.remove('hidden');
    return;
  }

  const preferredLangs = Array.from(langChoices.querySelectorAll('input:checked')).map((el) => el.value);

  generateBtn.disabled = true;
  generateBtn.textContent = 'Generating…';

  try {
    const resp = await fetch('/api/create-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token,
        label: labelInput.value.trim(),
        engineMode: engineSelect.value,
        formatter: formatterSelect.value,
        playbackMode: playbackSelect.value,
        includeSubs: subsToggle.checked,
        preferredLangs,
      }),
    });
    const data = await resp.json();
    if (!resp.ok || !data.configToken) {
      throw new Error(data.error || 'Could not generate configuration.');
    }

    const manifestUrl = `${window.location.origin}/${data.configToken}/manifest.json`;
    manifestOutput.value = manifestUrl;
    stremioInstallBtn.href = manifestUrl.replace(/^https?:\/\//, 'stremio://');
    resultBox.classList.remove('hidden');
  } catch (err) {
    genError.textContent = err.message;
    genError.classList.remove('hidden');
  } finally {
    generateBtn.disabled = false;
    generateBtn.textContent = 'Generate FebShow Addon Link';
  }
});

copyBtn.addEventListener('click', async () => {
  if (!manifestOutput.value) return;
  await navigator.clipboard.writeText(manifestOutput.value);
  copyBtn.textContent = 'Copied!';
  setTimeout(() => {
    copyBtn.textContent = 'Copy URL';
  }, 1600);
});

updateLivePreview();
