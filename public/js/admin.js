let wasDoorOverdue = false;
let wasOverdue24h = false;

function renderDoorWarningBanner(isOverdue, durationSec) {
  let banner = document.getElementById("admin-door-warning");
  if (!isOverdue) {
    if (banner) banner.style.display = "none";
    return;
  }

  if (!banner) {
    banner = document.createElement("div");
    banner.id = "admin-door-warning";
    banner.style.cssText =
      "margin: 0 0 16px 0; padding: 12px 16px; border-radius: 10px; " +
      "background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; " +
      "font-weight: 600; font-size: 14px;";
    const container =
      document.querySelector(".container") ||
      document.querySelector("main") ||
      document.body;
    container.prepend(banner);
  }

  banner.textContent = `CẢNH BÁO: Cửa tủ đã mở quá ${durationSec} giây chưa đóng! Vui lòng kiểm tra tủ hoặc liên hệ người dùng.`;
  banner.style.display = "block";
}

function renderOverdue24hBanner(isOverdue24h, overdueHours) {
  let banner = document.getElementById("admin-overdue-24h-warning");
  if (!isOverdue24h) {
    if (banner) banner.style.display = "none";
    return;
  }

  if (!banner) {
    banner = document.createElement("div");
    banner.id = "admin-overdue-24h-warning";
    banner.style.cssText =
      "margin: 0 0 16px 0; padding: 12px 16px; border-radius: 10px; " +
      "background: #fffbeb; border: 1px solid #fde68a; color: #b45309; " +
      "font-weight: 600; font-size: 14px;";
    const container =
      document.querySelector(".container") ||
      document.querySelector("main") ||
      document.body;
    container.prepend(banner);
  }

  banner.textContent = `CẢNH BÁO QUÁ HẠN: Tủ đã quá ${overdueHours} giờ chưa mở (vượt mốc 24 giờ). Quyền sử dụng và dữ liệu khuôn mặt vẫn được giữ nguyên.`;
  banner.style.display = "block";
}

async function fetchAdminStatus() {
  try {
    const res = await fetch("/api/locker/status");
    const data = await res.json();

    // 1. Cập nhật khối trạng thái gộp (Tủ, Cửa, Kết nối)
    const stateEl = document.getElementById("admin-locker-state");
    const doorEl = document.getElementById("admin-door-status");
    const deviceEl = document.getElementById("admin-device-status");

    stateEl.textContent = data.current_state || "--";
    deviceEl.textContent = data.device_status || "--";

    // Cập nhật huy hiệu Trực tuyến / Ngoại tuyến ở thanh tiêu đề
    const headerBadge = document.getElementById("headerDeviceBadge");
    if (headerBadge) {
      const isOnline =
        String(data.device_status || "").toLowerCase() === "online";
      if (isOnline) {
        headerBadge.textContent = "Trực tuyến";
        headerBadge.style.color = "";
        headerBadge.style.background = "";
        headerBadge.style.borderColor = "";
      } else {
        headerBadge.textContent = "Ngoại tuyến";
        headerBadge.style.color = "#ef4444";
        headerBadge.style.background = "rgba(239, 68, 68, 0.15)";
        headerBadge.style.borderColor = "rgba(239, 68, 68, 0.4)";
      }
    }

    // Đổi màu trạng thái tủ trực quan
    stateEl.className = "status-item-val";
    if (data.current_state === "AVAILABLE") stateEl.classList.add("green");
    else if (data.current_state === "RETURNING") stateEl.classList.add("amber");
    else stateEl.classList.add("blue");

    // Cảnh báo quên đóng cửa quá 30 giây
    const isOverdue = Boolean(data.door_open_overdue);
    const openSec = Number(data.open_duration_sec) || 0;

    if (isOverdue) {
      doorEl.textContent = `${data.door_status} (${openSec}s)`;
      doorEl.style.color = "#dc2626";
    } else {
      doorEl.textContent = data.door_status || "--";
      doorEl.style.color = "";
    }

    renderDoorWarningBanner(isOverdue, openSec);

    // Tự động tải lại bảng nhật ký ngay khi vừa chuyển sang trạng thái quá 30 giây
    if (isOverdue && !wasDoorOverdue) {
      fetchLogs();
    }
    wasDoorOverdue = isOverdue;

    // Cảnh báo quá hạn 24 giờ không mở tủ (chỉ hiện trên Admin)
    const isOverdue24h = Boolean(data.is_overdue_24h);
    const overdueHours = Number(data.overdue_hours) || 0;

    renderOverdue24hBanner(isOverdue24h, overdueHours);

    if (isOverdue24h && !wasOverdue24h) {
      fetchLogs();
    }
    wasOverdue24h = isOverdue24h;

    // 2. Cập nhật bảng thông tin người dùng gần nhất
    const latest = data.latest_session;
    const badgeEl = document.getElementById("tenant-status-badge");

    if (latest) {
      document.getElementById("tenant-name").textContent =
        latest.user_name || "--";
      document.getElementById("tenant-phone").textContent =
        latest.phone_number || "--";
      document.getElementById("tenant-time").textContent =
        latest.start_time || "--";
      document.getElementById("tenant-session-status").textContent =
        latest.status || "--";
      document.getElementById("tenant-session-id").textContent =
        latest.session_id ? latest.session_id.slice(0, 12) + "..." : "--";

      if (latest.status === "ACTIVE" || latest.status === "PENDING") {
        badgeEl.textContent = "Đang sử dụng";
        badgeEl.className = "tenant-badge";
      } else {
        badgeEl.textContent = "Đã kết thúc";
        badgeEl.className = "tenant-badge completed";
      }
    } else {
      document.getElementById("tenant-name").textContent = "--";
      document.getElementById("tenant-phone").textContent = "--";
      document.getElementById("tenant-time").textContent = "--";
      document.getElementById("tenant-session-status").textContent = "--";
      document.getElementById("tenant-session-id").textContent = "--";
      badgeEl.textContent = "Chưa có dữ liệu";
      badgeEl.className = "tenant-badge empty";
    }
  } catch (error) {
    console.error("Lỗi lấy trạng thái tủ:", error);
  }
}

