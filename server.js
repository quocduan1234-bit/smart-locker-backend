const express = require("express");
const path = require("path");
const cors = require("cors");
const crypto = require("crypto");
const { v4: uuidv4 } = require("uuid");
require("dotenv").config();

const db = require("./database");
const { sendToFeed } = require("./adafruitService");
const { startSyncWorker } = require("./syncWorker");

const app = express();
app.use(cors());
app.use(express.json());

const INDEX_FILE = path.join(__dirname, "public", "index.html");

// ============================================================================
// CẤU HÌNH XÁC THỰC QUẢN TRỊ VIÊN (ADMIN AUTHENTICATION)
// ============================================================================
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || "admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "admin123";

const activeAdminSessions = new Map(); // token -> expiresAt
const SESSION_DURATION_MS = 12 * 60 * 60 * 1000; // Phiên có hiệu lực 12 giờ

function parseCookies(req) {
  const cookies = {};
  const header = req.headers.cookie;
  if (!header) return cookies;
  header.split(";").forEach((part) => {
    const idx = part.indexOf("=");
    if (idx > -1) {
      const key = part.slice(0, idx).trim();
      const val = decodeURIComponent(part.slice(idx + 1).trim());
      cookies[key] = val;
    }
  });
  return cookies;
}

function isAdminAuthenticated(req) {
  const cookies = parseCookies(req);
  const token = cookies.admin_session;
  if (!token) return false;

  const expiresAt = activeAdminSessions.get(token);
  if (!expiresAt || Date.now() > expiresAt) {
    activeAdminSessions.delete(token);
    return false;
  }
  return true;
}

function requireAdminPage(req, res, next) {
  if (isAdminAuthenticated(req)) return next();
  return res.redirect("/login");
}

function requireAdminApi(req, res, next) {
  if (isAdminAuthenticated(req)) return next();
  return res
    .status(401)
    .json({ error: "Phiên đăng nhập hết hạn. Vui lòng đăng nhập lại." });
}

// ============================================================================
// CẤU HÌNH PHỤC VỤ TỆP TĨNH & ĐỊNH TUYẾN GIAO DIỆN SPA (FRONTEND)
// ============================================================================
// Chuyển hướng các đường dẫn .html cũ sang tuyến SPA (đặt trước express.static)
app.get("/admin.html", requireAdminPage, (req, res) => {
  res.redirect("/admin");
});

app.get("/login.html", (req, res) => {
  res.redirect("/login");
});

app.use(express.static(path.join(__dirname, "public")));

// Đường dẫn gốc: http://localhost:3000/ -> Mở giao diện SPA (mặc định Web User)
app.get("/", (req, res) => {
  res.sendFile(INDEX_FILE);
});

// Đường dẫn đăng nhập: http://localhost:3000/login -> Mở SPA ở màn hình Login
app.get("/login", (req, res) => {
  if (isAdminAuthenticated(req)) {
    return res.redirect("/admin");
  }
  res.sendFile(INDEX_FILE);
});

// Đường dẫn quản trị: http://localhost:3000/admin -> Mở SPA ở màn hình Admin (bắt buộc đăng nhập)
app.get("/admin", requireAdminPage, (req, res) => {
  res.sendFile(INDEX_FILE);
});

const PORT = process.env.PORT || 3000;

// Helper ghi log sự kiện vào SQLite
function logEvent(sessionId, actor, action, result) {
  db.run(
    `INSERT INTO event_logs (session_id, actor, action, result, timestamp) VALUES (?, ?, ?, ?, datetime('now', 'localtime'))`,
    [sessionId, actor, action, result],
  );
}

// ============================================================================
// API ĐĂNG NHẬP / ĐĂNG XUẤT ADMIN
// ============================================================================
app.post("/api/admin/login", (req, res) => {
  const { username, password } = req.body || {};

  if (username !== ADMIN_USERNAME || password !== ADMIN_PASSWORD) {
    logEvent("ADMIN_SESSION", "ADMIN", "ADMIN_LOGIN", "FAILED");
    return res
      .status(401)
      .json({ error: "Sai tên đăng nhập hoặc mật khẩu quản trị viên." });
  }

  const token = crypto.randomBytes(32).toString("hex");
  activeAdminSessions.set(token, Date.now() + SESSION_DURATION_MS);

  res.setHeader(
    "Set-Cookie",
    `admin_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(SESSION_DURATION_MS / 1000)}`,
  );

  logEvent("ADMIN_SESSION", "ADMIN", "ADMIN_LOGIN", "SUCCESS");
  res.json({ message: "Đăng nhập thành công." });
});

