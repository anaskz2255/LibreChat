"""Container entry point only: run with Docker isolation, never from the web host."""
import base64
import io
import json
import resource
import sys
from contextlib import redirect_stdout
from pathlib import Path

resource.setrlimit(resource.RLIMIT_AS, (384 * 1024**2,) * 2)
# Font discovery starts a transient timer thread. Complete it before locking down forks.
import matplotlib.font_manager  # noqa: F401
resource.setrlimit(resource.RLIMIT_NPROC, (1, 1))
job = json.load(sys.stdin)
output = io.StringIO()
with redirect_stdout(output):
    exec(job['code'], {'text': job['text']})
result = {'result': output.getvalue()}
chart = Path('chart.png')
if chart.is_file() and not chart.is_symlink() and chart.stat().st_size <= 2 * 1024**2:
    result['chart'] = base64.b64encode(chart.read_bytes()).decode('ascii')
print(json.dumps(result))
