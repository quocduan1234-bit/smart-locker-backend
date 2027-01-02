# 🔐 Smart Locker - Hệ Thống Tủ Khóa Thông Minh IoT Nhận Diện Khuôn Mặt

Dự án môn học **Internet of Things (IoT)** – Mô hình tủ khóa thông minh 1 ngăn (`Locker 01`) tích hợp nhận diện khuôn mặt cục bộ trên **ESP32-S3-CAM**, hiển thị trực quan qua màn hình **TFT / LCD**, truyền thông hai chiều qua **Adafruit IO Cloud** và quản lý từ xa thông qua **Node.js + SQLite + Web User/Admin**.

---

## 1. Kiến trúc tổng thể

```text
[Người dùng (QR / Web User)]     [Quản trị viên (Web Admin)]
             |                                |
             +---------------+----------------+
                             |
                             ▼ (REST API / HTTP)
                 [Backend Node.js (Express)] <---> [SQLite (locker.db)]
                             |
                             ▼ (HTTPS / REST API v2)
                    [Adafruit IO IoT Cloud]
                             |
                             ▼ (Wi-Fi / MQTT)
                    [ESP32-S3-CAM Firmware]
                             |
      +----------------------+----------------------+----------------------+
      |                      |                      |                      |
      ▼                      ▼                      ▼                      ▼
[Camera FPC]        [Màn hình TFT / LCD]    [Cảm biến MC-38]    [Relay 5V + Solenoid 12V]
```

- **Phần cứng & Firmware (`C/C++`):** Xử lý nhận diện khuôn mặt cục bộ (ESP-WHO/ESP-DL), điều khiển Relay mở chốt Solenoid, đọc cảm biến cửa MC-38, nút nhấn vật lý và hiển thị trạng thái/hướng dẫn trên màn hình **TFT** (và/hoặc LCD 1602 I2C).
- **Backend (`Node.js + Express`):** Cung cấp REST API cho giao diện Web, vận hành máy trạng thái 4 bước (FSM), kiểm tra điều kiện đăng ký/trả tủ an toàn, bảo vệ `AIO_KEY`, xác thực phiên Admin qua `HttpOnly Cookie` và chạy tác vụ đồng bộ ngầm (`syncWorker.js`) giữa Cloud và SQLite.
- **Database (`SQLite`):** Lưu trữ trạng thái tủ (`lockers`), thông tin phiên người dùng (`sessions`) và nhật ký lịch sử sự kiện (`event_logs`) đồng bộ theo giờ địa phương (`localtime`).
- **Frontend (`HTML/CSS/JS`):** Giao diện Web User tối ưu cho điện thoại (quét QR, đếm ngược 30s, trả tủ theo chủ phiên, cảnh báo quên đóng cửa), trang đăng nhập Admin riêng (`login.html`) và trang Web Admin giám sát thời gian thực, xem lịch sử, nhận cảnh báo quá hạn 24h và mở khóa khẩn cấp.

---

## 2. Cấu trúc thư mục Backend & Web

```text
smart-locker-backend/
├── public/                   # Mã nguồn Frontend hợp nhất (Single Page Application)
│   ├── css/
│   │   └── style.css         # Giao diện cho User, Login & Admin phân vùng theo #view-*
│   ├── js/
│   │   └── app.js            # Logic điều hướng SPA, đồng bộ 1s, đăng ký, trả tủ & quản trị
│   └── index.html            # Tệp HTML chứa 3 màn hình (#view-user, #view-login, #view-admin)
├── .env.example              # Tệp mẫu cấu hình biến môi trường (sao chép thành .env khi chạy)
├── .gitignore                # Danh sách tệp bỏ qua khi đẩy lên Git (.env, node_modules, locker.db)
├── adafruitService.js        # Module giao tiếp HTTPS/REST API v2 với Adafruit IO
├── database.js               # Khởi tạo cơ sở dữ liệu SQLite (locker.db)
├── package.json              # Khai báo thư viện phụ thuộc của Node.js
├── package-lock.json         # Khóa phiên bản chính xác các thư viện cài đặt
├── README.md                 # Tài liệu hướng dẫn dự án
├── server.js                 # Máy chủ Express chính, định tuyến SPA, xác thực Admin & REST API
└── syncWorker.js             # Tác vụ chạy ngầm đồng bộ dữ liệu Cloud <-> SQLite (chu kỳ 7s)
```

