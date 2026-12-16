const loginForm = document.getElementById("login-form");
const usernameInput = document.getElementById("admin-username");
const passwordInput = document.getElementById("admin-password");
const errorBox = document.getElementById("login-error");
const btnLogin = document.getElementById("btn-login");

function showError(message) {
  errorBox.textContent = message;
  errorBox.classList.add("show");
}

function hideError() {
  errorBox.textContent = "";
  errorBox.classList.remove("show");
}

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideError();

  const username = usernameInput.value.trim();
  const password = passwordInput.value;

  if (!username || !password) {
    showError("Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.");
    return;
  }

  btnLogin.disabled = true;
  btnLogin.querySelector("span").textContent = "Đang xác thực...";

  try {
    const res = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });

    const data = await res.json();

    if (!res.ok) {
      showError(data.error || "Sai tài khoản hoặc mật khẩu.");
      btnLogin.disabled = false;
      btnLogin.querySelector("span").textContent = "Đăng nhập hệ thống";
      return;
    }

    // Đăng nhập thành công -> chuyển vào bảng điều khiển Admin
    window.location.href = "/admin";
  } catch (err) {
    showError("Không thể kết nối tới máy chủ. Vui lòng thử lại.");
    btnLogin.disabled = false;
    btnLogin.querySelector("span").textContent = "Đăng nhập hệ thống";
  }
});
