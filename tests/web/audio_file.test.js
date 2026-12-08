import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isAudioFile } from '../../src/web/static/js/audio_file.js';

const cases = [
  ['voice.m4a', 'audio/x-m4a', true], ['voice.m4a', '', true],
  ['voice.m4a', 'video/mp4', true], ['song.mp3', 'audio/mpeg', true],
  ['image.png', 'image/png', false], ['file.pdf', 'application/pdf', false],
  ['voice.mp4', 'video/mp4', false], ['voice.mov', 'video/quicktime', false],
  ['voice', '', false], ['voice.m4a', 'AUDIO/M4A', true],
  ['', 'audio/x-m4a', true], ['voice.OGG', 'application/octet-stream', true],
  ['voice.m4a', 'image/png', false], ['voice.m4a', 'audio/m4a; codecs=mp4a', true],
];
test('recognizes audio files by MIME and supported suffix', () => {
  for (const [name, type, expected] of cases) assert.equal(isAudioFile({ name, type }), expected, `${name}: ${type}`);
});

test('file inputs expose the intended picker filters', () => {
  const html = readFileSync(new URL('../../src/web/templates/index.html', import.meta.url), 'utf8');
  const accept = id => html.match(new RegExp(`<input\\b[^>]*id="${id}"[^>]*accept="([^"]+)"`))?.[1];
  const audio = accept('fileIn');
  assert.equal(audio, '.mp3,.wav,.webm,.m4a,.ogg,.oga,.opus,.flac,audio/*,audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/wave,audio/webm,audio/mp4,audio/x-m4a,audio/m4a,audio/aac,audio/x-aac,audio/ogg,audio/opus,audio/flac,audio/x-flac,video/mp4');
  assert.ok(!audio.split(',').some(value => ['.mp4', '.aac'].includes(value)));
  assert.equal(accept('composerFileInput'), '.md,.txt,text/markdown,text/plain');
  assert.doesNotMatch(html, /Attach a PDF/i);
});
