'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PostgresServer } = require('../src/postgres');
const { FakeChild, tempDir, FAST_STOP } = require('./helpers');

function setup(extra = {}) {
  const root = tempDir();
  const dataDir = path.join(root, 'pgdata');
  const calls = { initdb: [], spawn: [] };
  const children = [];
  const server = new PostgresServer({
    binDir: '/bundle/postgres/bin',
    dataDir,
    logFile: path.join(root, 'logs', 'postgres.log'),
    user: 'taskflow',
    password: 'S3cret-pass',
    port: 54329,
    deps: {
      stopSteps: FAST_STOP,
      platform: extra.platform,
      execFile: extra.execFile ?? ((file, args, options, callback) => {
        calls.initdb.push({ file, args, pwFileExistedDuring: fs.existsSync(args[args.indexOf('--pwfile') + 1]) });
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(path.join(dataDir, 'PG_VERSION'), '16\n');
        callback(null, '', '');
      }),
      timeouts: extra.timeouts,
      spawn: extra.spawn ?? ((file, args, options) => {
        const child = new FakeChild(extra.child);
        calls.spawn.push({ file, args, options });
        children.push(child);
        setImmediate(() => child.stderr.emit('data', Buffer.from(extra.output ?? 'LOG:  database system is ready to accept connections\n')));
        return child;
      }),
      isAlive: extra.isAlive,
      kill: extra.kill,
    },
  });
  return { server, root, dataDir, calls, children };
}

test('postgres: a first start creates the database folder with initdb, handing over the password in a temporary file', async () => {
  const { server, calls, root } = setup();

  await server.start();

  assert.equal(calls.initdb.length, 1);
  const { file, args, pwFileExistedDuring } = calls.initdb[0];
  assert.equal(file, '/bundle/postgres/bin/initdb');
  assert.ok(pwFileExistedDuring);
  assert.ok(!args.join(' ').includes('S3cret-pass'), 'the password must never be on a command line');
  assert.ok(args.includes('UTF8') && args.includes('--locale=en_US.UTF-8'), 'Vietnamese text needs a UTF-8 locale for case-insensitive search');
  assert.deepEqual(fs.readdirSync(root).filter((f) => f.startsWith('.pw-')), [], 'the password file is removed afterwards');
});

test('postgres: later starts reuse the data and do not initialise again', async () => {
  const { server, calls } = setup();
  await server.start();
  await server.stop();

  await server.start();

  assert.equal(calls.initdb.length, 1);
});

test('postgres: the server listens only on loopback, on its own port, with no unix socket', async () => {
  const { server, calls } = setup();

  await server.start();

  const { file, args } = calls.spawn[0];
  assert.equal(file, '/bundle/postgres/bin/postgres');
  assert.ok(args.includes('listen_addresses=127.0.0.1'));
  assert.ok(args.includes('unix_socket_directories='));
  assert.equal(args[args.indexOf('-p') + 1], '54329');
  assert.ok(!args.join(' ').includes('S3cret-pass'));
});

test('postgres: start waits for the "ready" line and writes the server log to a file', async () => {
  const { server, root } = setup();

  await server.start();

  // File writes are asynchronous: wait (briefly) for the line to reach the disk.
  const logFile = path.join(root, 'logs', 'postgres.log');
  for (let i = 0; i < 50 && !(fs.existsSync(logFile) && fs.readFileSync(logFile, 'utf8').length > 0); i++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.match(fs.readFileSync(logFile, 'utf8'), /ready to accept connections/);
});

test('postgres: a server that dies while starting is reported, not waited for', async () => {
  const { server } = setup({ output: 'FATAL: could not bind\n' });
  const original = server.spawn;
  server.spawn = (...args) => {
    const child = original(...args);
    setImmediate(() => child.exit(1));
    return child;
  };

  await assert.rejects(server.start(), /exited during start/);
});

test('postgres: stop uses the gentle "fast shutdown" signal first', async () => {
  const { server, children } = setup();
  await server.start();

  assert.equal(await server.stop(), true);

  assert.deepEqual(children[0].signals, ['SIGINT']);
});

test('postgres: a server that ignores the gentle signal is escalated, and the result says it was not clean', async () => {
  const { server, children } = setup({ child: { handles: ['SIGKILL'] } });
  await server.start();

  assert.equal(await server.stop(), false);

  assert.deepEqual(children[0].signals, ['SIGINT', 'SIGTERM', 'SIGKILL']);
});

test('postgres: a leftover server from a crashed run is asked to stop before a new one starts', async () => {
  let alive = true;
  const killed = [];
  const { server, dataDir } = setup({
    isAlive: () => alive,
    kill: (pid, signal) => {
      killed.push([pid, signal]);
      alive = false;
    },
  });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'PG_VERSION'), '16\n');
  fs.writeFileSync(path.join(dataDir, 'postmaster.pid'), '4242\n/some/dir\n');

  await server.start();

  assert.deepEqual(killed, [[4242, 'SIGINT']]);
});

