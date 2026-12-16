// Auction Desk helper.
//
// What it does: when the person clicks the toolbar button, it takes the ADDRESS of the
// current tab and opens Auction Desk with it. Auction Desk finds the lot number in the address.
//
// What it never does: it has no content script, so it cannot read or change any page.
// It asks for no host permission, so it cannot send a request to any site.
// It does nothing until the button is clicked ("activeTab").

const DEFAULT_APP = "http://localhost:3000";

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab || !tab.url || !/^https:\/\//.test(tab.url)) return;
  const { appUrl } = await chrome.storage.sync.get({ appUrl: DEFAULT_APP });
  const base = String(appUrl || DEFAULT_APP).replace(/\/+$/, "");
  await chrome.tabs.create({ url: `${base}/lots/find?address=${encodeURIComponent(tab.url)}` });
});
