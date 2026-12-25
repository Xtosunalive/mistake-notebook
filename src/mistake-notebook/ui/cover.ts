/*
 * 复习会话顶部封面：4 张内置 SVG 背景画 + 用户本地上传照片。
 * 选择结果（含压缩后的自定义照片 Data URL）写入 localStorage，下次进入直接恢复。
 */
export const COVER_STORAGE_KEY = "mistake-notebook:review-cover";

export interface CoverPreset {
  id: string;
  label: string;
  url: string;
}

export interface ReviewCoverState {
  selected: string;
  custom: string | null;
}

function svgUri(svg: string): string {
  const compact = svg.replace(/\s+/g, " ").trim();
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(compact)}`;
}

export const COVER_PRESETS: CoverPreset[] = [
  {
    id: "dawn-hills",
    label: "晨雾山丘",
    url: svgUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 420" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#1d2843"/>
            <stop offset="0.55" stop-color="#4d587b"/>
            <stop offset="1" stop-color="#c98e74"/>
          </linearGradient>
          <linearGradient id="ridgeA" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#3c4967"/>
            <stop offset="1" stop-color="#222b43"/>
          </linearGradient>
          <linearGradient id="ridgeB" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#232c45"/>
            <stop offset="1" stop-color="#121829"/>
          </linearGradient>
          <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stop-color="#ffe4bd" stop-opacity="0.95"/>
            <stop offset="0.55" stop-color="#f0b58d" stop-opacity="0.5"/>
            <stop offset="1" stop-color="#f0b58d" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="1200" height="420" fill="url(#sky)"/>
        <circle cx="878" cy="188" r="132" fill="url(#glow)"/>
        <circle cx="878" cy="188" r="34" fill="#ffe9cb" opacity="0.92"/>
        <path d="M0 300 Q180 222 360 288 T720 294 T1200 250 V420 H0Z" fill="url(#ridgeA)" opacity="0.92"/>
        <path d="M0 344 Q220 282 420 332 T860 324 T1200 302 V420 H0Z" fill="url(#ridgeB)"/>
        <path d="M0 386 Q260 352 520 380 T1040 374 T1200 362 V420 H0Z" fill="#0c1220" opacity="0.86"/>
        <g fill="#fff" opacity="0.55">
          <circle cx="168" cy="88" r="1.6"/><circle cx="416" cy="56" r="1.2"/>
          <circle cx="642" cy="108" r="1.4"/><circle cx="1042" cy="70" r="1.5"/>
        </g>
      </svg>
    `),
  },
  {
    id: "coast-dusk",
    label: "海岸暮色",
    url: svgUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 420" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="a" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#14213d"/>
            <stop offset="0.52" stop-color="#395579"/>
            <stop offset="0.72" stop-color="#d18f73"/>
            <stop offset="1" stop-color="#1a2740"/>
          </linearGradient>
          <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#223a5e"/>
            <stop offset="1" stop-color="#0e1a31"/>
          </linearGradient>
          <radialGradient id="sun" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stop-color="#ffd9ae" stop-opacity="0.95"/>
            <stop offset="1" stop-color="#ffd9ae" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="1200" height="420" fill="url(#a)"/>
        <circle cx="646" cy="238" r="150" fill="url(#sun)" opacity="0.9"/>
        <circle cx="646" cy="238" r="42" fill="#ffe2ba" opacity="0.95"/>
        <rect y="250" width="1200" height="170" fill="url(#sea)"/>
        <g fill="#f3c39f" opacity="0.35">
          <rect x="590" y="272" width="112" height="4" rx="2"/>
          <rect x="562" y="296" width="168" height="4" rx="2"/>
          <rect x="596" y="322" width="100" height="3" rx="1.5"/>
          <rect x="530" y="348" width="232" height="3" rx="1.5"/>
        </g>
        <path d="M0 252 L168 226 L306 250 Z" fill="#101a2e" opacity="0.92"/>
        <path d="M1200 262 L1040 238 L918 262 Z" fill="#0d1628" opacity="0.9"/>
        <g fill="#fff" opacity="0.45">
          <circle cx="180" cy="70" r="1.4"/><circle cx="480" cy="48" r="1.2"/><circle cx="920" cy="84" r="1.3"/>
        </g>
      </svg>
    `),
  },
  {
    id: "forest-mist",
    label: "深林晨雾",
    url: svgUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 420" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#122e2b"/>
            <stop offset="0.55" stop-color="#2d5a4d"/>
            <stop offset="1" stop-color="#8fb5a3"/>
          </linearGradient>
          <linearGradient id="fog" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#dcece2" stop-opacity="0"/>
            <stop offset="1" stop-color="#dcece2" stop-opacity="0.34"/>
          </linearGradient>
          <linearGradient id="tree" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#183a33"/>
            <stop offset="1" stop-color="#0b1c19"/>
          </linearGradient>
        </defs>
        <rect width="1200" height="420" fill="url(#bg)"/>
        <circle cx="300" cy="120" r="86" fill="#e8f4d9" opacity="0.12"/>
        <path d="M0 330 Q220 268 460 316 T900 310 T1200 286 V420 H0Z" fill="#234238" opacity="0.75"/>
        <path d="M60 420 L110 250 L160 420 Z M180 420 L246 214 L312 420 Z M340 420 L392 270 L444 420 Z M500 420 L562 236 L624 420 Z M680 420 L738 262 L796 420 Z M850 420 L920 220 L990 420 Z M1040 420 L1094 268 L1148 420 Z" fill="url(#tree)" opacity="0.78"/>
        <rect y="250" width="1200" height="170" fill="url(#fog)"/>
        <path d="M0 420 L72 300 L140 420 Z M960 420 L1036 286 L1112 420 Z M1112 420 L1166 320 L1200 380 V420 Z" fill="#081512" opacity="0.9"/>
      </svg>
    `),
  },
  {
    id: "quiet-night",
    label: "静夜书灯",
    url: svgUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 420" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#10162b"/>
            <stop offset="0.62" stop-color="#232f52"/>
            <stop offset="1" stop-color="#3a3e60"/>
          </linearGradient>
          <radialGradient id="lamp" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stop-color="#ffd9a0" stop-opacity="0.85"/>
            <stop offset="1" stop-color="#ffd9a0" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="hill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#1b2440"/>
            <stop offset="1" stop-color="#0b1020"/>
          </linearGradient>
        </defs>
        <rect width="1200" height="420" fill="url(#sky)"/>
        <circle cx="932" cy="128" r="88" fill="url(#lamp)" opacity="0.75"/>
        <circle cx="932" cy="128" r="34" fill="#ffe6bb" opacity="0.92"/>
        <circle cx="952" cy="116" r="30" fill="#19213d"/>
        <g fill="#fff" opacity="0.65">
          <circle cx="120" cy="72" r="1.5"/><circle cx="248" cy="140" r="1.1"/><circle cx="382" cy="64" r="1.5"/>
          <circle cx="548" cy="108" r="1.2"/><circle cx="702" cy="52" r="1.4"/><circle cx="812" cy="182" r="1.1"/>
          <circle cx="1080" cy="74" r="1.5"/><circle cx="1140" cy="164" r="1.2"/><circle cx="640" cy="190" r="1"/>
        </g>
        <path d="M0 348 Q240 286 470 334 T920 326 T1200 296 V420 H0Z" fill="url(#hill)"/>
        <path d="M0 390 Q300 358 560 384 T1080 378 T1200 368 V420 H0Z" fill="#080c17" opacity="0.9"/>
      </svg>
    `),
  },
];

const PRESET_IDS = new Set(COVER_PRESETS.map((preset) => preset.id));

export function defaultCoverState(): ReviewCoverState {
  return { selected: COVER_PRESETS[0].id, custom: null };
}

export function loadCoverState(): ReviewCoverState {
  try {
    const raw = window.localStorage.getItem(COVER_STORAGE_KEY);
    if (!raw) return defaultCoverState();
    const parsed = JSON.parse(raw) as Partial<ReviewCoverState>;
    const custom = typeof parsed.custom === "string" && parsed.custom.startsWith("data:image/") ? parsed.custom : null;
    const selected = typeof parsed.selected === "string" ? parsed.selected : "";
    if (selected === "custom" && custom) return { selected: "custom", custom };
    if (PRESET_IDS.has(selected)) return { selected, custom };
  } catch {
    // localStorage 不可用或被禁用时退回默认封面。
  }
  return defaultCoverState();
}

export function saveCoverState(state: ReviewCoverState): void {
  try {
    window.localStorage.setItem(COVER_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 上传照片过大或其他写入失败时静默回退，不打断复习流程。
  }
}

export function coverUrl(state: ReviewCoverState, presetId = state.selected): string {
  if (presetId === "custom" && state.custom) return state.custom;
  return COVER_PRESETS.find((preset) => preset.id === presetId)?.url ?? COVER_PRESETS[0].url;
}

export function coverOptions(state: ReviewCoverState): { id: string; label: string; url: string }[] {
  const options = COVER_PRESETS.map((preset) => ({ id: preset.id, label: preset.label, url: preset.url }));
  if (state.custom) options.push({ id: "custom", label: "自定义照片", url: state.custom });
  return options;
}

const IMAGE_FILE_PATTERN = /\.(?:png|jpe?g|jfif|webp|gif|bmp|avif|svg)$/i;

export async function fileToCoverDataUrl(file: File): Promise<string> {
  const isImage = file.type ? file.type.startsWith("image/") : IMAGE_FILE_PATTERN.test(file.name || "");
  if (!isImage) throw new Error("请选择图片文件");
  const dataUrl = await readFileAsDataUrl(file);
  const image = await loadImage(dataUrl);
  const maxWidth = 1600;
  const scale = Math.min(1, maxWidth / image.width);
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrl;
  ctx.drawImage(image, 0, 0, width, height);
  const compressed = canvas.toDataURL("image/jpeg", 0.82);
  // 小图或压缩失败时退回原图 Data URL。
  return compressed.length < dataUrl.length ? compressed : dataUrl;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("无法解析这张图片"));
    image.src = src;
  });
}