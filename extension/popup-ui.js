(() => {
 // A feature tile toggles its switch when clicked anywhere that is not its own control.
 document.addEventListener('click', event => {
  const tile = event.target.closest('.tile');
  if (!tile || event.target.closest('input,label,button,a,select,textarea,summary,details,[role=status],.chips')) return;
  const input = tile.querySelector(':scope > .toggle input');
  if (input && !input.disabled) input.click();
 });
})();
