import { PDFDocument, PDFFont, PDFImage, PDFPage, PDFString, StandardFonts, rgb, type RGB } from "pdf-lib";
import { BRAND_LOGO_PNG_BASE64 } from "./brand-logo.js";
import { DOCUMENTS, hasReference, type OnboardingSubmission } from "../../src/lib/onboarding/schema.js";

export interface PdfDocumentEntry {
  label: string;
  originalName: string;
  bytes: number;
  url: string;
}

export interface PdfInput {
  submission: OnboardingSubmission;
  documents: PdfDocumentEntry[];
  submittedAt: Date;
}

// ---- Design tokens -----------------------------------------------------------

const W = 595.28; // A4
const H = 841.89;
const M = 44; // page margin
const CW = W - M * 2; // content width
const FOOTER_TOP = 54;

const C = {
  brand: rgb(45 / 255, 104 / 255, 1),
  brandSoft: rgb(0.945, 0.957, 1),
  brandLine: rgb(0.82, 0.87, 1),
  ink: rgb(0.08, 0.1, 0.15),
  body: rgb(0.23, 0.25, 0.3),
  muted: rgb(0.42, 0.45, 0.51),
  faint: rgb(0.63, 0.65, 0.7),
  rule: rgb(0.89, 0.9, 0.93),
  panel: rgb(0.972, 0.976, 0.984),
  success: rgb(0.05, 0.52, 0.33),
  successSoft: rgb(0.886, 0.965, 0.925),
  neutralSoft: rgb(0.937, 0.941, 0.953),
  white: rgb(1, 1, 1),
};

const NOT_PROVIDED = "Not provided";

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
}

// ---- Text helpers -------------------------------------------------------------

/** Standard PDF fonts only cover Latin text; swap anything else for "?" instead of crashing. */
function safeText(font: PDFFont, value: string): string {
  return Array.from(value.replace(/\r?\n/g, " "))
    .map((ch) => {
      try {
        font.encodeText(ch);
        return ch;
      } catch {
        return "?";
      }
    })
    .join("");
}

