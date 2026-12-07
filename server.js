const express = require("express");
const path = require("path");
const cors = require("cors");
const { v4: uuidv4 } = require("uuid");
require("dotenv").config();

const db = require("./database");
const { sendToFeed } = require("./adafruitService");
const { startSyncWorker } = require("./syncWorker");

const app = express();
app.use(cors());
app.use(express.json());

// =========================================================================
// CẤU HÌNH PHỤC VỤ TỆP TĨNH & ĐỊNH TUYẾN GIAO DIỆN (FRONTEND)
// =========================================================================
app.use(express.static(path.join(__dirname, "public")));

// Đường dẫn gốc: http://localhost:3000/ -> Mở Web User
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// Đường dẫn quản trị: http://localhost:3000/admin -> Mở Web Admin
app.get("/admin", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});

const PORT = process.env.PORT || 3000;

// Helper ghi log sự kiện vào SQLite
function logEvent(sessionId, actor, action, result) {
  db.run(
    `INSERT INTO event_logs (session_id, actor, action, result, timestamp) VALUES (?, ?, ?, ?, datetime('now', 'localtime'))`,
    [sessionId, actor, action, result],
  );
}

// =========================================================================
// CÁC API ENDPOINTS
// =========================================================================

// 1. API: Lấy trạng thái tủ hiện tại
app.get("/api/locker/status", (req, res) => {
  db.get(`SELECT * FROM lockers WHERE locker_id = 'locker_01'`, (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(row);
  });
});

// 2. API: Người dùng quét mã QR và đăng ký sử dụng
app.post("/api/register", (req, res) => {
  const { user_name, phone_number } = req.body;
  if (!user_name || !phone_number) {
    return res
      .status(400)
      .json({ error: "Vui lòng cung cấp họ tên và số điện thoại." });
  }

  db.get(
    `SELECT * FROM lockers WHERE locker_id = 'locker_01'`,
    async (err, locker) => {
      if (err) return res.status(500).json({ error: err.message });
      if (locker.current_state !== "AVAILABLE") {
        return res
          .status(400)
          .json({ error: "Tủ hiện không khả dụng để đăng ký." });
      }

      const sessionId = uuidv4();
      const commandId = uuidv4();

      db.run(
        `INSERT INTO sessions (session_id, user_name, phone_number, status) VALUES (?, ?, ?, 'PENDING')`,
        [sessionId, user_name, phone_number],
        async (insertErr) => {
          if (insertErr)
            return res.status(500).json({ error: insertErr.message });

          db.run(
            `UPDATE lockers SET current_state = 'REGISTERING', current_session_id = ? WHERE locker_id = 'locker_01'`,
            [sessionId],
          );

          const commandPayload = {
            command_id: commandId,
            session_id: sessionId,
            action: "REGISTER",
            timestamp: Date.now(),
          };

          try {
            await sendToFeed("command", commandPayload);
            await sendToFeed("locker-status", "REGISTERING");
            logEvent(sessionId, "USER", "REGISTER_REQUEST", "SUCCESS");
            res.json({
              message:
                "Khởi tạo đăng ký thành công, vui lòng hướng mặt vào camera.",
              session_id: sessionId,
            });
          } catch (feedErr) {
            db.run(
              `UPDATE lockers SET current_state = 'AVAILABLE', current_session_id = NULL WHERE locker_id = 'locker_01'`,
            );
            db.run(
              `UPDATE sessions SET status = 'CANCELLED' WHERE session_id = ?`,
              [sessionId],
            );

            logEvent(sessionId, "USER", "REGISTER_REQUEST", "FAILED");
            res
              .status(502)
              .json({ error: "Không thể gửi lệnh tới thiết bị qua Cloud." });
          }
        },
      );
    },
  );
});

// 3. API: Người dùng bấm xác nhận "Đã lấy hết đồ" khi trả tủ
app.post("/api/return/confirm-empty", async (req, res) => {
  const { session_id } = req.body;
  const activeSession = session_id || "USER_SESSION";

  try {
    await sendToFeed("command", {
      command_id: uuidv4(),
      session_id: activeSession,
      action: "CONFIRM_EMPTY",
      timestamp: Date.now(),
    });
    await sendToFeed("locker-status", "RETURNING");

    db.run(
      `UPDATE lockers SET current_state = 'RETURNING' WHERE locker_id = 'locker_01'`,
    );
    logEvent(activeSession, "USER", "CONFIRM_EMPTY", "SUCCESS");

    res.json({
      message:
        "Đã ghi nhận xác nhận lấy hết đồ. Vui lòng đóng cửa để hoàn tất trả tủ.",
    });
  } catch (error) {
    res.status(502).json({ error: "Lỗi gửi tín hiệu xác nhận." });
  }
});

// 4. API: Admin gửi lệnh mở khóa khẩn cấp
app.post("/api/admin/unlock", async (req, res) => {
  const { admin_key, reason } = req.body;
  if (admin_key !== process.env.ADMIN_SECRET_KEY) {
    return res.status(401).json({ error: "Sai mật khẩu quản trị viên." });
  }

  const commandPayload = {
    command_id: uuidv4(),
    session_id: "ADMIN_SESSION",
    action: "ADMIN_UNLOCK",
    reason: reason || "Khẩn cấp",
    timestamp: Date.now(),
  };

  try {
    await sendToFeed("command", commandPayload);
    logEvent("ADMIN_SESSION", "ADMIN", "ADMIN_UNLOCK", "SUCCESS");
    res.json({ message: "Đã phát lệnh mở khóa khẩn cấp thành công." });
  } catch (error) {
    logEvent("ADMIN_SESSION", "ADMIN", "ADMIN_UNLOCK", "FAILED");
    res.status(502).json({ error: "Lỗi khi phát lệnh mở khóa." });
  }
});

// 5. API: Lấy lịch sử sự kiện cho Web Admin
app.get("/api/admin/logs", (req, res) => {
  db.all(
    `SELECT * FROM event_logs ORDER BY timestamp DESC LIMIT 50`,
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows);
    },
  );
});

// =========================================================================
// KHỞI CHẠY SERVER
// =========================================================================
app.listen(PORT, () => {
  console.log(`Server đang chạy tại: http://localhost:${PORT}`);
  console.log(`- Web User:  http://localhost:${PORT}`);
  console.log(`- Web Admin: http://localhost:${PORT}/admin`);

  // Kích hoạt worker đồng bộ nền (7 giây/lần để an toàn với gói Adafruit IO Free)
  startSyncWorker(7000);
});
