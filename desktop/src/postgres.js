'use strict';
const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const { sleep, stopChild, tail } = require('./process');

const READY = /database system is ready to accept connections/;
const START_TIMEOUT_MS = 45_000;

/**
 * The embedded PostgreSQL: one private server per app, on a random loopback port, with its data in the user's
 * folder. Only the three programs of the bundle are used (initdb, postgres), so nothing here depends on psql or
 * pg_dump; backups are done by copying the data folder while the server is stopped (see lifecycle.js).
 */
class PostgresServer {
  constructor({ binDir, dataDir, logFile, user, password, port, deps = {} }) {
    this.binDir = binDir;
    this.dataDir = dataDir;
    this.logFile = logFile;
    this.user = user;
    this.password = password;
    this.port = port;
    this.spawn = deps.spawn ?? childProcess.spawn;
    this.execFile = deps.execFile ?? childProcess.execFile;
    this.execFileSync = deps.execFileSync ?? childProcess.execFileSync;
    // How long initdb and pg_ctl may take on Windows before they are ended and reported (see runLogged()).
    this.timeouts = { initdb: 180_000, start: START_TIMEOUT_MS + 15_000, stop: 45_000, ...deps.timeouts };
    this.isAlive = deps.isAlive ?? defaultIsAlive;
    this.kill = deps.kill ?? process.kill.bind(process);
    this.platform = deps.platform ?? process.platform;
    // On Windows every signal but 0 ends the process on the spot (no "fast shutdown"), so the polite stop is pg_ctl
    // (see stop()) and what is left here is only the fallback.
    this.stopSteps = deps.stopSteps ?? (this.windows
      ? [{ signal: 'SIGTERM', waitMs: 20_000 }, { signal: 'SIGKILL', waitMs: 5_000 }]
      : [{ signal: 'SIGINT', waitMs: 20_000 }, { signal: 'SIGTERM', waitMs: 5_000 }, { signal: 'SIGKILL', waitMs: 5_000 }]);
    this.child = null;
  }

  get windows() {
    return this.platform === 'win32';
  }

  /** The path of one of the bundle's programs: `initdb.exe` on Windows. */
  program(name) {
    return path.join(this.binDir, this.windows ? `${name}.exe` : name);
  }

  /**
   * The database is UTF-8 with Unicode-aware lower-casing, because the task search compares lower-cased text and
   * Vietnamese letters must fold properly ("Đ" and "đ"). Where the C library has the locale (macOS) that is
   * en_US.UTF-8; Windows names its locales differently and "C" would fold ASCII only, so there ICU does the work.
   */
  initdbArgs(pwFile) {
    const locale = this.windows ? ['--locale=C', '--locale-provider=icu', '--icu-locale=en-US'] : ['--locale=en_US.UTF-8'];
    return ['-D', this.dataDir, '-U', this.user, '--pwfile', pwFile, '--auth-host=scram-sha-256', '--auth-local=scram-sha-256', '-E', 'UTF8', ...locale, '--no-instructions'];
  }

  startArgs() {
    return [
      '-D', this.dataDir,
      '-p', String(this.port),
      '-c', 'listen_addresses=127.0.0.1',
      // Unix sockets do not exist on Windows, and the setting itself is unknown there (PostgreSQL would refuse to start).
      ...(this.windows ? [] : ['-c', 'unix_socket_directories=']),
      '-c', 'max_connections=40',
      '-c', 'shared_buffers=64MB',
    ];
  }

  /** The same database every time: the default "postgres" one, owned by our own user. */
  connectionString() {
    return `Host=127.0.0.1;Port=${this.port};Database=postgres;Username=${this.user};Password=${this.password};Pooling=true;Maximum Pool Size=20`;
  }

  get initialized() {
    return fs.existsSync(path.join(this.dataDir, 'PG_VERSION'));
  }

