"""Windows native object model discovery covers unsaved-only Word instances."""
import ctypes
from ctypes import wintypes
from uuid import UUID


def native_applications(com, client, *, process_id=None):
    import win32gui, win32process
    handles = []
    def child(hwnd, _):
        if win32gui.GetClassName(hwnd) == "_WwG":
            handles.append(hwnd)
        return True
    def top(hwnd, _):
        if process_id is not None and win32process.GetWindowThreadProcessId(hwnd)[1] != process_id:
            return True
        if win32gui.GetClassName(hwnd) == "OpusApp":
            win32gui.EnumChildWindows(hwnd,child,None)
        return True
    win32gui.EnumWindows(top,None)
    get_object = ctypes.OleDLL("oleacc").AccessibleObjectFromWindow
    get_object.argtypes = [wintypes.HWND,wintypes.DWORD,ctypes.c_void_p,ctypes.POINTER(ctypes.c_void_p)]
    get_object.restype = ctypes.c_long
    iid = (ctypes.c_ubyte*16).from_buffer_copy(UUID("00020400-0000-0000-C000-000000000046").bytes_le)
    apps,warnings = [],[]
    for hwnd in handles:
        pointer = ctypes.c_void_p()
        try:
            hr = get_object(hwnd,0xFFFFFFF0,ctypes.byref(iid),ctypes.byref(pointer))
            if hr < 0 or not pointer.value:
                warnings.append("NATIVE_WINDOW_UNAVAILABLE")
                continue
            dispatch = com.ObjectFromAddress(pointer.value,com.IID_IDispatch)
            apps.append(client.Dispatch(dispatch).Application)
        except Exception:
            warnings.append("NATIVE_WINDOW_UNAVAILABLE")
        finally:
            if pointer.value:
                vtable = ctypes.cast(pointer,ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
                ctypes.WINFUNCTYPE(ctypes.c_ulong,ctypes.c_void_p)(vtable[2])(pointer)
    return apps,warnings