app.post("/api/admin/logout", (req, res) => {
  const cookies = parseCookies(req);
  if (cookies.admin_session) {
    activeAdminSessions.delete(cookies.admin_session);
  }
  res.setHeader(
    "Set-Cookie",
    "admin_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
  );
  res.json({ message: "Đã đăng xuất." });
});

// ============================================================================
// CÁC API ENDPOINTS
// ============================================================================

// 1. API: Lấy trạng thái tủ hiện tại (lọc quyền + chủ phiên + cảnh báo mở cửa lâu + đếm ngược đăng ký)
app.get("/api/locker/status", (req, res) => {
  db.get(`SELECT * FROM lockers WHERE locker_id = 'locker_01'`, (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!row) return res.status(404).json({ error: "Không tìm thấy tủ." });

    const clientSessionId = req.query.session_id || "";
    const isSessionOwner = Boolean(
      clientSessionId &&
      row.current_session_id &&
      clientSessionId === row.current_session_id,
    );

    // Tính thời gian cửa đang mở và cờ cảnh báo quá 30 giây
    const doorState = (row.door_status || "").toUpperCase();
    const isDoorOpen = doorState === "OPEN" || doorState === "OPENED";
    let openDurationSec = 0;

    const isDeviceOnline = (row.device_status || "").toLowerCase() === "online";

    if (isDeviceOnline && isDoorOpen && row.last_open_time) {
      const openedAtMs = new Date(
        row.last_open_time.replace(" ", "T"),
      ).getTime();
      if (!Number.isNaN(openedAtMs)) {
        openDurationSec = Math.max(
          0,
          Math.floor((Date.now() - openedAtMs) / 1000),
        );
      }
    }

    const doorOpenOverdue =
      isDeviceOnline && isDoorOpen && openDurationSec >= 30;

    // Hàm gửi phản hồi chung sau khi đã có registerRemainingSec
    const sendResponse = (registerRemainingSec) => {
      // Dữ liệu công khai cho Web User (không lộ họ tên, SĐT hay current_session_id)
      const publicStatus = {
        locker_id: row.locker_id,
        current_state: row.current_state,
        door_status: row.door_status,
        device_status: row.device_status,
        is_session_owner: isSessionOwner,
        open_duration_sec: openDurationSec,
        door_open_overdue: doorOpenOverdue,
        register_remaining_sec: registerRemainingSec,
      };

      if (!isAdminAuthenticated(req)) {
        return res.json(publicStatus);
      }

      // Nếu đã đăng nhập Admin -> trả kèm thông tin người dùng gần nhất + cảnh báo quá hạn 24h
      db.get(
        `SELECT session_id, user_name, phone_number, status, start_time, end_time
         FROM sessions
         ORDER BY rowid DESC
         LIMIT 1`,
        (sErr, latestSession) => {
          let isOverdue24h = false;
          let overdueHours = 0;

          if (
            row.current_state === "OCCUPIED" &&
            !sErr &&
            latestSession &&
            latestSession.start_time
          ) {
            const startedAtMs = new Date(
              latestSession.start_time.replace(" ", "T"),
            ).getTime();
            const lastOpenMs = row.last_open_time
              ? new Date(row.last_open_time.replace(" ", "T")).getTime()
              : NaN;

            // Lấy mốc mới hơn giữa thời điểm đăng ký và lần mở cửa gần nhất
            let refTimeMs = startedAtMs;
            if (!Number.isNaN(lastOpenMs) && lastOpenMs > startedAtMs) {
              refTimeMs = lastOpenMs;
            }

            if (!Number.isNaN(refTimeMs)) {
              const elapsedHours = (Date.now() - refTimeMs) / (1000 * 60 * 60);
              overdueHours = Math.max(0, Math.floor(elapsedHours));
              isOverdue24h = elapsedHours >= 24;
            }
          }

          res.json({
            ...row,
            is_session_owner: isSessionOwner,
            open_duration_sec: openDurationSec,
            door_open_overdue: doorOpenOverdue,
            register_remaining_sec: registerRemainingSec,
            is_overdue_24h: isOverdue24h,
            overdue_hours: overdueHours,
            latest_session: sErr ? null : latestSession || null,
          });
        },
      );
    };

    // Nếu tủ đang REGISTERING -> tính số giây đếm ngược còn lại (tối đa 30s)
    if (row.current_state === "REGISTERING" && row.current_session_id) {
      db.get(
        `SELECT start_time FROM sessions WHERE session_id = ?`,
        [row.current_session_id],
        (sErr, sessionRow) => {
          let remainingSec = 30;
          if (!sErr && sessionRow && sessionRow.start_time) {
            const startedAtMs = new Date(
              sessionRow.start_time.replace(" ", "T"),
            ).getTime();
            if (!Number.isNaN(startedAtMs)) {
              const elapsedSec = Math.floor((Date.now() - startedAtMs) / 1000);
              remainingSec = Math.max(0, 30 - elapsedSec);
            }
          }
          sendResponse(remainingSec);
        },
      );
    } else {
      sendResponse(0);
    }
  });
});