async function fetchLogs() {
  try {
    const res = await fetch("/api/admin/logs");
    const logs = await res.json();
    const tbody = document.getElementById("logs-body");

    if (!Array.isArray(logs) || logs.length === 0) {
      tbody.innerHTML =
        '<tr><td colspan="5">Chưa có nhật ký sự kiện.</td></tr>';
      return;
    }

    tbody.innerHTML = logs
      .map(
        (log) => `
      <tr>
        <td>${log.timestamp || "--"}</td>
        <td>${log.actor || "--"}</td>
        <td>${log.action || "--"}</td>
        <td>${log.result || "--"}</td>
        <td>${log.session_id ? log.session_id.slice(0, 8) + "..." : "--"}</td>
      </tr>
    `,
      )
      .join("");
  } catch (error) {
    console.error("Lỗi tải nhật ký:", error);
  }
}

// Xử lý nút Mở khóa khẩn cấp (không cần nhập mật khẩu vì sẽ chặn bằng trang Login sau)
document
  .getElementById("btn-emergency-unlock")
  .addEventListener("click", async () => {
    const reason = prompt(
      "Nhập lý do mở khóa khẩn cấp (để lưu vào nhật ký):",
      "Hỗ trợ khách mở cửa",
    );
    if (reason === null) return; // Người dùng bấm Cancel

    try {
      const res = await fetch("/api/admin/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() || "ADMIN_UNLOCK" }),
      });
      const result = await res.json();
      alert(result.message || result.error);
      fetchAdminStatus();
      fetchLogs();
    } catch (err) {
      alert("Lỗi kết nối máy chủ khi phát lệnh mở khẩn cấp.");
    }
  });

// Xử lý nút Thu hồi tủ (RESET_USER)
document
  .getElementById("btn-revoke-locker")
  .addEventListener("click", async () => {
    const confirmed = confirm(
      "Xác nhận THU HỒI TỦ?\nHệ thống sẽ kết thúc phiên hiện tại, gửi lệnh xóa dữ liệu khuôn mặt (RESET_USER) và đưa tủ về trạng thái AVAILABLE.",
    );
    if (!confirmed) return;

    try {
      const res = await fetch("/api/admin/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "ADMIN_REVOKE" }),
      });
      const result = await res.json();
      alert(result.message || result.error);
      fetchAdminStatus();
      fetchLogs();
    } catch (err) {
      alert("Lỗi kết nối máy chủ khi thu hồi tủ.");
    }
  });

document
  .getElementById("btn-refresh-logs")
  .addEventListener("click", fetchLogs);

// Tải dữ liệu lần đầu và tự động cập nhật mỗi 3 giây
fetchAdminStatus();
fetchLogs();
setInterval(fetchAdminStatus, 3000);
