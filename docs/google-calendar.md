# Kết nối Google Calendar với Personal Project Manager

App kéo lịch họp / sự kiện từ Google Calendar về mục **Sự kiện tạm thời**, theo từng tháng. App chỉ có quyền **đọc** lịch, không sửa hay xóa gì trên Google.

Để đăng nhập Google, bạn cần một **OAuth Client ID** của riêng mình. Đây là "giấy phép" để app được hỏi quyền đọc lịch của bạn. Làm một lần, mất khoảng 10 phút, miễn phí.

> Giao diện Google Cloud thỉnh thoảng đổi tên mục. Tên trong ngoặc là tên tiếng Anh để bạn dễ tìm.

---

## Bước 1: Tạo dự án trên Google Cloud

1. Mở <https://console.cloud.google.com/> và đăng nhập bằng tài khoản Google có lịch cần đồng bộ.
2. Lần đầu vào, Google có thể hỏi chấp nhận điều khoản: chọn quốc gia **Vietnam**, tick đồng ý rồi bấm **Agree and continue**.
3. Bấm ô chọn dự án ở thanh trên cùng (cạnh logo Google Cloud), chọn **Dự án mới (New project)**.
4. Đặt tên dự án, ví dụ `PPM Calendar`. Mục **Location** để mặc định (*No organization*), rồi bấm **Tạo (Create)**.
5. Chờ vài giây, bấm **Chọn dự án (Select project)** trong thông báo để chuyển sang dự án vừa tạo.

## Bước 2: Bật Google Calendar API

1. Mở menu ☰, chọn **API và dịch vụ (APIs & Services)**, rồi **Thư viện (Library)**.
2. Gõ `Google Calendar API` vào ô tìm kiếm và bấm vào kết quả **Google Calendar API**.
3. Bấm **Bật (Enable)**.

## Bước 3: Khai báo màn hình xin quyền (OAuth consent screen)

1. Mở menu ☰, chọn **API và dịch vụ**, rồi **Màn hình xin phép OAuth (OAuth consent screen)**. Ở giao diện mới, mục này tên là **Google Auth Platform**.
2. Bấm **Bắt đầu (Get started)** và điền:
   - **Tên ứng dụng (App name)**: `PPM` (tên này hiện trên trang đăng nhập Google).
   - **Email hỗ trợ (User support email)**: chọn email của bạn.
   - Bấm **Tiếp (Next)**.
3. **Đối tượng (Audience)**:
   - Tài khoản Gmail cá nhân: chọn **Bên ngoài (External)**.
   - Tài khoản Google Workspace của công ty: nên chọn **Nội bộ (Internal)** nếu có, khi đó bỏ qua Bước 4.
   - Bấm **Tiếp**.
4. **Thông tin liên hệ (Contact information)**: nhập email của bạn, bấm **Tiếp**.
5. Tick đồng ý chính sách dữ liệu người dùng, bấm **Tiếp tục (Continue)**, rồi **Tạo (Create)**.

## Bước 4: Cho phép tài khoản của bạn đăng nhập (chỉ khi chọn External)

1. Trong **Google Auth Platform**, mở **Đối tượng (Audience)**.
2. Ở mục **Người dùng thử nghiệm (Test users)**, bấm **Thêm người dùng (Add users)**. Nhập email Google có lịch cần đồng bộ, rồi **Lưu (Save)**.

**Quan trọng: tránh phải đăng nhập lại mỗi 7 ngày.** Khi ứng dụng ở trạng thái **Đang thử nghiệm (Testing)**, Google tự hủy quyền sau 7 ngày. Để kết nối dùng lâu dài:

- Cùng trang **Đối tượng**, bấm **Phát hành ứng dụng (Publish app)** rồi **Xác nhận (Confirm)**.
- Không cần gửi Google xác minh, vì chỉ mình bạn dùng.
- Khi đăng nhập ở Bước 6, Google sẽ cảnh báo *"Google chưa xác minh ứng dụng này"*. Đây là ứng dụng do chính bạn tạo, nên bấm **Nâng cao (Advanced)**, rồi **Đi tới PPM (không an toàn)**.

## Bước 5: Tạo Client ID loại "Ứng dụng máy tính" (Desktop app)

