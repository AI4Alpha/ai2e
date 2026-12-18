// Shared controls from plugins/ui-kit: the wb- styles and the WbSelect menu. The ui-kit modules are ES modules without imports;
// from source (tests) require() loads them, and build.mjs replaces each require of ui-kit/src/*.js with that module's code inlined.
const React = require('react');
const { WB_CSS } = require('../../../ui-kit/src/wb-css.js');
const { createWbSelect } = require('../../../ui-kit/src/wb-select.js');
const { createModelRouteField } = require('../../../ui-kit/src/model-picker.js');
const { WB_SETTINGS_CSS } = require('../../../ui-kit/src/wb-settings.js');
const { WB_TABS_CSS, createWbTabs } = require('../../../ui-kit/src/wb-tabs.js');

// view@2 badge tones (info/success/warning/danger) and the page's Badge tones (strong/error) to wb-tag variants.
const TAG_TONE = { info: 'wb-tag-business', strong: 'wb-tag-business', success: 'wb-tag-success', warning: 'wb-tag-warn', danger: 'wb-tag-error', error: 'wb-tag-error' };
function tagClass(tone) {
  return 'wb-tag' + (TAG_TONE[tone] ? ' ' + TAG_TONE[tone] : '');
}

const WbSelect = createWbSelect(React);
const { WbTip } = require('../../../ui-kit/src/wb-tip.js').createWbTip(React);

module.exports = { WbTip, WB_CSS, WB_SETTINGS_CSS, WB_TABS_CSS, WbTabs: createWbTabs(React), WbSelect, ModelRouteField: createModelRouteField(React, WbSelect).ModelRouteField, tagClass };
