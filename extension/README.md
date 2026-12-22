# Auction Desk helper (optional)

A toolbar button. On click it reads the lot page that is open, shows the details it found so they can be corrected, and opens the car in Auction Desk: the existing record, or a filled-in form when the lot is new.

- Permissions: `activeTab` and `scripting` (read the one tab, only when you click) and `storage` (the address of your Auction Desk).
- No host permissions and no content scripts: it does nothing on a page until you click, and cannot send a request to any site.
- It never reads cookies or passwords, never presses anything on the page and never places a bid.
- `parse.js` was written without seeing a real auction page. Expect to adjust labels after the first try.

Install: people download it inside the app under "Browser helper", with the address of the app already filled in. For development, load this folder with "Load unpacked" at `chrome://extensions`.

It can be switched off in Settings ("Browser helper").
