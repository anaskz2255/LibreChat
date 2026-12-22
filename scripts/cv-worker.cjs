// Run separately from LibreChat. Each socket accepts exactly one class of work.
const { execFile } = require('node:child_process');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { chmodSync } = require('node:fs');

const sandboxArgs = [
  'run',
  '--pull=never',
  '--rm',
  '-i',
  '--network=none',
  '--read-only',
  '--cap-drop=ALL',
  '--security-opt=no-new-privileges',
  '--memory=512m',
  '--memory-swap=512m',
  '--pids-limit=32',
  '--cpus=1',
  '--ulimit=cpu=12:12',
  '--ulimit=fsize=5242880:5242880',
  '--ulimit=nofile=64:64',
  '--log-driver=none',
  '--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=32m',
  '--user=65534:65534',
  'librechat-cv-python:local',
];

function worker(mode) {
  const python = mode === 'python';
  if (!python && mode !== 'documents') throw new Error('Expected python or documents');
  const command = python ? 'docker' : process.env.CV_PYTHON || 'python3';
  const args = python ? sandboxArgs : ['-I', '-B', join(__dirname, 'cv_workspace.py')];
  const env = { PATH: process.env.PATH, LANG: 'C.UTF-8' };
  if (python) env.DOCKER_HOST = process.env.DOCKER_HOST;
  let active = 0;
  const activeUsers = new Set();
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
    const fail = (status) => res.writeHead(status).end();
    if (req.method !== 'POST' || req.url !== '/') return fail(404);
    // The API supplies this identity over the private Unix socket; never use a browser header.
    const user = req.headers['x-cv-user'];
    if (!python && (typeof user !== 'string' || !user || user.length > 128)) return fail(400);
    if (active >= 2 || (!python && activeUsers.has(user))) return fail(429);
    if (!python) activeUsers.add(user);
    active++;
    try {
      const chunks = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > (python ? 512000 : 3000000)) return fail(413);
        chunks.push(chunk);
      }
      const data = Buffer.concat(chunks);
      const { action } = JSON.parse(data.toString());
      if (python ? action !== 'python' : !['extract', 'export'].includes(action)) return fail(400);
      await new Promise((resolve) => {
        const child = execFile(
          command,
          args,
          {
            env,
            encoding: 'buffer',
            timeout: 20000,
            killSignal: 'SIGKILL',
            maxBuffer: 5 * 1024 * 1024,
          },
          (error, stdout) => {
            if (!python && error?.code === 3) fail(415);
            else if (error) fail(422);
            else res.end(stdout);
            resolve();
          },
        );
        child.stdin.on('error', () => child.kill('SIGKILL'));
        child.stdin.end(data);
      });
    } catch {
      fail(400);
    } finally {
      active--;
      if (!python) activeUsers.delete(user);
    }
  });
  server.maxConnections = 8;
  server.setTimeout(22000);
  return server;
}

if (require.main === module) {
  const [, , mode, socket] = process.argv;
  if (!socket?.startsWith('/')) throw new Error('Expected absolute Unix socket path');
  process.umask(0o007);
  worker(mode).listen(socket, () => chmodSync(socket, 0o660));
}
module.exports = { worker };
