const PREVIEW_TIMEOUT_MS = 8000;

// Ảnh gốc của vài báo nặng tới hơn 1MB; đổi sang bản nhỏ (~720px) mà chính báo đó cung cấp
const SMALL_IMAGE_RULES = [
  [/(ichef\.bbci\.co\.uk\/ace\/standard\/)\d+\//, "$1640/"],
  [/(static01\.nyt\.com\/.+)-mediumSquareAt3X(?:-v\d+)?(\.\w+).*$/, "$1-articleLarge$2"],
  [/(e3\.365dm\.com\/\d+\/\d+\/)1920x1080\//, "$1768x432/"],
  [/(media\.wired\.com\/photos\/\w+\/master\/)pass\//, "$1w_720,c_limit/"],
  [/(cdn2\.tuoitre\.vn\/thumb_w\/)\d+\//, "$1640/"],
  [/(aljazeera\.com\/.+\?)resize=[^&]+/, "$1resize=770%2C513"],
  [/(image\.cnbcfm\.com\/.+)&w=1920&h=1080/, "$1&w=720&h=405"]
];
// CDN bỏ qua hoặc nhận tham số w để thu nhỏ ảnh
const WIDTH_PARAM_HOSTS = ["9to5mac.com", "platform.theverge.com", "techcrunch.com"];
// CDN chặn hiển thị ảnh từ trang khác
const BLOCKED_HOSTS = ["npr.brightspotcdn.com", "media.npr.org"];

function decodeEntities(text) {
  return text.replace(/&amp;|&#0?38;/g, "&");
}

/**
 * Chuẩn hóa URL ảnh và chọn bản nhỏ nếu báo có hỗ trợ.
 * @param {unknown} rawUrl - URL lấy từ RSS hoặc thẻ meta.
 * @returns {string | null} URL https, hoặc null nếu không dùng được.
 */
export function toSmallImageUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  let url;
  try {
    url = new URL(decodeEntities(rawUrl.trim()));
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || BLOCKED_HOSTS.includes(url.hostname)) return null;
  if (WIDTH_PARAM_HOSTS.includes(url.hostname)) {
    url.searchParams.delete("resize");
    url.searchParams.set("w", "720");
  }
  return SMALL_IMAGE_RULES.reduce((href, [pattern, small]) => href.replace(pattern, small), url.href);
}

/**
 * Tìm ảnh đại diện trong một mục RSS.
 * @param {object} entry - Mục do rss-parser trả về, có thêm mediaContent, mediaThumbnail, rawDescription, encodedContent.
 * @returns {string | null} URL ảnh, hoặc null nếu mục không có ảnh.
 */
export function findEntryImage(entry) {
  const mediaUrls = [...(entry.mediaContent || []), ...(entry.mediaThumbnail || [])]
    .map(node => node?.$)
    .filter(attrs => attrs?.url && !/^(video|audio)/.test(attrs.type || attrs.medium || ""))
    .map(attrs => attrs.url);
  const enclosure = /^(video|audio)/.test(entry.enclosure?.type || "") ? null : entry.enclosure?.url;
  const htmlUrls = [entry.rawDescription, entry.encodedContent, entry.content]
    .map(html => (typeof html === "string" ? html.match(/<img[^>]+src=["']([^"']+)/i)?.[1] : null));

  for (const candidate of [...mediaUrls, enclosure, ...htmlUrls]) {
    const url = toSmallImageUrl(candidate);
    if (url) return url;
  }
  return null;
}

/**
 * Đọc ảnh đại diện (og:image) trong HTML của trang bài viết.
 * @param {string} html
 * @returns {string | null}
 */
export function parsePreviewImage(html) {
  const tag = html.match(/<meta[^>]+(?:property|name)=["']og:image["'][^>]*>/i)?.[0];
  return toSmallImageUrl(tag?.match(/content=["']([^"']+)/i)?.[1]);
}

/**
 * Tải trang bài viết để lấy ảnh đại diện khi RSS không có ảnh.
 * @param {string} articleUrl
 * @param {Record<string, string>} headers
 * @returns {Promise<string | null>} null nếu trang lỗi hoặc không có ảnh; không ném lỗi vì ảnh là phần phụ.
 */
export async function fetchPreviewImage(articleUrl, headers) {
  try {
    const res = await fetch(articleUrl, { headers, signal: AbortSignal.timeout(PREVIEW_TIMEOUT_MS) });
    return res.ok ? parsePreviewImage(await res.text()) : null;
  } catch (err) {
    console.warn(`Không lấy được ảnh ${articleUrl}:`, err.message);
    return null;
  }
}
