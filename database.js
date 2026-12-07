const sqlite3 = require("sqlite3").verbose();
const path = require("path");

const dbPath = path.resolve(__dirname, "locker.db");
const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error("Lỗi kết nối SQLite:", err.message);
  } else {
    console.log("Đã kết nối thành công tới SQLite database.");
  }
});

// Khởi tạo các bảng
db.serialize(() => {
  // 1. Bảng trạng thái tủ
  db.run(`
    CREATE TABLE IF NOT EXISTS lockers (
      locker_id TEXT PRIMARY KEY,
      current_state TEXT DEFAULT 'AVAILABLE',
      door_status TEXT DEFAULT 'CLOSED',
      device_status TEXT DEFAULT 'online',
      current_session_id TEXT,
      last_open_time DATETIME
    )
  `);

  // Thêm sẵn bản ghi tủ mặc định nếu chưa có
  db.run(`
    INSERT OR IGNORE INTO lockers (locker_id, current_state, door_status, device_status)
    VALUES ('locker_01', 'AVAILABLE', 'CLOSED', 'online')
  `);

  // 2. Bảng quản lý phiên người dùng
  db.run(`
    CREATE TABLE IF NOT EXISTS sessions (
      session_id TEXT PRIMARY KEY,
      user_name TEXT,
      phone_number TEXT,
      start_time DATETIME DEFAULT CURRENT_TIMESTAMP,
      end_time DATETIME,
      status TEXT DEFAULT 'PENDING'
    )
  `);

  // 3. Bảng nhật ký sự kiện
  db.run(`
    CREATE TABLE IF NOT EXISTS event_logs (
      event_id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT,
      actor TEXT,
      action TEXT,
      result TEXT,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
});

module.exports = db;
