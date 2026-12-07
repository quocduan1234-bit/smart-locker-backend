# 🔐 Smart Locker - Hệ Thống Tủ Khóa Thông Minh IoT Nhận Diện Khuôn Mặt

Dự án môn học **Internet of Things (IoT)** — Mô hình tủ khóa thông minh 1 ngăn (`Locker 01`) tích hợp nhận diện khuôn mặt cục bộ trên **ESP32-S3-CAM**, truyền thông hai chiều qua **Adafruit IO Cloud** và quản lý từ xa thông qua **Node.js + SQLite + Web User/Admin**.

---

## 1. Kiến trúc tổng thể

```text
[Người dùng (QR / Web User)]   [Quản trị viên (Web Admin)]
              │                              │
              └──────────────┬───────────────┘
                             ▼ (REST API / HTTP)
                 [Backend Node.js (Express)] ◄───► [SQLite (locker.db)]
                             │
                             ▼ (HTTPS / REST API v2)
                   [Adafruit IO IoT Cloud]
                             │
                             ▼ (Wi-Fi / MQTT)
                     [ESP32-S3-CAM Firmware]
                             │
        ┌──────────────┬─────┴──────┬──────────────┐
        ▼              ▼            ▼              ▼
  [Camera FPC]   [LCD 1602 I²C]  [Cảm biến MC-38] [Relay 5V + Solenoid 12V]
```

* **Phần cứng & Firmware (`C/C++`):** Xử lý nhận diện khuôn mặt cục bộ (ESP-WHO/ESP-DL), điều khiển Relay mở chốt Solenoid, đọc cảm biến cửa MC-38, nút nhấn và hiển thị LCD 1602.
* **Backend (`Node.js + Express`):** Cung cấp REST API cho giao diện Web, kiểm tra điều kiện đăng ký/trả tủ, bảo vệ `AIO_KEY` và chạy tác vụ đồng bộ dữ liệu từ Cloud về SQLite.
* **Database (`SQLite`):** Lưu trữ trạng thái tủ (`lockers`), thông tin phiên người dùng (`sessions`) và nhật ký lịch sử sự kiện (`event_logs`).
* **Frontend (`HTML/CSS/JS`):** Giao diện Web User tối ưu cho điện thoại (quét QR) và Web Admin giám sát/mở khóa khẩn cấp trên máy tính.

---

## 2. Cấu trúc thư mục Backend & Web

```text
smart-locker-backend/
├── public/                     # Mã nguồn Frontend (Web User & Web Admin)
│   ├── css/
│   │   ├── user_style.css      # Giao diện trang Người dùng (Mobile-first)
│   │   └── admin_style.css     # Giao diện trang Quản trị (Desktop)
│   ├── js/
│   │   ├── user.js             # Logic gọi API đăng ký, trả tủ, cập nhật trạng thái
│   │   └── admin.js            # Logic giám sát, mở khóa khẩn cấp, tải nhật ký
│   ├── index.html              # Trang Web User (http://localhost:3000)
│   └── admin.html              # Trang Web Admin (http://localhost:3000/admin)
├── adafruitService.js          # Module giao tiếp HTTPS/REST API với Adafruit IO
├── database.js                 # Khởi tạo cơ sở dữ liệu SQLite (locker.db)
├── server.js                   # Máy chủ Express chính & các tuyến REST API
├── syncWorker.js               # Tác vụ chạy ngầm đồng bộ trạng thái Cloud <-> SQLite
├── .env.example                # Tệp mẫu cấu hình biến môi trường _______________________________________CÁI NÀY THAY ĐUÔI .env.example bằng .env
├── .gitignore                  # Danh sách tệp bỏ qua khi đẩy lên Git____________________________________XOÁ CÁI NÀY KHI CÀI VỀ MÁY
├── package.json                # Khai báo thư viện phụ thuộc của Node.js
└── README.md                   # Tài liệu hướng dẫn dự án________________________________________________XOÁ CÁI NÀY KHI CÀI VỀ MÁY
```

---

