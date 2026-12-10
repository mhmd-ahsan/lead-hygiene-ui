import { Component, OnDestroy, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';

interface CleanSummaryResponse {
  totalRows: number;
  cleanRows: number;
  flaggedRows: number;
  reviewRows: number;
  unverifiedRows: number;
  breakdownByReason: Record<string, number>;
  cleanedCsvBase64: string;
}

interface ReasonEntry {
  kind: string;
  label: string;
  count: number;
  width: number;
}

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const GAUGE_CIRCUMFERENCE = 2 * Math.PI * 54;

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css'
})
export class AppComponent implements OnDestroy {
  private http = inject(HttpClient);

  // private readonly apiUrl =
  //   'https://leadhygieneapi-1.onrender.com/api/Clean';
    private readonly apiUrl = 'https://localhost:7121/api/Clean';

  selectedFile: File | null = null;
  isDragging = false;
  isLoading = false;
  errorMessage = '';

  result: CleanSummaryResponse | null = null;

  readonly stages = [
    'Parsing rows',
    'Resolving MX records',
    'Cross-checking duplicates',
    'Writing the audit'
  ];

  stageIndex = 0;

  private dragDepth = 0;
  private stageTimer?: ReturnType<typeof setInterval>;

  ngOnDestroy() {
    this.stopStages();
  }

  // ---------------- DRAG & DROP ----------------

  onDragOver(event: DragEvent) {
    event.preventDefault();
    this.isDragging = true;
  }

  onDragEnter(event: DragEvent) {
    event.preventDefault();
    this.dragDepth++;
    this.isDragging = true;
  }

  onDragLeave(event: DragEvent) {
    event.preventDefault();

    this.dragDepth = Math.max(0, this.dragDepth - 1);

    if (this.dragDepth === 0) {
      this.isDragging = false;
    }
  }

  onDrop(event: DragEvent) {
    event.preventDefault();

    this.dragDepth = 0;
    this.isDragging = false;

    const files = event.dataTransfer?.files;

    if (files && files.length > 0) {
      this.handleFileSelection(files[0]);
    }
  }

  onFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;

    if (input.files && input.files.length > 0) {
      this.handleFileSelection(input.files[0]);
    }

