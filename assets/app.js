"use strict";

const TABS = { vn: "Việt Nam", world: "Thế giới", tech: "Công nghệ" };
const ALL_TOPICS = "Tất cả";
const OTHER_TOPIC = "Khác";
const TOPIC_HUES = {
  "Chính trị - Quân sự": 4, "Kinh tế": 152, "Xã hội": 212, "Pháp luật": 265,
  "Khoa học - Công nghệ": 190, "Sức khỏe": 336, "Giáo dục": 228, "Thể thao": 22,
  "Giải trí": 304, "Đời sống": 172, "AI": 265, "Thiết bị": 212,
  "Phần mềm - Internet": 190, "Bảo mật": 4, "Doanh nghiệp": 152, "Khoa học": 304
};
const DEFAULT_HUE = 212;
const SWIPE_START_PX = 12;
const SWIPE_COMMIT_PX = 96;
const TOAST_MS = 4000;
const STALE_MS = 30 * 60 * 1000;
const SUN_SVG = '<svg viewBox="0 0 200 110" aria-hidden="true"><path d="M42 106a58 58 0 0 1 116 0z"/><path d="M100 30V10M152 52l14-14M48 52 34 38" stroke="var(--sun)" stroke-width="11" stroke-linecap="round"/></svg>';

const newsElement = document.getElementById("news");
const topicBar = document.getElementById("topic-bar");
const datePicker = document.getElementById("date-picker");
const toast = document.getElementById("toast");

const state = {
  tab: "vn",
  topic: ALL_TOPICS,
  date: "",
  dates: [],
  data: {},
  readIds: new Set(),
  openIds: new Set(),
  loadedAt: 0
};
let toastTimer;
let loadToken = 0;

/* ---------- Tiện ích ---------- */

