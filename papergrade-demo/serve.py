#!/usr/bin/env python3
"""HTTPS static server for the PaperGrade demo.

Why this exists
---------------
Safari (and iOS Safari especially) only expose the camera API
(`navigator.mediaDevices.getUserMedia`) in a **secure context**: an
`https://` origin or `localhost`. If you open the demo on your phone via
`http://<your-mac-LAN-IP>:5173`, that is NOT a secure context, so
`navigator.mediaDevices` becomes `undefined` and the scanner can't start —
which looks like "Safari doesn't support getUserMedia". Serving over HTTPS
fixes it, even with a self-signed certificate you click past (cert *validity*
does not affect secure-context status — only the `https:` scheme does).

Usage
-----
    cd papergrade-demo
    python3 serve.py            # default port 5173
    python3 serve.py 8443       # custom port

Then:
  * Desktop Safari/Chrome:  https://localhost:5173
  * Phone on same Wi-Fi:    https://<LAN-IP>:5173   (the script prints it)
    → tap "Show details" / "visit this website" to accept the self-signed cert.

Requires only the Python standard library plus `openssl` (preinstalled on
macOS) to generate the cert once.
"""
import http.server
import socket
import ssl
import subprocess
import sys
from functools import partial
from pathlib import Path

HERE = Path(__file__).resolve().parent
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 5173
CERT = HERE / "cert.pem"
KEY = HERE / "key.pem"


def lan_ip() -> str:
    """Best-effort LAN IP (no traffic actually sent)."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"
    finally:
        s.close()


def ensure_cert(ip: str) -> None:
    if CERT.exists() and KEY.exists():
        return
    print("Generating a self-signed certificate (one-time)…")
    try:
        subprocess.run(
            [
                "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                "-keyout", str(KEY), "-out", str(CERT), "-days", "825",
                "-subj", "/CN=papergrade-demo",
                "-addext", f"subjectAltName=DNS:localhost,IP:127.0.0.1,IP:{ip}",
            ],
            check=True,
        )
    except (subprocess.CalledProcessError, FileNotFoundError) as e:
        sys.exit(
            "Could not generate a cert with openssl: %s\n"
            "Install openssl, or use a tunnel instead (see README): "
            "cloudflared tunnel --url http://localhost:%d" % (e, PORT)
        )


def main() -> None:
    ip = lan_ip()
    ensure_cert(ip)

    handler = partial(http.server.SimpleHTTPRequestHandler, directory=str(HERE))
    httpd = http.server.ThreadingHTTPServer(("0.0.0.0", PORT), handler)

    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(certfile=str(CERT), keyfile=str(KEY))
    httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True)

    print("PaperGrade demo served over HTTPS:", flush=True)
    print(f"  desktop : https://localhost:{PORT}", flush=True)
    print(f"  phone   : https://{ip}:{PORT}   (tap through the cert warning once)", flush=True)
    print("Ctrl-C to stop.", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nstopped")


if __name__ == "__main__":
    main()
