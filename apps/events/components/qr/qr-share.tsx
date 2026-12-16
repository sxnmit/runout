"use client";

import { useEffect, useRef, useState } from "react";
import { QrImage } from "./qr-code";
import { shortLink, signupLink, type SignupLink } from "@/lib/share-links";

/**
 * "Show QR" beside the sign-up Share button. Opens the sign-up link as a big
 * QR code over the whole screen, for players at the venue to scan off the
 * director's phone. Escape or Close puts the screen back as it was.
 */
export function ShowQr({ name, kind, id }: { name: string; kind: "lives" | "team"; id: string }) {
  // Built on tap, from this page's own address, the event id and nothing else.
  const [link, setLink] = useState<SignupLink | null>(null);
  return (
    <>
      <button
        type="button"
        className="btn"
        onClick={() => setLink(signupLink(window.location.origin, kind, id))}
        aria-haspopup="dialog"
      >
        Show QR
      </button>
      {link && <QrSheet name={name} link={link} onClose={() => setLink(null)} />}
    </>
  );
}

function QrSheet({ name, link, onClose }: { name: string; link: SignupLink; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    // A modal dialog keeps focus inside, closes on Escape and hands focus back to Show QR.
    // No cleanup: taking the dialog out of the page ends the modal, and closing it here
    // would fire a late close event that shuts the sheet again under React's dev double run.
    if (!d.open) d.showModal();
  }, []);

  const short = shortLink(link);
  return (
    <dialog ref={dialog} className="qr-sheet" aria-labelledby="qr-sheet-title" onClose={onClose}>
      <div className="qr-sheet-body">
        <span className="label muted">Scan to sign up</span>
        <h2 id="qr-sheet-title" className="qr-sheet-title">
          {name || "Sign up"}
        </h2>
        <QrImage className="qr-image" link={link} label={`QR code for the sign-up page, ${short}`} />
        <p className="qr-link">{short}</p>
        <button type="button" className="btn primary qr-close" onClick={() => dialog.current?.close()} autoFocus>
          Close
        </button>
      </div>
    </dialog>
  );
}
