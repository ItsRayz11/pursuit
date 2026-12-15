"use client";
import { useState } from "react";
import { MessageCircle } from "lucide-react";
import { copyText } from "@/lib/clipboard";
import { waLink } from "@/lib/whatsapp/link";
import { useWaTarget } from "./useWaTarget";

/**
 * Opens this person's chat with the message typed: the WhatsApp app on a phone, WhatsApp Web on a computer
 * (no wa.me landing page), or WhatsApp Desktop when chosen in Settings. The person presses Send.
 * A message too long for a link is copied first, and the chat opens empty for pasting.
 */
export function OpenInWhatsApp({ digits, text, onOpen, className = "chip", label = "Open in WhatsApp", ariaLabel, iconOnly = false }: {
  /** `note` is set when the message was too long for the link: the caller may replace this button, so it should show the note. */
  digits: string; text?: string; onOpen?: (note: string | null) => void; className?: string; label?: string; ariaLabel?: string; iconOnly?: boolean;
}) {
  const target = useWaTarget();
  const [note, setNote] = useState<string | null>(null);
  const { href, withText } = waLink(digits, text, target);
  const tooLong = Boolean(text?.trim()) && !withText;
  return (
    <>
      <a className={className} href={href} target={target === "desktop" || target === "business" ? undefined : "_blank"} rel="noopener noreferrer" data-target={target}
        aria-label={ariaLabel ?? (iconOnly ? label : undefined)} title={iconOnly ? label : undefined}
        onClick={() => {
          if (!tooLong) { onOpen?.(null); return; }
          // Said only once the copy really worked: the new tab can take focus, and then the browser refuses it.
          void copyText(text!).then((ok) => {
            const n = ok ? "Message copied. Paste it in the chat." : "The message is too long for a link and could not be copied. Copy it from the box, then paste it in the chat.";
            setNote(n); onOpen?.(n);
          });
        }}>
        <MessageCircle size={16} aria-hidden />{!iconOnly && <span className="lbl">{label}</span>}
      </a>
      {note && <span className="sub" role="status">{note}</span>}
    </>
  );
}