---

## 3. Cấu hình 6 Feed trên Adafruit IO

Hệ thống giao tiếp thông qua 6 feed ở chế độ **Private** trên Adafruit IO:

|  STT  | Tên Feed (Key)  | Chiều truyền     | Định dạng & Giá trị chuẩn                                                                                             |
| :---: | :-------------- | :--------------- | :-------------------------------------------------------------------------------------------------------------------- |
| **1** | `locker-status` | ESP32 <-> Cloud  | Chuỗi trạng thái FSM: `AVAILABLE`, `REGISTERING`, `OCCUPIED`, `RETURNING`                                             |
| **2** | `door-status`   | ESP32 -> Cloud   | Trạng thái cảm biến từ MC-38: `OPEN` (hoặc `OPENED`), `CLOSED`                                                        |
| **3** | `face-status`   | ESP32 -> Cloud   | Tiến trình quét khuôn mặt: `IDLE`, `SCANNING`, `SUCCESS`, `FAILED`, `TIMEOUT`                                         |
| **4** | `command`       | Backend -> ESP32 | JSON điều khiển: `{"command_id":"...","session_id":"...","action":"REGISTER","timestamp":...}`                        |
| **5** | `device-status` | ESP32 -> Cloud   | Tình trạng hoạt động thiết bị: `online`, `offline`                                                                    |
| **6** | `event-log`     | ESP32 -> Cloud   | JSON lưu vết sự kiện phần cứng: `{"event_id":"...","session_id":"...","actor":"ESP32","action":"...","result":"..."}` |

---

## 4. Danh sách chức năng hiện có (Web & Backend)

### 4.1. Giao diện Người dùng (Web User - `index.html` / `user.js`)

- **Theo dõi trạng thái thời gian thực:** Tự động cập nhật (polling mỗi 1 giây) trạng thái tủ (`AVAILABLE`, `REGISTERING`, `OCCUPIED`, `RETURNING`), trạng thái cửa (`OPEN`/`CLOSED`) và huy hiệu sẵn sàng/đang bận.
- **Đăng ký sử dụng tủ:** Nhập họ tên và số điện thoại (`POST /api/register`), kiểm tra dữ liệu đầu vào, lưu `session_id` vào `localStorage` để định danh chủ phiên và gửi lệnh `REGISTER` xuống tủ qua Adafruit IO.
- **Chặn đăng ký trùng & ẩn thông báo thừa:** Tự động khóa nút đăng ký khi tủ đang bận (`REGISTERING`, `OCCUPIED`, `RETURNING`); tự động ẩn khung thông báo mặc định _"Tủ đang sẵn sàng..."_ khi tủ đã có người thuê.
- **Đếm ngược & thông báo kết quả quét mặt (30s):** Hiển thị đồng hồ đếm ngược thời gian thực khi đang `REGISTERING`; phân biệt thông báo cho chủ phiên và người khác; hiển thị kết quả xanh khi thành công hoặc báo lỗi đỏ khi thất bại/hết giờ.
- **Xác nhận trả tủ an toàn (Luồng A):** Chỉ mở khóa nút _"Xác nhận đã lấy hết đồ"_ (`POST /api/return/confirm-empty`) khi tủ đang `OCCUPIED`, đúng thiết bị giữ `session_id` chủ phiên và cửa đang mở (`OPEN`/`OPENED`). Tự động xóa `current_session_id` trên trình duyệt khi tủ hoàn tất trả về `AVAILABLE`.
- **Cảnh báo quên đóng cửa (>30 giây):** Tự động hiển thị banner cảnh báo đỏ kèm số giây đang mở và đổi màu chữ trạng thái cửa sang đỏ; banner tự ẩn khi cửa đóng lại.

### 4.2. Giao diện Quản trị viên (Web Admin - `login.html`, `admin.html` / `admin.js`)