## 3. Cấu hình 6 Feed trên Adafruit IO

Hệ thống giao tiếp thông qua 6 feed ở chế độ **Private** trên Adafruit IO:

| STT | Tên Feed (Key) | Chiều truyền | Định dạng & Giá trị chuẩn |
| :-: | :--- | :--- | :--- |
| **1** | `locker-status` | ESP32 tới Cloud | Chuỗi trạng thái FSM: `AVAILABLE`, `REGISTERING`, `OCCUPIED`, `RETURNING` |
| **2** | `door-status` | ESP32 tới Cloud | Trạng thái cảm biến từ MC-38: `OPEN` (hoặc `OPENED`), `CLOSED` |
| **3** | `face-status` | ESP32 tới Cloud | Tiến trình quét khuôn mặt: `SCANNING`, `SUCCESS`, `FAILED`, `TIMEOUT` |
| **4** | `command` | Backend tới ESP32 | JSON điều khiển: `{"command_id":"...","session_id":"...","action":"REGISTER","timestamp":...}` |
| **5** | `device-status` | ESP32 tới Cloud | Tình trạng hoạt động thiết bị: `online`, `offline` |
| **6** | `event-log` | ESP32 tới Cloud | Bản tin lưu vết sự kiện từ phần cứng |

---

## 4. Hướng dẫn cài đặt và chạy dự án

### Yêu cầu môi trường
* **Node.js** phiên bản v18 LTS trở lên ([nodejs.org](https://nodejs.org)).
* Tài khoản **Adafruit IO** đã tạo sẵn 6 feed ở mục 3.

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
   *(Nếu Windows PowerShell báo lỗi chặn script, chạy lệnh `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned` rồi chạy lại `npm install`).*

3. **Cấu hình biến môi trường (`.env`):**
   * Tạo tệp mới tên `.env` tại thư mục gốc (sao chép từ `.env.example`) và điền thông tin thật của nhóm:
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
   *Khi chạy lần đầu, hệ thống sẽ tự động tạo tệp cơ sở dữ liệu `locker.db` cùng bản ghi mặc định cho `locker_01`.*

5. **Truy cập giao diện trên trình duyệt:**
   * **Trang Người dùng (Web User):** `http://localhost:3000`
   * **Trang Quản trị (Web Admin):** `http://localhost:3000/admin` (Mật khẩu mặc định: `admin123`)

---

## 5. Danh sách REST API nội bộ

| Phương thức | Endpoint | Mô tả chức năng |
| :--- | :--- | :--- |
| `GET` | `/api/locker/status` | Lấy trạng thái tủ, cửa, kết nối thiết bị và thông tin người thuê hiện tại |
| `POST` | `/api/register` | Đăng ký phiên sử dụng mới (`user_name`, `phone_number`) và gửi lệnh `REGISTER` |
| `POST` | `/api/return/confirm-empty` | Người dùng xác nhận đã lấy hết đồ (`CONFIRM_EMPTY`) khi trả tủ |
| `POST` | `/api/admin/unlock` | Xác thực `admin_key` và gửi lệnh mở khóa khẩn cấp (`ADMIN_UNLOCK`) |
| `GET` | `/api/admin/logs` | Lấy 50 bản ghi nhật ký sự kiện mới nhất từ bảng `event_logs` |

---

## 6. Ghi chú triển khai & Giới hạn mô hình
* **Chu kỳ đồng bộ Cloud:** Gói Adafruit IO Free giới hạn tối đa **30 yêu cầu/phút**, do đó chu kỳ đồng bộ ngầm trong `syncWorker.js` nên đặt ở mức **7–10 giây** để tránh bị giới hạn tốc độ (Rate Limit).
* **Giới hạn phần cứng:** Camera RGB thông thường trên ESP32-S3-CAM phục vụ mục đích học tập, không tương đương hệ thống nhận diện chiều sâu 3D thương mại. Cảm biến từ MC-38 chỉ xác nhận vị trí đóng/mở cánh cửa, không kiểm tra vật thể bên trong ngăn tủ.