1. Trong **Google Auth Platform**, mở **Ứng dụng (Clients)** và bấm **Tạo ứng dụng (Create client)**. Ở giao diện cũ: **APIs & Services**, rồi **Thông tin xác thực (Credentials)**, rồi **Create credentials**, rồi **OAuth client ID**.
2. **Loại ứng dụng (Application type)**: chọn **Ứng dụng dành cho máy tính (Desktop app)**.
3. **Tên (Name)**: ví dụ `PPM Desktop`. Bấm **Tạo (Create)**.
4. Hộp thoại hiện **Client ID** (dạng `1234…-abcd….apps.googleusercontent.com`) và **Client secret** (dạng `GOCSPX-…`).
   - Bấm **Tải xuống JSON (Download JSON)** để giữ lại. Google chỉ cho xem lại Secret khi tạo mới.
   - Không chia sẻ hai mã này cho người khác.

## Bước 6: Kết nối trong app

1. Mở **Sự kiện tạm thời** và bấm nút **Google Calendar** ở góc phải trên.
2. Dán **Client ID** và **Client Secret**, rồi bấm **Lưu**.
3. Bấm **Đăng nhập Google**. Trình duyệt mặc định sẽ mở trang của Google:
   - Chọn tài khoản (đúng email đã thêm ở Bước 4).
   - Nếu gặp cảnh báo "chưa xác minh": bấm **Nâng cao**, rồi **Đi tới PPM (không an toàn)**.
   - Bấm **Tiếp tục / Cho phép**. Quyền được xin là *Xem lịch của bạn*.
4. Trình duyệt báo **"Đã kết nối Google Calendar"**. Đóng tab đó và quay lại app.

## Bước 7: Đồng bộ theo tháng

1. Trong hộp thoại Google Calendar, tick các **lịch** cần lấy. Mặc định là lịch chính, tức email của bạn.
2. Chọn **tháng** bằng ô tháng hoặc nút ‹ ›.
3. Bấm **Đồng bộ tháng này**.

Cách đồng bộ hoạt động:

- Sự kiện **bắt đầu** trong tháng đó được thêm vào Sự kiện tạm thời, có nhãn **G** và STT tự tăng.
- Đồng bộ lại cùng tháng thì app cập nhật **tên, ngày giờ, địa điểm, mô tả** theo Google. **Ghi chú, Hãng, file, thư mục và bảng import** bạn thêm trong app được giữ nguyên.
- Sự kiện đã **xóa trên Google**:
  - Nếu trong app chưa có ghi chú / file / Hãng / import nào, sự kiện được gỡ khỏi app.
  - Nếu đã có, sự kiện được giữ và gắn nhãn **"Đã xóa trên Google"**.
- Trên bảng Sự kiện tạm thời, nút **Tất cả / GG Calendar / Local** lọc theo nguồn.
- Tên và ngày của sự kiện Google không sửa được trong app (lần đồng bộ sau sẽ ghi đè). STT và Hãng sửa bình thường.
- App **không** đẩy thay đổi ngược lên Google.

---

## Gặp lỗi?

| Thông báo | Cách xử lý |
|---|---|
| `Lỗi 403: access_denied` trên trang Google | Email chưa có trong **Test users** (Bước 4), hoặc bạn đăng nhập nhầm tài khoản. |
| *Google Calendar API has not been used in project…* | Chưa bật API (Bước 2). Bật xong chờ 1–2 phút rồi đồng bộ lại. |
| *Client ID / Client Secret không đúng* | Dán lại đúng 2 mã của client loại **Desktop app**. Bấm **Đổi** trong hộp thoại để sửa. |
| *Phiên đăng nhập Google đã hết hạn* | Bấm **Đăng nhập Google** lại. Nếu cứ 7 ngày bị một lần, hãy **Publish app** (Bước 4). |
| *Hết thời gian chờ đăng nhập* | Phải hoàn tất trên trình duyệt trong 5 phút. Bấm Đăng nhập Google lại. |
| Restore backup / chuyển sang máy khác | Kết nối được mã hóa theo máy, nên cần **Đăng nhập Google** lại trên máy mới. |

## Bảo mật

- App chỉ xin quyền `calendar.readonly` (chỉ đọc lịch).
- Client Secret và mã đăng nhập (refresh token) được **mã hóa** trong thư mục dữ liệu của app, không ghi vào log, và chỉ gửi tới máy chủ Google.
- **Ngắt kết nối** trong app sẽ xóa mã trên máy và thu hồi quyền phía Google. Bạn cũng có thể thu hồi bất cứ lúc nào tại <https://myaccount.google.com/permissions>.
