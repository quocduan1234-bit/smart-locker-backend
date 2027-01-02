// ============================================================================
// SMART LOCKER - UNIFIED SPA SCRIPT (User + Login + Admin)
// ============================================================================

const ADMIN_SESSION_FLAG = "smart_locker_admin_logged_in";

// Trạng thái dùng chung
let currentView = "view-user";
let currentSessionId = localStorage.getItem("current_session_id") || null;
let lastLockerState = null;
let wasDoorOverdue = false;
let wasOverdue24h = false;

// Cờ chống gọi chồng chéo / bấm đúp
let isFetchingStatus = false;
let isSubmittingRegister = false;
let isSubmittingReturn = false;

// ============================================================================
// 1. HÀM TIỆN ÍCH & ĐIỀU HƯỚNG 3 MÀN HÌNH (SPA)
// ============================================================================

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isAdminLoggedIn() {
  return sessionStorage.getItem(ADMIN_SESSION_FLAG) === "1";
}

function showView(viewId) {
  document.querySelectorAll(".page-view").forEach((el) => {
    el.style.display = "none";
  });

  const target = document.getElementById(viewId);
  if (target) {
    target.style.display = "block";
    currentView = viewId;
  }

  if (viewId === "view-user") {
    document.title = "Smart Locker - Locker 01";
  } else if (viewId === "view-login") {
    document.title = "Đăng nhập Quản trị viên - Smart Locker";
    hideLoginError();
    const userInput = document.getElementById("admin-username");
    if (userInput) userInput.focus();
  } else if (viewId === "view-admin") {
    document.title = "Smart Locker - Quản trị viên";
  }

  window.scrollTo({ top: 0, behavior: "instant" });
}

function openAdminArea() {
  if (isAdminLoggedIn()) {
    showView("view-admin");
    fetchUnifiedStatus();
    fetchLogs();
  } else {
    showView("view-login");
  }
}

async function handleLogout() {
  sessionStorage.removeItem(ADMIN_SESSION_FLAG);
  try {
    await fetch("/api/admin/logout", { method: "POST" });
  } catch (_) {
    // Bỏ qua nếu server chưa khai báo route /api/admin/logout
  }
  showView("view-user");
}

function isUnauthorizedResponse(res) {
  const contentType = res.headers.get("content-type") || "";
  return (
    res.status === 401 ||
    res.status === 403 ||
    res.redirected ||
    !contentType.includes("application/json")
  );
}

function requireAdminRelogin(message) {
  sessionStorage.removeItem(ADMIN_SESSION_FLAG);
  showView("view-login");
  if (message) showLoginError(message);
}

// ============================================================================
// 2. BANNER CẢNH BÁO (Khóa đúng container từng màn hình)
// ============================================================================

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
      document.querySelector("#view-user .container") ||
      document.getElementById("view-user");
    if (container) container.prepend(banner);
  }

  banner.textContent = `CẢNH BÁO: Cửa tủ đã mở quá ${durationSec} giây! Vui lòng đóng cửa tủ ngay sau khi lấy/cất đồ.`;
  banner.style.display = "block";
}

function renderAdminDoorWarningBanner(isOverdue, durationSec) {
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
      document.querySelector("#view-admin .container") ||
      document.getElementById("view-admin");
    if (container) container.prepend(banner);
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
      document.querySelector("#view-admin .container") ||
      document.getElementById("view-admin");
    if (container) container.prepend(banner);
  }

  banner.textContent = `CẢNH BÁO QUÁ HẠN: Tủ đã quá ${overdueHours} giờ chưa mở (vượt mốc 24 giờ). Quyền sử dụng và dữ liệu khuôn mặt vẫn được giữ nguyên.`;
  banner.style.display = "block";
}

// ============================================================================
// 3. CẬP NHẬT GIAO DIỆN NGƯỜI DÙNG (#view-user)
// ============================================================================

