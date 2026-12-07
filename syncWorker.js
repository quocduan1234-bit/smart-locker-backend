const db = require("./database");
const { getLatestFeedData, sendToFeed } = require("./adafruitService");

let previousState = {
  face_status: null,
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

        // Kéo đồng thời cả 4 feed từ Adafruit IO
        const [rawLocker, rawDoor, rawFace, rawDevice] = await Promise.all([
          getLatestFeedData("locker-status"),
          getLatestFeedData("door-status"),
          getLatestFeedData("face-status"),
          getLatestFeedData("device-status"),
        ]);

        const newLocker = rawLocker ? rawLocker.trim().toUpperCase() : null;
        const newDoor = rawDoor ? rawDoor.trim().toUpperCase() : null;
        const newFace = rawFace ? rawFace.trim().toUpperCase() : null;
        const newDevice = rawDevice ? rawDevice.trim().toLowerCase() : null;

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
          console.log(
            `[Sync Worker] Trạng thái tủ đổi: ${currentLocker.current_state} -> ${newLocker}`,
          );
          const clearSession =
            newLocker === "AVAILABLE" ? null : currentLocker.current_session_id;
          db.run(
            `UPDATE lockers SET current_state = ?, current_session_id = ? WHERE locker_id = 'locker_01'`,
            [newLocker, clearSession],
            () =>
              logEvent(
                currentSessionId,
                "CLOUD_SYNC",
                `STATE_${newLocker}`,
                "SUCCESS",
              ),
          );
        }

        // 2. Đồng bộ cảm biến cửa (door-status: OPEN, OPENED, CLOSED)
        const validDoors = ["OPEN", "OPENED", "CLOSED"];
        if (
          newDoor &&
          validDoors.includes(newDoor) &&
          newDoor !== currentLocker.door_status
        ) {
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

            // Nếu đang trả tủ (RETURNING) và cửa vừa đóng lại -> Hoàn tất trả tủ về AVAILABLE
            if (
              newDoor === "CLOSED" &&
              currentLocker.current_state === "RETURNING"
            ) {
              db.run(
                `UPDATE lockers SET current_state = 'AVAILABLE', current_session_id = NULL WHERE locker_id = 'locker_01'`,
              );
              db.run(
                `UPDATE sessions SET status = 'COMPLETED', end_time = datetime('now', 'localtime') WHERE session_id = ?`,
                [currentSessionId],
              );
              logEvent(
                currentSessionId,
                "SYSTEM",
                "SESSION_COMPLETED",
                "SUCCESS",
              );
              sendToFeed("locker-status", "AVAILABLE").catch(() => {});
            }
          });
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
