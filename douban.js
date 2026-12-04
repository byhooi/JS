// ==UserScript==
// @name         豆瓣电影助手
// @namespace    http://github.com/byhooi
// @version      1.3.1
// @description  自动勾选豆瓣电影及电影搜索页的“仅自己可见”，并在电影标题旁添加「红牛资源」搜索跳转图标。
// @match        *://search.douban.com/movie/*
// @match        *://movie.douban.com/*
// @grant        none
// @run-at       document-end
// @downloadURL  https://raw.githubusercontent.com/byhooi/JS/master/douban.js
// @updateURL    https://raw.githubusercontent.com/byhooi/JS/master/douban.js
// ==/UserScript==

(function() {
    'use strict';

    const CONFIG = {
        CHECKBOX_SELECTOR: 'input#inp-private[name="private"][type="checkbox"]',
        TITLE_SELECTORS: [
            'span.drc-subject-info-title-text',
            '#content h1 > span[property="v:itemreviewed"]',
            '#content h1 > span:not(.year):first-of-type',
            'h1 > span[property="v:itemreviewed"]'
        ],
        SEARCH_URL_PREFIX: 'https://www.hongniuziyuan.com/index.php/vod/search.html?wd=',
        SEARCH_URL_SUFFIX: '&submit=search',
        OBSERVER_DELAY: 100,
        RESET_DELAY: 2000
    };

    const SVG_ICONS = {
        SEARCH: `<svg class="douban-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="11" cy="11" r="7"></circle>
            <path d="M20 20l-3.5-3.5"></path>
        </svg>`,
        AIRPLANE: `<svg class="douban-search-sent-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M22 2L11 13"></path>
            <path d="M22 2l-7 20-4-9-9-4 20-7z"></path>
        </svg>`
    };

    const processedCheckboxes = new WeakSet();
    const processedTitles = new WeakSet();

    // 汉字（含扩展 A / 兼容区），用来判断「标题里有没有中文可用」
    const HANZI_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
    // 外文字符：拉丁字母 + 日文假名 + 韩文谚文/字母
    const FOREIGN_RE = /[A-Za-z\u3040-\u30ff\u31f0-\u31ff\u1100-\u11ff\u3130-\u318f\ua960-\ua97f\uac00-\ud7af]/;
    // 尾部年份：（2026）或 (2026)
    const YEAR_TAIL_RE = /[\s\u00a0]*[（(]\s*(?:一八九|19|20)\d{2}\s*[)）]\s*$/;
    // 不可见字符（豆瓣标题里夹着 U+200E 之类的方向标记）
    const INVISIBLE_RE = /[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g;

    // 豆瓣给外片/外剧的标题是「中文名 原文名」，原文可能是英文、日文假名或韩文，
    // 而资源站只认中文名——带着原文搜基本一条都搜不到（例如
    // 「我的有罪之人 나의 유죄인간 (2026)」整串丢进搜索框是空结果）。
    function buildQuery(rawTitle) {
        let title = (rawTitle || '')
            .replace(INVISIBLE_RE, '')
            .replace(/\u00a0/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();

        if (!title) {
            return '';
        }

        title = title.replace(YEAR_TAIL_RE, '').trim() || title;

        // 只保留开头的连续中文段：遇到第一个含外文字符的 token 就截断。
        // 数字不算外文，「流浪地球 2」这类续集编号要完整保留。
        if (HANZI_RE.test(title) && FOREIGN_RE.test(title)) {
            const tokens = title.split(' ');
            for (let i = 1; i < tokens.length; i += 1) {
                if (FOREIGN_RE.test(tokens[i])) {
                    const kept = tokens.slice(0, i).join(' ').trim();
                    if (kept) {
                        title = kept;
                    }
                    break;
                }
            }
        }

        return title.trim();
    }

    function buildSearchUrl(rawTitle) {
        const query = buildQuery(rawTitle);
        if (!query) {
            return '';
        }
        return CONFIG.SEARCH_URL_PREFIX + encodeURIComponent(query) + CONFIG.SEARCH_URL_SUFFIX;
    }

    function setPrivateDefault() {
        document.querySelectorAll(CONFIG.CHECKBOX_SELECTOR).forEach((checkbox) => {
            if (processedCheckboxes.has(checkbox) || checkbox.disabled) {
                return;
            }

            // 每个复选框只处理一次，保留用户后续手动取消的选择。
            processedCheckboxes.add(checkbox);
            if (!checkbox.checked) {
                // 触发页面原有的点击及变更事件，同步相关表单状态。
                checkbox.click();
            }
        });
    }

    function injectStyles() {
        if (document.getElementById('douban-copy-style')) return;
        const style = document.createElement('style');
        style.id = 'douban-copy-style';
        style.textContent = `
            .douban-search-btn {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                position: relative;
                width: 24px;
                height: 24px;
                padding: 0;
                margin: 0 4px;
                border: none;
                border-radius: 4px;
                background: transparent;
                color: #888;
                cursor: pointer;
                vertical-align: middle;
                transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
                box-sizing: border-box;
                line-height: 1;
                font-size: 0;
            }
            .douban-search-btn:hover {
                color: #007722;
                background-color: rgba(0, 119, 34, 0.08);
                transform: scale(1.08);
            }
            .douban-search-btn:active {
                transform: scale(0.92);
            }
            .douban-search-btn .douban-search-sent-icon {
                display: none;
            }
            .douban-search-btn.sent {
                color: #007722 !important;
                background-color: rgba(0, 119, 34, 0.12) !important;
                transform: scale(1.06);
            }
            .douban-search-btn.sent .douban-search-icon {
                display: none;
            }
            .douban-search-btn.sent .douban-search-sent-icon {
                display: inline-block;
            }
            .douban-search-btn.failed {
                color: #dc3545 !important;
                background-color: rgba(220, 53, 69, 0.1) !important;
            }
            .douban-search-tooltip {
                position: absolute;
                bottom: calc(100% + 6px);
                left: 50%;
                transform: translate(-50%, 4px);
                padding: 3px 8px;
                font-size: 11px;
                line-height: 1.2;
                font-weight: 500;
                color: #ffffff;
                background-color: #2d3748;
                border-radius: 4px;
                white-space: nowrap;
                pointer-events: none;
                opacity: 0;
                visibility: hidden;
                box-shadow: 0 4px 10px rgba(0, 0, 0, 0.2);
                transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
                z-index: 2147483647;
            }
            .douban-search-tooltip::after {
                content: '';
                position: absolute;
                top: 100%;
                left: 50%;
                transform: translateX(-50%);
                border-width: 4px;
                border-style: solid;
                border-color: #2d3748 transparent transparent transparent;
            }
            .douban-search-btn:hover .douban-search-tooltip,
            .douban-search-btn.sent .douban-search-tooltip,
            .douban-search-btn.failed .douban-search-tooltip {
                opacity: 1;
                visibility: visible;
                transform: translate(-50%, 0);
            }
        `;
        (document.head || document.documentElement).appendChild(style);
    }

    function createSearchButton(titleSpan) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'douban-search-btn';
        btn.title = '红牛资源搜索';
        btn.setAttribute('aria-label', '在红牛资源搜索该影片');
        btn.innerHTML = `
            ${SVG_ICONS.SEARCH}
            ${SVG_ICONS.AIRPLANE}
            <span class="douban-search-tooltip">红牛资源搜索</span>
        `;

        let resetTimer = null;
        const tooltip = btn.querySelector('.douban-search-tooltip');

        // 标题往往在链接内部，拦掉冒泡以免顺带跳转豆瓣自己的页面。
        btn.addEventListener('mousedown', (e) => {
            e.stopPropagation();
        });

        // 悬停时把真正要发出去的搜索词报出来，方便确认标题清洗对不对。
        btn.addEventListener('mouseenter', () => {
            const query = buildQuery(titleSpan.textContent || '');
            if (tooltip) {
                tooltip.textContent = query ? `搜索：${query}` : '无标题';
            }
            if (query) {
                btn.title = `红牛资源搜索：${query}`;
            }
        });

        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();

            if (resetTimer) {
                clearTimeout(resetTimer);
            }

            const query = buildQuery(titleSpan.textContent || '');
            const url = buildSearchUrl(titleSpan.textContent || '');

            const restore = () => {
                btn.classList.remove('sent', 'failed');
                if (tooltip) tooltip.textContent = '红牛资源搜索';
            };

            if (!url) {
                if (tooltip) tooltip.textContent = '无标题';
                btn.classList.remove('sent');
                btn.classList.add('failed');
                resetTimer = setTimeout(restore, CONFIG.RESET_DELAY);
                return;
            }

            // 用 window.open 而不是 <a>：这个按钮常被插进 <a> 内部，嵌套锚点行为不可预期。
            const opened = window.open(url, '_blank', 'noopener');
            if (opened) {
                btn.classList.remove('failed');
                btn.classList.add('sent');
                if (tooltip) tooltip.textContent = `已搜：${query}`;
            } else {
                btn.classList.remove('sent');
                btn.classList.add('failed');
                if (tooltip) tooltip.textContent = '被弹窗拦截';
            }

            resetTimer = setTimeout(restore, CONFIG.RESET_DELAY);
        });

        return btn;
    }

    function addTitleSearchButtons() {
        injectStyles();
        const selector = CONFIG.TITLE_SELECTORS.join(', ');
        document.querySelectorAll(selector).forEach((titleSpan) => {
            if (processedTitles.has(titleSpan)) {
                return;
            }

            if (titleSpan.nextElementSibling && titleSpan.nextElementSibling.classList.contains('douban-search-btn')) {
                processedTitles.add(titleSpan);
                return;
            }

            const button = createSearchButton(titleSpan);
            titleSpan.insertAdjacentElement('afterend', button);
            processedTitles.add(titleSpan);
        });
    }

    function debounce(fn, delay) {
        let timer;
        return () => {
            window.clearTimeout(timer);
            timer = window.setTimeout(fn, delay);
        };
    }

    function handleDOMUpdates() {
        setPrivateDefault();
        addTitleSearchButtons();
    }

    function init() {
        const observer = new MutationObserver(debounce(handleDOMUpdates, CONFIG.OBSERVER_DELAY));
        observer.observe(document.documentElement, {
            childList: true,
            subtree: true
        });
        handleDOMUpdates();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