// 2. API: Người dùng quét mã QR và đăng ký sử dụng
app.post("/api/register", (req, res) => {
  const { user_name, phone_number } = req.body || {};
  if (!user_name || !phone_number) {
    return res
      .status(400)
      .json({ error: "Vui lòng cung cấp họ tên và số điện thoại." });
  }

  db.get(
    `SELECT * FROM lockers WHERE locker_id = 'locker_01'`,
    async (err, locker) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!locker) {
        return res.status(404).json({ error: "Không tìm thấy tủ." });
      }
      if (locker.current_state !== "AVAILABLE") {
        return res
          .status(400)
          .json({ error: "Tủ hiện không khả dụng để đăng ký." });
      }

      // Chặn đăng ký nếu thiết bị đang ngoại tuyến (offline)
      const isOnline = (locker.device_status || "").toLowerCase() === "online";
      if (!isOnline) {
        return res.status(400).json({
          error:
            "Thiết bị đang ngoại tuyến (offline). Không thể đăng ký lúc này.",
        });
      }

      // Chặn đăng ký nếu cửa tủ đang mở
      const doorState = (locker.door_status || "").toUpperCase();
      if (doorState === "OPEN" || doorState === "OPENED") {
        return res.status(400).json({
          error: "Cửa tủ đang mở. Vui lòng đóng kín cửa trước khi đăng ký.",
        });
      }

      const sessionId = uuidv4();
      const commandId = uuidv4();

      db.run(
        `INSERT INTO sessions (session_id, user_name, phone_number, status, start_time) VALUES (?, ?, ?, 'PENDING', datetime('now', 'localtime'))`,
        [sessionId, user_name, phone_number],
        async (insertErr) => {
          if (insertErr) {
            return res.status(500).json({ error: insertErr.message });
          }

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

// 3. API: Người dùng bấm xác nhận "Đã lấy hết đồ" khi trả tủ (Luồng A)
app.post("/api/return/confirm-empty", (req, res) => {
  const { session_id } = req.body || {};

  if (!session_id) {
    return res.status(400).json({
      error: "Không tìm thấy phiên thuê tủ trên trình duyệt này.",
    });
  }

  db.get(
    `SELECT * FROM lockers WHERE locker_id = 'locker_01'`,
    async (err, locker) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!locker) return res.status(404).json({ error: "Không tìm thấy tủ." });

      // Kiểm tra trạng thái tủ
      if (locker.current_state === "RETURNING") {
        return res.status(400).json({
          error:
            "Yêu cầu trả tủ đã được ghi nhận. Vui lòng đóng cửa để hoàn tất.",
        });
      }

      if (locker.current_state !== "OCCUPIED") {
        return res.status(400).json({
          error: "Tủ hiện không ở trạng thái đang sử dụng.",
        });
      }

      // Chặn xác nhận trả tủ qua Web nếu thiết bị đang ngoại tuyến (offline)
      const isOnline = (locker.device_status || "").toLowerCase() === "online";
      if (!isOnline) {
        return res.status(400).json({
          error:
            "Thiết bị đang ngoại tuyến (offline). Không thể xác nhận trả tủ lúc này.",
        });
      }

      // 1. Xác thực đúng phiên chủ tủ
      if (
        !locker.current_session_id ||
        locker.current_session_id !== session_id
      ) {
        logEvent(
          session_id,
          "USER",
          "CONFIRM_EMPTY_REJECTED",
          "INVALID_SESSION",
        );
        return res.status(403).json({
          error:
            "Phiên không hợp lệ. Chỉ thiết bị đã đăng ký mới có thể xác nhận trả tủ.",
        });
      }

      // 2. Luồng A: Bắt buộc cửa phải đang MỞ (đã quét mặt mở cửa lấy đồ trước)
      const doorState = (locker.door_status || "").toUpperCase();
      const isDoorOpen = doorState === "OPEN" || doorState === "OPENED";

      if (!isDoorOpen) {
        return res.status(400).json({
          error:
            "Cửa tủ đang đóng. Vui lòng nhấn nút trên tủ và quét khuôn mặt mở cửa lấy hết đồ trước khi xác nhận trả tủ.",
        });
      }

      // 3. Đủ điều kiện -> Gửi lệnh CONFIRM_EMPTY và chuyển sang RETURNING chờ đóng cửa
      try {
        await sendToFeed("command", {
          command_id: uuidv4(),
          session_id: session_id,
          action: "CONFIRM_EMPTY",
          timestamp: Date.now(),
        });
        await sendToFeed("locker-status", "RETURNING");

        db.run(
          `UPDATE lockers SET current_state = 'RETURNING' WHERE locker_id = 'locker_01'`,
        );
        logEvent(session_id, "USER", "CONFIRM_EMPTY", "SUCCESS");

        res.json({
          message:
            "Đã xác nhận lấy hết đồ. Vui lòng đóng cánh cửa tủ lại để hoàn tất trả tủ.",
        });
      } catch (error) {
        logEvent(session_id, "USER", "CONFIRM_EMPTY", "FAILED");
        res.status(502).json({ error: "Lỗi gửi tín hiệu xác nhận lên Cloud." });
      }
    },
  );
});

// 4. API: Admin gửi lệnh mở khóa khẩn cấp (đã bảo vệ bằng requireAdminApi)
app.post("/api/admin/unlock", requireAdminApi, async (req, res) => {
  const { reason } = req.body || {};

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

// 5. API: Admin thu hồi tủ (đã bảo vệ bằng requireAdminApi)
app.post("/api/admin/revoke", requireAdminApi, (req, res) => {
  db.get(
    `SELECT current_session_id FROM lockers WHERE locker_id = 'locker_01'`,
    async (err, row) => {
      if (err) return res.status(500).json({ error: err.message });

      const activeSession = (row && row.current_session_id) || "ADMIN_SESSION";

      try {
        await sendToFeed("command", {
          command_id: uuidv4(),
          session_id: activeSession,
          action: "RESET_USER",
          timestamp: Date.now(),
        });
        await sendToFeed("locker-status", "AVAILABLE");

        db.run(
          `UPDATE lockers SET current_state = 'AVAILABLE', current_session_id = NULL WHERE locker_id = 'locker_01'`,
        );
        if (row && row.current_session_id) {
          db.run(
            `UPDATE sessions SET status = 'REVOKED', end_time = datetime('now', 'localtime') WHERE session_id = ?`,
            [row.current_session_id],
          );
        }

        logEvent(activeSession, "ADMIN", "ADMIN_REVOKE", "SUCCESS");
        res.json({
          message:
            "Đã thu hồi tủ thành công. Tủ đã trở về trạng thái AVAILABLE.",
        });
      } catch (feedErr) {
        logEvent(activeSession, "ADMIN", "ADMIN_REVOKE", "FAILED");
        res.status(502).json({ error: "Lỗi gửi lệnh thu hồi tủ lên Cloud." });
      }
    },
  );
});

// 6. API: Lấy lịch sử sự kiện cho Web Admin (đã bảo vệ bằng requireAdminApi)
app.get("/api/admin/logs", requireAdminApi, (req, res) => {
  db.all(
    `SELECT * FROM event_logs ORDER BY timestamp DESC LIMIT 50`,
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows);
    },
  );
});

// 7. API: Tải file locker.db về máy tính (chỉ Admin mới gọi được)
app.get("/api/admin/download-db", requireAdminApi, (req, res) => {
  res.download("./locker.db", "locker.db");
});

// ============================================================================
// KHỞI CHẠY SERVER
// ============================================================================
app.listen(PORT, () => {
  console.log(`Server đang chạy tại: http://localhost:${PORT}`);
  console.log(`- Web SPA (User):  http://localhost:${PORT}`);
  console.log(`- Web SPA (Login): http://localhost:${PORT}/login`);
  console.log(`- Web SPA (Admin): http://localhost:${PORT}/admin`);

  startSyncWorker(7000);
});
