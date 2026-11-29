"""
Finds the top of a visitor's head with the RealSense D415 and sends it to the /pre page,
where it moves the cursor like the mouse.

How it works:
  1. For the first seconds it learns the empty room (nobody in front of the camera).
  2. Then everything clearly nearer than the empty room, within NEAR..FAR metres, is a person.
  3. The biggest such shape is the visitor; its highest point is the top of the head.
  4. That point, smoothed, goes to the page through the relay (socket-server.mjs, run by
     `pnpm dev`) as {"type": "head", "data": {"x": 0..1, "y": 0..1}}, or data None when
     nobody is there.

Run (pnpm dev must be running), from the project folder:
  sudo .venv-camera/bin/python app/pre/camera/head_top.py
See README.md for the one-time setup.
"""

import time

import cv2
import numpy as np
import pyrealsense2 as rs
import socketio

RELAY = "http://localhost:4000"  # socket-server.mjs
ROOM = "pre-head"  # the same room as useSocket("pre-head") in page.tsx
NEAR, FAR = 0.5, 4.0  # metres: only people between these distances count
CLOSER = 0.15  # metres: a pixel this much nearer than the empty room is a person
LEARN_SECONDS = 3  # how long it learns the empty room at the start
MIN_AREA = 0.01  # part of the image: smaller shapes are ignored (noise, a hand at the edge)
HEAD_ROWS = 12  # the head's x is the middle of the shape's top this many rows
SMOOTH = 0.35  # 0..1: how quickly the cursor follows (lower = smoother, slower)
MIRROR = True  # the camera faces the visitor, like a mirror: left and right are swapped
# The part of the camera's view that maps to the whole screen (0..1 of the camera image):
# narrow it if visitors never reach the edges of the view.
VIEW = {"left": 0.1, "right": 0.9, "top": 0.05, "bottom": 0.75}
SHOW = True  # show a small window with what the camera sees (q: stop, b: learn the empty room again)


def connect():
    sio = socketio.Client(reconnection=True)
    sio.connect(RELAY)
    sio.emit("join", ROOM)
    print("relay connected:", RELAY, "room:", ROOM)
    return sio


def start_camera():
    """Starts the depth stream, in whatever size the camera offers on this connection."""
    devices = rs.context().query_devices()
    if len(devices) == 0:
        raise SystemExit("no RealSense camera found: is it plugged in? (and run with sudo)")
    device = devices[0]
    print("camera:", device.get_info(rs.camera_info.name), "USB", device.get_info(rs.camera_info.usb_type_descriptor))
    for attempt in range(2):
        pipeline = rs.pipeline()
        config = rs.config()
        config.enable_device(device.get_info(rs.camera_info.serial_number))
        config.enable_stream(rs.stream.depth)
        try:
            return pipeline.start(config), pipeline
        except RuntimeError as error:
            if attempt == 1:
                raise SystemExit(
                    f"the camera would not start ({error}).\n"
                    "Close the RealSense Viewer (only one program can use the camera), unplug and plug it in again, and retry."
                )
            # Often the camera is still busy from a program that stopped badly: reset it once.
            print("the camera is busy: resetting it…")
            device.hardware_reset()
            time.sleep(5)
            device = rs.context().query_devices()[0]


def learn_room(pipeline, scale):
    """The empty room: at each pixel, the usual (median) depth over a few seconds.
    Where the camera could not measure steadily (too far, the ceiling), the room counts as far
    away, so a head appearing there is still found."""
    print(f"learning the empty room for {LEARN_SECONDS} s: step out of the view")
    frames = []
    until = time.time() + LEARN_SECONDS
    while time.time() < until:
        frames.append(np.asanyarray(pipeline.wait_for_frames().get_depth_frame().get_data()) * scale)
    frames = np.stack(frames[:: max(1, len(frames) // 15)])  # about 15 frames is enough
    room = np.median(frames, axis=0).astype(np.float32)
    steady = (frames > 0).mean(axis=0) > 0.8  # measured in most frames
    room[~steady | (room > FAR)] = FAR + 1
    print("ready")
    return room


def main():
    profile, pipeline = start_camera()
    stream = profile.get_stream(rs.stream.depth).as_video_stream_profile()
    WIDTH, HEIGHT = stream.width(), stream.height()
    print(f"depth: {WIDTH} x {HEIGHT} @ {stream.fps()} fps")
    scale = profile.get_device().first_depth_sensor().get_depth_scale()  # units → metres
    sio = connect()

    # 1. The empty room (press b in the window to learn it again).
    room = learn_room(pipeline, scale)

    head = None  # smoothed (x, y), 0..1 on the screen
    last_sent = None
    try:
        while True:
            depth = np.asanyarray(pipeline.wait_for_frames().get_depth_frame().get_data()) * scale

            # 2. A person: measured, within NEAR..FAR, and clearly nearer than the empty room.
            person = (depth > NEAR) & (depth < FAR) & (depth < room - CLOSER)
            mask = person.astype(np.uint8) * 255
            mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
            mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))

            # 3. The biggest shape, and its highest point.
            count, labels, stats, _ = cv2.connectedComponentsWithStats(mask)
            found = None
            if count > 1:
                biggest = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
                if stats[biggest, cv2.CC_STAT_AREA] >= MIN_AREA * WIDTH * HEIGHT:
                    top = stats[biggest, cv2.CC_STAT_TOP]
                    rows = labels[top : top + HEAD_ROWS] == biggest
                    xs = np.nonzero(rows)[1]
                    found = (float(xs.mean()) / WIDTH, top / HEIGHT)

            # 4. To the screen, smoothed, and to the page.
            if found:
                x = (found[0] - VIEW["left"]) / (VIEW["right"] - VIEW["left"])
                y = (found[1] - VIEW["top"]) / (VIEW["bottom"] - VIEW["top"])
                if MIRROR:
                    x = 1 - x
                x, y = min(1, max(0, x)), min(1, max(0, y))
                head = (x, y) if head is None else (head[0] + (x - head[0]) * SMOOTH, head[1] + (y - head[1]) * SMOOTH)
                data = {"x": round(head[0], 4), "y": round(head[1], 4)}
            else:
                head = None
                data = None
            if data != last_sent or data is not None:
                sio.emit("message", {"type": "head", "data": data})
                last_sent = data

            if SHOW:
                view = cv2.applyColorMap(cv2.convertScaleAbs(np.clip(depth, 0, FAR), alpha=255 / FAR), cv2.COLORMAP_JET)
                view[mask > 0] = (view[mask > 0] * 0.4 + 150).astype(np.uint8)
                if found:
                    cv2.circle(view, (int(found[0] * WIDTH), int(found[1] * HEIGHT)), 10, (255, 255, 255), 2)
                cv2.imshow("head top (q: quit)", view)
                key = cv2.waitKey(1) & 0xFF
                if key == ord("q"):
                    break
                if key == ord("b"):
                    room = learn_room(pipeline, scale)
    finally:
        pipeline.stop()
        sio.disconnect()


if __name__ == "__main__":
    main()
