#!/usr/bin/env python3
"""Serve the demo page and pipe its commands to the receiver on TCP 8102."""

import argparse
import os
import queue
import re
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
COMMAND = re.compile(r"^[?A-Z0-9]{1,12}$")
QUERIES = ("?P", "?V", "?M", "?F", "?RGD", "?RGF", "?GAP")

receiver_host = os.environ.get("RECEIVER_HOST")
receiver_port = int(os.environ.get("RECEIVER_PORT", "8102"))

subscribers = []
sub_lock = threading.Lock()
sock = None
sock_lock = threading.Lock()
send_queue = queue.Queue()
last_lines = {}
screen_lines = []
bridge_line = "BRIDGE disconnected"


def remember_screen(line):
    if line.startswith("GBP"):
        screen_lines.clear()
        screen_lines.append(line)
        return
    if line.startswith(("GCP", "GDP")):
        key = line[:3]
        screen_lines[:] = [item for item in screen_lines if not item.startswith(key)]
        screen_lines.append(line)
        return
    if line.startswith("GEP"):
        prefix = line[:5]
        screen_lines[:] = [item for item in screen_lines if not item.startswith(prefix)]
        screen_lines.append(line)


def publish(line):
    global bridge_line
    if line.startswith("BRIDGE"):
        bridge_line = line
    elif line.startswith(("GBP", "GCP", "GDP", "GEP")):
        remember_screen(line)
    elif line.startswith("TX "):
        pass
    elif line.startswith("RGD"):
        last_lines["RGD"] = line
    elif line.startswith("RGF"):
        last_lines["RGF"] = line
    elif len(line) >= 2:
        prefix = line
        for index, char in enumerate(line):
            if not char.isalpha():
                prefix = line[:index]
                break
        if prefix:
            last_lines[prefix] = line
    with sub_lock:
        for client in subscribers:
            client.put(line)


def connect():
    global sock
    connection = socket.create_connection((receiver_host, receiver_port), timeout=5)
    connection.settimeout(None)
    connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    with sock_lock:
        sock = connection
    publish(f"BRIDGE connected {receiver_host}:{receiver_port}")
    for command in QUERIES:
        send_queue.put(command)


def drop(reason):
    global sock
    with sock_lock:
        current = sock
        sock = None
    if current is not None:
        try:
            current.close()
        except OSError:
            pass
    publish(f"BRIDGE disconnected {reason}")


def reader():
    buffer = b""
    while True:
        with sock_lock:
            current = sock
        if current is None:
            try:
                connect()
            except OSError as error:
                publish(f"BRIDGE disconnected {error}")
                time.sleep(2)
            buffer = b""
            continue
        try:
            data = current.recv(4096)
        except OSError as error:
            drop(str(error))
            continue
        if not data:
            drop("closed")
            continue
        buffer += data
        while b"\n" in buffer:
            raw, buffer = buffer.split(b"\n", 1)
            line = raw.decode("utf-8", "replace").strip("\r")
            if line:
                print(line, flush=True)
                publish(line)


def writer():
    while True:
        command = send_queue.get()
        with sock_lock:
            current = sock
        if current is None:
            continue
        sent = False
        try:
            current.sendall((command + "\r\n").encode("ascii"))
            sent = True
        except OSError as error:
            drop(str(error))
        if sent and command in ("VU", "VD"):
            publish("TX " + command)
        time.sleep(0.12)


class Handler(BaseHTTPRequestHandler):
    def handle(self):
        try:
            super().handle()
        except ConnectionError:
            # Browser closed the socket before the request line was read.
            pass

    def log_message(self, fmt, *args):
        print("%s - %s" % (self.address_string(), fmt % args), flush=True)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/events":
            self.stream_events()
            return
        file_path = (ROOT / ("index.html" if path == "/" else path.lstrip("/"))).resolve()
        if not file_path.is_relative_to(ROOT) or file_path.suffix not in {".html", ".js", ".css"} or not file_path.is_file():
            self.send_error(404)
            return
        kinds = {".js": "text/javascript", ".css": "text/css", ".html": "text/html; charset=utf-8"}
        kind = kinds.get(file_path.suffix, "application/octet-stream")
        body = file_path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def stream_events(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "keep-alive")
        self.end_headers()
        client = queue.Queue()
        client.put(bridge_line)
        for line in list(last_lines.values()):
            client.put(line)
        for line in list(screen_lines):
            client.put(line)
        with sub_lock:
            subscribers.append(client)
        try:
            while True:
                try:
                    line = client.get(timeout=15)
                except queue.Empty:
                    self.wfile.write(b": ping\n\n")
                else:
                    self.wfile.write(f"data: {line}\n\n".encode("utf-8"))
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            with sub_lock:
                if client in subscribers:
                    subscribers.remove(client)

    def do_POST(self):
        if self.path != "/api/command":
            self.send_error(404)
            return
        length = int(self.headers.get("Content-Length", "0"))
        command = self.rfile.read(min(length, 64)).decode("ascii", "replace").strip().upper()
        if not COMMAND.fullmatch(command):
            self.send_error(400, "bad command")
            return
        send_queue.put(command)
        body = b'{"ok":true}\n'
        self.send_response(202)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main():
    global receiver_host, receiver_port
    parser = argparse.ArgumentParser(description="Pioneer VSX-824 demo bridge")
    parser.add_argument(
        "--receiver",
        default=receiver_host,
        help="receiver IP (or env RECEIVER_HOST)",
    )
    parser.add_argument(
        "--receiver-port",
        type=int,
        default=receiver_port,
        help="receiver TCP port (or env RECEIVER_PORT, default 8102)",
    )
    parser.add_argument(
        "--listen",
        default=os.environ.get("LISTEN", "127.0.0.1"),
        help="HTTP bind address (or env LISTEN)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.environ.get("PORT", "8765")),
        help="HTTP port (or env PORT)",
    )
    args = parser.parse_args()
    if not args.receiver:
        parser.error("set RECEIVER_HOST or pass --receiver")
    receiver_host = args.receiver
    receiver_port = args.receiver_port
    threading.Thread(target=reader, daemon=True).start()
    threading.Thread(target=writer, daemon=True).start()
    server = ThreadingHTTPServer((args.listen, args.port), Handler)
    print(f"demo http://{args.listen}:{args.port} -> {receiver_host}:{receiver_port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
