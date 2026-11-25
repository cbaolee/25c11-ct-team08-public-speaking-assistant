(function (root) {
  'use strict';
  function cpToUtf16Index(text) {
    const offsets = [0]; let index = 0;
    for (const ch of text) { index += ch.length; offsets.push(index); }
    return offset => offsets[offset];
  }
  function buildSegments(text, findings) {
    const map = cpToUtf16Index(text), length = Array.from(text).length;
    const valid = (findings || []).map((f, i) => ({ f, i })).filter(({ f }) => Number.isInteger(f.start) && Number.isInteger(f.end) && f.start >= 0 && f.end <= length && f.start < f.end);
    const points = [...new Set([0, text.length, ...valid.flatMap(({ f }) => [map(f.start), map(f.end)])])].sort((a, b) => a - b);
    return points.slice(0, -1).map((start, i) => { const end = points[i + 1]; return { start, end, text: text.slice(start, end), findings: valid.filter(({ f }) => map(f.start) <= start && map(f.end) >= end).map(x => x.i) }; });
  }
  function summarize(findings) {
    const counts = { unsafe: 0, spelling: 0, language: 0 };
    (findings || []).forEach(f => { if (f.kind === 'unsafe') counts.unsafe++; else if (['misspelled', 'unknown_word'].includes(f.kind)) counts.spelling++; else if (['non_english', 'non_english_passage'].includes(f.kind)) counts.language++; });
    return counts;
  }
  function nextAction(res) {
    if (!res.ok) return res.status === 422 && ['script_too_long', 'script_empty'].includes(res.body && res.body.error_code) ? 'invalid' : 'error';
    return ({ pass: 'record', pass_basic: 'record_basic', blocked: 'blocked' })[res.body && res.body.status] || 'error';
  }
  function checkKey(text, source) { return JSON.stringify([text, source]); }
  const api = { cpToUtf16Index, buildSegments, summarize, nextAction, checkKey };
  root.ScriptCheck = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
