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
├── public/                     # Mã nguồn Frontend (Web User, Admin & Login)
│   ├── css/
│   │   ├── admin_style.css     # Giao diện trang Quản trị (Desktop)
│   │   ├── login_style.css     # Giao diện trang Đăng nhập Admin
│   │   └── user_style.css      # Giao diện trang Người dùng (Mobile-first)
│   ├── js/
│   │   ├── admin.js            # Logic giám sát, cảnh báo 30s/24h, mở khẩn cấp, tải nhật ký
│   │   ├── login.js            # Logic xác thực đăng nhập Quản trị viên
│   │   └── user.js             # Logic đăng ký, đếm ngược 30s, trả tủ (Luồng A), cảnh báo cửa
│   ├── admin.html              # Trang Web Admin (http://localhost:3000/admin)
│   ├── index.html              # Trang Web User (http://localhost:3000)
│   └── login.html              # Trang Đăng nhập Admin (http://localhost:3000/login)
├── .env.example                # Tệp mẫu cấu hình biến môi trường (sao chép thành .env khi chạy)
├── .gitignore                  # Danh sách tệp bỏ qua khi đẩy lên Git (.env, node_modules, locker.db)
├── adafruitService.js          # Module giao tiếp HTTPS/REST API với Adafruit IO
├── database.js                 # Khởi tạo cơ sở dữ liệu SQLite (locker.db)
├── package.json                # Khai báo thư viện phụ thuộc của Node.js
├── package-lock.json           # Khóa phiên bản chính xác các thư viện cài đặt
├── README.md                   # Tài liệu hướng dẫn dự án
├── server.js                   # Máy chủ Express chính, xác thực Admin & REST API
└── syncWorker.js               # Tác vụ chạy ngầm đồng bộ 5 feed Cloud <-> SQLite (chu kỳ 8s)
```

_(Ghi chú: Tệp `.env`, thư mục `node_modules/` và cơ sở dữ liệu `locker.db` chỉ tồn tại trên máy cục bộ và được tự động loại trừ bởi `.gitignore` khi đẩy lên GitHub)._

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

## 4. Tính năng nổi bật & Xử lý ngoại lệ (Web & Backend)

- **Quản lý 4 trạng thái FSM (`AVAILABLE` -> `REGISTERING` -> `OCCUPIED` -> `RETURNING`):** Chặn đăng ký trùng lặp khi tủ đang bận; tự động ẩn khung thông báo sẵn sàng trên Web User khi đã có người thuê.
- **Đếm ngược & Tự hủy phiên đăng ký quá hạn (30s):** Web User hiển thị đếm ngược thời gian thực; `syncWorker.js` tự động hủy phiên sau 32 giây (nhường 2 giây cho ESP32) nếu quét mặt lỗi hoặc hết giờ, gửi lệnh `RESET_USER` và trả tủ về `AVAILABLE`.
- **Cảnh báo quên đóng cửa (30s):** Khi `door-status` mở quá 30 giây, hệ thống ghi 1 dòng cảnh báo `DOOR_OPEN_TIMEOUT` (`WARNING`) và hiển thị banner đỏ trên cả Web User lẫn Web Admin.
- **Cảnh báo quá hạn 24 giờ không mở tủ:** Chỉ hiển thị banner vàng/cam và ghi log `OVERDUE_24H` (`WARNING`) dành riêng cho **Web Admin**; tuyệt đối không tự xóa dữ liệu khuôn mặt, không thu hồi quyền và không cấp tủ cho người mới.
- **Trả tủ an toàn (Luồng A):** Chỉ cho phép thiết bị đang giữ `session_id` hợp lệ xác nhận trả tủ khi tủ ở trạng thái `OCCUPIED` và cửa đang mở (`OPEN`/`OPENED`); hoàn tất trả tủ và gửi `RESET_USER` sau khi cửa đóng lại (`CLOSED`).
- **Đồng bộ nhật ký phần cứng (`event-log`):** Tự động đọc feed `event-log` từ ESP32, lọc trùng theo `event_id` và lưu vào bảng `event_logs`.
- **Bảo mật & Phân quyền:** Trang quản trị yêu cầu đăng nhập qua `login.html` (`HttpOnly Cookie`). API công khai `/api/locker/status` ẩn toàn bộ thông tin nhạy cảm (`user_name`, `phone_number`, `current_session_id`, cảnh báo 24h) nếu chưa đăng nhập Admin.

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
   - **Trang Quản trị (Web Admin):** `http://localhost:3000/admin` (Mật khẩu mặc định: `admin123`)

---

## 6. Danh sách REST API nội bộ

| Phương thức | Endpoint                    | Mô tả chức năng                                                                                                            |
| :---------- | :-------------------------- | :------------------------------------------------------------------------------------------------------------------------- |
| `GET`       | `/api/locker/status`        | Lấy trạng thái tủ, cửa, đếm ngược 30s, cảnh báo cửa mở; trả kèm thông tin người thuê & cảnh báo 24h nếu đã đăng nhập Admin |
| `POST`      | `/api/register`             | Đăng ký phiên sử dụng mới (`user_name`, `phone_number`) và gửi lệnh `REGISTER`                                             |
| `POST`      | `/api/return/confirm-empty` | Chủ phiên xác nhận đã lấy hết đồ (`CONFIRM_EMPTY`) khi trả tủ (Luồng A)                                                    |
| `POST`      | `/api/admin/login`          | Xác thực `ADMIN_SECRET_KEY` và cấp phiên đăng nhập Admin (`HttpOnly Cookie`)                                               |
| `POST`      | `/api/admin/logout`         | Đăng xuất và xóa cookie phiên Admin                                                                                        |
| `POST`      | `/api/admin/unlock`         | Gửi lệnh mở khóa khẩn cấp (`ADMIN_UNLOCK`) có ghi nhật ký (giữ nguyên quyền `OCCUPIED`)                                    |
| `GET`       | `/api/admin/logs`           | Lấy 50 bản ghi nhật ký sự kiện mới nhất từ bảng `event_logs` (yêu cầu quyền Admin)                                         |

---

## 7. Ghi chú triển khai & Giới hạn mô hình

- **Chu kỳ đồng bộ Cloud:** Gói Adafruit IO Free giới hạn tối đa **30 lượt ghi dữ liệu/phút**, do đó chu kỳ đồng bộ ngầm trong `syncWorker.js` được đặt ở mức **8 giây** và phần cứng chỉ nên gửi dữ liệu khi trạng thái thay đổi để tránh bị giới hạn tốc độ (Rate Limit).
- **Đồng bộ múi giờ khi triển khai Cloud (Render):** Khi đưa lên Render, thêm biến môi trường `TZ=Asia/Ho_Chi_Minh` trong mục **Environment** để thời gian lưu trong SQLite và hiển thị trên bảng nhật ký khớp giờ Việt Nam (GMT+7).
- **Giới hạn phần cứng:** Camera RGB thông thường trên ESP32-S3-CAM phục vụ mục đích học tập, không tương đương hệ thống nhận diện chiều sâu 3D thương mại. Cảm biến từ MC-38 chỉ xác nhận vị trí đóng/mở cánh cửa, không kiểm tra vật thể bên trong ngăn tủ.