function updateUserUI(data) {
  const stateElem = document.getElementById("locker-state");
  const doorElem = document.getElementById("door-status");
  const btnRegister = document.getElementById("btn-register");
  const btnReturn = document.getElementById("btn-confirm-empty");
  const returnHint = document.getElementById("return-hint");
  const topBadge = document.querySelector("#view-user .badge-ready");
  const msgBox = document.getElementById("message-box");

  const currentState = data.current_state || "--";
  const doorStatusText = data.door_status || "--";
  const isOwner = Boolean(data.is_session_owner);
  const isDeviceOnline =
    String(data.device_status || "").toLowerCase() === "online";
  const isDoorOpen = ["OPEN", "OPENED"].includes(
    String(data.door_status || "").toUpperCase(),
  );
  const isOverdue = Boolean(data.door_open_overdue);
  const openSec = Number(data.open_duration_sec) || 0;
  const isAvailable = currentState === "AVAILABLE";

  if (stateElem) {
    stateElem.textContent = currentState;
    stateElem.className = isAvailable
      ? "status status-available"
      : "status status-busy";
  }

  // Cập nhật trạng thái cửa + cảnh báo mở lâu quá 30 giây
  if (doorElem) {
    if (isOverdue) {
      doorElem.textContent = `${doorStatusText} (${openSec}s)`;
      doorElem.style.color = "#dc2626";
    } else {
      doorElem.textContent = doorStatusText;
      doorElem.style.color = "";
    }
  }
  renderUserDoorWarning(isOverdue, openSec);

  // Huy hiệu góc trên của trang người dùng
  if (topBadge) {
    if (!isDeviceOnline) {
      topBadge.textContent = "Ngoại tuyến";
      topBadge.style.color = "#dc2626";
      topBadge.style.background = "#fef2f2";
    } else {
      topBadge.textContent = isAvailable ? "Sẵn sàng" : "Đang bận";
      topBadge.style.color = "";
      topBadge.style.background = "";
    }
  }

  // Hộp thông báo trạng thái & đếm ngược đăng ký 30 giây
  if (msgBox) {
    if (currentState === "REGISTERING") {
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
      isAvailable &&
      Boolean(currentSessionId)
    ) {
      msgBox.style.display = "block";
      msgBox.dataset.type = "error";
      msgBox.innerHTML =
        '<div class="alert" style="background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;">Đăng ký không thành công hoặc đã hết thời gian (30s). Tủ đã sẵn sàng, vui lòng thử lại.</div>';
    } else if (
      lastLockerState === "REGISTERING" &&
      currentState === "OCCUPIED" &&
      isOwner
    ) {
      msgBox.style.display = "block";
      msgBox.dataset.type = "success";
      msgBox.innerHTML =
        '<div class="alert alert-info" style="background:#f0fdf4;color:#15803d;border:1px solid #bbf7d0;">Đăng ký khuôn mặt thành công! Tủ đã được cấp quyền cho bạn.</div>';
    } else if (currentState === "OCCUPIED" || currentState === "RETURNING") {
      if (
        msgBox.dataset.type !== "success" &&
        msgBox.dataset.type !== "returning"
      ) {
        msgBox.style.display = "none";
      }
    } else if (isAvailable) {
      msgBox.style.display = "block";
      if (!isDeviceOnline) {
        msgBox.dataset.type = "offline";
        msgBox.innerHTML =
          '<div class="alert" style="background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;">Thiết bị đang ngoại tuyến (offline). Tạm thời không thể đăng ký mới.</div>';
      } else if (isDoorOpen) {
        msgBox.dataset.type = "door-open";
        msgBox.innerHTML =
          '<div class="alert" style="background:#fffbeb;color:#b45309;border:1px solid #fde68a;">Cửa tủ đang mở. Vui lòng đóng kín cửa trước khi đăng ký.</div>';
      } else if (msgBox.dataset.type !== "error") {
        msgBox.dataset.type = "ready";
        msgBox.innerHTML =
          '<div class="alert alert-info">Tủ đang sẵn sàng. Vui lòng đăng ký để bắt đầu gửi đồ.</div>';
      }
    }
  }

  // Tự động xóa phiên cũ trên trình duyệt nếu tủ đã về AVAILABLE
  if (isAvailable && currentSessionId) {
    currentSessionId = null;
    localStorage.removeItem("current_session_id");
  }

  // Cập nhật nút Đăng ký (không ghi đè khi đang gửi request)
  if (btnRegister && !isSubmittingRegister) {
    const canRegister = isDeviceOnline && isAvailable && !isDoorOpen;
    btnRegister.disabled = !canRegister;

    if (!isDeviceOnline) {
      btnRegister.textContent = "Tủ đang ngoại tuyến (offline)";
    } else if (!isAvailable) {
      btnRegister.textContent = "Tủ hiện đang bận";
    } else if (isDoorOpen) {
      btnRegister.textContent = "Vui lòng đóng cửa tủ trước";
    } else {
      btnRegister.textContent = "Gửi yêu cầu đăng ký →";
    }
  }

  // Cập nhật nút Xác nhận trả tủ theo Luồng A
  if (btnReturn && !isSubmittingReturn) {
    const canConfirmReturn =
      isDeviceOnline && currentState === "OCCUPIED" && isOwner && isDoorOpen;

    btnReturn.disabled = !canConfirmReturn;

    if (returnHint) {
      if (canConfirmReturn) {
        returnHint.textContent =
          "Cửa đang mở – Sau khi lấy hết đồ, bấm xác nhận rồi đóng cửa để hoàn tất.";
      } else if (!isDeviceOnline) {
        returnHint.textContent =
          "Thiết bị đang ngoại tuyến (offline), tạm thời không thể xác nhận trả tủ qua Web.";
      } else if (isAvailable) {
        returnHint.textContent =
          "Tủ đang trống, chưa có phiên thuê nào cần trả.";
      } else if (currentState === "REGISTERING") {
        returnHint.textContent = "Tủ đang trong quá trình đăng ký khuôn mặt.";
      } else if (currentState === "RETURNING") {
        returnHint.textContent =
          "Đã ghi nhận xác nhận. Vui lòng đóng cửa tủ để hoàn tất trả tủ.";
      } else if (!isOwner) {
        returnHint.textContent =
          "Chỉ thiết bị đã đăng ký phiên này mới có thể xác nhận trả tủ.";
      } else {
        returnHint.textContent =
          "Bước 1: Nhấn nút trên tủ và quét khuôn mặt để mở cửa lấy hết đồ trước.";
      }
    }
  }

  lastLockerState = currentState;
}