- **Đăng nhập & đăng xuất bảo mật:** Xác thực qua `ADMIN_SECRET_KEY` bằng `HttpOnly Cookie` (`/api/admin/login`, `/api/admin/logout`); chặn truy cập trái phép vào các API quản trị khi chưa đăng nhập.
- **Giám sát tổng quan theo thời gian thực:** Theo dõi trạng thái tủ (`locker-status`), cảm biến cửa (`door-status`), tình trạng kết nối thiết bị (`device-status`: `online`/`offline`) và thông tin người đang thuê tủ.
- **Cảnh báo quên đóng cửa (>30 giây):** Hiển thị banner cảnh báo đỏ kèm thời gian cửa mở quá hạn; tự ẩn khi cửa đóng lại.
- **Cảnh báo quá hạn 24 giờ không mở tủ:** Chỉ hiển thị banner màu vàng/cam dành riêng cho Admin khi tủ ở trạng thái `OCCUPIED` quá 24 giờ chưa mở cửa (tự ẩn khi người dùng mở cửa trở lại).
- **Mở khóa khẩn cấp:** Cho phép Admin gửi lệnh `ADMIN_UNLOCK` xuống tủ (`POST /api/admin/unlock`) khi cần hỗ trợ; hệ thống vẫn giữ nguyên trạng thái `OCCUPIED` và quyền sử dụng của người thuê.
- **Xem nhật ký sự kiện:** Hiển thị 50 bản ghi gần nhất từ bảng `event_logs` (`GET /api/admin/logs`) theo múi giờ Việt Nam (`localtime`), gồm cả sự kiện từ Web/Backend lẫn sự kiện đồng bộ từ phần cứng ESP32.
- **Thu hồi tủ có kiểm soát:** Cho phép Admin thu hồi quyền sử dụng (`POST /api/admin/revoke`), gửi lệnh `RESET_USER` xuống ESP32, chuyển `locker-status` về `AVAILABLE`, đánh dấu phiên `REVOKED` và ghi nhật ký `ADMIN_REVOKE`.

### 4.3. Backend, Đồng bộ Cloud & Xử lý ngoại lệ (`server.js`, `syncWorker.js`)

- **Quản lý máy trạng thái 4 bước (FSM):** Kiểm soát chuyển đổi hợp lệ giữa `AVAILABLE`, `REGISTERING`, `OCCUPIED` và `RETURNING`; mở/đóng cửa thông thường hoặc Admin mở khẩn cấp không làm mất quyền sử dụng.
- **Đồng bộ 5 feed thời gian thực (`syncWorker.js`):** Tự động kéo định kỳ mỗi 8 giây từ Adafruit IO (`locker-status`, `door-status`, `face-status`, `device-status`, `event-log`) về SQLite (`locker.db`).
- **Tự hủy phiên đăng ký quá hạn (>32 giây):** Nhường 2 giây cho ESP32 phản hồi; nếu không có kết quả `SUCCESS`, Backend tự chuyển phiên sang `TIMEOUT`, ghi log `REGISTER_TIMEOUT`, gửi lệnh `RESET_USER` và đưa tủ về `AVAILABLE`.
- **Hoàn tất trả tủ khi đóng cửa:** Khi tủ đang `RETURNING` và cảm biến cửa chuyển sang `CLOSED`, tự động đánh dấu phiên `COMPLETED`, ghi log `SESSION_COMPLETED`, gửi lệnh `RESET_USER` xóa dữ liệu khuôn mặt và trả tủ về `AVAILABLE`.
- **Ghi log cảnh báo chống trùng:** Chỉ ghi **1 dòng** `DOOR_OPEN_TIMEOUT` (`WARNING`) cho mỗi lần mở cửa quá 30 giây và **1 dòng** `OVERDUE_24H` (`WARNING`) cho mỗi đợt quá hạn 24 giờ; quá hạn 24h **không** tự xóa khuôn mặt, **không** thu hồi quyền và **không** cấp tủ cho người mới.
- **Đồng bộ & lọc trùng nhật ký phần cứng (`event-log`):** Đọc bản tin JSON (hoặc text dự phòng) từ feed `event-log` của ESP32, lọc trùng theo `event_id` trước khi lưu vào bảng `event_logs`.
- **Bảo vệ dữ liệu & khóa API:** Giấu kín `AIO_KEY` và `ADMIN_SECRET_KEY` trong biến môi trường (`.env`); API công khai `GET /api/locker/status` tự động ẩn các trường nhạy cảm (`user_name`, `phone_number`, `current_session_id`, `latest_session`, `is_overdue_24h`) khi chưa đăng nhập Admin.

---

## 5. Hướng dẫn cài đặt và chạy dự án

### Yêu cầu môi trường

