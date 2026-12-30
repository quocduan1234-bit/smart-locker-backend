const axios = require("axios");
require("dotenv").config();

const AIO_USERNAME = process.env.AIO_USERNAME;
const AIO_KEY = process.env.AIO_KEY;
const BASE_URL = `https://io.adafruit.com/api/v2/${AIO_USERNAME}/feeds`;

const headers = {
  "X-AIO-Key": AIO_KEY,
  "Content-Type": "application/json",
};

// Hàm gửi dữ liệu vào một feed bất kỳ
async function sendToFeed(feedKey, value) {
  try {
    const stringValue =
      typeof value === "object" ? JSON.stringify(value) : String(value);
    const response = await axios.post(
      `${BASE_URL}/${feedKey}/data`,
      {
        value: stringValue,
      },
      { headers },
    );
    return response.data;
  } catch (error) {
    console.error(
      `Lỗi gửi dữ liệu lên feed ${feedKey}:`,
      error.response?.data || error.message,
    );
    throw error;
  }
}

// Hàm đọc giá trị mới nhất từ một feed
async function getLatestFeedData(feedKey) {
  try {
    const response = await axios.get(`${BASE_URL}/${feedKey}/data/last`, {
      headers,
    });
    return response.data.value;
  } catch (error) {
    console.error(
      `Lỗi đọc dữ liệu từ feed ${feedKey}:`,
      error.response?.data || error.message,
    );
    return null;
  }
}

// Hàm đọc cả giá trị lẫn thời điểm cập nhật mới nhất từ một feed
async function getLatestFeedEntry(feedKey) {
  try {
    const response = await axios.get(`${BASE_URL}/${feedKey}/data/last`, {
      headers,
    });
    return {
      value: response.data.value,
      updated_at: response.data.updated_at || response.data.created_at,
    };
  } catch (error) {
    console.error(
      `Lỗi đọc dữ liệu từ feed ${feedKey}:`,
      error.response?.data || error.message,
    );
    return null;
  }
}

module.exports = { sendToFeed, getLatestFeedData, getLatestFeedEntry };
