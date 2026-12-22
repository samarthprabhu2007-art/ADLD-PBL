"""Read the FPGA board's USB serial data and hand the raw bytes to every open dashboard page.

Windows needs nothing installed. On macOS or Linux, install pyserial (pip install pyserial).
This only listens to the board. It never sends anything to it.
"""

import queue
import sys
import threading
import time

BAUD = 460800


def ftdi_ports():
    """COM ports of a connected FT2232 (the EDGE Artix 7 USB chip), UART channel B first."""
    if sys.platform != "win32":
        try:
            from serial.tools import list_ports
        except ImportError:
            return []
        found = [p for p in list_ports.comports() if (p.vid, p.pid) == (0x0403, 0x6010)]
        return [p.device for p in sorted(found, key=lambda p: p.device, reverse=True)]
    import winreg

    def names(key):
        for index in range(winreg.QueryInfoKey(key)[0]):
            yield winreg.EnumKey(key, index)

    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DEVICEMAP\SERIALCOMM") as key:
            present = {winreg.EnumValue(key, i)[1] for i in range(winreg.QueryInfoKey(key)[1])}
        ports = []
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Enum\FTDIBUS") as root:
            for device in names(root):
                if not device.upper().startswith("VID_0403+PID_6010"):
                    continue
                with winreg.OpenKey(root, rf"{device}\0000\Device Parameters") as key:
                    port = winreg.QueryValueEx(key, "PortName")[0]
                if port in present:
                    ports.append((not device.upper().endswith("B"), port))
        return [port for _, port in sorted(ports)]
    except OSError:
        return []


class WindowsPort:
    """Minimal read-only serial port built on the Windows API."""

    def __init__(self, name):
        import ctypes
        from ctypes import wintypes

        class DCB(ctypes.Structure):
            _fields_ = [("DCBlength", wintypes.DWORD), ("BaudRate", wintypes.DWORD),
                        ("flags", wintypes.DWORD), ("wReserved", wintypes.WORD),
                        ("XonLim", wintypes.WORD), ("XoffLim", wintypes.WORD),
                        ("ByteSize", ctypes.c_ubyte), ("Parity", ctypes.c_ubyte),
                        ("StopBits", ctypes.c_ubyte), ("chars", ctypes.c_char * 5),
                        ("wReserved1", wintypes.WORD)]

        self.ctypes, self.wintypes = ctypes, wintypes
        self.api = api = ctypes.WinDLL("kernel32", use_last_error=True)
        api.CreateFileW.restype = wintypes.HANDLE
        api.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID,
                                    wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
        for call in (api.GetCommState, api.SetCommState, api.SetCommTimeouts):
            call.argtypes = [wintypes.HANDLE, wintypes.LPVOID]
        api.SetupComm.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.DWORD]
        api.ReadFile.argtypes = [wintypes.HANDLE, wintypes.LPVOID, wintypes.DWORD, wintypes.LPVOID,
                                 wintypes.LPVOID]
        api.CloseHandle.argtypes = [wintypes.HANDLE]

        self.handle = api.CreateFileW(rf"\\.\{name}", 0x80000000, 0, None, 3, 0, None)
        if self.handle == wintypes.HANDLE(-1).value:
            self.handle = None
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            dcb = DCB(DCBlength=ctypes.sizeof(DCB))
            self.check(api.GetCommState(self.handle, ctypes.byref(dcb)))
            dcb.BaudRate, dcb.ByteSize, dcb.Parity, dcb.StopBits = BAUD, 8, 0, 0
            dcb.flags = 1  # binary mode, no flow control
            self.check(api.SetCommState(self.handle, ctypes.byref(dcb)))
            # give back whatever arrived within 80 ms
            self.check(api.SetCommTimeouts(self.handle, (wintypes.DWORD * 5)(0, 0, 80, 0, 0)))
            api.SetupComm(self.handle, 65536, 4096)
        except OSError:
            self.close()
            raise
        self.buffer = ctypes.create_string_buffer(8192)

    def check(self, ok):
        if not ok:
            raise self.ctypes.WinError(self.ctypes.get_last_error())

    def read(self):
        count = self.wintypes.DWORD()
        self.check(self.api.ReadFile(self.handle, self.buffer, len(self.buffer),
                                     self.ctypes.byref(count), None))
        return self.buffer.raw[:count.value]

    def close(self):
        if self.handle is not None:
            self.api.CloseHandle(self.handle)
            self.handle = None


class PySerialPort:
    def __init__(self, name):
        import serial

        self.port = serial.Serial(name, BAUD, timeout=0.08)

    def read(self):
        return self.port.read(8192)

    def close(self):
        self.port.close()


class BoardLink:
    """Background reader. status is one of: absent, busy, silent, live."""

    def __init__(self, port=None):
        self.wanted = port
        self.status, self.port = "absent", None
        self.clients = set()
        self.lock = threading.Lock()
        threading.Thread(target=self.run, daemon=True).start()

    def subscribe(self):
        client = queue.Queue(maxsize=100)
        with self.lock:
            client.put(("status", {"status": self.status, "port": self.port}))
            self.clients.add(client)
        return client

    def unsubscribe(self, client):
        with self.lock:
            self.clients.discard(client)

    def publish(self, kind, value):
        for client in self.clients:
            try:
                client.put_nowait((kind, value))
            except queue.Full:
                pass  # a stalled page misses data instead of slowing the reader

    def set_status(self, status, port=None):
        with self.lock:
            if (status, port) != (self.status, self.port):
                self.status, self.port = status, port
                self.publish("status", {"status": status, "port": port})

    def listen(self, name):
        port = (WindowsPort if sys.platform == "win32" else PySerialPort)(name)
        try:
            last = time.monotonic()
            while True:
                data = port.read()
                now = time.monotonic()
                if data:
                    last = now
                    self.set_status("live", name)
                    with self.lock:
                        self.publish("data", data)
                elif now - last > 0.3:
                    self.set_status("silent", name)
                    if now - last > 3 and name not in self.candidates():
                        return
        finally:
            port.close()

    def candidates(self):
        return [self.wanted] if self.wanted else ftdi_ports()

    def run(self):
        while True:
            ports = self.candidates()
            if not ports:
                self.set_status("absent")
            for name in ports[:1]:
                try:
                    self.listen(name)
                except (OSError, ImportError) as error:
                    denied = getattr(error, "winerror", None) == 5
                    self.set_status("busy" if denied else "absent", name if denied else None)
            time.sleep(1)