- **Node.js** phiên bản v18 LTS trở lên ([nodejs.org](https://nodejs.org)).
- Tài khoản **Adafruit IO** đã tạo sẵn 6 feed ở mục 3.

### Các bước thực hiện

1. **Tải mã nguồn về máy:**

   ```bash
   git clone https://github.com/quocduan1234-bit/smart-locker-backend.git
   cd smart-locker-backend
   ```

2. **Cài đặt các thư viện Node.js:**

   ```bash
   npm install
   ```

   _(Nếu Windows PowerShell báo lỗi chặn script, chạy lệnh `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned` rồi chạy lại `npm install`)._

3. **Cấu hình biến môi trường (`.env`):**
   - Tạo tệp mới tên `.env` tại thư mục gốc (sao chép từ `.env.example`) và điền thông tin thật của nhóm:

   ```env
   PORT=3000
   AIO_USERNAME=baoq123
   AIO_KEY=nhap_active_key_adafruit_cua_nhom
   ADMIN_SECRET_KEY=admin123
   ```

   > **Lưu ý bảo mật:** Tuyệt đối không đưa tệp `.env` lên GitHub hoặc nhúng `AIO_KEY` vào mã JavaScript phía trình duyệt.

4. **Khởi chạy máy chủ:**

   ```bash
   node server.js
   ```

   _Khi chạy lần đầu, hệ thống sẽ tự động tạo tệp cơ sở dữ liệu `locker.db` cùng bản ghi mặc định cho `locker_01`._

5. **Truy cập giao diện trên trình duyệt:**
   - **Trang Người dùng (Web User):** `http://localhost:3000`
   - **Trang Đăng nhập Admin:** `http://localhost:3000/login`
   - **Trang Quản trị (Web Admin):** `http://localhost:3000/admin`

---

## 6. Danh sách REST API nội bộ

| Phương thức | Endpoint                    | Mô tả chức năng                                                                                                                          |
| :---------- | :-------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`       | `/api/locker/status`        | Lấy trạng thái tủ, cửa, đếm ngược 30s, cảnh báo cửa mở; trả kèm thông tin người thuê & cảnh báo 24h nếu đã đăng nhập Admin               |
| `POST`      | `/api/register`             | Đăng ký phiên sử dụng mới (`user_name`, `phone_number`) và gửi lệnh `REGISTER`                                                           |
| `POST`      | `/api/return/confirm-empty` | Chủ phiên xác nhận đã lấy hết đồ (`CONFIRM_EMPTY`) khi trả tủ (Luồng A)                                                                  |
| `POST`      | `/api/admin/login`          | Xác thực `ADMIN_USERNAME` / `ADMIN_PASSWORD` và cấp phiên đăng nhập Admin (`HttpOnly Cookie`)                                            |
| `POST`      | `/api/admin/logout`         | Đăng xuất và xóa cookie phiên Admin                                                                                                      |
| `POST`      | `/api/admin/unlock`         | Gửi lệnh mở khóa khẩn cấp (`ADMIN_UNLOCK`) có ghi nhật ký (giữ nguyên quyền `OCCUPIED`)                                                  |
| `GET`       | `/api/admin/logs`           | Lấy 50 bản ghi nhật ký sự kiện mới nhất từ bảng `event_logs` (yêu cầu quyền Admin)                                                       |
| `POST`      | `/api/admin/revoke`         | Admin thu hồi tủ: gửi lệnh `RESET_USER`, đưa tủ về `AVAILABLE`, cập nhật phiên `REVOKED` và ghi log `ADMIN_REVOKE` (yêu cầu quyền Admin) |
| `GET`       | `/api/admin/download-db`    | Tải tệp cơ sở dữ liệu `locker.db` về máy tính (yêu cầu quyền Admin)                                                                      |

---

## 7. Ghi chú triển khai & Giới hạn mô hình

- **Chu kỳ đồng bộ Cloud:** Gói Adafruit IO Free giới hạn tối đa **30 lượt ghi dữ liệu/phút**, do đó chu kỳ đồng bộ ngầm trong `syncWorker.js` được đặt ở mức **8 giây** và phần cứng chỉ nên gửi dữ liệu khi trạng thái thay đổi để tránh bị giới hạn tốc độ (Rate Limit).
- **Đồng bộ múi giờ khi triển khai Cloud (Render):** Khi đưa lên Render, thêm biến môi trường `TZ=Asia/Ho_Chi_Minh` trong mục **Environment** để thời gian lưu trong SQLite và hiển thị trên bảng nhật ký khớp giờ Việt Nam (GMT+7).
- **Giới hạn phần cứng:** Camera RGB thông thường trên ESP32-S3-CAM phục vụ mục đích học tập, không tương đương hệ thống nhận diện chiều sâu 3D thương mại. Cảm biến từ MC-38 chỉ xác nhận vị trí đóng/mở cánh cửa, không kiểm tra vật thể bên trong ngăn tủ.

---

## 8. Triển khai (Deploy) Web lên Render

Hệ thống được triển khai dưới dạng **Web Service** trên [Render](https://render.com) để cung cấp đường dẫn HTTPS công khai (tiện cho người dùng quét mã QR bằng điện thoại và quản trị viên truy cập từ xa).

### 8.1. Chuẩn bị mã nguồn trên GitHub

1. Đảm bảo toàn bộ thay đổi mới nhất đã được commit và đẩy lên nhánh `main` trên GitHub.
2. Kiểm tra `.gitignore` đã loại trừ `.env`, `node_modules/` và `*.db` để tránh lộ khóa bảo mật lên kho lưu trữ.

### 8.2. Tạo và cấu hình Web Service trên Render

1. Đăng nhập Render → chọn **New +** → **Web Service**.
2. Kết nối tài khoản GitHub và chọn repository `smart-locker-backend`.
3. Điền các thông số cấu hình:
   - **Environment / Runtime:** `Node`
   - **Branch:** `main`
   - **Build Command:** `npm install`
   - **Start Command:** `node server.js`
   - **Instance Type:** `Free`
4. Tại mục **Environment Variables**, thêm đầy đủ 6 biến môi trường sau:
   - `AIO_USERNAME`: Tên tài khoản Adafruit IO
   - `AIO_KEY`: Active Key của Adafruit IO (bảo mật, không đưa lên GitHub)
   - `ADMIN_USERNAME`: Tài khoản đăng nhập trang Quản trị (mặc định `admin` nếu bỏ trống)
   - `ADMIN_PASSWORD`: Mật khẩu đăng nhập trang Quản trị (mặc định `admin123` nếu bỏ trống)
   - `NODE_VERSION`: Phiên bản Node.js chạy trên Render (để đảm bảo tương thích với các thư viện trong `package.json`)
   - `TZ`: Múi giờ hệ thống (ví dụ `Asia/Ho_Chi_Minh`) để các mốc thời gian lưu vào SQLite (`datetime('now', 'localtime')`) và hiển thị trên bảng nhật ký đúng giờ Việt Nam
     _(Không cần tự đặt `PORT` vì Render sẽ tự cấp biến môi trường này)._
5. Nhấn **Create Web Service** và chờ quá trình Build & Deploy hoàn tất (`Live`).

### 8.3. Lưu ý khi vận hành trên gói Render Free

- **Cập nhật tự động:** Mỗi khi `git push` code mới lên nhánh `main`, Render sẽ tự động build và cập nhật lại trang Web.
- **Cơ sở dữ liệu tạm thời:** Gói miễn phí sử dụng ổ đĩa tạm (ephemeral filesystem). Khi server tự "ngủ" sau 15 phút không có truy cập hoặc khi deploy lại, tệp `locker.db` cũ sẽ bị xóa và được `database.js` tự động tạo lại từ đầu (đủ dùng cho kiểm thử và demo đồ án). Nếu cần lưu lịch sử vĩnh viễn lâu dài, có thể chuyển sang Cloud Database độc lập như PostgreSQL (Supabase/Neon).
- **Tạo mã QR:** Dùng chính đường dẫn HTTPS Render cấp (dạng `https://<ten-service>.onrender.com`) để tạo mã QR dán lên tủ.
- **Giữ server luôn thức (Keep-alive):** Nhóm cấu hình tác vụ Cron để tự động ping (gửi yêu cầu HTTP GET) đến đường dẫn web mỗi 10 phút nhằm tránh việc gói Render Free tự chuyển sang chế độ ngủ sau 15 phút không có truy cập.

---

## 9. Danh sách thành viên nhóm 12

| STT | Họ và tên       |   MSSV   |
| :-: | :-------------- | :------: |
|  1  | Lê Trung Hiếu   | 24142191 |
|  2  | Nguyễn Quốc Bảo | 24119111 |
|  3  | Phó Phát Tâm    | 24119192 |
|  4  | Nguyễn Rô Bin   | 24119114 |
|  5  | Nội Quốc Duẩn   | 24119119 |
