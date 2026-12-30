const { v4: uuidv4 } = require("uuid");
const db = require("./database");
const {
  getLatestFeedData,
  getLatestFeedEntry,
  sendToFeed,
} = require("./adafruitService");

const DEVICE_OFFLINE_TIMEOUT_MS = 30 * 1000; // Quá 30s không nhận nhịp tim -> offline
const DOOR_OPEN_WARNING_SEC = 30; // Cảnh báo nếu cửa mở quá 30 giây
const REGISTER_TIMEOUT_SEC = 32; // Tự động hủy phiên REGISTERING nếu quá 32s (nhường 2s cho ESP32)
const OVERDUE_WARNING_HOURS = 24; // Cảnh báo Admin nếu quá 24 giờ không mở tủ

let previousState = {
  face_status: null,
  door_overdue_logged: false,
  overdue_24h_logged: false,
  last_event_id: null,
};

function logEvent(sessionId, actor, action, result) {
  db.run(
    `INSERT INTO event_logs (session_id, actor, action, result, timestamp) VALUES (?, ?, ?, ?, datetime('now', 'localtime'))`,
    [sessionId, actor, action, result],
    (err) => {
      if (err) console.error("[DB Log Error]:", err.message);
    },
  );
}

async function runSyncCycle() {
  try {
    db.get(
      `SELECT * FROM lockers WHERE locker_id = 'locker_01'`,
      async (err, currentLocker) => {
        if (err || !currentLocker) return;

        const currentSessionId = currentLocker.current_session_id || "SYSTEM";

        // Kéo đồng thời cả 5 feed từ Adafruit IO
        const [rawLocker, rawDoor, rawFace, rawDeviceEntry, rawEventLog] =
          await Promise.all([
            getLatestFeedData("locker-status"),
            getLatestFeedData("door-status"),
            getLatestFeedData("face-status"),
            getLatestFeedEntry("device-status"),
            getLatestFeedData("event-log"),
          ]);

        const newLocker = rawLocker ? rawLocker.trim().toUpperCase() : null;
        const newDoor = rawDoor ? rawDoor.trim().toUpperCase() : null;
        const newFace = rawFace ? rawFace.trim().toUpperCase() : null;
        const newEventLog = rawEventLog ? rawEventLog.trim() : null;

        let newDevice = null;
        if (rawDeviceEntry && rawDeviceEntry.value) {
          const val = rawDeviceEntry.value.trim().toLowerCase();
          const updatedMs = rawDeviceEntry.updated_at
            ? new Date(rawDeviceEntry.updated_at).getTime()
            : NaN;
          const isStale =
            !Number.isNaN(updatedMs) &&
            Date.now() - updatedMs > DEVICE_OFFLINE_TIMEOUT_MS;
          newDevice = isStale ? "offline" : val;
        }

        // 1. Đồng bộ trạng thái tủ (locker-status: AVAILABLE, REGISTERING, OCCUPIED, RETURNING)
        const validStates = [
          "AVAILABLE",
          "REGISTERING",
          "OCCUPIED",
          "RETURNING",
        ];
        if (
          newLocker &&
          validStates.includes(newLocker) &&
          newLocker !== currentLocker.current_state
        ) {
          if (newLocker === "AVAILABLE") {
            previousState.overdue_24h_logged = false;
          }
          console.log(
            `[Sync Worker] Trạng thái tủ đổi: ${currentLocker.current_state} -> ${newLocker}`,
          );
          const clearSession =
            newLocker === "AVAILABLE" ? null : currentLocker.current_session_id;
          db.run(
            `UPDATE lockers SET current_state = ?, current_session_id = ? WHERE locker_id = 'locker_01'`,
            [newLocker, clearSession],
            () => {
              logEvent(
                currentSessionId,
                "CLOUD_SYNC",
                `STATE_${newLocker}`,
                "SUCCESS",
              );
            },
          );
        }

        // 2. Đồng bộ cảm biến cửa (door-status: OPEN, OPENED, CLOSED)
        const validDoors = ["OPEN", "OPENED", "CLOSED"];
        if (
          newDoor &&
          validDoors.includes(newDoor) &&
          newDoor !== currentLocker.door_status
        ) {
          // Cửa vừa đổi trạng thái -> đặt lại cờ cảnh báo mở lâu
          previousState.door_overdue_logged = false;
          if (newDoor === "OPEN" || newDoor === "OPENED") {
            previousState.overdue_24h_logged = false;
          }

          console.log(
            `[Sync Worker] Phát hiện cửa đổi trạng thái: ${currentLocker.door_status} -> ${newDoor}`,
          );
          const updateQuery =
            newDoor === "OPEN" || newDoor === "OPENED"
              ? `UPDATE lockers SET door_status = ?, last_open_time = datetime('now', 'localtime') WHERE locker_id = 'locker_01'`
              : `UPDATE lockers SET door_status = ? WHERE locker_id = 'locker_01'`;

          db.run(updateQuery, [newDoor], () => {
            logEvent(
              currentSessionId,
              "MC38_SENSOR",
              `DOOR_${newDoor}`,
              "SUCCESS",
            );

            // LUỒNG A: Nếu đang trả tủ (RETURNING) và cửa vừa đóng lại -> Xóa Face & Hoàn tất trả tủ về AVAILABLE
            if (
              newDoor === "CLOSED" &&
              currentLocker.current_state === "RETURNING"
            ) {
              previousState.overdue_24h_logged = false;
              console.log(
                `[Sync Worker] Cửa đã đóng khi RETURNING -> Gửi lệnh RESET_USER & trả tủ về AVAILABLE`,
              );
              db.run(
                `UPDATE lockers SET current_state = 'AVAILABLE', current_session_id = NULL WHERE locker_id = 'locker_01'`,
              );
              if (currentLocker.current_session_id) {
                db.run(
                  `UPDATE sessions SET status = 'COMPLETED', end_time = datetime('now', 'localtime') WHERE session_id = ?`,
                  [currentLocker.current_session_id],
                );
              }
              logEvent(
                currentSessionId,
                "SYSTEM",
                "SESSION_COMPLETED",
                "SUCCESS",
              );

              // Gửi lệnh xóa dữ liệu khuôn mặt xuống ESP32 và đưa trạng thái trên Cloud về AVAILABLE
              sendToFeed("command", {
                command_id: uuidv4(),
                session_id: currentSessionId,
                action: "RESET_USER",
                timestamp: Date.now(),
              }).catch(() => {});
              sendToFeed("locker-status", "AVAILABLE").catch(() => {});
            }
          });
        } else if (
          (currentLocker.door_status === "OPEN" ||
            currentLocker.door_status === "OPENED") &&
          currentLocker.last_open_time
        ) {
          // Kiểm tra cửa đã mở quá 30 giây chưa (chỉ ghi log 1 lần cho mỗi lần mở)
          const openedAtMs = new Date(
            currentLocker.last_open_time.replace(" ", "T"),
          ).getTime();
          const elapsedSec = Math.floor((Date.now() - openedAtMs) / 1000);

          if (
            !Number.isNaN(openedAtMs) &&
            elapsedSec >= DOOR_OPEN_WARNING_SEC &&
            !previousState.door_overdue_logged
          ) {
            previousState.door_overdue_logged = true;
            console.log(
              `[Sync Worker] CẢNH BÁO: Cửa tủ đã mở quá ${elapsedSec} giây chưa đóng!`,
            );
            logEvent(
              currentSessionId,
              "SYSTEM",
              "DOOR_OPEN_TIMEOUT",
              "WARNING",
            );
          }
        }

        // 3. Đồng bộ nhận diện khuôn mặt (face-status)
        if (newFace && newFace !== previousState.face_status) {
          previousState.face_status = newFace;

          if (newFace === "SUCCESS") {
            console.log(`[Sync Worker] Nhận diện khuôn mặt: SUCCESS`);
            logEvent(currentSessionId, "CAMERA", "FACE_VERIFY", "SUCCESS");
            if (currentLocker.current_state === "REGISTERING") {
              db.run(
                `UPDATE lockers SET current_state = 'OCCUPIED' WHERE locker_id = 'locker_01'`,
              );
              db.run(
                `UPDATE sessions SET status = 'ACTIVE' WHERE session_id = ?`,
                [currentSessionId],
              );
              logEvent(
                currentSessionId,
                "SYSTEM",
                "SESSION_ACTIVATED",
                "SUCCESS",
              );
              sendToFeed("locker-status", "OCCUPIED").catch(() => {});
            }
            sendToFeed("face-status", "IDLE").catch(() => {});
          } else if (newFace === "FAILED" || newFace === "TIMEOUT") {
            console.log(`[Sync Worker] Nhận diện khuôn mặt: ${newFace}`);
            logEvent(currentSessionId, "CAMERA", "FACE_VERIFY", newFace);
            if (currentLocker.current_state === "REGISTERING") {
              db.run(
                `UPDATE lockers SET current_state = 'AVAILABLE', current_session_id = NULL WHERE locker_id = 'locker_01'`,
              );
              if (currentLocker.current_session_id) {
                db.run(
                  `UPDATE sessions SET status = ?, end_time = datetime('now', 'localtime') WHERE session_id = ?`,
                  [newFace, currentLocker.current_session_id],
                );
              }
              sendToFeed("locker-status", "AVAILABLE").catch(() => {});
            }
            sendToFeed("face-status", "IDLE").catch(() => {});
          }
        }

        // 4. Đồng bộ kết nối thiết bị (device-status)
        const validDevices = ["online", "offline"];
        if (
          newDevice &&
          validDevices.includes(newDevice) &&
          newDevice !== currentLocker.device_status
        ) {
          console.log(
            `[Sync Worker] Thiết bị đổi trạng thái: ${currentLocker.device_status} -> ${newDevice}`,
          );
          db.run(
            `UPDATE lockers SET device_status = ? WHERE locker_id = 'locker_01'`,
            [newDevice],
          );
          logEvent(
            "SYSTEM",
            "ESP32_DEVICE",
            `DEVICE_${newDevice.toUpperCase()}`,
            "SUCCESS",
          );
        }

        // 5. Tự động hủy phiên đăng ký quá hạn (REGISTERING > 32 giây)
        if (
          currentLocker.current_state === "REGISTERING" &&
          currentLocker.current_session_id
        ) {
          const pendingSessionId = currentLocker.current_session_id;
          db.get(
            `SELECT start_time FROM sessions WHERE session_id = ?`,
            [pendingSessionId],
            (sErr, sessionRow) => {
              if (sErr || !sessionRow || !sessionRow.start_time) return;

              const startedAtMs = new Date(
                sessionRow.start_time.replace(" ", "T"),
              ).getTime();
              const elapsedSec = Math.floor((Date.now() - startedAtMs) / 1000);

              if (
                !Number.isNaN(startedAtMs) &&
                elapsedSec >= REGISTER_TIMEOUT_SEC
              ) {
                console.log(
                  `[Sync Worker] Hết giờ đăng ký (${elapsedSec}s) -> Tự động hủy phiên & trả tủ về AVAILABLE`,
                );
                db.run(
                  `UPDATE lockers
                   SET current_state = 'AVAILABLE', current_session_id = NULL
                   WHERE locker_id = 'locker_01' AND current_state = 'REGISTERING' AND current_session_id = ?`,
                  [pendingSessionId],
                );
                db.run(
                  `UPDATE sessions
                   SET status = 'TIMEOUT', end_time = datetime('now', 'localtime')
                   WHERE session_id = ?`,
                  [pendingSessionId],
                );
                logEvent(
                  pendingSessionId,
                  "SYSTEM",
                  "REGISTER_TIMEOUT",
                  "TIMEOUT",
                );

                // Gửi lệnh hủy quét xuống ESP32 và đưa trạng thái Cloud về AVAILABLE
                sendToFeed("command", {
                  command_id: uuidv4(),
                  session_id: pendingSessionId,
                  action: "RESET_USER",
                  timestamp: Date.now(),
                }).catch(() => {});
                sendToFeed("locker-status", "AVAILABLE").catch(() => {});
                sendToFeed("face-status", "IDLE").catch(() => {});
              }
            },
          );
        }

        // 6. Cảnh báo quá hạn 24 giờ không mở tủ (Chỉ cảnh báo Admin, giữ nguyên quyền & Face)
        if (
          currentLocker.current_state === "OCCUPIED" &&
          currentLocker.current_session_id
        ) {
          const activeSessionId = currentLocker.current_session_id;
          db.get(
            `SELECT start_time FROM sessions WHERE session_id = ?`,
            [activeSessionId],
            (sErr, sessionRow) => {
              if (sErr || !sessionRow || !sessionRow.start_time) return;

              const startedAtMs = new Date(
                sessionRow.start_time.replace(" ", "T"),
              ).getTime();
              const lastOpenMs = currentLocker.last_open_time
                ? new Date(
                    currentLocker.last_open_time.replace(" ", "T"),
                  ).getTime()
                : NaN;

              // Lấy mốc mới hơn giữa thời điểm đăng ký và lần mở cửa gần nhất
              let refTimeMs = startedAtMs;
              if (!Number.isNaN(lastOpenMs) && lastOpenMs > startedAtMs) {
                refTimeMs = lastOpenMs;
              }

              const elapsedHours = (Date.now() - refTimeMs) / (1000 * 60 * 60);
              if (
                !Number.isNaN(refTimeMs) &&
                elapsedHours >= OVERDUE_WARNING_HOURS &&
                !previousState.overdue_24h_logged
              ) {
                previousState.overdue_24h_logged = true;
                console.log(
                  `[Sync Worker] CẢNH BÁO: Tủ đã quá hạn ${Math.floor(elapsedHours)} giờ chưa mở! (Giữ nguyên quyền thuê)`,
                );
                logEvent(activeSessionId, "SYSTEM", "OVERDUE_24H", "WARNING");
              }
            },
          );
        } else {
          previousState.overdue_24h_logged = false;
        }

        // 7. Đồng bộ nhật ký sự kiện từ ESP32 (event-log)
        if (newEventLog) {
          try {
            const evt = JSON.parse(newEventLog);
            if (evt && typeof evt === "object") {
              const eventId = evt.event_id || newEventLog;

              if (eventId !== previousState.last_event_id) {
                previousState.last_event_id = eventId;

                const evtSession = evt.session_id || currentSessionId;
                const evtActor = evt.actor || "ESP32";
                const evtAction = evt.action || evt.event || "HARDWARE_EVENT";
                const evtResult = evt.result || "INFO";

                console.log(
                  `[Sync Worker] Nhận event-log: ${evtAction} (${evtResult})`,
                );
                logEvent(evtSession, evtActor, evtAction, evtResult);
              }
            } else if (newEventLog !== previousState.last_event_id) {
              previousState.last_event_id = newEventLog;
              console.log(`[Sync Worker] Nhận event-log: ${newEventLog}`);
              logEvent(currentSessionId, "ESP32", newEventLog, "INFO");
            }
          } catch (parseErr) {
            // Dự phòng nếu ESP32 gửi chuỗi thường thay vì JSON
            if (newEventLog !== previousState.last_event_id) {
              previousState.last_event_id = newEventLog;
              console.log(
                `[Sync Worker] Nhận event-log (text): ${newEventLog}`,
              );
              logEvent(currentSessionId, "ESP32", newEventLog, "INFO");
            }
          }
        }
      },
    );
  } catch (error) {
    console.error("[Sync Worker Error]:", error.message);
  }
}

function startSyncWorker(intervalMs = 8000) {
  console.log(
    `[Sync Worker] Đã khởi động worker đồng bộ Cloud (Chu kỳ: ${intervalMs / 1000}s)`,
  );
  runSyncCycle();
  setInterval(runSyncCycle, intervalMs);
}

module.exports = { startSyncWorker };
