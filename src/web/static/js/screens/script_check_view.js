import { T } from '../i18n.js';
import { $ } from '../utils.js';

const kindKeys = {
  unsafe: 'check.kindUnsafe', misspelled: 'check.kindMisspelled', unknown_word: 'check.kindUnknown',
  non_english: 'check.kindNonEnglish', non_english_passage: 'check.kindNonEnglishPassage'
};
const kindWords = kind => T(kindKeys[kind]);
const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.appendChild(document.createTextNode(text));
  return node;
};

export function renderMarkedText(container, text, findings) {
  container.replaceChildren();
  const seen = new Set();
  let cpStart = 0, utfStart = 0;
  const breaks = [...text.matchAll(/\n\s*\n/g), { index: text.length, 0: '' }];
  for (const boundary of breaks) {
    const paragraph = text.slice(utfStart, boundary.index), length = Array.from(paragraph).length;
    const local = findings.map(f => ({ ...f, start: Math.max(0, f.start - cpStart), end: Math.min(length, f.end - cpStart) }));
    const p = element('p', 'para');
    for (const segment of window.ScriptCheck.buildSegments(paragraph, local)) {
      if (!segment.findings.length) { p.appendChild(document.createTextNode(segment.text)); continue; }
      const mark = element('mark', 'sc-mark');
      mark.tabIndex = 0; mark.dataset.fi = segment.findings.join(','); mark.setAttribute('aria-describedby', 'scTip');
      const first = segment.findings.filter(i => !seen.has(i));
      if (first.length) mark.dataset.first = first.join(',');
      for (const i of segment.findings) {
        const kind = findings[i].kind;
        if (kind === 'unsafe') mark.classList.add('sc-unsafe');
        if (kind === 'misspelled' || kind === 'unknown_word') mark.classList.add('sc-spelling');
        if (kind === 'non_english' || kind === 'non_english_passage') mark.classList.add('sc-lang');
        if (!seen.has(i) && kind === 'unsafe') {
          const badge = element('span', 'sc-badge', '!'); badge.setAttribute('aria-hidden', 'true'); mark.appendChild(badge);
        }
        if (!seen.has(i) && kind === 'non_english_passage') mark.appendChild(element('span', 'sc-tag', T('check.notEnglish')));
        seen.add(i);
      }
      mark.appendChild(document.createTextNode(segment.text)); p.appendChild(mark);
    }
    container.appendChild(p);
    cpStart += length + Array.from(boundary[0]).length; utfStart = boundary.index + boundary[0].length;
  }
}

function icon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.classList.add('sc-icon');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M12 3 2 21h20L12 3zm0 6v5m0 3v1'); svg.appendChild(path); return svg;
}
function button(text, action) {
  const node = element('button', 'sc-button', text); node.type = 'button'; node.addEventListener('click', action); return node;
}
export function showBanner(kind, opts = {}) {
  const banner = $('#scriptCheckBanner'); banner.replaceChildren();
  if (kind === 'blocked') {
    const findings = opts.findings || [], counts = window.ScriptCheck.summarize(findings);
    const heading = element('div', 'sc-heading'); heading.append(icon(), element('strong', '', T('check.blockedTitle'))); banner.appendChild(heading);
    const countKeys = { unsafe: ['check.countUnsafe1', 'check.countUnsafeN'], spelling: ['check.countSpelling1', 'check.countSpellingN'], language: ['check.countLang1', 'check.countLangN'] };
    banner.appendChild(element('p', 'sc-count', Object.entries(counts).filter(([, n]) => n).map(([group, n]) => T(countKeys[group][n === 1 ? 0 : 1], { n })).join(' · ')));
    const list = element('ul', 'sc-list'); list.setAttribute('aria-label', T('check.listLabel'));
    findings.forEach((finding, index) => {
      const li = element('li'); const excerpt = Array.from(finding.text || '');
      li.appendChild(button(`${kindWords(finding.kind)}: “${excerpt.slice(0, 40).join('')}${excerpt.length > 40 ? '…' : ''}”`, () => opts.onJump(index))); list.appendChild(li);
    });
    banner.append(list, button(T('check.edit'), () => opts.onEdit()));
  } else if (kind === 'error') {
    banner.append(element('p', '', T('check.errorMsg')), button(T('check.retry'), () => opts.onRetry()));
  } else if (kind === 'invalid') banner.appendChild(element('p', '', opts.message));
  banner.hidden = false; banner.focus();
}
export function hideBanner() { $('#scriptCheckBanner').hidden = true; }
export function showBasicNotice() {
  const notice = $('#basicCheckNotice'); notice.replaceChildren();
  const close = button('×', hideBasicNotice); close.setAttribute('aria-label', T('check.closeNotice'));
  notice.append(icon(), element('span', '', T('check.basicMsg')), close); notice.hidden = false;
}
export function hideBasicNotice() { $('#basicCheckNotice').hidden = true; }
export function jumpToFinding(container, index) {
  const mark = [...container.querySelectorAll('.sc-mark[data-first]')].find(node => node.dataset.first.split(',').includes(String(index)));
  if (!mark) return;
  mark.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); mark.focus();
}
export function bindTooltips(container, findings) {
  if (container._scTooltipCleanup) container._scTooltipCleanup();
  const tip = $('#scTip');
  const hide = () => { tip.hidden = true; };
  const show = event => {
    const mark = event.target.closest('.sc-mark'); if (!mark || !container.contains(mark)) return;
    tip.replaceChildren();
    for (const index of mark.dataset.fi.split(',').map(Number)) {
      const finding = findings[index]; if (!finding) continue;
      const line = element('div', 'sc-tip-line'); line.appendChild(element('strong', '', kindWords(finding.kind)));
      if (finding.kind === 'unsafe' && finding.label) line.appendChild(document.createTextNode(`: ${finding.label}`));
      if (finding.message) line.appendChild(document.createTextNode(` — ${finding.message}`));
      if (finding.suggestions && finding.suggestions.length) line.appendChild(element('div', '', T('check.didYouMean', { list: finding.suggestions.join(', ') })));
      tip.appendChild(line);
    }
    tip.hidden = false; tip.style.left = '0px'; tip.style.top = '0px';
    const rect = mark.getBoundingClientRect(), box = tip.getBoundingClientRect();
    tip.style.left = `${Math.max(0, Math.min(rect.left, window.innerWidth - box.width))}px`;
    tip.style.top = `${Math.max(0, Math.min(rect.bottom, window.innerHeight - box.height))}px`;
  };
  const enter = e => { if (!e.relatedTarget || !e.target.closest('.sc-mark')?.contains(e.relatedTarget)) show(e); };
  const leave = e => { const mark = e.target.closest('.sc-mark'); if (mark && (!e.relatedTarget || !mark.contains(e.relatedTarget))) hide(); };
  const key = e => { if (e.key === 'Escape') hide(); };
  container.addEventListener('mouseover', enter); container.addEventListener('focusin', enter);
  container.addEventListener('mouseout', leave); container.addEventListener('focusout', leave); container.addEventListener('keydown', key);
  container._scTooltipCleanup = () => { hide(); container.removeEventListener('mouseover', enter); container.removeEventListener('focusin', enter); container.removeEventListener('mouseout', leave); container.removeEventListener('focusout', leave); container.removeEventListener('keydown', key); };
}
