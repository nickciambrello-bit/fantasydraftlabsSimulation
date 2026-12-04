"use client";

import { useEffect, useState } from "react";

/**
 * One share card: the picture plus buttons. On a phone, Share opens the
 * system share sheet with the picture and caption together, so it goes
 * straight into the group chat. The picture is fetched ahead of time because
 * iPhones only open the share sheet if it's called right away on the tap.
 */
export default function ShareTile({ id, title, caption, src, compact = false }: { id: string; title: string; caption: string; src: string; compact?: boolean }) {
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [canShareFiles, setCanShareFiles] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(src)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error("bad"))))
      .then((blob) => {
        if (!alive) return;
        const f = new File([blob], `${id}.png`, { type: "image/png" });
        setFile(f);
        setCanShareFiles(typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [f] }));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [src, id]);

  const flash = (msg: string) => {
    setNote(msg);
    setTimeout(() => setNote(null), 2500);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(caption);
      flash("Caption copied");
    } catch {
      flash("Couldn't copy on this device");
    }
  };

  const save = () => {
    const a = document.createElement("a");
    a.href = file ? URL.createObjectURL(file) : src;
    a.download = `${id}.png`;
    a.click();
  };

  const share = async () => {
    if (file && canShareFiles) {
      try {
        await navigator.share({ files: [file], text: caption });
      } catch {
        /* closed the share sheet */
      }
      return;
    }
    // Computers and older phones: save the picture and copy the caption to paste with it.
    save();
    await copy();
    flash("Picture saved, caption copied");
  };

  return (
    <figure className="flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={title} width={1080} height={1350} loading="lazy" className="aspect-[4/5] w-full bg-black/30 object-cover" />
      <figcaption className="flex flex-1 flex-col gap-3 p-3">
        <p className="text-sm font-medium">{title}</p>
        {!compact && <p className="line-clamp-3 whitespace-pre-line text-xs text-fg-subtle">{caption}</p>}
        <div className="mt-auto flex flex-wrap items-center gap-2">
          <button onClick={share} className="rounded-lg bg-accent-500 px-3 py-2 text-sm font-semibold text-black hover:bg-accent-400">
            Share
          </button>
          <button onClick={copy} className="rounded-lg border border-white/15 px-3 py-2 text-sm hover:bg-white/5">
            Copy caption
          </button>
          <button onClick={save} className="rounded-lg px-2 py-2 text-sm text-fg-subtle hover:text-fg">
            Save picture
          </button>
          {note && <span className="text-xs text-good">{note}</span>}
        </div>
      </figcaption>
    </figure>
  );
}