    input.value = '';
  }

  private handleFileSelection(file: File) {
    this.errorMessage = '';
    this.result = null;

    // Clear old selection before validating new file.
    this.selectedFile = null;

    if (!file.name.toLowerCase().endsWith('.csv')) {
      this.errorMessage = 'Only .csv files are accepted.';
      return;
    }

    if (file.size === 0) {
      this.errorMessage = 'That file is empty.';
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      this.errorMessage = 'File is too large. The limit is 10 MB.';
      return;
    }

    this.selectedFile = file;
  }

  // ---------------- API ----------------

  cleanCsv() {
    if (!this.selectedFile || this.isLoading) return;

    this.isLoading = true;
    this.errorMessage = '';

    this.startStages();

    const formData = new FormData();

    formData.append('file', this.selectedFile);

    this.http.post<CleanSummaryResponse>(
      this.apiUrl,
      formData
    ).subscribe({
      next: (res) => {
        this.result = res;

        this.isLoading = false;
        this.stopStages();
      },

      error: (err: HttpErrorResponse) => {
        console.error(err);

        this.errorMessage = this.describeError(err);

        this.isLoading = false;
        this.stopStages();
      }
    });
  }

  private describeError(err: HttpErrorResponse): string {
    if (err.status === 0) {
      return 'Unable to reach the API. Please try again later.';
    }

    if (typeof err.error === 'string' && err.error.trim()) {
      return err.error;
    }

    if (err.error?.title) {
      return err.error.title;
    }

    if (err.error?.detail) {
      return err.error.detail;
    }

    return `The server responded with ${err.status}. Please try again.`;
  }

  private startStages() {
    this.stageIndex = 0;

    this.stopStages();

    this.stageTimer = setInterval(() => {
      if (this.stageIndex < this.stages.length - 1) {
        this.stageIndex++;
      }
    }, 1400);
  }

  private stopStages() {
    if (this.stageTimer) {
      clearInterval(this.stageTimer);
    }

    this.stageTimer = undefined;
  }

  // ---------------- PERCENTAGES ----------------

  get cleanPercent(): number {
    if (!this.result || this.result.totalRows === 0) {
      return 0;
    }

    return (this.result.cleanRows / this.result.totalRows) * 100;
  }

  get flaggedPercent(): number {
    if (!this.result || this.result.totalRows === 0) {
      return 0;
    }

    return (this.result.flaggedRows / this.result.totalRows) * 100;
  }

  get reviewPercent(): number {
    if (!this.result || this.result.totalRows === 0) {
      return 0;
    }

    return (this.result.reviewRows / this.result.totalRows) * 100;
  }

  get gaugeOffset(): number {
    return GAUGE_CIRCUMFERENCE * (1 - this.cleanPercent / 100);
  }

  readonly gaugeCircumference = GAUGE_CIRCUMFERENCE;

  get verdict(): {
    title: string;
    tone: 'great' | 'ok' | 'poor' | 'bad';
  } {
    const p = this.cleanPercent;

    if (p >= 90) {
      return { title: 'Excellent', tone: 'great' };
    }

    if (p >= 70) {
      return { title: 'Good', tone: 'ok' };
    }

    if (p >= 40) {
      return { title: 'Needs review', tone: 'poor' };
    }

    return { title: 'Attention required', tone: 'bad' };
  }

  // ---------------- REASON BREAKDOWN ----------------

  get breakdownEntries(): ReasonEntry[] {
    if (!this.result?.breakdownByReason) {
      return [];
    }

    const list = Object.entries(
      this.result.breakdownByReason
    )
      .map(([reason, count]) => {
        const idx = reason.indexOf(':');

        return {
          kind: idx > 0
            ? reason.slice(0, idx).trim()
            : 'issue',

          label: idx > 0
            ? reason.slice(idx + 1).trim()
            : reason,

          count
        };
      })
      .sort((a, b) => b.count - a.count);

    const max = list[0]?.count || 1;

    return list.map(e => ({
      ...e,
      width: Math.max(4, (e.count / max) * 100)
    }));
  }

  // ---------------- FORMATTING ----------------

  fmt(n: number): string {
    return n.toLocaleString('en-US');
  }

  formatSize(bytes: number): string {
    if (bytes < 1024) {
      return `${bytes} B`;
    }

    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    }

    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  }

  // ---------------- DOWNLOADS ----------------

  downloadFullCsv() {
    if (!this.result?.cleanedCsvBase64) return;

    const csvText = this.decodeBase64Utf8(
      this.result.cleanedCsvBase64
    );

    this.triggerDownload(
      csvText,
      `audited_${this.baseName}`
    );
  }

  downloadCleanOnlyCsv() {
    this.downloadByStatus('CLEAN', 'clean_only_');
  }

  downloadFlaggedOnlyCsv() {
    this.downloadByStatus('FLAGGED', 'flagged_only_');
  }

  downloadReviewOnlyCsv() {
    this.downloadByStatus('REVIEW', 'review_only_');
  }

  private downloadByStatus(
    status: 'CLEAN' | 'FLAGGED' | 'REVIEW',
    prefix: string
  ) {
    if (!this.result?.cleanedCsvBase64) return;

    const rows = this.parseCsv(
      this.decodeBase64Utf8(
        this.result.cleanedCsvBase64
      )
    );

    if (rows.length === 0) return;

    const header = rows[0];

    const statusIdx = header
      .map(h => h.trim().toLowerCase())
      .lastIndexOf('hygiene_status');

    if (statusIdx < 0) return;

    const kept = rows.slice(1).filter(
      row => (row[statusIdx] ?? '').trim() === status
    );

    this.triggerDownload(
      this.toCsv([header, ...kept]),
      `${prefix}${this.baseName}`
    );
  }

  private get baseName(): string {
    return this.selectedFile?.name || 'leads.csv';
  }

  // RFC 4180-style CSV parser.
  private parseCsv(text: string): string[][] {
    if (text.charCodeAt(0) === 0xfeff) {
      text = text.slice(1);
    }

    const rows: string[][] = [];

    let row: string[] = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const c = text[i];

      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += c;
        }
      } else if (c === '"') {
        inQuotes = true;
      } else if (c === ',') {
        row.push(field);
        field = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') {
          i++;
        }

        row.push(field);
        rows.push(row);

        row = [];
        field = '';
      } else {
        field += c;
      }
    }

    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }

    return rows.filter(
      r => r.some(f => f.trim() !== '')
    );
  }

  private toCsv(rows: string[][]): string {
    const esc = (field: string) =>
      /[",\r\n]/.test(field)
        ? `"${field.replace(/"/g, '""')}"`
        : field;

    return rows
      .map(row => row.map(esc).join(','))
      .join('\r\n');
  }

  private decodeBase64Utf8(base64: string): string {
    const binary = atob(base64);

    const bytes = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    return new TextDecoder('utf-8').decode(bytes);
  }

  private triggerDownload(
    content: string,
    filename: string
  ) {
    const blob = new Blob(
      ['\uFEFF', content],
      { type: 'text/csv;charset=utf-8;' }
    );

    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');

    a.href = url;
    a.download = filename;

    document.body.appendChild(a);

    a.click();
    a.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------------- RESET ----------------

  reset() {
    this.selectedFile = null;
    this.result = null;
    this.errorMessage = '';
    this.isLoading = false;

    this.stopStages();
  }
}