test('postgres: a stale lock file for a process that is gone is simply ignored', async () => {
  const { server, dataDir } = setup({ isAlive: () => false, kill: () => assert.fail('must not signal a dead process') });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'PG_VERSION'), '16\n');
  fs.writeFileSync(path.join(dataDir, 'postmaster.pid'), '4242\n');

  await server.start();
});

test('postgres: the connection string points at loopback and the right port and user', () => {
  const { server } = setup();

  const text = server.connectionString();

  assert.match(text, /Host=127\.0\.0\.1;Port=54329;Database=postgres;Username=taskflow;/);
});

// ---- Windows --------------------------------------------------------------------------------------------------------
// These cannot run the real programs, only check what would be asked of them: the rest is a matter of the bundle.

/**
 * A Windows server whose pg_ctl behaves: start writes the lock file, stop removes it. Records every program run.
 * Like the real ones, these programs only ever report "exit": the server pg_ctl leaves behind keeps any output pipe
 * open, so nothing may wait for the pipes to close.
 */
function setupWindows(extra = {}) {
  const asked = [];
  const syncAsked = [];
  const ctx = setup({
    platform: 'win32',
    isAlive: extra.isAlive,
    kill: extra.kill,
    timeouts: extra.timeouts,
    execFile: () => assert.fail('execFile waits for output pipes that pg_ctl hands down to the server: it must not be used on Windows'),
    spawn: (file, args, options) => {
      asked.push({ file, args, options });
      const child = new FakeChild();
      const dataDir = ctx.server.dataDir;
      let code = 0;
      if (args[0] === 'start') {
        if (extra.startHangs) {
          return child; // never exits
        }
        if (extra.startFails) {
          fs.appendFileSync(path.join(path.dirname(ctx.server.logFile), 'pg_ctl.log'), 'pg_ctl: could not start server\nExamine the log output.\n');
          fs.appendFileSync(ctx.server.logFile, 'FATAL:  could not create lock file\n');
          code = 1;
        } else {
          fs.writeFileSync(path.join(dataDir, 'postmaster.pid'), '4242\n');
        }
      } else if (args[0] === 'stop') {
        if (!extra.stopFails) {
          fs.rmSync(path.join(dataDir, 'postmaster.pid'), { force: true });
        }
      } else {
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(path.join(dataDir, 'PG_VERSION'), '16\n');
      }
      setImmediate(() => child.exit(code));
      return child;
    },
  });
  ctx.server.execFileSync = (file, args, options) => {
    syncAsked.push({ file, args, options });
    if (extra.syncThrows) {
      throw new Error('pg_ctl failed');
    }
  };
  return { ...ctx, asked, syncAsked, of: (verb) => asked.filter((a) => a.args[0] === verb) };
}

test('postgres on Windows: the server is never run directly, because postgres.exe refuses administrator rights; pg_ctl starts it with them removed', async () => {
  const { server, asked, of } = setupWindows();

  await server.start();

  assert.ok(!asked.some((a) => a.file.endsWith('postgres.exe')), 'postgres.exe started directly fails for an administrator account');
  const [start] = of('start');
  assert.equal(start.file, '/bundle/postgres/bin/pg_ctl.exe');
  assert.equal(start.options.windowsHide, true);
});

test('postgres on Windows: pg_ctl start waits for the server, writes its log to our file, and passes every server option', async () => {
  const { server, of, root } = setupWindows();

  await server.start();

  const { args } = of('start')[0];
  assert.deepEqual(args.slice(0, 3), ['start', '-D', server.dataDir]);
  assert.equal(args[args.indexOf('-l') + 1], path.join(root, 'logs', 'postgres.log'));
  assert.ok(args.includes('-w'), 'it returns only once the server accepts connections');
  const options = args[args.indexOf('-o') + 1];
  assert.match(options, /-p 54329/);
  assert.match(options, /-c listen_addresses=127\.0\.0\.1/);
  assert.doesNotMatch(options, /unix_socket_directories/, 'the parameter is unknown on Windows and the server would refuse to start');
  assert.doesNotMatch(options, /-D/, 'the data folder is pg_ctl\'s own argument');
  assert.ok(!args.join(' ').includes('S3cret-pass'));
});

test('postgres on Windows: the programs are the .exe files of the bundle, with their window hidden', async () => {
  const { server, asked } = setupWindows();

  await server.start();

  const initdb = asked.find((a) => a.file.endsWith('initdb.exe'));
  assert.ok(initdb, 'initdb.exe created the database folder');
  assert.equal(initdb.options.windowsHide, true);
});

test('postgres on Windows: Unicode-aware lower-casing comes from ICU, since "C" would fold ASCII only and Windows has no en_US.UTF-8', async () => {
  const { server, asked } = setupWindows();

  await server.start();

  const args = asked.find((a) => a.file.endsWith('initdb.exe')).args;
  assert.ok(args.includes('UTF8'));
  assert.ok(args.includes('--locale-provider=icu') && args.includes('--icu-locale=en-US'));
  assert.ok(!args.some((a) => a.includes('en_US.UTF-8')), 'that libc locale does not exist on Windows');
  assert.ok(!args.join(' ').includes('S3cret-pass'));
});

