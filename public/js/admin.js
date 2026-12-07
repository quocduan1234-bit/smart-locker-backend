// 1. Giám sát trạng thái
async function updateAdminDashboard() {
  try {
    const res = await fetch("/api/locker/status");
    const data = await res.json();
    document.getElementById("admin-locker-state").innerText =
      data.current_state;
    document.getElementById("admin-door-status").innerText = data.door_status;
    document.getElementById("admin-device-status").innerText =
      data.device_status;
  } catch (err) {
    console.error("Lỗi tải trạng thái:", err);
  }
}

// 2. Mở khóa khẩn cấp
async function handleAdminUnlock() {
  const adminKey = document.getElementById("admin-key").value;
  const reason = document.getElementById("unlock-reason").value;

  if (!adminKey) {
    alert("Vui lòng nhập mật khẩu Admin!");
    return;
  }

  try {
    const res = await fetch("/api/admin/unlock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ admin_key: adminKey, reason: reason }),
    });
    const result = await res.json();

    if (res.ok) {
      alert(result.message);
      fetchLogs();
    } else {
      alert(result.error || "Mở khóa thất bại!");
    }
  } catch (err) {
    alert("Lỗi kết nối.");
  }
}

// 3. Lấy lịch sử sự kiện từ SQLite
async function fetchLogs() {
  try {
    const res = await fetch("/api/admin/logs");
    const logs = await res.json();
    const tbody = document.getElementById("logs-body");

    tbody.innerHTML = logs
      .map(
        (log) => `
      <tr>
        <td>${new Date(log.timestamp).toLocaleTimeString()}</td>
        <td>${log.actor}</td>
        <td>${log.action}</td>
        <td>${log.result}</td>
        <td><small>${log.session_id ? log.session_id.substring(0, 8) + "..." : "N/A"}</small></td>
      </tr>
    `,
      )
      .join("");
  } catch (err) {
    console.error("Lỗi lấy log:", err);
  }
}

setInterval(updateAdminDashboard, 2000);
updateAdminDashboard();
fetchLogs();
