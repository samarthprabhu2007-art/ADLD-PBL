"""Serve the dashboard, the simulation data and the live board data on the local computer."""

import argparse
import base64
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import queue
import sys
from urllib.parse import urlsplit
from urllib.request import urlopen
import webbrowser

from board_link import BoardLink


UI = Path(__file__).resolve().parent
ML = UI.parent / "Phase2_ML"
ROUTES = {
    "/": (UI / "index.html", "text/html"),
    "/dashboard.css": (UI / "dashboard.css", "text/css"),
    "/dashboard.js": (UI / "dashboard.js", "text/javascript"),
    **{f"/{name}": (UI / name, "text/javascript") for name in ("chip.js", "demo.js", "twin.js")},
    "/scope.js": (UI / "scope.js", "text/javascript"),
    "/telemetry.js": (UI / "telemetry.js", "text/javascript"),
    "/ml_results.json": (ML / "ml_results.json", "application/json"),
    "/traces/verilog_uart.txt": (UI / "verilog_uart.txt", "text/plain"),
    "/traces/demo_sweep.csv": (UI / "demo_sweep.csv", "text/csv"),
    **{
        f"/traces/{filename}": (ML / filename, "text/csv")
        for filename in ("lms_on.csv", "lms_off.csv")
    },
}


class DashboardHandler(BaseHTTPRequestHandler):
    def send_asset(self, head_only=False):
        asset = ROUTES.get(urlsplit(self.path).path)
        if asset is None:
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        path, content_type = asset
        try:
            data = path.read_bytes()
        except OSError:
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", f"{content_type}; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        if not head_only:
            self.wfile.write(data)

    def send_live(self):
        """Stream board status and raw serial bytes as server-sent events."""
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        client = self.server.board.subscribe()
        try:
            while True:
                try:
                    kind, value = client.get(timeout=5)
                except queue.Empty:
                    self.wfile.write(b": still here\n\n")
                    continue
                text = json.dumps(value) if kind == "status" else base64.b64encode(value).decode()
                self.wfile.write(f"event: {kind}\ndata: {text}\n\n".encode())
        except OSError:
            pass  # the page was closed
        finally:
            self.server.board.unsubscribe(client)

    def do_GET(self):
        if urlsplit(self.path).path == "/live":
            self.send_live()
        else:
            self.send_asset()

    def log_message(self, *args):
        pass

    def do_HEAD(self):
        self.send_asset(head_only=True)


class DashboardServer(ThreadingHTTPServer):
    daemon_threads = True
    # On Windows this option would let two dashboards share one port.
    allow_reuse_address = sys.platform != "win32"


def already_running(url):
    try:
        with urlopen(url, timeout=2) as page:
            return b"Fractional-N board demo" in page.read(2000)
    except OSError:
        return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8137, help="local port (default: 8137)")
    parser.add_argument("--no-browser", action="store_true", help="print the URL without opening it")
    parser.add_argument("--serial", metavar="PORT", help="board serial port, e.g. COM3 (default: find it)")
    args = parser.parse_args()
    try:
        server = DashboardServer(("127.0.0.1", args.port), DashboardHandler)
    except OSError:
        url = f"http://127.0.0.1:{args.port}/"
        if already_running(url):
            print(f"The dashboard is already running: {url}")
            if not args.no_browser:
                webbrowser.open(url)
            return
        server = DashboardServer(("127.0.0.1", 0), DashboardHandler)
    with server:
        server.board = BoardLink(args.serial)
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"Fractional-N dashboard: {url}", flush=True)
        print("Keep this window open during the demo. Press Ctrl+C to stop.", flush=True)
        if not args.no_browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
