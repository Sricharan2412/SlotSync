// pdf.js
// Builds a PDF for one signup list using the "pdfkit" library.
//
// The built-in PDF fonts only cover basic Latin letters, so we ship free
// Noto Sans fonts (in /fonts) for English, Hindi (Devanagari) and Tamil.
// Text is split into "runs" by script, and each run is drawn with the right font.
// If a list contains something none of the fonts can draw (for example emoji),
// we refuse to make the PDF instead of printing boxes or question marks.

const fs = require('node:fs');
const path = require('node:path');

// pdfkit/fontkit are installed with "npm install". If they're missing, the rest
// of the app still works and only the PDF download is unavailable.
let PDFDocument = null;
let fontkit = null;
try {
  PDFDocument = require('pdfkit');
  fontkit = require('fontkit');
} catch {
  // not installed
}

const FONT_DIR = path.join(__dirname, 'fonts');
const FONT_FILES = {
  latin: { regular: 'NotoSans-Regular.ttf', bold: 'NotoSans-Bold.ttf' },
  devanagari: { regular: 'NotoSansDevanagari-Regular.ttf', bold: 'NotoSansDevanagari-Bold.ttf' },
  tamil: { regular: 'NotoSansTamil-Regular.ttf', bold: 'NotoSansTamil-Bold.ttf' },
};

// Font files are read once and kept in memory.
let fonts = null;
function loadFonts() {
  if (fonts) return fonts;
  fonts = {};
  for (const [script, files] of Object.entries(FONT_FILES)) {
    const regular = fs.readFileSync(path.join(FONT_DIR, files.regular));
    const bold = fs.readFileSync(path.join(FONT_DIR, files.bold));
    fonts[script] = { regular, bold, glyphs: fontkit.create(regular) };
  }
  return fonts;
}

function isAvailable() {
  return Boolean(PDFDocument && fontkit);
}

// ---------- Splitting text by script ----------

function scriptOf(codePoint) {
  if (
    (codePoint >= 0x0900 && codePoint <= 0x097f) ||
    (codePoint >= 0xa8e0 && codePoint <= 0xa8ff) ||
    (codePoint >= 0x1cd0 && codePoint <= 0x1cff)
  ) {
    return 'devanagari';
  }
  if ((codePoint >= 0x0b80 && codePoint <= 0x0bff) || (codePoint >= 0x11fc0 && codePoint <= 0x11fff)) {
    return 'tamil';
  }
  // Spaces and zero-width joiners belong to whatever text surrounds them.
  if (codePoint === 0x20 || codePoint === 0x200c || codePoint === 0x200d) return null;
  return 'latin';
}

// "Asha आशा" -> [{ script: 'latin', text: 'Asha ' }, { script: 'devanagari', text: 'आशा' }]
function splitIntoRuns(text) {
  const runs = [];
  for (const char of text) {
    const script = scriptOf(char.codePointAt(0)) || (runs.length ? runs[runs.length - 1].script : 'latin');
    const last = runs[runs.length - 1];
    if (last && last.script === script) last.text += char;
    else runs.push({ script, text: char });
  }
  return runs;
}

// Returns the characters in the list that our fonts can't draw (e.g. ["😀"]).
function findUnsupportedCharacters(list) {
  const { latin, devanagari, tamil } = loadFonts();
  const byScript = { latin, devanagari, tamil };
  const texts = [list.title, list.description, ...list.confirmed.map((p) => p.name), ...list.waitlist.map((p) => p.name)];

  const missing = new Set();
  for (const text of texts) {
    for (const run of splitIntoRuns(text || '')) {
      for (const char of run.text) {
        const cp = char.codePointAt(0);
        if (/\s/.test(char) || cp === 0x200c || cp === 0x200d) continue;
        if (!byScript[run.script].glyphs.hasGlyphForCodePoint(cp)) missing.add(char);
      }
    }
  }
  return [...missing];
}

// ---------- Drawing ----------

const COLORS = { text: '#1f2937', muted: '#6b7280', primary: '#4f46e5', line: '#e5e7eb' };

// Each font has a different height above the baseline. Placing every run on
// the Latin font's baseline keeps mixed-script lines (e.g. "Asha आशा") aligned.
function baselineFor(size) {
  const latin = loadFonts().latin.glyphs;
  return -(latin.ascent / latin.unitsPerEm) * size;
}

