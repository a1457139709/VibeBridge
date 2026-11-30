const { t } = require('./localization.cjs');

const workspaceView = evaluate =>
  evaluate(`(() => {
    const expanded = document.querySelector('.tray-card[aria-pressed="true"]');
    const restore = [...document.querySelectorAll('.canvas [data-panel-id] button')].find(
      button => button.getAttribute('aria-label') === ${JSON.stringify(t('restorePanel'))},
    );
    return {
      expanded: expanded?.dataset.trayPanelId ?? null,
      maximized: restore?.closest('[data-panel-id]').dataset.panelId ?? null,
    };
  })()`);

const sameView = (actual, expected) => actual.expanded === expected.expanded && actual.maximized === expected.maximized;

module.exports = { workspaceView, sameView };