test('postgres on Windows: a server that cannot start is reported with what pg_ctl said and where the log is', async () => {
  const { server, root } = setupWindows({ startFails: true });

  await assert.rejects(server.start(), (error) => {
    assert.match(error.message, /could not start server/, 'what pg_ctl said');
    assert.match(error.message, /could not create lock file/, 'what the server said');
    assert.ok(error.message.includes(path.join(root, 'logs')), 'where the logs are');
    return true;
  });
});

test('postgres on Windows: the environment does not force a unix locale; elsewhere it still does', () => {
  assert.equal(setup({ platform: 'win32' }).server.environment().LC_ALL, process.env.LC_ALL);
  assert.equal(setup({ platform: 'darwin' }).server.environment().LC_ALL, 'en_US.UTF-8');
});

test('postgres on Windows: stopping is pg_ctl\'s fast shutdown, waited for, with no process ended by force', async () => {
  const { server, of } = setupWindows({ kill: () => assert.fail('nothing must be ended by force when pg_ctl stopped the server') });
  await server.start();

  const clean = await server.stop();

  const [stop] = of('stop');
  assert.equal(stop.file, '/bundle/postgres/bin/pg_ctl.exe');
  assert.deepEqual(stop.args.slice(0, 3), ['stop', '-D', server.dataDir]);
  assert.equal(stop.args[stop.args.indexOf('-m') + 1], 'fast');
  assert.ok(stop.args.includes('-w'));
  assert.equal(stop.options.windowsHide, true);
  assert.equal(clean, true);
});

test('postgres on Windows: a server still there after pg_ctl stop is ended rather than left running', async () => {
  const killed = [];
  const { server } = setupWindows({ stopFails: true, isAlive: () => true, kill: (pid, signal) => killed.push([pid, signal]) });
  await server.start();

  const clean = await server.stop();

  assert.deepEqual(killed, [[4242, 'SIGKILL']]);
  assert.equal(clean, false);
});

test('postgres on Windows: stopping twice, or before starting, asks nothing', async () => {
  const { server, of } = setupWindows();

  assert.equal(await server.stop(), true);
  await server.start();
  await server.stop();
  await server.stop();

  assert.equal(of('stop').length, 1);
});

test('postgres on Windows: a lock file left by a crash is handled by pg_ctl, not by testing a process id Windows may have given to another program', async () => {
  const { server, dataDir, of, asked } = setupWindows({
    isAlive: () => assert.fail('a reused pid would make an unrelated program look like our server'),
    kill: () => assert.fail('a signal ends a Windows process abruptly'),
  });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'PG_VERSION'), '16\n');
  fs.writeFileSync(path.join(dataDir, 'postmaster.pid'), '4242\n');

  await server.start();

  const verbs = asked.map((a) => a.args[0]);
  assert.ok(verbs.indexOf('stop') < verbs.indexOf('start'), 'the old server is stopped first');
  assert.equal(of('start').length, 1);
});

test('postgres on Windows: when the app must quit at once, an immediate shutdown is asked for and a failure is not fatal', async () => {
  const { server, syncAsked } = setupWindows();
  server.killNow(); // not started yet: nothing to do
  assert.equal(syncAsked.length, 0);
  await server.start();

  server.killNow();

  assert.equal(syncAsked.length, 1);
  assert.equal(syncAsked[0].file, '/bundle/postgres/bin/pg_ctl.exe');
  assert.equal(syncAsked[0].args[syncAsked[0].args.indexOf('-m') + 1], 'immediate');

  const failing = setupWindows({ syncThrows: true });
  await failing.server.start();
  assert.doesNotThrow(() => failing.server.killNow());
});

test('postgres elsewhere: the server is still our own child, so killNow ends it', async () => {
  const { server, children } = setup({ platform: 'darwin' });
  await server.start();

  server.killNow();

  assert.deepEqual(children[0].signals, ['SIGKILL']);
});

test('postgres on Windows: start is done when pg_ctl exits, not when its output pipes close (the server keeps them open: the app hung on "Starting TaskFlow")', async () => {
  const { server, of } = setupWindows();

  await server.start(); // the fake programs never emit "close"

  for (const run of [...of('start'), ...of('initdb')]) {
    assert.equal(typeof run.options.stdio[1], 'number', 'output goes to a log file, not to a pipe the server would inherit');
    assert.equal(typeof run.options.stdio[2], 'number');
  }
});

test('postgres on Windows: initdb and pg_ctl write to pg_ctl.log, next to the server log', async () => {
  const { server, root } = setupWindows();

  await server.start();

  assert.equal(server.toolLogFile, path.join(root, 'logs', 'pg_ctl.log'));
  assert.ok(fs.existsSync(server.toolLogFile));
});

test('postgres on Windows: a pg_ctl that never finishes is ended and reported instead of waited for', async () => {
  const { server } = setupWindows({ startHangs: true, timeouts: { start: 50 } });

  await assert.rejects(server.start(), /did not finish within/);
});

