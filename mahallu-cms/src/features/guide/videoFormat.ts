/** 130 -> "2:10", 3725 -> "1:02:05". */
export function formatDuration(seconds: number | undefined): string {
  if (!seconds || seconds < 0) return '';
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = String(total % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}` : `${minutes}:${secs}`;
}

/** 9430220 -> "9.0 MB". */
export function formatBytes(bytes: number | undefined): string {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** How much smaller the stored file is than the upload, as a whole percentage (0 when it is not smaller). */
export function savedPercent(originalBytes: number | undefined, bytes: number | undefined): number {
  if (!originalBytes || !bytes || bytes >= originalBytes) return 0;
  return Math.round((1 - bytes / originalBytes) * 100);
}
