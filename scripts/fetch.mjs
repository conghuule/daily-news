import fs from "fs";
import path from "path";
import Parser from "rss-parser";

const parser = new Parser({
  timeout: 10000,
  headers: {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
  }
});

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const TARGET_COUNT = 50;
const GEMINI_TIMEOUT_MS = 45000;
// Model miễn phí, xếp từ cao xuống thấp; thinking = mức suy nghĩ thấp nhất model hỗ trợ
const GEMINI_MODELS = [
  { id: "gemini-helium", thinking: "minimal" },
  { id: "gemini-4-hydrogen", thinking: "low" },
  { id: "gemini-3.8-flash", thinking: "low" },
  { id: "gemini-3.6-flash", thinking: "minimal" },
  { id: "gemini-3.5-flash-lite", thinking: "minimal" },
  { id: "gemini-3.1-flash-lite", thinking: "minimal" }
];
// Ép Gemini trả đúng cấu trúc, tránh JSON sai cú pháp
const SUMMARY_SCHEMA = {
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: {
      idx: { type: "INTEGER" },
      bullets: { type: "ARRAY", items: { type: "STRING" } }
    },
    required: ["idx", "bullets"]
  }
};

// Gộp nhiều chuyên mục RSS để đảm bảo đủ >= 50 bài mới trong 24h qua
const VN_FEEDS = [
  { source: "VnExpress", url: "https://vnexpress.net/rss/tin-moi-nhat.rss" },
  { source: "VnExpress", url: "https://vnexpress.net/rss/thoi-su.rss" },
  { source: "VnExpress", url: "https://vnexpress.net/rss/kinh-doanh.rss" },
  { source: "VnExpress", url: "https://vnexpress.net/rss/cong-nghe.rss" },
  { source: "Tuổi Trẻ", url: "https://tuoitre.vn/rss/tin-moi-nhat.rss" },
  { source: "Tuổi Trẻ", url: "https://tuoitre.vn/rss/thoi-su.rss" },
  { source: "Thanh Niên", url: "https://thanhnien.vn/rss/home.rss" }
];

const WORLD_FEEDS = [
  { source: "BBC News", url: "https://feeds.bbci.co.uk/news/world/rss.xml" },
  { source: "BBC News", url: "https://feeds.bbci.co.uk/news/technology/rss.xml" },
  { source: "The Guardian", url: "https://www.theguardian.com/world/rss" },
  { source: "Al Jazeera", url: "https://www.aljazeera.com/xml/rss/all.xml" },
  { source: "TechCrunch", url: "https://techcrunch.com/feed/" }
];

function stripHtml(text = "") {
  return text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function getTodayStr() {
  // Lấy ngày theo múi giờ Việt Nam (UTC+7)
  const now = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return now.toISOString().slice(0, 10);
}

async function fetchRegion(feeds, region) {
  const seenUrls = new Set();
  const items = [];

  for (const feed of feeds) {
    try {
      const data = await parser.parseURL(feed.url);
      for (const entry of data.items || []) {
        const url = (entry.link || "").trim();
        if (!url || seenUrls.has(url)) continue;
        seenUrls.add(url);

        const pubDate = entry.pubDate ? new Date(entry.pubDate) : new Date();
        items.push({
          id: `${region}-${Buffer.from(url).toString("base64url").slice(-12)}`,
          region,
          source: feed.source,
          title: stripHtml(entry.title),
          rawDesc: stripHtml(entry.contentSnippet || entry.content || ""),
          url,
          pubTime: pubDate.getTime(),
          time: pubDate.toLocaleTimeString("vi-VN", {
            hour: "2-digit",
            minute: "2-digit",
            timeZone: "Asia/Ho_Chi_Minh"
          }),
          summary: []
        });
      }
    } catch (err) {
      console.warn(`Bỏ qua nguồn lỗi ${feed.url}:`, err.message);
    }
  }

  // Sắp xếp mới nhất lên đầu và cắt đúng 50 bài
  items.sort((a, b) => b.pubTime - a.pubTime);
  return items.slice(0, TARGET_COUNT);
}

async function callModel(model, prompt, count) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model.id}:generateContent?key=${GEMINI_API_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: SUMMARY_SCHEMA,
          thinkingConfig: { thinkingLevel: model.thinking }
        }
      })
    }
  );
  const json = await res.json();
  if (!res.ok) throw new Error(`${res.status} ${json.error?.message}`);

  let parsed;
  try {
    parsed = JSON.parse(json.candidates?.[0]?.content?.parts?.[0]?.text || "[]");
  } catch {
    parsed = [];
  }
  const done = new Set(parsed.filter(p => p.bullets?.length).map(p => p.idx));
  if (done.size < count) {
    // Lỗi riêng của lô này, model vẫn dùng được cho lô sau
    throw Object.assign(new Error(`chỉ có ${done.size}/${count} tóm tắt hợp lệ`), { badOutput: true });
  }
  return parsed;
}

