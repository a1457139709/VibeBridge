const { t } = require('./localization.cjs');

module.exports = async (
  { evaluate, until, click, fill, directory },
  name = 'Desktop project',
  counts = { Codex: 1 },
) => {
  await until(
    () => evaluate('!!document.getElementById("project-name")'),
    'project creation guide shows the name field',
  );
  await fill('project-name', name);
  await fill('project-directory', directory);
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const current = await evaluate('Number(document.querySelector(".quantity-row output").textContent)');
  for (let step = current; step > total; step--) await click(t('decrease', { label: t('windowCount') }));
  for (let step = current; step < total; step++) await click(t('increase', { label: t('windowCount') }));
  for (const [typeName, count] of Object.entries(counts))
    for (let i = 0; i < count; i++) await click(t('increase', { label: typeName }));
  await until(() => evaluate('!document.querySelector("button[type=submit]").disabled'), 'Create and start enabled');
  await click(t('createAndStart'));
  await until(
    () => evaluate(`document.querySelectorAll(".canvas .xterm-rows").length === ${total}`),
    `${total} panel terminals drawn in the layout area`,
  );
  return evaluate('window.workbench.fetchSnapshot()');
};
