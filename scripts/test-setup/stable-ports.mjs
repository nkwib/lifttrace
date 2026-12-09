/**
 * Preloaded into every unit test file (`node --test --import`, see the "test"
 * script). Tests get a free port by listening on port 0, closing, then handing
 * the number to a server they spawn. The kernel picks that number from the
 * ephemeral range, which every outgoing connection of every process on the
 * host also draws from, so under load (several suites at once) another
 * process can take it before the server binds: the test then talks to a
 * stranger's server ("Admin only", "other side closed") and fails at random.
 *
 * A listen(0) here picks a port from 20000-29999 instead, below the ephemeral
 * range (32768+), and skips any that is taken.
 */
import net from 'node:net';

const realListen = net.Server.prototype.listen;
const LOW = 20000, SPAN = 10000;

function port0(args) {
  const a = args[0];
  if (a === 0 || a === '0') return { opts: null, rest: args.slice(1) };
  if (a && typeof a === 'object' && !Array.isArray(a) && (a.port === 0 || a.port === '0') && !a.path) return { opts: a, rest: args.slice(1) };
  return null;
}

// Bound on the spot (callers read address() right after listen). If the pick
// is taken, the EADDRINUSE is swallowed and another is tried.
net.Server.prototype.listen = function listen(...args) {
  const hit = port0(args);
  if (!hit) return realListen.apply(this, args);
  const pick = () => LOW + Math.floor(Math.random() * SPAN);
  // A retry must not register the caller's listening callback a second time.
  const bind = (port, rest = hit.rest) => (hit.opts ? realListen.call(this, { ...hit.opts, port }, ...rest) : realListen.call(this, port, ...rest));
  const noCallbacks = hit.rest.filter((x) => typeof x !== 'function');
  const emit = this.emit;
  let tries = 0;
  this.emit = function (event, err, ...rest) {
    if (event === 'error' && err?.code === 'EADDRINUSE' && tries++ < 200) { bind(pick(), noCallbacks); return true; }
    return emit.call(this, event, err, ...rest);
  };
  this.once('listening', () => { this.emit = emit; });
  return bind(pick());
};
