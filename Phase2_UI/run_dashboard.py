"""Serve the offline dashboard and its simulation data on the local computer."""

import argparse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
import webbrowser


UI = Path(__file__).resolve().parent
ML = UI.parent / "Phase2_ML"
ROUTES = {
    "/": (UI / "index.html", "text/html"),
    "/dashboard.css": (UI / "dashboard.css", "text/css"),
    "/dashboard.js": (UI / "dashboard.js", "text/javascript"),
    "/scope.js": (UI / "scope.js", "text/javascript"),
    "/telemetry.js": (UI / "telemetry.js", "text/javascript"),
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

    def do_GET(self):
        self.send_asset()

    def do_HEAD(self):
        self.send_asset(head_only=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=0, help="local port (default: choose a free port)")
    parser.add_argument("--no-browser", action="store_true", help="print the URL without opening it")
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), DashboardHandler) as server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"Fractional-N dashboard: {url}", flush=True)
        if not args.no_browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
