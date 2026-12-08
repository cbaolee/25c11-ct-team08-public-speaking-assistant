// Subset of the server suffix whitelist (src/app/uploads.py); .mka is left out on purpose.
export const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.webm', '.m4a', '.ogg', '.oga', '.opus', '.flac'];

export function isAudioFile(file) {
  const name = (file?.name || '').toLowerCase();
  const extension = name.match(/\.[^.]+$/)?.[0] || '';
  const type = (file?.type || '').split(';')[0].trim().toLowerCase();
  if (type.startsWith('audio/')) return true;
  return ['', 'application/octet-stream', 'video/mp4', 'video/quicktime'].includes(type)
    && AUDIO_EXTENSIONS.includes(extension);
}
