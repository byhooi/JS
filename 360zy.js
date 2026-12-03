// ==UserScript==
// @name         360zy 下载助手
// @namespace    http://github.com/byhooi
// @version      1.7.1
// @description  在360zy.com视频详情页面下载 m3u8 播放列表，提取剧集名称和播放链接，悬浮面板配置关键词排除/仅保留并自动保存
// @match        https://360zy.com/voddetail/*.html
// @grant        GM_getValue
// @grant        GM_setValue
// @downloadURL  https://raw.githubusercontent.com/byhooi/JS/master/360zy.js
// @updateURL    https://raw.githubusercontent.com/byhooi/JS/master/360zy.js
// ==/UserScript==

(function () {
  "use strict";

  const CONFIG = {
    DEBUG: false,
    FILTER_KEYWORD: "",
    FILTER_MODE: "exclude",
    STORAGE_KEY: "360zy-copy-filter",
    RESET_DELAY: 2000,
    SCROLL_DELAY: 1000
  };
  const filterSettings = loadFilterSettings();

  function loadFilterSettings() {
    let saved;
    try {
      saved = GM_getValue(CONFIG.STORAGE_KEY, {});
    } catch (err) {
      console.error("读取过滤设置失败，使用默认配置:", err);
    }
    return {
      keyword: typeof saved?.keyword === "string" ? saved.keyword : CONFIG.FILTER_KEYWORD,
      mode: saved?.mode === "include" || saved?.mode === "exclude" ? saved.mode : CONFIG.FILTER_MODE
    };
  }

  function matchesFilter(title) {
    const matchesKeyword = title.includes(filterSettings.keyword);
    return !filterSettings.keyword || (filterSettings.mode === "include" ? matchesKeyword : !matchesKeyword);
  }

  function setupFilterPanel() {
    if (!document.querySelector(".listcount.col") || document.getElementById("zy360-filter-panel")) return;

    const panel = document.createElement("div");
    panel.id = "zy360-filter-panel";
    panel.innerHTML = `
      <style>
        #zy360-filter-panel {
          position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;
          width: 260px; max-width: calc(100vw - 32px); box-sizing: border-box;
          padding: 12px; border: 1px solid #dce6dc; border-radius: 8px;
          background: #fff; color: #333; box-shadow: 0 3px 16px #0002;
          font: 13px/1.5 sans-serif; text-align: left;
        }
        #zy360-filter-panel * { box-sizing: border-box; }
        #zy360-filter-panel .filter-header {
          display: flex; align-items: center; justify-content: space-between; gap: 12px;
        }
        #zy360-filter-panel button {
          padding: 4px 8px; border: 0; border-radius: 4px; margin: 0;
          background: #4CAF50; color: #fff; cursor: pointer; font: inherit;
        }
        #zy360-filter-panel label { display: block; margin: 10px 0 4px; font: inherit; }
        #zy360-filter-panel input, #zy360-filter-panel select {
          display: block; width: 100%; height: 32px; padding: 4px 6px; margin: 0;
          border: 1px solid #ccc; border-radius: 4px;
          background: #fff; color: #333; font: inherit;
        }
        #zy360-filter-panel .filter-hint { margin: 8px 0; color: #666; font-size: 12px; }
        #zy360-filter-panel [hidden] { display: none !important; }
      </style>
      <div class="filter-header">
        <strong>下载过滤</strong>
        <button type="button" id="zy360-filter-toggle" aria-expanded="false" aria-controls="zy360-filter-body">展开</button>
      </div>
      <div id="zy360-filter-body" hidden>
        <label for="zy360-filter-keyword">标题关键词</label>
        <input type="text" id="zy360-filter-keyword" placeholder="留空则不过滤" autocomplete="off">
        <label for="zy360-filter-mode">过滤方式</label>
        <select id="zy360-filter-mode">
          <option value="exclude">排除包含关键词的条目</option>
          <option value="include">仅保留包含关键词的条目</option>
        </select>
        <p class="filter-hint">仅影响批量下载，不修改页面列表。</p>
        <button type="button" id="zy360-filter-clear">清空关键词</button>
        <p class="filter-hint" id="zy360-filter-status" role="status">更改立即生效并自动保存</p>
      </div>
    `;

    const keywordInput = panel.querySelector("#zy360-filter-keyword");
    const modeSelect = panel.querySelector("#zy360-filter-mode");
    const status = panel.querySelector("#zy360-filter-status");
    const body = panel.querySelector("#zy360-filter-body");
    const toggle = panel.querySelector("#zy360-filter-toggle");
    keywordInput.value = filterSettings.keyword;
    modeSelect.value = filterSettings.mode;

    function updateSettings() {
      filterSettings.keyword = keywordInput.value;
      filterSettings.mode = modeSelect.value;
      try {
        GM_setValue(CONFIG.STORAGE_KEY, { ...filterSettings });
        status.textContent = "已保存，立即生效";
        status.style.color = "#2e7d32";
      } catch (err) {
        console.error("保存过滤设置失败:", err);
        status.textContent = "已生效，但保存失败，刷新后可能丢失";
        status.style.color = "#c62828";
      }
    }

    keywordInput.addEventListener("input", updateSettings);
    modeSelect.addEventListener("change", updateSettings);
    panel.querySelector("#zy360-filter-clear").addEventListener("click", () => {
      keywordInput.value = "";
      updateSettings();
      keywordInput.focus();
    });
    toggle.addEventListener("click", () => {
      body.hidden = !body.hidden;
      toggle.textContent = body.hidden ? "展开" : "收起";
      toggle.setAttribute("aria-expanded", String(!body.hidden));
    });
    document.body.appendChild(panel);
  }

  function debug(...args) {
    if (CONFIG.DEBUG) console.log("[360zy.js]", ...args);
  }

  // ===== m3u8 播放列表导出 =====

  // 从 "标题$链接" 这类值里取出纯链接
  function toUrl(value) {
    const text = String(value || "").trim();
    const index = text.lastIndexOf("$");
    return (index >= 0 ? text.slice(index + 1) : text).trim();
  }

  // 页面标题里混着站点名和"剧情介绍"，先裁掉再用标题标签兜底
  function getPlaylistTitle() {
    let name = String(document.title || "").trim();
    for (const marker of ["剧情介绍", " - ", "--", "_"]) {
      const index = name.indexOf(marker);
      if (index > 0) name = name.slice(0, index);
    }
    name = name.replace(/评分.*$/, "").replace(/\s+/g, " ").trim();
    if (name) return name;

    const headingText = document
      .querySelector("h1, h2")
      ?.textContent?.replace(/评分.*$/, "")
      .replace(/\s+/g, " ")
      .trim();
    return headingText || "playlist";
  }

  function sanitizeFileName(name) {
    const cleaned = String(name)
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[. ]+$/, "");
    return (cleaned || "playlist").slice(0, 80);
  }

  // 与 电影.py 输出一致：#EXTM3U + 每项 EXTINF，UTF-8 / LF / 无 BOM
  function buildPlaylistContent(entries) {
    const lines = ["#EXTM3U"];
    entries.forEach(({ title, link }) => {
      const safeTitle = String(title || "").replace(/[\r\n]+/g, " ").trim();
      lines.push("", `#EXTINF:-1,${safeTitle}`, link);
    });
    return `${lines.join("\n")}\n`;
  }

  function savePlaylist(entries) {
    const blob = new Blob([buildPlaylistContent(entries)], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${sanitizeFileName(getPlaylistTitle())}.m3u8`;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function extractPlayItems() {
    const listcountElement = document.querySelector(".listcount.col");
    if (!listcountElement) {
      debug("未找到 .listcount.col 元素");
      return [];
    }

    const playItems = listcountElement.querySelectorAll(".play-item.copy_text");
    const result = [];

    playItems.forEach((item) => {
      const urlSpan = item.querySelector(".hidden-xs");
      if (!urlSpan) {
        return;
      }

      const url = urlSpan.textContent.trim();
      if (!url) {
        return;
      }

      let episodeText = "";
      const textNode =
        item.querySelector(".text") ||
        Array.from(item.childNodes).find((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());

      if (textNode) {
        episodeText = textNode.textContent.trim();
      } else {
        episodeText = item.textContent.replace(url, "").trim();
      }

      // 去掉末尾的 "$" 分隔符
      episodeText = episodeText.replace(/\$+$/, "");
      if (!matchesFilter(episodeText)) return;

      result.push({ title: episodeText, url: toUrl(url) });
    });

    return result;
  }

  // 显示临时状态，延迟后恢复按钮
  function showTempState(button, text, color) {
    button.textContent = text;
    button.style.backgroundColor = color;
    button.disabled = true;
    setTimeout(() => {
      button.textContent = button.dataset.label || "下载M3U8";
      button.style.backgroundColor = button.dataset.baseColor || "#2196F3";
      button.disabled = false;
    }, CONFIG.RESET_DELAY);
  }

  function createDownloadButton() {
    const button = document.createElement("button");
    button.textContent = "下载M3U8";
    button.id = "download-m3u8-btn";
    button.dataset.label = "下载M3U8";
    button.dataset.baseColor = "#2196F3";
    button.style.cssText = `
            padding: 6px 12px;
            background-color: #2196F3;
            color: white;
            border: none;
            border-radius: 4px;
            cursor: pointer;
            font-size: 12px;
            transition: background-color 0.3s;
            margin: 5px 0 5px 8px;
        `;

    button.addEventListener("mouseenter", function () {
      if (!button.disabled) button.style.backgroundColor = "#1976D2";
    });

    button.addEventListener("mouseleave", function () {
      if (!button.disabled) button.style.backgroundColor = "#2196F3";
    });

    button.addEventListener("click", () => downloadPlaylist(button));

    const listcountElement = document.querySelector(".listcount.col");
    if (listcountElement) {
      listcountElement.appendChild(button);
    } else {
      document.body.appendChild(button);
    }
    return button;
  }

  function downloadPlaylist(button) {
    const playItems = extractPlayItems();

    if (playItems.length === 0) {
      showTempState(button, "没有符合条件的资源", "#ff9800");
      return;
    }

    const entries = playItems.map((item) => ({ title: item.title, link: item.url }));
    try {
      savePlaylist(entries);
      debug(`已导出 ${entries.length} 条到 m3u8`);
      showTempState(button, `已下载 ${entries.length} 条`, "#45a049");
    } catch (error) {
      console.error("导出播放列表失败:", error);
      showTempState(button, "导出失败", "#dc3545");
    }
  }

  function scrollToBottom() {
    // 滚动页面到底部
    window.scrollTo({
      top: document.body.scrollHeight,
      behavior: "smooth",
    });

    // 滚动播放列表区域到底部
    const listcountElement = document.querySelector(".listcount.col");
    if (listcountElement) {
      listcountElement.scrollTop = listcountElement.scrollHeight;
    }
  }

  function init() {
    setupFilterPanel();
    createDownloadButton();
    setTimeout(scrollToBottom, CONFIG.SCROLL_DELAY);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
