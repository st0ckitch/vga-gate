const input = document.getElementById("appUrl");
const status = document.getElementById("status");
chrome.storage.sync.get({ appUrl: "" }).then(({ appUrl }) => (input.value = appUrl || globalThis.DEFAULT_APP));
document.getElementById("save").addEventListener("click", async () => {
  const value = input.value.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s/]+/.test(value)) {
    status.textContent = "Enter the full address, starting with https://";
    return;
  }
  await chrome.storage.sync.set({ appUrl: value });
  status.textContent = "Saved.";
});