function escapeHtml(text) {
  const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(text ?? "").replace(/[&<>"']/g, char => entities[char]);
}

/** Chỉ chấp nhận link http(s) để dữ liệu RSS không chèn được "javascript:". */
function toSafeUrl(url) {
  return /^https?:\/\//i.test(url || "") ? url : "";
}

/** Ngày hiện tại theo giờ Việt Nam, dạng YYYY-MM-DD. */
function getTodayInVietnam() {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function formatDateTitle(date) {
  const parsed = new Date(`${date}T00:00:00Z`);
  const weekday = parsed.toLocaleDateString("vi-VN", { weekday: "long", timeZone: "UTC" });
  return `${weekday}, ${parsed.getUTCDate()}/${parsed.getUTCMonth() + 1}`;
}

/* ---------- Dữ liệu ---------- */

function getStorageKey(date) {
  return `news_read_${date}`;
}

function loadReadIds(date) {
  try {
    return new Set(JSON.parse(localStorage.getItem(getStorageKey(date)) || "[]"));
  } catch {
    return new Set();
  }
}

function saveReadIds() {
  try {
    localStorage.setItem(getStorageKey(state.date), JSON.stringify([...state.readIds]));
  } catch {
    // Chế độ riêng tư có thể chặn lưu trữ; vẫn đọc tin bình thường trong phiên này
  }
}

function listArticles(tab) {
  return state.data[tab] || [];
}

function countUnread(tab) {
  return listArticles(tab).filter(article => !state.readIds.has(article.id)).length;
}

/** Bài chưa đọc lên trước; giữ nguyên thứ tự trong mỗi nhóm. */
function sortUnreadFirst(articles) {
  return [...articles].sort((a, b) => state.readIds.has(a.id) - state.readIds.has(b.id));
}

/**
 * Tải JSON, luôn hỏi lại máy chủ để không dính bản cũ trong cache.
 * @returns {Promise<any | null>} null khi không có file (404).
 * @throws {Error} Khi mất mạng hoặc máy chủ lỗi.
 */
async function fetchJson(path) {
  const res = await fetch(path, { cache: "no-cache" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/* ---------- Hiển thị ---------- */

function buildPicture(article, isLead) {
  const src = toSafeUrl(article.image);
  const image = src
    ? `<img src="${escapeHtml(src)}" alt="" referrerpolicy="no-referrer" decoding="async" ${isLead ? 'fetchpriority="high"' : 'loading="lazy"'} />`
    : "";
  return `<span class="picture"><span>${escapeHtml(article.source)}</span>${image}</span>`;
}

function buildArticle(article, isLead) {
  const isRead = state.readIds.has(article.id);
  const isOpen = isLead || state.openIds.has(article.id);
  const hasTopic = article.topic && article.topic !== OTHER_TOPIC;
  const url = toSafeUrl(article.url);
  const classes = ["article", isLead && "lead", isRead && "is-read"].filter(Boolean).join(" ");
  const text = `
    <span class="meta">
      ${hasTopic ? `<span class="topic">${escapeHtml(article.topic)}</span>` : ""}
      ${article.score ? `<span class="score" aria-label="Điểm ${escapeHtml(article.score)} trên 10">★ ${escapeHtml(article.score)}</span>` : ""}
      ${isLead ? `<span>${escapeHtml(article.source)}</span><span>${escapeHtml(article.time)}</span>` : ""}
    </span>
    <span class="title">${escapeHtml(article.titleVi || article.title)}</span>
    ${isLead ? "" : `<span class="meta"><span>${escapeHtml(article.source)}</span><span>${escapeHtml(article.time)}</span>${isRead ? "<span>Đã đọc</span>" : ""}</span>`}`;

  return `
    <article class="${classes}" data-id="${escapeHtml(article.id)}" style="--hue:${TOPIC_HUES[article.topic] ?? DEFAULT_HUE}">
      <div class="swipe-hint" aria-hidden="true">${isRead ? "Chưa đọc" : "Đã đọc"}</div>
      <div class="article-body">
        <button class="open-button" type="button" data-action="${isLead ? "read-lead" : "toggle"}" ${isLead ? "" : `aria-expanded="${isOpen}"`}>
          ${isLead ? `${buildPicture(article, true)}<span class="lead-text">${text}</span>` : `<span>${text}</span>${buildPicture(article, false)}`}
        </button>
        <div class="details" ${isOpen ? "" : "hidden"}>
          <ul>${(article.summary || []).map(point => `<li>${escapeHtml(point)}</li>`).join("")}</ul>
          ${article.titleVi ? `<p class="original-title" lang="en">${escapeHtml(article.title)}</p>` : ""}
          <div class="actions">
            ${url ? `<a class="button" data-action="visit" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Đọc bài gốc</a>` : ""}
            <button class="button secondary" type="button" data-action="toggle-read">${isRead ? "Đánh dấu chưa đọc" : "Đánh dấu đã đọc"}</button>
          </div>
        </div>
      </div>
    </article>`;
}

function buildState(title, message, action = "", label = "") {
  return `<div class="state">${SUN_SVG}<h2>${escapeHtml(title)}</h2><p>${escapeHtml(message)}</p>
    ${action ? `<button class="button" type="button" data-action="${action}">${escapeHtml(label)}</button>` : ""}</div>`;
}

function renderSkeleton() {
  topicBar.innerHTML = "";
  newsElement.setAttribute("aria-busy", "true");
  newsElement.innerHTML = '<div class="skeleton large"><i></i></div>' +
    '<div class="skeleton"><div><i style="width:40%"></i><i></i><i style="width:75%"></i></div><i></i></div>'.repeat(5);
}

function renderHeader() {
  const total = Object.keys(TABS).reduce((sum, tab) => sum + listArticles(tab).length, 0);
  const unread = Object.keys(TABS).reduce((sum, tab) => sum + countUnread(tab), 0);
  const read = total - unread;
  document.getElementById("date-title").textContent = formatDateTitle(state.date);
  document.getElementById("sun").style.setProperty("--progress", total ? read / total : 0);
  document.getElementById("progress-text").textContent =
    !total ? "Chưa có bản tin"
      : !unread ? `Bạn đã đọc hết ${total} tin`
        : read ? `Đã đọc ${read} trên ${total} tin`
          : `${total} tin đang chờ bạn`;

  for (const button of document.querySelectorAll("[data-tab]")) {
    if (button.dataset.tab === state.tab) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
    document.querySelector(`[data-count="${button.dataset.tab}"]`).textContent = countUnread(button.dataset.tab) || "";
  }

  // state.dates xếp mới nhất trước
  document.getElementById("prev-date").disabled = !findAdjacentDate(-1);
  document.getElementById("next-date").disabled = !findAdjacentDate(1);
}

function renderTopicBar() {
  const articles = listArticles(state.tab);
  const countByTopic = new Map();
  for (const { topic } of articles) if (topic) countByTopic.set(topic, (countByTopic.get(topic) || 0) + 1);
  if (countByTopic.size < 2) {
    topicBar.innerHTML = "";
    return;
  }
  const topics = [[ALL_TOPICS, articles.length], ...[...countByTopic].sort((a, b) => b[1] - a[1])];
  topicBar.innerHTML = topics.map(([topic, count]) =>
    `<button type="button" data-topic="${escapeHtml(topic)}" aria-pressed="${topic === state.topic}">${escapeHtml(topic)} <small>${count}</small></button>`
  ).join("");
}

function renderNews() {
  newsElement.removeAttribute("aria-busy");
  const inTopic = listArticles(state.tab).filter(({ topic }) => state.topic === ALL_TOPICS || topic === state.topic);
  if (!inTopic.length) {
    newsElement.innerHTML = buildState("Chưa có bài", `Mục ${TABS[state.tab]} chưa có tin cho ngày này.`);
    return;
  }

  const articles = sortUnreadFirst(inTopic);
  const isAllRead = state.readIds.has(articles[0].id);
  if (isAllRead) {
    newsElement.innerHTML = buildFinished() + articles.map(article => buildArticle(article, false)).join("");
    return;
  }
  // Tin nổi bật: bài chưa đọc đầu tiên có ảnh (mục Công nghệ đã xếp theo điểm)
  const lead = articles.find(({ id, image }) => image && !state.readIds.has(id)) || articles[0];
  newsElement.innerHTML = buildArticle(lead, true) +
    articles.filter(article => article !== lead).map(article => buildArticle(article, false)).join("");
}

function buildFinished() {
  const nextTab = Object.keys(TABS).find(tab => tab !== state.tab && countUnread(tab));
  const scope = state.topic === ALL_TOPICS ? TABS[state.tab] : state.topic;
  if (state.topic !== ALL_TOPICS && countUnread(state.tab)) {
    return buildState(`Hết tin ${scope}`, `Còn ${countUnread(state.tab)} tin khác trong mục ${TABS[state.tab]}.`, "all-topics", "Xem tất cả chủ đề");
  }
  return nextTab
    ? buildState(`Bạn đã đọc hết mục ${TABS[state.tab]}`, `Còn ${countUnread(nextTab)} tin ở mục ${TABS[nextTab]}.`, `tab-${nextTab}`, `Đọc mục ${TABS[nextTab]}`)
    : buildState("Bạn đã đọc hết", "Bản tin mới có vào khoảng 6 giờ mỗi sáng.");
}

function render() {
  renderHeader();
  renderTopicBar();
  renderNews();
}

/* ---------- Thao tác ---------- */

function findAdjacentDate(direction) {
  return direction < 0
    ? state.dates.find(date => date < state.date)
    : state.dates.findLast(date => date > state.date);
}

/** Vẽ lại đúng một bài để không làm nhảy vị trí cuộn; danh sách chỉ xếp lại khi đổi mục. */
function updateArticle(id) {
  const element = newsElement.querySelector(`[data-id="${CSS.escape(id)}"]`);
  const article = listArticles(state.tab).find(item => item.id === id);
  if (!element || !article) return;
  const focusedAction = element.contains(document.activeElement) ? document.activeElement.dataset.action : "";
  const template = document.createElement("template");
  template.innerHTML = buildArticle(article, element.classList.contains("lead")).trim();
  const next = template.content.firstElementChild;
  // Dùng lại khung ảnh cũ để ảnh không nháy
  next.querySelector(".picture").replaceWith(element.querySelector(".picture"));
  element.replaceWith(next);
  if (focusedAction) next.querySelector(`[data-action="${focusedAction}"]`)?.focus({ preventScroll: true });
}

function setRead(id, isRead) {
  if (isRead) state.readIds.add(id);
  else state.readIds.delete(id);
  saveReadIds();
  updateArticle(id);
  renderHeader();
  if (isRead && !countUnread(state.tab)) render();
}

function showUndoToast(id, wasRead) {
  toast.querySelector("span").textContent = wasRead ? "Đã chuyển thành chưa đọc" : "Đã đánh dấu đã đọc";
  toast.querySelector("button").onclick = () => {
    setRead(id, wasRead);
    toast.hidden = true;
  };
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.hidden = true), TOAST_MS);
}

function toggleArticle(id) {
  const willOpen = !state.openIds.has(id);
  if (willOpen) state.openIds.add(id);
  else state.openIds.delete(id);
  updateArticle(id);
}

function switchTab(tab) {
  state.tab = tab;
  switchTopic(ALL_TOPICS);
}

function switchTopic(topic) {
  state.topic = topic;
  toast.hidden = true;
  render();
  const listTop = (topicBar.innerHTML ? topicBar : newsElement).offsetTop;
  // Đang đọc giữa trang thì về đầu danh sách, đang ở đầu trang thì giữ nguyên
  if (window.scrollY > document.querySelector(".masthead").offsetHeight) {
    window.scrollTo(0, Math.min(listTop, document.querySelector(".masthead").offsetHeight));
  }
  topicBar.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "center" });
}

async function openDate(date) {
  const token = ++loadToken;
  Object.assign(state, { date, data: {}, topic: ALL_TOPICS, readIds: loadReadIds(date), openIds: new Set() });
  toast.hidden = true;
  datePicker.value = date;
  renderHeader();
  document.getElementById("progress-text").textContent = "Đang tải bản tin";
  renderSkeleton();
  try {
    const data = await fetchJson(`./data/${date}.json`);
    if (token !== loadToken) return; // người dùng đã chọn ngày khác
    state.loadedAt = Date.now();
    if (data) {
      state.data = data;
      render();
      return;
    }
    renderHeader();
    newsElement.removeAttribute("aria-busy");
    const hasNewest = state.dates[0] && state.dates[0] !== date;
    newsElement.innerHTML = buildState("Ngày này chưa có bản tin", "Bản tin mới có vào khoảng 6 giờ mỗi sáng.",
      hasNewest ? "newest" : "", "Xem bản tin mới nhất");
  } catch (err) {
    if (token !== loadToken) return;
    console.error("Không tải được bản tin", err);
    document.getElementById("progress-text").textContent = "Không tải được bản tin";
    newsElement.removeAttribute("aria-busy");
    newsElement.innerHTML = buildState("Không tải được bản tin", "Hãy kiểm tra kết nối mạng rồi thử lại.", "retry", "Thử lại");
  }
}

async function openNewest() {
  try {
    const dates = await fetchJson("./data/dates.json");
    if (Array.isArray(dates)) state.dates = [...dates].sort().reverse();
  } catch (err) {
    console.error("Không tải được danh sách ngày", err);
  }
  datePicker.min = state.dates.at(-1) || "";
  datePicker.max = state.dates[0] || "";
  await openDate(state.dates[0] || getTodayInVietnam());
}

/* ---------- Vuốt sang trái để đánh dấu đã đọc ---------- */

let swipe = null;
let suppressClick = false;

function startSwipe(event) {
  suppressClick = false;
  const element = event.target.closest(".article");
  if (!element || event.pointerType === "mouse") return;
  swipe = { element, x: event.clientX, y: event.clientY, distance: 0, isActive: false };
}

function moveSwipe(event) {
  if (!swipe) return;
  const deltaX = event.clientX - swipe.x;
  if (!swipe.isActive) {
    if (Math.abs(event.clientY - swipe.y) > SWIPE_START_PX) return void (swipe = null);
    if (deltaX > -SWIPE_START_PX) return;
    swipe.isActive = true;
    swipe.element.classList.add("is-swiping");
  }
  swipe.distance = Math.min(0, deltaX);
  swipe.element.querySelector(".article-body").style.transform = `translateX(${swipe.distance}px)`;
}

function endSwipe(event) {
  if (!swipe) return;
  const { element, distance, isActive } = swipe;
  swipe = null;
  if (!isActive) return;
  suppressClick = true;
  element.classList.remove("is-swiping");
  element.querySelector(".article-body").style.transform = "";
  if (event.type === "pointerup" && -distance >= SWIPE_COMMIT_PX) {
    const { id } = element.dataset;
    const wasRead = state.readIds.has(id);
    setRead(id, !wasRead);
    showUndoToast(id, wasRead);
  }
}

/* ---------- Gắn sự kiện ---------- */

newsElement.addEventListener("pointerdown", startSwipe);
newsElement.addEventListener("pointermove", moveSwipe);
newsElement.addEventListener("pointerup", endSwipe);
newsElement.addEventListener("pointercancel", endSwipe);

newsElement.addEventListener("click", event => {
  if (suppressClick) {
    suppressClick = false;
    event.preventDefault();
    return;
  }
  const action = event.target.closest("[data-action]")?.dataset.action;
  if (!action) return;
  const id = event.target.closest(".article")?.dataset.id;
  if (action === "toggle") toggleArticle(id);
  else if (action === "toggle-read") setRead(id, !state.readIds.has(id));
  else if (action === "visit") setRead(id, true);
  else if (action === "read-lead") {
    const { url } = listArticles(state.tab).find(article => article.id === id);
    if (toSafeUrl(url)) window.open(url, "_blank", "noopener");
    setRead(id, true);
  }
  else if (action === "retry") state.dates.length ? openDate(state.date) : openNewest();
  else if (action === "newest") openDate(state.dates[0]);
  else if (action === "all-topics") switchTopic(ALL_TOPICS);
  else if (action.startsWith("tab-")) switchTab(action.slice("tab-".length));
});

// Ảnh lỗi thì gỡ đi để lộ nền màu theo chủ đề (sự kiện error không nổi bọt nên bắt ở pha capture)
newsElement.addEventListener("error", event => {
  if (event.target.tagName === "IMG") event.target.remove();
}, true);

topicBar.addEventListener("click", event => {
  const topic = event.target.closest("[data-topic]")?.dataset.topic;
  if (topic) switchTopic(topic);
});
for (const button of document.querySelectorAll("[data-tab]")) {
  button.addEventListener("click", () => switchTab(button.dataset.tab));
}
document.getElementById("prev-date").addEventListener("click", () => openDate(findAdjacentDate(-1)));
document.getElementById("next-date").addEventListener("click", () => openDate(findAdjacentDate(1)));
datePicker.addEventListener("change", () => {
  if (datePicker.value) openDate(datePicker.value);
});

// App ở màn hình chính iPhone được giữ trong nền rất lâu, mở lại thì tìm bản tin mới
document.addEventListener("visibilitychange", async () => {
  if (document.hidden || Date.now() - state.loadedAt < STALE_MS || state.date !== state.dates[0]) return;
  state.loadedAt = Date.now();
  const dates = await fetchJson("./data/dates.json").catch(() => null);
  if (dates?.length && [...dates].sort().at(-1) !== state.date) openNewest();
});

openNewest();
