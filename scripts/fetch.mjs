import fs from "fs";
import path from "path";
import crypto from "crypto";
import Parser from "rss-parser";
import { fetchPreviewImage, findEntryImage } from "./article-image.mjs";
import { parsePublishTime } from "./publish-date.mjs";
import { pickBalanced } from "./source-balance.mjs";

const REQUEST_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
};

const parser = new Parser({
  timeout: 10000,
  headers: REQUEST_HEADERS,
  customFields: {
    item: [
      ["media:content", "mediaContent", { keepArray: true }],
      ["media:thumbnail", "mediaThumbnail", { keepArray: true }],
      ["description", "rawDescription"],
      ["content:encoded", "encodedContent"]
    ]
  }
});

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const TARGET_COUNT = 50;
const VN_MAX_PER_SOURCE = 20;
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
function listSchema(properties) {
  return {
    type: "ARRAY",
    items: { type: "OBJECT", properties, required: Object.keys(properties) }
  };
}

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
  { source: "BBC News", url: "https://feeds.bbci.co.uk/news/business/rss.xml" },
  { source: "BBC News", url: "https://feeds.bbci.co.uk/news/health/rss.xml" },
  { source: "BBC News", url: "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml" },
  { source: "The Guardian", url: "https://www.theguardian.com/world/rss" },
  { source: "Al Jazeera", url: "https://www.aljazeera.com/xml/rss/all.xml" },
  { source: "NY Times", url: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml" },
  { source: "NPR", url: "https://feeds.npr.org/1004/rss.xml" },
  { source: "Sky News", url: "https://feeds.skynews.com/feeds/rss/world.xml" },
  { source: "DW", url: "https://rss.dw.com/rdf/rss-en-world" }
];

// Nguồn riêng cho mục Công nghệ thế giới
const TECH_FEEDS = [
  { source: "TechCrunch", url: "https://techcrunch.com/feed/" },
  { source: "The Verge", url: "https://www.theverge.com/rss/index.xml" },
  { source: "Ars Technica", url: "https://feeds.arstechnica.com/arstechnica/index" },
  { source: "Wired", url: "https://www.wired.com/feed/rss" },
  { source: "MIT Tech Review", url: "https://www.technologyreview.com/feed/" },
  { source: "IEEE Spectrum", url: "https://spectrum.ieee.org/feeds/feed.rss" },
  { source: "BBC News", url: "https://feeds.bbci.co.uk/news/technology/rss.xml" },
  { source: "NY Times", url: "https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml" },
  { source: "CNBC", url: "https://www.cnbc.com/id/19854910/device/rss/rss.html" },
  { source: "9to5Mac", url: "https://9to5mac.com/feed/" }
];

const NEWS_TOPICS = [
  "Chính trị - Quân sự", "Kinh tế", "Xã hội", "Pháp luật", "Khoa học - Công nghệ",
  "Sức khỏe", "Giáo dục", "Thể thao", "Giải trí", "Đời sống"
];
const TECH_TOPICS = ["AI", "Thiết bị", "Phần mềm - Internet", "Bảo mật", "Doanh nghiệp", "Khoa học"];
const TOPICS = { vn: NEWS_TOPICS, world: NEWS_TOPICS, tech: TECH_TOPICS };
const OTHER_TOPIC = "Khác";

const TECH_WINDOW_MS = 24 * 60 * 60 * 1000;
const TECH_MIN_CANDIDATES = 15; // ngày ít tin thì lấy thêm bài cũ hơn 24h cho đủ
const TECH_MAX_CANDIDATES = 100;
const TECH_MIN_SCORE = 6; // bài từ điểm này trở lên được coi là hay
const TECH_FALLBACK_COUNT = 20; // số bài mới nhất hiển thị khi AI không chấm được