// Gửi yêu cầu đăng ký gửi đồ
async function handleRegister() {
  const userName = document.getElementById("user-name").value.trim();
  const phoneNumber = document.getElementById("phone-number").value.trim();
  const msgBox = document.getElementById("message-box");
  const btnRegister = document.getElementById("btn-register");

  if (!userName || !phoneNumber) {
    alert("Vui lòng nhập đầy đủ thông tin!");
    return;
  }

  isSubmittingRegister = true;
  if (btnRegister) {
    btnRegister.disabled = true;
    btnRegister.textContent = "Đang gửi yêu cầu...";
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
        msgBox.innerHTML = `<div class="alert alert-info">${escapeHtml(result.message)}</div>`;
      }
    } else {
      alert(result.error || "Đăng ký thất bại!");
    }
  } catch (err) {
    alert("Không thể kết nối đến máy chủ.");
  } finally {
    isSubmittingRegister = false;
    fetchUnifiedStatus();
  }
}

// Người dùng bấm xác nhận "Đã lấy hết đồ" khi trả tủ (Luồng A)
async function handleConfirmEmpty() {
  const msgBox = document.getElementById("message-box");
  const btnReturn = document.getElementById("btn-confirm-empty");

  if (!currentSessionId) {
    alert("Không tìm thấy phiên làm việc hiện tại.");
    return;
  }

  isSubmittingReturn = true;
  if (btnReturn) {
    btnReturn.disabled = true;
    btnReturn.textContent = "Đang gửi xác nhận...";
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
        msgBox.innerHTML = `<div class="alert alert-info">${escapeHtml(result.message)}</div>`;
      }
      alert(
        result.message || "Đã gửi xác nhận! Vui lòng đóng cửa để hoàn tất.",
      );
    } else {
      alert(result.error || "Không thể xác nhận trả tủ.");
    }
  } catch (err) {
    alert("Lỗi gửi xác nhận.");
  } finally {
    isSubmittingReturn = false;
    if (btnReturn) btnReturn.textContent = "Đã lấy hết đồ";
    fetchUnifiedStatus();
  }
}

