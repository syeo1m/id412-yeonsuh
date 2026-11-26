"use client";

import { useEffect, useState } from "react";
import styles from "./page.module.css";

// A button that picks a picture from the computer and shows it full-screen.
// The file never leaves the browser: it is shown from a temporary blob: URL.
export default function ImageUpload() {
  const [url, setUrl] = useState<string | null>(null); // blob: URL of the chosen picture

  // When the picture changes (or the page closes), free the old temporary URL.
  useEffect(() => {
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [url]);

  function onChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return; // the file window was closed without choosing
    setUrl(URL.createObjectURL(file));
    event.target.value = ""; // so choosing the same file again still fires onChange
  }

  return (
    <main className={styles.container}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a blob: URL, not a file Next can optimise */}
      {url && <img className={styles.picture} src={url} alt="The chosen picture" />}

      {/* The file input is hidden; the label around it is the visible button. */}
      <label className={styles.button}>
        {url ? "Change picture" : "Upload picture"}
        <input className={styles.input} type="file" accept="image/*" onChange={onChange} />
      </label>
    </main>
  );
}
