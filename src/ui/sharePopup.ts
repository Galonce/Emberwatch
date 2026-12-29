import { describeLatLon, formatLatLon, googleMapsUrl } from '../locations/geo';
import { qrSvg } from './qr';

export interface SharedSpot {
  /** Position in map cells, for the pin and for keeping the pop-up beside it. */
  cell: { x: number; y: number };
  lat: number;
  lon: number;
  /** One line about the ground there, from the operator's picture. */
  detail: string;
  place: string;
}

/**
 * The pop-up that opens on a long press: the spot's coordinates, with ways to copy them,
 * share a Google Maps link, or show a QR code that opens the spot in Google Maps on a phone.
 */
export class SharePopup {
  readonly el: HTMLElement;
  private spot: SharedSpot | null = null;
  private readonly coords: HTMLElement;
  private readonly detail: HTMLElement;
  private readonly status: HTMLElement;
  private readonly qrBox: HTMLElement;
  private readonly shareButton: HTMLButtonElement;
  private readonly qrButton: HTMLButtonElement;

  constructor(parent: HTMLElement, private readonly onClose: () => void) {
    this.el = document.createElement('div');
    this.el.className = 'share-popup';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Share this location');
    this.el.hidden = true;
    this.el.innerHTML = `
      <button type="button" class="close" aria-label="Close">×</button>
      <div class="coords"></div>
      <p class="detail"></p>
      <div class="buttons">
        <button type="button" data-share="copy">Copy</button>
        <button type="button" data-share="share">Share…</button>
        <button type="button" data-share="qr" aria-expanded="false">QR code</button>
      </div>
      <div class="qr" hidden>
        <div class="qr-image"></div>
        <p>Scan with a phone camera to open this spot in Google Maps.</p>
        <a target="_blank" rel="noopener">Open in Google Maps</a>
      </div>
      <p class="status" aria-live="polite"></p>`;
    parent.append(this.el);
    const q = <T extends HTMLElement>(sel: string) => this.el.querySelector<T>(sel)!;
    this.coords = q('.coords');
    this.detail = q('.detail');
    this.status = q('.status');
    this.qrBox = q('.qr');
    this.shareButton = q<HTMLButtonElement>('[data-share="share"]');
    this.qrButton = q<HTMLButtonElement>('[data-share="qr"]');
    // The system share sheet exists on phones and some desktops; elsewhere, Copy and QR cover it.
    this.shareButton.hidden = typeof navigator.share !== 'function';

    q('.close').addEventListener('click', () => this.close());
    q('[data-share="copy"]').addEventListener('click', () => void this.copy());
    this.shareButton.addEventListener('click', () => void this.share());
    this.qrButton.addEventListener('click', () => this.toggleQr());
    // Keep presses inside the pop-up from reaching the map underneath.
    for (const type of ['pointerdown', 'wheel', 'contextmenu'] as const) this.el.addEventListener(type, (e) => e.stopPropagation());
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.spot) this.close();
    });
  }

  get open(): SharedSpot | null {
    return this.spot;
  }

  show(spot: SharedSpot): void {
    this.spot = spot;
    this.coords.textContent = describeLatLon(spot);
    this.detail.textContent = `${spot.place}. ${spot.detail}`;
    this.status.textContent = '';
    this.qrBox.hidden = true;
    this.qrButton.setAttribute('aria-expanded', 'false');
    this.qrButton.textContent = 'QR code';
    const link = this.qrBox.querySelector('a')!;
    link.href = googleMapsUrl(spot);
    this.el.hidden = false;
  }

  close(): void {
    if (!this.spot) return;
    this.spot = null;
    this.el.hidden = true;
    this.onClose();
  }

  /** Keep the pop-up next to its pin as the map pans and zooms. `at` is the pin in CSS px. */
  place(at: { x: number; y: number }, bounds: { width: number; height: number }): void {
    if (getComputedStyle(this.el).position === 'fixed') return; // docked on small screens
    const w = this.el.offsetWidth, h = this.el.offsetHeight;
    const margin = 8;
    // Prefer above and to the right of the pin; flip when there's no room.
    let x = at.x + 12;
    if (x + w > bounds.width - margin) x = at.x - w - 12;
    let y = at.y - h - 30;
    if (y < margin) y = at.y + 12;
    x = Math.min(bounds.width - w - margin, Math.max(margin, x));
    y = Math.min(Math.max(margin, bounds.height - h - margin), Math.max(margin, y));
    this.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  private async copy(): Promise<void> {
    if (!this.spot) return;
    const text = formatLatLon(this.spot);
    try {
      await navigator.clipboard.writeText(text);
      this.status.textContent = `Copied ${text}`;
    } catch {
      // Clipboard access can be refused (for example outside HTTPS). Leave the text selectable instead.
      this.status.textContent = `Couldn't copy. Select it here: ${text}`;
    }
  }

  private async share(): Promise<void> {
    if (!this.spot) return;
    const url = googleMapsUrl(this.spot);
    try {
      await navigator.share({ title: 'Location from Emberwatch', text: `${describeLatLon(this.spot)} (${this.spot.place})`, url });
    } catch (e) {
      // Closing the share sheet throws AbortError; that's not a failure worth reporting.
      if (!(e instanceof DOMException && e.name === 'AbortError')) this.status.textContent = 'Sharing isn’t available here. Try Copy or QR code.';
    }
  }

  private toggleQr(): void {
    if (!this.spot) return;
    const opening = this.qrBox.hidden;
    this.qrBox.hidden = !opening;
    this.qrButton.setAttribute('aria-expanded', String(opening));
    this.qrButton.textContent = opening ? 'Hide QR' : 'QR code';
    if (opening) {
      const holder = this.qrBox.querySelector('.qr-image')!;
      const svg = qrSvg(googleMapsUrl(this.spot), 180);
      svg.setAttribute('aria-label', `QR code for ${describeLatLon(this.spot)} in Google Maps`);
      holder.replaceChildren(svg);
    }
  }
}
