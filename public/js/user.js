// Biến lưu phiên làm việc hiện tại và trạng thái trước đó
let currentSessionId = localStorage.getItem("current_session_id") || null;
let lastLockerState = null;

// Tự động tạo và hiển thị banner cảnh báo khi cửa mở quá 30 giây
function renderUserDoorWarning(isOverdue, durationSec) {
  let banner = document.getElementById("user-door-warning");
  if (!isOverdue) {
    if (banner) banner.style.display = "none";
    return;
  }

  if (!banner) {
    banner = document.createElement("div");
    banner.id = "user-door-warning";
    banner.style.cssText =
      "margin: 0 0 14px 0; padding: 12px 14px; border-radius: 10px; " +
      "background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; " +
      "font-weight: 600; font-size: 14px; line-height: 1.4;";
    const container =
      document.querySelector("main") ||
      document.querySelector(".container") ||
      document.body;
    container.prepend(banner);
  }

  banner.innerText = `CẢNH BÁO: Cửa tủ đã mở quá ${durationSec} giây! Vui lòng đóng cửa tủ ngay sau khi lấy/cất đồ.`;
  banner.style.display = "block";
}

// 1. Thăm dò (Polling) trạng thái tủ từ Backend mỗi 1 giây
async function fetchLockerStatus() {
  try {
    const url = currentSessionId
      ? `/api/locker/status?session_id=${encodeURIComponent(currentSessionId)}`
      : "/api/locker/status";

    const res = await fetch(url);
    const data = await res.json();

    const stateElem = document.getElementById("locker-state");
    const doorElem = document.getElementById("door-status");
    const btnRegister = document.getElementById("btn-register");
    const btnReturn =
      document.getElementById("btn-confirm-empty") ||
      document.getElementById("btn-return") ||
      document.querySelector("button.success");
    const returnHint = document.getElementById("return-hint");
    const topBadge = document.querySelector(".badge-ready");
    const msgBox = document.getElementById("message-box");

    const isOwner = Boolean(data.is_session_owner);
    const isDeviceOnline =
      String(data.device_status || "").toLowerCase() === "online";
    const isDoorCurrentlyOpen = ["OPEN", "OPENED"].includes(
      String(data.door_status || "").toUpperCase(),
    );

    stateElem.innerText = data.current_state;

    // Cập nhật trạng thái cửa + cảnh báo mở lâu quá 30 giây
    const isOverdue = Boolean(data.door_open_overdue);
    const openSec = Number(data.open_duration_sec) || 0;

    if (isOverdue) {
      doorElem.innerText = `${data.door_status} (${openSec}s)`;
      doorElem.style.color = "#dc2626";
    } else {
      doorElem.innerText = data.door_status;
      doorElem.style.color = "";
    }
    renderUserDoorWarning(isOverdue, openSec);

    if (topBadge) {
      if (!isDeviceOnline) {
        topBadge.innerText = "Ngoại tuyến";
        topBadge.style.color = "#dc2626";
        topBadge.style.background = "#fef2f2";
      } else {
        topBadge.innerText =
          data.current_state === "AVAILABLE" ? "Sẵn sàng" : "Đang bận";
        topBadge.style.color = "";
        topBadge.style.background = "";
      }
    }

    // Hiển thị đếm ngược 30 giây khi đang REGISTERING, thông báo kết quả và ẩn khi tủ đã có người thuê
    if (msgBox) {
      if (data.current_state === "REGISTERING") {
        const remainingSec = Number(data.register_remaining_sec) || 0;
        msgBox.style.display = "block";
        msgBox.dataset.type = "registering";
        if (isOwner) {
          msgBox.innerHTML = `<div class="alert alert-info">Đang chờ quét khuôn mặt tại tủ... Thời gian còn lại: <strong>${remainingSec} giây</strong></div>`;
        } else {
          msgBox.innerHTML = `<div class="alert alert-info">Tủ đang có người khác đăng ký khuôn mặt (còn ${remainingSec} giây).</div>`;
        }
      } else if (
        lastLockerState === "REGISTERING" &&
        data.current_state === "AVAILABLE"
      ) {
        msgBox.style.display = "block";
        msgBox.dataset.type = "error";
        msgBox.innerHTML = `<div class="alert" style="background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;">Đăng ký không thành công hoặc đã hết thời gian (30s). Tủ đã sẵn sàng, vui lòng thử lại.</div>`;
      } else if (
        lastLockerState === "REGISTERING" &&
        data.current_state === "OCCUPIED" &&
        isOwner
      ) {
        msgBox.style.display = "block";
        msgBox.dataset.type = "success";
        msgBox.innerHTML = `<div class="alert alert-info" style="background:#f0fdf4;color:#15803d;border:1px solid #bbf7d0;">Đăng ký khuôn mặt thành công! Tủ đã được cấp quyền cho bạn.</div>`;
      } else if (
        data.current_state === "OCCUPIED" ||
        data.current_state === "RETURNING"
      ) {
        // Ẩn thông báo mặc định "Tủ đang sẵn sàng..." khi đã có người thuê
        if (
          msgBox.dataset.type !== "success" &&
          msgBox.dataset.type !== "returning"
        ) {
          msgBox.style.display = "none";
        }
      } else if (data.current_state === "AVAILABLE") {
        msgBox.style.display = "block";
        if (msgBox.dataset.type !== "error") {
          if (lastLockerState && lastLockerState !== "AVAILABLE") {
            msgBox.innerHTML = `<div class="alert alert-info">Tủ đang sẵn sàng. Vui lòng đăng ký để bắt đầu gửi đồ.</div>`;
          }
          msgBox.dataset.type = "ready";
        }
      }
    }

    // Tự động xóa phiên cũ trên trình duyệt nếu tủ đã về AVAILABLE
    if (data.current_state === "AVAILABLE" && currentSessionId) {
      currentSessionId = null;
      localStorage.removeItem("current_session_id");
    }

    // Cập nhật nút Đăng ký
    const isAvailable = data.current_state === "AVAILABLE";
    stateElem.className = isAvailable
      ? "status status-available"
      : "status status-busy";

    if (btnRegister) {
      const canRegister = isDeviceOnline && isAvailable && !isDoorCurrentlyOpen;
      btnRegister.disabled = !canRegister;

      if (!isDeviceOnline) {
        btnRegister.innerText = "Tủ đang ngoại tuyến (offline)";
      } else if (!isAvailable) {
        btnRegister.innerText = "Tủ hiện đang bận";
      } else if (isDoorCurrentlyOpen) {
        btnRegister.innerText = "Vui lòng đóng cửa tủ trước";
      } else {
        btnRegister.innerText = "Gửi yêu cầu đăng ký →";
      }
    }

    // Cập nhật nút Xác nhận trả tủ theo Luồng A
    if (btnReturn) {
      const doorState = (data.door_status || "").toUpperCase();
      const isDoorOpen = doorState === "OPEN" || doorState === "OPENED";

      if (data.current_state === "OCCUPIED" && isOwner && isDoorOpen) {
        btnReturn.disabled = false;
        if (returnHint) {
          returnHint.innerText =
            "Cửa đang mở — Sau khi lấy hết đồ, bấm xác nhận rồi đóng cửa để hoàn tất.";
        }
      } else {
        btnReturn.disabled = true;
        if (returnHint) {
          if (data.current_state === "AVAILABLE") {
            returnHint.innerText =
              "Tủ đang trống, chưa có phiên thuê nào cần trả.";
          } else if (data.current_state === "REGISTERING") {
            returnHint.innerText = "Tủ đang trong quá trình đăng ký khuôn mặt.";
          } else if (data.current_state === "RETURNING") {
            returnHint.innerText =
              "Đã ghi nhận xác nhận. Vui lòng đóng cửa tủ để hoàn tất trả tủ.";
          } else if (!isOwner) {
            returnHint.innerText =
              "Chỉ thiết bị đã đăng ký phiên này mới có thể xác nhận trả tủ.";
          } else {
            returnHint.innerText =
              "Bước 1: Nhấn nút trên tủ và quét khuôn mặt để mở cửa lấy hết đồ trước.";
          }
        }
      }
    }

    lastLockerState = data.current_state;
  } catch (err) {
    console.error("Lỗi lấy trạng thái:", err);
  }
}