// Writes text that may mix scripts, switching fonts between runs.
// Pass x and y to place it; otherwise it continues from the current position.
function writeText(doc, text, { x, y, size = 11, bold = false, color = COLORS.text, width } = {}) {
  const runs = splitIntoRuns(text);
  if (runs.length === 0) return;
  doc.fontSize(size).fillColor(color);
  runs.forEach((run, index) => {
    doc.font(`${run.script}-${bold ? 'bold' : 'regular'}`);
    const options = { width, continued: index < runs.length - 1, baseline: baselineFor(size) };
    if (index === 0 && x !== undefined) doc.text(run.text, x, y, options);
    else doc.text(run.text, options);
  });
}

// Starts a new page if there isn't room for `height` more points.
function ensureSpace(doc, height) {
  if (doc.y + height > doc.page.height - doc.page.margins.bottom) doc.addPage();
}

function writeSection(doc, heading, people, emptyText) {
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;

  // Keep a heading together with at least its first row.
  ensureSpace(doc, 60);
  doc.moveDown(1);
  writeText(doc, heading, { x: left, y: doc.y, size: 14, bold: true, color: COLORS.primary });
  doc.moveTo(left, doc.y + 2).lineTo(left + width, doc.y + 2).strokeColor(COLORS.line).stroke();
  doc.moveDown(0.6);

  if (people.length === 0) {
    writeText(doc, emptyText, { x: left, y: doc.y, color: COLORS.muted });
    return;
  }

  people.forEach((person, index) => {
    ensureSpace(doc, 24);
    const y = doc.y;
    doc.font('latin-regular').fontSize(11).fillColor(COLORS.muted);
    doc.text(`${index + 1}.`, left, y, { width: 30, align: 'right', baseline: baselineFor(11) });
    writeText(doc, person.name, { x: left + 40, y, width: width - 40 });
    doc.moveDown(0.25);
  });
}

// Creates the PDF and resolves with its bytes (a Buffer).
function createListPdf(list, shareUrl) {
  const f = loadFonts();
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 50,
      bufferPages: true, // lets us add "Page X of Y" at the end
      info: { Title: list.title, Creator: 'SlotSync' },
    });
    for (const script of Object.keys(f)) {
      doc.registerFont(`${script}-regular`, f[script].regular);
      doc.registerFont(`${script}-bold`, f[script].bold);
    }

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;

    // Header
    writeText(doc, 'SlotSync', { x: left, y: doc.y, size: 10, bold: true, color: COLORS.primary });
    doc.moveDown(0.4);
    writeText(doc, list.title, { x: left, y: doc.y, size: 22, bold: true, width });
    if (list.description) {
      doc.moveDown(0.4);
      writeText(doc, list.description, { x: left, y: doc.y, size: 11, width });
    }

    // Summary
    doc.moveDown(0.8);
    const capacityText = list.capacity
      ? `Capacity: ${list.capacity} ${list.capacity === 1 ? 'spot' : 'spots'} · ` +
        `${Math.max(list.capacity - list.confirmed.length, 0)} left`
      : 'Capacity: unlimited';
    writeText(doc, capacityText, { x: left, y: doc.y, size: 10, color: COLORS.muted, width });
    writeText(
      doc,
      `Confirmed: ${list.confirmed.length} · Waitlist: ${list.waitlist.length} · ` +
        `Exported: ${new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`,
      { x: left, y: doc.y, size: 10, color: COLORS.muted, width }
    );
    if (shareUrl) writeText(doc, `Link: ${shareUrl}`, { x: left, y: doc.y, size: 10, color: COLORS.muted, width });

    const confirmedHeading = list.capacity
      ? `Confirmed (${list.confirmed.length} / ${list.capacity})`
      : `Confirmed (${list.confirmed.length})`;
    writeSection(doc, confirmedHeading, list.confirmed, 'No one has joined yet.');
    writeSection(doc, `Waitlist (${list.waitlist.length})`, list.waitlist, 'No one is waiting.');

    // Footer with page numbers on every page.
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const bottomMargin = doc.page.margins.bottom;
      doc.page.margins.bottom = 0; // writing inside the margin would otherwise add a new page
      doc.font('latin-regular').fontSize(9).fillColor(COLORS.muted);
      doc.text(`Page ${i + 1} of ${range.count}`, left, doc.page.height - 35, {
        width,
        align: 'center',
        lineBreak: false,
      });
      doc.page.margins.bottom = bottomMargin;
    }

    doc.end();
  });
}

module.exports = { isAvailable, findUnsupportedCharacters, createListPdf };
