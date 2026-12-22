// Turns the visible text of a lot page into fields. Pure text work: no page access, no requests.
// It looks for "Label: value" or a label with its value on the next line. What it cannot find stays empty.
globalThis.parseLot = function parseLot(title, text) {
  const lines = String(text).split(/[\n\t]+/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const isLabel = (l) => /:$/.test(l);
  const after = (label) => {
    for (let i = 0; i < lines.length; i++) {
      const m = new RegExp("^(?:" + label + ")\\s*(?:\\([^)]*\\))?\\s*(:?)\\s*(.*)$", "i").exec(lines[i]);
      if (!m) continue;
      if (m[2]) {
        if (m[1]) return m[2]; // "Label: value"
        continue; // a sentence that only starts with the same word
      }
      const next = lines[i + 1];
      if (next && !isLabel(next)) return next;
    }
    return "";
  };
  const out = {};
  const put = (k, v) => {
    if (v && !/^(n\/?a|unknown|not available|--?)$/i.test(v)) out[k] = String(v).slice(0, 100);
  };

  // a VIN: 17 characters without I, O, Q. The last ones may be hidden with stars.
  const vin = /\b[A-HJ-NPR-Z0-9]{11}(?:[A-HJ-NPR-Z0-9]{6}|\*{6})(?![A-Z0-9*])/;
  const found = vin.exec(after("VIN(?: number)?").toUpperCase()) || lines.map((l) => vin.exec(l)).find((m) => m && /\d/.test(m[0]) && /[A-Z]/.test(m[0]));
  if (found) put("vin", found[0]);

  // "2021 KIA SOUL LX": from the title of the tab, else the first line that looks like it
  const car = /\b((?:19|20)\d{2})\s+([A-Za-z][A-Za-z-]+)\s+([A-Za-z0-9][A-Za-z0-9-]*)/;
  const c = car.exec(String(title)) || lines.slice(0, 80).map((l) => car.exec(l)).find((m) => m && m.index === 0);
  if (c) {
    put("year", c[1]);
    put("make", c[2].toUpperCase());
    put("model", c[3].toUpperCase());
  }

  const litres = /(\d{1,2}\.\d)\s*L/i.exec(after("Engine(?: type)?"));
  if (litres) put("engineCc", String(Math.round(Number(litres[1]) * 1000)));
  put("fuel", after("Fuel(?: type)?").toUpperCase());
  const odo = /\d[\d,]*/.exec(after("Odometer"));
  if (odo) put("odometer", odo[0].replace(/,/g, ""));
  put("primaryDamage", after("Primary damage"));

  // "TX - Salvage certificate", or a sale document written in full
  const doc = after("Title code|Title type|Title/Sale doc|Title");
  const d = /^([A-Z]{2})\s*-\s*(.+)$/.exec(doc);
  put("titleType", d ? d[2] : doc);

  // "TX - Houston", "Houston (TX)" or "Houston, TX"
  const place = after("Sale location|Location|Selling branch|Vehicle location|Branch");
  const p = /^([A-Z]{2})\s*-\s*(.+)$/.exec(place);
  const q = /^(.+?)\s*[(,]\s*([A-Z]{2})\)?$/.exec(place);
  if (p) {
    put("state", p[1]);
    put("yardName", p[2]);
  } else if (q) {
    put("state", q[2]);
    put("yardName", q[1]);
  } else put("yardName", place);

  const lot = /[A-Z0-9-]{4,20}/i.exec(after("Lot number|Lot #|Lot|Stock number|Stock #|Stock"));
  if (lot && /\d/.test(lot[0])) put("lotNumber", lot[0]);
  return out;
};
