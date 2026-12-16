# ui.py tap <text-regex> | list | shot <file>: drives the emulator screen through uiautomator.
# ADB=adb37 for the Android 17 emulator (emulator-5600); the default adb is emulator-5584.
import os, re, subprocess, sys, time
A = os.path.join(os.path.dirname(os.path.abspath(__file__)), os.environ.get('ADB', 'adb'))
def dump():
    for _ in range(3):
        out = subprocess.run([A, 'exec-out', 'uiautomator', 'dump', '/dev/tty'], capture_output=True, text=True).stdout
        if '<hierarchy' in out: return out
        time.sleep(1)
    return ''
def nodes():
    for m in re.finditer(r'<node [^>]*?text="([^"]*)"[^>]*?content-desc="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', dump()):
        t, d, x1, y1, x2, y2 = m.groups()
        yield t, d, (int(x1) + int(x2)) // 2, (int(y1) + int(y2)) // 2
cmd = sys.argv[1]
if cmd == 'list':
    for n in nodes():
        if n[0] or n[1]: print(n)
elif cmd == 'tap':
    pat = re.compile(sys.argv[2])
    for t, d, x, y in nodes():
        if pat.search(t) or pat.search(d):
            subprocess.run([A, 'shell', 'input', 'tap', str(x), str(y)]); print('tapped', repr(t or d), x, y); sys.exit(0)
    print('not found:', sys.argv[2]); sys.exit(1)
elif cmd == 'shot':
    png = subprocess.run([A, 'exec-out', 'screencap', '-p'], capture_output=True).stdout
    open(sys.argv[2], 'wb').write(png)
