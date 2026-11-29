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

function icon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.classList.add('sc-icon');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M12 3 2 21h20L12 3zm0 6v5m0 3v1'); svg.appendChild(path); return svg;
}
function button(text, action) {
  const node = element('button', 'sc-button', text); node.type = 'button'; node.addEventListener('click', action); return node;
}
let blockedState = null;
function renderBlockedBanner() {
  const banner = $('#scriptCheckBanner'), { findings, total, onJump, onEdit, onHover, onReplace, onNext, canReplace } = blockedState;
  banner.replaceChildren(); banner.classList.toggle('sc-banner-ok', !findings.length);
  $('#scriptCheckStatus').textContent = !findings.length ? T('check.allFixed') : total > findings.length ? T('check.fixedProgress', { fixed: total - findings.length, total }) : '';
  if (!findings.length) return;
  const heading = element('div', 'sc-heading'); heading.append(icon(), element('strong', '', T('check.blockedTitle'))); banner.appendChild(heading);
  const groups = window.ScriptCheck.groupFindings(findings);
  const countKeys = { unsafe: ['check.countUnsafe1', 'check.countUnsafeN'], spell: ['check.countSpelling1', 'check.countSpellingN'], lang: ['check.countLang1', 'check.countLangN'] };
  const rowCount = groups.reduce((n, group) => n + group.rows.length, 0), { shown, hidden } = window.ScriptCheck.visibleRows(rowCount);
  const list = element('div', 'sc-list'); list.id = 'scFindingList'; list.setAttribute('role', 'group'); list.setAttribute('aria-label', T('check.listLabel'));
  let index = 0;
  for (const group of groups) {
    const section = element('div', 'sc-group');
    const title = element('strong', 'sc-group-title sc-k-' + group.group, T(countKeys[group.group][group.count === 1 ? 0 : 1], { n: group.count })); section.appendChild(title);
    const rows = element('ul', 'sc-list');
    for (const item of group.rows) {
      const li = element('li'), row = element('button', 'sc-row'); row.type = 'button';
      li.hidden = !blockedState.expanded && index >= shown; index++;
      const excerpt = Array.from(item.text || '');
      row.appendChild(element('span', 'sc-k-' + group.group, kindWords(item.kind)));
      row.appendChild(document.createTextNode(`: “${excerpt.slice(0, 40).join('')}${excerpt.length > 40 ? '…' : ''}”${item.items.length > 1 ? ' ×' + item.items.length : ''}`));
      const suggestions = item.items[0].suggestions;
      if (item.kind === 'misspelled' && suggestions?.length) row.appendChild(element('span', 'sc-suggestion', ` — ${T('check.didYouMean', { list: suggestions.join(', ') })}`));
      row.dataset.rowKey = item.kind + ':' + item.key; row.dataset.role = 'row';
      row.addEventListener('click', () => onJump(item));
      li.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') onHover(item); }); li.addEventListener('pointerleave', event => { if (event.pointerType !== 'touch') onHover(null); });
      row.addEventListener('focus', () => onHover(item)); row.addEventListener('blur', () => onHover(null));
      li.appendChild(row);
      if (canReplace && item.kind === 'misspelled' && suggestions?.length) {
        const suggestion = suggestions[0], use = button(T('check.useSuggestion', { w: suggestion }), () => onReplace(item, suggestion));
        use.classList.add('sc-use'); use.dataset.rowKey = row.dataset.rowKey; use.dataset.role = 'replace';
        use.setAttribute('aria-label', T('check.useSuggestionAria', { text: item.text, w: suggestion })); li.appendChild(use);
      }
      rows.appendChild(li);
    }
    section.hidden = [...rows.children].every(li => li.hidden); section.appendChild(rows); list.appendChild(section);
  }
  banner.appendChild(list);
  if (hidden) {
    const toggle = element('button', 'sc-more'); toggle.type = 'button'; toggle.setAttribute('aria-expanded', String(blockedState.expanded)); toggle.setAttribute('aria-controls', list.id);
    toggle.appendChild(element('span', '', blockedState.expanded ? T('check.viewLess') : T('check.viewMore', { n: hidden })));
    const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); chevron.setAttribute('viewBox', '0 0 24 24'); chevron.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', 'M6 7l6 6 6-6M6 13l6 6 6-6'); chevron.appendChild(path); toggle.appendChild(chevron);
    toggle.addEventListener('click', () => { blockedState.expanded = !blockedState.expanded; renderBlockedBanner(); $('#scriptCheckBanner').querySelector('.sc-more')?.focus(); }); banner.appendChild(toggle);
  }
  const actions = element('div', 'sc-actions'), edit = button(T('check.edit'), onEdit); edit.className = 'sc-edit'; actions.appendChild(edit);
  const next = button(T('check.nextIssue'), () => onNext(1)); next.classList.add('sc-next'); next.title = T('check.nextIssueHint'); next.setAttribute('aria-keyshortcuts', 'F8'); actions.appendChild(next); banner.appendChild(actions);
}
export function showBanner(kind, opts = {}) {
  const banner = $('#scriptCheckBanner'); banner.replaceChildren(); banner.classList.remove('sc-banner-ok'); blockedState = null; $('#scriptCheckStatus').textContent = '';
  if (kind === 'blocked') { blockedState = { ...opts, findings: opts.findings || [], total: opts.total ?? (opts.findings || []).length, expanded: false }; renderBlockedBanner(); }
  else if (kind === 'error') banner.append(element('p', '', T('check.errorMsg')), button(T('check.retry'), () => opts.onRetry()));
  else if (kind === 'invalid') banner.appendChild(element('p', '', opts.message));
  banner.hidden = false; banner.focus();
}
export function updateBlockedBanner({ findings, total }) {
  if (!blockedState) return;
  const banner = $('#scriptCheckBanner'), active = document.activeElement, inside = banner.contains(active);
  const key = active?.dataset?.rowKey, role = active?.dataset?.role;
  blockedState.findings = findings; blockedState.total = total; renderBlockedBanner();
  if (inside) {
    const same = [...banner.querySelectorAll('[data-row-key]')].find(node => node.dataset.rowKey === key && node.dataset.role === role && !node.closest('li')?.hidden);
    (same || banner.querySelector('li:not([hidden]) .sc-row') || banner.querySelector('.sc-next'))?.focus();
  }
}
export function hideBanner() { $('#scriptCheckBanner').hidden = true; $('#scriptCheckStatus').textContent = ''; blockedState = null; }
export function showBasicNotice() {
  const notice = $('#basicCheckNotice'); notice.replaceChildren();
  const close = button('×', hideBasicNotice); close.setAttribute('aria-label', T('check.closeNotice'));
  notice.append(icon(), element('span', '', T('check.basicMsg')), close); notice.hidden = false;
}
export function hideBasicNotice() { $('#basicCheckNotice').hidden = true; }
