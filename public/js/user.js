// Biến lưu phiên làm việc hiện tại
let currentSessionId = localStorage.getItem("current_session_id") || null;

// 1. Thăm dò (Polling) trạng thái tủ từ Backend mỗi 2 giây
async function fetchLockerStatus() {
  try {
    const res = await fetch("/api/locker/status");
    const data = await res.json();

    const stateElem = document.getElementById("locker-state");
    const doorElem = document.getElementById("door-status");
    const btnRegister = document.getElementById("btn-register");

    stateElem.innerText = data.current_state;
    doorElem.innerText = data.door_status;

    if (data.current_state === "AVAILABLE") {
      stateElem.className = "status status-available";
      btnRegister.disabled = false;
    } else {
      stateElem.className = "status status-busy";
      btnRegister.disabled = true; // Chặn đăng ký khi tủ bận/đang có người
    }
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
      msgBox.innerHTML = `<div class="alert alert-info">${result.message}</div>`;
    } else {
      alert(result.error || "Đăng ký thất bại!");
    }
  } catch (err) {
    alert("Không thể kết nối đến máy chủ.");
  }
}

// 3. Người dùng bấm xác nhận "Đã lấy hết đồ" khi trả tủ
async function handleConfirmEmpty() {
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
    alert(result.message || "Đã gửi xác nhận!");
  } catch (err) {
    alert("Lỗi gửi xác nhận.");
  }
}

// Chạy vòng lặp cập nhật trạng thái
setInterval(fetchLockerStatus, 2000);
fetchLockerStatus();
