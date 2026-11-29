# camera: head tracker for /pre

`head_top.py` finds the top of a visitor's head with the Intel RealSense D415 and sends it to
`/pre` through the relay (`socket-server.mjs`, room `pre-head`). The page moves its cursor there,
so a visitor lures the butterflies by standing still under them.

## Setup (once)

In the project folder (`id412-yeonsuh`):

```
python3 -m venv .venv-camera
.venv-camera/bin/pip install pyrealsense2-macosx numpy opencv-python "python-socketio[client]"
```

(`brew install librealsense` is not needed for this; `pyrealsense2-macosx` includes it.)

## Run

1. `pnpm dev` (the page and the relay), open http://localhost:3000/pre
2. In a second terminal, from the project folder:
   ```
   sudo .venv-camera/bin/python app/pre/camera/head_top.py
   ```
   (`sudo`: on macOS the camera is only found with it.)
3. For the first 3 seconds nobody should be in front of the camera: it learns the empty room.
4. A window shows the depth; the visitor is lighter, the head top circled. `q` stops.

Settings are at the top of `head_top.py`: `NEAR`/`FAR` (distances that count), `VIEW` (which part
of the camera's view is the whole screen), `MIRROR`, `SMOOTH`.
