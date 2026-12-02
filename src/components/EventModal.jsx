'use client';
import React, { useEffect, useRef, useState } from 'react';
import { CalendarDays, MapPin, Store, ArrowRight, X } from 'lucide-react';
import { SmartLink } from '../../components/ui/PageKit';
import { urlFor } from '../../lib/sanity';
import { isWithinBannerWindow } from '../../lib/events.js';

const OPEN_DELAY = 700; // let the hero paint before the modal takes over the screen
const EVENTS_HREF = '/events';

/* Once-per-page-load guard. Like the EventBanner, dismissal is in-memory only -
   nothing is written to storage, so the site stays cookie/storage-free. Living at
   module scope (not in component state) means client-side navigation away from the
   home page and back does not re-open the modal; a full reload does. */
let shownThisPageLoad = false;

/** First usable gallery image -> { src, alt, width, height }, or null. */
function resolveHeroImage(images, eventName) {
  const image = (images ?? []).find((img) => img?.asset);
  if (!image) return null;
  try {
    // Sanity asset refs encode the pixel size: image-<hash>-540x640-jpg
    const dims = /-(\d+)x(\d+)-[a-z]+$/i.exec(image.asset._ref ?? '');
    const width = dims ? Number(dims[1]) : 540;
    const height = dims ? Number(dims[2]) : 640;
    return {
      src: urlFor(image).width(720).auto('format').url(),
      alt: image.alt || `${eventName} event`,
      width,
      height,
    };
  } catch {
    return null;
  }
}

/**
 * First-visit announcement for the next upcoming event, shown over the home page.
 * Its message is an invitation: "stop by and meet our team in our booth". It pairs the
 * event's first Sanity gallery image with the event name, dates, location and booth.
 *
 * `event` is the same object the EventBanner receives (see getNextEvent), so the
 * modal only appears inside the banner's 10-day pre-start window. Closing it
 * (X, "Maybe later", Esc, backdrop click or following the CTA) means it is not
 * shown again this page load; the EventBanner underneath keeps working as before.
 *
 * Built on the native <dialog>: showModal() gives us the top layer, focus trap,
 * inert background and Esc-to-close without extra code.
 */
export function EventModal({ event }) {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef(null);
  const eligible = Boolean(event) && isWithinBannerWindow(event.startDate);

  useEffect(() => {
    if (!eligible || shownThisPageLoad) return undefined;
    const timer = setTimeout(() => {
      shownThisPageLoad = true;
      setOpen(true);
    }, OPEN_DELAY);
    return () => clearTimeout(timer);
  }, [eligible]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return undefined;
    if (!dialog.open) dialog.showModal();

    // Backdrop click: clicks on the ::backdrop land on the <dialog> itself, never on
    // its content. Wired here (not as a JSX onClick) because Esc is the keyboard path.
    const onBackdropClick = (e) => { if (e.target === dialog) dialog.close(); };
    dialog.addEventListener('click', onBackdropClick);
    return () => dialog.removeEventListener('click', onBackdropClick);
  }, [open]);

  if (!eligible || !open) return null;

  const hero = resolveHeroImage(event.images, event.name);
  const close = () => dialogRef.current?.close();

  return (
    <dialog
      ref={dialogRef}
      className="event-modal"
      aria-labelledby="event-modal-title"
      aria-describedby="event-modal-lead"
      onClose={() => setOpen(false)}
    >
      <div className={`event-modal-panel${hero ? ' has-image' : ''}`}>
        <button type="button" className="event-modal-close" onClick={close} aria-label="Close event announcement">
          <X size={18} strokeWidth={2.2} aria-hidden="true" />
        </button>

        {hero && (
          <div className="event-modal-media">
            <img
              src={hero.src}
              alt={hero.alt}
              width={hero.width}
              height={hero.height}
              decoding="async"
            />
          </div>
        )}

        <div className="event-modal-body">
          {/* The invitation is the headline. The poster beside it already carries the
              event's own name, date and city, so the copy here says what we want the
              visitor to do rather than repeating it. */}
          <h2 id="event-modal-title" className="event-modal-title">
            Stop by and <em>meet our team</em>
          </h2>
          <p id="event-modal-lead" className="event-modal-lead">
            Find us at the <strong>{event.name}</strong> and say hello.
          </p>

          <ul className="event-modal-meta">
            <li><CalendarDays size={16} strokeWidth={2} aria-hidden="true" /><span>{event.dates}</span></li>
            <li><MapPin size={16} strokeWidth={2} aria-hidden="true" /><span>{event.location}</span></li>
          </ul>

          {/* Always shown: "booth" is the point of the message. The booth number is an
              optional Sanity field, so fall back to a visual cue when it isn't set. */}
          <div className="event-modal-booth">
            <span className="event-modal-booth-icon" aria-hidden="true">
              <Store size={18} strokeWidth={2} />
            </span>
            <span className="event-modal-booth-copy">
              <span className="event-modal-booth-label">Meet us at</span>
              <span className="event-modal-booth-value">{event.booth || 'The GlobalCodio Booth'}</span>
            </span>
          </div>

          <div className="event-modal-actions">
            <SmartLink href={EVENTS_HREF} className="btn btn-primary" onClick={close}>
              View event details
              <ArrowRight size={16} strokeWidth={2.2} aria-hidden="true" />
            </SmartLink>
            <button type="button" className="btn btn-outline" onClick={close}>
              Maybe later
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
