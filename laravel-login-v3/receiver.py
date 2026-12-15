"""Install outside the web root as a forced SSH command only."""
import fcntl
import os
import re
import sys
import tarfile
import tempfile
from pathlib import Path

def replace_file(path, data, mode):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        tmp.write(data)
        os.fchmod(tmp.fileno(), mode)
    os.replace(tmp.name, path)

def run():
    command = re.fullmatch(r'xzm-(install|rollback) ([a-f0-9]{40})', os.environ.get('SSH_ORIGINAL_COMMAND',''))
    if not command:
        raise SystemExit('Unsupported command')
    action, rev = command.groups()
    root = Path(sys.argv[1]).resolve(strict=True)
    view = root/'resources/views/xzm-login.blade.php'
    public = root/'public/xzm'
    if not (root/'artisan').is_file() or view.is_symlink() or not view.is_file() or public.is_symlink():
        raise SystemExit('Check Laravel root and existing compatible view')
    state = root/'storage/app/xzm-login-releases'
    state.mkdir(mode=0o700, parents=True, exist_ok=True)
    lock = (state/'lock').open('a')
    fcntl.flock(lock,fcntl.LOCK_EX)
    current = view.read_bytes()
    marker = ('xzm/'+rev+'/').encode()
    backup = state/(rev+'.previous')
    if action == 'rollback':
        if marker not in current:
            raise SystemExit('Release no longer current')
        replace_file(view, backup.read_bytes(), 0o644)
        return
    if marker in current:
        return
    assets = ['login.css','login.js','hub.webp']
    template = 'resources/views/xzm-login.blade.php'
    expected = {template, *('public/xzm/'+file for file in assets)}
    files = {}
    with tarfile.open(fileobj=sys.stdin.buffer, mode='r|gz') as stream:
        for member in stream:
            if not member.isfile() or member.name not in expected or not 0 < member.size <= 2000000:
                raise SystemExit('Invalid release')
            expected.remove(member.name)
            files[member.name] = stream.extractfile(member).read()
    if expected or b'@csrf' not in files[template]:
        raise SystemExit('Incomplete release')
    directory = public/rev
    directory.mkdir(parents=True, exist_ok=True)
    if directory.is_symlink():
        raise SystemExit('Invalid directory')
    for name in assets:
        replace_file(directory/name, files['public/xzm/'+name], 0o644)
    replace_file(backup, current, 0o600)
    replace_file(view, files[template].replace(b'xzm/',marker), 0o644)

if __name__ == '__main__':
    run()