function wrap(font: PDFFont, text: string, size: number, maxWidth: number): string[] {
  const words = safeText(font, text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    let rest = word; // hard-break words wider than the column (long emails, IBANs)
    while (font.widthOfTextAtSize(rest, size) > maxWidth) {
      let cut = rest.length - 1;
      while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > maxWidth) cut--;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    line = rest;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

function truncate(font: PDFFont, text: string, size: number, maxWidth: number): string {
  const safe = safeText(font, text);
  if (font.widthOfTextAtSize(safe, size) <= maxWidth) return safe;
  let end = safe.length;
  while (end > 1 && font.widthOfTextAtSize(`${safe.slice(0, end)}...`, size) > maxWidth) end--;
  return `${safe.slice(0, end)}...`;
}

const formatBytes = (n: number): string =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

const formatDate = (iso: string): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(d);
};

const formatTimestamp = (d: Date): string =>
  `${new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Karachi" }).format(d)} PKT`;

const initials = (name: string): string =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";

const roundedRectPath = (w: number, h: number, r: number): string =>
  `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`;

// ---- Renderer -----------------------------------------------------------------

interface Field {
  label: string;
  value: string;
  full?: boolean;
}

class Renderer {
  page!: PDFPage;
  y = 0;

  constructor(
    private readonly doc: PDFDocument,
    private readonly f: Fonts,
    private readonly logo: PDFImage,
    private readonly name: string,
    private readonly reference: string,
  ) {}

  text(value: string, x: number, y: number, opts: { font?: PDFFont; size?: number; color?: RGB } = {}) {
    const font = opts.font ?? this.f.regular;
    this.page.drawText(safeText(font, value), { x, y, size: opts.size ?? 10, font, color: opts.color ?? C.body });
  }

  textRight(value: string, right: number, y: number, opts: { font?: PDFFont; size?: number; color?: RGB } = {}) {
    const font = opts.font ?? this.f.regular;
    const size = opts.size ?? 10;
    this.text(value, right - font.widthOfTextAtSize(safeText(font, value), size), y, opts);
  }

  box(x: number, top: number, w: number, h: number, r: number, fill?: RGB, border?: RGB) {
    this.page.drawSvgPath(roundedRectPath(w, h, r), {
      x,
      y: top,
      color: fill,
      borderColor: border,
      borderWidth: border ? 0.75 : 0,
    });
  }

  link(rect: [number, number, number, number], url: string) {
    const annot = this.doc.context.register(
      this.doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: rect, Border: [0, 0, 0], A: { Type: "Action", S: "URI", URI: PDFString.of(url) } }),
    );
    this.page.node.addAnnot(annot);
  }

  private topBar() {
    this.page.drawRectangle({ x: 0, y: H - 5, width: W, height: 5, color: C.brand });
  }

  firstPage(submittedAt: Date) {
    this.page = this.doc.addPage([W, H]);
    this.topBar();
    this.page.drawImage(this.logo, { x: M, y: H - 70, width: 40, height: 40 });
    this.text("Tech Trailblazers Tribe", M + 52, H - 45, { font: this.f.bold, size: 13, color: C.ink });
    this.text("techtrailblazerstribe.com", M + 52, H - 58, { size: 8.5, color: C.muted });
    this.textRight("EMPLOYEE ONBOARDING", W - M, H - 36, { font: this.f.bold, size: 8, color: C.brand });
    this.textRight(`Reference ${this.reference}`, W - M, H - 50, { font: this.f.bold, size: 9, color: C.ink });
    this.textRight(`Submitted ${formatTimestamp(submittedAt)}`, W - M, H - 62, { size: 8.5, color: C.muted });
    this.page.drawLine({ start: { x: M, y: H - 84 }, end: { x: W - M, y: H - 84 }, thickness: 0.75, color: C.rule });
    this.text("Onboarding Record", M, H - 118, { font: this.f.bold, size: 22, color: C.ink });
    this.text("Personal and employment details submitted by the employee through the Tech Trailblazers Tribe onboarding portal.", M, H - 134, { size: 9, color: C.muted });
    this.y = H - 152;
  }

  private continuationPage() {
    this.page = this.doc.addPage([W, H]);
    this.topBar();
    this.page.drawImage(this.logo, { x: M, y: H - 40, width: 18, height: 18 });
    this.text(`Onboarding Record  |  ${this.name}`, M + 26, H - 34, { font: this.f.bold, size: 9, color: C.ink });
    this.textRight(`Reference ${this.reference}`, W - M, H - 34, { size: 8.5, color: C.muted });
    this.page.drawLine({ start: { x: M, y: H - 50 }, end: { x: W - M, y: H - 50 }, thickness: 0.75, color: C.rule });
    this.y = H - 72;
  }

  ensure(height: number) {
    if (this.y - height < FOOTER_TOP + 12) this.continuationPage();
  }

  summaryCard(s: OnboardingSubmission, docCount: number, sectionsDone: number) {
    const h = 84;
    const top = this.y;
    this.box(M, top, CW, h, 10, C.brandSoft, C.brandLine);
    this.page.drawCircle({ x: M + 40, y: top - h / 2, size: 22, color: C.brand });
    const ini = initials(s.fullName);
    const iniW = this.f.bold.widthOfTextAtSize(ini, 14);
    this.text(ini, M + 40 - iniW / 2, top - h / 2 - 5, { font: this.f.bold, size: 14, color: C.white });

    const statW = 88;
    const statsLeft = W - M - 14 - statW * 3;
    const nameMax = statsLeft - (M + 76) - 12;
    // Shrink long names to fit (down to 11pt) before ever truncating them.
    let nameSize = 15;
    while (nameSize > 11 && this.f.bold.widthOfTextAtSize(safeText(this.f.bold, s.fullName), nameSize) > nameMax) nameSize -= 0.5;
    this.page.drawText(truncate(this.f.bold, s.fullName, nameSize, nameMax), { x: M + 76, y: top - 33, size: nameSize, font: this.f.bold, color: C.ink });
    this.page.drawText(truncate(this.f.regular, s.jobTitle || "Role not specified", 9.5, nameMax), { x: M + 76, y: top - 48, size: 9.5, font: s.jobTitle ? this.f.regular : this.f.italic, color: s.jobTitle ? C.body : C.faint });
    this.page.drawText(truncate(this.f.regular, `WhatsApp ${s.phone}`, 8.5, nameMax), { x: M + 76, y: top - 62, size: 8.5, font: this.f.regular, color: C.muted });

    const stats: [string, string][] = [
      ["JOINING DATE", s.joiningDate ? formatDate(s.joiningDate) : "Not set"],
      ["DOCUMENTS", `${docCount} of ${DOCUMENTS.length}`],
      ["SECTIONS", `${sectionsDone} of 4`],
    ];
    stats.forEach(([label, value], i) => {
      const x = statsLeft + i * statW;
      if (i > 0) this.page.drawLine({ start: { x: x - 12, y: top - 24 }, end: { x: x - 12, y: top - 62 }, thickness: 0.75, color: C.brandLine });
      this.text(label, x, top - 33, { font: this.f.bold, size: 6.5, color: C.muted });
      this.text(value, x, top - 51, { font: this.f.bold, size: 11, color: C.ink });
    });
    this.y = top - h - 26;
  }

  section(index: number, title: string) {
    this.ensure(70);
    const top = this.y;
    this.box(M, top, 20, 18, 4, C.brand);
    const num = String(index).padStart(2, "0");
    this.text(num, M + 10 - this.f.bold.widthOfTextAtSize(num, 7.5) / 2, top - 12, { font: this.f.bold, size: 7.5, color: C.white });
    this.text(title, M + 30, top - 13, { font: this.f.bold, size: 11.5, color: C.ink });
    this.page.drawLine({ start: { x: M, y: top - 27 }, end: { x: W - M, y: top - 27 }, thickness: 0.75, color: C.rule });
    this.y = top - 44;
  }

  private fieldHeight(field: Field, width: number): { lines: string[]; height: number } {
    const font = field.value ? this.f.regular : this.f.italic;
    const lines = wrap(font, field.value || NOT_PROVIDED, 10, width);
    return { lines, height: 12 + lines.length * 13.5 };
  }

  private drawField(field: Field, x: number, top: number, lines: string[]) {
    this.text(field.label.toUpperCase(), x, top, { font: this.f.bold, size: 7, color: C.muted });
    lines.forEach((line, i) =>
      this.page.drawText(line, {
        x,
        y: top - 14 - i * 13.5,
        size: 10,
        font: field.value ? this.f.regular : this.f.italic,
        color: field.value ? C.ink : C.faint,
      }),
    );
  }

  /** Two-column label/value grid; `full` fields span both columns. */
  fields(fields: Field[]) {
    const gap = 24;
    const colW = (CW - gap) / 2;
    let i = 0;
    while (i < fields.length) {
      const pair = fields[i].full ? [fields[i]] : fields.slice(i, i + 2).filter((f) => !f.full);
      const width = pair.length === 1 && fields[i].full ? CW : colW;
      const measured = pair.map((f) => this.fieldHeight(f, width));
      const rowH = Math.max(...measured.map((m) => m.height));
      this.ensure(rowH + 12);
      pair.forEach((f, j) => this.drawField(f, M + j * (colW + gap), this.y, measured[j].lines));
      this.y -= rowH + 12;
      i += pair.length;
    }
    this.y -= 10;
  }

  references(refs: OnboardingSubmission["references"]) {
    const filled = refs.map((r, i) => ({ r, i })).filter(({ r }) => hasReference(r));
    if (filled.length === 0) return this.fields([{ label: "References", value: "", full: true }]);
    const gap = 16;
    const cardW = (CW - gap) / 2;
    const h = 78;
    this.ensure(h + 16);
    filled.forEach(({ r, i }, k) => {
      const x = M + k * (cardW + gap);
      this.box(x, this.y, cardW, h, 8, C.panel, C.rule);
      this.text(`REFERENCE ${i + 1}`, x + 14, this.y - 18, { font: this.f.bold, size: 7, color: C.brand });
      this.page.drawText(truncate(this.f.bold, r.name || NOT_PROVIDED, 11, cardW - 28), { x: x + 14, y: this.y - 35, size: 11, font: this.f.bold, color: r.name ? C.ink : C.faint });
      this.page.drawText(truncate(this.f.regular, r.jobTitle || "Title not provided", 9, cardW - 28), { x: x + 14, y: this.y - 50, size: 9, font: this.f.regular, color: C.body });
      this.page.drawText(truncate(this.f.regular, r.contact || "Contact not provided", 9, cardW - 28), { x: x + 14, y: this.y - 64, size: 9, font: this.f.regular, color: C.muted });
    });
    this.y -= h + 26;
  }

  documentsTable(documents: PdfDocumentEntry[]) {
    const cols = { doc: M + 12, file: M + 200, size: M + 382, status: W - M - 12 };
    const header = () => {
      this.box(M, this.y, CW, 22, 5, C.panel);
      [["DOCUMENT", cols.doc], ["FILE", cols.file], ["SIZE", cols.size]].forEach(([t, x]) =>
        this.text(t as string, x as number, this.y - 14, { font: this.f.bold, size: 7, color: C.muted }),
      );
      this.textRight("STATUS", cols.status, this.y - 14, { font: this.f.bold, size: 7, color: C.muted });
      this.y -= 22;
    };
    this.ensure(60);
    header();
    DOCUMENTS.forEach((spec) => {
      const d = documents.find((doc) => doc.label === spec.label);
      const labelLines = wrap(this.f.bold, spec.label, 9, 178);
      const rowH = Math.max(30, 14 + labelLines.length * 12);
      if (this.y - rowH < FOOTER_TOP + 12) {
        this.continuationPage();
        header();
      }
      const mid = this.y - rowH / 2;
      labelLines.forEach((l, i) => this.page.drawText(l, { x: cols.doc, y: mid + (labelLines.length - 1) * 6 - i * 12 - 3, size: 9, font: this.f.bold, color: C.ink }));
      if (d) {
        const name = truncate(this.f.regular, d.originalName, 8.5, cols.size - cols.file - 12);
        this.page.drawText(name, { x: cols.file, y: mid - 3, size: 8.5, font: this.f.regular, color: C.brand });
        this.link([cols.file, mid - 6, cols.file + this.f.regular.widthOfTextAtSize(name, 8.5), mid + 7], d.url);
        this.text(formatBytes(d.bytes), cols.size, mid - 3, { size: 8.5, color: C.body });
      } else {
        this.text("-", cols.file, mid - 3, { size: 8.5, color: C.faint });
        this.text("-", cols.size, mid - 3, { size: 8.5, color: C.faint });
      }
      const label = d ? "Uploaded" : "Not uploaded";
      const pillW = this.f.bold.widthOfTextAtSize(label, 7.5) + 18;
      this.box(cols.status - pillW, mid + 7.5, pillW, 15, 7.5, d ? C.successSoft : C.neutralSoft);
      this.text(label, cols.status - pillW + 9, mid - 2.5, { font: this.f.bold, size: 7.5, color: d ? C.success : C.muted });
      this.page.drawLine({ start: { x: M, y: this.y - rowH }, end: { x: W - M, y: this.y - rowH }, thickness: 0.5, color: C.rule });
      this.y -= rowH;
    });
    this.text("File names are secure links to the stored documents; they also appear in the accompanying email.", M, this.y - 14, { font: this.f.italic, size: 7.5, color: C.faint });
    this.y -= 40;
  }

  closing(confirmed: boolean) {
    const h = 112;
    this.ensure(h + 10);
    const gap = 16;
    const boxW = (CW - gap) / 2;
    const top = this.y;

    // Employee declaration
    this.box(M, top, boxW, h, 8, confirmed ? C.successSoft : C.panel, confirmed ? undefined : C.rule);
    this.text("EMPLOYEE DECLARATION", M + 14, top - 20, { font: this.f.bold, size: 7, color: confirmed ? C.success : C.muted });
    this.page.drawCircle({ x: M + 23, y: top - 43, size: 8, color: confirmed ? C.success : C.faint });
    if (confirmed) this.page.drawSvgPath("M 0 4 L 3 7 L 9 0", { x: M + 18.5, y: top - 39, borderColor: C.white, borderWidth: 1.6 });
    else this.page.drawLine({ start: { x: M + 19.5, y: top - 43 }, end: { x: M + 26.5, y: top - 43 }, thickness: 1.6, color: C.white });
    const statement = confirmed
      ? "The employee confirmed that all information and documents provided are accurate and complete."
      : "The employee did not tick the accuracy confirmation. Verify details before processing.";
    wrap(this.f.regular, statement, 9, boxW - 54).forEach((l, i) =>
      this.page.drawText(l, { x: M + 38, y: top - 46 - i * 12, size: 9, font: this.f.regular, color: C.body }),
    );

    // HR sign-off
    const x = M + boxW + gap;
    this.box(x, top, boxW, h, 8, undefined, C.rule);
    this.text("FOR HR USE ONLY", x + 14, top - 20, { font: this.f.bold, size: 7, color: C.muted });
    ["Verified by", "Date", "Signature"].forEach((label, i) => {
      const ly = top - 46 - i * 24;
      this.text(label, x + 14, ly, { size: 8.5, color: C.muted });
      this.page.drawLine({ start: { x: x + 74, y: ly - 2 }, end: { x: x + boxW - 14, y: ly - 2 }, thickness: 0.6, color: C.faint });
    });
    this.y = top - h - 20;
  }

  footers() {
    const pages = this.doc.getPages();
    pages.forEach((page, i) => {
      page.drawLine({ start: { x: M, y: 44 }, end: { x: W - M, y: 44 }, thickness: 0.6, color: C.rule });
      const left = `Tech Trailblazers Tribe  |  Confidential: contains personal data. Do not share outside HR.`;
      page.drawText(left, { x: M, y: 30, size: 7.5, font: this.f.regular, color: C.faint });
      const right = `Page ${i + 1} of ${pages.length}`;
      page.drawText(right, { x: W - M - this.f.bold.widthOfTextAtSize(right, 7.5), y: 30, size: 7.5, font: this.f.bold, color: C.muted });
    });
  }
}