// Model hết quota, quá tải hoặc quá hạn sẽ bị bỏ qua trong phần còn lại của lượt chạy
const skippedModels = new Set();

// Thử lần lượt từ model cao nhất, lỗi thì chuyển xuống model thấp hơn
async function callGemini(prompt, count) {
  const last = GEMINI_MODELS.at(-1);
  for (const model of GEMINI_MODELS) {
    if (skippedModels.has(model.id)) continue;
    try {
      const parsed = await callModel(model, prompt, count);
      console.log(`Tóm tắt ${count} bài bằng ${model.id}`);
      return parsed;
    } catch (err) {
      // Key sai thì model nào cũng lỗi, dừng luôn
      if (err.message.includes("API key not valid")) throw err;
      console.warn(`${model.id} lỗi: ${err.message.split("\n")[0]}`);
      if (!err.badOutput && model !== last) skippedModels.add(model.id);
    }
  }
  throw new Error("Tất cả model Gemini đều lỗi");
}

// Tóm tắt theo lô (batch) 10 bài/lần để tránh rate limit
async function summarizeBatch(articles) {
  if (!GEMINI_API_KEY) {
    return articles.map(a => ({
      id: a.id,
      region: a.region,
      source: a.source,
      time: a.time,
      title: a.title,
      summary: a.rawDesc
        ? [a.rawDesc.slice(0, 180) + (a.rawDesc.length > 180 ? "..." : "")]
        : ["Xem chi tiết tại bài gốc."],
      url: a.url
    }));
  }

  const promptPayload = articles.map((a, idx) => ({
    idx,
    title: a.title,
    desc: a.rawDesc.slice(0, 300)
  }));

  const prompt = `Tóm tắt mỗi bài báo sau thành đúng 2 ý chính cực ngắn gọn bằng tiếng Việt (giữ số liệu quan trọng nếu có).
Trả về JSON array dạng: [{"idx": 0, "bullets": ["ý 1", "ý 2"]}, ...]. Không thêm markdown.
Dữ liệu: ${JSON.stringify(promptPayload)}`;

  try {
    const parsed = await callGemini(prompt, articles.length);

    return articles.map((a, idx) => {
      const found = parsed.find(p => p.idx === idx);
      return {
        id: a.id,
        region: a.region,
        source: a.source,
        time: a.time,
        title: a.title,
        summary: found?.bullets?.length ? found.bullets : [a.rawDesc.slice(0, 160)],
        url: a.url
      };
    });
  } catch (err) {
    console.warn("Lỗi gọi AI, dùng fallback:", err.message);
    return articles.map(a => ({
      id: a.id,
      region: a.region,
      source: a.source,
      time: a.time,
      title: a.title,
      summary: [a.rawDesc.slice(0, 160) || "Xem chi tiết tại bài gốc."],
      url: a.url
    }));
  }
}

async function processAll(list) {
  const result = [];
  const batchSize = 10;
  for (let i = 0; i < list.length; i += batchSize) {
    const chunk = list.slice(i, i + batchSize);
    const summarized = await summarizeBatch(chunk);
    result.push(...summarized);
    await new Promise(r => setTimeout(r, 1000));
  }
  return result;
}

async function main() {
  const dateStr = getTodayStr();
  const dataDir = path.join(process.cwd(), "data");
  fs.mkdirSync(dataDir, { recursive: true });

  console.log(`Đang lấy báo cho ngày ${dateStr}...`);
  const vnRaw = await fetchRegion(VN_FEEDS, "vn");
  const worldRaw = await fetchRegion(WORLD_FEEDS, "world");

  console.log(`Đã lấy: ${vnRaw.length} VN, ${worldRaw.length} Thế giới. Đang tóm tắt...`);
  const [vn, world] = await Promise.all([processAll(vnRaw), processAll(worldRaw)]);

  fs.writeFileSync(
    path.join(dataDir, `${dateStr}.json`),
    JSON.stringify({ date: dateStr, vn, world }, null, 2),
    "utf-8"
  );

  const datesFile = path.join(dataDir, "dates.json");
  let dates = [];
  if (fs.existsSync(datesFile)) {
    dates = JSON.parse(fs.readFileSync(datesFile, "utf-8"));
  }
  if (!dates.includes(dateStr)) {
    dates.unshift(dateStr);
    dates.sort((a, b) => b.localeCompare(a));
  }
  fs.writeFileSync(datesFile, JSON.stringify(dates, null, 2), "utf-8");

  console.log("Hoàn tất!");
}

// Thoát chủ động: kết nối RSS bị lỗi (vd. 403) có thể giữ tiến trình chạy mãi
main()
  .then(() => process.exit(0))
  .catch(err => {
    console.error(err);
    process.exit(1);
  });