// 2. Gửi yêu cầu đăng ký
async function handleRegister() {
  const userName = document.getElementById("user-name").value.trim();
  const phoneNumber = document.getElementById("phone-number").value.trim();
  const msgBox = document.getElementById("message-box");

  if (!userName || !phoneNumber) {
    alert("Vui lòng nhập đầy đủ thông tin!");
    return;
  }

  try {
    const res = await fetch("/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_name: userName, phone_number: phoneNumber }),
    });
    const result = await res.json();

    if (res.ok) {
      currentSessionId = result.session_id;
      localStorage.setItem("current_session_id", currentSessionId);
      if (msgBox) {
        msgBox.style.display = "block";
        msgBox.dataset.type = "registering";
        msgBox.innerHTML = `<div class="alert alert-info">${result.message}</div>`;
      }
      fetchLockerStatus();
    } else {
      alert(result.error || "Đăng ký thất bại!");
    }
  } catch (err) {
    alert("Không thể kết nối đến máy chủ.");
  }
}

// 3. Người dùng bấm xác nhận "Đã lấy hết đồ" khi trả tủ (Luồng A)
async function handleConfirmEmpty() {
  const msgBox = document.getElementById("message-box");

  if (!currentSessionId) {
    alert("Không tìm thấy phiên làm việc hiện tại.");
    return;
  }

  try {
    const res = await fetch("/api/return/confirm-empty", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: currentSessionId }),
    });
    const result = await res.json();

    if (res.ok) {
      if (msgBox) {
        msgBox.style.display = "block";
        msgBox.dataset.type = "returning";
        msgBox.innerHTML = `<div class="alert alert-info">${result.message}</div>`;
      }
      alert(
        result.message || "Đã gửi xác nhận! Vui lòng đóng cửa để hoàn tất.",
      );
      fetchLockerStatus();
    } else {
      alert(result.error || "Không thể xác nhận trả tủ.");
      fetchLockerStatus();
    }
  } catch (err) {
    alert("Lỗi gửi xác nhận.");
  }
}

// Chạy vòng lặp cập nhật trạng thái (1 giây/lần để đếm ngược mượt)
setInterval(fetchLockerStatus, 1000);
fetchLockerStatus();
