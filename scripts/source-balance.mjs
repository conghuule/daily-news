/**
 * Chọn các bài mới nhất nhưng không để một báo chiếm quá nhiều chỗ.
 * @param {{ source: string, pubTime: number }[]} articles - Đã xếp mới nhất trước.
 * @param {number} count - Số bài cần lấy.
 * @param {number} maxPerSource - Số bài tối đa mỗi báo; chỉ vượt khi các báo khác không đủ bài.
 * @returns {object[]} Tối đa `count` bài, mới nhất trước.
 */
export function pickBalanced(articles, count, maxPerSource) {
  const countBySource = new Map();
  const picked = [];
  const overflow = [];
  for (const article of articles) {
    const sourceCount = countBySource.get(article.source) || 0;
    if (sourceCount < maxPerSource) {
      countBySource.set(article.source, sourceCount + 1);
      picked.push(article);
    } else {
      overflow.push(article);
    }
  }
  const selected = picked.slice(0, count);
  return [...selected, ...overflow.slice(0, count - selected.length)].sort((a, b) => b.pubTime - a.pubTime);
}
