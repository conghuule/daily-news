const TIME_ZONE_SUFFIX = /(?:Z|[+-]\d{2}:?\d{2}|\b[A-Z]{2,4})$/;
const MERIDIEM_SUFFIX = /\b(?:AM|PM)$/i;

/**
 * Đọc ngày đăng trong RSS thành mốc thời gian.
 * Tuổi Trẻ ghi giờ Việt Nam mà không kèm múi giờ ("12/28/2026 2:45:00 PM"),
 * nên chuỗi thiếu múi giờ được hiểu là UTC+7 thay vì giờ của máy đang chạy.
 * @param {string | undefined} rawDate
 * @param {number} nowMs - Thời điểm hiện tại (ms), dùng khi ngày thiếu, sai hoặc nằm ở tương lai.
 * @returns {number} Mốc thời gian tính bằng ms, không vượt quá nowMs.
 */
export function parsePublishTime(rawDate, nowMs) {
  const text = (rawDate || "").trim();
  if (Number.isNaN(Date.parse(text))) return nowMs;

  const hasTimeZone = TIME_ZONE_SUFFIX.test(text) && !MERIDIEM_SUFFIX.test(text);
  const timeMs = Date.parse(hasTimeZone ? text : `${text} +0700`);
  return Math.min(timeMs, nowMs);
}
