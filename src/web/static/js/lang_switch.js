import { setUiLang, uiLang } from './i18n.js';
import { $, $$ } from './utils.js';

/* ---------- Language Switch ----------
   Two places choose the UI language: the Language block in Settings > General (#langSeg) and the
   Landing Gear in the top bar (#langGearBtn, only while logged out). Both call setUiLang(), which
   keeps the choice in this browser and reloads the page in the new language. */
function paintChoice() {
  const cur = uiLang();
  $$('#langSeg [data-ui-lang]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.uiLang === cur)));
  $$('#langGearMenu [data-ui-lang]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.uiLang === cur)));
}

function openGear(open) {
  const btn = $('#langGearBtn'), menu = $('#langGearMenu');
  menu.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
  if (open) ($('[aria-checked="true"]', menu) || $('[data-ui-lang]', menu)).focus();
}

export function setupLangSwitch() {
  paintChoice();
  $$('#langSeg [data-ui-lang], #langGearMenu [data-ui-lang]').forEach(b => {
    b.addEventListener('click', () => {
      if (b.dataset.uiLang === uiLang()) { openGear(false); return; }
      setUiLang(b.dataset.uiLang);
    });
  });
  const btn = $('#langGearBtn'), menu = $('#langGearMenu');
  btn.addEventListener('click', e => { e.stopPropagation(); openGear(menu.hidden); });
  document.addEventListener('click', e => { if (!menu.hidden && !e.target.closest('.lang-gear')) openGear(false); });
  menu.addEventListener('keydown', e => {
    const items = $$('[data-ui-lang]', menu), i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); openGear(false); btn.focus(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
  });
}
