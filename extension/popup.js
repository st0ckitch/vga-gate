// Opened by a click on the toolbar button, which is also what lets it read this one tab ("activeTab").
//
// What it does: reads the title and visible text of the tab, shows what it found so the person can correct it,
// and opens Auction Desk with those fields. Auction Desk checks everything again when the lot is saved.
//
// What it never does: read cookies or passwords, press anything on the page, place a bid, send a request
// to an auction, or run on a page the person did not open and click on.

const LABELS = { lotNumber: "Lot / stock no.", vin: "VIN", year: "Year", make: "Make", model: "Model", engineCc: "Engine, cm³", fuel: "Fuel", odometer: "Odometer", primaryDamage: "Damage", titleType: "Title", state: "State", yardName: "Yard" };
const box = document.getElementById("fields");
const statusLine = document.getElementById("status");
let address = "";

for (const [key, label] of Object.entries(LABELS)) {
  const row = document.createElement("label");
  row.textContent = label;
  const input = document.createElement("input");
  input.name = key;
  row.append(input);
  box.append(row);
}

async function read() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url || !/^https?:\/\//.test(tab.url)) {
    statusLine.textContent = "Open a lot page first.";
    return;
  }
  address = tab.url;
  const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => ({ title: document.title, text: document.body.innerText.slice(0, 100000) }) });
  const lot = globalThis.parseLot(res.result.title, res.result.text);
  for (const input of box.querySelectorAll("input")) input.value = lot[input.name] || "";
  const n = Object.keys(lot).length;
  statusLine.textContent = n ? `Found ${n} of ${Object.keys(LABELS).length}. Check them before you send.` : "Nothing recognised. You can type the details.";
}
read().catch(() => (statusLine.textContent = "This page cannot be read. You can type the details."));

document.getElementById("open").addEventListener("click", async () => {
  if (!address) return;
  const { appUrl } = await chrome.storage.sync.get({ appUrl: "" });
  const base = String(appUrl || globalThis.DEFAULT_APP).replace(/\/+$/, "");
  const q = new URLSearchParams({ address: address.slice(0, 500) });
  for (const input of box.querySelectorAll("input")) if (input.value.trim()) q.set(input.name, input.value.trim());
  await chrome.tabs.create({ url: `${base}/lots/find?${q}` });
});
