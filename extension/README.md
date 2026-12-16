# Auction Desk helper (optional)

A toolbar button. On click it reads the address of the current tab and opens that lot in Auction Desk.

- Permissions: `activeTab` (the address of the tab, only when you click) and `storage` (to remember the address of your Auction Desk).
- No content scripts. It cannot read or change a page.
- No host permissions. It cannot send a request to any site, auction sites included.

Install for testing: open `chrome://extensions`, switch on "Developer mode", choose "Load unpacked" and pick this folder. Then open the helper's options and enter the address of your Auction Desk.

The app side is the page `/lots/find`. It can be switched off in Settings ("Browser helper").
