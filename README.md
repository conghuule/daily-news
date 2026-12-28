# Điểm Tin 50/50 (Tự động hóa bằng GitHub Actions)

## Hướng dẫn deploy nhanh:
1. Tạo repository mới trên GitHub và đẩy toàn bộ các file trong thư mục này lên nhánh `main`.
2. Vào **Settings → Secrets and variables → Actions → New repository secret**:
   - Name: `GEMINI_API_KEY`
   - Value: API key Gemini của bạn (tùy chọn; nếu không có vẫn chạy fallback bằng mô tả gốc của RSS).
3. Vào tab **Actions → Daily News Fetch → Run workflow** để chạy lấy báo lần đầu tiên ngay lập tức (những ngày sau sẽ tự chạy lúc 06:00 sáng giờ VN).
4. Vào **Settings → Pages → Build and deployment**:
   - Source: `Deploy from a branch`
   - Branch: `main` / `(root)`
   - Nhấn **Save** và mở link GitHub Pages trên iPhone.

## Nội dung
- **Việt Nam / Thế giới:** mỗi mục 50 tin mới nhất, lọc được theo chủ đề.
- **Công nghệ:** AI chấm điểm các bài công nghệ quốc tế trong 24h, giữ bài từ 6/10 điểm trở lên, điểm cao xếp trước.
- Nguồn báo, chủ đề, ngưỡng điểm và danh sách model Gemini chỉnh ở đầu file `scripts/fetch.mjs`.
- Tiêu đề tin quốc tế được dịch sang tiếng Việt; ảnh lấy từ RSS hoặc trang bài viết.

## Giao diện
- `index.html` (khung trang), `assets/styles.css`, `assets/app.js`. Khi sửa CSS/JS, tăng số `?v=` trong `index.html` để trình duyệt tải bản mới.
- Vuốt một tin sang trái để đánh dấu đã đọc. Mặt trời ở đầu trang mọc dần theo số tin đã đọc.
- Chạy test: `npm test`