// ---- Public API -----------------------------------------------------------------

export async function buildOnboardingPdf({ submission: s, documents, submittedAt }: PdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Onboarding Record - ${s.fullName}`);
  doc.setAuthor("Tech Trailblazers Tribe");
  doc.setSubject("Employee onboarding record");
  doc.setCreationDate(submittedAt);

  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
  };
  const logo = await doc.embedPng(Buffer.from(BRAND_LOGO_PNG_BASE64, "base64"));
  const reference = s.submissionId.slice(0, 8).toUpperCase();
  const r = new Renderer(doc, fonts, logo, s.fullName, reference);

  const jobDone = [s.jobTitle, s.agreedSalary, s.joiningDate, s.bankName, s.iban].some(Boolean);
  const refsDone = s.references.some(hasReference);
  const sectionsDone = 1 + Number(jobDone) + Number(refsDone) + Number(documents.length > 0);

  r.firstPage(submittedAt);
  r.summaryCard(s, documents.length, sectionsDone);

  r.section(1, "Personal information");
  r.fields([
    { label: "Full name (as per CNIC)", value: s.fullName },
    { label: "CNIC number", value: s.cnic },
    { label: "Email address", value: s.email },
    { label: "Phone (WhatsApp)", value: s.phone },
    { label: "Current city", value: s.currentCity },
    { label: "Complete address", value: s.address, full: true },
  ]);

  r.section(2, "Employment & compensation");
  r.fields([
    { label: "Exact job title", value: s.jobTitle },
    { label: "Joining date", value: s.joiningDate ? formatDate(s.joiningDate) : "" },
    { label: "Agreed salary", value: s.agreedSalary },
    { label: "Bank name", value: s.bankName },
    { label: "Bank account (IBAN)", value: s.iban, full: true },
  ]);

  r.section(3, "Professional references");
  r.references(s.references);

  r.section(4, "Documents");
  r.documentsTable(documents);

  r.closing(Boolean(s.confirmAccuracy));
  r.footers();
  return doc.save();
}
