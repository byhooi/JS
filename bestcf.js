// ==UserScript==
// @name         BestCF 优选域名复制
// @namespace    http://github.com/byhooi
// @version      1.0.0
// @description  在 BestCF 优选域名结果页状态栏旁加一个「复制域名」按钮，复制勾选的域名（去端口、英文逗号分隔）
// @match        https://bestcf.fxxk.dedyn.io/*
// @grant        GM_setClipboard
// @run-at       document-idle
// @downloadURL  https://raw.githubusercontent.com/byhooi/JS/master/bestcf.js
// @updateURL    https://raw.githubusercontent.com/byhooi/JS/master/bestcf.js
// ==/UserScript==

(function () {
  'use strict';

  const CONFIG = {
    DEBUG: false,
    BTN_ID: 'bestcf-copy-domain-btn',
    FALLBACK_ID: 'bestcf-copy-fallback',
    FEEDBACK_DELAY: 1800,
    CHECK_INTERVAL: 1000
  };

  const DEFAULT_LABEL = '复制域名';
  const BTN_TITLE = '复制已勾选的域名：去掉端口，英文逗号分隔';
  const BTN_CLASS = 'btn secondary';

  let btn = null;
  let feedbackTimer = 0;
  let announced = false;

  function debug(...args) {
    if (CONFIG.DEBUG) {
      console.log('[bestcf.js]', ...args);
    }
  }

  /* ---------------- 数据提取 ---------------- */

  function getRows() {
    const tbody = document.getElementById('resultBody');
    const scope = tbody || document;
    return Array.from(scope.querySelectorAll('tr.result-row'));
  }

  function getCheckbox(row) {
    return row.querySelector('.selection-cell input[type="checkbox"]')
      || row.querySelector('input[data-select-id]')
      || row.querySelector('input[type="checkbox"]');
  }

  function isSelected(row) {
    const box = getCheckbox(row);
    return !!(box && box.checked);
  }

  function extractAddress(row) {
    const addressEl = row.querySelector('[data-copy-address]');
    if (addressEl) {
      const attr = addressEl.getAttribute('data-copy-address');
      if (attr && attr.trim()) {
        return attr.trim();
      }
      const text = (addressEl.textContent || '').trim();
      if (text) {
        return text;
      }
    }

    const cell = row.querySelector('.ip-cell');
    if (cell && cell.textContent.trim()) {
      return cell.textContent.trim();
    }

    const box = getCheckbox(row);
    const aria = box ? box.getAttribute('aria-label') || '' : '';
    const matched = aria.match(/选择\s*(.+)$/);
    return matched ? matched[1].trim() : '';
  }

  // 去掉端口：cf.example.com:8443 -> cf.example.com；[2001:db8::1]:443 -> 2001:db8::1
  function stripPort(raw) {
    let value = String(raw || '').trim();
    if (!value) {
      return '';
    }

    value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/[/?#].*$/, '');

    const bracketed = value.match(/^\[([^\[\]]+)\](?::\d+)?$/);
    if (bracketed) {
      return bracketed[1].trim();
    }

    const colons = (value.match(/:/g) || []).length;
    if (colons > 1 && !value.includes('.')) {
      return value;
    }

    const withPort = value.match(/^(.*):(\d{1,5})$/);
    if (withPort && withPort[1] && !withPort[1].includes(':')) {
      return withPort[1];
    }

    return value;
  }

  function collectSelectedDomains() {
    const seen = new Set();
    const domains = [];

    getRows().forEach((row) => {
      if (!isSelected(row)) {
        return;
      }
      const domain = stripPort(extractAddress(row));
      if (!domain || seen.has(domain)) {
        return;
      }
      seen.add(domain);
      domains.push(domain);
    });

    return domains;
  }

  /* ---------------- 剪贴板 ---------------- */

  async function writeToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (error) {
        debug('navigator.clipboard 写入失败，尝试回退', error);
      }
    }

    if (typeof GM_setClipboard === 'function') {
      try {
        GM_setClipboard(text, 'text');
        return;
      } catch (error) {
        debug('GM_setClipboard 失败，尝试其它方案', error);
      }
    }

    execCommandCopy(text);
  }

  function execCommandCopy(text) {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    try {
      textarea.focus();
      textarea.select();
      if (!document.execCommand('copy')) {
        throw new Error('execCommand copy 返回 false');
      }
    } finally {
      textarea.remove();
    }
  }

  function showFallbackBox(text) {
    let box = document.getElementById(CONFIG.FALLBACK_ID);
    if (!box) {
      box = document.createElement('textarea');
      box.id = CONFIG.FALLBACK_ID;
      box.readOnly = true;
      box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;'
        + 'width:min(440px,82vw);height:108px;padding:8px;border:1px solid #2f7cf6;border-radius:8px;'
        + 'box-shadow:0 6px 24px rgba(0,0,0,.25);font:12px/1.4 Consolas,Menlo,monospace;';
      box.addEventListener('click', () => box.select());
      document.body.appendChild(box);
    }
    box.value = text;
    box.focus();
    box.select();
  }

  /* ---------------- 定位 #selectionStatus ---------------- */

  function findInsertPoint() {
    const statusEl = document.getElementById('selectionStatus');
    if (statusEl && statusEl.parentElement) {
      return { parent: statusEl.parentElement, before: statusEl.nextSibling };
    }

    const copyResultsBtn = document.getElementById('copyResultsBtn');
    if (copyResultsBtn && copyResultsBtn.parentElement) {
      return { parent: copyResultsBtn.parentElement, before: copyResultsBtn };
    }

    const actions = document.querySelector('.result-actions');
    if (actions) {
      return { parent: actions, before: null };
    }

    return null;
  }

  /* ---------------- 按钮 ---------------- */

  function setButtonLabel(text) {
    if (btn) {
      btn.textContent = text;
    }
  }

  function feedback(text, color) {
    if (!btn) {
      return;
    }
    setButtonLabel(text);
    btn.style.color = color || '';
    clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => {
      setButtonLabel(DEFAULT_LABEL);
      if (btn) {
        btn.style.color = '';
      }
    }, CONFIG.FEEDBACK_DELAY);
  }

  function createButton() {
    const el = document.createElement('button');
    el.type = 'button';
    el.id = CONFIG.BTN_ID;
    el.className = BTN_CLASS;
    el.textContent = DEFAULT_LABEL;
    el.title = BTN_TITLE;
    el.setAttribute('aria-label', '复制已勾选的域名');
    el.addEventListener('click', onCopyClick);
    return el;
  }

  function ensureButton() {
    if (btn && btn.isConnected) {
      return btn;
    }

    const existing = document.getElementById(CONFIG.BTN_ID);
    if (existing && existing.isConnected) {
      btn = existing;
      return btn;
    }

    const spot = findInsertPoint();
    if (!spot) {
      return null;
    }

    btn = createButton();
    spot.parent.insertBefore(btn, spot.before || null);

    if (!announced) {
      announced = true;
      debug('复制按钮已插入', spot.parent.className || spot.parent.tagName);
    }
    return btn;
  }

  /* ---------------- 复制 ---------------- */

  async function onCopyClick() {
    const domains = collectSelectedDomains();
    if (!domains.length) {
      feedback('请先勾选', '#d98b00');
      return;
    }

    const text = domains.join(',');
    debug('copy', domains.length, 'domains:', text);

    try {
      await writeToClipboard(text);
      feedback(`已复制 ${domains.length} 个`);
    } catch (error) {
      debug('复制失败', error);
      feedback('复制失败', '#d98b00');
      showFallbackBox(text);
    }
  }

  /* ---------------- 启动 ---------------- */

  function start() {
    debug('v1.0.0 已启动');
    ensureButton();
    setInterval(ensureButton, CONFIG.CHECK_INTERVAL);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