// ============================================================================
// 4. XỬ LÝ ĐĂNG NHẬP QUẢN TRỊ VIÊN (#view-login)
// ============================================================================

function showLoginError(message) {
  const errorBox = document.getElementById("login-error");
  if (!errorBox) return;
  errorBox.textContent = message;
  errorBox.classList.add("show");
}

function hideLoginError() {
  const errorBox = document.getElementById("login-error");
  if (!errorBox) return;
  errorBox.textContent = "";
  errorBox.classList.remove("show");
}

function initLoginForm() {
  const loginForm = document.getElementById("login-form");
  const usernameInput = document.getElementById("admin-username");
  const passwordInput = document.getElementById("admin-password");
  const btnLogin = document.getElementById("btn-login");

  if (!loginForm || !usernameInput || !passwordInput || !btnLogin) return;

  const btnLoginLabel = btnLogin.querySelector("span");

  const resetLoginButton = () => {
    btnLogin.disabled = false;
    if (btnLoginLabel) btnLoginLabel.textContent = "Đăng nhập hệ thống";
  };

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideLoginError();

    const username = usernameInput.value.trim();
    const password = passwordInput.value;

    if (!username || !password) {
      showLoginError("Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.");
      return;
    }

    btnLogin.disabled = true;
    if (btnLoginLabel) btnLoginLabel.textContent = "Đang xác thực...";

    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        showLoginError(data.error || "Sai tài khoản hoặc mật khẩu.");
        resetLoginButton();
        return;
      }

      // Đăng nhập thành công -> lưu phiên và chuyển sang giao diện Admin (SPA)
      sessionStorage.setItem(ADMIN_SESSION_FLAG, "1");
      passwordInput.value = "";
      resetLoginButton();

      showView("view-admin");
      fetchUnifiedStatus();
      fetchLogs();
    } catch (err) {
      showLoginError("Không thể kết nối tới máy chủ. Vui lòng thử lại.");
      resetLoginButton();
    }
  });
}

// ============================================================================
// 5. CẬP NHẬT & ĐIỀU KHIỂN GIAO DIỆN QUẢN TRỊ (#view-admin)
// ============================================================================