  async initialize() {
    if (this.initialized) {
      return false;
    }
    fs.mkdirSync(path.dirname(this.dataDir), { recursive: true, mode: 0o700 });
    // The password goes in a file that exists only for the duration of initdb, never on the command line.
    const pwFile = path.join(path.dirname(this.dataDir), `.pw-${process.pid}`);
    fs.writeFileSync(pwFile, this.password, { mode: 0o600 });
    try {
      if (this.windows) {
        await this.runLogged('initdb', this.initdbArgs(pwFile), this.timeouts.initdb);
        return true;
      }
      await new Promise((resolve, reject) => {
        this.execFile(
          this.program('initdb'),
          this.initdbArgs(pwFile),
          { env: this.environment(), windowsHide: true },
          (error, stdout, stderr) => (error ? reject(new Error(`initdb failed: ${tail(String(stderr || error.message))}`)) : resolve(stdout)),
        );
      });
    } finally {
      fs.rmSync(pwFile, { force: true });
    }
    return true;
  }

  /** A server left over from a crash of the app would hold the data folder; ask it to stop before starting a new one. */
  async stopStaleServer() {
    const pidFile = path.join(this.dataDir, 'postmaster.pid');
    if (!fs.existsSync(pidFile)) {
      return;
    }
    if (this.windows) {
      // Windows reuses process ids quickly, so "is that pid alive" says little. pg_ctl only acts on a real PostgreSQL
      // server for this folder, and pg_ctl start (like postgres) sees through a lock file whose server is gone.
      await this.pgCtlStop();
      return;
    }
    const pid = Number.parseInt(fs.readFileSync(pidFile, 'utf8').split('\n')[0], 10);
    if (!Number.isInteger(pid) || pid <= 1 || !this.isAlive(pid)) {
      return; // postgres cleans up its own stale lock file
    }
    this.kill(pid, 'SIGINT');
    for (let i = 0; i < 100 && this.isAlive(pid); i++) {
      await sleep(200);
    }
    if (this.isAlive(pid)) {
      throw new Error(`Another PostgreSQL (pid ${pid}) is still using ${this.dataDir}.`);
    }
  }

