import { T } from '../i18n.js';
import { S } from '../state.js';
import { openModal } from '../ui.js';
import { $ } from '../utils.js';

let cancelCb = null;   // opts.onCancel of the dialog that is open
/* opts.cancelLabel: text of the left button (default Cancel); opts.noCancel: only the OK button;
   opts.primary: blue OK button (for a notice), otherwise red (for a delete or discard);
   opts.onCancel: runs when the dialog closes any other way than OK (Cancel, Esc, backdrop). */
export function openConfirmDialog(title, msg, okLabel, cb, opts) {
  opts = opts || {};
  $('#mcfTitle').textContent = title; $('#mcfMsg').textContent = msg; $('#mcfOk').textContent = okLabel;
  const cancel = $('#confirmDialog [data-close]');
  cancel.textContent = opts.cancelLabel || T('common.cancel'); cancel.hidden = !!opts.noCancel;
  $('#mcfOk').className = 'btn ' + (opts.primary ? 'btn-primary' : 'btn-record');
  S.confirmCb = cb;
  cancelCb = opts.onCancel || null;
  openModal('confirmDialog', { focus: opts.noCancel ? '#mcfOk' : '[data-close]' });
}
// OK clears S.confirmCb before closing (main.js), so a close that finds it still set was a cancel.
if (typeof document !== 'undefined' && $('#confirmDialog')) {
  const dialog = $('#confirmDialog');
  new MutationObserver(() => {
    if (dialog.classList.contains('show') || !cancelCb) return;
    const onCancel = cancelCb, wasCancel = S.confirmCb !== null;
    cancelCb = null;
    if (wasCancel) { S.confirmCb = null; onCancel(); }
  }).observe(dialog, { attributes: true, attributeFilter: ['class'] });
}