function updateAdminUI(data) {
  const stateEl = document.getElementById("admin-locker-state");
  const doorEl = document.getElementById("admin-door-status");
  const deviceEl = document.getElementById("admin-device-status");
  const headerBadge = document.getElementById("headerDeviceBadge");

  const isOnline = String(data.device_status || "").toLowerCase() === "online";

  // 1. Khối trạng thái gộp (Tủ, Cửa, Kết nối)
  if (stateEl) {
    stateEl.textContent = data.current_state || "--";
    stateEl.className = "status-item-val";
    if (data.current_state === "AVAILABLE") stateEl.classList.add("green");
    else if (data.current_state === "RETURNING") stateEl.classList.add("amber");
    else stateEl.classList.add("blue");
  }

  if (deviceEl) {
    deviceEl.textContent = data.device_status || "--";
    deviceEl.className = "status-item-val";
    if (isOnline) {
      deviceEl.classList.add("green");
      deviceEl.style.color = "";
    } else {
      deviceEl.style.color = "#dc2626";
    }
  }

  // Huy hiệu Trực tuyến / Ngoại tuyến ở thanh tiêu đề
  if (headerBadge) {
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

  // Cảnh báo quên đóng cửa quá 30 giây
  const isOverdue = Boolean(data.door_open_overdue);
  const openSec = Number(data.open_duration_sec) || 0;

  if (doorEl) {
    if (isOverdue) {
      doorEl.textContent = `${data.door_status || "--"} (${openSec}s)`;
      doorEl.style.color = "#dc2626";
    } else {
      doorEl.textContent = data.door_status || "--";
      doorEl.style.color = "";
    }
  }

  renderAdminDoorWarningBanner(isOverdue, openSec);

  if (isOverdue && !wasDoorOverdue && currentView === "view-admin") {
    fetchLogs();
  }
  wasDoorOverdue = isOverdue;

  // Cảnh báo quá hạn 24 giờ không mở tủ (chỉ hiện trên Admin)
  const isOverdue24h = Boolean(data.is_overdue_24h);
  const overdueHours = Number(data.overdue_hours) || 0;

  renderOverdue24hBanner(isOverdue24h, overdueHours);

  if (isOverdue24h && !wasOverdue24h && currentView === "view-admin") {
    fetchLogs();
  }
  wasOverdue24h = isOverdue24h;

  // 2. Bảng thông tin người dùng gần nhất
  const latest = data.latest_session;
  const badgeEl = document.getElementById("tenant-status-badge");
  const tenantNameEl = document.getElementById("tenant-name");
  const tenantPhoneEl = document.getElementById("tenant-phone");
  const tenantTimeEl = document.getElementById("tenant-time");
  const tenantStatusEl = document.getElementById("tenant-session-status");
  const tenantIdEl = document.getElementById("tenant-session-id");

  if (latest) {
    if (tenantNameEl) tenantNameEl.textContent = latest.user_name || "--";
    if (tenantPhoneEl) tenantPhoneEl.textContent = latest.phone_number || "--";
    if (tenantTimeEl) tenantTimeEl.textContent = latest.start_time || "--";
    if (tenantStatusEl) tenantStatusEl.textContent = latest.status || "--";
    if (tenantIdEl) {
      tenantIdEl.textContent = latest.session_id
        ? latest.session_id.slice(0, 12) + "..."
        : "--";
    }

    if (badgeEl) {
      if (latest.status === "ACTIVE") {
        badgeEl.textContent = "Đang sử dụng";
        badgeEl.className = "tenant-badge";
      } else if (latest.status === "PENDING") {
        badgeEl.textContent = "Đang đăng ký";
        badgeEl.className = "tenant-badge";
      } else {
        badgeEl.textContent = "Đã kết thúc";
        badgeEl.className = "tenant-badge completed";
      }
    }
  } else {
    if (tenantNameEl) tenantNameEl.textContent = "--";
    if (tenantPhoneEl) tenantPhoneEl.textContent = "--";
    if (tenantTimeEl) tenantTimeEl.textContent = "--";
    if (tenantStatusEl) tenantStatusEl.textContent = "--";
    if (tenantIdEl) tenantIdEl.textContent = "--";
    if (badgeEl) {
      badgeEl.textContent = "Chưa có dữ liệu";
      badgeEl.className = "tenant-badge empty";
    }
  }
}

async function fetchLogs() {
  const tbody = document.getElementById("logs-body");
  if (!tbody) return;

  try {
    const res = await fetch("/api/admin/logs");

    if (isUnauthorizedResponse(res)) {
      requireAdminRelogin("Phiên quản trị đã hết hạn. Vui lòng đăng nhập lại.");
      return;
    }

    const logs = await res.json();

    if (!Array.isArray(logs) || logs.length === 0) {
      tbody.innerHTML =
        '<tr><td colspan="5">Chưa có nhật ký sự kiện.</td></tr>';
      return;
    }

    tbody.innerHTML = logs
      .map(
        (log) => `
      <tr>
        <td>${escapeHtml(log.timestamp || "--")}</td>
        <td>${escapeHtml(log.actor || "--")}</td>
        <td>${escapeHtml(log.action || "--")}</td>
        <td>${escapeHtml(log.result || "--")}</td>
        <td>${escapeHtml(log.session_id ? log.session_id.slice(0, 8) + "..." : "--")}</td>
      </tr>`,
      )
      .join("");
  } catch (error) {
    console.error("Lỗi tải nhật ký:", error);
  }
}

function initAdminActions() {
  // Nút Mở khóa khẩn cấp
  const btnUnlock = document.getElementById("btn-emergency-unlock");
  if (btnUnlock) {
    btnUnlock.addEventListener("click", async () => {
      const reason = prompt(
        "Nhập lý do mở khóa khẩn cấp (để lưu vào nhật ký):",
        "Hỗ trợ khách mở cửa",
      );
      if (reason === null) return;

      try {
        const res = await fetch("/api/admin/unlock", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: reason.trim() || "ADMIN_UNLOCK" }),
        });

        if (isUnauthorizedResponse(res)) {
          requireAdminRelogin(
            "Phiên quản trị đã hết hạn. Vui lòng đăng nhập lại.",
          );
          return;
        }

        const result = await res.json();
        alert(result.message || result.error || "Đã xử lý lệnh mở khóa.");
        fetchUnifiedStatus();
        fetchLogs();
      } catch (err) {
        alert("Lỗi kết nối máy chủ khi phát lệnh mở khẩn cấp.");
      }
    });
  }

  // Nút Thu hồi tủ (RESET_USER)
  const btnRevoke = document.getElementById("btn-revoke-locker");
  if (btnRevoke) {
    btnRevoke.addEventListener("click", async () => {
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

        if (isUnauthorizedResponse(res)) {
          requireAdminRelogin(
            "Phiên quản trị đã hết hạn. Vui lòng đăng nhập lại.",
          );
          return;
        }

        const result = await res.json();
        alert(result.message || result.error || "Đã xử lý lệnh thu hồi tủ.");
        fetchUnifiedStatus();
        fetchLogs();
      } catch (err) {
        alert("Lỗi kết nối máy chủ khi thu hồi tủ.");
      }
    });
  }

  // Nút Làm mới nhật ký
  const btnRefreshLogs = document.getElementById("btn-refresh-logs");
  if (btnRefreshLogs) {
    btnRefreshLogs.addEventListener("click", fetchLogs);
  }
}

// ============================================================================
// 6. VÒNG LẶP ĐỒNG BỘ CHUNG & KHỞI TẠO ỨNG DỤNG
// ============================================================================

async function fetchUnifiedStatus() {
  if (isFetchingStatus) return;
  isFetchingStatus = true;

  try {
    const url = currentSessionId
      ? `/api/locker/status?session_id=${encodeURIComponent(currentSessionId)}`
      : "/api/locker/status";

    const res = await fetch(url);
    if (!res.ok) return;

    const data = await res.json();
    updateUserUI(data);
    updateAdminUI(data);
  } catch (err) {
    console.error("Lỗi lấy trạng thái tủ:", err);
  } finally {
    isFetchingStatus = false;
  }
}

function initApp() {
  initLoginForm();
  initAdminActions();

  // Mở đúng màn hình theo đường dẫn (mặc định là trang người dùng)
  const pathname = window.location.pathname;
  if (pathname === "/admin") {
    openAdminArea();
  } else if (pathname === "/login") {
    showView("view-login");
  } else {
    showView("view-user");
  }

  // 1 vòng lặp duy nhất (1 giây/lần để đếm ngược 30s mượt)
  fetchUnifiedStatus();
  setInterval(fetchUnifiedStatus, 1000);
}

initApp();
