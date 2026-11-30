// ==UserScript==
// @name         edgetunnel 优选 IP 复制
// @namespace    http://github.com/byhooi
// @version      1.3.0
// @description  在 edgetunnel 在线优选结果页「反选 / 重置」旁加一个「复制 IP」按钮，复制勾选的 IP（去端口、英文逗号分隔）
// @match        *://*.dpdns.org/*
// @grant        GM_setClipboard
// @run-at       document-idle
// @downloadURL  https://raw.githubusercontent.com/byhooi/JS/master/yxip.js
// @updateURL    https://raw.githubusercontent.com/byhooi/JS/master/yxip.js
// ==/UserScript==

(function () {
  'use strict';

  const CONFIG = {
    DEBUG: false,
    BTN_ID: 'yxip-copy-ip-btn',
    FALLBACK_ID: 'yxip-copy-fallback',
    FEEDBACK_DELAY: 1800,
    CHECK_INTERVAL: 1000,
    MAX_IFRAME_DEPTH: 3,
    HINT_DELAY: 15000
  };

  const DEFAULT_LABEL = '复制 IP';
  const BTN_TITLE = '复制已勾选的 IP：去掉端口，英文逗号分隔';
  const BTN_CLASS = 'btn secondary';

  // 结果页可能被后台用 iframe.srcdoc 内嵌（文档 URL 是 about:srcdoc），
  // 那种文档 @match 匹配不到，所以由外层脚本跨进同源 iframe 里操作。
  let currentDoc = null;
  let btn = null;
  let feedbackTimer = 0;
  let announced = false;

  function debug(...args) {
    if (CONFIG.DEBUG) {
      console.log('[yxip.js]', ...args);
    }
  }

  /* ---------------- 找到真正装着结果表的文档 ---------------- */

  function collectDocs() {
    const docs = [document];

    const walk = (doc, depth) => {
      if (depth >= CONFIG.MAX_IFRAME_DEPTH) {
        return;
      }
      let frames;
      try {
        frames = doc.querySelectorAll('iframe');
      } catch (error) {
        return;
      }
      frames.forEach((frame) => {
        let inner = null;
        try {
          inner = frame.contentDocument; // 跨域时为 null 或抛错
        } catch (error) {
          return;
        }
        if (!inner || docs.indexOf(inner) !== -1) {
          return;
        }
        docs.push(inner);
        walk(inner, depth + 1);
      });
    };

    walk(document, 0);
    return docs;
  }

  function hasResultTable(doc) {
    try {
      return !!doc.getElementById('resultBody') || !!doc.querySelector('tr.result-row');
    } catch (error) {
      return false;
    }
  }

  function findTargetDoc() {
    const docs = collectDocs();
    for (let i = 0; i < docs.length; i += 1) {
      if (hasResultTable(docs[i])) {
        return docs[i];
      }
    }
    return null;
  }

  /* ---------------- 数据提取 ---------------- */

  function getRows(doc) {
    const tbody = doc.getElementById('resultBody');
    const scope = tbody || doc;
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

  // 去掉端口：172.67.251.65:443 -> 172.67.251.65；[2001:db8::1]:443 -> 2001:db8::1
  function stripPort(raw) {
    let value = String(raw || '').trim();
    if (!value) {
      return '';
    }

    // 去掉可能带的协议和路径
    value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/[/?#].*$/, '');

    const bracketed = value.match(/^\[([^\[\]]+)\](?::\d+)?$/);
    if (bracketed) {
      return bracketed[1].trim();
    }

    const colons = (value.match(/:/g) || []).length;
    // 多冒号且不含点，视为裸 IPv6，端口无从分辨，原样保留
    if (colons > 1 && !value.includes('.')) {
      return value;
    }

    // IPv4 / 主机名:端口，只剥末尾的纯数字端口
    const withPort = value.match(/^(.*):(\d{1,5})$/);
    if (withPort && withPort[1] && !withPort[1].includes(':')) {
      return withPort[1];
    }

    return value;
  }

  function collectSelectedIps(doc) {
    const seen = new Set();
    const ips = [];

    getRows(doc).forEach((row) => {
      if (!isSelected(row)) {
        return;
      }
      const ip = stripPort(extractAddress(row));
      if (!ip || seen.has(ip)) {
        return;
      }
      seen.add(ip);
      ips.push(ip);
    });

    return ips;
  }

  /* ---------------- 剪贴板 ---------------- */

  async function writeToClipboard(text, doc) {
    const win = doc.defaultView || window;

    if (win.navigator && win.navigator.clipboard && win.navigator.clipboard.writeText) {
      try {
        await win.navigator.clipboard.writeText(text);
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

    execCommandCopy(text, doc);
  }

  function execCommandCopy(text, doc) {
    const textarea = doc.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    doc.body.appendChild(textarea);
    try {
      textarea.focus();
      textarea.select();
      if (!doc.execCommand('copy')) {
        throw new Error('execCommand copy 返回 false');
      }
    } finally {
      textarea.remove();
    }
  }

  function showFallbackBox(text, doc) {
    let box = doc.getElementById(CONFIG.FALLBACK_ID);
    if (!box) {
      box = doc.createElement('textarea');
      box.id = CONFIG.FALLBACK_ID;
      box.readOnly = true;
      box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;'
        + 'width:min(440px,82vw);height:108px;padding:8px;border:1px solid #2f7cf6;border-radius:8px;'
        + 'box-shadow:0 6px 24px rgba(0,0,0,.25);font:12px/1.4 Consolas,Menlo,monospace;';
      box.addEventListener('click', () => box.select());
      doc.body.appendChild(box);
    }
    box.value = text;
    box.focus();
    box.select();
  }

  /* ---------------- 定位「反选 / 重置」按钮组 ---------------- */

  function findByText(doc, label) {
    const nodes = Array.from(doc.querySelectorAll('button, a, [role="button"]'));
    return nodes.find((el) => (el.textContent || '').replace(/\s+/g, '') === label) || null;
  }

  // 结果区底部：<div class="result-actions"> 里两组按钮
  // 左组：反选(invertSelectBtn) / 重置(clearSelectBtn)；右组：已选 N 个 / 保存(saveSelectedBtn) / 关闭
  function findInsertPoint(doc) {
    const clearBtn = doc.getElementById('clearSelectBtn') || findByText(doc, '重置');
    if (clearBtn && clearBtn.parentElement) {
      return { parent: clearBtn.parentElement, before: clearBtn.nextSibling };
    }

    const saveBtn = doc.getElementById('saveSelectedBtn');
    if (saveBtn && saveBtn.parentElement) {
      return { parent: saveBtn.parentElement, before: saveBtn };
    }

    const actions = doc.querySelector('.result-actions');
    if (actions) {
      return { parent: actions, before: null };
    }

    const tbody = doc.getElementById('resultBody');
    const table = tbody ? tbody.closest('table') : null;
    if (table) {
      return { parent: table.parentElement, before: table.nextSibling };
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

  function createButton(doc) {
    const el = doc.createElement('button');
    el.type = 'button';
    el.id = CONFIG.BTN_ID;
    el.className = BTN_CLASS;
    el.textContent = DEFAULT_LABEL;
    el.title = BTN_TITLE;
    el.setAttribute('aria-label', '复制已勾选的 IP');
    el.addEventListener('click', onCopyClick);
    return el;
  }

  function ensureButton() {
    const doc = findTargetDoc();
    if (!doc) {
      return null;
    }

    if (doc !== currentDoc) {
      currentDoc = doc;
      btn = null;
      announced = false;
      debug('target document changed', doc.URL || 'about:srcdoc');
    }

    if (btn && btn.isConnected) {
      return btn;
    }

    const existing = doc.getElementById(CONFIG.BTN_ID);
    if (existing && existing.isConnected) {
      // 页面里已有一个（可能由 iframe 内的另一份脚本插入），直接沿用，避免互相删了重建
      btn = existing;
      return btn;
    }

    const spot = findInsertPoint(doc);
    if (!spot) {
      return null;
    }

    btn = createButton(doc);
    spot.parent.insertBefore(btn, spot.before || null);

    if (!announced) {
      announced = true;
      console.info('[yxip.js] 复制按钮已插入：', spot.parent.className || spot.parent.tagName);
    }
    return btn;
  }

  /* ---------------- 复制 ---------------- */

  async function onCopyClick() {
    const doc = currentDoc || findTargetDoc();
    if (!doc) {
      return;
    }

    const ips = collectSelectedIps(doc);
    if (!ips.length) {
      feedback('请先勾选', '#d98b00');
      return;
    }

    const text = ips.join(',');
    debug('copy', ips.length, 'ips:', text);

    try {
      await writeToClipboard(text, doc);
      feedback(`已复制 ${ips.length} 个`);
    } catch (error) {
      debug('复制失败', error);
      feedback('复制失败', '#d98b00');
      showFallbackBox(text, doc);
    }
  }

  /* ---------------- 启动 ---------------- */

  function start() {
    console.info('[yxip.js] v1.3.0 已启动');
    ensureButton();

    // 结果区在优选完成后才渲染，内嵌 iframe 也可能随时重建，靠轮询兜底
    setInterval(ensureButton, CONFIG.CHECK_INTERVAL);

    setTimeout(() => {
      if (!currentDoc) {
        console.info('[yxip.js] 暂未找到优选结果表（若已出结果仍无按钮，请把这条发给作者）');
      }
    }, CONFIG.HINT_DELAY);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