function stripHtml(text = "") {
  return text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function getTodayStr() {
  // Lấy ngày theo múi giờ Việt Nam (UTC+7)
  const now = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return now.toISOString().slice(0, 10);
}

async function fetchRegion(feeds, region) {
  const results = await Promise.all(
    feeds.map(feed =>
      parser.parseURL(feed.url).catch(err => {
        console.warn(`Bỏ qua nguồn lỗi ${feed.url}:`, err.message);
        return { items: [] };
      })
    )
  );

  const seenUrls = new Set();
  const items = [];
  results.forEach((data, i) => {
    for (const entry of data.items || []) {
      const url = (entry.link || "").trim();
      if (!url || seenUrls.has(url)) continue;
      seenUrls.add(url);

      const pubDate = new Date(parsePublishTime(entry.pubDate || entry.isoDate, Date.now()));
      items.push({
        id: `${region}-${crypto.createHash("sha1").update(url).digest("hex").slice(0, 12)}`,
        region,
        source: feeds[i].source,
        title: stripHtml(entry.title),
        rawDesc: stripHtml(entry.contentSnippet || entry.content || ""),
        url,
        image: findEntryImage(entry),
        pubTime: pubDate.getTime(),
        time: pubDate.toLocaleTimeString("vi-VN", {
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "Asia/Ho_Chi_Minh"
        })
      });
    }
  });

  // Mới nhất lên đầu
  return items.sort((a, b) => b.pubTime - a.pubTime);
}

async function callModel(model, prompt, schema, isValid, count) {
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
          responseSchema: schema,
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
  const done = new Set(parsed.filter(isValid).map(p => p.idx));
  if (done.size < count) {
    // Lỗi riêng của lô này, model vẫn dùng được cho lô sau
    throw Object.assign(new Error(`chỉ có ${done.size}/${count} kết quả hợp lệ`), { badOutput: true });
  }
  return parsed;
}

// Khi mọi model đều lỗi: chờ rồi thử lại các model nhẹ, vốn ít quá tải nhất
const RETRY_MODELS = GEMINI_MODELS.slice(-2);
const RETRY_DELAYS_MS = [15000, 30000];

// Model hết quota, quá tải hoặc quá hạn sẽ bị bỏ qua trong phần còn lại của lượt chạy
const skippedModels = new Set();

// Thử lần lượt từ model cao nhất, lỗi thì chuyển xuống model thấp hơn
async function callGemini(label, prompt, schema, isValid, count) {
  const last = GEMINI_MODELS.at(-1);
  const attempts = [
    ...GEMINI_MODELS.map(model => ({ model, delayMs: 0 })),
    ...RETRY_DELAYS_MS.flatMap(delayMs => RETRY_MODELS.map((model, i) => ({ model, delayMs: i ? 0 : delayMs, isRetry: true })))
  ];
  for (const { model, delayMs, isRetry } of attempts) {
    if (!isRetry && skippedModels.has(model.id)) continue;
    if (delayMs) await new Promise(r => setTimeout(r, delayMs));
    try {
      const parsed = await callModel(model, prompt, schema, isValid, count);
      console.log(`${label} ${count} bài bằng ${model.id}`);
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

function toArticle(a, ai) {
  const desc = a.rawDesc.length > 180 ? `${a.rawDesc.slice(0, 180)}...` : a.rawDesc;
  return {
    id: a.id,
    region: a.region,
    source: a.source,
    time: a.time,
    title: a.title,
    ...(ai?.titleVi ? { titleVi: ai.titleVi } : {}),
    topic: ai?.topic || OTHER_TOPIC,
    ...(a.score ? { score: a.score } : {}),
    summary: ai?.bullets || [desc || "Xem chi tiết tại bài gốc."],
    url: a.url,
    image: a.image
  };
}

// Tóm tắt và gắn chủ đề theo lô (batch) 10 bài/lần để tránh rate limit
async function summarizeBatch(articles) {
  if (!GEMINI_API_KEY) return articles.map(a => toArticle(a));

  const { region } = articles[0];
  const topics = TOPICS[region];
  const needsTranslation = region !== "vn";
  const payload = articles.map((a, idx) => ({ idx, title: a.title, desc: a.rawDesc.slice(0, 300) }));
  const prompt = `Với mỗi bài báo sau:
- bullets: tóm tắt thành đúng 2 ý chính cực ngắn gọn bằng tiếng Việt, chỉ dùng thông tin có trong dữ liệu, giữ số liệu quan trọng nếu có.
- topic: chọn đúng 1 chủ đề phù hợp nhất trong danh sách: ${topics.join(", ")}.${needsTranslation ? `
- titleVi: dịch tiêu đề sang tiếng Việt tự nhiên như báo Việt Nam, giữ nguyên tên riêng, không thêm thông tin.` : ""}
Trả về đủ ${articles.length} bài, giữ nguyên idx.
Dữ liệu: ${JSON.stringify(payload)}`;
  const schema = listSchema({
    idx: { type: "INTEGER" },
    topic: { type: "STRING", enum: topics },
    ...(needsTranslation ? { titleVi: { type: "STRING" } } : {}),
    bullets: { type: "ARRAY", items: { type: "STRING" } }
  });

  try {
    const parsed = await callGemini(
      "Tóm tắt", prompt, schema,
      p => p.bullets?.length && topics.includes(p.topic) && (!needsTranslation || p.titleVi),
      articles.length
    );
    return articles.map((a, idx) => toArticle(a, parsed.find(p => p.idx === idx)));
  } catch (err) {
    console.warn("Lỗi gọi AI, dùng fallback:", err.message);
    return articles.map(a => toArticle(a));
  }
}

// Chấm điểm toàn bộ bài công nghệ trong 24h và giữ lại các bài hay, điểm cao xếp trước
async function pickBestTech(items) {
  const recent = items.filter(a => Date.now() - a.pubTime <= TECH_WINDOW_MS);
  const candidates = (recent.length >= TECH_MIN_CANDIDATES ? recent : items.slice(0, TECH_MIN_CANDIDATES))
    .slice(0, TECH_MAX_CANDIDATES);
  const newest = candidates.slice(0, TECH_FALLBACK_COUNT);
  if (!GEMINI_API_KEY || !candidates.length) return newest;

  const payload = candidates.map((a, idx) => ({
    idx, source: a.source, title: a.title, desc: a.rawDesc.slice(0, 200)
  }));
  const prompt = `Bạn là biên tập viên công nghệ. Chấm điểm score từ 1 đến 10 cho từng bài theo mức độ quan trọng, mới mẻ và đáng đọc với người quan tâm công nghệ.
- 8-10: tin lớn, ảnh hưởng rộng hoặc phân tích sâu. 6-7: đáng đọc. 1-5: bình thường.
- Khuyến mãi, mã giảm giá, gợi ý mua sắm, đánh giá sản phẩm nhỏ lẻ hoặc bài không liên quan công nghệ: tối đa 3.
- Nhiều bài về cùng một sự kiện: chỉ chấm cao bài tốt nhất, các bài còn lại cho 1.
Trả về đủ ${candidates.length} bài, giữ nguyên idx.
Dữ liệu: ${JSON.stringify(payload)}`;
  const schema = listSchema({ idx: { type: "INTEGER" }, score: { type: "INTEGER" } });

  try {
    const scores = await callGemini(
      "Chấm điểm", prompt, schema,
      p => p.score >= 1 && p.score <= 10 && candidates[p.idx],
      candidates.length
    );
    const best = candidates
      .map((a, idx) => ({ ...a, score: scores.find(p => p.idx === idx).score }))
      .filter(a => a.score >= TECH_MIN_SCORE)
      .sort((a, b) => b.score - a.score || b.pubTime - a.pubTime);
    return best.length ? best : newest;
  } catch (err) {
    console.warn("Không chấm được bài công nghệ, lấy bài mới nhất:", err.message);
    return newest;
  }
}

// RSS của vài báo không có ảnh, lấy ảnh đại diện từ trang bài viết
async function addMissingImages(list) {
  return Promise.all(
    list.map(async a => (a.image ? a : { ...a, image: await fetchPreviewImage(a.url, REQUEST_HEADERS) }))
  );
}

async function processAll(articles) {
  const list = await addMissingImages(articles);
  const result = [];
  const batchSize = 10;
  for (let i = 0; i < list.length; i += batchSize) {
    result.push(...(await summarizeBatch(list.slice(i, i + batchSize))));
    await new Promise(r => setTimeout(r, 1000));
  }
  return result;
}

async function main() {
  const dateStr = getTodayStr();
  const dataDir = path.join(process.cwd(), "data");
  fs.mkdirSync(dataDir, { recursive: true });

  console.log(`Đang lấy báo cho ngày ${dateStr}...`);
  const [vnAll, worldAll, techAll] = await Promise.all([
    fetchRegion(VN_FEEDS, "vn"),
    fetchRegion(WORLD_FEEDS, "world"),
    fetchRegion(TECH_FEEDS, "tech")
  ]);
  const vnRaw = pickBalanced(vnAll, TARGET_COUNT, VN_MAX_PER_SOURCE);
  const worldRaw = worldAll.slice(0, TARGET_COUNT);

  console.log(`Đã lấy: ${vnRaw.length} VN, ${worldRaw.length} Thế giới, ${techAll.length} Công nghệ. Đang tóm tắt...`);
  const [vn, world, tech] = await Promise.all([
    processAll(vnRaw),
    processAll(worldRaw),
    pickBestTech(techAll).then(processAll)
  ]);
  console.log(`Chọn được ${tech.length} bài công nghệ hay`);

  fs.writeFileSync(
    path.join(dataDir, `${dateStr}.json`),
    JSON.stringify({ date: dateStr, vn, world, tech }, null, 2),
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
