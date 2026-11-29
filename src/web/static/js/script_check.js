(function (root) {
  'use strict';
  function cpToUtf16Index(text) {
    const offsets = [0]; let index = 0;
    for (const ch of text) { index += ch.length; offsets.push(index); }
    return offset => offsets[offset];
  }
  function locateFindings(text, findings) {
    const chars = Array.from(text), located = []; let previousEnd = 0;
    for (const finding of findings || []) {
      const needle = Array.from(finding.text || '');
      if (!needle.length) continue;
      let start = finding.start, end = finding.end;
      if (!Number.isInteger(start) || !Number.isInteger(end) || chars.slice(start, end).join('') !== finding.text) {
        start = -1;
        for (let i = previousEnd; i <= chars.length - needle.length; i++) {
          if (chars.slice(i, i + needle.length).join('') === finding.text) { start = i; break; }
        }
        if (start < 0) continue;
        end = start + needle.length;
      }
      located.push({ ...finding, start, end }); previousEnd = end;
    }
    return located;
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
  function kindGroup(kind) { return kind === 'unsafe' ? 'unsafe' : ['misspelled', 'unknown_word'].includes(kind) ? 'spell' : 'lang'; }
  function visibleRows(n, limit = 5) { const shown = Math.min(n, limit); return { shown, hidden: n - shown }; }
  function trackEdit(oldText, newText, items) {
    let p = 0, s = 0;
    while (p < Math.min(oldText.length, newText.length) && oldText[p] === newText[p]) p++;
    while (s < Math.min(oldText.length, newText.length) - p && oldText[oldText.length - 1 - s] === newText[newText.length - 1 - s]) s++;
    const kept = [];
    for (const item of items) {
      let next;
      if (item.end <= p) next = { ...item };
      else if (item.start >= oldText.length - s) next = { ...item, start: item.start + newText.length - oldText.length, end: item.end + newText.length - oldText.length };
      else continue;
      if (item.scope === 'word' && (newText.slice(next.start, next.end) !== item.text || /[\p{L}\p{N}]/u.test(newText.slice(0, next.start).slice(-1)) || /[\p{L}\p{N}]/u.test(newText.slice(next.end, next.end + 1)))) continue;
      kept.push(next);
    }
    return { items: kept, removed: items.length - kept.length };
  }
  function groupFindings(findings) {
    const groups = ['unsafe', 'spell', 'lang'].map(group => ({ group, count: 0, rows: [] }));
    for (const finding of findings) {
      const group = groups.find(g => g.group === kindGroup(finding.kind));
      const key = (finding.text || '').normalize('NFC').toLowerCase();
      let row = group.rows.find(r => r.kind === finding.kind && r.key === key);
      if (!row) { row = { kind: finding.kind, key, text: finding.text, items: [] }; group.rows.push(row); }
      row.items.push(finding); group.count++;
    }
    return groups.filter(g => g.count);
  }
  function nextIssue(items, pos, dir = 1) {
    const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
    if (!sorted.length) return null;
    return dir < 0 ? [...sorted].reverse().find(item => item.start < pos) || sorted[sorted.length - 1] : sorted.find(item => item.start > pos) || sorted[0];
  }
  function matchCase(original, suggestion) {
    const letters = original.match(/\p{L}/gu) || [];
    if (letters.length >= 2 && letters.every(letter => /\p{Lu}/u.test(letter))) return suggestion.toUpperCase();
    return /^\p{Lu}/u.test(original) ? suggestion.charAt(0).toUpperCase() + suggestion.slice(1) : suggestion;
  }
  function replacementPlan(row, suggestion) {
    return row.items.map(item => ({ start: item.start, end: item.end, text: matchCase(item.text, suggestion) })).sort((a, b) => b.start - a.start || b.end - a.end);
  }
  function flatOffsets(text, findings) {
    const parts = []; let at = 0, flat = 0;
    for (const boundary of [...text.matchAll(/\n\s*\n/g), { index: text.length, 0: '' }]) {
      const part = text.slice(at, boundary.index);
      if (part.trim()) { if (parts.length) flat += 2; parts.push({ start: at, end: boundary.index, flat, text: part }); flat += part.length; }
      at = boundary.index + boundary[0].length;
    }
    const cp = cpToUtf16Index(text);
    return findings.map(f => {
      const start = cp(f.start), end = cp(f.end);
      const first = parts.find(p => start >= p.start && start < p.end);
      const last = [...parts].reverse().find(p => end > p.start && end <= p.end);
      return first && last ? { ...f, start: first.flat + start - first.start, end: last.flat + end - last.start } : null;
    }).filter(Boolean);
  }
  function flatParts(paragraphs) {
    const parts = paragraphs.map(chunks => chunks.join(''));
    while (parts.length && !parts[parts.length - 1].trim()) { parts.pop(); paragraphs = paragraphs.slice(0, -1); }
    let text = '', entries = [];
    paragraphs.forEach((chunks, paragraph) => {
      if (paragraph) text += '\n\n';
      chunks.forEach((chunk, index) => { entries.push({ paragraph, index, start: text.length, end: text.length + chunk.length }); text += chunk; });
    });
    return { text, entries };
  }
  const api = { locateFindings, cpToUtf16Index, buildSegments, summarize, nextAction, checkKey, kindGroup, visibleRows, trackEdit, groupFindings, nextIssue, matchCase, replacementPlan, flatOffsets, flatParts };
  root.ScriptCheck = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
