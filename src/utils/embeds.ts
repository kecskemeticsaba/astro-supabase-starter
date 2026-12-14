/**
 * YouTube- és TikTok-linkek felismerése bejegyzésszövegben,
 * hogy a megosztott zene/videó helyben lejátszható legyen.
 * Csak szigorúan ellenőrzött azonosítók kerülnek beágyazásra.
 */

const YOUTUBE_PATTERNS = [
  /(?:youtube\.com|music\.youtube\.com)\/watch\?[^ \s]*v=([A-Za-z0-9_-]{11})/,
  /youtu\.be\/([A-Za-z0-9_-]{11})/,
  /youtube\.com\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})/,
];

const TIKTOK_PATTERN = /tiktok\.com\/@[\w.-]+\/video\/(\d{5,25})/;
const TIKTOK_SHORT_PATTERN = /https?:\/\/(?:vm|vt)\.tiktok\.com\/[A-Za-z0-9]+\/?/;

export function extractYouTubeId(content: string): string | null {
  for (const pattern of YOUTUBE_PATTERNS) {
    const match = content.match(pattern);
    if (match) return match[1];
  }
  return null;
}

export function extractTikTokId(content: string): string | null {
  const match = content.match(TIKTOK_PATTERN);
  return match ? match[1] : null;
}

/** Rövid TikTok-megosztólink (vm.tiktok.com/…), ami nem ágyazható be közvetlenül. */
export function extractTikTokShortLink(content: string): string | null {
  const match = content.match(TIKTOK_SHORT_PATTERN);
  return match ? match[0] : null;
}

const SUNO_PATTERN = /suno\.com\/song\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/;
const SUNO_SHORT_PATTERN = /https?:\/\/suno\.com\/s\/[A-Za-z0-9]+\/?/;

/** Suno dal azonosítója teljes linkből (suno.com/song/<uuid>). */
export function extractSunoId(content: string): string | null {
  const match = content.match(SUNO_PATTERN);
  return match ? match[1] : null;
}

/** Rövid Suno-megosztólink (suno.com/s/…), ami nem ágyazható be közvetlenül. */
export function extractSunoShortLink(content: string): string | null {
  const match = content.match(SUNO_SHORT_PATTERN);
  return match ? match[0] : null;
}
