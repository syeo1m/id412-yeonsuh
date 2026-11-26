# Image Upload

A button that picks a picture from the computer and shows it full-screen. Choose another picture to replace it. Nothing is sent to a server.

- Route: /experiments/w3/image-upload
- Week: W3 · Tech: File input, blob URL
- Inputs: one image file chosen from the computer
- Parameters: `accept="image/*"` (which files the file window offers)

## How it works
- A hidden `<input type="file">` sits inside a `<label>`; clicking the label (the visible button) opens the computer's file window.
- `onChange` takes the first file and turns it into a temporary `blob:` URL with `URL.createObjectURL`; the `<img>` shows it with `object-fit: contain`.
- The effect cleanup frees the old URL with `URL.revokeObjectURL` when the picture changes or the page closes.
- The input is reset after each choice, so picking the same file twice still works.

## Run
pnpm dev → open /experiments/w3/image-upload → click "Upload picture".

## Status / next
Works for one picture at a time; it is gone after a reload. Next: draw it into a canvas to change its pixels, or save it to the server through an API route.