  async start() {
    await this.initialize();
    await this.stopStaleServer();
    fs.mkdirSync(path.dirname(this.logFile), { recursive: true });
    if (this.windows) {
      await this.startWithPgCtl();
      return;
    }
    const log = fs.createWriteStream(this.logFile, { flags: 'a' });
    const child = this.spawn(
      this.program('postgres'),
      this.startArgs(),
      { env: this.environment(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    );
    this.child = child;
    child.once('exit', () => log.end());

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`PostgreSQL did not become ready within ${START_TIMEOUT_MS / 1000}s.`)), START_TIMEOUT_MS);
      const onData = (chunk) => {
        log.write(chunk);
        if (READY.test(chunk.toString())) {
          clearTimeout(timer);
          resolve();
        }
      };
      child.stdout?.on('data', onData);
      child.stderr?.on('data', onData);
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        reject(new Error(`PostgreSQL exited during start (${signal ?? `code ${code}`}). See ${this.logFile}.`));
      });
    });
  }

  /**
   * Windows: postgres.exe refuses to run with administrator rights ("Execution of PostgreSQL by a user with administrative
   * permissions is not permitted"), which is the case for an account with UAC turned off, for "Run as administrator", and
   * for the first launch from an installer that ran elevated. pg_ctl starts it with a restricted token (administrator
   * rights removed) whatever the account, which is how PostgreSQL itself is meant to be started there. `-w` makes it wait
   * until the server accepts connections; the server's own output goes to the log file.
   */
  async startWithPgCtl() {
    const options = this.startArgs();
    // pg_ctl takes the data directory itself; every other server option travels in one -o string (no value has a space).
    const serverOptions = options.filter((_, i) => options[i] !== '-D' && options[i - 1] !== '-D').join(' ');
    await this.runLogged(
      'pg_ctl',
      ['start', '-D', this.dataDir, '-l', this.logFile, '-w', '-t', String(START_TIMEOUT_MS / 1000), '-o', serverOptions],
      this.timeouts.start,
    );
    this.startedByPgCtl = true;
  }

  /** SIGINT is PostgreSQL's "fast shutdown": it rolls back open work and flushes everything safely. On Windows pg_ctl does the same job. */
  async stop() {
    if (this.windows) {
      return this.stopWithPgCtl();
    }
    const child = this.child;
    this.child = null;
    return stopChild(child, this.stopSteps);
  }

  /** Windows: there is no child of ours to signal (pg_ctl started the server); pg_ctl stops it, and only if it is still there afterwards is it ended. */
  async stopWithPgCtl() {
    if (!this.startedByPgCtl) {
      return true;
    }
    this.startedByPgCtl = false;
    await this.pgCtlStop();
    const pid = this.postmasterPid();
    if (pid && this.isAlive(pid)) {
      this.kill(pid, 'SIGKILL');
      return false;
    }
    return true;
  }

  /** The server's pid from its lock file, or null when there is no (readable) lock file. */
  postmasterPid() {
    try {
      const pid = Number.parseInt(fs.readFileSync(path.join(this.dataDir, 'postmaster.pid'), 'utf8').split('\n')[0], 10);
      return Number.isInteger(pid) && pid > 1 ? pid : null;
    } catch {
      return null;
    }
  }

  /** For a process that is exiting right now and cannot wait: an immediate shutdown (Windows), or ending our child. */
  killNow() {
    if (this.windows) {
      if (this.startedByPgCtl) {
        try {
          this.execFileSync(this.program('pg_ctl'), ['stop', '-D', this.dataDir, '-m', 'immediate', '-w', '-t', '10'], { windowsHide: true, stdio: 'ignore', timeout: 12_000 });
        } catch {
          // Left running: the next start finds it through its lock file and stops it first.
        }
      }
      return;
    }
    this.child?.kill('SIGKILL');
  }

  /** `pg_ctl stop -m fast`: the fast shutdown, asked for through the server's own pid file. Never throws: the caller falls back to ending the process. */
  pgCtlStop() {
    return this.runLogged('pg_ctl', ['stop', '-D', this.dataDir, '-m', 'fast', '-w', '-t', '30'], this.timeouts.stop).catch(() => {});
  }

  /**
   * Windows: runs one of the bundle's programs with its output appended to pg_ctl.log, and is done when that program
   * itself exits. Not execFile: execFile waits until the program's output pipes close, and `pg_ctl start` hands those
   * pipes down to cmd.exe and postgres.exe, which keep them open for as long as the server runs, so the wait never ended
   * and the app stayed on "Starting TaskFlow". A file has no such wait. A program that takes too long is ended and
   * reported with the end of both logs, never waited for forever.
   */
  runLogged(name, args, timeoutMs) {
    fs.mkdirSync(path.dirname(this.logFile), { recursive: true });
    const fd = fs.openSync(this.toolLogFile, 'a');
    let child;
    try {
      child = this.spawn(this.program(name), args, { env: this.environment(), stdio: ['ignore', fd, fd], windowsHide: true });
    } finally {
      fs.closeSync(fd); // the program has its own copy of the handle
    }
    return new Promise((resolve, reject) => {
      const fail = (why) => reject(new Error(`${name} ${why}.\n${this.logTail()}\nSee ${path.dirname(this.logFile)}.`));
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        fail(`did not finish within ${Math.round(timeoutMs / 1000)}s`);
      }, timeoutMs);
      child.once('error', (error) => {
        clearTimeout(timer);
        fail(`could not run (${error.message})`);
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        if (code === 0) {
          resolve();
        } else {
          fail(`failed (code ${code})`);
        }
      });
    });
  }

  /** Where initdb and pg_ctl write on Windows: apart from the server's own log, which pg_ctl -l writes to. */
  get toolLogFile() {
    return path.join(path.dirname(this.logFile), 'pg_ctl.log');
  }

  /** The last lines of pg_ctl.log and of the server log, for an error message a person (or support) can act on. */
  logTail() {
    const read = (file) => {
      try {
        return tail(fs.readFileSync(file, 'utf8'), 8);
      } catch {
        return '';
      }
    };
    return [read(this.toolLogFile), read(this.logFile)].filter(Boolean).join('\n');
  }

  environment() {
    // PGPASSWORD is deliberately not set; nothing here needs it. Windows has no such locale names, and ICU covers it there.
    return this.windows ? { ...process.env } : { ...process.env, LC_ALL: 'en_US.UTF-8', LANG: 'en_US.UTF-8' };
  }
}

function defaultIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

module.exports = { PostgresServer };
